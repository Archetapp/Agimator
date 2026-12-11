# BrainblastAnimator theme and bundle, version 0

The app's colors, text styles, components and animations ship as **one file**, `agimator.bundle.json` (or legacy `.bba`), which every runtime reads. Hosts no longer resolve colors or fonts: a `token:` value resolves against the bundle's theme for the current appearance. This file extends [format.md](format.md) and [components.md](components.md).

## 1. Theme

`theme/agimator.theme.json` is the source of truth for the app's colors and text styles.

```json
{
  "bbaTheme": 0,
  "name": "brainblast",
  "appearances": ["light", "dark"],
  "fonts": { "rounded": { "ios": "rounded", "android": "sans-serif", "web": "ui-rounded, system-ui, sans-serif" } },
  "textStyles": { "type.button": { "font": "rounded", "size": 17, "weight": 700, "lineHeight": 22, "scalesWith": "headline" } },
  "colors": { "shared.button.primaryBackground": { "light": "#2a6bff", "dark": "#2a6bff" } }
}
```

- **colors** maps a token path (dot-separated camelCase, the same tree as the app themes and Figma's `Theme` collection) to one `#rrggbb` or `#rrggbbaa` value per appearance. Every appearance must be present. `token:shared.text.primary` in a file resolves to `colors["shared.text.primary"][appearance]`, as straight-alpha sRGB.
- **fonts** names a family per platform. On iOS, `rounded`, `default`, `serif` and `monospaced` are system font designs; anything else is a font name. On Android, `sans-serif`, `serif`, `monospace` and `default` are the system families. On the web the value is a CSS `font-family` list.
- **textStyles** maps a token path to `{ "font", "size", "weight", "lineHeight", "scalesWith"?, "tracking"? }`: size and line height in points, weight 100 to 900, `scalesWith` an iOS Dynamic Type text style (`body`, `headline`, `caption1`, …) the size follows on iOS and, by ratio, on Android, and `tracking` extra space after each character in points (UIKit `kern`, SwiftUI `tracking`, CSS `letter-spacing`, Compose `letterSpacing`; default 0).
- **radii** (optional) maps a token path (e.g. `radius.button`) to `{ "value": number, "doc"? }`: corner radius in points, referenced as `"token:radius.button"` in `cornerRadius` (single or per-corner).
- **spacing** (optional) maps a token path (e.g. `space.md`) to `{ "value": number, "doc"? }`: spacing in points, referenced as `"token:space.md"` in `padding` and `gap`.
- **shadows** (optional) maps a token path (e.g. `shadow.depthButton`) to `{ "color", "opacity", "radius", "offsetX", "offsetY", "doc"? }`: elevation preset referenced as `"shadow": "token:shadow.depthButton"` on a solid part (explicit `shadowColor`/`shadowOpacity`/`shadowRadius`/`shadowOffsetX`/`shadowOffsetY` fields override individual values).
- **motion** (optional) maps a token path (e.g. `motion.press`) to `{ "duration", "easing", "doc"? }`: duration in seconds and easing curve, referenced as `"motion": "token:motion.press"` on a component transition.
- **materials** (optional) maps a token path (e.g. `material.glass.frosted`) to a 3D surface preset: any `scene3d` material field ([scene3d.md](scene3d.md) §4) except `componentSync`, plus `"use"?` and `"doc"?`. A scene material starts from one with `"use": "token:material.glass.frosted"` and overrides any field it sets itself (§1.1).

### 1.1 Material tokens

```json
"materials": {
  "material.glass.clear": { "color": "#FFFFFF", "roughness": 0.02, "transmission": 1, "ior": 1.5, "thickness": 0.5, "doc": "Clear window glass" },
  "material.glass.frosted": { "use": "token:material.glass.clear", "roughness": 0.42, "doc": "Frosted glass" }
}
```

- Fields follow the glTF 2.0 metallic-roughness model and its `KHR_materials_*` extensions (`clearcoat`, `iridescence`, `sheen` as `sheen`/`sheenColor`/`sheenRoughness`, `anisotropy` as `anisotropy`/`anisotropyRotation`, `transmission`, `ior`, `volume` as `thickness`/`attenuationColor`/`attenuationDistance`, `emissive_strength` as `emissiveIntensity`), so a material means the same thing in Agimator, three.js, Filament and Blender. `dispersion` is Agimator's own strength scale (see scene3d.md §4), not glTF's 20/Abbe number.
- Values are literals: numbers in the field's range, colors as `#rrggbb`, `#rrggbbaa`, `token:<color>` (resolved for the current appearance) or `slot:<name>`, textures as `procedural:<name>` or `slot:<name>`. Expressions belong in the scene that uses the token.
- `"use": "token:material.<path>"` starts from another material token; its fields apply first, this token's on top. Chains may be any length and must not loop.
- In a scene, `scene3d.materials.<name>.use` names a token; the token's flattened fields apply first, then the scene material's own fields (which may be expressions). `use` is not allowed in state or variant `materials` overrides: those patch the resolved material. A runtime that finds no such token uses the scene's own fields; `bba validate` reports the unknown token.
- `wrap` and `doubleSided` inherit like every other field: a scene material sets them only to change the token's value.

`bba validate` checks that every `token:` in `animations/` and `components/` names a color, text style, radius, spacing, shadow, motion preset, or material in the theme.

## 2. Appearance

Each runtime has one appearance setting: `light`, `dark` or follow the system (the default). Changing it recolors every live component and animation on the next frame.

## 3. Bundle

`agimator build` writes `dist/agimator.bundle.json`: one JSON object.

```json
{ "bbaBundle": 0, "version": "0.2.0", "theme": { }, "documents": { "depthButton": { }, "pathCoinDropIn": { } } }
```

- `version` is the animator package version.
- `theme` is the theme file's content.
- `documents` maps each name to its file's content, for every file in `animations/` and `components/`. Fixtures are not bundled.

A runtime loads the bundle, checks each document as it would a file, and gives each document the bundle's theme. `bba codegen` embeds the bundle in each platform's package, so apps get it with the package version. Images are the exception: they ship beside the bundle as files (components §3.6).
