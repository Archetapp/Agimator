# Deep Dive: Procedural Shaders, Virtual Cinematography & Visual Regression CI

> **Session 6 Research Report** — Part of the [Industry Animation Techniques](industry-animation-techniques.md) living research series.
> **Scope:** Deep technical reference on procedural shaders & generative worlds (SDF raymarching, Gray-Scott, Physarum/Boids, Nishita skies, FFT audio reactivity), virtual cinematography & editorial motion grammar (lenses, DoF, rack focus, dolly zoom, virtual cameras, match cuts), cross-platform animation QA & 120 Hz hitch telemetry (NVIDIA FLIP, SwiftShader, JankStats, MetricKit, LoAF), and two concrete `.agim` RFC blueprints (**RFC-09** & **RFC-10**).

---

## Table of Contents

1. [Part I — Procedural Shaders, Generative Worlds & Audio-Reactive Systems](#part-i--procedural-shaders-generative-worlds--audio-reactive-systems)
2. [Part II — Virtual Cinematography, Camera Craft & Editorial Motion](#part-ii--virtual-cinematography-camera-craft--editorial-motion)
3. [Part III — Cross-Platform Determinism, Visual Regression & 120 Hz CI](#part-iii--cross-platform-determinism-visual-regression--120-hz-ci)
4. [Part IV — Concrete `.agim` Spec RFCs (RFC-09 & RFC-10)](#part-iv--concrete-agim-spec-rfcs-rfc-09--rfc-10)

---

## Part I — Procedural Shaders, Generative Worlds & Audio-Reactive Systems

Procedural animation replaces static keyframed meshes and gigabyte asset packs with **compact mathematical rules** executed massively in parallel on the GPU—unlocking infinite resolution, tiny payloads, and organic responsiveness to time, pointers, and live audio.

### 1.1 Signed Distance Field (SDF) Raymarching & Constructive Geometry

Popularized across real-time graphics and creative coding by **Inigo Quilez**, 3D SDF raymarching represents an entire scene as a single pure scalar function $d = f(\mathbf{p})$ returning the signed distance from point $\mathbf{p}$ to the closest surface (`< 0` inside, `0` on surface, `> 0` outside).

- **Sphere Tracing Loop:** Advance along camera ray $\mathbf{p} = \mathbf{o} + t \mathbf{d}$ by $t \mathrel{+}= f(\mathbf{p})$ each iteration until $|f(\mathbf{p})| < \epsilon$ (surface hit) or $t > t_{\max}$ (miss). Typically converges in 32–96 steps.
- **Exact Analytic Primitives & Smooth Booleans:** Spheres, rounded boxes, capsules, tori, and links combine seamlessly via:
  - Union: $\min(d_1, d_2)$
  - Subtraction: $\max(-d_1, d_2)$
  - Intersection: $\max(d_1, d_2)$
  - **Smooth Liquid Morph (`smin`):**
    ```glsl
    float smin(float a, float b, float k) {
      float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
      return mix(b, a, h) - k * h * (1.0 - h);
    }
    ```
    Returning `h` simultaneously lets you blend **materials and colors smoothly** across the melting seam!
- **Domain Operations (Infinite Worlds in 3 Lines of Math):**
  - *Domain Repetition:* `p = p - s * round(p / s)` (or clamped finite repetition) turns one primitive into an infinite cathedral, cityscape, or crystal lattice at $O(1)$ memory cost.
  - *Twist / Bend / Displacement:* Rotating `p.xz` by `k * p.y` twists any solid smoothly; adding `sin(p.x)*sin(p.y)*sin(p.z)` carves organic ripples.
- **Free Lighting Superpowers:**
  - *Analytic Normals:* Tetrahedral finite-difference gradient $\nabla f(\mathbf{p})$ in just 4 evaluations.
  - *Penumbra Soft Shadows:* Track $\min(k \cdot f(\mathbf{p}) / t)$ along the shadow ray—yielding physically soft contact shadows with zero shadow-map aliasing!
  - *Cheap Ambient Occlusion:* Sample $f(\mathbf{p} + h\mathbf{n})$ at 5 tiny steps along the normal; occluded crevices have $f < h$.

---

### 1.2 Emergent Biological & Multi-Agent GPU Simulations

Modern WebGPU / Metal compute pipelines run complex emergent life systems at 60–120 Hz for dynamic hero scenes, generative art, and tactile living wallpapers:

1. **Gray-Scott Reaction-Diffusion:** Two virtual chemicals $U$ and $V$ diffuse and react across a 2D ping-pong compute texture:
   $$\frac{\partial U}{\partial t} = D_u \nabla^2 U - UV^2 + f(1 - U), \qquad \frac{\partial V}{\partial t} = D_v \nabla^2 V + UV^2 - (f + k)V$$
   Simply tuning feed rate $f$ and kill rate $k$ shifts the live surface seamlessly between **mitosis spots, coral mazes, zebra fingerprints, and pulsing solitons**—ideal for animated bump/height/emission maps on 3D objects or brand backdrops.
2. **Physarum Polycephalum (Slime Mold Networks):** 100k–1M compute agents move forward, deposit pheromone into a blurred/decayed trail texture, and steer toward the strongest of 3 forward sensors (`-sensorAngle`, `0`, `+sensorAngle`). Spontaneously self-organizes into glowing vascular/neural transport webs.
3. **Boids Flocking (Craig Reynolds):** Agents sum three local neighborhood steering forces (**Separation**, **Alignment**, **Cohesion**) plus optional target attraction and **Curl Noise** turbulence—using spatial hashing or bitonic sort on GPU storage buffers to handle 50k+ birds, fish, or glowing fireflies smoothly.

---

### 1.3 Procedural Atmospheres, Physical Skies & Terrain

- **Nishita / Bruneton Physical Sky:** Eliminates heavy HDR skybox textures by integrating two real atmospheric scattering laws along view rays:
  - **Rayleigh Scattering ($\propto \lambda^{-4}$):** Air molecules scatter short blue wavelengths strongly, producing crisp azure zenith skies at noon and deep crimson/amber sunsets when sunlight travels through thicker grazing atmosphere.
  - **Mie Scattering (Henyey-Greenstein phase function):** Larger aerosols and water vapor forward-scatter sunlight into the luminous golden **solar aureole** and horizon aerial perspective haze.
- **Volumetric Clouds & Procedural Terrain:** Combine low-frequency Perlin-Worley ("Perlin-eroded Worley") 3D noise with **Beer-Powder** lighting (`(1 - exp(-2*d)) * exp(-d)`) for silver-lined cumulus clouds; use ridged multifractal fBm + slope-masked snow/grass/rock triplanar shading for infinite procedural landscapes.

---

### 1.4 Audio-Reactive Animation (FFT & Onset Choreography)

Raw microphone/music amplitude looks jittery and amateurish when wired directly to scale. Production audio-reactive engines use a **3-stage signal pipeline**:

1. **Logarithmic Perceptual Banding:** Group linear FFT bins (512–2048 samples) into musical octave bands matching human hearing:
   - `subBass` (`20–60 Hz`): deep camera thump, ground pulse, radial shockwaves.
   - `bass` (`60–250 Hz`): primary beat scale, glow intensity, Gray-Scott feed modulation.
   - `mids` (`250 Hz–2 kHz`): vocal/melody wave amplitude, color hue drift, cloth wind.
   - `presence` (`2–6 kHz`): crisp rim/specular sparkle, outline jitter.
   - `brilliance` (`6–20 kHz`): hi-hat micro-particles, starfield twinkle.
2. **Spectral Flux Onset (Beat) Detection:** Measure only the *positive frame-to-frame increase* in spectrum energy $\sum \max(0, E_t(k) - E_{t-1}(k))$ compared against a rolling adaptive mean threshold—firing razor-sharp `audioBeat` trigger impulses even in compressed loud mixes!
3. **Asymmetric Attack / Release Envelopes:** Smooth each band with a **fast attack** (`5–15 ms` so impacts feel locked to the drum hit) and **graceful exponential release** (`120–250 ms` so visuals breathe back smoothly instead of flickering violently).

---

## Part II — Virtual Cinematography, Camera Craft & Editorial Motion

A technically flawless 3D scene still looks "amateur CGI" if the camera floats aimlessly with a default `fov = 60°` lens. Borrowing real-world **cinematography and editing grammar** immediately elevates product showcases, interactive hero scenes, and storytelling sequences.

### 2.1 Virtual Lens Optics & Focus Psychology

Real cameras relate vertical field-of-view to physical lens **focal length $f$** and sensor height $h_s$ (full-frame 35 mm sensor: $36 \times 24\text{ mm}$):
$$\text{fov}_y = 2 \arctan\!\left(\frac{h_s}{2f}\right)$$

| Focal Length (35 mm eq.) | Vertical FOV | Optical Character | Best Product / Animation Use |
|---|---|---|---|
| **14–24 mm** (Wide) | `53°–81°` | Exaggerated perspective convergence, deep perceived space, dramatic foreground scale | Architectural flythroughs, kinetic action, expansive worlds |
| **35–50 mm** (Standard) | `27°–38°` | Neutral, grounded, close to human visual perception | General UI/3D object interaction, honest product staging |
| **85–135 mm** (Telephoto) | `10°–16°` | **Spatial compression** (flattens depth, eliminates ugly perspective warping on boxes/cards/phones!), silky background isolation | Hero product shots (Apple keynote hardware shots!), character portraits, editorial close-ups |

- **Depth of Field (DoF) & Aperture (`f/1.4` – `f/16`):** Shallow aperture (`f/1.8–f/2.8`) isolates the focal subject in tack-sharp clarity while softening cluttered backgrounds into circular or oval **anamorphic bokeh**.
- **Rack Focus:** Smoothly animating `focusDistance` (or swapping `focusNode`) from a foreground object to a background object within one continuous shot directs the viewer's gaze silently without cutting.

---

### 2.2 Camera Movement Vocabulary & Virtual Camera Blending

Every camera move should have a **physical motivation** (mimicking real cinema hardware rather than weightless 6-DOF drone floating):
- **Dolly In / Out:** Moves camera physically along the sightline (changes parallax & perspective—unlike digital zoom!). Builds intimacy or reveals context.
- **Truck / Track:** Moves laterally parallel to the subject—maximizes foreground/midground/background **parallax depth**.
- **Crane / Pedestal:** Smooth vertical lift paired with subtle pitch tilt—establishes grandeur or transitions between spatial elevation layers.
- **Dolly Zoom ("Vertigo" Effect):** Simultaneously varies camera distance $d$ and focal length $f$ while holding subject screen height constant:
  $$d(t) = \frac{W_{\text{subject}}}{2 \tan(\text{fov}_y(t) / 2)}$$
  Subject stays locked in size while the background dramatically expands or collapses—iconic for sudden realization or reveal drama.
- **Organic Handheld Breath:** Layer 2–3 low-frequency Perlin noise octaves (`0.18 Hz` slow breathing sway + `0.7 Hz` micro-stabilization drift, weighted primarily on subtle yaw/pitch/roll rather than ugly XY translation).
- **Virtual Camera Priority Blending (Unity Cinemachine / Unreal Sequencer Pattern):** Instead of hand-keying one fragile master camera across every state, declare **independent named Virtual Cameras** (`heroCam`, `inspectSpineCam`, `openSpreadCam`), each with its own lens, framing deadzone, look-ahead, and damping. Switching active state simply raises the target vcam's priority and blends position, quaternion orientation, FOV, and focus distance via a spring or cubic curve!

---

### 2.3 Editorial Pacing, Match Cuts & Spatial Continuity

- **Match Cuts & Eye-Trace Continuity:** When transitioning between two scenes or app views, keep the primary visual anchor (or exit velocity vector) at the **exact same screen coordinates** across the cut. The viewer's eye never has to hunt across the frame—making fast cuts feel silky rather than jarring.
- **J-Cuts & L-Cuts (Audio–Visual Overlap):**
  - *J-Cut:* Start a subtle UI chime, ambient swell, or voice cue 50–150 ms *before* the visual scene cuts in—dramatically boosting perceived responsiveness.
  - *L-Cut:* Let reverberant audio tail or settling sound carry 100–200 ms *past* the visual snap to glue transitions seamlessly.
- **The 180-Degree Rule & Directional Memory:** Keep navigation axes spatially consistent (forward drills right-to-left or zooms in; back always reverses along the exact inverse vector). Breaking spatial direction forces the brain to rebuild its mental map from scratch.

---

## Part III — Cross-Platform Determinism, Visual Regression & 120 Hz CI

Shipping one declarative animation format across **Web, iOS/macOS, Android, React Native, and Flutter** requires a **three-layer automated verification pyramid** so visual quality and 120 Hz smoothness never regress silently.

### 3.1 Layer 1 — Pure Mathematical Evaluator Conformance (`1e-4`)
- **What it tests:** Keyframe sampling, cubic Bézier inversion, analytical springs (`spring`, `springResponse`, `springBounce`), O(1) inertialization, quaternion SLERP, 2-bone IK / FABRIK, SplitMix64 particles, Gerstner wave heights, and exact cue ordering.
- **Why it comes first:** Runs headless on CPU in **milliseconds** in every language (TypeScript, Swift, Kotlin, Dart) with zero GPU flake—catching 90% of cross-platform drift before a single pixel is rendered.

---

### 3.2 Layer 2 — Perceptual Visual Regression (NVIDIA FLIP & Contact Sheets)

Raw byte-for-byte PNG comparison (`diffPixels == 0`) is notoriously brittle in graphics CI: subpixel font hinting, 1-LSB color rounding, MSAA sample-pattern differences, and GPU vendor trig approximations trigger endless false positives while missing subtle shader shifts.

| Diff Metric | How It Works | Verdict for Animation & Graphics CI |
|---|---|---|
| **Exact Pixel / PSNR / MSE** | Per-channel RGB subtraction | **Poor** — explodes on 1 px AA shifts, blind to perceptual color structure |
| **SSIM / MS-SSIM** | Luminance, contrast, and local structural correlation | **Good** for gross layout/UI regressions; can under-penalize localized bright shader glitches |
| **NVIDIA FLIP** | Perceptual model explicitly calibrated to how humans spot differences when rapidly **flipping** between two rendered images (accounts for viewing distance, spatial contrast sensitivity, and color opponent channels) | **Gold Standard for 2D/3D Graphics & Shaders** — ignores imperceptible driver rounding while immediately flagging specular, shadow, glass refraction, or AA regressions! |

#### Deterministic Headless CI Best Practices
1. **Temporal Contact Sheets:** Rather than diffing only frame 0, render a deterministic grid of key beats (`0%, 25%, 50%, 75%, 100%`) across **Light Mode, Dark Mode, and Reduce Motion** into one compact contact-sheet golden PNG—exposing mid-flight easing, clipping, and theme regressions at a glance.
2. **Eliminate All Sources of Non-Determinism:**
   - Drive animation from an explicit **virtual clock** (`renderAt(frame)`), never wall-clock `Date.now()` / `CADisplayLink`.
   - Seed every PRNG explicitly (SplitMix64); freeze procedural shader dithering/blue-noise offsets to frame index.
   - Pin CI rasterizers: **SwiftShader** (deterministic CPU Vulkan/GLES software rasterizer) on Linux CI containers for WebGL/WebGPU goldens, plus pinned Apple Silicon runners for Metal/CoreText goldens.

---

### 3.3 Layer 3 — 120 Hz Frame-Pacing & Hitch Telemetry CI

Average FPS is a vanity metric: a scene averaging `118.5 fps` over 5 seconds can still include a horrifying **120 ms shader-compilation stall** that ruins user trust. Modern mobile and web pipelines measure **Hitch Time Ratio** (milliseconds of missed-VSync stalls per second of playback; target `< 5 ms/s`, ideally `0 ms/s`):

| Platform | Production & CI Profiling Toolkit | Key Metrics to Gate in CI |
|---|---|---|
| **Apple (iOS / macOS)** | **Instruments (Animation Hitches + Metal System Trace)**, **XCTest `XCTOSSignpostMetric`**, **MetricKit** (field telemetry) | Hitch Time Ratio (`ms/s`), Commit latency (`< 4 ms`), Render Server GPU time (`< 4 ms`), zero runtime PSO compile stalls |
| **Android (Compose / Vulkan)** | **Jetpack JankStats**, **Macrobenchmark `FrameTimingMetric`**, **Perfetto** traces | `frameDurationCpuMs` (`p95 < 5 ms`, `p99 < 8.33 ms`), `frameOverrunMs`, zero recompositions during playback |
| **Web (Chromium / Safari)** | **Long Animation Frames API (`LoAF` / `PerformanceObserver`)**, Chrome DevTools headless trace, WebGPU timestamp queries | Zero LoAFs (`> 50 ms`), JS frame script time `< 2.5 ms`, compositor-only animated properties (zero forced layout/style recalc) |

---

## Part IV — Concrete `.agim` Spec RFCs (RFC-09 & RFC-10)

Completing a clean 10-RFC architecture blueprint across the entire research series:

---

### RFC-09: Virtual Camera Grammar, Depth of Field, Procedural Sky & Audio-Reactive Bindings (`scene3d.md` / `components.md`)

**Goal:** Give `scene3d` director-grade lens craft, smooth multi-camera priority switching, zero-asset physical atmospheres, and music/voice reactivity.

```jsonc
{
  "scene3d": {
    "backdrop": {
      "type": "sky",
      "model": "nishita",
      "sunElevation": "18deg",
      "sunAzimuth": "210deg",
      "turbidity": 2.4
    },
    "cameras": {
      "hero": {
        "focalLengthMm": 85,
        "sensorHeightMm": 24,
        "apertureFStop": 2.2,
        "focusNode": "bookCover",
        "position": [0, 0.2, 6.2],
        "lookAt": [0, 0, 0],
        "handheldBreath": { "amplitude": 0.015, "frequency": 0.22 }
      },
      "closeup": {
        "focalLengthMm": 105,
        "apertureFStop": 1.8,
        "focusNode": "goldFoilBadge",
        "position": [0.6, 0.4, 3.1],
        "lookAt": [0.2, 0.1, 0]
      }
    },
    "states": {
      "front":   { "activeCamera": "hero" },
      "inspect": { "activeCamera": "closeup", "cameraBlend": "springBounce(0.55, 0.08)" }
    }
  }
}
```

- **Lens-Native Optics:** `focalLengthMm` + `sensorHeightMm` resolve deterministically to `fov = 2 * atan(sensorHeight / (2 * focalLength))` for backwards compatibility with existing `camera.fov`, while `apertureFStop` + `focusNode` drive optional bokeh DoF & automatic rack focus!
- **Audio-Reactive Scope Variables (`components.md` & `scene3d.md`):** Optional host-bound normalized signals `audioSubBass`, `audioBass`, `audioMid`, `audioPresence`, `audioBrilliance` (envelope-smoothed `0..1`) and `audioBeat` trigger event—allowing voice-assistant orbs, music players, and live audio badges to react cleanly in declarative expressions with zero custom canvas code.

---

### RFC-10: Perceptual Visual Regression & 120 Hz Verification Harness (`agimator verify`)

**Goal:** Pair Agimator's existing `1e-4` numeric conformance fixtures with standardized perceptual visual diffs and frame-budget CI gates.

```jsonc
{
  "verify": {
    "contactSheetFrames": [0, 0.25, 0.5, 0.75, 1.0],
    "themes": ["light", "dark"],
    "reduceMotion": true,
    "visualMetric": "flip",
    "thresholds": {
      "flipMeanMax": 0.025,
      "flipP99Max": 0.12
    },
    "performanceBudget": {
      "targetHz": 120,
      "p95CpuMs": 2.5,
      "maxHitchMs": 8.33,
      "zeroRecomposition": true
    }
  }
}
```

- **`agimator verify --visual`:** Renders deterministic headless Light/Dark/ReduceMotion contact sheets via virtual clock, diffs against checked-in baselines using **NVIDIA FLIP** (emitting an interactive heatmap PNG on failure so developers & AI agents see *exact* changed pixels), and validates `1e-4` evaluator parity across TypeScript, Swift, Kotlin, and Dart.
- **`agimator verify --perf`:** Runs automated headless LoAF / XCTest Hitch / Android Macrobenchmark suites against declared `performanceBudget` thresholds to block 120 Hz regressions in PR CI.

---

## Complete 6-Session Industry Animation Research Library

| Session | Document | Key Topics & RFC Blueprints |
|---|---|---|
| **Session 1** | [industry-animation-techniques.md](industry-animation-techniques.md) | 4-Domain Industry Taxonomy, 12 Principles, Core Math, 2D/3D/Hybrid Survey, Formats Matrix, 2025–2026 Trends, Agimator Gap Map |
| **Session 2** | [rigging-materials-fluids-vfx.md](rigging-materials-fluids-vfx.md) | 2D/3D Rigging (FK/IK, LBS/DQS, FACS, ML Deformer), OpenPBR/MaterialX, Procedural Noise, Water & Fluids (1D Springs → Gerstner → FFT → SWE → Stable Fluids → SPH/PBF → FLIP → MLS-MPM → SSFR), Cloth/Fur/VFX/Juice |
| **Session 3** | [ui-physics-npr-sensory-choreography.md](ui-physics-npr-sensory-choreography.md) | Fluid UI Physics, Perceptual Springs, O(1) Inertialization, Multi-Layer FSMs, NPR/Cel/SDF Face/Halftone/Liquid Glass Shaders, Core Haptics/Android/Web Audio Choreography — **RFC-01 to RFC-05** |
| **Session 4** | [gpu-runtimes-skeletal-schema-roadmap.md](gpu-runtimes-skeletal-schema-roadmap.md) | GPU Vector/3D Runtimes (Rive PLS, Vello Sparse Strips, Slug, Impeller, AGSL/Filament, Metal/RealityKit vs SceneKit, WebGPU/TSL), 120 Hz Budgets, 2D/3D Skeletal Schema — **RFC-06** & Master 4-Phase Roadmap |
| **Session 5** | [typography-dataviz-ai-motion.md](typography-dataviz-ai-motion.md) | Kinetic Typography & Variable Font Axes (`GRAD`/`wght`/`opsz`), Safe Split-Text & Rolling Counters, Data-Viz Object Constancy & Staged Transitions (Heer & Robertson, LTTB WebGPU, Sonification), AI-Native Motion Diffusion & MCP Visual-Critic Loops — **RFC-07 & RFC-08** |
| **Session 6** | [procedural-worlds-cinematography-testing.md](procedural-worlds-cinematography-testing.md) | SDF Raymarching (Inigo Quilez), Gray-Scott Reaction-Diffusion, Physarum/Boids, Nishita Sky, FFT Audio Reactivity, Virtual Cinematography (Lenses, DoF, Rack Focus, Dolly Zoom, Cinemachine/Sequencer, Match Cuts), NVIDIA FLIP Visual Regression & 120 Hz Hitch CI — **RFC-09 & RFC-10** |

---

*Last updated: Session 6 (Procedural Shaders, Virtual Cinematography, Visual Regression CI & RFCs 09–10)*
