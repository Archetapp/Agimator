# Deep Dive: GPU Runtime Architectures, 120 Hz Budgets, Skeletal Schemas & Roadmap

> **Session 4 Research Report** — Part of the [Industry Animation Techniques](industry-animation-techniques.md) living research series.
> **Scope:** Deep architectural teardown of modern 2D & 3D GPU runtimes (Rive PLS, Vello Sparse Strips, Slug, Flutter Impeller, Android AGSL/Filament, Apple Metal/RealityKit vs. SceneKit, WebGPU/TSL), 120 Hz frame-budget engineering, a concrete declarative **2D/3D Skeletal Rigging & glTF Bridge Schema (RFC-06)**, and a phased master implementation roadmap synthesizing Sessions 1–4 for **Agimator (`.agim`)**.

---

## Table of Contents

1. [Part I — GPU Vector & 3D Runtime Architectures (2025–2026)](#part-i--gpu-vector--3d-runtime-architectures-20252026)
2. [Part II — Declarative 2D & 3D Skeletal Rigging Schema (RFC-06)](#part-ii--declarative-2d--3d-skeletal-rigging-schema-rfc-06)
3. [Part III — 120 Hz Determinism & Performance Engineering Rules](#part-iii--120-hz-determinism--performance-engineering-rules)
4. [Part IV — Master Prioritized Roadmap (Synthesizing Sessions 1–4)](#part-iv--master-prioritized-roadmap-synthesizing-sessions-14)

---

## Part I — GPU Vector & 3D Runtime Architectures (2025–2026)

Modern consumer displays (iPhone ProMotion, iPad Pro, Pixel/Galaxy flagships, MacBook Pro, gaming monitors) run at **120 Hz**—giving engines a razor-thin **8.33 ms total frame budget** (split roughly **≤ 3–4 ms CPU/UI thread** and **≤ 4 ms GPU raster/compute**). Hitting 120 Hz without dropped frames or shader-compilation jank has forced a ground-up rewrite of both 2D vector and 3D mobile/web runtimes.

### 1.1 The 8.33 ms Frame Budget Anatomy

```
0.0 ms         2.0 ms         3.5 ms                 7.5 ms      8.33 ms
├──────────────┼──────────────┼──────────────────────┼───────────┤
│ Input/Gesture│ Pose/Spring/ │ GPU Command Encode & │ Fragment/ │ VSync
│ & State Eval │ Rig Solve    │ Shadow/Transmission  │ Composite │ Present
│   (CPU)      │   (CPU/GPU)  │ & Main Raster (GPU)  │  (GPU)    │
└──────────────┴──────────────┴──────────────────────┴───────────┘
  Target: < 1.5 ms total CPU    Target: < 4.5 ms GPU (mobile TBDR)
```

Three silent killers blow the 8.33 ms budget across platforms:
1. **Runtime JIT Shader Compilation ("First-Frame Jank"):** Compiling complex PBR or vector fragment shaders on first encounter stalls the main thread for 30–300 ms (the exact issue that drove Flutter off Skia onto **Impeller**).
2. **VRAM Bandwidth & Overdraw on Mobile Tile-Based GPUs (TBDR):** Reading/writing full-screen offscreen textures (e.g., multi-pass Gaussian blurs, unoptimized post-processing chains, deep alpha overdraw) burns mobile memory bandwidth and battery.
3. **Host UI Tree Churn:** Triggering DOM layout reflows, React virtual-DOM reconciliation, or Jetpack Compose recompositions on every animation tick instead of writing directly to compositor/draw-phase transforms (`WAAPI`, `CALayer`, `Modifier.graphicsLayer`).

---

### 1.2 Modern 2D Vector GPU Architectures Compared

| Engine / Architecture | Core Rasterization Mechanism | Soft Effects / Glows | Hardware Sweet Spot | Web / Cross-Platform Constraints |
|---|---|---|---|---|
| **Rive Renderer (PLS / Atomic)** | Triangle patch decomposition of cubic paths; uses **Pixel Local Storage (PLS)** / Metal Raster Order Groups / fragment atomics to accumulate exact analytic coverage & blending inside on-chip tile memory | **Native Vector Feathering** (mathematical path softening inside PLS—no offscreen Gaussian blur pass!) | **Mobile & Apple Silicon** (TBDR GPUs with native on-chip tile memory) | Full PLS on web relies on WebGL2 PLS extensions or WebGPU fallbacks; closed-source editor, binary `.riv` |
| **Linebender Vello (Sparse Strips)** | Flattens Béziers → bins & radix-sorts into run-length encoded **Sparse Strips** (`vello_cpu` SIMD/multithreaded + `vello_gpu` WebGPU compute) | Opacity layers, gradients, specialized blurred rounded-rect primitives | **Desktop & WebGPU** discrete GPUs + portable CPU SIMD fallback | Standard-compliant WebGPU / `wgpu` (zero proprietary fragment interlock extensions); Rust/WASM footprint on web |
| **Slug (Eric Lengyel)** | Packs quadratic/cubic glyph curves into GPU buffers; fragment shader evaluates exact curve roots per pixel | Crisp infinite zoom & 3D perspective text | Any GPU with fragment shaders (games, 3D UI, HUDs) | Commercial/specialized; primarily text & vector icons rather than full scene graphs |
| **Flutter Impeller** | **AOT-compiled** shaders (GLSL → SPIR-V → Metal/Vulkan binaries baked at build time); zero JIT PSO stalls | Hardware-accelerated blurs, backdrop filters, custom fragment shaders | iOS (Metal) & Android API 29+ (Vulkan) at locked 120 Hz | Dedicated Flutter canvas (does not bind directly to host DOM/UIKit native views) |
| **Native OS Compositors + Shaders** | Core Animation render server (Apple), Compose draw-phase `graphicsLayer` + **AGSL `RuntimeShader`** (Android 13+), Browser Compositor + WAAPI/CSS (Web) | Native backdrop blur (`UIVisualEffectView`, CSS `backdrop-filter`, AGSL shaders) | **Every platform** with 0 KB rasterizer overhead & 100% native text/a11y | Shader authoring differs slightly per platform (MSL vs AGSL vs GLSL/WGSL) |

> **Architectural Takeaway for Agimator:** Agimator's **native host-compositor approach** for 2D/2.5D UI (DOM/WAAPI, UIKit/Core Animation, Compose draw-phase, Flutter) is a massive superpower for bundle size (~22 KB gzip, zero WASM), native text shaping, Dynamic Type, and accessibility—things neither Rive nor Vello can match inside an opaque canvas. Where custom GPU effects are needed (optical glass, liquid goo, caustics, NPR shaders), pairing host layers with tiny **platform-native shaders** (WebGL2/WebGPU on Web, Metal on Apple, **AGSL** on Android 13+) keeps the zero-WASM advantage intact!

---

### 1.3 Modern 3D Real-Time Runtime Architectures by Platform

| Platform | Legacy / Transitional Stack | Modern 2025–2026 Gold Standard | Key Implications for Agimator `scene3d` |
|---|---|---|---|
| **Web** | **WebGL2** (GLSL ES 3.00, single-threaded state machine, no compute shaders) | **WebGPU + WGSL** (compute shaders, storage buffers, bind groups, render bundles, indirect draws; Three.js **TSL**) | Keep tiny WebGL2 backend (~63 KB) as universal zero-dependency baseline; introduce optional **WebGPU** backend for compute skinning, particles, and fluid/NPR shaders |
| **Apple (iOS / macOS / visionOS)** | **SceneKit** (**deprecated** by Apple; maintenance-only, limited custom optical/compute pipeline) | **Metal (`MTKView`) & RealityKit 4** (`LowLevelMesh`, `CustomMaterial`, `ShaderGraphMaterial`, visionOS native spatial integration) | **Critical Strategic Priority:** Plan a clean Apple **Metal / RealityKit** backend for `scene3d`! A direct lightweight Metal renderer (~1,500–2,500 LOC Swift + tiny precompiled `.metallib` AOT shaders) matches WebGL/WebGPU shaders 1:1, guarantees zero JIT jank, runs identically on iOS/macOS/visionOS, and decouples Agimator from SceneKit deprecation |
| **Android** | Software / Canvas 2D projection or bare OpenGL ES 3.0 | **Vulkan / OpenGL ES 3.2 + AGSL** (for 2.5D/UI shaders) or **Google Filament** (mobile-first C++ PBR engine) | For lightweight `.agim` `scene3d`, a clean OpenGL ES 3.0 / Vulkan surface view (or optional Filament adapter) brings full PBR + optical transmission parity with Web & Apple |

---

## Part II — Declarative 2D & 3D Skeletal Rigging Schema (RFC-06)

Existing skeletal formats sit at two awkward extremes: **binary black boxes** (`.riv`, `.glb`, `.moc3`) that humans and AI agents cannot read or diff, or **hyper-verbose DCC dumps** (raw 16-float matrices and thousands of unnormalized vertex indices). Below is a clean, **agent-first declarative rigging schema** designed to extend Agimator's `component` and `scene3d` specs cleanly while maintaining **1e-4 cross-platform conformance**.

### 2.1 Design Principles for Declarative `.agim` Rigging
1. **Zero Hand-Authored Matrices:** Authors/agents declare bones with human-readable local position, rotation, and length (`x, y, rotate, length` in 2D; `position, rotation, scale` in 3D). Runtimes derive bind matrices and **Inverse Bind Matrices (`IBM`)** deterministically at load time.
2. **Closed-Form Deterministic Solvers:** Standardize on **Analytic 2-Bone IK** (exact Law of Cosines) and fixed-iteration **FABRIK** with deterministic canonical tie-breaking so TypeScript, Swift, Kotlin, and Dart match within `1e-4`.
3. **Graceful Scaling from Simple to Complex:** Inline JSON arrays handle stylized UI mascots and low-to-mid-poly characters (< 500 vertices) directly inside `.agim`; high-poly external glTF characters can reference a compact binary `.bin` buffer sidecar inside `.agim` bundles while keeping all bones, IK, states, materials, and timelines in plain diffable JSON.

---

### 2.2 2D Skeletal Rigging & Mesh FFD Schema (`component.rig`)

```jsonc
{
  "component": {
    "rig": {
      "bones": {
        "root":     { "x": 160, "y": 240, "length": 0 },
        "torso":    { "parent": "root", "x": 0, "y": -40, "rotate": "-90deg", "length": 64 },
        "head":     { "parent": "torso", "x": 64, "y": 0, "rotate": 0, "length": 44, "inheritScale": "noScale" },
        "upperArm": { "parent": "torso", "x": 52, "y": 14, "rotate": "135deg", "length": 38 },
        "foreArm":  { "parent": "upperArm", "x": 38, "y": 0, "rotate": "25deg", "length": 34 },
        "antenna":  { "parent": "head", "x": 42, "y": -6, "rotate": "-15deg", "length": 24 }
      },
      "ik": [
        {
          "name": "leftHandReach",
          "bones": ["upperArm", "foreArm"],
          "target": "handTarget",
          "bendPositive": true,
          "softness": 0.08,
          "mix": 1.0
        }
      ],
      "physics": [
        {
          "bone": "antenna",
          "mode": "springAngle",
          "response": 0.28,
          "damping": 0.42,
          "inertia": 0.85,
          "gravity": 0.15,
          "maxAngle": "45deg"
        }
      ]
    },
    "parts": [
      {
        "name": "capeMesh",
        "type": "mesh2d",
        "fill": "token:brand.accent.primary",
        "vertices": [[0, 0], [40, 0], [0, 60], [40, 60]],
        "triangles": [[0, 1, 2], [1, 3, 2]],
        "weights": [
          [["torso", 1.0]],
          [["torso", 1.0]],
          [["torso", 0.35], ["root", 0.65]],
          [["torso", 0.35], ["root", 0.65]]
        ]
      }
    ]
  }
}
```

#### Deterministic 2D Analytic 2-Bone IK Spec (Law of Cosines)
Given root joint $A$, upper length $L_1$, lower length $L_2$, target $T$ at distance $d = \text{clamp}(\|T - A\|, |L_1 - L_2| + \epsilon, L_1 + L_2 - \epsilon)$, and `bendPositive ∈ {true, false}`:
1. Base target angle $\alpha = \text{atan2}(T_y - A_y, T_x - A_x)$.
2. Interior angles:
   $$\theta_1 = \arccos\!\left(\text{clamp}\!\left(\frac{L_1^2 + d^2 - L_2^2}{2 L_1 d}, -1, 1\right)\right), \qquad \theta_2 = \arccos\!\left(\text{clamp}\!\left(\frac{L_1^2 + L_2^2 - d^2}{2 L_1 L_2}, -1, 1\right)\right)$$
3. Apply `softness` compression near full extension ($d > L_1 + L_2 - s$) via smooth exponential easing so elbows never snap abruptly into a straight lock.
4. Set world angles `upperAngle = α + (bendPositive ? -θ1 : +θ1)`, `lowerLocalAngle = (bendPositive ? +π - θ2 : -(π - θ2))`, blended by `mix ∈ [0, 1]`.

---

### 2.3 3D Skeletal Skinning, Morph Targets & glTF Bridge (`scene3d`)

```jsonc
{
  "scene3d": {
    "skeletons": {
      "mascotRig": {
        "joints": [
          { "name": "hips",  "position": [0, 0.9, 0] },
          { "name": "spine", "parent": "hips",  "position": [0, 0.25, 0] },
          { "name": "head",  "parent": "spine", "position": [0, 0.35, 0] }
        ],
        "ik": [
          {
            "type": "twoBone",
            "joints": ["leftShoulder", "leftElbow", "leftWrist"],
            "targetNode": "handTarget",
            "poleNode": "elbowPole",
            "mix": 1.0
          }
        ]
      }
    },
    "nodes": [
      {
        "name": "characterBody",
        "type": "skinnedMesh",
        "skeleton": "mascotRig",
        "skinning": "dqs",
        "vertices": [ /* inline or "buffer:mascot.bin#pos" */ ],
        "faces": [ /* inline or "buffer:mascot.bin#idx" */ ],
        "jointIndices": [ /* 4 ints per vertex */ ],
        "jointWeights": [ /* 4 floats per vertex, sum = 1 */ ],
        "morphTargets": {
          "smile":    { "deltas": [ /* sparse [vertexIdx, dx, dy, dz] */ ] },
          "eyeBlink": { "deltas": [ /* sparse [vertexIdx, dx, dy, dz] */ ] }
        },
        "morphWeights": { "smile": 0.0, "eyeBlink": 0.0 },
        "materials": ["characterCel"]
      }
    ]
  }
}
```

#### Smart Sparse Morph Targets & glTF / Spine Importer (`agimator import`)
- **Sparse Morph Encoding:** A facial `eyeBlink` target only moves ~40 eyelid vertices out of 2,000 mesh vertices. Storing sparse `[vertexIdx, dx, dy, dz]` entries shrinks blendshape payloads by **90–98%** and keeps them readable in JSON!
- **Auto-IBM Rule:** Runtimes compute `invBindMatrix[j] = inverse(bindWorldMatrix[j])` once at load time (with optional explicit `invBindMatrices` override when importing non-resting glTF rigs).
- **Bridge Pipeline (`agimator import model.glb` / `character.spine.json`):**
  - Imports glTF 2.0 `skins`, `morphTargets`, `animations`, and PBR/KHR materials (`transmission`, `iridescence`, `dispersion`, `sheen`, `anisotropy`) cleanly into a `.agim` scene—normalizing colors to Agimator theme tokens or slots and wiring `KHR_interactivity` events into Agimator `states`/`triggers`.
  - Imports Spine JSON `bones`, `ik`, `mesh` weights, and timelines into `component.rig` + `mesh2d` parts.

---

## Part III — 120 Hz Determinism & Performance Engineering Rules

To make Sessions 1–4 production-safe across **Web, Apple, Android, React Native, and Flutter**:

1. **Analytical Over Stateful Whenever Possible:**
   - Prefer closed-form expressions (SplitMix64 particles, Gerstner waves, analytical springs, `springBounce`, O(1) inertialization) over frame-rate-dependent Euler loops.
   - Where stateful secondary physics *are* used (`springFollow`, 2D `physics` bones, 1D spring-column water), enforce a **fixed internal sub-step** (e.g., $\Delta t_{\text{fixed}} = 1 / 120\text{ s}$ with accumulator clamping `maxSubSteps = 4`) so 60 Hz, 90 Hz, and 120 Hz displays produce identical physical trajectories.
2. **Quaternion Canonicalization for Conformance:**
   - Before every SLERP between $q_0$ and $q_1$: if $q_0 \cdot q_1 < 0$, negate $q_1$ (shortest arc). If $q_0 \cdot q_1 > 0.9995$, use normalized linear interpolation (`NLERP`) to prevent `sin(θ) → 0` division blowup.
3. **Zero Runtime Shader Stutter:**
   - Pre-compile platform shaders AOT (Metal `.metallib`, Vulkan SPIR-V, cached WebGL2/WGSL uber-shader permutations warmed once at context creation) instead of lazily compiling on state switches.
4. **Strict Draw-Call & Memory Discipline:**
   - Cap uniform bone palettes at 64 joints per draw call (or pack into a float texture / WebGPU storage buffer for larger rigs).
   - Keep `scene3d` optical transmission pass half-resolution (`0.5×` viewport) with mipmapped roughness blur—cutting mobile fragment fill-rate by **75%** while looking visually identical through refractive glass/water!
   - Respect OS accessibility (`Reduce Motion` / `Remove Animations`): collapse spatial displacement, shake, and continuous secondary jiggle while preserving semantic end states and optional confirmation haptics.

---

## Part IV — Master Prioritized Roadmap (Synthesizing Sessions 1–4)

Distilling everything researched across Sessions 1–4 into an actionable, impact-ranked roadmap for Agimator:

| Phase | Initiative | Core Features | Impact | Complexity | Runtime Size Delta |
|---|---|---|---|---|---|
| **Phase 1: High-Craft Motion & Polish** | **RFC-01 + RFC-03 + RFC-05** | `springBounce(d, b)`, `steps(n)`, O(1) `inertial` blend, vector `trimStart`/`trimEnd`, structured `haptic`/`sound` cues & `camera.shake` | **Very High** (instant upgrade across every 2D & 3D file) | Low | +1–2 KB |
| **Phase 2: Interactive Fluid UI & Stylized 3D** | **RFC-02 + RFC-04** | `dragX/Y` + `velocity` + `scrollProgress` + `rubberBand()`, `scene3d` quaternion SLERP, NPR (`cel`, `matcap`, `outline`, `halftone`, `sheen`, `anisotropy`), deterministic Gerstner `waterSurface`, `lookAt` & `springFollow` constraints, 2D SDF `blendRadius` goo | **Very High** (unlocks Liquid Glass, fluid gestures, anime/editorial 3D, optical water) | Medium | +4–7 KB |
| **Phase 3: Apple Metal/RealityKit & Android 3D Parity** | **Renderer Modernization** | Replace deprecated Apple SceneKit backend with AOT **Metal** (or RealityKit `LowLevelMesh` + custom Metal shaders); add **AGSL** shader hooks on Android Compose & full 3D OpenGL ES/Vulkan parity | **Critical** (future-proofs Apple & locks 120 Hz zero-jank across platforms) | Medium–High | Neutral / Smaller |
| **Phase 4: Skeletal Rigging, glTF Bridge & WebGPU Tier** | **RFC-06 + `@agimator/gpu`** | 2D `component.rig` (bones + analytic 2-bone IK + `mesh2d` FFD + spring physics); 3D `skinnedMesh` (LBS/DQS + sparse FACS morph targets) + `agimator import` for glTF 2.0 & Spine JSON; optional **WebGPU** compute tier (Stable Fluids, MLS-MPM/SSFR, XPBD cloth, FFT oceans) | **Transformative** (bridges Agimator into full character & high-end VFX ecosystems) | High | Core untouched; opt-in GPU tier |

---

### Complete Research Library Index

| Session | Document | Focus |
|---|---|---|
| **Session 1** | [industry-animation-techniques.md](industry-animation-techniques.md) | 4-Domain Industry Taxonomy, 12 Principles, Core Math, 2D/3D/Hybrid Survey, Formats Matrix, 2025–2026 Trends, Agimator Gap Map |
| **Session 2** | [rigging-materials-fluids-vfx.md](rigging-materials-fluids-vfx.md) | 2D/3D Rigging (FK/IK, LBS/DQS, FACS, ML Deformer), OpenPBR/MaterialX, Procedural Noise, Water & Fluids (1D Springs → Gerstner → FFT → SWE → Stable Fluids → SPH/PBF → FLIP → MLS-MPM → SSFR), Cloth/Fur/VFX/Juice |
| **Session 3** | [ui-physics-npr-sensory-choreography.md](ui-physics-npr-sensory-choreography.md) | Fluid UI Physics, Perceptual Springs, O(1) Inertialization, Multi-Layer FSMs, NPR/Cel/SDF Face/Halftone/Liquid Glass Shaders, Core Haptics/Android/Web Audio Choreography, RFCs 01–05 |
| **Session 4** | [gpu-runtimes-skeletal-schema-roadmap.md](gpu-runtimes-skeletal-schema-roadmap.md) | GPU Vector/3D Runtimes (Rive PLS, Vello Sparse Strips, Slug, Impeller, AGSL/Filament, Metal/RealityKit vs SceneKit, WebGPU/TSL), 120 Hz Budgets, 2D/3D Skeletal Schema (RFC-06), Master 4-Phase Roadmap |

---

*Last updated: Session 4 (GPU Runtime Architectures, Skeletal Schema RFC-06 & Master Roadmap)*
