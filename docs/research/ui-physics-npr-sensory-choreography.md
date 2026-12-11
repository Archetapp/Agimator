# Deep Dive: Fluid UI Physics, NPR Craft, Sensory Choreography & `.agim` RFC Blueprints

> **Session 3 Research Report** — Part of the [Industry Animation Techniques](industry-animation-techniques.md) living research series.
> **Scope:** Deep technical reference on interruptible UI physics & advanced state machines, stylized/hybrid 2D–3D NPR shaders, cross-platform haptics & procedural sound choreography, and five concrete `.agim` specification RFC blueprints grounded in Agimator's existing architecture.

---

## Table of Contents

1. [Part I — Fluid UI Physics, Interruptibility & Advanced State Machines](#part-i--fluid-ui-physics-interruptibility--advanced-state-machines)
2. [Part II — Stylized / Hybrid 2D–3D Craft & NPR Shaders](#part-ii--stylized--hybrid-2d3d-craft--npr-shaders)
3. [Part III — Audio, Haptics & Multi-Sensory Motion Choreography](#part-iii--audio-haptics--multi-sensory-motion-choreography)
4. [Part IV — Concrete `.agim` Spec RFC Blueprints](#part-iv--concrete-agim-spec-rfc-blueprints)

---

## Part I — Fluid UI Physics, Interruptibility & Advanced State Machines

Great interactive motion feels like an extension of the user's hand rather than a movie playing inside a box. Four mathematical pillars separate genuinely fluid interfaces from fixed-duration tweening.

### 1.1 Perceptual Springs & Exact Velocity Inheritance

Raw spring parameters `(mass, stiffness, damping)` are hostile to designers because changing stiffness alters both speed and bounce simultaneously. Modern systems (iOS 17+ SwiftUI `Spring`, Motion/Framer) expose **perceptual duration $D$** and **bounce $B \in [-1, 1]$** (with normalized mass $m = 1$):

$$k = \left(\frac{2\pi}{D}\right)^2, \qquad \zeta = 1 - B, \qquad c = \frac{4\pi (1 - B)}{D}$$

- $B = 0 \Rightarrow \zeta = 1.0$: **Critically damped** (fastest settle with zero overshoot — sheets, drawers, tabs).
- $B > 0 \Rightarrow \zeta < 1.0$: **Underdamped** (lively elastic bounce — cards, badges, toggles; $B \in [0.15, 0.35]$ is the product UI sweet spot).
- $B < 0 \Rightarrow \zeta > 1.0$: **Overdamped** (viscous, heavy settle — weighted dials, luxury transitions).

#### Analytical State Advancement (Zero Integration Drift)
Given displacement from target $x_0 = x_{\text{current}} - x_{\text{target}}$ and live velocity $v_0$ at interruption time $t = 0$, the exact position $x(t)$ and velocity $v(t) = \dot{x}(t)$ at any elapsed time $t$ are closed-form (for $\omega_0 = \sqrt{k}$):

- **Underdamped ($\zeta < 1$, $\omega_d = \omega_0\sqrt{1-\zeta^2}$):**
  $$x(t) = x_{\text{target}} + e^{-\zeta\omega_0 t}\left(x_0 \cos(\omega_d t) + \frac{v_0 + \zeta\omega_0 x_0}{\omega_d}\sin(\omega_d t)\right)$$
- **Critically Damped ($\zeta = 1$):**
  $$x(t) = x_{\text{target}} + e^{-\omega_0 t}\left(x_0 + (v_0 + \omega_0 x_0)t\right)$$
- **Overdamped ($\zeta > 1$, $\omega_d = \omega_0\sqrt{\zeta^2 - 1}$):**
  $$x(t) = x_{\text{target}} + e^{-\zeta\omega_0 t}\left(x_0 \cosh(\omega_d t) + \frac{v_0 + \zeta\omega_0 x_0}{\omega_d}\sinh(\omega_d t)\right)$$

**Why this matters:** Whenever a user interrupts a transition mid-flight (or changes target state rapidly), the engine simply evaluates current $(x_{\text{live}}, v_{\text{live}})$ and feeds them as $(x_0, v_0)$ toward the new $x_{\text{target}}$. Direction reverses smoothly along a physical arc with **continuous $C^1$ velocity** and zero snap!

### 1.2 Gesture Momentum Projection & Rubber-Banding

- **Exponential Deceleration Projection (Apple `UIScrollView` model):**
  When a finger lifts with release velocity $v_0$ (points/sec) and per-millisecond deceleration rate $d$ (`0.998` normal, `0.990` fast), the projected resting point is exact in closed form:
  $$x_{\text{projected}} = x_0 - \frac{v_0 / 1000}{\ln(d)}$$
  Use $x_{\text{projected}}$ to pick which detent (closed vs. half-sheet vs. full-sheet, or which carousel card) the user *intended* to reach, then hand $v_0$ directly into the spring targeting that detent!
- **Rubber-Banding (Asymptotic Overscroll Resistance):**
  When dragging past a boundary by raw overscroll $x > 0$ along a container dimension $d$ (with stiffness constant $c \approx 0.55$):
  $$f(x) = \frac{x \cdot c \cdot d}{d + c \cdot x}$$
  Slope starts near $c$ right at the boundary and smoothly flattens toward asymptotic limit $d$ without ever feeling like hitting a brick wall.

### 1.3 O(1) Inertialization (Replacing Expensive Crossfades)

Traditional state machines blend transitions by evaluating **both** the outgoing clip and the incoming clip simultaneously over a blend window—which explodes when a user clicks rapidly across 4 states in 300 ms. **Inertialization** (pioneered in *Gears of War 4* / Unreal Engine 5) evaluates **only the new target animation** while smoothly decaying the instantaneous discontinuity offset $(x_0, v_0)$:

1. At transition time $t = 0$, capture the instantaneous error between the outgoing pose and the new target pose:
   $$\Delta x_0 = x_{\text{old}}(0) - x_{\text{new}}(0), \qquad \Delta v_0 = \dot{x}_{\text{old}}(0) - \dot{x}_{\text{new}}(0)$$
2. Decay that error $\Delta x(t) \to 0$ over duration $T$ using either:
   - **Critically-Damped Spring Decay** (infinite smoothness, $C^1$, tiny state — just store $\Delta x_0, \Delta v_0$ per channel):
     $$\Delta x(t) = e^{-\omega t}\left(\Delta x_0 + (\Delta v_0 + \omega \Delta x_0) t\right), \qquad \omega \approx \frac{5}{T}$$
   - **Quintic Polynomial Decay** (exact zero position, velocity, and acceleration at $t = T$, with optional overshoot clamp):
     $$\Delta x(t) = A t^5 + B t^4 + C t^3 + \frac{a_0}{2} t^2 + v_0 t + x_0$$
3. Output $x_{\text{final}}(t) = x_{\text{new}}(t) + \Delta x(t)$.

**Result:** Interrupting a transition 10 times per second still costs **$O(1)$** (one active clip + one scalar offset decay per animated channel), with zero blend-tree stack explosion and guaranteed velocity continuity.

### 1.4 Layout, Shared-Element & Scroll-Driven Choreography

- **FLIP (First, Last, Invert, Play):**
  1. **First:** Read `rectA = el.getBoundingClientRect()`.
  2. **Last:** Commit layout change; read `rectB = el.getBoundingClientRect()`.
  3. **Invert:** Apply transform `translate(rectA.x - rectB.x, rectA.y - rectB.y) scale(rectA.w/rectB.w, rectA.h/rectB.h)` (correcting child counter-scale to prevent text/border distortion, or animating border-radius inversely).
  4. **Play:** Animate transform to identity via spring or WAAPI on the GPU compositor thread.
- **Native Shared-Element Pipelines:**
  - *Web:* `document.startViewTransition()` snapshots `old` and `new` states into pseudo-elements (`::view-transition-group`, `::view-transition-old`, `::view-transition-new`) and crossfades/morphs matching `view-transition-name` boxes on the compositor.
  - *Apple:* SwiftUI `.matchedGeometryEffect(id:in:)` & iOS 18+ `.navigationTransition(.zoom(...))`.
  - *Android:* Jetpack Compose `SharedTransitionLayout` + `Modifier.sharedElement` / `Modifier.sharedBounds`.
- **Scroll-Driven Animation Choreography:**
  Binding animation progress $p \in [0, 1]$ directly to container scroll offset (`animation-timeline: scroll()`) or element viewport intersection (`view()` with `entry`, `cover`, `contain`, `exit` ranges) turns passive scrolling into tactile scrubbing. Production rule: **never hijack native scroll physics** (avoid JS wheel-event scroll-jacking); instead attach compositor-driven visual transforms to native scroll progress with subtle clamped parallax (`0.85x–1.15x`) and sticky pinned stages.

### 1.5 Advanced State Machines & Reactive Logic

Scaling beyond simple single-state UI transitions requires four architectural upgrades:

1. **Multi-Layer Concurrent State Machines:** Separate orthogonal concerns onto parallel layers—e.g. *Layer 0 (Base Posture: idle/active/disabled)*, *Layer 1 (Micro-Interaction: hover/press)*, *Layer 2 (Status Overlay: loading spinner / badge pulse)*. Each layer targets disjoint channels or combines additively so $3 \times 3 \times 3$ combinations require 9 states instead of 27.
2. **1D & 2D Continuous Blend Spaces:** Instead of discrete state flips, map a continuous parameter (slider `0..1`, cursor `(pointerX, pointerY)`, audio volume, password strength) to weighted interpolation across 2+ timelines or poses (e.g., 2D Cartesian/barycentric triangle blend for 8-way character look/lean).
3. **Hysteresis & Deadzones:** Add asymmetric enter/exit thresholds (e.g., enter `expanded` at `scroll > 0.55`, exit at `scroll < 0.45`) and tiny input deadzones to prevent nauseating rapid state oscillation near decision boundaries.
4. **Auto-Resetting Triggers & Exit Times:** Distinguish level-triggered booleans (`hovered == true`) from edge-triggered impulses (`onClick` trigger consumed once per transition), plus optional `exitTime` so a celebratory jump finishes its landing beat before returning to `idle`.

---

## Part II — Stylized / Hybrid 2D–3D Craft & NPR Shaders

Modern stylized 3D—from *Guilty Gear Strive* and *Genshin Impact* to *Spider-Verse*, *Arcane*, and *Klaus*—achieves iconic 2D artistry inside 3D spatial pipelines by deliberately **overriding realistic lighting math**.

### 2.1 Anime & Graphic Cel Shading Techniques

- **Custom Face Normal Editing (*Guilty Gear* / *Granblue Fantasy*):** Raw 3D facial geometry produces realistic, often unflattering nose and cheek shadows that break anime appeal. Technical artists **transfer normals** from a simplified smooth ellipsoid/sphere onto the face mesh (preserving eye sockets/mouth edges), yielding clean, graphic shadow silhouettes from any light angle.
- **2D SDF Face Shadow Maps (*Genshin Impact* / *Honkai: Star Rail*):** Even cleaner than edited normals! Artists paint a single grayscale **Signed Distance Field threshold map** of the face shadow progressing from front-lit (`0.0`) to side-lit (`0.5`) to back-lit (`1.0`). In the fragment shader, compare the map value against the horizontal dot product between the head's forward/right vectors and the directional light—flipping UV `x` depending on whether light comes from left or right. Result: **hand-painted anime face shadows across 360° of lighting with zero geometric artifacts**.
- **1D/2D Cel Ramp LUTs & Shadow Hue Shifting:** Map wrapped diffuse `(dot(N, L) * 0.5 + 0.5)` into a tiny 1D/2D ramp texture. Rather than multiplying base color by dark gray (which looks muddy), shift shadow bands slightly cooler (toward blue/violet) and increase saturation right along the terminator (the *terminator subsurface band* mimicking skin scatter).

### 2.2 Stylized Outlines: Three Production Approaches

| Method | How It Works | Pros | Cons / Mitigations |
|---|---|---|---|
| **Inverted Hull** | Draw mesh a second time with front-face culling, extruding vertices outward along normals (`pos += N * width`) in ink color | Crisp silhouette, stable across frames, per-vertex width control via vertex color, distance-compensated thickness | Split hard-edge normals create corner gaps → bake **averaged smooth normals** into vertex tangents/UV channel for extrusion! |
| **Screen-Space Sobel (Depth + Normal)** | Full-screen post pass running 3×3 Sobel edge kernels over linear **Depth** (outer silhouette) and **View-Space Normals** (inner creases) + optional **Object ID** | Captures internal folds & crisp geometric intersections automatically with zero extra mesh geometry | Grazing planes cause depth-threshold false positives (mitigate by modulating depth threshold with `1 - N·V`) |
| **3D-Space Rigged 2D Strokes** | Author actual vector strokes in 3D space (**Blender Grease Pencil**, *Spider-Verse* ink curves) weighted to skeleton bones | Expressive hand-drawn calligraphy, variable line weight, dynamic line boil, authentic comic ink | Artist-intensive; requires careful depth-offsetting to prevent z-fighting with underlying 3D skin |

### 2.3 Halftones, Hatching & Print Artifacts

- **Screen-Space Halftone & Ben-Day Dots:** Rotate screen coordinates by classic print screen angles (e.g., $45^\circ$ for monochrome or $15^\circ / 75^\circ / 0^\circ / 45^\circ$ for CMYK separation), tile into cells (`fract(uv * freq) - 0.5`), and draw an anti-aliased circle (`smoothstep`) whose radius grows as luminance drops (`radius = sqrt(1.0 - lum) * scale`).
  - *Spider-Verse Depth of Field:* Instead of blurring out-of-focus background areas smoothly, drive halftone dot scale and subtle cyan/magenta RGB channel separation by Circle-of-Confusion (CoC) distance!
- **Real-Time Cross-Hatching (Tonal Art Maps — TAM):** Pre-generate a 6-tone mipmapped sequence of seamless ink hatching strokes (from sparse single parallel lines in light midtones to dense cross-hatched ink in deep shadows) where darker mip levels strictly include all strokes of lighter levels—guaranteeing temporally coherent, zero-swimming comic shading during camera motion.

### 2.4 Mixed Cadence, Smear Geometry & Painterly Hybrid Pipelines

- **Mixed Frame-Rate Quantization ("On Twos / Threes / Fours"):** Quantize evaluation time `t_stepped = floor(t * steppedFps) / steppedFps` on character pose tracks (e.g., 12 fps or 8 fps) while letting camera motion, cloth, and particle FX evaluate smoothly at 24/60/120 fps. Creates punchy, graphic silhouette readability without choppy camera pans.
- **3D Smear Geometry & Dry-Brush Trails:** On 1–2 high-velocity frames, either trail vertices behind their previous frame position weighted by `dot(N, -velocity)` in a vertex shader (procedural 3D smear), or swap in a sculpted multi-limb/stretched smear mesh + hand-painted dry-brush alpha card.
- **Painterly 3D (*Arcane*):** Paint directional brushstrokes directly into albedo **and** roughness/normal maps, lock hard graphic specular shapes, avoid noisy high-frequency micro-bump, and layer 2D hand-animated VFX (smoke puffs, sparks, water splashes) in world-space planes so 2D and 3D share one cohesive illustrative language.
- **Volumetric 2D Relighting (*Klaus* / KLaS):** Track key structural anchors on hand-drawn 2D cels to deform soft directional light/shadow shape masks + bounce rim fills + subsurface edge bleeds per frame—bringing rich 3D lighting mood to authentic hand-drawn 2D linework.
- **Optical "Liquid Glass" (Spatial & Modern OS UI):** Combine: (1) multi-pass blurred/refracted backdrop sampled with lens-edge UV distortion (stronger near rounded-rect SDF perimeter than center), (2) subtle chromatic R/G/B dispersion along the curved bevel, (3) view/pointer-reactive specular Fresnel rim highlight along the top/leading edge, and (4) luminance-adaptive tinting so foreground text always meets WCAG contrast regardless of background imagery.

---

## Part III — Audio, Haptics & Multi-Sensory Motion Choreography

Motion without synchronized touch and sound feels weightless—like watching a movie on mute. Multi-sensory choreography treats **visuals, haptics, and audio as a single unified physical event**.

### 3.1 Cross-Modal Timing & Perceptual Sync

- **Perceptual Fusion Window:** Humans fuse sight, touch, and sound into one "physical object" only when they arrive within **~15–25 ms** (roughly 1–1.5 frames at 60 Hz). Beyond ~40–50 ms, the brain registers lag and the UI feels hollow or cheap.
- **Choreography Principle:** Anchor cues to **physical state events**, not arbitrary timers:
  - *Anticipation / Press-down:* Low-intensity, slightly soft transient (`intensity: 0.4, sharpness: 0.3`) + muted tactile click.
  - *Detent / Threshold Crossing:* Razor-crisp micro-tick (`intensity: 0.35, sharpness: 0.85`) as a slider crosses a notch or a drag enters a drop target.
  - *Impact / Landing:* Peak amplitude transient on the exact zero-crossing/impact frame (`intensity: 0.8–1.0`, sharpness matched to material: `0.2` rubber/wood thud vs. `0.9` glass/metal clink).
  - *Continuous Friction / Charge:* Sustained `continuous` haptic envelope whose intensity & sharpness ramp dynamically alongside scale/shake/charge progress.

### 3.2 Cross-Platform Haptic Capabilities & Mapping

| Concept | Apple Core Haptics / AHAP (iOS) | Android `VibrationEffect.Composition` (API 30+) | Web / Fallback |
|---|---|---|---|
| **Crisp Click / Toggle** | `hapticTransient` (`intensity: 0.6, sharpness: 0.85`) | `PRIMITIVE_CLICK` (`scale: 0.6`) | Subtle synthesized UI click (Web Audio) |
| **Picker / Slider Detent** | `hapticTransient` (`intensity: 0.35, sharpness: 0.75`) | `PRIMITIVE_TICK` / `PRIMITIVE_LOW_TICK` (`scale: 0.4`) | Subtle high-passed tick |
| **Heavy Impact / Thud** | `hapticTransient` (`intensity: 0.95, sharpness: 0.15`) | `PRIMITIVE_THUD` (`scale: 0.95`) | Visual hitstop + low thump audio |
| **Charge / Rising Tension** | `hapticContinuous` + `CHHapticParameterCurve` ramping intensity `0.2 → 0.9`, sharpness `0.2 → 0.8` | `PRIMITIVE_SLOW_RISE` / `PRIMITIVE_QUICK_RISE` | Rising pitch synth / visual micro-vibration |
| **Drop / Dismiss** | Short downward sharpness transient + soft tail | `PRIMITIVE_QUICK_FALL` | Soft descending filtered whoosh |
| **Celebration / Double-Tap** | Sequenced AHAP JSON pattern (`0ms` soft, `90ms` crisp peak) + coupled `.audioCustom` | Chained `.addPrimitive(..., delayMs)` composition | Coupled visual burst + chime |

> **Hardware Reality Check:** High-end iPhones (Taptic Engine) and flagship Android devices (Linear Resonant Actuators — LRAs) start and stop in < 5 ms, making crisp micro-ticks feel magical. Budget Android devices with Eccentric Rotating Mass (ERM) motors spin up slowly—so cross-platform engines must check `arePrimitivesSupported()` and gracefully fall back to coarse `HapticFeedbackConstants` rather than playing muddy 50 ms buzzes on every scroll tick.

### 3.3 Procedural UI Sound Design (Zero-Asset Foley)

Shipping 40 `.wav`/`.mp3` files bloats bundles and sounds repetitive when triggered rapidly. Modern high-craft apps synthesize lightweight **procedural foley** directly via Web Audio API / AVAudioEngine / Android Oboe:
- **Mechanical Switch Click:** 4–8 ms white-noise burst through a high-Q bandpass filter (2.5–4 kHz) + 12 ms pitch-dropping sine thump (`180 Hz → 60 Hz`).
- **Bubble / Liquid Pop:** 35–60 ms sine wave sweeping *upward* rapidly (`280 Hz → 720 Hz`) with exponential gain decay (mimics the Minnaert acoustic resonance of a bursting air bubble!).
- **Velocity-Coupled Volume & Pitch:** Scale gain by `clamp(velocity / maxVel, 0.2, 1.0)` and randomize/escalate pitch slightly (`±3%` micro-variation prevents machine-gun ear fatigue; pentatonic upward steps `+0, +2, +4, +7, +9, +12 semitones` make streak counters and multi-step onboarding feel euphoric).
- **Reduce Motion & Accessibility Alignment:** When `prefers-reduced-motion` is enabled, spatial movement should collapse to crossfades or `skipToEnd`, while **semantic sensory cues** (confirmations, errors, completion chimes/haptics) can optionally remain intact (controlled by policy) so users still receive crisp state confirmation.

---

## Part IV — Concrete `.agim` Spec RFC Blueprints

Building directly on Agimator's existing specifications ([format.md](file:///Users/jareddavidson/Documents/Agimator/spec/format.md), [components.md](file:///Users/jareddavidson/Documents/Agimator/spec/components.md), [scene3d.md](file:///Users/jareddavidson/Documents/Agimator/spec/scene3d.md)), here are **five focused, schema-ready RFC candidates** that unlock massive industry capability while preserving plain diffable JSON, zero WASM, and `1e-4` cross-platform conformance.

---

### RFC-01: Perceptual Springs, Stepped Cadence & O(1) Inertialization (`format.md` / `components.md`)

**Goal:** Add designer-friendly SwiftUI perceptual springs, stylized stepped timing ("on twos/fours"), and glitch-free rapid state switching.

- **New Easing Forms (in `format.md §6`):**
  - `springBounce(duration, bounce)` / `springBounce(duration, bounce, velocity)` — exact conversion to canonical spring ($\omega_0 = 2\pi / D$, $\zeta = 1 - B$, initial velocity `velocity`), matching iOS 17+ SwiftUI `Spring(duration:bounce:)` within `1e-4`.
  - `steps(count)` / `steps(count, "start" | "end")` — quantizes progress into `count` discrete holds across a segment, enabling *Spider-Verse*-style stepped 2s/3s/4s timing on any 2D or 3D track.
- **Inertial Transition Blending (in `components.md §7.1` & `scene3d.md §6.2`):**
  ```json
  {
    "from": "*",
    "to": "hovered",
    "blendMode": "inertial",
    "inertialDuration": 180
  }
  ```
  Captures `(Δx0, Δv0)` at interruption time and decays via critically-damped analytical offset `e^(-ωt) * (Δx0 + (Δv0 + ω·Δx0)t)` with $\omega = 5 / T$ — zero dual-timeline allocation and guaranteed $C^1$ velocity continuity across rapid re-triggering.

---

### RFC-02: Continuous Gestures, Velocity Handoff & Scroll Bindings (`components.md §7.3`)

**Goal:** Extend Agimator's existing reactive `bindings` (`pointerX`, `pointerY`) with drag, velocity projection, rubber-banding, and scroll-driven scrubbing.

- **New Reactive Scope Variables:**
  - `dragX`, `dragY` (live pointer displacement in component points while dragging)
  - `velocityX`, `velocityY` (instantaneous release velocity in points/sec)
  - `scrollProgress` (`0..1` viewport/scroll container progress supplied natively by CSS Scroll-Driven / UIScrollView / Compose `ScrollState`)
- **New Pure Expression Helper (`format.md §4.1`):**
  - `rubberBand(x, dim, c)` $\equiv \text{sign}(x) \cdot \frac{|x| \cdot c \cdot \text{dim}}{\text{dim} + c \cdot |x|}$
  - `project(pos, vel, decel)` $\equiv \text{pos} - \frac{\text{vel} / 1000}{\ln(\text{decel})}$
- **Example Declarative Card Drag + Detent Snap:**
  ```json
  "bindings": [
    {
      "part": "card",
      "field": "translateY",
      "expr": "rubberBand(dragY, height, 0.55)",
      "when": { "dragging": true },
      "spring": "springBounce(0.38, 0.22)"
    },
    {
      "part": "heroTitle",
      "field": "translateY",
      "expr": "mix(40, -20, scrollProgress)"
    }
  ]
  ```

---

### RFC-03: Vector Trim Paths & 2D SDF Liquid Goo (`components.md §3`)

**Goal:** Unlock signature UI line-drawing motion and Dynamic Island-style liquid merging in 2D components.

- **Stroke Trim Properties on `path` parts:**
  - `trimStart` (`0..1`, default `0`), `trimEnd` (`0..1`, default `1`), `trimOffset` (number, wraps mod 1).
  - Animatable in timelines and reactive bindings; maps natively to `CAShapeLayer.strokeStart/strokeEnd` (Apple), SVG `stroke-dasharray/dashoffset` (Web), and Compose `PathMeasure.getSegment` (Android).
- **2D Liquid Merge Group (`blendRadius`):**
  - Optional `"blendRadius": number` on a container group of circles/rounded-rects renders child silhouettes via polynomial SDF `smin(a, b, k)` (or SVG/Metal/AGSL goo filter fallback), enabling crisp liquid toggles, droplet loaders, and Dynamic Island morphs with zero raster assets.

---

### RFC-04: `scene3d` NPR Materials, Quaternion Blend, Gerstner Water & Secondary Constraints (`scene3d.md`)

**Goal:** Elevate `scene3d` beyond rigid PBR objects into stylized art direction, optical water, and lively secondary physics—all in tiny deterministic JSON.

1. **Quaternion Rotation Interpolation:** Add `"rotationMode": "quaternion" | "euler"` (defaulting cleanly for backwards compatibility, recommended `"quaternion"` for new scenes) so multi-axis 3D state transitions use shortest-arc **SLERP** with zero gimbal lock.
2. **OpenPBR + NPR Material Fields (`scene3d.materials`):**
   ```json
   {
     "shading": "cel",
     "celSteps": 3,
     "celShadowColor": "token:shared.surface.shadowTint",
     "outline": { "width": 0.025, "color": "#111118" },
     "halftone": { "scale": 140, "angle": 45, "strength": 0.35 },
     "sheen": 0.6,
     "anisotropy": 0.4,
     "rimColor": "token:shared.accent.glow",
     "rimPower": 3.0
   }
   ```
   Plus `"shading": "matcap"` with procedural or slotted MatCap textures, and new built-in procedural textures (`procedural:voronoi`, `procedural:caustics`, `procedural:fbm`, `procedural:dissolve`).
3. **Deterministic Gerstner `waterSurface` Node (`scene3d.nodes`):**
   ```json
   {
     "name": "poolWater",
     "type": "waterSurface",
     "width": 4,
     "depth": 4,
     "segments": 48,
     "waves": [
       { "dir": [1, 0.3], "amplitude": 0.06, "wavelength": 1.6, "steepness": 0.45, "speed": 1.1 },
       { "dir": [-0.4, 0.9], "amplitude": 0.035, "wavelength": 0.9, "steepness": 0.35, "speed": 1.4 }
     ],
     "caustics": 0.4,
     "materials": ["clearWater"]
   }
   ```
   Closed-form vertex + analytical normal evaluation pairs directly with Agimator's **already-built** `transmission`, `ior: 1.333`, `attenuationColor`, and `backdrop` refraction!
4. **Secondary Constraints (`scene3d.constraints`):**
   - `lookAt`: aims a node (eyeballs, turret, spotlight) smoothly toward another node, camera, or live pointer ray.
   - `springFollow`: drives a secondary node's position/rotation toward a source node via analytical damped spring (dangling tags, floating halos, trailing ribbons).

---

### RFC-05: Structured Multi-Sensory Haptic & Procedural Audio Cues (`format.md §8`)

**Goal:** Upgrade flat `haptic.*` / `sound.*` cue strings into expressive, cross-platform tactile + synthesized audio primitives without requiring audio asset pipelines.

```json
"cues": [
  {
    "at": 12,
    "emit": "haptic.impact",
    "haptic": {
      "kind": "transient",
      "intensity": 0.85,
      "sharpness": 0.25,
      "androidPrimitive": "thud"
    },
    "sound": {
      "preset": "pop",
      "pitch": "1 + 0.08 * streak",
      "gain": 0.65
    }
  },
  {
    "at": 12,
    "emit": "camera.shake",
    "trauma": 0.45,
    "decayMs": 280
  }
]
```

- **Apple:** Compiles directly to `CHHapticEvent` (Core Haptics AHAP) + `AVAudioEngine` synth voice.
- **Android:** Compiles to `VibrationEffect.Composition` (`PRIMITIVE_CLICK`/`TICK`/`THUD`/`QUICK_RISE`/`QUICK_FALL`) + `AudioTrack`/Oboe synth.
- **Web:** Compiles to lightweight Web Audio API oscillator/filtered-noise synthesis (zero `.mp3` fetches) + optional navigator/gamepad vibration.
- **Backwards-compatible:** Hosts that only listen to `emit` names still receive `"haptic.impact"` exactly as in v0.

---

## Summary & Suggested Next Session (Session 4)

Across Sessions 1–3 we now have:
- **Session 1 ([industry-animation-techniques.md](industry-animation-techniques.md)):** Full 4-domain industry taxonomy, 12 principles, foundational math, 2D/3D/hybrid overview, format matrix, 2025–2026 trends, and Agimator gap map.
- **Session 2 ([rigging-materials-fluids-vfx.md](rigging-materials-fluids-vfx.md)):** Deep dive into 2D/3D rigging, FK/IK, LBS/DQS/FACS/ML Deformers, OpenPBR/MaterialX, procedural noise, water & fluid solvers (1D springs → Gerstner → FFT → SWE → Stable Fluids → SPH/PBF → FLIP → MLS-MPM → SSFR), cloth/fur/VFX/juice.
- **Session 3 (this document):** Fluid UI physics, perceptual springs, O(1) inertialization, FLIP/View Transitions, multi-layer state machines, NPR/cel/halftone/Liquid Glass shaders, Core Haptics/Android Composition/procedural audio choreography, and 5 concrete `.agim` RFC blueprints.

**Great candidates for Session 4:**
1. **Deep-Dive Implementation Prototype:** Pick 1–2 of the RFCs above (e.g., `waterSurface` Gerstner waves + NPR `cel`/`outline` in `scene3d`, or `trimStart`/`trimEnd` + `springBounce` + `steps(n)`) and design the exact conformance fixtures & cross-platform shader/evaluator math.
2. **GPU Architecture & Runtime Benchmark Study:** Deep architectural teardown of **Rive Renderer (PLS)** vs **Vello (WebGPU compute)** vs **Slug** vs **Three.js WebGPU/TSL** vs **Core Animation/SceneKit/RealityKit** vs **Compose/Impeller**, with performance budgets for mobile/web 120 Hz.
3. **2D/3D Skeletal Rigging & glTF Bridge Spec:** Exact declarative JSON schema + math spec for bringing lightweight 2D bones/IK/mesh FFD and/or 3D skinned joints + FACS blendshapes into `.agim`.

---

*Last updated: Session 3 (Fluid UI Physics, NPR Shaders, Sensory Choreography & `.agim` RFC Blueprints)*
