# Deep Dive: Kinetic Typography, Data-Viz Choreography & AI-Native Motion Workflows

> **Session 5 Research Report** — Part of the [Industry Animation Techniques](industry-animation-techniques.md) living research series.
> **Scope:** Deep technical & craft reference on kinetic typography and variable font animation, perceptual data visualization choreography (Heer & Robertson to WebGPU telemetry), AI-native & agentic motion pipelines (2025–2026), and two concrete `.agim` RFC blueprints (**RFC-07** & **RFC-08**).

---

## Table of Contents

1. [Part I — Kinetic Typography & Expressive Text Motion](#part-i--kinetic-typography--expressive-text-motion)
2. [Part II — Data Visualization & Animated Chart Choreography](#part-ii--data-visualization--animated-chart-choreography)
3. [Part III — AI-Native & Agentic Motion Workflows (2025–2026)](#part-iii--ai-native--agentic-motion-workflows-20252026)
4. [Part IV — Concrete `.agim` Spec RFCs (RFC-07 & RFC-08)](#part-iv--concrete-agim-spec-rfcs-rfc-07--rfc-08)

---

## Part I — Kinetic Typography & Expressive Text Motion

Typography carries the majority of information in software interfaces, editorial web experiences, and broadcast motion design—yet text is routinely the **hardest** element to animate smoothly at 120 Hz without breaking legibility, layout stability, internationalization, or accessibility.

### 1.1 Variable Font Axes & Continuous Shaping

OpenType Variable Fonts pack a continuous design space into a single compact file, letting runtimes interpolate glyph outlines mathematically rather than snapping between discrete static weights.

| Axis Tag | Name | Motion Role & Best Practice | Layout Reflow Risk |
|---|---|---|---|
| `wght` | **Weight** (`100–900`) | Hover emphasis, scroll-linked editorial headers, rhythmic wave ripples across glyphs | **Medium–High** (glyph advance widths grow unless paired with `GRAD` or monospaced metrics) |
| `GRAD` | **Grade** (custom/Google Fonts standard) | **The UI Secret Weapon:** darkens/thickens strokes *while keeping exact glyph advance widths constant* — zero jitter or line-wrap reflow on hover, active tabs, or Dark/Light theme transitions! | **Zero** |
| `wdth` | **Width** (`75–125%`) | Elastic squash-and-stretch typography, responsive headline fitting, kinetic impact compression | **High** (re-measures line width every frame) |
| `opsz` | **Optical Size** (`8–144`) | Animate in lockstep with `scale` transitions so tiny labels keep open counters while zoomed hero headlines gain crisp high-contrast serifs | **Low–Medium** |
| `slnt` / `ital` | **Slant / Italic** | Kinetic forward lean tied directly to scroll velocity or horizontal drag velocity! | **Zero–Low** |

#### Shaping Engine Mechanics (**HarfBuzz**, **CoreText**, **SkParagraph**)
- Whenever an axis that modifies glyph advances (`wght`, `wdth`) animates, the shaping engine (**HarfBuzz** on Web/Android/Flutter, **CoreText** on Apple) must re-evaluate kerning pairs, OpenType `MVAR` (Metric Variation) tables, and line breaks.
- **120 Hz Performance Rule:** Never animate `font-size` directly on dense paragraphs (forces full layout + raster cache thrash). Instead:
  1. Animate GPU `transform: scale(...)` / `CALayer` / `graphicsLayer` for size changes, or
  2. Use **`GRAD`** (zero width delta) or **monospaced / tabular (`tnum`)** metrics for continuous weight waves, or
  3. Render hero kinetic words as GPU-accelerated vector paths / **Slug** / **MSDF** glyphs when doing extreme 3D perspective zoom or fluid distortion.

---

### 1.2 Split-Text Choreography Without Breaking i18n or Accessibility

Splitting a headline into individual animated pieces ("SplitText" waves, staggered bounces, cascading reveals) is a staple of modern product and web motion—and the #1 source of subtle bugs:

- **The Naive Split Bug:** Running `text.split("")` destroys multi-codepoint **emoji ZWJ sequences** (`👨‍👩‍👧‍👦`), combining accents (`é`), and completely shatters **Arabic, Devanagari, Bengali, and Thai** where adjacent characters shape into contextual ligatures!
- **Production Split Rules:**
  1. **Latin / CJK glyph staggers:** Always segment via Unicode **grapheme clusters** (`Intl.Segmenter` / Swift `Character` / ICU BreakIterator), never UTF-16 code units.
  2. **Complex / RTL scripts:** Automatically fall back to **word-level** or **line-level** masks so connected script shaping stays 100% intact.
  3. **Accessibility Preservation:** Splitting `"Hello"` into 5 child spans makes screen readers spell `"H… E… L… L… O"`. Keep the full original string on the parent container (`aria-label` / `accessibilityLabel`) and mark visual split children `aria-hidden="true"` / `isAccessibilityElement = false`.

---

### 1.3 High-Craft Kinetic Typography Archetypes

1. **Rolling Numeric Counters & Live Tickers (Apple `.numericText`, Stripe, Robinhood):**
   - Enable OpenType **Tabular Figures (`font-feature-settings: "tnum"`)** so every digit `0–9` occupies the exact same horizontal slot—eliminating sideways shudder as numbers tick!
   - Render each digit column inside a tight vertical clip mask (`overflow: hidden`) as an animated drum/slot track sliding **upward** when incrementing and **downward** when decrementing.
   - Stagger digit springs subtly (units digit quickest, higher place values slightly lagged by 15–30 ms) and animate separating commas/currency width smoothly with FLIP or spring layout so `$999 → $1,000` expands gracefully.
2. **Masked Baseline Reveals (Editorial & Product Onboarding):**
   - Wrap each laid-out text line in an `overflow: hidden` baseline box; slide inner text from `translateY(110%)` → `0%` with a subtle `opacity` fade (`0 → 1`) and 40–60 ms per-line stagger. Crisp, timeless, zero visual clutter.
3. **Velocity-Coupled Kinetic Type:**
   - Map live scroll or fling velocity directly to `slnt` (italic lean), `skewX`, or subtle tracking expansion (`letter-spacing`), settling back to neutral via critically damped spring when scrolling stops.
4. **3D Extruded & Path-Bound Type:**
   - Place glyphs along a parameterized cubic Bézier or circular arc using arc-length lookup + analytical tangent rotation (`atan2(dy, dx)`), or extrude SVG glyph outlines into beveled PBR/optical-glass 3D meshes (`scene3d` `extrude` with `evenodd` counters!).

---

## Part II — Data Visualization & Animated Chart Choreography

In data visualization, animation is **not decoration**—it is a **cognitive instrument** that preserves mental models when data filters, sorts, aggregates, or streams in real time.

### 2.1 Perceptual Foundations (Heer & Robertson)

Jeffrey Heer and George Robertson's landmark empirical research (*Animated Transitions in Statistical Data Graphics*) established the core laws of perceptual chart motion:

1. **Object Constancy:** Every visual mark (bar, scatter dot, line series, pie slice) must maintain a **stable semantic identity (`key`)** across updates. When a user sorts a bar chart or filters a time window, their eye tracks the moving bar directly rather than re-reading the entire chart from scratch.
2. **Staged Transitions Beat Simultaneous Morphing:** When multiple visual encodings change at once (e.g., Scatter Plot → Stacked Bar Chart, or filtering + axis rescaling + sorting), animating everything simultaneously creates spaghetti crossings and tracking failures. Breaking transitions into **2–3 rapid, slightly overlapping stages** dramatically cuts cognitive error:
   - *Stage 1 (Exit):* Fade/shrink departing marks (`0–180 ms`).
   - *Stage 2 (Update / Rescale):* Rescale axes and move persisting marks to their new spatial slots (`100–450 ms`).
   - *Stage 3 (Enter):* Grow/fade newly entering marks into their freed slots (`320–550 ms`).
3. **No Dishonest Overshoot on Quantitative Encodings:** Underdamped bouncy springs look great on UI cards, but **never use bouncy overshoot on bar heights, gauge needles, or progress arcs**—because overshooting `$80M` to `$87M` before settling visually reports a **false quantitative value**! Use **critically damped springs ($\zeta = 1, B = 0$)** or crisp ease-out curves for data values.

---

### 2.2 Mark-Specific Interpolation & Choreography Patterns

| Chart / Mark Type | Right Way to Animate | Common Failure Mode to Avoid |
|---|---|---|
| **Bar / Column Charts** | Grow from zero baseline; keep bar identity keyed on sort (`translateX` glide + height interpolation) | Re-indexing bars by array position instead of `id` (breaks object constancy on sort!) |
| **Line & Area Charts** | Initial reveal via arc-length **Trim Path** (`trimEnd: 0 → 1`); updates via point-count resampling + vertical Y glide; live streaming via fixed-domain smooth horizontal shift | Crossfading mismatched SVG paths directly (causes bizarre twisting loops) |
| **Pie / Donut / Radial Gauges** | Interpolate **polar coordinates** (`startAngle`, `endAngle`, `innerRadius`, `outerRadius`) and regenerate arc geometry per frame | Linearly interpolating Cartesian Bézier control points (slices collapse inward into triangles mid-spin!) |
| **Scatter / Bubble Plots** | Smooth 2D `(x, y)` + radius (`sqrt(value)` so **area**, not radius, is proportional to data) + subtle proximity Voronoi hover highlight | Animating `radius ∝ value` (quadratically exaggerates visual differences) |
| **Force-Directed / Network Graphs** | Verlet / Barnes-Hut simulation with smooth **alpha cooling** (`alpha → 0`) and gentle spring re-heat on node drag or topology change | Letting graphs jitter indefinitely or exploding symmetrically on node insertion |
| **Live Telemetry & Streaming Charts** | Lock or smoothly damp Y-axis domain bounds (with hysteresis padding) and shift incoming points continuously at display refresh rate | Re-fitting Y-axis min/max sharply on every incoming tick ("epileptic axis pumping") |

---

### 2.3 High-Volume Telemetry, WebGPU & Accessible Data Motion

When visualizing **100,000 to 10,000,000+ live points** (financial order books, observability metrics, lidar/IoT streams), DOM/SVG elements collapse well below 10 FPS. Modern high-craft data engines use three techniques:

1. **LTTB (Largest Triangle Three Buckets) Downsampling:** Unlike naive averaging (which erases critical anomaly spikes), LTTB selects the single representative point per screen-width bucket that maximizes triangle area with adjacent buckets—**preserving exact visual peaks and valleys** while cutting 1M points down to ~2,000 drawable vertices. On **WebGPU**, LTTB binning runs directly inside compute shaders at 120 Hz.
2. **GPU Instanced Attribute Interpolation:** Store `prevDataBuffer` and `nextDataBuffer` on the GPU; pass a single uniform `uProgress ∈ [0, 1]` to the vertex shader so 500,000 bars or scatter points morph smoothly with **zero CPU per-point loops** and **1 draw call**.
3. **Accessibility & Data Sonification:**
   - Honor `prefers-reduced-motion` by swapping multi-stage spatial animations for instant state updates or quick 150 ms crossfades.
   - Provide concise screen-reader trend summaries (`"Revenue rose 18% from Q1 to Q4, peaking at $4.2M"`) rather than forcing navigation through 300 individual SVG bars.
   - **Data Sonification:** Map normalized Y-values along a hovered/scrubbed series to musical pitch (pentatonic or chromatic scale over Web Audio / Core Audio) with stereo panning for X-position—letting blind and low-vision users literally *hear* spikes, trends, and correlations.

---

## Part III — AI-Native & Agentic Motion Workflows (2025–2026)

By 2025–2026, production animation teams drew a sharp dividing line between **uncontrollable pixel-video generation** (useful for moodboards/storyboards, unusable for interactive apps or production rigs) and **controllable, structured AI-assisted pipelines**.

### 3.1 Controllable Kinematic AI (3D & Character Production)

1. **Keyframe-Conditioned Motion Diffusion (e.g., NVIDIA *Kimodo*, Meta *Make-An-Animation*):**
   - Early text-to-motion models produced floaty, foot-sliding loops that couldn't hit exact staging marks.
   - Modern kinematic diffusion models denoise skeletal trajectories under **hard spatial & temporal constraints** simultaneously: pinned full-body keyframes, sparse hand/foot contacts, 2D ground waypoints, and text style descriptors—exporting standard editable keyframe curves directly into Maya, Blender, or Unreal.
2. **Any-Camera Video-to-Mocap & Instant Retargeting:**
   - Monocular smartphone video feeds directly into markerless 3D pose + hand-finger + facial FACS estimators with physics-based foot-locking, automatically retargeting onto target rigs (MetaHuman, Mixamo, custom skeletons) in seconds.
3. **Physics-Guarded AI & Neural Deformers:**
   - **Cascadeur (`AutoPosing` + `AutoPhysics`):** AI infers secondary joint anatomy while a deterministic physics solver guarantees realistic center-of-mass momentum and ballistic arcs.
   - **ML Deformer / 4D Gaussian Splatting (4D-GS):** Neural networks replace expensive offline FEM muscle/cloth sims or heavy volumetric meshes at 60–120+ FPS while remaining driven by clean explicit skeletons.

---

### 3.2 Agent-Authored Declarative Motion & The Closed-Loop Visual Critic

For **product UI, interactive brand motion, data-viz, and lightweight 2D/3D scenes**, the most transformative 2025–2026 breakthrough is **LLM Agents authoring declarative, schema-validated animation files over MCP (Model Context Protocol)**—validated by an automated **Visual-Critic Feedback Loop**:

```
┌────────────────────┐     MCP (get_spec, list_theme, describe)     ┌───────────────────┐
│  Creative Intent   │ ───────────────────────────────────────────▶ │  Authoring Agent  │
│  (Prompt / Figma)  │                                              │  (Writes .agim)   │
└────────────────────┘                                              └─────────┬─────────┘
                                                                              │ run_batch / apply_patch
                                                                              ▼
┌────────────────────┐    Contact Sheet PNGs (Light + Dark, N keys) ┌───────────────────┐
│   Human Approval   │ ◀─────────── Passes Rubric ───────────────── │ Headless Renderer │
│  (⌘J Staging Dock) │                                              │  + Schema/1e-4 CI │
└────────────────────┘                                              └─────────┬─────────┘
          ▲                                                                   │ Fails Critique
          │                                                                   ▼
          │                                                         ┌───────────────────┐
          └────────────────────── Iterates (1–3 passes) ─────────── │  Multimodal VLM   │
                                                                    │  Visual Critic    │
                                                                    └───────────────────┘
```

#### Why Declarative JSON + MCP Beats Code-Gen or Binary Formats for AI Agents
- **Grounded Schema & Design Tokens:** Instead of hallucinating CSS hacks, raw hex colors, or opaque `.riv` binaries, the agent inspects the exact project theme (`list_theme`) and format spec (`get_spec`) over MCP, emitting valid, diffable JSON patches.
- **No "Blind-Faith" Generation:** Headless rendering (`render_frame`) samples key beats (`0%`, `25%`, `50%`, `75%`, `100%` in both Light and Dark mode) into inspectable frames, letting a multimodal critic catch clipped text, awkward overlap, dead contrast, or stiff timing *before* a human ever sees it.
- **Human-in-the-Loop Agency:** Changes land in a **visual staging review dock** (like Agimator Studio's `⌘J` dock) with live interactive Light/Dark playback, per-edit checkboxes, and atomic one-step undo (`⌘Z`).

#### The 6-Point Automated Visual-Critic Motion Rubric
Any AI visual-critic loop evaluating generated UI/2D/3D animations should verify:
1. **Staging & Silhouette Clarity:** Is the focal subject unmistakably readable at every sampled beat (`0%`, peak action, resting end)?
2. **Light & Dark Theme Contrast:** Do text, icons, shadows, and optical glass rims maintain crisp contrast in *both* themes using semantic tokens?
3. **Timing, Spacing & Energy:** Does the curve use physical springs/easing with proper anticipation and follow-through (no bare robotic linear motion on spatial elements; no dishonest overshoot on data charts)?
4. **Anti-Clipping & Safe Bounds:** Do scaled, rotated, extruded, or peeling elements stay inside safe viewports without unintended truncation or z-fighting?
5. **Typography & i18n Resilience:** Do labels survive longer strings, Dynamic Type scaling, and tabular numeric changes without jitter or overlap?
6. **Accessibility & Budget:** Does `reduceMotion` collapse cleanly without losing semantic state, and does the file pass schema + `1e-4` conformance within target size/frame budgets?

---

## Part IV — Concrete `.agim` Spec RFCs (RFC-07 & RFC-08)

Extending the RFC series from Sessions 3–4 ([RFC-01 through RFC-05](ui-physics-npr-sensory-choreography.md#part-iv--concrete-agim-spec-rfc-blueprints), [RFC-06](gpu-runtimes-skeletal-schema-roadmap.md#part-ii--declarative-2d--3d-skeletal-rigging-schema-rfc-06)):

---

### RFC-07: Kinetic Typography, Variable Font Axes & Numeric Rollers (`components.md`)

**Goal:** Bring native-grade variable font motion, safe grapheme/word staggers, and Apple-style rolling numeric counters to `.agim` `text` parts across Web, Apple, Android, React Native, and Flutter.

```jsonc
{
  "name": "scoreCounter",
  "type": "text",
  "text": "prop:score",
  "style": "token:typography.displayLarge",
  "tabularNums": true,
  "fontVariation": {
    "wght": 600,
    "GRAD": 0,
    "opsz": 36
  },
  "numericTransition": {
    "mode": "roll",
    "direction": "auto",
    "digitStaggerMs": 22,
    "spring": "springBounce(0.42, 0.14)"
  }
}
```

- **`fontVariation`:** Animatable scalar map (`wght`, `wdth`, `opsz`, `GRAD`, `slnt`, plus custom 4-char OpenType tags) mapped natively to CSS `font-variation-settings`, Apple `CTFontDescriptor` / `UIFontDescriptor` variation axes, and Android `FontVariation.Settings`.
- **`tabularNums` (`boolean`):** Enables OpenType `tnum` uniformly across platforms so counters never jitter horizontally.
- **`split` (`"none" | "line" | "word" | "grapheme"`):** Enables declarative staggered reveals (`staggerMs`, `maskClip: true`) while automatically preserving a single accessible label on the parent and safely falling back to `"word"` for complex/RTL scripts.

---

### RFC-08: Data-Driven Chart Marks & Staged Transitions (`components.md`)

**Goal:** Enable lightweight, theme-tokenized, cross-platform animated charts (sparklines, bar/donut/radial progress, live KPIs) directly inside `.agim` components with built-in object constancy.

```jsonc
{
  "name": "revenueBars",
  "type": "repeat",
  "items": "prop:series",
  "key": "id",
  "transition": {
    "stages": [
      { "phase": "exit",   "delayMs": 0,   "durationMs": 160, "easing": "easeIn" },
      { "phase": "update", "delayMs": 80,  "durationMs": 320, "easing": "springBounce(0.32, 0.0)" },
      { "phase": "enter",  "delayMs": 220, "durationMs": 260, "easing": "springBounce(0.28, 0.0)" }
    ]
  },
  "template": {
    "type": "rect",
    "x": "item.slotX",
    "y": "height - item.barHeight",
    "width": "item.barWidth",
    "height": "item.barHeight",
    "cornerRadius": 6,
    "fill": "token:shared.chart.seriesPrimary"
  }
}
```

- **Keyed Object Constancy (`key`):** Runtimes diff `items` by `key` and run the 3-stage Heer & Robertson transition (`exit` → `update` → `enter`) with critically damped springs (`bounce = 0.0` so no quantitative overshoot occurs).
- **Polar `arc` Part Primitive:** `{ "type": "arc", "startAngle", "endAngle", "innerRadius", "outerRadius", "cornerRadius", "fill" }` — interpolates polar angles directly for silky pie charts, radial rings, and activity gauges.
- **Native Accessibility:** Host binds concise spoken summary (`accessibilitySummary` prop) while hiding individual decorative mark sub-nodes from screen-reader focus clutter.

---

### Updated Complete Research Library (Sessions 1–5)

| Session | Document | Core Scope |
|---|---|---|
| **Session 1** | [industry-animation-techniques.md](industry-animation-techniques.md) | 4-Domain Industry Taxonomy, 12 Principles, Core Math, 2D/3D/Hybrid Survey, Formats Matrix, 2025–2026 Trends, Agimator Gap Map |
| **Session 2** | [rigging-materials-fluids-vfx.md](rigging-materials-fluids-vfx.md) | 2D/3D Rigging (FK/IK, LBS/DQS, FACS, ML Deformer), OpenPBR/MaterialX, Procedural Noise, Water & Fluids (1D Springs → Gerstner → FFT → SWE → Stable Fluids → SPH/PBF → FLIP → MLS-MPM → SSFR), Cloth/Fur/VFX/Juice |
| **Session 3** | [ui-physics-npr-sensory-choreography.md](ui-physics-npr-sensory-choreography.md) | Fluid UI Physics, Perceptual Springs, O(1) Inertialization, Multi-Layer FSMs, NPR/Cel/SDF Face/Halftone/Liquid Glass Shaders, Core Haptics/Android/Web Audio Choreography, **RFCs 01–05** |
| **Session 4** | [gpu-runtimes-skeletal-schema-roadmap.md](gpu-runtimes-skeletal-schema-roadmap.md) | GPU Vector/3D Runtimes (Rive PLS, Vello Sparse Strips, Slug, Impeller, AGSL/Filament, Metal/RealityKit vs SceneKit, WebGPU/TSL), 120 Hz Budgets, 2D/3D Skeletal Schema (**RFC-06**), Master 4-Phase Roadmap |
| **Session 5** | [typography-dataviz-ai-motion.md](typography-dataviz-ai-motion.md) | Kinetic Typography & Variable Font Axes (`GRAD`/`wght`/`opsz`), Safe Split-Text & Rolling Counters, Data-Viz Object Constancy & Staged Transitions (Heer & Robertson, LTTB WebGPU, Sonification), AI-Native Motion Diffusion & MCP Visual-Critic Loops, **RFCs 07–08** |

---

*Last updated: Session 5 (Kinetic Typography, Data-Viz Choreography, AI-Native Motion & RFCs 07–08)*
