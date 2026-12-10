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

`bba validate` checks that every `token:` in `animations/` and `components/` names a color, text style, radius, spacing, shadow, or motion preset in the theme.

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
