# Agimator Capabilities

What Agimator can do today, on which platforms, and what an AI agent can do with it. This page is the one list of capabilities for people who use Agimator and for the agents that work on it.

- **People:** read it to learn what you can build and which platforms render it.
- **Agents:** the Agimator MCP server serves this page through `get_spec` with `topic: "capabilities"`. With no `section`, it returns the authoring cheat sheet followed by this page's outline. With `section: "platform support"`, `"roadmap"`, `"agent capabilities"` or `"all"`, it returns that part of this page. It is also at [agimator.com/docs/capabilities](https://agimator.com/docs/capabilities) and as Markdown at [/docs/capabilities.md](https://agimator.com/docs/capabilities.md). Read it before you tell someone a feature is missing. If it really is missing, offer the closest shipped feature and file it with `submit_feature_request`.

> **Keeping this page current.** When you ship, rename or remove a feature, update this page in the same pull request: the platform matrix (§2), the feature section, and the roadmap (§9). Then run `npm run agent-docs` to refresh the copy embedded for Studio's in-browser agent (a test fails while it is stale). The format itself is defined in the specs ([format](../spec/format.md), [components](../spec/components.md), [scene3d](../spec/scene3d.md), [bundle](../spec/bundle.md)). This page summarizes them and links to them. Where the two disagree, the spec wins, and this page needs fixing.

Version described: npm `agimator` 0.1.x, format version 0 (`"bba": 0`).

---

## 1. What Agimator is

Agimator is a declarative animation and component engine. You describe an interactive UI component, a 2D animation or a 3D scene once, as a plain JSON `.agim` file (also `.bba.json`). Each platform's own runtime then draws it natively. There is no shared binary, no WASM and no video. Files are small (usually 1–7 KB minified), easy to review in a diff, and easy for an LLM to write.

There are three kinds of document. One file may hold a component or a 3D scene together with timelines:

| Kind | Top-level key | What it is |
|---|---|---|
| **Animation** | `timelines` with `targets` or `nodes` | Keyframe and spring timelines that animate the host app's own views, or shapes, particles and strokes that the runtime draws |
| **Component** | `component` | A real interactive element (button, card, coin): parts, layout, props, variants, a state machine, transitions, timelines, triggers, bindings and accessibility |
| **3D scene** | `scene3d` | A PBR scene graph with camera, lights, materials, rigs, pose states, actions, interaction and shared-element flight |

Every document ships with the app's **theme** (colors, text styles, radii, spacing, shadows, motion and 3D materials, in Light and Dark) in a single bundle, `agimator.bundle.json`.

---

## 2. Platform support

The web runtime is the reference implementation. When a native runtime differs from the web in timing, layout or look, the native runtime is the one that changes. Shared conformance fixtures in `fixtures/` hold every runtime to the same numbers, within 1e-4.

This table reflects the code as of 2026-12-11. **Yes** means it works in the runtime, **Partial** means some of it works (the note says what's missing), **Math only** means the evaluator computes it but nothing draws or plays it yet, and **No** means it isn't supported.

### Runtimes and minimum versions

| Runtime | Package | Draws with | Minimum |
|---|---|---|---|
| Web | `agimator` (npm) | DOM, Web Animations, WebGL2 for 3D | ES2022 browser; WebGL2 for 3D (no fallback). CLI needs Node 20+ |
| iOS | `Agimator` (SwiftPM) | UIKit `UIControl`/`UIView`, Core Animation, SceneKit with Metal shader modifiers | iOS 17 |
| macOS | `Agimator` (SwiftPM) | Core Animation, SceneKit | macOS 14 |
| Android | `android/library` (Maven Central) | Jetpack Compose, plus OpenGL ES 3 for richer 3D | API 26 |
| Flutter | `agimator_flutter` | Flutter widgets, CustomPainter | Dart 3.4 |
| React Native | `@agimator/react-native` | RN `View`s from the shared evaluator | React Native 0.72, React 18 |

### 2D animations and components

| Feature | Web | iOS | macOS | Android | Flutter | React Native |
|---|---|---|---|---|---|---|
| Timelines, tracks and cues | Yes | Yes | Yes | Yes | Yes | Partial: values and cues only; your code applies them |
| Shape and strokes nodes | Yes | Yes | Yes | Yes | Yes | No |
| Particle emitters | Yes | Yes | Yes | Yes | Yes | Yes |
| Sequences | Yes | Yes | Yes | Yes | Math only | No |
| Interactive components | Yes | Yes | No: snapshots only | Yes | Yes | Partial: see note 1 |
| `group`/`rect`/`ellipse`/`text` parts | Yes | Yes | – | Yes | Yes | Yes (approximate text measuring) |
| `path` parts and `d` morphing | Yes | Yes | – | Yes | Yes | No |
| `image` parts | Yes | Yes | – | Yes | No | No |
| States, machine and variants | Yes | Yes | – | Yes | Yes | Yes |
| Animated transitions | Yes | Yes | – | Yes | Yes | No: states switch instantly |
| Inertial blending (`blendMode: "inertial"`) | Yes | Math only | – | Math only | Math only | No |
| Component timelines and triggers | Yes | Yes | – | Yes | Yes | Math only |
| Pointer and hover bindings | Yes | Yes | – | Yes | Yes | Math only |
| `wave` contours, trim paths, goo | Yes | Yes | – | Yes | Yes | No |
| Extrusion | Yes | Yes | – | Yes | Yes | Partial: flat plate |
| Tilt, light and perspective | Yes | Yes | – | Yes | No | No |
| Right-to-left layout | Yes | Yes | – | Yes | Yes | Math only |
| Springs, `steps`, OKLab/OKLCH color | Yes | Yes | Yes | Yes | Yes | Yes |
| Screen reader | Yes (ARIA) | Yes (VoiceOver) | – | Yes (TalkBack) | Partial | Partial |
| Keyboard focus and `focusRing` | Yes | Yes | – | Yes | Partial: no ring or key activation | No |
| Reduce Motion | Yes | Yes | Yes | Yes | Yes | No |
| Text scaling (Dynamic Type) | Browser zoom | Yes (`scalesWith`) | No | Yes (`sp`) | No | No |
| Live link to Studio | No | Yes (DEBUG builds) | Partial: receives edits; no inspect or screenshot | Screenshots over adb only | No | No |

### 3D scenes (`scene3d`)

Flutter and React Native don't render `scene3d` yet.

| Feature | Web | iOS / macOS | Android |
|---|---|---|---|
| Renders 3D | Yes (WebGL2) | Yes (SceneKit) | Yes: see note 2 |
| PBR (metal, clearcoat, iridescence), sheen, anisotropy, tone mapping | Yes | Yes | OpenGL path only |
| Glass (transmission, refraction, dispersion) | Yes | Yes | Yes (OpenGL path) |
| Fur and fur motion | Yes | Yes | Yes (OpenGL path) |
| Rigs (joints, skinning, IK, springs, layers), morph targets, face rigs | Yes | Yes | Yes (OpenGL path) |
| Procedural textures | Yes | Yes | No |
| `slot:` image textures | Yes | Yes | Canvas path only |
| `component:` textures | Yes, kept live by `componentSync` | Partial: a static snapshot of rects, ellipses and text | Partial: a bitmap you supply, Canvas path only |
| Orbit and tap interaction, flight | Yes | Yes | Yes |
| Press, hover and 3D `bindings` | Yes | Math only | Math only |
| Contact shadow | Yes | Yes | Canvas path only |

**Notes**

1. **React Native** runs the same evaluator as the web, so its numbers match the fixtures. Its generated components draw only rects, ellipses, text and a flat extrusion plate, and they switch between states instantly. Its generated animations draw only particles. Use it for simple elements; for anything richer, use a WebView or a native runtime.
2. **Android** picks a 3D renderer for each scene. Scenes with glass, fur, `extrude`, `waveSphere` or a rig use OpenGL ES 3, which has full PBR shading and tone mapping but no image textures or contact shadow. All other scenes use a Compose Canvas, which has simple diffuse lighting, image textures and the shadow. So a scene that uses only sheen or anisotropy loses those effects.
3. **Conformance.** All runtimes check the 2D timeline fixtures.
   - Web, Swift and Kotlin also check the component, app-component and 3D fixtures, plus render goldens. Flutter checks color, goo, trim and its own visual fixtures.
   - Continuous integration runs on the web subset, `swift test` on macOS (so the iOS-only component view isn't built in CI), and the Android unit tests.

---

## 3. Components (`component`)

Spec: [spec/components.md](../spec/components.md)

- **Parts:** `group`, `rect`, `ellipse`, `path` (SVG `d` in a `viewBox`), `text` and `image`. Parts nest, draw in order, and can be repeated with `repeat` (1–100 copies).
- **Layout:** `overlay`, `row` and `column` stacks. Sizes are a number of points, `fill` or `hug`, with min/max limits, padding, gap, alignment and `outset`. Text is measured by each platform's own text engine (`maxLines`, `minScale`, `hugLines`).
- **Props:** `text`, `number`, `bool`, `enum` and `list`. **Variants** override any field for a given prop value, including per-state overrides and the root's size.
- **State machine:** an ordered list of rules over props and the inputs `pressed`, `hovered` and `focused`. The first rule that matches picks the state.
- **Transitions:** duration and easing per `from` → `to`. Colors can blend in `srgb`, `linearSrgb`, `oklab` or `oklch` (with `hueMode`). `blendMode: "inertial"` keeps velocity when an animation is interrupted mid-flight.
- **2.5D solids:** extrusion depth, `tiltX`/`tiltY`, a light direction, gradients, strokes, shadows and corner styles.
- **Vector effects:**
  - `path.d` morphs between states and timelines using cubic Béziers.
  - Procedural `wave` contours.
  - Trim paths (`trimStart`, `trimEnd`, `trimOffset`) on rects, ellipses and paths.
  - Liquid "goo" blending (`blendRadius`) on groups and rects.
- **Component timelines:** keyframed animations of the component's own parts that the host plays by name. They can take params, blend in and out, and fire cues such as `landed` and `haptic.tick`.
  - A state can loop a timeline while it is active (`states.<name>.timeline`).
  - Declarative **triggers** play a timeline when an event fires, optionally with tap-position params.
  - **Bindings** continuously drive any field from `pointerX`/`pointerY`, inputs or props, with closed-form spring smoothing.
- **Events and slots:** a built-in `tap` event, part-level buttons (`"tap": "<event>"`), and host content placed into any part (slots).
- **Accessibility:** a role, label and disabled state. Each platform provides its own screen-reader support, keyboard focus rings (`focusRing`), Dynamic Type through `scalesWith`, and Reduce Motion.
- **Localization:** no copy is baked in. Every string a person reads comes from a `text` prop, and validation warns about literal display strings. Right-to-left layout mirrors positions, and `mirrorInRTL` also mirrors a part's art.

## 4. 2D animations (`timelines`, `nodes`)

Spec: [spec/format.md](../spec/format.md)

- **Timelines** have tracks, keys and cues, with params and expressions (including seeded `random`) that are evaluated once when the timeline is prepared.
- **Motion properties:**
  - Translate, scale, rotate (including `rotateX`/`rotateY`), opacity and anchor.
  - Corner radius, border, shadow, background, border and shadow colors, and `zIndex`.
  - Host-defined `x-*` properties.
  - Tracks on additive and multiplicative properties stack, so curved arcs can be written exactly.
- **Nodes that the runtime draws:** `rect`/`ellipse` shapes, seeded particle **emitters** (`count`, `life`, per-particle `let` and `props`), and variable-width **strokes** (for example lightning).
- **Sequences:** timelines played back to back in seeded random order, never playing the same one twice in a row.
- **Cues:** named events at a frame. Cues starting with `haptic.*` or `sound.*` are sensory cues, which a host routes to haptics or sound in one place.
- **Reduce Motion policies:** `skipToEnd` (the default), `skip`, or a replacement timeline.

## 5. 3D scenes (`scene3d`)

Spec: [spec/scene3d.md](../spec/scene3d.md)

- **Geometry:**
  - Basic shapes: `group`, `box` (with a chamfered bevel), `roundedBoard`, `plane` (subdivided) and `cylinder`.
  - Surfaces of revolution and paths: `sphere`, `waveSphere` (organic, with animatable lobes), `torus`, `lathe` (a revolved profile) and `extrude` (points or an SVG `d` with holes and bevels).
  - `tube` (a Catmull-Rom spline), `mesh` (custom polyhedron) and `sparkle` (a twinkling glint).
  - `peelingSheet`, a curved page held at its spine, with animatable `peel`, `arch`, `curl` and `cornerCurl`.
  - `joint` bones.
- **Shape animation:**
  - `morphTargets` on lathes, tubes and meshes. `extrude.d` morphs as well.
  - `conformTo` projects decals, eyes and mouths onto a curved surface and keeps them on it as the surface deforms.
  - `attachTo` marks a part that must stay touching another, and is checked by `inspect_scene3d`.
- **Character rigging:**
  - `joint` nodes with `pivot` points and linear-blend `skin` (automatic or explicit weights, up to 4 influences).
  - Two-bone `ik` with pole vectors, `pin`, and `springFollow` for secondary motion.
  - Animation `layers` with joint masks.
  - Face-rig helpers: a talking mouth built from a morphing tube lip line plus a morphing extrude opening.
- **PBR materials (glTF/OpenPBR model):**
  - Core fields: color, roughness, metalness, emissive, opacity and clearcoat.
  - Special surfaces: iridescence, sheen, and anisotropy.
  - Glass: transmission, IOR, thickness, dispersion and attenuation. Refraction can show a backdrop.
  - **Fur:** strand coats with density, clumping, flow, combing, curl and edge strands. The coat moves on its own: it trails the object's motion, sags under gravity, swirls when spinning, and reacts to scene `wind`.
- **Textures:**
  - `slot:` for an image the host supplies.
  - `procedural:` (`pageEdges`, `linenCloth`, `paperGrain`, `brushedMetal`, `radialMetal`, `knurledEdge`, `holoFoil`, `starfield`).
  - `component:`, a live Agimator 2D component drawn into the texture, kept in sync with `componentSync`.
- **Material tokens:** reusable materials in the theme (`use: "token:material.…"`), each overriding only what differs from its base.
- **Looks:**
  - Environment presets: `studio`, `warmJewelry`, `dramaticDark` and `softPastel`.
  - Tone mapping: `pbrNeutral` (the default, which keeps brand colors exact), `agx`, `aces2` or `none`.
  - Dithering, an EDR headroom limit, and a soft contact shadow.
- **Behavior:**
  - `props` and `variants`.
  - Named pose **states**, each with an optional looping timeline and camera override.
  - **Transitions** (with `*` wildcards) and one-shot **actions** with params, which play on top of ambient motion.
  - An `idle` loop, continuous `bindings` for hover and pointer, and `constraints` (`clamp`, `followMin`, `visibility`, `drive`, `driveCamera`).
- **Interaction:** orbit by dragging; tap by raycasting against a node or a screen region; press anticipation states; hover. `flight` provides shared-element transitions.
- **glTF 2.0:**
  - Import `.glb`/`.gltf` files: joints, skinned meshes, morph targets, PBR materials (including KHR extensions) and animation clips.
  - Export a scene as a `.glb`, with IK, pins and springs baked into the joints.
  - Retarget humanoid clips (Mixamo, Blender or Unreal bone names) onto any rig.
  - Not imported: textures, cameras, lights and compressed meshes. Not exported: lights, sparkles, fur and procedural textures.
- **Presets** (`scene3d.create`): `box`, `coin`, `card`, `book` and `blank`.

## 6. Motion, color and theme

- **Easings:**
  - Standard curves: `linear`, `hold`, `ease`, `easeIn`, `easeOut`, `easeInOut`, `quadIn`, `quadOut` and `cubic(x1,y1,x2,y2)`.
  - Springs: `spring(damping[,velocity])`, `springResponse(response,dampingFraction)` and `springBounce(duration,bounce[,velocity])`, which matches SwiftUI.
  - Stepped animation: `steps(count[,jumpTerm])`.
- **Color:** blending in perceptual OKLab/OKLCH or linear sRGB, and HSB/alpha modifiers on any token (`brightness(±x)`, `saturation(±x)`, `alpha(0..1)`).
- **Theme tokens:**
  - Colors (a Light and a Dark value each), text styles (font, size, weight, line height, Dynamic Type mapping, tracking) and fonts per platform.
  - Radii, spacing, shadows, motion presets and 3D materials.
  - Appearance can be Light, Dark or follow the system, and switches live.

## 7. Tooling

### CLI (`npx agimator …`)

| Command | What it does |
|---|---|
| `init [--template web\|react\|vue\|ios\|swiftui\|android\|react-native\|flutter\|all]` | Sets up a workspace: config, theme, starter component and animation, and `.mcp.json` |
| `studio` | Starts Agimator Studio locally (`http://127.0.0.1:4142`, with an `/mcp` endpoint) |
| `validate`, `fmt`, `build` | Checks files against the schema and theme, formats them canonically, and writes `dist/agimator.bundle.json` |
| `codegen`, `codegen-file --lang swift\|swiftui\|ts\|react\|vue\|kotlin\|react-native\|flutter` | Writes typed bindings and framework wrappers |
| `import <svg\|figma.json\|figma-url>` | Converts vector artwork into a component that uses theme tokens |
| `gltf import\|export\|retarget` | Moves models in and out as glTF 2.0 and retargets humanoid clips |
| `fixtures` | Regenerates the expected conformance values from the reference evaluator |
| `commands`, `run <command> '<json>'` | Lists the editor commands, or runs one from the shell |
| `mcp`, `mcp --http`, `mcp --list`, `mcp --call` | Runs the MCP server over stdio or Streamable HTTP, lists its tools, or calls a single tool |
| `update`, `upgrade` | Checks for a newer release or installs it |

### Agimator Studio

There is a hosted version at [agimator.com/studio](https://agimator.com/studio), which connects to a local `npx agimator studio` over loopback, and the same Studio runs locally.

- Light and Dark canvases side by side, with direct manipulation of position, size, corner radius, extrusion, tilt and pivot.
- Editors for states, transitions, variants, triggers and bindings; a timeline editor with scrubbing; a Bézier and spring curve editor.
- A Scene3D canvas and inspector, a Materials studio with live previews, and a Theme studio.
- `⌘K` command palette, `⌘Z` undo, and `⌘S` to format and save.
- **Agent Dock (`⌘J`):** agent edits wait here to be reviewed on both canvases, and you can untick individual edits and Apply them as one undo step. You can also chat with an agent in the browser using Claude, ChatGPT or Google models, signed in with your account or an API key.
- **Share links** (`agimator.com/s/<id>`) and an **Explore** feed of published work.

### Live link and devices

The iOS and Android playground apps, and DEBUG builds that use `BBALiveLink`, receive documents from Studio as you edit them. Agents can screenshot a running app, a booted iOS Simulator or an Android emulator, and inspect each mounted Agimator component and scene: its props, state, timelines and where it was loaded from.

---

## 8. Agent capabilities (MCP)

`npx agimator mcp` (stdio) or `npx agimator mcp --http` (Streamable HTTP, optional bearer token) gives any MCP client, such as Claude Code, Cursor or Windsurf, the tools below. When Studio is open and `BBA_EDITOR_URL` points at it, agent edits are staged in the `⌘J` dock for a person to review. When Studio is closed, edits are validated and saved straight to disk.

| Area | Tools |
|---|---|
| **Discover** | `list_documents`, `describe`, `read_document`, `list_commands`, `get_spec`, `list_theme`, `staged_changes` |
| **Edit** | `run_command`, `run_batch` (atomic, rolls back completely if any step fails), `apply_patch` (RFC 6902), `set_theme_token`, `edit_material` |
| **Verify visually** | `render_frame` (headless Chrome with the real web runtime and WebGL; states, filmstrips, multiple angles, normals or wireframe shading), `preview_material`, `inspect_scene3d` (exact transforms, bounds, framing, lighting, and rig and motion diagnostics) |
| **Check** | `validate`, `workspace_health`, `run_fixtures` |
| **Integrate** | `codegen_preview` (Swift, SwiftUI, TS, React, Vue, Kotlin, React Native, Flutter), `audit_components` (ranks which components in an existing codebase to convert, with a phased plan) |
| **Import / export** | `import_svg`, `import_figma`, `import_gltf`, `export_gltf`, `retarget_animation` |
| **Live apps** | `list_live_apps`, `inspect_live_app`, `play_on_device` |
| **Talk to the person** | `present_widget` (preview, suggestions, tweak sliders, compare, palette picker, summary and feedback cards in the Studio dock), `submit_feature_request` (files a GitHub roadmap issue, or returns a prefilled link) |

MCP prompt: `component-audit`.

**Editor commands.** Every change, whether made by a person in Studio or by an agent, goes through the same command registry, with undo. There are 78 commands, in these areas: `document.*`, `patch.apply`, `component.*` (props, parts, states, looks, variants, machine, transitions, timelines, tracks, cues, triggers, bindings), `timeline.*`, `track.*`, `key.*`, `cue.*`, and `scene3d.*` (camera, lights, materials, nodes, states, transitions, constraints, actions, environment, tone mapping, wind, idle, interaction, flight, shadow, props, variants, bindings). To see the full current list with arguments, run `npx agimator commands` or `list_commands`.

**Recommended agent loop:**
1. Discover with `list_theme`, `get_spec` and `describe`.
2. Edit with `run_batch`.
3. Look at the result with `render_frame` and, for 3D, `inspect_scene3d`.
4. Check it with `validate`.
5. Leave it staged for a person to Apply.

---

## 9. Roadmap: shipped and planned

The live roadmap is the [GitHub issues labeled `roadmap`](https://github.com/Archetapp/Agimator/issues?q=label%3Aroadmap), which also appear on agimator.com.

**Shipped**
- 2D and 2.5D native runtimes and the conformance suite (#1); React Native and Flutter runtimes (#11)
- Declarative 3D PBR scenes (#2); 1:1 parity between 3D characters and 2D components (#18)
- Perceptual springs, stepped cadence and O(1) inertial blending (#19); trim paths and liquid goo (#20); OKLab/OKLCH color, PBR Neutral, AgX and ACES 2 tone mapping, and EDR limits (#21)
- Animatable path morphing (#17); declarative triggers (#12); hover bindings (#14); state timelines and cross-fades (#15)
- Character rigging: joints, skinning, IK, pins, springs and layers (#38); face-rig helpers (#39); glTF 2.0 import, export and retargeting (#41)
- Fur motion and look (#34, phases A and B)
- Localization: RTL layout, text props and no baked-in strings (#40)
- Hosted Browser Studio and local bridge (#3); share links (#9); curve graph editor (#6)
- MCP server and component audit (#4); Streamable HTTP MCP (#10); Figma and SVG importers (#8); React, Vue and SwiftUI wrapper codegen (#7)
- npm, SwiftPM and Maven Central v0.1 releases (#5)
- Runtime separated from the sample library: apps that use only their own files don't ship the samples (#43)

**Planned** (not available yet: agents should offer the closest shipped feature, or `submit_feature_request`)
- **P0:**
  - Apple Metal/RealityKit `scene3d` backend to replace SceneKit, which also brings true EDR output (#22)
- **P1:**
  - Drag and scroll bindings and `rubberBand()` (#23)
  - NPR shaders (cel, MatCap, outline, halftone), quaternion SLERP and Gerstner water (#24)
  - Structured haptics (AHAP) and procedural UI audio (#25)
  - Kinetic typography: variable font axes and rolling counters (#26)
  - Perceptual visual-regression CI (#27)
  - Remaining items in the rigging umbrella issue (#37)
- **P2:**
  - Chart marks (#28) and game-feel action phases with hitstop (#29)
  - A virtual camera grammar, sky and FFT audio (#30)
  - 2D skeletal rigging (#31)
  - Fur brushing and per-vertex fields (#34, phases C and D)
  - Audio- and viseme-driven lip sync (#35)
- **P3:**
  - Dual-quaternion skinning and sparse FACS morph targets (#32)
  - An optional WebGPU compute tier for fluids, cloth and GPU particles (#33)
