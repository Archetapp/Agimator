# Format changelog

## 0 (draft, 2026-11-26)

- First version: motion timelines on host targets, keys, cues, params, expressions, theme-token colors, points, `x-` custom properties.
- Easing: named cubics, `cubic()`, `hold`, the UIKit-style `spring()` (pinned to the web's `springEasing`), the SwiftUI-style `springResponse()`.
- SplitMix64 `random(seed, index)`.
- Reduce Motion policies: `skip`, `skipToEnd`, alternate timeline.
- Tracks on additive or multiplicative properties stack; `quadIn` and `quadOut` easings (exact quadratics), used for thrown arcs.
- Scenes: `nodes` with `rect`/`ellipse` shape nodes and seeded particle `emitter`s (`let`, `start`, `life`, `props` of age `t`); `mix`, `step` and emitter-only `rand(k)`; expressions are parsed once and evaluated per particle; `t`, `i`, `seed` reserved.
- Strokes nodes and the `strokes` value (iOS lightning encoding and outline), and `sequences` (seeded random timeline order, no immediate repeats).
- Component timelines can `hold` their last frame (2026-11-27).
- Text styles take `tracking`, extra space after each character in points; text parts take `textAlign` (`start`, `center`, `end`) for wrapped lines; childless rects and ellipses take `outset`, drawing past their frame without taking more room. A trimmed stroke that runs on past 12 o'clock is one unbroken stroke (2026-11-27).
- Rects and ellipses take `strokeAlign` (`inside`, `center`): a centered stroke straddles the edge the way a `CAShapeLayer` border does (2026-11-30).
- Flat rects and ellipses take `perspective`, the eye's distance in points: their tilt is seen in perspective; solids take `lit: false` to turn without shading (2026-11-30).
- A component variant can set the root's `width` and `height` with bare `width` / `height` keys, so one preset of a full-width component can hug its content (2026-12-02).
- Rects take `cornerStyle` (`circular`, `continuous`, `continuousPath`): Apple's continuous corner as Core Animation draws a layer and as `UIBezierPath(roundedRect:cornerRadius:)` returns it, from one outline definition checked by `fixtures/corners/` (2026-12-02).
- Text parts take `hugLines`: wrapped text is as wide as its widest line; the text measurer takes a fourth argument, `hugLines` (2026-12-02).
- Parts take `maxWidth` (points or `"fill"`, the width offered); a negative `extrude` sinks the face past the ground instead of stopping at it (2026-12-02).
- In a row, each child that doesn't fill the width is offered what the earlier children and gaps leave, not the whole row, so a value after a caption wraps inside the row instead of running past it (2026-12-02).
- Text parts take `minScale`: below 1 the text stays on one line and its font shrinks to fit the width it is offered, down to that share, then truncates. The depth button's title shrinks to 0.7 instead of wrapping (2026-12-07).
- Declarative 3D scenes (`scene3d`): camera, lights, PBR materials with dynamic color/texture slots and procedural textures, hierarchical 3D primitives (`group`, `box`, `roundedBoard`, `plane`, `cylinder`, `sphere`, `peelingSheet`), `let` scope, named pose states and spring transitions, constraints (`clamp`, `followMin`, `visibility`, `drive`, `driveCamera`), peeling-sheet actions, orbit/tap interaction rules, and shared-element flight metadata (`spec/scene3d.md`, `fixtures/scene3d/`) (2026-12-09).
- Repeated component parts (`repeat: { count, from?, as? }`), conditional layout presence (`present`), `list` enum props with `{i}` indexed variant overrides, and parameterized component timeline tracks (`part` `{expr}` interpolation and track `repeat: { from?, to? | count?, as? }`) (`spec/components.md`, `fixtures/components/repeat.bba.json`) (2026-12-09).
- Theme `materials`: named 3D surface presets (`material.glass.frosted`, …) with `use` chains, and `scene3d` materials that start from one with `"use": "token:material.<path>"` and override its fields. Raw `wrap` and `doubleSided` now inherit instead of resetting to `clamp` / `false` in overrides (`spec/bundle.md` §1.1, `fixtures/scene3d/themeMaterials.bba.json`) (2026-12-11).
- `scene3d` has one canonical shading and color model on every runtime, generated for each from one shading library (`spec/scene3d.md` §4.1, `spec/shaders/`). Lighting is physically linear: colors and lights are decoded from sRGB, terms add in linear HDR, and PBR Neutral tone mapping maps the result for display. Up to 4 directional lights plus the last ambient light are used. Meshes wind counter-clockwise. Translucent materials cull back faces unless `doubleSided`. The web render is the reference. `fixtures/scene3d/lightPacking.expected.json` and the web, Android and iOS renders in `fixtures/scene3d/goldens/` check it (§4.2) (2026-12-11).
- `scene3d` materials take `sheen`, `sheenColor` and `sheenRoughness`, a grazing-angle fuzz layer for velvet, felt and plush (glTF `KHR_materials_sheen`). They also take `anisotropy` and `anisotropyRotation`, which stretch highlights along the surface tangent for brushed metal, satin and hair (glTF `KHR_materials_anisotropy`). All five work in theme materials and state and variant overrides (`spec/scene3d.md` §4) (2026-12-11).
- Version 0 can still change without a migration until the first animation ships in an app.
