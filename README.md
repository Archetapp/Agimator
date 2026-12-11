# Agimator

**Agent-first declarative 2D, 2.5D & 3D animation and interactive component engine (`.agim`) for Apple (Swift), Web (TypeScript), and Android (Kotlin).**

Write or generate an interactive UI component, particle animation, or PBR 3D scene once as a plain, git-diffable `.agim` JSON file — and render it natively on iOS/macOS, Web, and Android with zero black-box binaries.

- **Website & Hosted Browser Studio:** [agimator.com](https://agimator.com) · [agimator.com/studio](https://agimator.com/studio) (local: `npm run site` → `http://127.0.0.1:4144/`)
- **Local Repo Bridge & Offline Studio:** `npx agimator studio` (`http://127.0.0.1:4142/` — `agimator.com/studio` connects automatically over loopback!)
- **Onboarding Guide:** [docs/ONBOARDING.md](docs/ONBOARDING.md)
- **Capabilities & Platform Support:** [docs/CAPABILITIES.md](docs/CAPABILITIES.md) — everything Agimator and its agent tools can do, per platform, plus shipped vs planned
- **Format Specs:** [spec/format.md](spec/format.md) · [spec/components.md](spec/components.md) · [spec/scene3d.md](spec/scene3d.md) · [spec/bundle.md](spec/bundle.md) · [spec/bba.schema.json](spec/bba.schema.json)

---

## Why Agimator?

- **Plain, tiny JSON (`.agim`):** Human-readable, git-diffable, and LLM-writable — typically **1–7 KB** minified.
- **Native on every platform:** Pure idiomatic Swift (`UIControl`, Core Animation, SceneKit), TypeScript (DOM, WAAPI, WebGL — **~22 KB gzip 2D / ~63 KB full 3D**, zero WASM), and Kotlin (Jetpack Compose draw-phase rendering).
- **Real UI, text & accessibility:** Native OS text layout, Dynamic Type, VoiceOver, keyboard focus rings, semantic Light/Dark tokens, and Reduce Motion built in.
- **Agent-first MCP & Browser Studio:** Open [agimator.com/studio](https://agimator.com/studio) in your browser and connect your local repo + AI coding agent over MCP (`audit_components`, `run_batch`, headless `render_frame`, and `⌘J` visual review staging).
- **100% MIT open source:** Self-host Studio, fork the spec or runtimes, zero lock-in.

---

## 60-Second Quickstart (Use as an Open-Source Plugin)

### 1. Install & initialize your project
```bash
npm install agimator
npx agimator init
```

`agimator init` scaffolds a ready-to-use workspace:
- `agimator.config.json` — project configuration
- `theme/agimator.theme.json` — Light & Dark semantic colors, typography, radii, spacing, and spring motion tokens
- `components/primaryButton.agim` — starter 2.5D tactile extruded button
- `animations/celebrationBurst.agim` — starter 120Hz seeded particle animation
- `.mcp.json` — pre-configured MCP server entry for AI coding agents

### 2. Launch Agimator Studio
```bash
npx agimator studio
```
Opens at **http://127.0.0.1:4142/** with live Light & Dark canvases, direct canvas manipulation, timeline scrubbing, theme editing, and the **`⌘J` Agent Review Dock**.

### 3. Connect your AI coding agent (MCP)
Agimator ships a stdio [Model Context Protocol](https://modelcontextprotocol.io) server (`npx agimator mcp`). Register it in `.mcp.json` (or via `claude mcp add agimator -- npx agimator mcp`):

```json
{
  "mcpServers": {
    "agimator": {
      "command": "npx",
      "args": ["agimator", "mcp"],
      "env": {
        "BBA_EDITOR_URL": "http://127.0.0.1:4142"
      }
    }
  }
}
```

When Studio is open in your browser (`http://127.0.0.1:4142`) and `BBA_EDITOR_URL` points to it, agent changes are **staged in the `⌘J` dock** so you can visually inspect Light & Dark previews, untick individual edits, and Apply in one undo step (`⌘Z`). When Studio is closed, agent commands validate and save directly to disk. You can also set `ANTHROPIC_API_KEY` (or sign in inside Studio) to chat directly inside the browser dock.

Key MCP tools & prompts:
- **`audit_components`** (and MCP prompt **`component-audit`**): scans an existing repo (Web/React, Swift/iOS, Kotlin/Android, Lottie/Rive, Three.js/SceneKit), ranks conversion candidates into Tier 1 / Tier 2 / Keep Native, explains concrete benefits, and produces a phased migration plan.
- **`submit_feature_request`**: files a missing primitive or feature request straight to the GitHub Roadmap (via `GITHUB_TOKEN`, `gh` CLI, or a 1-click prefilled URL).
- **`list_documents`**, **`describe`**, **`list_theme`**, **`get_spec`**, **`run_command`**, **`run_batch`**, **`apply_patch`**, **`render_frame`** (headless Chrome Light/Dark PNGs), **`inspect_scene3d`**, **`codegen_preview`**, **`validate`**, **`run_fixtures`**, and **`play_on_device`**.

### 4. Validate, codegen & import into your app

```bash
npx agimator fmt
npx agimator validate
npx agimator build
npx agimator codegen-file components/primaryButton.agim --lang ts --out src/generated/primaryButton.ts
npx agimator codegen-file components/primaryButton.agim --lang kotlin --package com.example.app.motion --out app/src/main/java/com/example/app/motion/PrimaryButton.kt
npx agimator codegen-file components/primaryButton.agim --lang swift --out Sources/App/Generated/PrimaryButton.swift
```

`codegen-file` output is self-contained: it embeds its own file and needs only the runtime (`agimator` on npm, the `Agimator` Swift product, `agimator-compose` on Android), never the sample library. Your `token:` colors and text styles resolve against the theme you set once at launch: `setPrimaryButtonTheme(checkTheme(json).theme)` (TypeScript), `PrimaryButton.theme = try BBATheme(json: text)` (Swift), `PrimaryButton.theme = AnimatorTheme.load(text)` (Kotlin).

#### Web / TypeScript (`agimator`)
```ts
import { DomComponent, WebScene3DController, WebAnimationsPlayer, loadDocument, themeColorResolver } from "agimator";

// Interactive 2.5D component (real DOM + native text engine + WAAPI)
const button = new DomComponent(buttonDoc, {
  props: { title: "GET STARTED", role: "primary" },
  theme,
  resolveColor: themeColorResolver(theme, "dark"),
  resolveTextStyle,
});
button.on("tap", () => console.log("Tapped!"));
button.mount(container);

// Declarative 3D PBR scene (WebGL)
const scene = new WebScene3DController(sceneDoc, canvas, { interactive: true });
scene.transition("opened");
```

#### Apple — iOS & macOS (SwiftPM)
Add this repository in `Package.swift` (`.library(name: "Agimator", ...)`):

```swift
import Agimator

let button = try DepthButton.makeView(
  .init(title: "GET STARTED", role: .primary),
  resolveColor: { token in theme.rgba(token) },
  resolveFont: { style in theme.font(style) }
)
button.on(DepthButton.Event.tap.rawValue) { startFlow() }
```
- Real `UIControl` / `UIView` / `UILabel` hierarchy with UIKit text layout, VoiceOver, and focus rings
- 120Hz baked `CAKeyframeAnimation` on Core Animation's render server
- Native **SceneKit** renderer for `scene3d` documents

#### Android — Jetpack Compose (Gradle)
Include `android/library` (the runtime, `agimator-compose`) in your Gradle build. `android/samples` (`agimator-compose-library`) holds Agimator's own generated components and animations; add it only if you use them:

```kotlin
DepthButton.Content(
    DepthButton.Props(title = "GET STARTED", role = DepthButton.Role.Primary),
    resolveColor = theme::rgba,
    resolveTextStyle = theme::textStyle,
) { event ->
    if (event == DepthButton.EventName.Tap) startFlow()
}
```
- Evaluates playheads in layout/draw phases (`graphicsLayer` / `drawBehind`) — **zero recomposition during playback**
- Follows system "Remove animations" accessibility preference

See [docs/ONBOARDING.md](docs/ONBOARDING.md) for the complete integration & MCP cookbook.

---

## CLI Reference

```bash
agimator init [dir] [--template web|react|vue|ios|swiftui|android|react-native|flutter|all] [--force] [--no-mcp]
                                                    # Scaffold a workspace with platform starters
agimator studio [--port 4142]                       # Launch Agimator Studio locally (+ /mcp HTTP endpoint)
agimator validate [files]                           # Validate .agim files & theme tokens
agimator fmt [--check] [files]                      # Format .agim files canonically
agimator build [--check]                            # Build workspace bundle (theme + docs)
agimator perf <doc> [--state <name>] [--platform web|ios|android|all]
                                                    # Profile deterministic scene3d frame cost
agimator codegen-file <file> --lang swift|swiftui|ts|react|vue|kotlin|react-native|flutter [--out <path>]
                                                    # Generate typed bindings or framework wrappers
agimator import <file.svg|figma.json|figma-url> [--name <name>] [--out <path>]
                                                    # Convert SVG / Figma into theme-token-backed .agim
agimator commands [--json] [area]                   # List Studio/MCP commands
agimator run <command> '<json>' [--dry-run]         # Run a command from the shell
agimator mcp                                        # Run MCP server over stdio
agimator mcp --http [--port 4143] [--token <tok>]   # Run Streamable HTTP MCP server for remote/cloud agents
agimator mcp --list                                 # List MCP tools + schemas
agimator mcp --call <tool> '<json>' [--out a.png]   # Invoke one MCP tool from the shell
```

Pass `--root <dir>` (or set `AGIMATOR_ROOT`) to target a specific workspace from any directory.

---

### Scene3D performance

From an Agimator source checkout with npm dependencies installed:

```bash
npm run bba -- perf fixtures/perf/teddyBear.agim --state dancing --platform all
npm run bba -- perf fixtures/perf/teddyBear.agim --state dancing --platform web --against origin/main
```

The harness simulates at 60 Hz, warms up for five frames, then measures 60 frames at 1200×1000 by default. Use `--frames` and `--size` to change the sample count and viewport. It plays the state's loop or the applicable idle loop. For static poses it applies a small deterministic rotation to the skin joints or first node. The pinned bear includes its material theme. `furShells.agim` and `gltfSkin.agim` exercise fur and skinning separately.

Web uses headless Chrome with WebGL readback. Set `BBA_CHROME` if Chrome lives outside its default location. `ios` runs release XCTest with an offscreen SceneKit Metal renderer on macOS. Android runs an EGL pbuffer on a connected emulator or device. Set `ANDROID_HOME` and, with multiple devices, `ANDROID_SERIAL`. The runner uses Android Studio's JDK on macOS if `JAVA_HOME` is unset. The table includes the renderer so software emulator results are visible.

The median describes a typical frame and p95 exposes the slow tail. Phase times exclude nested phases. Web and Android report CPU render submission and a separate GPU completion wait. SceneKit's render row includes the synchronous snapshot. Total covers the renderer through completion and excludes input timeline sampling. Counters sum the work across measured frames. On Web and Android, the fur part counters refer to strand meshes, while SceneKit also counts shell geometries.

`--against` runs the same fixture and harness in a temporary Git worktree. Older revisions with compatible renderer APIs provide total and completion measurements. A positive delta is slower. The MCP `perf` tool accepts a workspace document name and returns the same measurements as structured data.

## Repository Layout & Contributor Commands

| Path | Description |
|---|---|
| `web/src/` | TypeScript runtime (`DomComponent`, `WebAnimationsPlayer`, `WebScene3DController`) & reference evaluator |
| `swift/Sources/Agimator/` | Swift runtime (evaluator, Core Animation driver, `UIControl` components, SceneKit 3D) |
| `android/library/` | Kotlin & Jetpack Compose runtime + Maven Central publishing + JVM conformance tests |
| `android/samples/` | The generated sample library (every file in `animations/` and `components/`, typed), published separately as `agimator-compose-library` |
| `react-native/` | Conformance-tested React Native evaluator & component/timeline runtime (`@agimator/react-native`) |
| `flutter/` | Conformance-tested pure-Dart evaluator & Flutter widget runtime (`agimator_flutter`) |
| `studio/core/` | Shared command registry, undo history, workspace loader & agent staging |
| `studio/app/` | Agimator Studio visual editor (React) |
| `tools/bba/` | `agimator` CLI, `init` scaffolder, Studio server, MCP server, codegen & headless Chrome renderer |
| `site/` | Interactive landing page & live runtime playground (`npm run site`) |
| `spec/` | Format, component, bundle & Scene3D specifications + JSON Schema |
| `fixtures/` | Cross-platform conformance fixtures verified by TypeScript, Swift, and Kotlin |
| `playground/` & `android/playground/` | Native iOS and Android live-link playground apps |

The web runtime is the gold standard for behavior and look. iOS and Android follow it: when a native runtime differs from the web (in timing, layout or how a 3D scene renders), the native runtime is what changes.

### Developing in this repository
```bash
npm install
npm test                    # TypeScript build + reference evaluator & MCP tests
npm run site                # Interactive landing page & live playground (http://127.0.0.1:4144)
npm run studio              # Agimator Studio visual IDE (http://127.0.0.1:4142)
npm run preview             # Local animation & fixture preview (http://127.0.0.1:3141)
swift test                  # Swift runtime & conformance suite
cd android && ./gradlew :library:testDebugUnitTest
```

## License

MIT — see [LICENSE](LICENSE).
