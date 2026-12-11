# Introduction

Agimator is a declarative engine for interactive UI components, 2D animations and 3D scenes. You describe each one once, in a small JSON file (`.agim`), and every platform's own runtime renders it natively: the DOM and WebGL on the web, UIKit, Core Animation and SceneKit on Apple platforms, and Jetpack Compose on Android. Flutter and React Native runtimes follow the same format.

This reference documents the file format, the runtimes, and the tools around them. It is written for the people who build with Agimator and for the AI agents that author `.agim` files for them. Every page is also available as Markdown: add `.md` to its URL.

## How the docs are organized

- **[Quickstart](/docs/quickstart):** install Agimator, open Studio, connect an agent and use a component in your app.
- **[Platform support](/docs/capabilities):** what each runtime supports, every agent capability, and what is shipped or planned.
- **Format reference:** the contract every runtime implements. [Documents and animations](/docs/format) cover timelines, values, easing and particles. [Components](/docs/components) cover parts, layout, states and interaction. [3D scenes](/docs/scene3d) cover the scene graph, materials and rigs. [Theme and bundle](/docs/theme) cover design tokens.
- **Agents and tools:** the [MCP tools](/docs/mcp) an agent calls, the [editor commands](/docs/commands) every change goes through, and the [CLI](/docs/cli).

## Install

Agimator is open source under the MIT license. Install the package for each platform you ship. The `agimator` npm package also contains the CLI, Studio and the MCP server, so install it in any project you author files in.

```bash Web
npm install agimator
npx agimator init
```

```swift Apple
// Package.swift
.package(url: "https://github.com/Archetapp/Agimator.git", from: "0.1.0")
```

```kotlin Android
// build.gradle.kts
implementation("com.agimator:agimator-compose:0.1.0")
```

```bash React Native
npm install agimator @agimator/react-native
```

```yaml Flutter
# pubspec.yaml
dependencies:
  agimator_flutter:
    path: ../Agimator/flutter
```

## Runtimes

| Runtime | Package | Renders with |
|---|---|---|
| `web` | `agimator` (npm) | DOM, Web Animations, WebGL2 for 3D |
| `apple` | `Agimator` (SwiftPM), iOS 17 and macOS 14 | UIKit, Core Animation, SceneKit |
| `android` | `com.agimator:agimator-compose`, API 26 | Jetpack Compose, OpenGL ES 3 for 3D |
| `flutter` | `agimator_flutter` | Flutter widgets |
| `react-native` | `@agimator/react-native` | React Native views |

The web runtime is the reference implementation. Shared conformance fixtures hold every runtime to the same numbers, and where a native runtime differs from the web, the native runtime changes. Feature-by-feature support is on [Platform support](/docs/capabilities).

## Documents

A document is one `.agim` file (or `.bba.json`) that holds a component, an animation, or a 3D scene. Files are plain JSON, usually 1–7 KB, and every field is checked when the file loads: an unknown field is an error, so typos never pass silently.

- `bba` is the format version. Version `0` is current.
- `name` is the camelCase name hosts load the document by, and the name generated code uses.
- `fps` sets the frame rate that every time in the file is counted in.
- A `component`, `scene3d` or `timelines` block holds the document's content.

```json
{
  "bba": 0,
  "name": "statusPill",
  "fps": 60,
  "component": {
    "props": { "label": { "type": "text", "default": "Online" } },
    "width": "hug",
    "height": "hug",
    "parts": {
      "pill": {
        "type": "rect",
        "width": "hug",
        "height": "hug",
        "padding": [6, 12, 6, 12],
        "cornerRadius": 999,
        "fill": "token:shared.button.primaryBackground",
        "children": {
          "title": { "type": "text", "text": "=label", "style": "token:type.button", "color": "token:shared.text.inverse" }
        }
      }
    },
    "states": { "idle": {}, "pressed": { "pill.scale": 0.96 } },
    "machine": [{ "when": { "pressed": true }, "state": "pressed" }, { "state": "idle" }],
    "transitions": [{ "duration": 9, "easing": "springResponse(0.3, 0.8)" }]
  }
}
```

## Theme tokens

Documents never hard-code a color or a font. They name a **token**, such as `token:shared.text.primary` or `token:type.button`, and the runtime resolves it against the app's theme for the current appearance, Light or Dark. The theme also holds radii, spacing, shadows, motion presets and 3D materials. Changing the appearance recolors every live component on the next frame. See [Theme and bundle](/docs/theme).

```json
{
  "bbaTheme": 0,
  "name": "myApp",
  "appearances": ["light", "dark"],
  "colors": {
    "shared.text.primary": { "light": "#111318", "dark": "#F1F3F7" }
  },
  "textStyles": {
    "type.button": { "font": "rounded", "size": 17, "weight": 700, "lineHeight": 22, "scalesWith": "headline" }
  }
}
```

## Using a document

Load the theme and a document, create a component with its props, listen to its events and mount it. Generated bindings (`npx agimator codegen-file`) give each document typed props and events on every platform.

```ts Web
import { DomComponent, checkTheme, loadDocument, themeColorResolver } from "agimator";

const { theme } = checkTheme(themeJson);
const pill = new DomComponent(loadDocument(pillText), {
  props: { label: "Online" },
  theme: theme!,
  resolveColor: themeColorResolver(theme!, "light"),
});
pill.on("tap", () => openStatus());
pill.mount(document.getElementById("status")!);
```

```swift Apple
import Agimator

let pill = try StatusPill.makeView(
  .init(label: String(localized: "Online")),
  resolveColor: { token in theme.rgba(token) },
  resolveFont: { style in theme.font(style) }
)
pill.on(StatusPill.Event.tap.rawValue) { openStatus() }
```

```kotlin Android
StatusPill.Content(
    StatusPill.Props(label = stringResource(R.string.online)),
    resolveColor = theme::rgba,
    resolveTextStyle = theme::textStyle,
) { event ->
    if (event == StatusPill.EventName.Tap) openStatus()
}
```

## Agents

Agimator ships a Model Context Protocol server, so an AI coding agent can read the spec, edit documents through the same commands people use in Studio, render what it made, and check it. Run it over stdio for a local agent or over Streamable HTTP for a remote one. When Studio is open, agent edits wait in its review dock until a person applies them. See [MCP tools](/docs/mcp).

```bash Claude Code
claude mcp add agimator -- npx agimator mcp
```

```json MCP client config
{
  "mcpServers": {
    "agimator": {
      "command": "npx",
      "args": ["agimator", "mcp"],
      "env": { "BBA_EDITOR_URL": "http://127.0.0.1:4142" }
    }
  }
}
```

## Conventions

- **Units.** Lengths are points: CSS pixels on the web, points on Apple platforms, dp on Android. Times are frames at the document's `fps` unless a field says milliseconds or seconds. Angles are radians.
- **Expressions.** Any number may be a string expression of the document's params, such as `"2 * pi * flips"`. Expressions are evaluated once, when a timeline is prepared, never per frame.
- **Reduce Motion.** Every runtime follows the platform's reduce-motion setting. Each document chooses what happens: skip to the end, skip entirely, or play a gentler timeline.
- **Versioning.** The format version is the `bba` field. Changes to the format are listed in the [changelog](/docs/changelog).
