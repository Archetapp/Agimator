# BrainblastAnimator 3D Scenes (`scene3d`), version 0

A document with a `scene3d` block describes a self-contained, interactive 3D object or stage: camera, lights, PBR materials, a hierarchical 3D node graph (including rounded boards and spine-pinned deformable peeling sheets), named pose states, continuous spring transitions from any live pose or orbit angle, declarative constraints, pointer interactions, and shared-element flight configuration.

As with `spec/format.md`, `web/src/` (TypeScript) is the reference evaluator and `fixtures/scene3d/` decides any disagreement across TypeScript, Swift (macOS & iOS SceneKit/Metal), and Kotlin (Android Compose).

## 1. Document integration

When a document has a top-level `scene3d` object:

- `targets` may still be declared (for example `"transition"` and `"pageTurn"` to carry normalized blend curves and peel tracks in `timelines`), or omitted if `nodes` or `scene3d` is present.
- `timelines` may hold transition timelines, action timelines (such as page turns), and flight timelines (such as `bookFlight`).
- `params` are available to every expression inside `scene3d`, together with `scene3d.let` bindings.

## 2. `let` scope

`scene3d.let` is an optional ordered map of `name -> number | expression`. Entries are evaluated in file order; each entry enters scope immediately so later entries, camera values, lights, node geometry, node transforms, and states can reference it.

## 3. Camera and lights

### 3.1 `camera`

```json
{
  "fov": 32,
  "near": 0.1,
  "far": 50,
  "position": [-0.03, 0.01, 6.59],
  "lookAt": [0, 0, 0]
}
```

- `fov`: vertical field of view in degrees (default `32`).
- `near`: near clip distance (default `0.1`).
- `far`: far clip distance (default `50`).
- `position`: `[x, y, z]` in scene units (default `[0, 0, 5]`).
- `lookAt`: optional `[x, y, z]` target (default `[0, 0, 0]`).

All numbers may be expressions.

### 3.2 `lights`

An ordered list of lights:

- `type`: `"directional"` or `"ambient"`.
- `intensity`: scalar or expression (default `1000` for directional, `400` for ambient, SceneKit lumen scale where `1000` ≈ unit diffuse irradiance).
- `color`: color reference (`#RRGGBB`, `#RRGGBBAA`, `token:...`, or `slot:<name>`). Defaults to `#FFFFFF`.
- `rotation`: optional `[rx, ry, rz]` Euler angles in radians (expressions may use `deg`), used by `"directional"` lights.

## 4. PBR materials (`materials`)

A map of `name -> material`:

| Field | Type | Default | Meaning |
|---|---|---|---|
| `color` | color ref | `#FFFFFF` | Base/fallback albedo (`#RRGGBB`, `#RRGGBBAA`, `token:...`, or `slot:<name>`) |
| `texture` | string | none | Optional texture binding: `slot:<name>` (host-supplied image/bitmap), `component:<name>` (a BrainblastAnimator `component` document rendered to a texture), or built-in procedural textures (`procedural:pageEdges`, `procedural:linenCloth`, `procedural:paperGrain`, `procedural:brushedMetal`) |
| `roughness` | scalar/expr | `0.5` | PBR roughness in `[0, 1]` |
| `metalness` | scalar/expr | `0.0` | PBR metalness in `[0, 1]` |
| `wrap` | `"clamp" \| "repeat"` | `"clamp"` | UV wrap mode |
| `doubleSided` | boolean | `false` | Render both faces |

Color slots (`slot:<name>`) and texture slots (`slot:<name>`) allow a host app to skin a single `.bba.json` scene dynamically (for example per-book cover artwork, spine title, page spreads, and cloth color) while keeping all 3D geometry, materials, lighting, and motion inside the `.bba.json` file.

## 5. Scene graph (`nodes`)

`scene3d.nodes` is an ordered list of root 3D nodes. Each node has:

- `name`: camelCase identifier, unique across the entire `scene3d` tree.
- `type`: `"group" | "box" | "roundedBoard" | "plane" | "cylinder" | "sphere" | "torus" | "lathe" | "extrude" | "tube" | "sparkle" | "mesh" | "peelingSheet"`.
- `position`: optional `[x, y, z]` (default `[0, 0, 0]`).
- `rotation`: optional `[rx, ry, rz]` in radians (default `[0, 0, 0]`).
- `scale`: optional `[sx, sy, sz]` (default `[1, 1, 1]`).
- `visible`: optional boolean (default `true`).
- `blendTrack`: optional `"x-..."` property name on the transition target that blends this node between live start pose and target state (default `"x-pose"`).
- `liftTrack`: optional `"x-..."` property name added to this node's `position.y` during transitions.
- `materials`: optional list of material names from `scene3d.materials`.
- `children`: optional nested list of child nodes.

### 5.1 Geometry fields by `type`

| Type | Geometry fields | Materials order |
|---|---|---|
| `group` | none | none |
| `box` | `width`, `height`, `depth`, `chamferRadius`? | 1 or 6 (`[front, right, back, left, top, bottom]`) |
| `roundedBoard` | `width`, `height`, `depth`, `spineRadius`, `outerRadius`, `chamferRadius`? | `[front, back, side]` (up to 5 for SceneKit chamfer caps) |
| `plane` | `width`, `height` | `[front]` |
| `cylinder` | `radius`, `height`, `chamferRadius`?, `segments`? (default `72`), `flatShading`? | `[side, top, bottom]` or `[all]` |
| `sphere` | `radius`, `segments`? (default `48`), `flatShading`? | `[all]` |
| `torus` | `radius`, `tubeRadius`, `segments`? (default `64`), `tubeSegments`? (default `28`), `flatShading`? | `[all]` |
| `lathe` | `profile` (`[[r, y], ...]`), `segments`? (default `64`), `flatShading`? | `[all]` |
| `extrude` | `points` (`[[x, y], ...]`) or SVG path `d`, `depth`, `chamferRadius`?, `flatShading`? | `[front, back, side]` |
| `tube` | `path` (`[[x, y, z], ...]`), `tubeRadius`?, `segments`? (default `48`), `tubeSegments`? (default `20`), `closed`?, `flatShading`? | `[all]` |
| `sparkle` | `size`?, `phase`?, `speed`? | `[colorMat]` |
| `mesh` | `vertices` (`[[x, y, z], ...]`), `faces` (`[[i0, i1, i2, ...], ...]`), `flatShading`? (default `true`) | `[all]` |
| `peelingSheet` | `width`, `height`, `outerRadius`?, `cols`?, `rows`?, `maxAngle`?, `curlBoost`?, `peel`?, `arch`?, `curl`?, `cornerCurl`? | `[front, back]` |

### 5.2 Peeling and curved sheet deformation math

A `peelingSheet` is a spine-pinned (anchored along `x = 0`) grid of `(cols + 1) × (rows + 1)` vertices (defaults: `cols = 22`, `rows = 14`, `maxAngle = 140deg`, `curlBoost = 0.58`, `peel = 0`, `arch = 0`, `curl = 0`, `cornerCurl = 0`), clipped cleanly to `outerRadius` on the right corners (`x > width - r && |y| > height/2 - r`).

Any visible `peelingSheet` renders in **every** mode — static pose states, spring transitions, and one-shot actions — and multiple `peelingSheet` nodes may deform independently at the same time (for example curved left/right resting spreads plus sequential mid-turn pages). During state transitions, `isForward` is automatically `target.peel >= start.peel`, so opening (`0 → 1`) peels forward and closing (`1 → 0`) naturally trails in reverse.

For progress `t ∈ [0, 1]` (from the node's `peel` channel, or from an active action's `progressProp` track; `0` = resting on the right stack, `1` = resting on the left stack), `isForward ∈ {true, false}`, and optional stateful bend channels `arch` (scene units along `+Z`), `curl` (radians), and `cornerCurl` (radians):

For each row `j ∈ [0, rows]` with `v = j / rows` and each column `i ∈ [0, cols]`:

```
delay(u, v) = (1 - u) * 0.34 + v * 0.14
span = 0.52

if isForward:
  raw = clamp((t - delay) / span, 0, 1)
  s   = raw^2 * (3 - 2 * raw)
  curlTurn = curlBoost * sin(s * pi) * u
  thetaBase = maxAngle * s + curlTurn
else:
  rev = 1 - t
  raw = clamp((rev - delay) / span, 0, 1)
  sRev = raw^2 * (3 - 2 * raw)
  s = 1 - sRev
  curlTurn = curlBoost * sin(sRev * pi) * u
  thetaBase = max(0, maxAngle * s - curlTurn)

theta(u, v) = thetaBase + curl * u^2 + cornerCurl * u^2 * (1 - v)^2
```

Arc-length is preserved along each row from `i = 0` (`px = 0, pz = 0`), with smooth spine-to-edge dome `arch`:

```
ds = max(baseX[i] - baseX[i - 1], 0)
uMid = ((baseX[i - 1] + baseX[i]) * 0.5) / width
px += ds * cos(theta(uMid, v))
pz += ds * sin(theta(uMid, v))
uCur = clamp(baseX[i] / width, 0, 1)
archZ = arch * sin(pi * uCur^0.78)
midPos[j, i] = (px, baseY[j, i], pz + archZ)
```

Front and back surfaces are offset along the unit vertex normal `n` by `halfThick = (i == 0 ? 0.0004 : 0.0016)`. When `arch == 0`, `curl == 0`, and `cornerCurl == 0`, the result is identical to pure page-turn peel deformation.

## 6. States, transitions, constraints, and actions

### 6.1 `states` and `initialState`

`states` maps each state name (e.g. `"front"`, `"spine"`, `"opened"`, `"back"`) to:
- `nodes`: map of `nodeName -> { translateX?, translateY?, translateZ?, rotateX?, rotateY?, rotateZ?, scaleX?, scaleY?, scaleZ?, peel?, arch?, curl?, cornerCurl?, visible? }` (scalars/expressions for channels, boolean for `visible`; rotations and `curl`/`cornerCurl` in radians, `deg` allowed).
- `camera`: optional `{ position?: [x, y, z], lookAt?: [x, y, z], fov?: number }`.

State node transforms and sheet deformation channels override the resting values for that state and interpolate smoothly during transitions via `blendTrack`. Missing channels default to the node's base value from `scene3d.nodes`.

### 6.2 `transitions`

Ordered list of rules matched top-to-bottom when transitioning from `currentState` to `targetState`:

```json
{ "from": "opened", "to": "front", "timeline": "closeBook", "target": "transition" }
```

- `from`: state name or `"*"` (wildcard).
- `to`: state name or `"*"`.
- `timeline`: timeline name in top-level `timelines`.
- `target`: optional track target name inside that timeline (default `"transition"`).

At frame `f` of a transition from `startPose` (which captures the live pose including any active orbit offset) to `targetPose`:
- For each node, read `t = frame[target][node.blendTrack] ?? frame[target]["x-pose"] ?? 1` and interpolate every transform channel linearly: `start + (target - start) * t`.
- If `node.liftTrack` is set, add `frame[target][node.liftTrack] ?? 0` to `position.y`.
- Camera position interpolates using `frame[target]["x-pose"] ?? 1`.

### 6.3 `constraints`

Evaluated in order after pose interpolation and orbit offsets on every frame:

- `clamp`: clamps a node's channel (`translateX | translateY | translateZ | rotateX | rotateY | rotateZ | scaleX | scaleY | scaleZ | peel | arch | curl | cornerCurl`) to optional `min` / `max`.
- `followMin`: ensures `node[prop] = clamp(node[prop], sourceNode[sourceProp] + offset, max)`.
- `visibility`: sets `node.visible = (abs(sourceNode[sourceProp]) >= absGreaterThan)` (or `<= absLessThan`).
- `drive`: sets `node[prop] = mix(from, to, clamp(abs(sourceNode[sourceProp]) / inputAbsMax, 0, 1))`.
- `driveCamera`: interpolates camera `position` from `fromPosition` to `toPosition` using `clamp(abs(sourceNode[sourceProp]) / inputAbsMax, 0, 1)`.

### 6.4 `actions`

Named one-shot timelines (e.g. `turnPage`, `turnPageBack`) that animate a `peelingSheet` node and optional body rock on another node:

```json
{
  "timeline": "turnPage",
  "sheetNode": "peelPage",
  "target": "pageTurn",
  "progressProp": "x-progress",
  "forward": true,
  "rockNode": "bookRoot",
  "rockXProp": "x-bookRockX",
  "rockYProp": "x-bookRockY",
  "requireState": "opened"
}
```

## 7. Interaction and shared-element flight

### 7.1 `interaction`

- `orbit`: `{ "target": nodeName, "yawSensitivity": number, "pitchSensitivity": number, "minPitch": scalar, "maxPitch": scalar, "maxOrbitPitch"?: scalar }`. Dragging horizontally/vertically adds orbit yaw/pitch offsets (in degrees per point, converted to radians) to `target`.
- `tap`: ordered list of rules `{ "whenState"?: [state, ...], "minX"?: 0..1, "maxX"?: 0..1, "transitionTo"?: state, "action"?: actionName, "emit"?: eventName }`. First matching rule runs.

### 7.2 `flight`

Optional metadata for shared-element window flight (`BBAFlightStageController` / `FlightStageController` / `AnimatorFlightStage`):

```json
{
  "timeline": "bookFlight",
  "target": "transition",
  "progressProp": "x-flight",
  "baseStageSize": 224,
  "stageWidthScale": 2.15,
  "stageHeightScale": 1.68,
  "openDelayMs": 45
}
```

### 7.3 `shadow`

Optional soft ground contact shadow that responds to object lift:

```json
{
  "enabled": true,
  "opacity": 0.28,
  "radius": 1.35,
  "offsetY": -1.22,
  "liftScale": 0.4
}
```

## 8. Conformance

`fixtures/scene3d/<name>.bba.json` and `<name>.expected.json` check:
1. Resolved camera, lights, and node base geometry/transforms for given `params`.
2. Evaluated node transforms, visibility, and camera position for each named state.
3. Mid-transition pose samples (including from a custom starting pose with orbit offsets).
4. Peeling sheet vertex positions and normals at sampled `(progress, forward)` pairs.

Every runtime must match all numeric values within **1e-4** and visibility booleans exactly.
