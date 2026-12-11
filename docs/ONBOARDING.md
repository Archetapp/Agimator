# Agimator Onboarding Guide

This guide walks you through adding **Agimator** to your own project, connecting an AI coding agent over **MCP**, authoring 2D/2.5D/3D `.agim` files in **Agimator Studio**, and importing them into **Web**, **iOS**, and **Android**.

For the full list of what Agimator supports on each platform, and what your agent can do through MCP, see [CAPABILITIES.md](CAPABILITIES.md).

---

## 1. Install & Scaffold Your Workspace

In your project root:

```bash
npm install agimator
npx agimator init
```

This creates:

```text
your-project/
├── agimator.config.json          # Points to your theme & bundle output
├── .mcp.json                     # Registers the Agimator MCP server for agents
├── theme/
│   └── agimator.theme.json       # Light & Dark tokens (colors, type, radii, motion)
├── components/
│   └── primaryButton.agim        # Starter 2.5D tactile button
└── animations/
    └── celebrationBurst.agim     # Starter 120Hz seeded confetti burst
```

Verify your workspace right away:

```bash
npx agimator validate
```

---

## 2. Customize Your Design Tokens

Open `theme/agimator.theme.json` and align the token scales with your design system:

- `colors`: Light & Dark hex values (`{ "light": "#2563eb", "dark": "#3b82f6" }`)
- `fonts` & `textStyles`: Platform-specific font families (`web`, `ios`, `android`), sizes, weights, and line heights
- `radii` & `spacing`: Consistent layout scales
- `motion`: Reusable spring and easing presets (`springResponse(0.28, 0.72)`, `easeOut`, `cubic(...)`)

Every `.agim` component references tokens via `"token:<name>"` (with optional adjustments like `"token:accent.primary brightness(-0.18)"` or `"token:text.primary alpha(0.75)"`). Because tokens resolve at runtime, switching Light/Dark mode automatically updates every component.

---

## 3. Author Visually with Agimator Studio

Start the local Studio server:

```bash
npx agimator studio
```

Open **http://127.0.0.1:4142/** to:
- Preview components side-by-side in **Light** and **Dark**
- Drag parts directly on the canvas (move, resize, corner radius, 2.5D extrusion depth, 3D tilt, pivot)
- Edit states (`idle`, `hovered`, `pressed`, `disabled`, custom states) and spring transitions
- Author & scrub 2D timelines, component timelines, and WebGL **3D PBR scenes**
- Press **`⌘K`** for the command palette, **`⌘Z`** to undo, **`⌘S`** to format & save

---

## 4. Connect Your AI Coding Agent (MCP)

Agimator is designed so AI agents can author, visually verify, and refine components without hand-editing raw JSON blindly.

### Claude Code
`npx agimator init` already creates `.mcp.json`, or run:
```bash
claude mcp add agimator -- npx agimator mcp
```

### Cursor / Windsurf / Other MCP Clients
Add the server pointing at `npx agimator mcp` (with `BBA_EDITOR_URL=http://127.0.0.1:4142` so edits stage in Studio when it's running):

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

### Audit an Existing Codebase First (`audit_components`)
Not sure which components are worth moving to Agimator? Run the built-in component audit via MCP (tool `audit_components` or prompt `component-audit`) or directly from the shell:

```bash
npx agimator mcp --call audit_components '{"path":"."}'
```

It scans React/Vue/Svelte, Swift, Kotlin, and `.riv`/Lottie/3D files, identifies cross-platform duplication and theme sources, explains the concrete benefits for your codebase, ranks candidates into **Tier 1 Quick Wins**, **Tier 2**, and **Keep Native**, and outputs a phased migration plan.

### Two Ways to Work with Agents + Studio
1. **Browser Studio + External MCP Agent (recommended):** Run `npx agimator studio` in one terminal (`http://127.0.0.1:4142`) and connect Claude Code / Cursor with `BBA_EDITOR_URL=http://127.0.0.1:4142`. Agent edits live-stage in Studio's `⌘J` dock on dual Light & Dark canvases for 1-click Apply/Discard.
2. **In-Browser Co-pilot or Headless MCP:** Set `ANTHROPIC_API_KEY` before `npx agimator studio` to chat directly in the browser, or close Studio and MCP automatically validates and saves directly to your `.agim` files.

### Recommended Agent Loop
When you ask your agent to build a new component or 3D scene, it will:
1. Call `list_theme` and `get_spec` to learn your exact tokens and `.agim` primitives.
2. Call `run_batch` to execute semantic Studio commands (`doc.create`, `component.addPart`, `scene3d.addNode`, etc.).
3. Call `render_frame` (and `inspect_scene3d` for 3D) to visually inspect Light & Dark PNGs in headless Chrome.
4. Call `validate` to confirm zero schema or token errors.
5. Stage the changes in Studio's **`⌘J` Agent Dock** so you can tick/untick and **Apply** in one undo step.

Example prompt to try first:
> "Use the agimator MCP server to inspect my theme tokens with `list_theme`, create a new `upgradeCard.agim` component with a 6pt extruded ledge, badge pill, and hover/pressed states, verify it visually in Light and Dark with `render_frame`, and validate it."

---

## 5. Use Agimator Components & Scenes in Your App

### Generate Typed Bindings (Optional but Recommended)
Generate strongly-typed wrappers for any `.agim` file:

```bash
# TypeScript
npx agimator codegen-file components/primaryButton.agim --lang ts --out src/agim/primaryButton.ts

# Swift
npx agimator codegen-file components/primaryButton.agim --lang swift --out ios/Sources/PrimaryButton.swift

# Kotlin (Jetpack Compose)
npx agimator codegen-file components/primaryButton.agim --lang kotlin --out android/src/PrimaryButton.kt
```

Or bundle all documents + theme into one JSON file:

```bash
npx agimator build
```

### Web / React / TypeScript
```ts
import {
  DomComponent,
  WebAnimationsPlayer,
  WebScene3DController,
  checkTheme,
  loadDocument,
  themeColorResolver,
  themeTextStyle,
} from "agimator";
import themeJson from "./theme/agimator.theme.json";
import buttonJson from "./components/primaryButton.agim";

const { theme } = checkTheme(themeJson);
const doc = loadDocument(JSON.stringify(buttonJson));

const button = new DomComponent(doc, {
  props: { title: "START FREE TRIAL", role: "primary" },
  theme: theme!,
  resolveColor: themeColorResolver(theme!, "dark"),
  resolveTextStyle: (token) => {
    const s = themeTextStyle(theme!, token, "web")!;
    return { fontFamily: s.family, fontSize: s.size, fontWeight: s.weight, lineHeight: s.lineHeight };
  },
});

button.on("tap", () => console.log("Tapped!"));
button.mount(document.getElementById("cta-root")!);
```

### Apple (iOS / macOS — SwiftPM)
1. Add the Agimator Swift package in Xcode or `Package.swift`.
2. Import `Agimator` and instantiate your generated component (`PrimaryButton.makeView(...)`) or 3D scene (`Scene3DView`).
3. Pass your app's `resolveColor` and `resolveFont` closures so components inherit Dynamic Type and Dark Mode automatically.

### Android (Jetpack Compose)
1. Include `android/library` (the runtime) in `settings.gradle.kts`. Add `android/samples` only if you use Agimator's own sample components.
2. Call your generated composable (`PrimaryButton.Content(...)`) or `AnimatorScene(player)` for particle/motion timelines.
3. Animations sample in the draw phase without triggering recomposition.

### Localizing components

Components hold no copy of their own (spec `components.md` §2.1, §2.2, §4.1):

- **Strings.** Every string a person reads, including accessibility labels, is a `text` prop. Its `default` is the English Studio previews with. Pass text that is already localized: `String(localized:)`, `stringResource(...)` or `t(...)`. The generated bindings note "Shown as is" on these props. `bba validate` warns when a component bakes in a literal string. A text part nobody reads, such as a sizer, sets `"localizable": false` to opt out.
- **Numbers.** Pass numbers people read as formatted text, from `NumberFormatter`, `NumberFormat` or `Intl.NumberFormat`. Those formatters know the reader's separators, digits and plurals.
- **Right to left.** Components follow the platform's layout direction with nothing to pass:
  - iOS reads the trait collection and `semanticContentAttribute`.
  - Compose reads `LocalLayoutDirection`.
  - Flutter reads `Directionality`.
  - The web reads the CSS `direction` of the mount element.

  To force a direction, set `preferredLayoutDirection` on iOS, `layoutDirection` on Compose and Flutter, or `layoutDirection` / `setLayoutDirection` on the web. On React Native, pass `layoutDirection` to `evaluateRnComponent`.

  Rows, `start` and `end`, padding, `translateX` and `anchorX` mirror, and so do pointer and tap positions. Directional art, such as a chevron or a speech-bubble tail, sets `"mirrorInRTL": true` so it flips too. Text and images never flip.
- **Preview.** Studio's LTR/RTL button in the toolbar flips every component preview in the library.

---

## 6. Inspecting & Extending Programmatically

Because Agimator is open source, you can also import the Studio command engine directly from `agimator/core`:

```ts
import { createRegistry, Workspace } from "agimator/core";
```

And use the JSON Schema at `agimator/schema` (`spec/bba.schema.json`) in your editor for autocomplete on every `.agim` file.
