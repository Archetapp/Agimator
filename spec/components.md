# BrainblastAnimator components, version 0

A **component** is one of the app's real elements (a button, a card, a coin), written once and rendered natively by every runtime: `CALayer`s and `UILabel`s inside a `UIView` on iOS, DOM elements on the web, Compose nodes on Android. This file extends [format.md](format.md); where they overlap, this file wins for the `component` block.

## 1. Files

A component is a `.bba.json` document with a `component` block. Component files live in `components/`; their conformance files live in `fixtures/components/`. `targets` and `timelines` are optional in a component file.

```json
{
  "bba": 0,
  "name": "depthButton",
  "fps": 60,
  "component": { "props": {}, "parts": {}, "states": {}, "machine": [] }
}
```

## 2. Props

`props` maps a camelCase name to `{ "type", "default"?, "values"?, "doc"? }`:

| Type | Values | Default when omitted |
|---|---|---|
| `text` | any string | `""` |
| `number` | finite number | `0` |
| `bool` | `true` / `false` | `false` |
| `enum` | one of `values` (camelCase strings) | the first of `values` |
| `list` | array of values from `values` (camelCase strings) | `[]` |

### 2.1 Localizable text

A component holds no copy of its own. Every string a person reads comes from a `text` prop: a text part reads it with `"text": "=name"`, and the accessibility label with `"label": "=name"`. The host passes a string it has already localized through the generated API (`DepthButton.Props(title: String(localized: "Continue"))`, `stringResource(R.string.continue)`, `t("continue")`). A prop's `default` is the English the file is designed and previewed with, so Studio shows the component as before. The file needs no per-locale copies, and layout takes longer strings as they come, because each platform's text engine measures them (`hug`, `maxLines`, `minScale`, Dynamic Type).

`bba validate` warns about a literal display string: a part's or variant's `text`, or a literal `accessibility.label`, with a letter of any script in it. Digits, punctuation and symbols drawn as art (a countdown's `"0"`–`"9"`, a `"+5"`) are not flagged. A text part nobody reads, such as an invisible sizer, sets `"localizable": false` to opt out.

**Numbers.** Hosts pass numbers that people read as already formatted text, using the platform's locale formatter (`NumberFormatter`, `NumberFormat`, `Intl.NumberFormat`). That formatter knows the reader's grouping, decimal separator, digit system (Arabic-Indic, Devanagari, …) and plural rules, and the format doesn't repeat it. A `number` prop is for drawing (a width, a trim, a count of repeated parts) and is never shown as text by the runtime. Rolling numeric counters (RFC-07, #26) will take the formatted string and animate the glyphs it has, so they work in any digit system.

### 2.2 Layout direction

A component is laid out left to right or right to left (§4.1). The host passes `layoutDirection`, `ltr` or `rtl`, and each runtime defaults to the platform's own: iOS uses the view's `effectiveUserInterfaceLayoutDirection` (from `UITraitCollection.layoutDirection` and `semanticContentAttribute`), Compose uses `LocalLayoutDirection`, Flutter uses the ambient `Directionality`, and the web uses the CSS `direction` of the element the component is mounted in (`dir="rtl"`). React Native's evaluator takes `layoutDirection` as an option (`I18nManager.isRTL`).

## 3. Parts

`parts` is the root's children: an ordered map of camelCase names to parts. A part's `children` is the same kind of map. Part names are unique in the whole component, so overrides can name them directly. Later siblings draw above earlier ones.

A part entry may carry `"repeat": { "count", "from"?, "as"? }` (`count` 1…100, `from` defaulting to 1, `as` defaulting to `"i"`). At load time the part and its descendants are expanded `count` times for `as = from, …, from + count − 1`, replacing `{as}` in part names, `text`, `src` and expressions, and standalone `as` identifiers in numeric/layout expressions.

| Type | Draws | Children |
|---|---|---|
| `group` | nothing | yes |
| `rect` | a filled, optionally stroked rounded rectangle | yes |
| `ellipse` | a filled, optionally stroked oval filling its box | yes |
| `path` | SVG path data (`d`) in a `viewBox`, fitted into its box and centered (like `xMidYMid meet`), filled | no |
| `text` | one string in a text style | no |
| `image` | a bundled image (`src`), fitted into its box and centered | no |

Rects and ellipses are **solids**: they take fills, strokes, shadows, extrusion (§3.3) and tilt (§3.4). A path hugs to its view box size unless sized. Draw icons for Brainblast as paths; SF Symbols are licensed for Apple platforms only, so they are not traced.

### 3.1 Fields

| Field | Applies to | Value | Animatable | Default |
|---|---|---|---|---|
| `width`, `height` | all | number, `"fill"` or `"hug"` | no | `"fill"` (`"hug"` for `text`) |
| `minWidth`, `minHeight` | all | number | no | 0 |
| `maxWidth` | all | number, or `"fill"`: no wider than the width the part is offered (§4) | no | none |
| `alignX` | all | `start`, `center`, `end` | no | `center` |
| `alignY` | all | `start`, `center`, `end` | no | `center` |
| `padding` | group, rect | number, or `[top, right, bottom, left]` | no | 0 |
| `stack` | group, rect | `overlay`, `row`, `column` | no | `overlay` |
| `gap` | group, rect | number | no | 0 |
| `present` | all | number or expression; `≤ 0` excludes the part from layout (frame `[0, 0, 0, 0]`, no gap) and forces `opacity` to `0` | no | 1 |
| `translateX`, `translateY` | all | number | yes | 0 |
| `scale`, `scaleX`, `scaleY` | all | number | yes | 1 |
| `rotate` | all | number (radians) | yes | 0 |
| `opacity` | all | number | yes | 1 |
| `anchorX`, `anchorY` | all | number, fraction of the part's own box | no | 0.5 |
| `fill` | rect, ellipse, path | color | yes | clear |
| `stroke` | rect, ellipse, path | color | yes | clear |
| `strokeWidth` | rect, ellipse, path | number | yes | 0 |
| `strokeAlign` | rect, ellipse | `inside` (the stroke runs inside the edge) or `center` (centered on the edge, half of it outside, as a `CAShapeLayer` or SwiftUI `.stroke` draws it) | no | `inside` |
| `backFill` | rect, ellipse | color | yes | the `fill` |
| `gradient` | rect, ellipse, path | `{ colors, locations?, start?, end?, radial? }` | no | none |
| `trim` | rect, ellipse, path | number | yes | 1 |
| `trimStart` | rect, ellipse, path | number | yes | 0 |
| `trimEnd` | rect, ellipse, path | number: the end of the stroke, the RFC-03 name for `trim`; the end drawn is `trim + (trimEnd − 1)`, so set one of them | yes | 1 |
| `trimOffset` | rect, ellipse, path | number: slides the whole trim window along the outline, wrapping past its start | yes | 0 |
| `blendRadius` | group, rect | number, points: merges the part's childless rect and ellipse children into one liquid silhouette (§3.10); 0 is off | yes | 0 |
| `cornerRadius` | rect | number, or `[topLeft, topRight, bottomRight, bottomLeft]` | yes | 0 |
| `cornerStyle` | rect | `circular`, `continuous` (Core Animation's `cornerCurve = .continuous`) or `continuousPath` (`UIBezierPath(roundedRect:cornerRadius:)`); §3.7 | no | `circular` |
| `shadowColor` | rect, ellipse | color token | yes | clear |
| `shadowOpacity` | rect, ellipse | number | yes | 0 |
| `shadowRadius` | rect, ellipse | number | yes | 0 |
| `shadowOffsetX`, `shadowOffsetY` | rect, ellipse | number | yes | 0 |
| `extrude` | rect, ellipse | number, points the face stands above the ground | yes | 0 |
| `extrudeFill` | rect, ellipse | color for the extruded sides | yes | clear |
| `tiltX`, `tiltY` | rect, ellipse | number (radians), turns the solid in 3D (§3.4) | yes | 0 |
| `viewAngle` | rect, ellipse | number (radians, between 0 and π/2): how far above the face the viewer looks at rest (§3.4) | no | π/6 (30°) |
| `lit` | rect, ellipse | `false` keeps the solid's designed colors however it turns, unshaded by the light (§3.5) | no | `true` |
| `perspective` | rect, ellipse without `extrude` or a shadow | number, points from the eye to the anchor; 0 is no perspective (§3.4) | no | 0 |
| `clip` | rect, ellipse | `true` clips children to the part's outline | no | `false` |
| `outset` | rect, ellipse without children | number, points the part draws past its laid-out frame on every side (§4) | no | 0 |
| `d` | path | SVG path data starting with `M` (optional when `wave` is set); morphs smoothly across states, transitions, and timelines (§3.9) | yes | required unless `wave` is set |
| `viewBox` | path | `[x, y, width, height]` of the path's coordinates (optional when `wave` is set; defaults to `[0, 0, 2R, 2R]` where `R = baseRadius + \|amplitude\| + \|secondaryAmplitude\|`) | no | required unless `wave` is set |
| `wave` | path | procedural harmonic radial contour `{ lobes?, baseRadius, amplitude?, phase?, secondaryLobes?, secondaryAmplitude?, secondaryPhase?, centerX?, centerY?, samples? }` (§3.8); sub-fields `wave.phase`, `wave.amplitude`, `wave.secondaryPhase`, `wave.secondaryAmplitude`, `wave.baseRadius`, `wave.lobes`, `wave.secondaryLobes` are animatable | sub-fields: yes | none |
| `text` | text | string; `"=name"` reads a text prop | no | `""` |
| `textAlign` | text | `start`, `center` or `end`: how wrapped lines line up inside the text's box. `start` is the leading edge of the layout direction (§4.1): the left in `ltr`, the right in `rtl` | no | `start` |
| `maxLines` | text | The most lines the text wraps to; past them its last line ends in an ellipsis and its height stops at that many lines. 0 for no limit | no | 0 |
| `hugLines` | text | `true`: a text that wraps is as wide as its widest laid-out line, as UIKit `sizeThatFits` and SwiftUI `fixedSize` measure it, so a bubble that hugs it shrinks to its longest line. `false`: it takes the whole width it is offered | no | `false` |
| `minScale` | text | Below 1, the text stays on one line: when it is wider than the width it is offered, its font shrinks to fit, down to this share of its size, and past that its line ends in an ellipsis. It takes at most the width it is offered and one line's height (UIKit `adjustsFontSizeToFitWidth` with `minimumScaleFactor`). 1 for no shrinking | no | 1 |
| `localizable` | text | `false` marks a text part that is never read (an invisible sizer, a letter used as art), so `bba validate` doesn't warn that its literal `text` can't be translated (§2.1) | no | `true` |
| `mirrorInRTL` | group, rect, ellipse, path | `true` reflects the part's own art in `rtl` layout (§4.1): its path data, gradient, corner radii, trim window and the sense of its `rotate` and `tiltY`. Use it for directional art: chevrons, arrows, a progress ring that fills the other way. Not on a path with `wave` | no | `false` |
| `src` | image | an image name from `images/`; `"=name"` reads a text prop | no | required |
| `fit` | image | `contain` (the whole image, letterboxed) or `cover` (fills the box, cropped) | no | `contain` |
| `style` | text | text style token, e.g. `token:type.button` | no | required |
| `color` | text | color token | yes | required |

Numbers may be expressions (format §4.1) that read number and bool props (bools are 1 and 0). A **color** is a `token:` path, optionally followed by HSB adjustments: `"token:shared.progress.fill brightness(-0.18)"` adds −0.18 to its brightness (clamped to 0…1), `saturation(x)` adds to its saturation, and `alpha(x)` multiplies its alpha (up to 1). This is how a tonal ledge (iOS `LevelPalette.tonal`) or a 75% shadow comes from the theme without a token of its own. A stroke is drawn inside the part's edge, or centered on it with `strokeAlign: "center"`; a centered stroke's outer half draws past the frame without taking room, like an outset. A stroke can be trimmed: it runs clockwise from `trimStart` to `trim` of the way round from the top center (12 o'clock), with round caps and joins. It may run on past the top (`trimStart` 0.9, `trim` 1.15 draws a quarter across it), so a moving window travels round and round. An ellipse's stroke always draws this way; a rect's does once it is trimmed. A segmented ring is several ellipses with their own `trimStart` and `trim`; a rim shimmer is a rect stroke whose window moves: a progress ring is an ellipse with no fill, a stroke and `trim` = done / total (0 draws no stroke). A path's stroke is centered on its drawing, with round caps and joins, `strokeWidth` points wide on screen whatever the view box's fit, and drawn over its fill; `trimStart` and `trim` are fractions of the drawing's length from its first point (as `CAShapeLayer` `strokeStart` and `strokeEnd` measure it), so a window sliding along a baked flight path draws a coin's trail. `trimEnd` ends a stroke just as `trim` does (the end is `trim + (trimEnd − 1)`, so a file using only one of them keeps its exact value). `trimOffset` adds to both ends: on a rect or ellipse it turns the window round the outline; on a path, `trimStart` and the end are first clamped to 0…1 as `CAShapeLayer` clamps `strokeStart` and `strokeEnd`, then the window slides by `trimOffset` and a window that runs past the path's end wraps round to its start as a second piece (two round-capped strokes on an open path, one seamless loop on a closed one). `web/src/component-trim.ts` is the reference; `fixtures/trim/trim.expected.json` holds the windows every runtime draws.

A **gradient** paints the face over its `fill` and under its stroke and children, inside its outline; on a path it paints over the `fill` inside the drawing, in the part's box (the `viewBox` as fitted). `colors` are two or more colors. `locations` (0 to 1, one per color) default to evenly spaced. `start` and `end` are `[x, y]` fractions of the part's box, `[0.5, 0]` and `[0.5, 1]` by default (top to bottom). A linear gradient runs from `start` to `end` in that unit space, the way `CAGradientLayer` draws it, and holds its end colors beyond them. With `radial: true` it is an ellipse centered on `start` whose radii reach `end` across and down. A fade to clear should keep its hue (`token:shared.text.overlay alpha(0)`, not another token's clear), and a stop that changes color at once repeats its location. States can't change a gradient; a variant can. A part fades it with its `opacity`.

### 3.2 Transform

A part's transform is `T · Rz · S` about its anchor, the same order as motion props (format §7), applied on top of its laid-out frame. Transforms never change layout. A part's transform and opacity apply to its children.

### 3.3 Extrusion

A rect with `extrude` is a solid: its face pushed straight down into the ground. Its **resting depth** is `extrude` with the parts' own fields and variants applied but no state. Layout keeps that much room under the face (§4), so the ground is the bottom of that room.

In any state the face stands `extrude` points above the ground: it is drawn `restingDepth − extrude` points lower than its frame (on top of `translateY`), so lowering `extrude` sinks the face and raising it lifts the face. Pressing a button is `"face.extrude": 0`. A negative `extrude`, as a spring overshooting a press gives, sinks the face that far below the ground, over its sides, as iOS moves a pressed face past its ledge.

The sides are seen from the front: the face's rounded outline, `extrude` points taller, below the face, filled with `extrudeFill`. They are drawn under the face and move with its transform and opacity. With `extrude` 0 no sides are drawn.

A rect's shadow is cast by the whole solid: the same taller outline, offset and blurred, drawn under the sides. It falls on the ground around the solid and never on its own sides.

### 3.4 Tilt

A solid is seen from `viewAngle` above (30° unless set), without perspective. A solid with a resting depth is really a slab: its face, laid out as it looks at rest, stands in 3D `restingDepth / sin viewAngle` points in front of the ground, with its height stretched by `1 / cos viewAngle` (so at rest it looks exactly as laid out, §3.3). The level coin's 84 × 64 oval face with `viewAngle` `acos(64 / 84)` is an 84pt circle in 3D, so head-on it is round. Below, 30° stands for `viewAngle`.

`tiltY` turns the slab about its own upright axis, like a door: positive turns its right side away and shows its left wall. Then `tiltX` tips it about the screen's horizontal axis: positive tips its top away and shows more of the bottom wall; −30° faces the viewer head-on and shows no wall; past that the top wall shows. Any angle works, and a full turn is rest. When the face turns away from the viewer (`cos tiltY · cos(30° + tiltX) ≤ 0`) the face and its children are not drawn and the back of the slab shows in `backFill` (the face's `fill` unless set), lit (§3.5): a coin can turn over to a different color. Tilt pivots about the part's anchor on its face.

Seen without perspective the face is an affine image of itself: with `e = 30° + tiltX`, `t = tiltY`, a face point `(x, y)` relative to the anchor lands at `(cos t · x, sin t · sin e · x + cos e / cos 30° · y)`, moved by the face's height above the ground `h = (restingDepth − extrude) / sin 30°` as `(−h · sin t, h · cos t · sin e)`. The back of the slab is the same map at `h = restingDepth / sin 30°`. The solid's outline (walls and shadow) is the convex hull of the face's outline under both maps. The 2D transform (§3.2) applies after the tilt, so it moves, turns and scales the tilted solid on screen. Children of a tilted rect tilt with its face. Layout never changes.

**Perspective.** A flat solid (no `extrude`, no shadow) with `perspective` p > 0 is seen by an eye p points in front of its anchor, as a `CATransform3D` with `m34 = −1/p` on the parent sees it. The tilt that brings a face point `(x, y)` toward the viewer by `z = sin e / cos 30° · y − sin t · cos e · x` scales its mapped position about the anchor by `1 / (1 − z / p)`, so the edge tipping toward the viewer grows and the one tipping away shrinks. Positive `tiltX` tips the top of the face away and the bottom toward the viewer; a flip clock's top flap folds down toward the viewer with `tiltX` running to −π/2 about its bottom edge. Children tilt with the face in the same perspective.

`web/src/component-solid.ts`, Swift `BBASolidGeometry` and Kotlin `SolidGeometry` compute this the same way (rounded corners sampled at 6 steps).

### 3.5 Light

Solids are lit by one light from above and in front of the viewer, in screen space (x right, y down, z toward the viewer) `L = (0, −0.8, 0.6)`, with Lambert shading `lit(n) = 0.6 + 0.4 · max(0, n · L)` for a surface's unit normal `n`. **Shading is measured against the rest look**, so a solid at rest looks exactly as designed and only turning it changes how it is lit:

- The face is shaded `lit(face normal now) / lit(face normal at rest)`; its fill and its children (a number, glints) take that shade.
- The walls are drawn as strips around the outline (one per outline segment, each with its own normal), shaded `lit(strip normal) / lit(the bottom strip's normal at rest)` on `extrudeFill`. At rest every visible strip faces away from the light as the bottom one does, so the rim is exactly `extrudeFill`.
- The back, shown when the face is turned away (§3.4), is the same material as the face: `fill`, shaded `lit(back normal) / lit(face normal at rest)`.

A solid with `lit: false` takes no shading: its face, walls and back keep their designed colors at any angle, as a plain `CALayer` turned in 3D does (the countdown's flaps).

A shade below 1 multiplies the color's RGB; above 1 it mixes toward white by `(shade − 1) · 0.6`, which keeps the hue. Seen without perspective, the visible surfaces of a convex solid never overlap, so they are drawn in any order. A flattened solid (`extrude` 0) has no walls. Turning toward the light brightens a surface, turning away darkens it: a coin's rim lights up when it tips toward the viewer, and its back darkens when it faces the ground.

### 3.6 Images

An image part draws one PNG from the animator's `images/` folder, named by its file (`images/flame.png` is `"flame"`) and listed with its source in `images/images.json`. Art is scaled to 3× the largest size a part draws it at. Give an image part a size: it hugs to 0, like a childless rect, so layout never waits on decoding. `src` is static: states can't change it, but a variant can (a style prop picks its art), and `"=name"` takes it from a text prop. An image moves, scales, turns and fades like any part; it has no fill, stroke, shadow or tint.

Images ship beside the bundle, not in it: `bba codegen` copies them into each package (Swift package resources, Android Java resources under `bba/images/`, and a web module of data URLs), and each library registers them with its runtime (`BBAImages`, `AnimatorImages`, `registerImages`) the first time its bundle loads. A host may register more. An image no loader has draws nothing. `bba validate` checks every `src` names a listed image and that each listed file is a PNG.

### 3.7 Corner style

`cornerStyle` picks the curve of a rect's corners. It changes the face's fill, stroke, clip and gradient, and the outline its walls and shadow are cast from. A radius is clamped to half the shorter side in every style.

- `circular`: quarter circles (CSS `border-radius`, `CALayer` `cornerCurve = .circular`).
- `continuous`: Apple's continuous corner as Core Animation draws a layer with `cornerCurve = .continuous`. Use it where iOS sets that on a layer (chips, cards, pills).
- `continuousPath`: the shape `UIBezierPath(roundedRect:cornerRadius:)` returns. Use it where iOS fills that path (the Tutor's message bubble).

The two continuous styles are the same while every half side is at least `1.528665` radii. Then each corner is Apple's: in radii from the corner along each edge, a cubic from the edge's tangent point at 1.528665 with handles at 1.08849296 and 0.86840694 to (0.63149379, 0.07491139), a cubic with handles (0.37282383, 0.16905956) and its mirror to the mirrored point, and a cubic back to the other edge, mirrored across the diagonal. They differ on a short side:

- `continuousPath`, one half side `H` under 1.528665 radii: the corner is UIKit's pill profile in units of `H` (independent of the radius): handles 1.06974281 and 0.84965679 along the long edge to (0.61274364, 0.07491139), then handles (0.2448578, 0.2088109) and (0, 0.5585041) to (0, 0.95), then straight to the middle of the short side. Running clockwise, the corner starts 1.528665 radii along the long edge when the outline arrives by it, and ends 1.50991483 `H` along it when it leaves by it, exactly as UIKit draws (so the shape turns half a turn onto itself, not across its middle). With both half sides short it is a stadium: circular ends of radius half the shorter side.
- `continuous`, half side `q` radii: each side keeps `t = clamp((q − 1) / 0.528665, 0, 1)` of its transition. The side's tangent point, handles and curve end move linearly from `t` 1 (Apple's) to `t` 0, where they all sit at 1 radius and the corner meets that side as a circular arc. The middle curve's handle on a side is bilinear in its own `t` and the other side's: (0.37282383, 0.16905956) at 1, 1; (0.25273972, 0.22578691) at 1, 0; (0.59057, 0) at 0, 1; (1 − 0.5522847498, 0) at 0, 0.

`web/src/corners.ts` is the reference, ported to Swift `BBACorners` and Kotlin `Corners`; `fixtures/corners/corners.expected.json` holds the outlines all three must draw. iOS draws `continuous` with the layer's own `cornerCurve` and uses the outline for walls, shadows and trimmed or centered strokes; every other runtime draws the outline.

**Measured against iOS.** `continuousPath` is UIKit's own curve: `tools/generators/corners/bake.sh` writes `fixtures/corners/uikit-reference.json` from `UIBezierPath` (Mac Catalyst), and the tests match every curved segment within 1e-5 pt. `continuous` was measured against Core Animation's renderer (`CARenderer` on Metal, the render server's engine) at 16× by the farthest distance between the two outlines: within 0.005 radii where the sides are roomy (the GPU's own tessellation: 0.05 pt at radius 10, 0.09 pt at 18), and at most 0.012 radii on a short side (0.17 pt on a 36 pt chip of radius 14, 0.10 pt on a 20 pt pill of radius 8, 0.09 pt on a 14 pt bar of radius 7). Core Animation keeps growing a corner whose radius is past half the short side; the format clamps it, so such a radius is not drawn as iOS draws it.

### 3.8 Procedural wave contours

A `path` part with a `wave` object generates a smooth, closed C1-continuous cubic Bézier polar contour for viscous liquid blobs, flowing organic silhouettes, and harmonic waves:

```json
"bodyCloud": {
  "type": "path",
  "wave": {
    "lobes": 7,
    "baseRadius": 50.8,
    "amplitude": 6.4,
    "phase": 0,
    "secondaryLobes": 5,
    "secondaryAmplitude": 2.4,
    "secondaryPhase": 0
  },
  "fill": "token:shared.text.navy"
}
```

- At angle $\theta \in [0, 2\pi)$, the contour radius is $r(\theta) = \max(0.001,\; R_0 + A_1 \cos(k_1 \theta + \phi_1) + A_2 \cos(k_2 \theta + \phi_2))$, where $R_0$ is `baseRadius`, $(k_1, A_1, \phi_1)$ are `lobes` (default 6), `amplitude` (default 0), `phase` (default 0), and $(k_2, A_2, \phi_2)$ are `secondaryLobes` (default 0), `secondaryAmplitude` (default 0), `secondaryPhase` (default 0).
- The contour is sampled at `samples` uniform angles (default `clamp(round(max(lobes, secondaryLobes, 3) * 8), 24, 128)`) and emitted as closed Hermite cubic Bézier segments using the exact analytic tangent $(x'(\theta), y'(\theta))$, centered at `(centerX, centerY)` (defaulting to the center of `viewBox`).
- If `viewBox` is omitted on a `wave` path, it defaults to `[cx - extent, cy - extent, 2 * extent, 2 * extent]` where `extent = baseRadius + |amplitude| + |secondaryAmplitude|` (with default `cx = cy = extent`, so `[0, 0, 2 * extent, 2 * extent]`).
- `wave.phase`, `wave.amplitude`, `wave.secondaryPhase`, `wave.secondaryAmplitude`, `wave.baseRadius`, `wave.lobes`, and `wave.secondaryLobes` are animatable scalar fields usable in `states`, `transitions`, `timelines`, and `bindings`. Every runtime synthesizes the same SVG path from the current look so `fill`, `gradient`, `stroke`, `trim`, `trimStart`, `trimEnd`, and `trimOffset` work identically across Web, Apple, Android, Flutter, and React Native.

### 3.9 Animatable SVG path morphing (`path.d`)

`d` on a `path` part is animatable across `states`, `transitions`, timeline `blendIn`/`blendOut` crossfades, and `timelines`:

```json
{
  "parts": {
    "leftEye": {
      "type": "path",
      "viewBox": [0, 0, 28, 28],
      "d": "M 14 2 C 18 2 21 6 21 14 C 21 22 18 26 14 26 C 10 26 7 22 7 14 C 7 6 10 2 14 2 Z",
      "fill": "token:shared.surfaces.page"
    }
  },
  "states": {
    "happy": {
      "leftEye.d": "M 4 17 C 7 8 21 8 24 17 C 20 13 8 13 4 17 Z"
    }
  }
}
```

Every runtime (`web/src/component-path.ts`, Swift `BBAPathData.interpolate`, Kotlin `PathData.interpolate`, Dart `interpolateAgimPathData`, and React Native) performs the same deterministic normalization and interpolation:

1. **Canonical cubic normalization**: All SVG commands (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `A/a`, `Z/z`) are converted into absolute cubic Bézier subpaths (exact degree elevation for lines and quadratics; SVG 1.1 Appendix F.6 cubic approximation for elliptical arcs; explicit closing segment on `Z` only when the current point differs from the subpath start by more than `1e-6`).
2. **Subpath matching**: Multi-subpath paths pair subpaths by index; if one side has fewer subpaths, extra subpaths are paired with a zero-area collapsed subpath at the bounding-box center of the corresponding target subpath.
3. **Exact De Casteljau subdivision**: When paired subpaths have different cubic segment counts ($m \neq n$), the shorter subpath is subdivided up to $\max(m, n)$ segments by repeatedly splitting its longest segment (by control-polygon length, first-index tie-break) at $u = 0.5$, preserving the original geometry exactly.
4. **Optimal closed-loop alignment**: For closed subpaths, every cyclic rotation in both forward and reversed winding is evaluated by squared control-point and endpoint travel cost, picking the minimum-travel alignment (so morphing between shapes with different start points or opposite winding never twists or turns inside-out). Open subpaths preserve start-to-end order.
5. **Interpolation**: At eased progress $p$ (including spring overshoot outside $[0, 1]$), each start point, control point, and endpoint interpolates linearly `a + (b - a) * p` and serializes back to canonical `M ... C ... [Z]` path data rounded to 4 decimal places. Identical endpoints or exact `0` / `1` return the original authored string unchanged.

### 3.10 Liquid goo (`blendRadius`)

A `group` or `rect` with `blendRadius` > 0 draws its **blended children** — its direct `rect` and `ellipse` children that have no children of their own — as one silhouette: their signed distance fields merged with a polynomial smooth minimum, so drops that come within about `blendRadius` of each other grow a liquid neck and fuse (a Dynamic Island splitting off a pill, a droplet loader, a gooey toggle). It needs no raster assets or shaders: every runtime traces the merged field's outline and fills it as an ordinary path.

```json
{
  "island": {
    "type": "group", "blendRadius": 18,
    "children": {
      "pill": { "type": "rect", "width": 100, "height": 36, "cornerRadius": 18, "alignX": "start", "fill": "token:shared.text.navy" },
      "drop": { "type": "ellipse", "width": 36, "height": 36, "alignX": "start", "translateX": 108, "fill": "token:shared.text.navy" }
    }
  }
}
```

- **Shapes.** Each blended child is a rounded rect (its largest `cornerRadius`, clamped to half its shorter side) or an oval filling its laid-out frame, moved by its look's `translateX`/`translateY`, turned by `rotate` and scaled by `scale × scaleX`, `scale × scaleY` about its anchor, exactly as the child would draw. A child with an empty frame, `opacity` ≤ 0 (so also one that is not `present`) or a zero scale takes no part. Its distance is the distance in its own unscaled box times `min(|scaleX|, |scaleY|)`. An oval's distance uses `k0 (k0 − 1) / k1` with `k0 = |p / r|`, `k1 = |p / r²|` (exact for circles); lengths are computed as `sqrt(x² + y²)` (not `hypot`), so every runtime agrees bit for bit.
- **Blending.** The field is the first child's distance folded with each next child's in order through `smin(a, b, k) = min(a, b) − h²·k/4`, `h = max(k − |a − b|, 0) / k`, `k = blendRadius`. `blendRadius` 0 would be a plain union; it switches the goo off instead, so the children draw as themselves.
- **Outline.** Runtimes sample the field on a grid of square cells `max(1, L / 128)` points wide, where `L` is the longer side of the box holding every shape's transformed frame, padded on each side by `blendRadius / 4` plus two cells; nodes start at the padded box's top-left corner. A node is inside when its field is below 0. Marching squares crosses a cell edge where the field, linear between its two nodes, is 0; a saddle cell joins its two inside corners when the mean of its four corners is inside. Loops are traced from the first untraced segment in row-major cell order, each segment in its listed direction, and filled with the even-odd rule (so a ring of drops keeps its hole). `web/src/component-goo.ts` is the reference; `fixtures/goo/goo.expected.json` holds loops every runtime must trace within 1e-4.
- **Drawing.** The silhouette fills with the first included child's `fill` (gradients, strokes, shadows and extrusion of blended children are not drawn) under the container's other children, inside its transform and opacity. While the goo is on, the blended children don't draw themselves; they still take their place in layout and keep their tap zones. `blendRadius` is animatable in states, transitions, timelines and bindings, and so are the children's transforms, so a timeline that slides a drop away while easing `blendRadius` down pinches it off.

## 4. Layout

Layout runs top-down, in points (dp on Android, CSS px on the web), with no rounding. The host proposes a size for the root; the root's own `width` and `height` (in `component.width` and `component.height`, defaulting to `"fill"` and `"hug"`) decide how much it takes.

**Sizing a part on one axis**, given the space its parent offers:
- a number: that many points;
- `"fill"`: all the space offered;
- `"hug"`: its content's size plus its padding. A text part's content is what the host's text measurer returns. A container's content is its children's hug extent (below). A childless rect hugs to 0.

The result is then lowered to `maxWidth` when wider (`"fill"` is the width offered, so a fixed 200 pt bar narrows on a card that has only 150 pt inside, as UIKit's `min(barWidth, available)` does), then raised to `minWidth` / `minHeight` when smaller, whatever the sizing. Content keeps its alignment inside the larger box.

**Outset.** A childless rect or ellipse with an `outset` is laid out like any other part, then drawn in its frame grown by `outset` on every side (its anchor, gradient, stroke and corner radius apply to the grown box). It takes no more room, so a glow can straddle an edge: a 7pt stroke centered 1.25pt inside a button's edge is a rect with `outset` 2.25. A negative outset draws inside the frame.

**Extrusion room.** A rect with a resting depth (§3.3) takes that many more points of height than its face: it is offered its parent's height minus the depth, and its size counts the face plus the depth. Its parent places and aligns the whole thing (face and room); its frame is the face's, at the top. `"fill"` height fills what is left above the room.

**A container's content box** is its frame minus its padding. Children are arranged in it by `stack`:
- `overlay`: every child is offered the whole content box and placed in it by `alignX` and `alignY`. Hug extent: the largest child on each axis, counting only children that are not `"fill"` on that axis.
- `row`: children are placed left to right, `gap` apart. Fixed and hug widths are taken first, in order: each child that doesn't fill is offered the width the earlier ones and their gaps leave (never below 0), so a caption takes its width and the value after it wraps in the rest, as UIKit lays such a row. Whatever width is left (never below 0) is shared equally by `"fill"` children. Each child is offered the full content height and placed on it by `alignY`. The run starts at the content box's left edge (its right edge in `rtl`, §4.1). Hug extent: the sum of non-fill widths plus gaps, and the tallest non-fill height.
- `column`: the same, top to bottom, with `alignX` across.

**Text measuring.** The runtime calls the platform's text engine: `measure(text, style, maxWidth, hugLines) → (width, height)`, where `maxWidth` is the width the text part is offered. Text wraps to `maxWidth`; wrapped text is `maxWidth` wide, or as wide as its widest line when the part has `hugLines`. Conformance files replace the text engine with a stub (§8), so layout is tested exactly while real fonts may differ by a point between platforms.

Each part's frame is reported relative to its parent's frame (the root's relative to the component's origin).

### 4.1 Right to left

In `rtl` layout (§2.2) the horizontal axis runs from the right edge. The layout above runs unchanged, and then every part's frame is mirrored in its parent: `x` becomes `parentWidth − x − width` (an outset frame mirrors as a whole). Sizes don't change. So:

- a `row` runs from right to left, and the children that fill share what is left in the same way;
- `alignX` `start` is the right edge and `end` the left;
- `padding` `[top, right, bottom, left]` reads as `[top, trailing, bottom, leading]`: the authored `left` is the leading side, so it is on the right;
- `textAlign` `start` is the right edge and `end` the left.

A text part's paragraph direction comes from its own text, not the layout: the first strong character decides (Unicode bidi rule P2–P3), so Hebrew or Arabic reads right to left in an `ltr` layout and an English product name reads left to right in an `rtl` one. Text with no strong character (digits, `9:41`, `+5`) takes the layout direction. Alignment doesn't follow the paragraph: it stays on the layout's leading or trailing edge.

A part's look is read along the same axis. Positions mirror, but art is drawn as authored:

- `translateX` from any source (the part, a variant, a state, a transition, a timeline track, a binding) moves toward the left, so a timeline that slides a part in from its leading side slides it in from the right. `anchorX` counts from the right edge, so a bar that grows from its start (`anchorX` 0) grows from the right.
- `rotate`, `tiltY`, path data, gradients, corner radii, trims and shadows are drawn as authored. A spinner turns the same way and a coin's light still comes from above.
- A part with `mirrorInRTL: true` reflects its own art too: path data across the vertical center of its `viewBox`, a gradient's `start` and `end` x to `1 − x`, `cornerRadius` `[topLeft, topRight, bottomRight, bottomLeft]` to `[topRight, topLeft, bottomLeft, bottomRight]`, `rotate` and `tiltY` negated, and on a rect or ellipse the trim window `[start, end]` to `[1 − end, 1 − start]` with `trimOffset` negated (it runs counter-clockwise from 12 o'clock). A path's trim is a share of its length from its first point, so it is unchanged. Children are laid out mirrored anyway, so on a container `mirrorInRTL` only turns its rotation and tilt the other way.
- `pointerX` (§7.3), `tapX` and `partTapX` (§7.2) count from the right edge, so a binding or trigger written for `ltr` follows the pointer the same way on screen.

Runtimes mirror the look they draw, after state, transition, timeline and binding looks are combined, so state, timeline and transition values stay as authored and every source of motion mirrors alike. Text is never reflected. Images are drawn as authored. `web/src/component-direction.ts` is the reference, ported to Swift `BBAMirror`, Kotlin `ComponentMirror` and Flutter `component_direction.dart`.

## 5. Variants and states

The look of every part comes from layers of overrides, each a map of `"part.field"` to a value:

1. the parts' own fields;
2. for each prop in `props` order that has an entry in `variants`, the entry for its current value (bools are keyed `"true"` and `"false"`; for a `list` prop, each item at 1-based index `i` applies its entry with `{i}` substituted in override part names, skipping out-of-range parts);
3. the current state's entry in `states`;
4. for each prop in `props` order, that value's `states` entry for the current state (applying `{i}` substitution for `list` props).

```json
"variants": {
  "role": {
    "secondary": {
      "face.fill": "token:shared.surfaces.card",
      "states": { "disabled": { "face.stroke": "token:shared.border.default" } }
    }
  }
}
```

Variants may override any field, layout included. A variant entry may also set the root's own size with a bare `"width"` or `"height"` key (no part name), which replaces `component.width` or `component.height` (§4) by the same layering: one preset of a full-width button can hug its label (the depth button's `chip` size). States may override only animatable fields, and never the root's size.

A state entry (or a variant's `states.<name>` entry) may also declare state-bound timeline metadata with bare keys (no dot):
- `"timeline"`: a timeline name declared in `timelines` (typically `"loop": true`) that plays automatically while the component is in that state (`null` in a variant override suppresses the base state's timeline).
- `"blendIn"`: crossfade duration in milliseconds (number $\ge 0$) or a theme motion token (`"token:motion.<name>"`) used when smoothly blending into this state's timeline.
- `"blendOut"`: crossfade duration in milliseconds or a theme motion token used when blending out of this state's timeline.

## 6. Machine and inputs

`machine` lists `{ "when"?: { name: value }, "state": name }` entries. The first entry whose `when` matches every listed prop or input is the current state; an entry without `when` always matches, so the last entry is usually the default. Inputs are booleans the runtime tracks:

| Input | True while |
|---|---|
| `pressed` | a touch, click or key press is held on the component and has not left it |
| `hovered` | a pointer is over it (web and desktop only; false elsewhere) |
| `focused` | it has keyboard or accessibility focus |

A runtime tracks presses on the component root when the machine reads `pressed`, when `events` declares `tap` without part buttons, or when `triggers` binds `"on": "tap"`: otherwise a touch or click on the component itself does nothing (no `pressed`, no `tap`), while its part buttons, the keyboard and accessibility activation still work. A card whose only button is one part reads `<event>Pressed` instead, so tapping the card's body does not trigger it.

## 7. Transitions, events, accessibility

**Transitions.** When the state changes, the first entry of `transitions` whose `from` and `to` match (`"*"` matches any) runs: every animatable field whose value differs eases from its value on screen to the new one over `duration` frames with `easing` (format §6). Colors interpolate per component in straight-alpha sRGB, unless the entry sets `colorSpace` (`"srgb"`, `"linearSrgb"`, `"oklab"`, `"oklch"`) and, for `oklch`, `hueMode` (`"shorter"`, `"longer"`): then every color field (`fill`, `stroke`, `shadowColor`, `color`, `extrudeFill`, `backFill`) and gradient stop mixes as format §5.1 describes, and a color that doesn't change stays exactly put. Inertial entries (below) decay colors in sRGB. A state change during a transition starts the next one from the values on screen. With no matching entry, or under Reduce Motion, the new values apply at once.

```json
"transitions": [
  { "to": "pressed", "duration": 6, "easing": "easeOut" },
  { "from": "pressed", "duration": 10.8, "easing": "easeOut" }
]
```

**Events.** `events` maps names to `{ "doc"? }`. The built-in event `tap` fires when a press ends inside the component, unless `accessibility.disabledWhen` matches. A part with `"tap": "<event>"` is a button of its own inside the component (the answer option's cross-off badge): a press that starts on it while it shows (its own opacity above 0) doesn't press the component, and fires that event when it ends on the part. While it is held, the input `<event>Pressed` is true (`trialPressed` for `"tap": "trial"`), so a machine entry can show that button pressed. The event must be declared in `events`. Hit testing uses the part's laid-out box with its transform.

**Slots.** A host can put its own content in any part (a LaTeX answer, an icon from the app): iOS `view(forPart:)`, web `partElement(name)`, Compose `slots[name]`. The content moves, fades, scales and flips with the part and is sized to it; the component's file decides the part's size, often from number props the host sets.

**Accessibility.** `accessibility` holds `role` (`button`, `image`, `header` or `none`), `label` (a string or `"=name"` of a text prop) and `disabledWhen` (a `when` map). A disabled component takes no presses and reports itself disabled. `focusRing` is `{ "part", "color", "width", "offset" }`: while the component has keyboard focus (not focus from a tap or click), the runtime outlines that part `offset` points outside its edge, following its corner radius. With no `focusRing`, the platform's default focus indicator shows.

### 7.1 Timelines

`timelines` maps camelCase names to keyframed animations of the component's own parts, which a host plays by name (`play("fall", params)`). The level button's drop-in is one: the coin itself falls, tumbles on its `tiltX` and lands, rather than a separate drawing.

```json
"timelines": {
  "fall": {
    "duration": 54,
    "params": { "flips": { "default": 2 } },
    "tracks": [
      { "part": "face", "field": "tiltX", "keys": [[0, "-2*pi*flips", "cubic(.25,.5,.45,1)"], [44, 0]] }
    ],
    "cues": [{ "at": 44, "emit": "landed" }]
  }
}
```

- `duration` in frames; `params` are numbers with defaults the host can override when it plays. `"loop": true` plays it again from the start at its end until the host stops it, firing its cues every time round (the coin's pulsing ring, the idle glint sweep).
- `blendIn` / `blendOut` (optional): crossfade durations in milliseconds (number $\ge 0$) or a theme motion token (`"token:motion.<name>"`). When starting or interrupting a timeline, the runtime captures the current rendered pose and blends smoothly into the new timeline over `blendIn`; when a non-looping, non-holding timeline finishes, it blends smoothly over `blendOut` back into the active state's bound timeline (or resting state look).
- Each track animates one animatable field of one part (`translateX`, `translateY`, `scale`, `scaleX`, `scaleY`, `rotate`, `opacity`, `strokeWidth`, the shadow numbers, `extrude`, `tiltX`, `tiltY`, `trim`, `trimStart`, `trimEnd`, `trimOffset`, `blendRadius` on groups and rects, or on `path` parts `d` for SVG path morphing and `wave.phase`, `wave.amplitude`, `wave.secondaryPhase`, `wave.secondaryAmplitude`, `wave.baseRadius`, `wave.lobes`, `wave.secondaryLobes`). `part` may interpolate `{expr}` over the timeline scope (rounded to an integer), skipping the track if no part with the resolved name exists. A track may carry `"repeat": { "from"?, "to"? | "count"?, "as"? }` (`from` defaults to 1, `as` defaults to `"i"`), emitting one track per integer from `from` through `to` (inclusive) with `as` bound in the scope for both `part` and `keys`. Keys are `[frame, value, easing?]` like animation keys (format §5): for scalar tracks, frames and values may be expressions over the number and bool props, the params, `fps`, and `width` and `height` (the component's laid-out size when it plays, so a motion can scale with the element — the depth button's `bounce` damps its squash on wide buttons and sweeps its sheen across the whole face); for `path.d` tracks, frames may be expressions and values are SVG path strings morphed via §3.9; a runtime resolves the timeline again when the component is laid out at a new size; the easing of a key shapes the segment it starts; two keys on one frame jump.
- Tracks on the same field stack: translations add, scales multiply, other fields take the later track. The result applies on top of the current state's look the same way: translations add to it, scales multiply it, other fields replace it. Fields no track animates keep the state's value, so a timeline can play in any state.
- `cues` are `{ "at", "emit", "value"? }`; they fire in frame order through the same handlers as events.
- `with` (optional) maps props to the values the host sets as it plays the timeline: the look it is designed around and ends on (the level button's `complete` plays with `glints` on and `ring` none). Runtimes ignore it; previews and playgrounds apply it before playing, so a timeline shows as the app plays it.
- `state` (optional) names the state the host shows while it plays the timeline, for one written relative to that state's look (the streak flame's `ignite` moves its fire strips against the `lit` state's offsets, so it ends exactly on that state). Runtimes ignore it like `with`; previews and playgrounds show that state before playing, and the component's live state for a timeline without one.
- When the timeline ends the state's look is back, unless it has `"hold": true`: then its last frame stays on screen until the host plays a timeline or stops it, the way an exit (the toast leaving, the popover dismissing) leaves the element hidden until the host removes it. A looping timeline can't hold. Playing again restarts. Under Reduce Motion every cue fires at once and nothing moves; a holding timeline shows its last frame.

### 7.2 Triggers

`triggers` is an ordered list of declarative event-to-timeline rules that let a part tap or component tap play a component timeline directly across Studio, Web, Apple, Android, and Flutter with no host glue code:

```json
"triggers": [
  { "on": "patHead", "play": "celebrate" },
  { "on": "pokeLeft", "play": "twist", "params": { "dir": -1 } },
  { "on": "tap", "when": { "state": "idle" }, "play": "tilt", "params": { "dir": "tapX * 2 - 1" } }
]
```

- `on`: `"tap"` (the built-in root component tap) or an event name declared in `events` (such as a part's `"tap": "<event>"` zone). When a tap finishes on an enabled component or part, the component emits the event to any host listeners and then runs the **first** trigger whose `on` matches and whose optional `when` matches.
- `when` (optional): a map of prop values (same as `machine`), plus `"state"` matching the component's current state. Every listed entry must match.
- `play`: a timeline name declared in `timelines`.
- `space` (optional): `"component"` (default) or `"part"`. Controls which bounding box normalizes `tapX` and `tapY` to `[0, 1]`. With `"component"`, `tapX` and `tapY` are relative to the component's bounds; with `"part"`, they are relative to the tapped part's bounds (falling back to the component's bounds for a root `"tap"`). Keyboard and accessibility activations default all tap coordinates to `0.5` (center). `tapX` and `partTapX` count from the leading edge: from the right in `rtl` layout (§4.1).
- `params` (optional): maps timeline param names (declared in `timelines[play].params`) to static numbers or expressions evaluated when the trigger fires, with number and bool props, `fps`, `width`, `height`, `tapX`, `tapY`, `partTapX`, and `partTapY` in scope (`partTapX`/`partTapY` are always normalized `[0, 1]` to the tapped part's bounds, or component bounds for root `"tap"`).
- **Auto-bound tap params:** if the target timeline declares any of `tapX`, `tapY`, `partTapX`, or `partTapY` in its `params` and the trigger does not explicitly set that param in `trigger.params`, the runtime automatically passes the resolved tap coordinate. Explicit entries in `trigger.params` always take precedence.
- `blendIn` / `blendOut` (optional): crossfade durations in milliseconds or a theme motion token (`"token:motion.<name>"`), overriding the target timeline's own `blendIn` / `blendOut`.
- `then` (optional): `"resumeStateTimeline"` (default) or `"stop"`. When `"resumeStateTimeline"`, completing a non-looping, non-holding triggered timeline smoothly blends back into the active state's bound `timeline` (if any) using `blendOut` (falling back to the state's `blendIn`). With `"stop"`, it blends back to the static state look without restarting the state timeline.
- Overlapping part tap zones hit-test top-most first (reverse drawing order, children before parents). Timeline cues do not re-fire `triggers`.

### 7.3 Reactive bindings & continuous hover tracking

`bindings` is an ordered list of continuous reactive field expressions evaluated live on top of the current state and timeline looks, enabling cursor-following eyes, 3D hover tilt cards, and magnetic controls declaratively with zero host glue code:

```json
"bindings": [
  { "part": "eyeGaze", "field": "translateX", "expr": "(pointerX - 0.5) * 32", "when": { "hovered": true }, "spring": "token:motion.fieldFocus" },
  { "part": "eyeGaze", "field": "translateY", "expr": "(pointerY - 0.5) * 26", "when": { "hovered": true }, "spring": "token:motion.fieldFocus" }
]
```

- **Pointer tracking**: While a mouse/trackpad/pen pointer hovers over the component on Web, macOS/iPadOS, Desktop Compose, and Flutter, runtimes track normalized `pointerX` and `pointerY` in `[0, 1]` relative to the component's root bounds (defaulting to `0.5` at rest). `pointerX` counts from the leading edge: from the right in `rtl` layout (§4.1).
- **`part` / `field`**: Any animatable scalar field of an existing part (same set as timeline tracks, including `wave.*`).
- **`expr`**: A number or expression evaluated with number and bool props, `fps`, `width`, `height`, `pointerX`, `pointerY`, `hovered` (`0`/`1`), `pressed` (`0`/`1`), and `focused` (`0`/`1`) in scope.
- **`when`** (optional): A map of prop values, input booleans (`hovered`, `pressed`, `focused`, `<event>Pressed`), and/or `"state"` matching the current state. When `when` stops matching, the binding smoothly springs back to its resting value (`0` for additive fields, `1` for multiplicative fields, or the base look value for replacement fields).
- **`additive`** (optional): Defaults to `true` for `translateX`, `translateY`, `rotate`, `tiltX`, `tiltY` (adds offset on top of state/timeline looks), multiplicative for `scale`, `scaleX`, `scaleY`, and replacement for other fields. Explicitly setting `additive: true` or `false` overrides the default combination mode.
- **`spring`** (optional): Closed-form damped harmonic oscillator smoothing: a theme motion token (`"token:motion.<name>"`), `"springResponse(response, damping)"`, `"springBounce(duration, bounce)"`, `"spring(damping[, velocity])"`, `{ "response"?: number, "damping"?: number }`, or `{ "duration"?: number, "bounce"?: number }`. When omitted or under Reduce Motion, the target value applies immediately.
- **O(1) Inertial transitions (`blendMode: "inertial"`):** Any entry in `component.transitions` may set `"blendMode": "inertial"` (and optional `"inertialDuration"` in milliseconds, defaulting to the transition's duration). Instead of crossfading two stacked curves when interrupted mid-flight, the runtime captures each animated numeric field's instantaneous offset `Δx₀ = current − target` and velocity `Δv₀ = currentVelocity` and decays the offset analytically with a critically damped filter `Δx(t) = e^(−ωt)·(Δx₀ + (Δv₀ + ω·Δx₀)·t)` (`ω = 5 / T`), giving glitch-free `C¹` velocity continuity at O(1) cost.

## 8. Conformance

`fixtures/components/<name>.bba.json` has a sibling `<name>.expected.json`:

```json
{
  "tokens": { "shared.button.primaryBackground": [0.11, 0.69, 0.96, 1] },
  "measure": { "perChar": 10, "lineHeight": 22 },
  "cases": [
    { "props": { "title": "GO" }, "inputs": { "pressed": false }, "size": [320, 600],
      "state": "idle", "frames": { "face": [0, 0, 320, 50] }, "looks": { "face": { "translateY": 0 } } }
  ],
  "transitions": [
    { "props": {}, "from": {}, "to": { "pressed": true },
      "samples": [{ "frame": 3, "looks": { "face": { "translateY": 4.2 } } }] }
  ]
}
```

- **measure** is the stub text engine: a string of `n` characters is `n · perChar` wide on one line; when that exceeds `maxWidth` it wraps into `ceil(n · perChar / maxWidth)` lines of `lineHeight` and is `maxWidth` wide, or `floor(maxWidth / perChar) · perChar` wide (its widest whole line) for a text with `hugLines`. Every string is at least one line tall.
- **cases**: lay out with `props` and `inputs` in a proposed `size`, in `direction` (`ltr` unless set, §4.1); match `state`, every listed frame `[x, y, width, height]` (parent-relative) and every listed look value, within 1e-4. In an `rtl` case the looks are the ones drawn under it, mirrored as §4.1 describes. `fixtures/components/layoutDirection` lays one component out in both directions.
- **transitions**: settle in `from`, change inputs or props to `to`, and sample each listed frame after the change.
- **timelines**: prepare `timeline` with `props` and `params`; match `duration`, each sample's track `values` (by part, then field) at its `frame`, and the full list of `cues` in order, within 1e-4.

`bba fixtures` regenerates expected values from the reference (`web/src/component.ts`), keeping `tokens`, `measure` and each case's inputs (`props`, `inputs`, `size`, `direction`; for transitions `props`, `from`, `to` and the sample frames; for timelines `props`, `timeline`, `params` and the sample frames).
