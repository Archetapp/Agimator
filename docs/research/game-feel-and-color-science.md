# Deep Dive: Game-Feel Micro-Patterns & Color Science / HDR Pipelines

> **Session 7 Research Report** — Part of the [Industry Animation Techniques](industry-animation-techniques.md) living research series.
> **Scope:** Deep technical & craft reference on fighting/platformer animation frame grammar and tactile micro-patterns (Sakurai, *Guilty Gear*, *Celeste*, *Hollow Knight*, UI translations), modern color science & HDR imaging pipelines (OKLab/OKLCH, linear alpha, Khronos PBR Neutral vs. AgX vs. ACES 2.0, Apple EDR, gamut mapping, blue-noise dithering, APCA), and two concrete `.agim` RFC blueprints (**RFC-11** & **RFC-12**).

---

## Table of Contents

1. [Part I — Fighting & Platformer Animation Craft (Game-Feel Micro-Patterns)](#part-i--fighting--platformer-animation-craft-game-feel-micro-patterns)
2. [Part II — Color Science, Wide Gamut, HDR & Print-to-Screen Pipelines](#part-ii--color-science-wide-gamut-hdr--print-to-screen-pipelines)
3. [Part III — Concrete `.agim` Spec RFCs (RFC-11 & RFC-12)](#part-iii--concrete-agim-spec-rfcs-rfc-11--rfc-12)

---

## Part I — Fighting & Platformer Animation Craft (Game-Feel Micro-Patterns)

No medium scrutinizes motion timing at the single-frame level (`16.67 ms` at 60 Hz, `8.33 ms` at 120 Hz) more rigorously than **fighting games** and **precision platformers**. Their battle-tested micro-patterns turn raw digital inputs into unmistakable tactile weight—and translate directly into world-class product UI craft.

### 1.1 Fighting Game Frame Architecture (*Guilty Gear*, *Street Fighter*, Sakurai)

Every combat action is authored not as a smooth movie clip, but as a **3-phase interactive timing contract** (traditionally counted in 60 fps frames):

| Phase | Purpose | Visual & Timing Craft |
|---|---|---|
| **Startup** | Wind-up / anticipation before contact | Player light attacks: **3–6 frames** (instant feel); heavy/enemy attacks: **14–30+ frames** with exaggerated silhouette telegraph so opponents can visually react within human reaction time (~200–250 ms) |
| **Active** | Climax window where contact / hitbox occurs | **2–6 frames** snapped straight into the strongest, widest peak silhouette (often with a single-frame smear blade, stretched limb, or dynamic scale push) |
| **Recovery** | Follow-through & return to neutral | **8–24+ frames** conveying momentum and commitment—but gated by **Cancel Windows** so skilled players can interrupt cleanly on hit |

#### Core Fighting-Game Craft Rules
1. **Key-Pose Silhouette Clarity (Masahiro Sakurai's Rule):** If you fill the character solid black against white, the viewer must still identify the exact move in **1 frame**. Avoid subtle, realistic torso turns; push limb angles, weapon arcs, and negative space between arms/torso.
2. **Zero-Interpolation Snaps (*Guilty Gear -Strive-*):** Standard 3D auto-splining creates "floaty underwater" transitions between windup and strike. Fighting-game 3D animators **disable interpolation** (stepped poses on 2s/3s, or 1-frame snap straight from anticipation peak to contact peak) so kinetic energy transfers explosively across the gap.
3. **Hitstop (Blockstop) + Micro-Tremor:** Freezing attacker & defender animation for **2–12 frames** on contact—while vibrating only the struck body by `±2–4 px` perpendicular to impact—sells massive inertia without slowing overall game pace.
4. **Impact Frames:** Inserting **1–2 frames** of pure high-contrast ink silhouette, inverted monochrome flash, or radial speed lines at the exact frame of contact amplifies perceived power far beyond realistic physics.
5. **Cancel Windows:** Explicit frame intervals (`cancelableFrom: "active"`) during which a subsequent input immediately cuts out of recovery into the next action—making chained interactions feel razor-sharp instead of sluggishly locked.

---

### 1.2 Precision Platformer Micro-Patterns (*Celeste*, *Hollow Knight*, *Mario*)

Realistic Newtonian physics feels terrible to play. Masterwork platformers systematically **bend physics in favor of human perception and intent**:

| Micro-Pattern | Typical Tuning | How It Works | Why It Feels Magical |
|---|---|---|---|
| **Frame-1 Responsiveness** | `0 frames` windup on player start | Jump/dash launches on the **exact input frame** (put anticipation into enemy telegraphs, never player-initiated movement!) | Controls feel telepathically wired to your fingers |
| **Coyote Time** | `80–120 ms` (5–7 frames) | Allows jumping briefly *after* running off a ledge | Forgives late human timing at cliff edges so players never feel cheated |
| **Jump Buffering** | `100–150 ms` (6–9 frames) | Queues a jump pressed slightly *before* touching ground and fires it on frame 1 of landing | Eliminates dropped inputs during fast rhythmic hopping |
| **Asymmetric Gravity & Jump Cutoff** | Rise `1.0×`, Fall `1.6–2.2×`, Early release `v_y *= 0.45` | Falling accelerates faster than rising; releasing jump early cuts upward velocity immediately | Kills floaty "moon-gravity" sluggishness; gives crisp variable jump height |
| **Apex Anti-Gravity Hang Time** | `|v_y| < threshold` → `0.5×` gravity, `+15%` air accel | Briefly lightens gravity right at the top of a jump arc (*Celeste* signature) | Gives players a split-second of surgical mid-air adjustment |
| **Corner Correction (Nudging)** | `4–8 px` forgiveness window | If the player's head/shins graze a ceiling or ledge corner by a few pixels, slide them smoothly around it | Converts frustrating micro-snags into effortless clearance |
| **Velocity-Scaled Squash & Stretch** | Takeoff `(0.78, 1.28)`, Land `(1.30, 0.72)` | Instant volume-preserving scale impulse on jump/land, decaying back to `(1, 1)` via crisp spring | Conveys physical weight and elasticity without slowing control |
| **Pixel-Art Rotation (`RotSprite`)** | `8×` Scale2x upsample → nearest rotate → downsample | Preserves crisp 1-pixel outlines & clean color clusters when rotating low-res sprites | Eliminates ugly bilinear blur and jagged nearest-neighbor "staircase rot" |

---

### 1.3 Translating Game-Feel Directly Into Product & UI Motion

Every single game-feel micro-pattern has a **direct, high-craft UI product equivalent**:

| Game-Feel Pattern | Product / UI Motion Equivalent |
|---|---|
| **Frame-1 Responsiveness** | Instant tactile press-down (`translateY` + subtle scale/brightness shift on pointer-down frame 0, never waiting for click-up!) |
| **Cancel Windows** | Mid-flight interruptibility: tapping a second tab, dismissing a sheet mid-open, or re-triggering a button never locks out input |
| **Input Buffering** | Queuing a rapid tap made during the final 100 ms of a modal/drawer settle so it fires cleanly instead of being silently swallowed |
| **Coyote Time** | Forgiving **hover safe triangles** (Amazon/macOS submenu diagonal corridors) & generous expanded touch-slop bounds (`+8–12 pt` past visual edges) |
| **Asymmetric Gravity** | **Asymmetric Enter vs. Exit timing:** entrances take ~250–350 ms with smooth deceleration; exits/dismissals accelerate faster (~150–200 ms) so UI gets out of the user's way |
| **Hitstop + Micro-Tremor** | Crisp 1–2 frame settle hold + synchronized haptic click on toggle snap, drag-drop dock lock, or payment confirmation |
| **Apex Hang Time** | Subtle magnetic slow-down right as a dragged card approaches a drop zone or carousel snap detent |

---

## Part II — Color Science, Wide Gamut, HDR & Print-to-Screen Pipelines

Color math is the silent foundation of visual quality in both 2D UI and 3D rendering. Interpolating colors in the wrong space, blending alpha in gamma space, or picking the wrong 3D tonemapper instantly makes animations look muddy, cheap, or off-brand.

### 2.1 Perceptual Color Spaces for Animation Interpolation

When animating a color from `A` to `B` (gradients, theme transitions, status morphs, glowing trails), **which coordinate space you interpolate in** dramatically changes the visual midpoint:

| Color Space | Mathematical Nature | Midpoint Behavior (`Blue → Yellow` or `Red → Cyan`) | Best Use Case |
|---|---|---|---|
| **sRGB (Gamma-Encoded)** | Non-linear display voltages ($\gamma \approx 2.2$) | **Muddy dark gray dead-zone**; uneven perceived speed | Legacy storage only — **avoid** for lighting, alpha blending, or vivid hue fades |
| **Linear sRGB** | Linear photon intensity | Physically accurate light addition, still desaturates across opposing hues | **Mandatory** for 3D lighting, PBR shaders, bloom, blur, and premultiplied alpha compositing |
| **HSL / HSV** | Cylindrical RGB warp | Preserves saturation, but **wildly non-uniform lightness** (pure yellow looks 3× brighter than pure blue at `L = 50%`) | Quick rough authoring only — causes luminance flashes during hue sweeps |
| **OKLab** (Björn Ottosson) | Perceptually uniform Cartesian `(L, a, b)` | Smooth perceived lightness, zero dark dips, clean linear-looking blends without artificial rainbow detours | **Gold standard** for UI color transitions, status morphs, and neutral/brand fades |
| **OKLCH** | Polar form of OKLab `(L, C, H)` | Preserves uniform lightness **and** rich chroma along `shorter` or `longer` hue arcs! | **Gold standard** for vibrant brand gradients, charts, rainbows, and wide-gamut gamut mapping |

> **The Premultiplied Linear Alpha Rule:** Never composite semi-transparent glowing particles, shadows, or blurs in straight-alpha gamma-encoded sRGB—doing so creates dark, muddy halos around bright edges! Always convert to **linear light**, multiply RGB by alpha (`premultiplied`), blend (`src + dst * (1 - srcA)`), and encode back to display transfer function only at final output.

---

### 2.2 Modern 3D View Transforms & Tonemapping (2025–2026)

3D shaders compute physically unbounded **scene-referred linear radiance** (`0.0` to `100.0+`). Mapping that infinite HDR radiance onto a display (`0.0–1.0` SDR or EDR headroom) without destroying colors requires the right **view transform / tonemapper**:

| Tonemapper | How It Handles Bright Saturated Colors | Hue Fidelity on Midtones | Best Domain |
|---|---|---|---|
| **Linear Clip** | Channels clip independently at `1.0` → ugly abrupt neon cyan/yellow/magenta posterization | Exact until clipping | Raw UI 2D only (never HDR 3D) |
| **Reinhard** | Compresses luminance gently (`c / (1 + c)`), washing bright scenes into flat, chalky gray | Drifts dull/muddy | Legacy fallback only |
| **ACES 1.x** | Film-style S-curve; infamous **"Notorious 6"** problem where bright blue LEDs skew purple and bright reds skew orange | Shifts saturated brand hues noticeably | Legacy cinema (being superseded) |
| **ACES 2.0** | Redesigned **JMH volumetric gamut mapping** + modernized Output Transforms eliminating ACES 1.x spectral LED hue skews | Clean, neutral baseline ready for colorist Looks (LMTs) | **High-end film, VFX & multi-camera cinema** |
| **AgX** (Troy Sobotka / Blender 4+) | Inset/outset color rotation matrix smoothly desaturating intense primaries into luminous pastel → pure white like real photochemical film | Slight cinematic contrast & warmth | **Stylized 3D art, games, hero VFX & Blender pipelines** |
| **Khronos PBR Neutral** | Maps base colors **1:1 with zero hue or saturation shift** up to a linear threshold (~`0.76`), then compresses specular highlights cleanly toward white | **100% exact brand/product color fidelity** | **Product 3D, UI 3D (`scene3d`), e-commerce, CAD & brand design systems!** |

> **Key Insight for Product & Brand 3D:** If a brand's signature coral-red or cobalt-blue token is applied to a 3D button or product showcase, ACES 1.x or heavy filmic curves will visibly shift the brand color away from surrounding 2D UI! **Khronos PBR Neutral** solves this completely—making 3D objects match neighboring 2D theme tokens seamlessly while still handling glowing specular reflections and glass caustics cleanly.

---

### 2.3 Wide Gamut, Apple EDR / HDR UI & Print-to-Screen Fidelity

1. **Wide Gamut (Display P3 & Rec. 2020) + Perceptual Gamut Mapping:**
   - Modern Apple, Android OLED, and desktop screens cover **Display P3** (~25% more vivid reds, oranges, and greens than sRGB).
   - When rendering a P3 color onto an sRGB display, naive RGB channel clipping shifts hue awkwardly. Modern CSS Color 4 / rendering pipelines use **OKLCH Chroma Reduction** (holding lightness $L$ and hue $H$ fixed while binary-searching chroma $C$ down until inside target gamut boundary) so fallback colors remain perceptually faithful.
2. **Apple EDR (Extended Dynamic Range) & HDR UI Compositing:**
   - Instead of blinding users by pushing the whole UI to 1,000 nits, Apple's **EDR** keeps standard UI white anchored at comfortable SDR reference (`1.0`, ~100–200 nits) while allowing `float16` Metal/Canvas layers to emit **> 1.0 HDR values** (`1.5–4.0+`) specifically for **specular metallic glints, glass caustics, celebration sparkles, and neon emissive highlights**!
   - When the display lacks HDR headroom (or battery/brightness throttles), EDR scales headroom gracefully back to `1.0` with zero layout or code changes.
3. **Print-to-Screen Brand Consistency & Dark-Mode Polish:**
   - Print (subtractive CMYK / Pantone reflected under D50/D65 light) cannot reach luminous RGB blues/cyans, while screens struggle to reproduce tactile ink richness without glare. Specifying canonical brand tokens in **OKLCH / Display P3** with calibrated **Khronos PBR Neutral** lighting preserves brand parity across print-inspired editorial graphics and interactive 3D.
   - **Blue-Noise / Triangular-PDF Dithering:** Dark-mode UI gradients (`#0E1015 → #1A1E28`) span only ~12 discrete 8-bit integer steps, causing ugly horizontal contour bands. Adding `±0.5 LSB` of **triangular-distribution blue noise** right before 8-bit quantization completely eradicates visible banding at negligible GPU cost!
   - **APCA (Accessible Perceptual Contrast Algorithm):** Unlike WCAG 2.1's polarity-blind luminance ratio (which notoriously misjudges white-on-orange and dark-mode contrast), APCA accounts for **background polarity** (light-on-dark vs dark-on-light), font weight, and spatial frequency—providing a far more accurate contrast guard for animated Light/Dark themes.

---

## Part III — Concrete `.agim` Spec RFCs (RFC-11 & RFC-12)

Extending our 10-RFC foundation ([RFC-01–05](ui-physics-npr-sensory-choreography.md#part-iv--concrete-agim-spec-rfc-blueprints), [RFC-06](gpu-runtimes-skeletal-schema-roadmap.md#part-ii--declarative-2d--3d-skeletal-rigging-schema-rfc-06), [RFC-07–08](typography-dataviz-ai-motion.md#part-iv--concrete-agim-spec-rfcs-rfc-07--rfc-08), [RFC-09–10](procedural-worlds-cinematography-testing.md#part-iv--concrete-agim-spec-rfcs-rfc-09--rfc-10)):

---

### RFC-11: Perceptual Color Interpolation, Wide-Gamut / EDR Tokens & PBR Neutral Tonemapping (`format.md` / `scene3d.md`)

**Goal:** Guarantee zero muddy color fades, exact 2D↔3D brand token color matching, crisp dark-mode gradients, and graceful HDR glint brilliance on XDR/OLED displays.

```jsonc
{
  "timelines": {
    "statusMorph": {
      "duration": 24,
      "tracks": [
        {
          "target": "badge",
          "prop": "backgroundColor",
          "colorSpace": "oklch",
          "hueMode": "shorter",
          "keys": [
            [0, "token:shared.status.info", "springBounce(0.35, 0.0)"],
            [24, "token:shared.status.success"]
          ]
        }
      ]
    }
  },
  "scene3d": {
    "toneMapping": "pbrNeutral",
    "dither": true,
    "edrHeadroomMax": 2.0
  }
}
```

- **Perceptual Color Tracks (`format.md §5`):** Optional `colorSpace: "oklab" | "oklch" | "linearSrgb" | "srgb"` (default `"srgb"` for v0 backwards compatibility; recommended `"oklab"` / `"oklch"` for all new files) with deterministic Björn Ottosson closed-form forward/inverse conversion matching within `1e-4` across TS, Swift, Kotlin, and Dart.
- **Khronos PBR Neutral Default for `scene3d`:** Supports `"pbrNeutral" | "agx" | "aces2" | "none"` plus optional `dither: true` (blue-noise de-banding in dark mode) and `edrHeadroomMax` so `emissive` / specular glints naturally sparkle above `1.0` on Apple EDR & HDR OLED displays while tonemapping gracefully on SDR screens.

---

### RFC-12: Tactile Input Buffering, Cancel Windows & Action Phase Grammar (`components.md` / `format.md`)

**Goal:** Bring fighting/platformer frame-exact responsiveness and zero-drop interaction chaining into `.agim` components, interactive toys, and mini-games.

```jsonc
{
  "component": {
    "triggers": [
      {
        "on": "tap",
        "play": "strike",
        "inputBufferMs": 120,
        "coyoteMs": 90
      }
    ],
    "timelines": {
      "strike": {
        "duration": 26,
        "phases": {
          "startup":  [0, 4],
          "active":   [4, 9],
          "recovery": [9, 26]
        },
        "cancelableFrom": "active",
        "cues": [
          { "at": 4, "emit": "haptic.impact", "hitstopFrames": 3 }
        ]
      }
    }
  }
}
```

- **`phases` & `cancelableFrom`:** Declares semantic `startup` / `active` / `recovery` frame windows; if a buffered input arrives before `cancelableFrom`, the runtime holds it for up to `inputBufferMs` and fires it on the **exact first cancelable frame** (zero dropped rapid taps!).
- **`hitstopFrames`:** Freezes subject playhead progression for $N$ frames at the impact cue while letting micro-shake/particles/haptics execute—selling punchy tactile impact in 1 line of JSON.

---

## Complete 7-Session Industry Animation Research Library

| Session | Document | Key Topics & RFC Blueprints |
|---|---|---|
| **Session 1** | [industry-animation-techniques.md](industry-animation-techniques.md) | 4-Domain Industry Taxonomy, 12 Principles, Core Math, 2D/3D/Hybrid Survey, Formats Matrix, 2025–2026 Trends, Agimator Gap Map |
| **Session 2** | [rigging-materials-fluids-vfx.md](rigging-materials-fluids-vfx.md) | 2D/3D Rigging (FK/IK, LBS/DQS, FACS, ML Deformer), OpenPBR/MaterialX, Procedural Noise, Water & Fluids (1D Springs → Gerstner → FFT → SWE → Stable Fluids → SPH/PBF → FLIP → MLS-MPM → SSFR), Cloth/Fur/VFX/Juice |
| **Session 3** | [ui-physics-npr-sensory-choreography.md](ui-physics-npr-sensory-choreography.md) | Fluid UI Physics, Perceptual Springs, O(1) Inertialization, Multi-Layer FSMs, NPR/Cel/SDF Face/Halftone/Liquid Glass Shaders, Core Haptics/Android/Web Audio Choreography — **RFC-01 to RFC-05** |
| **Session 4** | [gpu-runtimes-skeletal-schema-roadmap.md](gpu-runtimes-skeletal-schema-roadmap.md) | GPU Vector/3D Runtimes (Rive PLS, Vello Sparse Strips, Slug, Impeller, AGSL/Filament, Metal/RealityKit vs SceneKit, WebGPU/TSL), 120 Hz Budgets, 2D/3D Skeletal Schema — **RFC-06** & Master 4-Phase Roadmap |
| **Session 5** | [typography-dataviz-ai-motion.md](typography-dataviz-ai-motion.md) | Kinetic Typography & Variable Font Axes (`GRAD`/`wght`/`opsz`), Safe Split-Text & Rolling Counters, Data-Viz Object Constancy & Staged Transitions (Heer & Robertson, LTTB WebGPU, Sonification), AI-Native Motion Diffusion & MCP Visual-Critic Loops — **RFC-07 & RFC-08** |
| **Session 6** | [procedural-worlds-cinematography-testing.md](procedural-worlds-cinematography-testing.md) | SDF Raymarching (Inigo Quilez), Gray-Scott Reaction-Diffusion, Physarum/Boids, Nishita Sky, FFT Audio Reactivity, Virtual Cinematography (Lenses, DoF, Rack Focus, Dolly Zoom, Cinemachine/Sequencer, Match Cuts), NVIDIA FLIP Visual Regression & 120 Hz Hitch CI — **RFC-09 & RFC-10** |
| **Session 7** | [game-feel-and-color-science.md](game-feel-and-color-science.md) | Fighting & Platformer Frame Craft (Startup/Active/Recovery, Zero-Interp Snaps, Hitstop, Coyote Time, Jump Buffering, Apex Hang, Asymmetric Gravity, RotSprite, UI Translations), Color Science & HDR (OKLab/OKLCH, Linear Premultiplied Alpha, Khronos PBR Neutral vs. AgX vs. ACES 2.0, Apple EDR, Blue-Noise Dithering, APCA) — **RFC-11 & RFC-12** |

---

*Last updated: Session 7 (Game-Feel Micro-Patterns, Color Science / HDR Pipelines & RFCs 11–12)*
