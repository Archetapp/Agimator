# BrainblastAnimator format, version 0

This is the contract every runtime implements. The reference evaluator is `web/src/` (TypeScript). The conformance fixtures in `fixtures/` decide any disagreement between this text and an implementation: if a runtime matches the fixtures, it is correct.

The web runtime is the gold standard. Where a behavior or look isn't pinned by a fixture, iOS and Android follow what the web does; when a native runtime differs from the web, the native runtime changes.

Version 0 covers **motion**: timelines that animate the host app's own views. Scenes, state machines and nesting come in later versions (see `docs/brainblast-animator/design.md` in the Brainblast repo).

## 1. Files

- One animation per file, named `<name>.bba.json`, where the file name is the kebab-case or camelCase form of `name`.
- UTF-8 JSON, with no comments. Use `doc` fields for notes. `bba fmt` writes the canonical layout.
- An optional `"$schema": "../spec/bba.schema.json"` turns on editor autocomplete.

## 2. Document

| Field | Type | Required | Meaning |
|---|---|---|---|
| `bba` | `0` | yes | Format version |
| `name` | camelCase string | yes | The name hosts load it by and codegen names types after |
| `doc` | string | | What it is and where it came from |
| `fps` | number > 0 | yes | Frame rate for every time in the file |
| `params` | map of name → param | | Numbers the host can pass at play time |
| `targets` | map of name → target | one of `targets`/`nodes`, unless `component` or `scene3d` | Host views the timelines animate |
| `nodes` | map of name → node | one of `targets`/`nodes` | Shapes and particle emitters the runtime draws (§10) |
| `timelines` | map of name → timeline | yes, ≥ 1 (optional with `component` or `scene3d`) | Named animations |
| `component` | component | | One of the app's elements: parts, layout, states (§12, [components.md](components.md)) |
| `scene3d` | scene3d | | Self-contained 3D scene graph, PBR materials, pose states, constraints, interactions, and flight (§13, [scene3d.md](scene3d.md)) |
| `sequences` | map of name → sequence | | Timelines played in seeded random order (§11) |
| `reduceMotion` | policy | | Defaults to `"skipToEnd"` (§8) |

Any other field is an error, so typos are caught.

**Param**: `{ "default": number, "min"?: number, "max"?: number, "doc"?: string }`. Names are camelCase and may not be `pi` or a function name. The param `unit` always exists (default 1) even when not declared. The `u` suffix multiplies by it.

**Target**: `{ "doc"?: string }`. In v0 the host binds each target to a native view or layer at play time.

## 3. Timelines

`{ "duration": time, "tracks"?: [track], "cues"?: [cue], "doc"?: string }`

- `duration` is in frames and may be an expression. The timeline ends when the playhead reaches it.
- **Track**: `{ "target", "prop", "colorSpace"?, "hueMode"?, "keys": [key, ...], "doc"? }`. `colorSpace` and `hueMode` apply to color tracks only (§5.1). Several tracks may animate the same `target.prop` when the property adds or multiplies (§7): their values **stack**, summed or multiplied in file order. A property that replaces (colors, `cornerRadius`, `x-` properties) may have only one track per timeline.
- **Key**: `[time, value]` or `[time, value, easing]`. Times are frames, may be expressions, must not decrease, and must lie in `[0, duration]`. The easing shapes the segment that *starts* at that key; it defaults to `linear`, and on the last key it is ignored.
- **Cue**: `{ "at": time, "emit": name, "value"?: number, "doc"? }`. Names are dotted camelCase (`landed`, `haptic.tick`).

## 4. Values

| Kind | Written as | Example |
|---|---|---|
| scalar | number, or expression string | `0.7`, `"-170u"`, `"2*pi*flips"` |
| color | theme token string | `"token:shared.status.answer.correct"` |
| point | list of ≥ 2 scalars | `[0, "20u"]` |
| strokes | stroke-encoding string (§10.3) | `"100,200,50 300,400,70\|500,500,40"` |

Colors are **theme tokens only**, never raw colors. The host resolves each token in the current theme to straight-alpha sRGB `[r, g, b, a]` with components in 0–1.

### 4.1 Expressions

Any string value, time or cue value that is not a token is an expression. A leading `=` is allowed and ignored. Expressions are evaluated **once**, when a timeline is prepared for a set of params, never per frame.

```
sum      = product (("+" | "-") product)*
product  = unary (("*" | "/") unary)*
unary    = ("-" | "+") unary | primary
primary  = number | name | name "(" sum ("," sum)* ")" | "(" sum ")"
number   = digits ["." digits] [("e"|"E") ["+"|"-"] digits] ["u" | "deg"]
```

- `u` multiplies by `unit`. `deg` multiplies by π/180. Angles are radians everywhere else.
- Names are params, or `pi`.
- Functions: `min(a,b)`, `max(a,b)`, `clamp(x,lo,hi)`, `abs(x)`, `sqrt(x)`, `pow(a,b)`, `floor(x)`, `sin(x)`, `cos(x)`, `acos(x)`, `mix(a,b,f)` = a + (b − a)·f, `step(edge,x)` = 1 when x ≥ edge else 0, `random(seed, index)`, and inside emitters `rand(k)` (§10).
- `t`, `i` and `seed` are reserved: inside an emitter they are the particle's age in seconds, its index, and the emitter's seed.
- A result that is not finite (division by zero, `sqrt(-1)`) is an error.

### 4.2 Random

`random(seed, index)` is the `index`-th output (counting from 0) of **SplitMix64** seeded with `floor(seed)`, read as a 64-bit two's-complement integer:

```
state  = state + 0x9E3779B97F4A7C15          (mod 2^64)
z      = (state ^ (state >> 30)) * 0xBF58476D1CE4E5B9
z      = (z ^ (z >> 27)) * 0x94D049BB133111EB
output = z ^ (z >> 31)
number = (output >> 11) / 2^53               in [0, 1)
```

Seed 0 must produce `0xE220A8397B1DCDAF`, then `0x6E789E6AA1B965F4`.

## 5. Sampling

To sample a track at frame `f`:

1. If `f` is before the first key, the value is the first key's value. If `f` is at or after the last key, it is the last key's value.
2. Otherwise find the last key `k` with `k.frame ≤ f` and the next key `n`. Two keys on the same frame make an instant jump, and on that frame the later key wins.
3. If `k`'s easing is `hold`, the value is `k.value`.
4. Otherwise `p = (f − k.frame) / (n.frame − k.frame)`, `e = easing(p, (n.frame − k.frame) / fps)`, and the value is `k.value + (n.value − k.value) · e`. This applies per component for points and colors. `e` may go outside 0–1 (overshoot), and values are not clamped.

Frames may be fractional; a player samples at whatever time the display clock gives it.

### 5.1 Color spaces (`colorSpace`, `hueMode`)

A color track mixes `k.value` and `n.value` at `e` in its `colorSpace` (RFC-11). Colors are straight-alpha sRGB `[r, g, b, a]`.

| `colorSpace` | Mix |
|---|---|
| `"srgb"` (default) | Per component as stored, alpha included: the step 4 formula. Files without `colorSpace` sample exactly as before. |
| `"linearSrgb"` | Decode r, g, b to linear light (IEC 61966-2-1, extended to negatives by symmetry), premultiply by alpha, mix, divide by the mixed alpha, encode. |
| `"oklab"` | Convert to OKLab (Ottosson; the CSS Color 4 matrices, `cbrt` for the cube root), premultiply L, a, b by alpha, mix, divide by the mixed alpha, convert back. |
| `"oklch"` | As `oklab` in polar form: L and C mix premultiplied; the hue goes `hueMode` round, `"shorter"` (default) or `"longer"` (CSS Color 4 rules). A color with chroma under `1e-4` has no hue and takes the other's. |

- Alpha always mixes linearly; a mixed alpha of 0 skips the division.
- At `e = 0` and `e = 1` the result is the key's color exactly, and a key fading to an identical color stays put (even `longer`, which CSS would turn a full circle).
- `oklab` and `oklch` results are brought into the sRGB gamut keeping lightness and hue: if any channel is outside `[−1e−6, 1 + 1e−6]`, halve the chroma interval `[0, C]` 20 times, keep the largest chroma that fits, then clip. Spring overshoot (`e` outside 0–1) extrapolates and is gamut-mapped the same way.
- `hueMode` without `colorSpace: "oklch"`, or either field on a track that isn't a color, is an error.

`fixtures/colorSpaces.bba.json` samples each space over a timeline and `fixtures/color/color.expected.json` lists conversions and mixes; runtimes match within 1e−4.

## 6. Easing

`easing(p, seconds)` takes linear progress `p` in 0–1 and the segment length in seconds. It returns exactly 0 at `p = 0` and exactly 1 at `p = 1`.

| Written | Definition |
|---|---|
| `linear` | `p` |
| `hold` | Keep the start value (§5 step 3) |
| `ease` | `cubic(.25,.1,.25,1)` (CA `.default`, CSS `ease`) |
| `easeIn` | `cubic(.42,0,1,1)` |
| `easeOut` | `cubic(0,0,.58,1)` |
| `easeInOut` | `cubic(.42,0,.58,1)` (CA `.easeInEaseOut`) |
| `quadIn` | `cubic(1/3,0,2/3,1/3)`, which is exactly `p²` |
| `quadOut` | `cubic(1/3,2/3,2/3,1)`, which is exactly `1 − (1−p)²` |
| `cubic(x1,y1,x2,y2)` | Cubic Bézier through (0,0), (x1,y1), (x2,y2), (1,1). Find `t` with `x(t) = p` (Newton-Raphson, falling back to bisection, to 1e-7), and return `y(t)`. `x1` and `x2` must be in 0–1 |
| `spring(damping)` / `spring(damping, velocity)` | UIKit style, stretched to the segment (below) |
| `springResponse(response, dampingFraction)` | SwiftUI style, in real time (below) |
| `springBounce(duration, bounce)` / `springBounce(duration, bounce, velocity)` | SwiftUI perceptual duration & bounce (`duration > 0`, `bounce` in `[-1, 1)`), in real time (below) |
| `steps(count)` / `steps(count, position)` | Discrete stepped cadence (`count >= 1` integer; `position` is `end` [default] or `start`) |

**`spring(d, v)`**, which matches the web's existing `springEasing`: `ζ = clamp(d, 0.001, 0.999)`, `ω = 4.6 / (ζ · seconds)`, `ωd = ω·√(1−ζ²)`, `t = p · seconds`:

```
e = 1 − e^(−ζωt) · ( cos(ωd·t) + ((ζω − v) / ωd) · sin(ωd·t) )
```

The envelope reaches e^−4.6 ≈ 1% at the segment's end. `v` is initial velocity in segment lengths per second, like UIKit's `initialSpringVelocity`. To port `UIView.animate(withDuration: D, usingSpringWithDamping: d, initialSpringVelocity: v)`, make a segment `D · fps` frames long with `spring(d, v)`.

**`springResponse(r, ζ)`**: `ω = 2π / r`, `t = p · seconds`:

- ζ < 1: `e = 1 − e^(−ζωt) · (cos(ωd·t) + (ζω/ωd) · sin(ωd·t))`, with `ωd = ω·√(1−ζ²)`
- ζ = 1: `e = 1 − e^(−ωt) · (1 + ωt)`
- ζ > 1: `e = 1 − e^(−ζωt) · (cosh(ωd·t) + (ζω/ωd) · sinh(ωd·t))`, with `ωd = ω·√(ζ²−1)`

This spring runs in real time and snaps to 1 at the segment's end, so make the segment at least as long as the spring takes to settle. To port SwiftUI `.spring(response: r, dampingFraction: ζ)`, use `springResponse(r, ζ)`.

**`springBounce(duration, bounce, velocity)`**: SwiftUI iOS 17+ perceptual spring (`duration > 0`, `-1 ≤ bounce < 1`, optional `velocity` in segment lengths per second defaulting to `0`). Converts directly to `ω = 2π / duration` and `ζ = 1 − bounce` (`bounce = 0` is critically damped, `bounce > 0` underdamped/bouncy, `bounce < 0` overdamped/heavy), evaluated in real time `t = p · seconds`:

- ζ < 1: `e = 1 − e^(−ζωt) · (cos(ωd·t) + ((ζω − v)/ωd) · sin(ωd·t))`, with `ωd = ω·√(1−ζ²)`
- ζ = 1: `e = 1 − e^(−ωt) · (1 + (ω − v)·t)`
- ζ > 1: `e = 1 − (c₁·e^(r₁·t) + c₂·e^(r₂·t))`, with `ωd = ω·√(ζ²−1)`, `r₁ = −ζω + ωd`, `r₂ = −ζω − ωd`, `c₁ = (r₂ + v)/(r₂ − r₁)`, `c₂ = 1 − c₁`

**`steps(count, position)`**: Discrete stepped interpolation for stylized animation ("on twos/fours"), where `count` is a positive integer and `position` defaults to `end`:

- `p ≤ 0` → `0`; `p ≥ 1` → `1`
- `end`: `floor(p · count) / count`
- `start`: `min(1, (floor(p · count) + 1) / count)`

## 7. Motion properties

| Property | Kind | Combines with the resting state by |
|---|---|---|
| `translateX`, `translateY` | scalar, points | adding |
| `scale`, `scaleX`, `scaleY` | scalar | multiplying |
| `rotate`, `rotateX`, `rotateY` | scalar, radians | adding |
| `opacity` | scalar | multiplying |
| `anchorX`, `anchorY` | scalar, 0–1 of the bounds | replacing |
| `cornerRadius`, `borderWidth`, `shadowRadius` | scalar, points | replacing |
| `shadowOpacity` | scalar | replacing |
| `backgroundColor`, `borderColor`, `shadowColor` | color | replacing |
| `zIndex` | scalar, always `hold` | replacing |
| `strokes` | strokes, always `hold`; strokes nodes only | replacing |
| `x-<name>` | taken from the first key | handed to the host |

**Stacking.** Tracks on the same additive or multiplicative property combine before composition. This is how a thrown arc is written: a quadratic Bézier from `(x0, y0)` over a peak `(x0/2, py)` to the resting spot is exactly
`translateX: [[0, x0], [d, 0]]`, plus
`translateY: [[0, y0, "quadOut"], [d, 0]]`, plus
`translateY: [[0, 0, "quadOut"], [d/2, py/2, "quadIn"], [d, 0]]`.

**Composition.** The animated transform is applied *after* the target's resting transform, as `rest · T · Rz · Ry · Rx · S`. A value of 0 for translate and rotate, and 1 for scale and opacity, leaves the target at rest, so removing an animation always puts the view back where its layout placed it. iOS drivers use additive Core Animation (`isAdditive = true`). Web drivers append to the element's own transform.

Perspective belongs to the host (for example a parent's `sublayerTransform.m34` or CSS `perspective`), not to the file.

## 8. Cues and playback

- A cue fires once when the playhead reaches or passes its frame. Starting playback fires cues on frame 0.
- Cues due on the same tick fire in frame order, and ties fire in file order.
- Seeking moves the playhead without firing cues. Playing on from the new spot fires cues after it.
- Hosts subscribe by name. The prefixes `haptic.*` and `sound.*` are **sensory** cues: a host can map them to its haptics and sound modules in one place.

**Reduce Motion** (when the platform setting is on):

| Policy | Behavior |
|---|---|
| `"skipToEnd"` (default) | Apply the final frame. Fire every cue except sensory ones, in order. Then end |
| `"skip"` | Apply nothing, fire nothing, end |
| `{ "timeline": name }` | Play that timeline instead |

## 9. Conformance

For each `fixtures/<name>.bba.json` there is a `fixtures/<name>.expected.json`:

```json
{
  "params": { "b": 4 },
  "tokens": { "shared.text.primary": [0.1, 0.1, 0.12, 0.9] },
  "timelines": {
    "main": {
      "samples": [{ "frame": 0.25, "values": { "target.prop": 1.5 } }],
      "cues": [[0, "started"], [30, "haptic.land", 1]]
    }
  }
}
```

A runtime conforms when, for every fixture, every timeline and every sample, it matches the values within **1e-4** and the cue list (frame and name, plus value within 1e-4) **exactly in order**. `params` and `tokens` are the fixture's inputs. `bba fixtures` regenerates the rest from the reference evaluator, and a person reviews the change in the diff.

## 10. Scenes

`nodes` are drawn by the runtime into a **scene container** the host passes at play time (a `CALayer` on iOS, an element on the web). Scene coordinates are the container's points, origin top-left. Node names share one namespace with targets.

### 10.1 Shape nodes

`{ "type": "rect" | "ellipse", "x", "y", "width", "height", "cornerRadius"?, "fill": color, "doc"? }`. A fill is a theme token, optionally with HSB adjustments as in components (`"token:shared.status.feedback.success brightness(-0.12)"`, components §3.1). `x`, `y` place the shape's **center**. Every number may be an expression of params. Tracks can animate a shape node like a host target (§7); it rests at its `x`, `y`.

### 10.2 Emitters

```jsonc
{ "type": "emitter", "count": 72, "seed": "burstSeed",
  "start": "rand(0) * 0.12", "life": 2.6,
  "let": { "vx": "...", "vy": "..." },
  "shape": { "type": "rect", "width": "6 * size", "height": 13, "fill": ["token:a", "token:b"] },
  "props": { "translateX": "x0 + vx * t", "translateY": "y0 + vy * t + 300 * t * t", "opacity": "1 - 0.3 * t" } }
```

For each particle `i` from 0 to `count − 1`, in this order:

1. The scope is the params plus `seed` (the emitter's `seed`, evaluated once) and `i`.
2. `rand(k)` is `random(seed + i, k)`: the k-th SplitMix64 output for that particle. It is defined only inside emitters.
3. `let` entries are evaluated **in file order**, each added to the scope, so later ones can read earlier ones.
4. `start` (seconds after the timeline starts, default 0), `life` (seconds) and the shape's numbers are evaluated. A `fill` list is used in turn: particle `i` takes `fill[i mod length]`.
5. Each of `props` is an expression of the scope plus `t`, the particle's age in seconds. Allowed props: `translateX`, `translateY`, `rotate`, `scale`, `scaleX`, `scaleY`, `opacity`, `zIndex`.

A particle is drawn only while `0 ≤ t ≤ life`; outside that it is hidden. Its transform is `T · Rz · S` about its center, placed at the container's origin, so `translateX`/`translateY` are its center in scene coordinates. `zIndex` orders it among the container's other children (on iOS, `zPosition` against sibling layers). Emitters start at frame 0 of whichever timeline plays.

Runtimes may bake particles at 60 samples a second. Particle layers or elements are removed when the timeline ends. Shape nodes are removed when the host stops the player.

### 10.3 Strokes nodes

`{ "type": "strokes", "x", "y", "width", "height", "fill": token, "widthScale"?, "doc"? }` is a box (centered on `x`, `y`) that draws variable-width strokes, such as lightning. It draws nothing at rest; its `strokes` property (always `hold`) sets the drawing.

**Encoding.** `x,y,width` triples in **thousandths of the box**, separated by spaces, with `|` between strokes; `width` is the stroke's full thickness as a share of the box's width. An empty string draws nothing. Points may fall outside 0–1000 where a stroke leaves the box; the box never clips.

**Outline.** For each stroke, a disc at every point with radius `max(0.25, width · boxWidth · widthScale / 2)`, and for every pair of neighboring points a quadrilateral joining the discs' tangent edges (corners `start ± n·r₀`, `end ± n·r₁`, `n` the segment's unit normal). Every piece is wound the same way (quadrilaterals are reversed when their signed area is negative) and the union is filled with the nonzero rule, giving one round-capped bolt whose thickness eases between points. This is iOS `LightningBolt.PathBuilder`.

Runtimes draw each held drawing directly (iOS: a discrete `path` keyframe animation on a `CAShapeLayer`; web: the `d` of an SVG path, rewritten when the drawing changes).

## 11. Sequences

`{ "random": [timeline, …], "seed": number or expression, "doc"? }` plays its timelines back to back, forever. The k-th pick (from 0) is `floor(random(seed, k) · n)`, moved on to the next index (mod n) when it equals the previous pick, so no timeline plays twice in a row. Each timeline gets a fresh player on the same targets and scene. Under Reduce Motion with a `skip` policy nothing plays.

Baked content: `animations/coinLightning.bba.json` is written by `tools/generators/lightning/bake.sh`, which compiles the iOS lightning generator and bakes its strikes into strokes keys. Procedural sources stay authoring tools; the file is what every runtime plays.

## 12. Components

A document with a `component` block describes one of the app's elements (parts, layout, variants, states, transitions) rather than a timeline. See [components.md](components.md). Every file ships inside one bundle with the app's theme: [bundle.md](bundle.md).

## 13. 3D Scenes (`scene3d`)

A document with a `scene3d` block describes a self-contained 3D stage with camera, lights, PBR materials, hierarchical 3D primitives (including rounded boards and deformable spine-pinned peeling sheets), named pose states, spring transitions, constraints, drag-orbit/tap interactions, and shared-element flight. See [scene3d.md](scene3d.md).
