import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { auditProjectComponents, formatAuditReport } from "./component-audit.js";
import {
  analyzeScene3DMotion,
  analyzeScene3DPose,
  applyScene3DLayer,
  evaluateScene3DIdleFrame,
  scene3DLayerActive,
  scene3DNodeHead,
  scene3DWorldMatrices,
  solveScene3DRig,
  type Scene3D,
  type Scene3DMotionSample,
  type ColorResolver,
  checkDocument,
  checkTheme,
  evaluateScene3DActionFrame,
  evaluateScene3DState,
  evaluateScene3DTransition,
  findScene3DTransition,
  parseHexColor,
  prepareScene3D,
  prepareTimeline,
  resolveScene3DActionParams,
  sampleTimeline,
  MATERIAL_FIELDS,
  materialUseToken,
  themeColor,
  themeColorResolver,
  themeMaterial,
  type RGBA,
  type Scene3DDebugMode,
  type Theme,
} from "../../web/src/index.js";
import { materialPreviewDocument, type MaterialPreviewShape } from "../../studio/core/material-preview.js";

/**
 * Poses `inspect_scene3d` runs its rig/motion checks on: every state's rest pose, then ~24 frames of `stateName`'s
 * looping timeline (its own `timeline`, else `scene3d.idle` when it applies), with that state's timeline layers.
 */
function scene3DMotionSamples(
  scene: Scene3D,
  doc: Parameters<typeof prepareTimeline>[0],
  stateName: string,
  params: Record<string, number>,
  resolveColor: ColorResolver | undefined,
): Scene3DMotionSample[] {
  const samples: Scene3DMotionSample[] = [];
  const rest = evaluateScene3DState(scene, stateName);
  samples.push({ label: `state "${stateName}"`, pose: rest });
  for (const name of Object.keys(scene.states)) {
    if (name !== stateName) samples.push({ label: `state "${name}"`, pose: evaluateScene3DState(scene, name) });
  }
  const st = scene.states[stateName];
  const idle = scene.idle && (!scene.idle.whenState || scene.idle.whenState.includes(stateName)) ? scene.idle.timeline : undefined;
  const loopName = st?.timeline && doc.timelines[st.timeline] ? st.timeline : idle && doc.timelines[idle] ? idle : undefined;
  const prepare = (name: string) => {
    try {
      return prepareTimeline(doc, name, { params, ...(resolveColor ? { resolveColor } : {}) });
    } catch {
      return null;
    }
  };
  const prepareAction = (name: string, action: Scene3D["actions"][string]) => {
    try {
      const merged = { ...params, ...resolveScene3DActionParams(scene, action, undefined, undefined) };
      return prepareTimeline(doc, action.timeline, { params: merged, ...(resolveColor ? { resolveColor } : {}) });
    } catch {
      return null;
    }
  };
  // Each action's frames over the state's rest pose. No `sequence`: an action is a one-off move (a spin, a hop), so
  // foot sliding isn't judged across it, but parts coming loose (detached_feature) or turning about their middle are.
  for (const [name, action] of Object.entries(scene.actions)) {
    if (action.requireState && action.requireState !== stateName) continue;
    const tl = prepareAction(name, action);
    if (!tl || tl.duration <= 0) continue;
    for (let i = 0; i <= 8; i++) {
      const frame = (tl.duration * i) / 8;
      samples.push({ label: `action "${name}" frame ${Math.round(frame)}`, pose: evaluateScene3DActionFrame(scene, rest, action, sampleTimeline(tl, frame)) });
    }
  }
  const loop = loopName ? prepare(loopName) : null;
  const layers = scene.layers
    .filter((l) => l.timeline && scene3DLayerActive(l, stateName))
    .map((l) => ({ layer: l, tl: prepare(l.timeline!) }))
    .filter((l): l is { layer: typeof l.layer; tl: NonNullable<typeof l.tl> } => l.tl !== null && l.tl.duration > 0);
  if ((!loop || loop.duration <= 0) && layers.length === 0) return samples;
  const span = loop && loop.duration > 0 ? loop.duration : Math.max(...layers.map((l) => l.tl.duration));
  const fps = loop?.fps ?? layers[0]!.tl.fps;
  const count = 24;
  for (let i = 0; i <= count; i++) {
    const frame = (span * i) / count;
    let pose = loop && loop.duration > 0 ? evaluateScene3DIdleFrame(scene, rest, sampleTimeline(loop, frame)) : rest;
    for (const { layer, tl } of layers) {
      const f = ((frame / fps) * tl.fps * layer.speed) % tl.duration;
      pose = applyScene3DLayer(scene, rest, pose, layer, sampleTimeline(tl, f), layer.weight);
    }
    samples.push({ label: `${loopName ?? "layers"} frame ${Math.round(frame)}`, pose, sequence: loopName ?? "layers" });
  }
  return samples;
}

/** The `rig` block of `inspect_scene3d`, when the scene has joints, skins, rig constraints or layers. */
function scene3DRigSummary(
  scene: Scene3D,
  pose: Parameters<typeof solveScene3DRig>[1],
  round: (n: number) => number,
): { rig: Record<string, unknown> } | null {
  const nodes = Object.values(scene.nodeMap);
  const joints = nodes.filter((n) => n.type === "joint");
  const skins = nodes.filter((n) => n.skin);
  if (joints.length === 0 && skins.length === 0 && scene.rigConstraints.length === 0 && scene.layers.length === 0) return null;
  const solved = solveScene3DRig(scene, pose);
  const worlds = scene3DWorldMatrices(scene, solved.nodes);
  return {
    rig: {
      joints: Object.fromEntries(joints.map((j) => [j.name, { head: scene3DNodeHead(j, worlds.get(j.name)!).map(round), ...(j.length ? { length: j.length } : {}) }])),
      skins: Object.fromEntries(skins.map((n) => [n.name, { joints: n.skin!.joints, weights: n.skin!.weights ? "explicit" : "auto", influences: n.skin!.influences }])),
      constraints: scene.rigConstraints.map((c) =>
        c.type === "ik"
          ? { type: "ik", chain: c.chain, target: c.target, ...(c.pole ? { pole: c.pole } : {}), ...(c.end ? { end: c.end } : {}) }
          : c.type === "pin"
            ? { type: "pin", node: c.node, axes: c.axes, ...(c.position ? { position: c.position } : {}) }
            : { type: "springFollow", node: c.node, mode: c.mode, stiffness: c.stiffness, damping: c.damping },
      ),
      layers: scene.layers.map((l) => ({ name: l.name, mask: l.mask, mode: l.mode, weight: l.weight, ...(l.timeline ? { timeline: l.timeline } : {}), ...(l.whenState ? { whenState: l.whenState } : {}) })),
    },
  };
}
import {
  createRegistry,
  describeDocument,
  extractGitHubIssueNumber,
  isObject,
  type FeedbackWidget,
  type Json,
  type JsonObject,
} from "../../studio/core/index.js";
import { kotlinComponentSource } from "./codegen-kotlin-component.js";
import { kotlinScene3DSource } from "./codegen-kotlin-scene3d.js";
import { kotlinSource } from "./codegen-kotlin.js";
import { swiftComponentSource } from "./codegen-swift-component.js";
import { swiftScene3DSource } from "./codegen-swift-scene3d.js";
import { swiftSource } from "./codegen-swift.js";
import { typescriptComponentSource } from "./codegen-ts-component.js";
import { typescriptScene3DSource } from "./codegen-ts-scene3d.js";
import { typescriptSource } from "./codegen-ts.js";
import { reactWrapperSource } from "./codegen-react.js";
import { vueWrapperSource } from "./codegen-vue.js";
import { swiftUIWrapperSource } from "./codegen-swiftui.js";
import { reactNativeWrapperSource } from "./codegen-react-native.js";
import { flutterWrapperSource } from "./codegen-flutter.js";
import { importSvgToAgim } from "./import-svg.js";
import { importFigmaToAgim } from "./import-figma.js";
import { gltfIdentifier } from "./gltf.js";
import { createDocumentSteps, exportWorkspaceDocument, importGltfFile, importSummary, readGltfAssetFile, retargetIntoDocument, retargetSummary } from "./gltf-workspace.js";
import { formatDocumentText } from "./format.js";
import { formatLiveAppsList } from "./live-app.js";
import type { AgentBackend } from "./mcp-backend.js";
import { renderFrame } from "./render-frame.js";

/** MCP tool result content. */
export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** One MCP tool: its name, what it does, its JSON Schema, and how it runs. */
export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  call(args: Record<string, Json>, backend: AgentBackend, root: string): Promise<{ content: Content[]; isError?: boolean }>;
}

const text = (value: string, isError = false) => ({ content: [{ type: "text" as const, text: value }], ...(isError ? { isError } : {}) });
const schema = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const docProperty = { type: "string", description: "The document's name, e.g. depthButton or heroBook" };

async function documentOrError(backend: AgentBackend, name: Json | undefined) {
  const workspace = await backend.workspace();
  const document = workspace.get(String(name));
  return { workspace, document, missing: document ? null : text(`No document named "${String(name)}". Documents: ${workspace.names().join(", ")}`, true) };
}

function rgbaHex(rgba: readonly [number, number, number, number]): string {
  const byte = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 255).toString(16).padStart(2, "0");
  const base = `#${byte(rgba[0])}${byte(rgba[1])}${byte(rgba[2])}`;
  return rgba[3] < 0.999 ? `${base}${byte(rgba[3])}` : base;
}

const CAPABILITIES_CHEATSHEET = `Agimator (.agim) Capabilities (Agent Reference)

1. Document Kinds & 2D Component Features
- component: Interactive 2D/2.5D UI parts (group, rect, ellipse, path, text, image), state machine, orthogonal props/variants, extrude/tiltX/tiltY solids, and component timelines.
  - Path parts support SVG path data (\`d\` + \`viewBox\`) with automatic cubic Bézier morphing across states, transitions, and timelines, plus procedural harmonic \`wave\` contours (\`wave.lobes/amplitude/phase/secondaryLobes/secondaryAmplitude/secondaryPhase\`).
  - Interactive features: per-state looping \`states.<name>.timeline\` (\`blendIn\`/\`blendOut\`), declarative \`triggers\` (\`on\`, \`play\`, \`params\`, \`blendIn\`/\`blendOut\`, \`then: "resumeStateTimeline" | "stop"\`), continuous \`bindings\` over \`pointerX\`/\`pointerY\`/\`hovered\`/\`pressed\`/props with closed-form \`spring\`, and O(1) inertial transition blending (\`blendMode: "inertial"\`).
- animation: Keyframe/spring timelines targeting host views or 2D nodes (with optional timeline-local \`params\`).
- scene3d: Declarative 3D scene graph inside an .agim document (\`scene3d\` key), rendered identically in WebGL, Apple SceneKit (\`import Agimator\`), and Android Compose Canvas.

2. Scene3D Geometry, Sculpted Shapes & Deformers (scene3d.nodes[].type)
- group: transform container with children
- joint: a bone (draws nothing) for character rigs — place it at the anatomical pivot (hip, knee, neck); \`length?\` gives a bone with no child joint its extent along +Y. Animate it with ordinary transform channels.
- Any node: \`pivot: [x, y, z]\` is the local point it rotates/scales about (a head turning at the neck, not its middle); \`skin: { joints, weights?: "auto" | rows, influences?: 1–4, falloff? }\` (a \`mesh\` may list one row per vertex, dense or sparse \`[jointIndex, weight]\` pairs) bends a \`sphere\`/\`waveSphere\`/\`lathe\`/\`tube\`/\`mesh\`/\`torus\`/\`extrude\` with its joints (linear-blend skinning, auto bone-proximity weights; fur follows). Not on \`box\`/\`cylinder\`/\`plane\` — no rings to bend.
- box: width, height, depth, chamferRadius? (renders smooth rounded bevel edges); materials [front, right, back, left, top, bottom] (or 1 material for all faces)
- roundedBoard: width, height, depth, spineRadius, outerRadius, chamferRadius?; materials [front, back, side]
- plane: width, height, cols?, rows? (subdivided grid for curved \`conformTo\` decals); materials [front] (NEVER chain rigid flat planes/boxes to approximate a curved page — use \`peelingSheet\`!)
- cylinder: radius, height, chamferRadius? (beveled top/bottom rims), segments? (default 72), flatShading?; materials [side, top, bottom] or [all]
- sphere: radius, segments? (default 48), flatShading?; materials [surface]
- waveSphere: Z-axis-aligned organic/plush wavy spheroid — \`radiusXY\`, \`radiusZ\`, \`segments?\` (default 128), \`latSegments?\` (default 56), \`wave: { lobes, amplitude, phase, secondaryLobes?, secondaryAmplitude?, secondaryPhase? }\`; all \`wave.*\` channels are animatable in states, transitions, timelines, and bindings! Ideal for 3D mascot/blob bodies with 1:1 silhouette parity to 2D \`wave\` parts. Use \`segments: 128–160, latSegments: 48–64\` for multi-lobe (5–7 lobe) characters so silhouettes stay vector-smooth (never low 48–70 / 28).
- torus: radius (major ring radius in XZ around Y), tubeRadius, segments? (default 64), tubeSegments? (default 28), flatShading?; materials [surface] — great for raised bezels, coin rims, halos, rings
- lathe: profile (2D [[radius, y], ...] revolved around Y), segments? (default 64), flatShading? (default false), \`morphTargets?\` (\`Record<string, Vec2[]>\`), \`morphWeights?\`; materials [surface].
  - High segments (64–72) + smooth shading: sculpted coins with raised beveled lips & recessed dishes, trophies, goblets, domes.
  - Low segments (6–12) + flatShading: true: sparkling brilliant-cut gems, diamonds, rubies, crystals.
- extrude: points (2D [[x, y], ...]) OR compound SVG path \`d\` (M, L, H, V, C, S, Q, T, A, Z with evenodd holes), depth, chamferRadius?, bevelSegments? (default 8), curveSegments? (default 24), center?, flipY?, flatShading?; materials [front, back, side]. \`d\` is animatable across states, transitions, and timelines via cubic Bézier morphing! Bevels automatically taper locally at thin concave tips (e.g. crescent eyes \`◠\` or hurt chevrons \`> <\`) to prevent self-intersection; use \`curveSegments: 24–32, bevelSegments: 8\` for crisp organic eyes & icons.
- tube: path (3D [[x, y, z], ...] Catmull-Rom spline), tubeRadius? (default 0.06), segments? (48), tubeSegments? (20), closed?, flatShading?, \`morphTargets?\` (\`Record<string, Vec3[]>\`, one point per path point, driven by \`morph.<name>\`), \`morphWeights?\`, \`conformTo?\`; materials [surface]. A morphing tube is the lip line of a talking mouth.
- sparkle: camera-facing additive 4-point twinkling star glint (size, phase, speed); materials [colorMat]
- mesh: custom 3D polyhedron with vertices ([[x, y, z], ...]), faces ([[i0, i1, i2, ...], ...]), flatShading? (default true), \`morphTargets?\` (\`Record<string, Vec3[]>\`), \`morphWeights?\`; materials [surface]
- peelingSheet: spine-pinned deformable curved surface (anchored at local x = 0, extending along +X to width): width, height, outerRadius?, cols? (>= 20), rows? (>= 12), maxAngle? ("140deg"), curlBoost? (0.58), stateful channels \`peel\`, \`arch\`, \`curl\`, \`cornerCurl\`; materials [front, back].
- Surface Conforming (any geometry node): \`conformTo: "<targetNodeName>"\` + \`conformOffset?\` (default 0.005) smoothly projects local XY geometry (e.g. extruded eyebrows/mouths, eyes, or subdivided \`plane\` decals) onto the curved front surface of a \`waveSphere\`, \`sphere\`, or \`mesh\`, updating dynamically as the host deforms! A conformed \`tube\` path at \`z = 0\` sinks half its thickness into the surface; put its points at \`z = tubeRadius\` to sit on top.
- **glTF models (spec/scene3d.md §5.7)**: don't hand-build a character that already exists as a \`.glb\`/\`.gltf\` (Mixamo, Blender, Ready Player Me): \`import_gltf\` turns it into a document with joints, a skinned \`mesh\` (sparse \`skin.weights\` rows \`[[jointIndex, weight], …]\`), morph targets, materials and one looping state per clip, then edit it like any scene3d. \`retarget_animation\` adds a Mixamo-style clip (walk, idle, dance) to any document's joints by bone name — including hand-built rigs whose joints are named \`thighL\`, \`shinL\`, \`upperArmL\` — and \`export_gltf\` writes a document out as a \`.glb\` with skins and baked rig animation. Imported skeletons are in the file's units under an \`armature\`; pass \`fitHeight\` to size the model for the scene.
- \`attachTo: "<node>"\` (any geometry node): marks the node (or group/joint subtree) this part must keep touching. It doesn't change rendering; \`inspect_scene3d\` reports \`detached_feature\` when the part leaves that surface in any sampled pose. Set it on every face part that moves (mouth opening → lip line, lip line → muzzle).
- **Talking mouths (spec/scene3d.md §5.6)**: a mouth is ONE shape that morphs from closed to open while staying on the face, never a second part that appears or grows beside the first (it reads as two mouths). Recipe: a \`tube\` lip line (\`closed: true\` for a lip ring) with \`morphTargets: { open: [...] }\` moving the same control points, plus a dark \`extrude\` opening whose \`d\` morphs from a sliver to the open outline (same \`position\` as the lip line and no \`center\`, which would re-center the opening on its own bounds every frame; \`conformOffset\` ≈ width² / (8 × muzzle radius) so its flat cap doesn't sink into the curve, the lip line hides the edge), both with \`conformTo: "<muzzle>"\`, \`attachTo\` set, and keyed together (\`morph.open\` and \`d\` on the same frames). Drive \`morph.open\` from bindings (visemes, \`audioLevel\`) for lip sync. Check it close up: \`render_frame\` a head-on view of just the face.

3. Material Colors, Modifiers, PBR, Component Sync & Environments
- Environments (scene3d.environment via scene3d.setEnvironment): "studio" (default), "warmJewelry", "dramaticDark", "softPastel".
- Colors: "#rrggbb", "#rrggbbaa", "token:<themeToken>", "slot:<slotName>" — all support HSB/alpha modifiers: \`brightness(±x)\`, \`saturation(±x)\`, \`alpha(0..1)\` (e.g. \`"token:shared.brand.primary brightness(0.08) alpha(0.9)"\`).
- Textures (all tintable procedurals multiply with material.color!):
  - "slot:<slotName>" — host-supplied runtime image
  - "component:<componentDocName>" — renders an Agimator 2D component live into a PBR texture! Add \`componentSync: { syncState?, syncProps?, syncPointer?, syncTimeline?, resolution? }\` to keep the 2D texture synchronized with 3D state, props, hover/pointer, and timelines (pair with a \`conformTo\` subdivided \`plane\` for curved 3D facial decals!).
  - "procedural:pageEdges" | "procedural:linenCloth" | "procedural:paperGrain" | "procedural:brushedMetal" | "procedural:radialMetal" | "procedural:knurledEdge" | "procedural:holoFoil" | "procedural:starfield"
- PBR properties: roughness (0..1), metalness (0..1), emissive + emissiveIntensity, opacity (< 1 enables translucent pass), clearcoat (0..1), iridescence (0..1), sheen (0..1) + sheenColor + sheenRoughness (fuzz: velvet, felt, plush), fur (pile length in scene units) + furDensity (strands per unit; a real strand coat with depth and a fuzzy silhouette: plush, teddy fur, felt, velvet pile) + furClump (0..1 tufts) + furStiffness (0..1; low = floppy coat that sags, trails motion and swings when the node stops) + furDamping (0..1 settle speed) + furFlow (0..1 groomed lean) + furFlowRotation (radians) + furComb (0..1 lies down like plush) + furSeam (fade where pieces meet; default 1) + furCurl (0..1) + furStrands (0..1 outline wisps), anisotropy (0..1) + anisotropyRotation (radians; brushed metal, satin, hair), transmission (0..1 optical glass refraction), ior (1.0..2.5), thickness, dispersion (>= 0 chromatic prism rainbow caustics), attenuationColor + attenuationDistance, wrap, doubleSided.
- Top-level scene3d.backdrop ("slot:<name>", "component:<name>", or "procedural:starfield") provides a transmission-only refraction backdrop while keeping canvas alpha transparent.

4. Scene3D Props, Variants, States, Transitions, Actions, Bindings, Idle & Constraints
- Orthogonal props & variants (\`scene3d.setProp\`, \`scene3d.setVariant\`):
  - \`props\`: \`Record<name, { type: "enum" | "bool" | "boolean" | "number" | "string", values?, default }>\`
  - \`variants[propName][propValue]\`: \`{ nodes?: Record<nodeName, nodePoseOverride>, materials?: Record<matName, materialOverride> }\`
- \`states[name]\`: \`{ nodes?, materials?, timeline?, speed?, blendIn?, blendOut?, camera? }\`
  - Node pose override channels: \`translateX/Y/Z\`, \`rotateX/Y/Z\`, \`scaleX/Y/Z\`, \`peel\`, \`arch\`, \`curl\`, \`cornerCurl\`, \`wave.lobes\`, \`wave.amplitude\`, \`wave.phase\`, \`wave.secondaryLobes\`, \`wave.secondaryAmplitude\`, \`wave.secondaryPhase\`, \`morph.<target>\`, \`morphWeights\`, \`d\`, \`materials\`, \`visible\`.
- \`transitions\`: \`[{ from, to, timeline, target? }]\` (use "*" wildcard; node.blendTrack defaults to "x-pose")
- **How tracks combine with resting values** (states' timelines, actions, layers): \`translate*\`, \`rotate*\`, \`peel\`, \`arch\`, \`curl\`, \`cornerCurl\` ADD to the node's value; \`scale*\` MULTIPLIES it (key \`1\` = unchanged, \`0.5\` = half; a key of \`0.02\` shrinks the node to 2%, it does not set scale to 0.02); \`wave.*\`, \`morph.*\` and \`d\` replace it. If you need huge scale factors (10×, 50×), the rest shape is wrong: model the part at full size and morph it instead.
- \`actions[name]\`: \`{ timeline, params?, blendIn?, blendOut?, then?: "resumeStateTimeline" | "<state>", sheetNode?, target?, progressProp?, forward?, rockNode?, rockXProp?, rockYProp?, requireState? }\` — timelines may declare local \`params\` (\`timeline.add\` / \`timeline.setParams\`) for directional actions (e.g. \`dir: -1 | 1\`). Actions layer additively on top of any active continuous state/idle timeline (so ambient breathing & wave flow never freeze or rewind during a spin/reaction!), and \`wave.phase\`/\`wave.secondaryPhase\` crossfades wrap shortest-arc modulo \`2π\`. For full 360° rigid spins, wrap back to \`0\` instantaneously with a same-frame key pair (\`[56, "dir * 2 * pi", "linear"], [56, 0, "linear"], [90, 0]\` — never a 1-frame \`hold\` jump at \`[89, 6.2832], [90, 0]\`), and use zero-net-delta additive \`x-wavePhase\` inertia swells (\`0 -> +0.4 -> -0.6 -> 0\`) instead of fighting the ambient wave loop.
- \`bindings\` (\`scene3d.setBindings\`): \`[{ target, prop, expr, when?, motion?, spring?, additive? }]\` — continuous hover/pointer tracking (\`pointerX\`, \`pointerY\`, \`hovered\`, \`pressed\`, props) with closed-form spring smoothing (e.g. \`spring: "token:motion.fieldFocus"\`; pass \`theme\` to \`WebScene3DController\` in host integrations so theme motion tokens resolve).
  - **Right-handed 3D cursor-tracking sign conventions** (so eyes/head look *toward* the cursor, never away): \`+rotateY\` turns front \`+Z\` RIGHT (\`(pointerX - 0.5) * +0.56\`), \`+rotateX\` pitches front \`+Z\` DOWN (\`(pointerY - 0.5) * +0.44\`), \`+translateX\` moves RIGHT (\`(pointerX - 0.5) * +0.22\`), \`+translateY\` moves UP (\`(0.5 - pointerY) * +0.16\`), clockwise face tilt is \`-rotateZ\` (\`(pointerX - 0.5) * -0.16\`), and use \`additive: true\` on \`wave.phase\` / \`wave.secondaryPhase\` so cursor tugs layer cleanly on top of looping breathing timelines.
  - **Orbiting surface-conformed eyes**: place \`eyeGaze\` pivot at \`[0, 0, -R]\` and \`leftEye\`/\`rightEye\` children at \`[±x, 0, +R]\` with \`conformTo: "<bodyNode>"\` so rotating \`eyeGaze\` glides eyes smoothly over the curved 3D body.
- \`idle\` (\`scene3d.setIdle\`): \`{ timeline, speed?, whenState? }\` — loops node-targeted tracks on top of resting poses.
- \`constraints\`: \`clamp\`, \`followMin\`, \`visibility\`, \`drive\`, \`driveCamera\`.

5. Scene3D Interaction, Raycasting, Flight & Shadow
- \`interaction\`:
  - \`orbit\`: \`{ target, yawSensitivity?, pitchSensitivity?, minPitch?, maxPitch?, maxOrbitPitch? }\`
  - \`tap\`: \`[{ whenState?, node?, minX?, maxX?, minY?, maxY?, pressedState?, transitionTo?, action?, params?, emit? }]\` — \`node\` uses closest-hit exclusive 3D mesh raycasting! Place specific part rules (e.g. \`leftEye\`, \`rightEye\`) BEFORE broader body region rules (\`maxY\`, \`minY\`, \`maxX\`, \`minX\`). Nodes also support shorthands \`tap: "<action|state|event>"\` and \`pressedState: "<state>"\`.
  - \`press\`: \`[{ whenState?, node?, minX?, maxX?, minY?, maxY?, state }]\` — pointer-down anticipation state (when a tap triggers an \`action\`, the runtime blends smoothly from the live pressed pose straight into the reaction action without resetting orbit!).
  - \`hover\`: \`{ state? }\` — optional hover state alongside continuous \`bindings\`.
  - **Complete character wiring checklist**: whenever authoring an interactive 3D character or porting a 2D character to 3D, never leave reaction timelines orphaned — wire every reaction timeline into \`scene3d.actions\` (\`params\`, \`blendIn\`/\`blendOut\`, \`then: "resumeStateTimeline"\`), wire \`scene3d.bindings\` for hover cursor tracking, and wire \`scene3d.interaction\` (\`orbit\` + \`press\` + \`tap\`) in the same pass.
- \`flight\`: \`{ timeline, target?, progressProp?, baseStageSize?, stageWidthScale?, stageHeightScale?, openDelayMs? }\`
- \`shadow\`: \`{ enabled, opacity, radius, offsetY, liftScale }\`
- Presets via \`scene3d.create\`: "box", "coin", "card", "book", "blank"

6. Easings & Inertial Blending (Shipped across Web, Swift, Kotlin, Flutter)
- Standard: \`linear\`, \`hold\`, \`ease\`, \`easeIn\`, \`easeOut\`, \`easeInOut\`, \`quadIn\`, \`quadOut\`, \`cubic(x1,y1,x2,y2)\`
- Springs: \`spring(damping[,velocity])\`, \`springResponse(response,dampingFraction)\`, \`springBounce(duration,bounce[,velocity])\` (SwiftUI-aligned perceptual duration in seconds & bounce in [-1, 1])
- Stepped cadence: \`steps(count[,jumpTerm])\` (\`jump-end\` | \`jump-start\` | \`jump-none\` | \`jump-both\` | \`start\` | \`end\` — ideal for animated-on-2s/4s motion)
- Inertial blending: \`blendMode: "inertial"\` on component transitions preserves velocity smoothly across rapid mid-flight interruptions in O(1) time.

7. Roadmap Status (Know What's Planned vs Shipped)
- **Shipped (use freely now)**: Core 2D/2.5D components & timelines, \`scene3d\` PBR + dispersive glass, **Scene3D 1:1 character parity (#18)** (\`waveSphere\`, \`morphTargets\`, \`extrude.d\` morphing, \`conformTo\`, node raycast, \`press\`/\`hover\`/\`bindings\`, parameterized actions, orthogonal \`props\`/\`variants\`, \`componentSync\`), **RFC-01 (#19)** (\`springBounce\`, \`steps\`, O(1) inertial blending), **trim paths & liquid goo (#20)** (\`trimStart\`/\`trimEnd\`/\`trimOffset\` on rects, ellipses and paths; \`blendRadius\` on groups and rects), and **RFC-11 color science (#21)** (\`colorSpace: "oklab" | "oklch" | "linearSrgb"\` + \`hueMode\` on color tracks and component transitions; \`scene3d.toneMapping: "pbrNeutral" | "agx" | "aces2" | "none"\`, \`dither\`, \`edrHeadroomMax\`). **Fur motion (#34)**: fur responds to node motion automatically (inertia, gravity sag, spin swirl); add \`scene3d.wind: { direction: [x, y, z], strength, gust }\` for a breeze with travelling gust ripples. Reduced motion freezes it at rest. **Character rigging (#37)** (\`joint\` nodes, \`pivot\`, linear-blend \`skin\`, two-bone \`ik\` with poles, \`pin\`, \`springFollow\`, animation \`layers\` with masks). **glTF 2.0**: \`import_gltf\`, \`export_gltf\`, \`retarget_animation\`.
- **Planned / Not Yet Shipped** (be transparent & offer \`submit_feature_request\` with \`priority: p0..p3\` if needed):
  - P0: Apple Metal/RealityKit \`scene3d\` backend (true EDR output on Apple displays arrives with it).
  - P1: Continuous drag/scroll bindings + \`rubberBand()\`, \`scene3d\` NPR shaders (cel/MatCap/outline/halftone) + quaternion SLERP + Gerstner water, structured haptics (AHAP) & procedural Web Audio, kinetic typography (variable font axes / rolling counters), perceptual visual regression CI (FLIP / 120 Hz).
  - P2/P3: Data-viz chart marks, game-feel action phases / hitstop, virtual camera grammar & FFT audio, 2D skeletal rigging, WebGPU compute tier.`;

const readTools: Tool[] = [
  {
    name: "list_documents",
    description: "Lists every component, 2D animation, and scene3d document in the Agimator workspace with its one-line description. Start here.",
    inputSchema: schema({ kind: { type: "string", enum: ["component", "animation", "scene3d"], description: "Only this kind" } }),
    async call(args, backend) {
      const workspace = await backend.workspace();
      const filterKind = args.kind as "component" | "animation" | "scene3d" | undefined;
      const names = workspace.names(filterKind === "scene3d" ? "animation" : filterKind).filter((name) => {
        if (filterKind !== "scene3d") return true;
        return isObject(workspace.get(name)?.raw.scene3d);
      });
      const lines = names.map((name) => {
        const document = workspace.get(name)!;
        const tag = isObject(document.raw.scene3d) ? "scene3d" : document.kind;
        return `- ${name} (${tag}): ${String(document.raw.doc ?? "").split(". ")[0]}`;
      });
      return text(`Mode: ${await backend.mode()} (editor = changes are staged in the open editor; files = changes save at once).\n${lines.join("\n")}`);
    },
  },
  {
    name: "describe",
    description: "A readable summary of one document: for a component its props, parts, states, variants, machine and transitions; for a scene3d its let variables, camera, lights, materials/slots, node tree, states, transitions, constraints, actions, shadow and timelines; for a 2D animation its timelines, tracks, keys and cues. Read this before changing anything.",
    inputSchema: schema({ doc: docProperty }, ["doc"]),
    async call(args, backend) {
      const { document, missing } = await documentOrError(backend, args.doc);
      return missing ?? text(describeDocument(document!));
    },
  },
  {
    name: "read_document",
    description: "The document's full JSON (.bba.json), formatted. Use describe for a summary; use this when you need exact paths for apply_patch.",
    inputSchema: schema({ doc: docProperty }, ["doc"]),
    async call(args, backend) {
      const { document, missing } = await documentOrError(backend, args.doc);
      return missing ?? text(formatDocumentText(JSON.stringify(document!.raw)));
    },
  },
  {
    name: "list_commands",
    description: "Every editor command with its arguments. Commands are how documents change: the same ones the editor's menus, ⌘K, undo, and run_batch use.",
    inputSchema: schema({ area: { type: "string", enum: ["document", "component", "timeline", "scene3d"], description: "Only this area" } }),
    async call(args) {
      const commands = createRegistry().list().filter((command) => !args.area || command.area === args.area);
      return text(commands.map((command) => {
        const argList = Object.entries(command.args).map(([name, spec]) => `    ${name}${spec.optional ? "?" : ""}: ${spec.type}${spec.values ? ` (${spec.values.join(" | ")})` : ""}, ${spec.doc}`);
        return [`${command.name} [${command.area}]: ${command.doc}`, ...argList].join("\n");
      }).join("\n\n"));
    },
  },
  {
    name: "get_spec",
    description: "Reads Agimator's capabilities cheat sheet (including shipped vs planned roadmap status) or official spec/schema docs so you never guess syntax, primitives, procedural textures, constraints, or easings.",
    inputSchema: schema({
      topic: {
        type: "string",
        enum: ["capabilities", "scene3d", "components", "format", "bundle", "schema"],
        description: "Default: capabilities (concise agent cheat sheet)",
      },
    }),
    async call(args, _backend, root) {
      const topic = String(args.topic ?? "capabilities");
      if (topic === "capabilities") return text(CAPABILITIES_CHEATSHEET);
      const map: Record<string, string> = {
        scene3d: "spec/scene3d.md",
        components: "spec/components.md",
        format: "spec/format.md",
        bundle: "spec/bundle.md",
        schema: "spec/bba.schema.json",
      };
      const rel = map[topic];
      if (!rel) return text(`Unknown spec topic "${topic}"`, true);
      const full = join(root, rel);
      if (!existsSync(full)) return text(`Spec file not found: ${rel}`, true);
      return text(readFileSync(full, "utf8"));
    },
  },
  {
    name: "list_theme",
    description: "Lists available theme color tokens (Light and Dark hex), text styles, corner radii, spacing, shadows, motion presets, and 3D materials in the workspace. Use this before referencing token:<name> so you never guess a token.",
    inputSchema: schema({
      filter: { type: "string", description: "Optional case-insensitive substring filter, e.g. 'button', 'surface' or 'glass'" },
      kind: { type: "string", enum: ["colors", "textStyles", "radii", "spacing", "shadows", "motion", "materials", "all"], description: "Default: all" },
    }),
    async call(args, backend) {
      const workspace = await backend.workspace();
      const checked = checkTheme(workspace.theme);
      if (!checked.theme) return text("No valid theme loaded in this workspace.", true);
      const filter = typeof args.filter === "string" ? args.filter.toLowerCase() : "";
      const kind = String(args.kind ?? "all");
      const lines: string[] = [];
      if (kind === "all" || kind === "colors") {
        const tokens = Object.keys(checked.theme.colors)
          .filter((t) => !filter || t.toLowerCase().includes(filter))
          .sort();
        lines.push(`Color tokens (${tokens.length}):`);
        for (const token of tokens) {
          const light = themeColor(checked.theme, token, "light");
          const dark = themeColor(checked.theme, token, "dark");
          lines.push(`- token:${token}  light=${light ? rgbaHex(light) : "?"}  dark=${dark ? rgbaHex(dark) : "?"}`);
        }
      }
      if (kind === "all" || kind === "textStyles") {
        const styles = Object.keys(checked.theme.textStyles)
          .filter((t) => !filter || t.toLowerCase().includes(filter))
          .sort();
        if (lines.length > 0) lines.push("");
        lines.push(`Text styles (${styles.length}):`);
        for (const style of styles) {
          const spec = checked.theme.textStyles[style]!;
          lines.push(`- token:${style}  size=${spec.size} weight=${spec.weight ?? "regular"}`);
        }
      }
      if ((kind === "all" || kind === "radii") && checked.theme.radii) {
        const radii = Object.entries(checked.theme.radii)
          .filter(([t]) => !filter || t.toLowerCase().includes(filter))
          .sort((a, b) => a[1].value - b[1].value);
        if (radii.length > 0) {
          if (lines.length > 0) lines.push("");
          lines.push(`Corner radii (${radii.length}):`);
          for (const [token, spec] of radii) lines.push(`- token:${token}  value=${spec.value}pt`);
        }
      }
      if ((kind === "all" || kind === "spacing") && checked.theme.spacing) {
        const spacing = Object.entries(checked.theme.spacing)
          .filter(([t]) => !filter || t.toLowerCase().includes(filter))
          .sort((a, b) => a[1].value - b[1].value);
        if (spacing.length > 0) {
          if (lines.length > 0) lines.push("");
          lines.push(`Spacing (${spacing.length}):`);
          for (const [token, spec] of spacing) lines.push(`- token:${token}  value=${spec.value}pt`);
        }
      }
      if ((kind === "all" || kind === "shadows") && checked.theme.shadows) {
        const shadows = Object.entries(checked.theme.shadows)
          .filter(([t]) => !filter || t.toLowerCase().includes(filter))
          .sort((a, b) => a[0].localeCompare(b[0]));
        if (shadows.length > 0) {
          if (lines.length > 0) lines.push("");
          lines.push(`Shadows (${shadows.length}):`);
          for (const [token, spec] of shadows) {
            lines.push(`- token:${token}  color=${spec.color} opacity=${spec.opacity} radius=${spec.radius} offset=(${spec.offsetX},${spec.offsetY})`);
          }
        }
      }
      if ((kind === "all" || kind === "motion") && checked.theme.motion) {
        const motion = Object.entries(checked.theme.motion)
          .filter(([t]) => !filter || t.toLowerCase().includes(filter))
          .sort((a, b) => a[0].localeCompare(b[0]));
        if (motion.length > 0) {
          if (lines.length > 0) lines.push("");
          lines.push(`Motion (${motion.length}):`);
          for (const [token, spec] of motion) {
            lines.push(`- token:${token}  duration=${spec.duration}s easing=${spec.easing}`);
          }
        }
      }
      if ((kind === "all" || kind === "materials") && checked.theme.materials) {
        const materials = Object.entries(checked.theme.materials).filter(
          ([t, spec]) => !filter || t.toLowerCase().includes(filter) || (spec.doc ?? "").toLowerCase().includes(filter),
        );
        if (materials.length > 0) {
          if (lines.length > 0) lines.push("");
          lines.push(`Materials (${materials.length}) — apply in a scene with "materials": { "<name>": { "use": "token:<material>", ...overrides } }:`);
          for (const [token, spec] of materials) lines.push(`- token:${token}  ${materialSummary(checked.theme, token)}${spec.doc ? `  — ${spec.doc}` : ""}`);
        }
      }
      return text(lines.join("\n"));
    },
  },
  {
    name: "inspect_scene3d",
    description: "Evaluates a scene3d document with the real 3D math engine and returns exact computed node transforms (rig-solved: IK, pins), sheet deformation channels (peel/arch/curl/cornerCurl), world-space bounding boxes (skinned surfaces included), camera framing coverage, per-node camera-facing illumination, a `rig` summary (joints with world heads, skins, rig constraints, layers), and actionable diagnostics: backlit dark faces, chained flat strip curve hacks, low tessellation, frustum clipping, and rig/motion checks sampled over every state, the state's looping timeline with its layers, and every action (foot_sliding, pivot_at_center, floating_feature, detached_feature for parts with an `attachTo` hint).",
    inputSchema: schema({
      doc: docProperty,
      state: { type: "string", description: "State name (default: initialState)" },
      fromState: { type: "string", description: "Transition start state (use with toState + frame to inspect mid-transition poses)" },
      toState: { type: "string", description: "Transition destination state (use with fromState + frame)" },
      action: { type: "string", description: "Optional action name to evaluate at `frame`" },
      frame: { type: "number", description: "Frame number when evaluating a transition or action (default: 0)" },
      params: { type: "object", description: "Optional numeric param overrides" },
      props: { type: "object", description: "Optional orthogonal scene3d prop overrides (e.g. {\"body\": \"cloud\", \"palette\": \"coral\"})" },
      actionParams: { type: "object", description: "Optional runtime params passed to a parameterized action (e.g. {\"dir\": -1})" },
      colorSlots: { type: "object", description: "Optional slot hex color overrides, e.g. {\"cloth\": \"#2563eb\"}" },
      orbitYaw: { type: "number", description: "Optional drag-orbit yaw in radians" },
      orbitPitch: { type: "number", description: "Optional drag-orbit pitch in radians" },
      appearance: { type: "string", enum: ["light", "dark"], description: "Theme appearance (default: light)" },
    }, ["doc"]),
    async call(args, backend) {
      const { workspace, document, missing } = await documentOrError(backend, args.doc);
      if (missing) return missing;
      const checked = checkDocument(document!.raw);
      if (!checked.doc || !checked.doc.scene3d) return text(`"${document!.name}" is not a valid scene3d document.`, true);
      const theme = workspace.theme ? checkTheme(workspace.theme).theme : null;
      const appearance = args.appearance === "dark" ? "dark" : "light";
      const resolveColor = theme ? themeColorResolver(theme, appearance) : undefined;
      const params = (args.params ?? {}) as Record<string, number>;
      const props = isObject(args.props) ? (args.props as Record<string, string | number | boolean>) : undefined;
      const colorSlots: Record<string, RGBA> = {};
      if (isObject(args.colorSlots)) {
        for (const [k, v] of Object.entries(args.colorSlots)) {
          if (typeof v === "string" && v.startsWith("#")) colorSlots[k] = parseHexColor(v);
        }
      }
      const scene = prepareScene3D(checked.doc.scene3d, params, {
        resolveColor,
        colorSlots,
        defaultParams: checked.doc.params,
        ...(props ? { props } : {}),
        ...(theme ? { theme } : {}),
      });
      const stateName = typeof args.state === "string" ? args.state : scene.initialState;
      const orbitArg = args.orbitYaw !== undefined || args.orbitPitch !== undefined
        ? { yaw: Number(args.orbitYaw ?? 0), pitch: Number(args.orbitPitch ?? 0) }
        : {};
      const declaredParams: Record<string, number> = {};
      for (const [k, v] of Object.entries(params)) {
        if (k === "unit" || k in checked.doc.params) declaredParams[k] = v;
      }
      let pose = evaluateScene3DState(scene, typeof args.fromState === "string" ? args.fromState : stateName, orbitArg);
      if (typeof args.fromState === "string" && typeof args.toState === "string") {
        const rule = findScene3DTransition(scene, args.fromState, args.toState);
        const tlName = rule?.timeline ?? Object.keys(checked.doc.timelines)[0];
        if (!tlName || !checked.doc.timelines[tlName]) return text(`No transition timeline found for ${args.fromState} → ${args.toState}`, true);
        const prepared = prepareTimeline(checked.doc, tlName, { params: declaredParams, resolveColor });
        pose = evaluateScene3DTransition(scene, pose, args.toState, prepared, Number(args.frame ?? 0), rule?.target ?? "transition");
      } else if (typeof args.action === "string") {
        const action = scene.actions[args.action];
        if (!action) return text(`No action "${args.action}". Available: ${Object.keys(scene.actions).join(", ") || "none"}`, true);
        const callParams = isObject(args.actionParams) ? (args.actionParams as Record<string, number>) : undefined;
        const mergedActionParams = { ...declaredParams, ...resolveScene3DActionParams(scene, action, undefined, callParams) };
        const prepared = prepareTimeline(checked.doc, action.timeline, { params: mergedActionParams, resolveColor });
        pose = evaluateScene3DActionFrame(scene, pose, action, sampleTimeline(prepared, Number(args.frame ?? 0)));
      }
      const analysis = analyzeScene3DPose(scene, pose);
      const motionSamples = scene3DMotionSamples(scene, checked.doc, stateName, declaredParams, resolveColor);
      const motionDiagnostics = analyzeScene3DMotion(scene, motionSamples);
      const round = (n: number) => Number(n.toFixed(4));
      const summary = {
        doc: document!.name,
        ...(args.fromState && args.toState
          ? { transition: `${String(args.fromState)}→${String(args.toState)}`, frame: Number(args.frame ?? 0) }
          : { state: stateName }),
        ...(args.action ? { action: args.action, frame: Number(args.frame ?? 0) } : {}),
        states: Object.keys(scene.states),
        actions: Object.keys(scene.actions),
        slots: {
          color: [...new Set(Object.values(scene.materials).map((m) => m.colorSlot).filter(Boolean))],
          texture: [...new Set(Object.values(scene.materials).map((m) => m.textureSlot).filter(Boolean))],
          component: [...new Set(Object.values(scene.materials).map((m) => m.componentTexture).filter(Boolean))],
          procedural: [...new Set(Object.values(scene.materials).map((m) => m.proceduralTexture).filter(Boolean))],
        },
        camera: {
          fov: round(pose.cameraFov),
          position: pose.cameraPosition.map(round),
          lookAt: pose.cameraLookAt.map(round),
        },
        sceneBounds: analysis.sceneBounds,
        cameraFraming: analysis.cameraFraming,
        diagnostics: [...analysis.diagnostics, ...motionDiagnostics],
        ...(scene3DRigSummary(scene, pose, round) ?? {}),
        peel: pose.peel ?? null,
        nodes: Object.fromEntries(
          Object.entries(pose.nodes).map(([name, t]) => {
            const na = analysis.nodes[name];
            return [
              name,
              {
                type: scene.nodeMap[name]?.type ?? "group",
                translate: [round(t.translateX), round(t.translateY), round(t.translateZ)],
                rotate: [round(t.rotateX), round(t.rotateY), round(t.rotateZ)],
                scale: [round(t.scaleX), round(t.scaleY), round(t.scaleZ)],
                visible: t.visible,
                ...(na?.deform ? { deform: na.deform } : {}),
                ...(na?.worldBounds ? { worldBounds: na.worldBounds } : {}),
                ...(na?.triangles ? { triangles: na.triangles } : {}),
                ...(na?.cameraFacingIllumination !== undefined ? { illumination: na.cameraFacingIllumination } : {}),
              },
            ];
          }),
        ),
      };
      return text(JSON.stringify(summary, null, 2));
    },
  },
  {
    name: "codegen_preview",
    description: "Generates typed Swift, SwiftUI, TypeScript, React, Vue, Kotlin, React Native, or Flutter host integration code for any workspace document without writing to disk.",
    inputSchema: schema({
      doc: docProperty,
      target: {
        type: "string",
        enum: ["swift", "swiftui", "typescript", "react", "vue", "kotlin", "react-native", "flutter"],
        description: "Target language or framework wrapper",
      },
    }, ["doc", "target"]),
    async call(args, backend) {
      const { document, missing } = await documentOrError(backend, args.doc);
      if (missing) return missing;
      const checked = checkDocument(document!.raw);
      if (!checked.doc) return text(`Document "${document!.name}" has validation issues.`, true);
      const doc = checked.doc;
      const src = `${document!.kind === "component" ? "components" : "animations"}/${document!.name}.agim`;
      const sourceText = formatDocumentText(JSON.stringify(document!.raw));
      const target = String(args.target);
      if (target === "react") return text(reactWrapperSource(doc, src, sourceText));
      if (target === "vue") return text(vueWrapperSource(doc, src, sourceText));
      if (target === "swiftui") return text(swiftUIWrapperSource(doc, src, sourceText));
      if (target === "react-native") return text(reactNativeWrapperSource(doc, src, sourceText));
      if (target === "flutter") return text(flutterWrapperSource(doc, src, sourceText));
      if (doc.scene3d) {
        if (target === "swift") return text(swiftScene3DSource(doc, src, { standalone: true }));
        if (target === "typescript") return text(typescriptScene3DSource(doc, src));
        return text(kotlinScene3DSource(doc, src));
      }
      if (doc.component) {
        if (target === "swift") return text(swiftComponentSource(doc, src, sourceText));
        if (target === "typescript") return text(typescriptComponentSource(doc, src, sourceText));
        return text(kotlinComponentSource(doc, src, sourceText));
      }
      if (target === "swift") return text(swiftSource(doc, src, sourceText));
      if (target === "typescript") return text(typescriptSource(doc, src, sourceText));
      return text(kotlinSource(doc, src, sourceText));
    },
  },
  {
    name: "workspace_health",
    description: "Runs a full health check across every document in the workspace: schema/runtime checks, theme token validation, and scene3d pose evaluation for every state.",
    inputSchema: schema({}),
    async call(_args, backend) {
      const workspace = await backend.workspace();
      const theme = workspace.theme ? checkTheme(workspace.theme).theme : null;
      const resolveColor = theme ? themeColorResolver(theme, "light") : undefined;
      let okCount = 0;
      let scene3dCount = 0;
      const failures: string[] = [];
      for (const name of workspace.names()) {
        const doc = workspace.get(name)!;
        const issues = workspace.check(doc);
        if (issues.length > 0) {
          failures.push(`✗ ${name}: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
          continue;
        }
        if (isObject(doc.raw.scene3d)) {
          scene3dCount += 1;
          try {
            const loaded = checkDocument(doc.raw).doc!;
            const scene = prepareScene3D(loaded.scene3d!, {}, { resolveColor, defaultParams: loaded.params, ...(theme ? { theme } : {}) });
            for (const st of Object.keys(scene.states)) {
              const pose = evaluateScene3DState(scene, st);
              for (const [nodeName, t] of Object.entries(pose.nodes)) {
                if (![t.translateX, t.translateY, t.translateZ, t.rotateX, t.rotateY, t.rotateZ, t.scaleX, t.scaleY, t.scaleZ].every(Number.isFinite)) {
                  failures.push(`✗ ${name} (${st}): non-finite transform on node "${nodeName}"`);
                }
              }
            }
          } catch (error) {
            failures.push(`✗ ${name} (scene3d eval): ${(error as Error).message}`);
            continue;
          }
        }
        okCount += 1;
      }
      const header = `Workspace health: ${okCount}/${workspace.names().length} healthy (${scene3dCount} scene3d), mode=${await backend.mode()}`;
      return text(failures.length === 0 ? `${header}\nAll checks passed.` : `${header}\n${failures.join("\n")}`, failures.length > 0);
    },
  },
  {
    name: "validate",
    description: "Checks documents with the runtime's own loader and the theme (unknown color or text style tokens). Every command already does this before it lands; use it to review a document.",
    inputSchema: schema({ doc: { type: "string", description: "One document; all when left out" } }),
    async call(args, backend) {
      const workspace = await backend.workspace();
      const names = args.doc ? [String(args.doc)] : workspace.names();
      const lines = names.map((name) => {
        const document = workspace.get(name);
        if (!document) return `✗ ${name}: no such document`;
        const issues = workspace.check(document);
        return issues.length === 0 ? `✓ ${name}` : `✗ ${name}\n${issues.map((issue) => `    ${issue.path}: ${issue.message}`).join("\n")}`;
      });
      return text(lines.join("\n"));
    },
  },
  {
    name: "staged_changes",
    description: "What you have changed that is still waiting in the editor for a person to Apply or Discard.",
    inputSchema: schema({}),
    async call(_args, backend) {
      return text(await backend.staged());
    },
  },
  {
    name: "list_live_apps",
    description: "Lists every running live app and device you can visually inspect: DEBUG apps connected to Studio's live link (BBALiveLink), booted iOS Simulators, and connected Android emulators/devices.",
    inputSchema: schema({}),
    async call(_args, backend) {
      return text(formatLiveAppsList(await backend.liveApps()));
    },
  },
  {
    name: "inspect_live_app",
    description: "Captures a live screenshot of the user's running app (from a BBALiveLink-connected app, booted iOS Simulator, or Android emulator/device) AND, when connected via BBALiveLink, inspects every mounted Agimator component and 3D scene on screen (exact runtime props, active state, forced state, playing timelines, appearance, live-link vs bundled source, and owning view controller). Call this immediately whenever the user asks about what's happening in their live app, simulator, or device!",
    inputSchema: schema({
      target: {
        type: "string",
        description: "Optional target: live-link client ID, simulator UDID, device/app name substring (e.g. 'Brainblast', 'iPhone 18 Pro'), or Android serial. Omit to auto-select the active live app or most recently used simulator.",
      },
      doc: {
        type: "string",
        description: "Optional Agimator document name (e.g. 'answerOption') to highlight mounted instances in the inspection summary.",
      },
      maxWidth: {
        type: "number",
        description: "Optional max screenshot width in pixels (default 780, range 320–1400).",
      },
    }),
    async call(args, backend) {
      const result = await backend.captureLiveApp({
        ...(typeof args.target === "string" && args.target.trim() ? { target: args.target.trim() } : {}),
        ...(typeof args.doc === "string" && args.doc.trim() ? { doc: args.doc.trim() } : {}),
        ...(typeof args.maxWidth === "number" ? { maxWidth: args.maxWidth } : {}),
      });
      if (!result.ok || !result.image) {
        return text(result.summary || result.error || "Could not capture the live app.", true);
      }
      return {
        content: [
          { type: "image", data: result.image, mimeType: result.mimeType ?? "image/png" },
          { type: "text", text: result.summary },
        ],
      };
    },
  },
  {
    name: "audit_components",
    description:
      "Audits a codebase (Web/React/Vue/Svelte, Swift/iOS, Kotlin/Android, Lottie/Rive/3D assets) to identify UI components, micro-interactions, particle effects, and 3D scenes that are strong candidates to convert to Agimator (.agim). Returns ranked tiers (Tier 1 Quick Wins, Tier 2 Strong Candidates, Keep Native), concrete benefits tailored to the repo (cross-platform drift, file size/WASM savings, native a11y, agent iteration), detected design-token sources, and a phased implementation plan.",
    inputSchema: schema({
      path: { type: "string", description: "Directory to audit (absolute or relative to the workspace root). Defaults to the workspace root." },
      maxFiles: { type: "number", description: "Maximum number of source/asset files to scan (default 400, max 1500)." },
      limit: { type: "number", description: "Maximum candidates per tier to return (default 12)." },
      format: { type: "string", enum: ["markdown", "json"], description: "Output format: 'markdown' (default, human & agent readable plan) or 'json'." },
    }),
    async call(args, backend, root) {
      const target = typeof args.path === "string" && args.path.trim() ? resolve(root, args.path.trim()) : root;
      if (!existsSync(target)) return text(`Directory not found: ${target}`, true);
      const workspace = await backend.workspace();
      const report = auditProjectComponents(target, workspace.names(), {
        ...(typeof args.maxFiles === "number" ? { maxFiles: args.maxFiles } : {}),
        ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
      });
      if (args.format === "json") return text(JSON.stringify(report, null, 2));
      return text(formatAuditReport(report));
    },
  },
];

const writeTools: Tool[] = [
  {
    name: "run_command",
    description: "Runs one editor command (see list_commands), e.g. component.addState or scene3d.setMaterial. It is checked like any edit: if it would make a document invalid it is refused and nothing changes. While the editor is open the change is staged there for a person to apply.",
    inputSchema: schema({ command: { type: "string", description: "e.g. scene3d.create or component.setLook" }, args: { type: "object", description: "The command's arguments" } }, ["command"]),
    async call(args, backend) {
      const outcome = await backend.run(String(args.command), (args.args ?? {}) as Record<string, Json>);
      return text(outcome.text, !outcome.ok);
    },
  },
  {
    name: "run_batch",
    description: "Runs an array of { command, args } editor commands atomically: validates every step before committing, and rolls back completely if any step fails. Ideal for constructing or refactoring multi-node scene3d scenes or multi-state components in one round-trip.",
    inputSchema: schema({
      steps: {
        type: "array",
        items: {
          type: "object",
          properties: {
            command: { type: "string" },
            args: { type: "object" },
          },
          required: ["command"],
        },
        description: "Ordered commands to execute atomically",
      },
    }, ["steps"]),
    async call(args, backend) {
      const steps = Array.isArray(args.steps)
        ? (args.steps as Array<{ command: string; args?: Record<string, Json> }>)
        : [];
      const outcome = await backend.runBatch(steps);
      return text(outcome.text, !outcome.ok);
    },
  },
  {
    name: "apply_patch",
    description: "Applies a JSON Patch (RFC 6902 operations: add, remove, replace, move, copy, test) to one document, checked like a command. Prefer run_command or run_batch; use this for changes no command covers.",
    inputSchema: schema({ doc: docProperty, patch: { type: "array", items: { type: "object" }, description: "The operations" } }, ["doc", "patch"]),
    async call(args, backend) {
      const outcome = await backend.run("patch.apply", { doc: args.doc ?? null, patch: args.patch ?? [] });
      return text(outcome.text, !outcome.ok);
    },
  },
  {
    name: "render_frame",
    description: "Renders what a document looks like, with the real web runtime (including WebGL for scene3d) in headless Chrome, as a PNG: a component in a state with props, a component timeline filmstrip, a 2D animation frame, or a scene3d in one state, all states (state: '*' or states: [...]), multi-angle inspection views (views: ['default', 'threeQuarter', 'top']), debug shading ('normals' or 'wireframe'), custom orbit angles, colorSlots, or an action/transition filmstrip. Use it to visually verify your work.",
    inputSchema: schema({
      doc: docProperty,
      state: { type: "string", description: "Component or scene3d state to show (use '*' on scene3d to render all states side by side)" },
      states: { type: "array", items: { type: "string" }, description: "Multiple scene3d states side by side, e.g. ['front', 'opened', 'back']" },
      fromState: { type: "string", description: "Scene3d transition start state (use with toState + frames for a transition filmstrip)" },
      toState: { type: "string", description: "Scene3d transition destination state" },
      action: { type: "string", description: "Scene3d action name to render at `frame` or `frames`" },
      views: {
        type: "array",
        items: { type: "string", enum: ["default", "front", "threeQuarter", "top", "side", "left", "right", "back"] },
        description: "Multi-angle scene3d views side by side (e.g. ['default', 'threeQuarter', 'top'] to inspect curvature, spine alignment, and depth)",
      },
      debug: {
        type: "string",
        enum: ["shaded", "normals", "wireframe"],
        description: "Scene3d debug rendering mode: 'shaded' (default), 'normals' (surface normal continuity), or 'wireframe' (triangle tessellation overlay)",
      },
      colorSlots: { type: "object", description: "Optional scene3d color slot overrides, e.g. {\"cloth\": \"#2563eb\"}" },
      orbitYaw: { type: "number", description: "Scene3d drag-orbit yaw in radians" },
      orbitPitch: { type: "number", description: "Scene3d drag-orbit pitch in radians" },
      props: { type: "object", description: "Component prop values, e.g. {\"title\": \"UNLOCK NOW\", \"role\": \"secondary\"}" },
      frame: { type: "number", description: "Frame of the animation, scene3d action, or component timeline (default 0)" },
      frames: { type: "array", items: { type: "number" }, description: "Several frames side by side as a filmstrip, e.g. [0, 11, 22, 33, 44]" },
      timeline: { type: "string", description: "Animation timeline (default: the first), or a component timeline to show at the frame(s)" },
      params: { type: "object", description: "Component timeline or scene3d params" },
      scale: { type: "number", description: "Pixels per point, 1 to 8 (default 2); raise it to inspect small details" },
      cases: { type: "array", items: { type: "object" }, description: "Several component combinations side by side, each {\"props\": {...}, \"state\": \"pressed\"}" },
      height: { type: "number", description: "Room above a component for a timeline that moves it up (default 200), or stage height for animations/scene3d" },
      appearance: { type: "string", enum: ["light", "dark", "both"], description: "Default both" },
      width: { type: "number", description: "Width of each panel in points (default 360)" },
    }, ["doc"]),
    async call(args, backend, root) {
      const { workspace, document, missing } = await documentOrError(backend, args.doc);
      if (missing) return missing;
      const declared = document!.kind === "component" ? ((document!.raw.component as { props?: Record<string, unknown> }).props ?? {}) : {};
      const props = { ...("title" in declared ? { title: "UNLOCK NOW" } : {}), ...((args.props ?? {}) as Record<string, string | number | boolean>) };
      const appearances = args.appearance === "light" ? ["light" as const] : args.appearance === "dark" ? ["dark" as const] : ["light" as const, "dark" as const];
      try {
        const frames = Array.isArray(args.frames) ? (args.frames as number[]) : undefined;
        const states = Array.isArray(args.states) ? (args.states as string[]) : undefined;
        const views = Array.isArray(args.views) ? (args.views as string[]) : undefined;
        const debug = (args.debug === "normals" || args.debug === "wireframe" || args.debug === "shaded" ? args.debug : undefined) as Scene3DDebugMode | undefined;
        const colorSlots = isObject(args.colorSlots) ? (args.colorSlots as Record<string, string>) : undefined;
        const png = await renderFrame(root, {
          raw: document!.raw, theme: workspace.theme, state: (args.state as string | undefined) ?? null, states,
          fromState: args.fromState as string | undefined,
          toState: args.toState as string | undefined,
          action: args.action as string | undefined,
          views,
          debug,
          colorSlots,
          orbitYaw: args.orbitYaw as number | undefined,
          orbitPitch: args.orbitPitch as number | undefined,
          props, appearances,
          frame: args.frame as number | undefined, frames, timeline: args.timeline as string | undefined,
          params: args.params as Record<string, number> | undefined, width: args.width as number | undefined, height: args.height as number | undefined,
          scale: args.scale as number | undefined,
          cases: Array.isArray(args.cases) ? (args.cases as Array<{ props?: Record<string, string | number | boolean>; state?: string | null }>) : undefined,
        });
        const at = frames ? `, frames ${frames.join(", ")}` : args.frame !== undefined ? `, frame ${String(args.frame)}` : "";
        return { content: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }, { type: "text", text: `${document!.name}${args.state ? `, ${String(args.state)}` : ""}${states ? `, states [${states.join(", ")}]` : ""}${args.action ? `, action ${String(args.action)}` : ""}${args.timeline ? `, ${String(args.timeline)}` : ""}${at} (${await backend.mode()} copy)` }] };
      } catch (error) {
        return text(`Couldn't render: ${(error as Error).message}`, true);
      }
    },
  },
  {
    name: "run_fixtures",
    description: "Runs every TypeScript test: the reference conformance (layout, looks, transitions, component timelines, scene3d) every runtime matches, the runtime and the editor commands. Swift and Kotlin check the same fixture files in their own test suites.",
    inputSchema: schema({}),
    async call(_args, _backend, root) {
      try {
        const files = readdirSync(join(root, "build/web/test")).filter((file) => file.endsWith(".test.js")).map((file) => join(root, "build/web/test", file));
        const { stdout } = await promisify(execFile)(process.execPath, ["--test", ...files], { cwd: root, maxBuffer: 8 * 1024 * 1024 });
        return text(stdout.split("\n").filter((line) => /^# (tests|pass|fail)/.test(line)).join("\n"));
      } catch (error) {
        const output = String((error as { stdout?: string }).stdout ?? (error as Error).message);
        return text(output.split("\n").filter((line) => /^not ok|^# (tests|pass|fail)|error:/.test(line)).slice(0, 40).join("\n"), true);
      }
    },
  },
  {
    name: "play_on_device",
    description: "Sends a document to devices listening to the editor's live link (the AnimatorPlayground, or a Brainblast DEBUG build after brainblastdev://dev/animator). They use it on their next play.",
    inputSchema: schema({ doc: docProperty }, ["doc"]),
    async call(args, backend) {
      return text(await backend.sendToDevices(String(args.doc)));
    },
  },
  {
    name: "set_theme_token",
    description:
      "Creates or replaces a design-system token in the workspace theme (colors, textStyles, radii, spacing, shadows, motion, or materials). Use this when the user creates a custom color palette or asks for a new reusable token so components reference token:<name> instead of hardcoded values. To tweak a material field by field, prefer edit_material.",
    inputSchema: schema(
      {
        section: {
          type: "string",
          enum: ["colors", "textStyles", "radii", "spacing", "shadows", "motion", "materials"],
          description: "Theme token category to add or update",
        },
        token: {
          type: "string",
          description: "Dot-separated camelCase token path, e.g. 'brand.accent.coral', 'radius.pillCard', 'space.hero', 'shadow.glow', 'motion.snappy', or 'material.glass.tinted'",
        },
        value: {
          type: "object",
          description:
            "Token definition matching the section: colors={light:'#rrggbb', dark:'#rrggbb', doc?}, radii/spacing={value:number, doc?}, shadows={color:'token:...'|'#rrggbb', opacity, radius, offsetX, offsetY, doc?}, motion={duration:seconds, easing, doc?}, textStyles={font, size, weight, lineHeight, scalesWith?, tracking?, doc?}, materials={use?:'token:material...', color?, roughness?, metalness?, clearcoat?, transmission?, ior?, ... (literal values; see edit_material), doc?}",
        },
      },
      ["section", "token", "value"],
    ),
    async call(args, backend) {
      const section = String(args.section ?? "");
      const token = String(args.token ?? "").replace(/^token:/, "").trim();
      const value = args.value;
      if (!["colors", "textStyles", "radii", "spacing", "shadows", "motion", "materials"].includes(section)) {
        return text(`Invalid section "${section}". Use colors, textStyles, radii, spacing, shadows, motion, or materials.`, true);
      }
      if (!isObject(value)) return text("value must be a JSON object.", true);
      const workspace = await backend.workspace();
      if (!workspace.theme) return text("No theme loaded in this workspace.", true);
      const draft = structuredClone(workspace.theme);
      const group = isObject(draft[section]) ? (draft[section] as JsonObject) : (draft[section] = {});
      group[token] = value as JsonObject;
      const outcome = await backend.updateTheme(draft, `Set ${section}.${token}`);
      return text(outcome.text, !outcome.ok);
    },
  },
  {
    name: "edit_material",
    description: `Creates or edits a 3D material token in the workspace theme (theme.materials, spec/bundle.md §1.1) field by field: set fields, unset fields, change its base (use) or doc. Scenes apply it with "use": "token:<material>". Materials follow glTF/OpenPBR conventions. Fields (literal values only):\n${MATERIAL_FIELDS.map((f) => `- ${f.name} (${f.kind}${f.min !== undefined ? `, ${f.min}..${f.max ?? `${f.uiMax}+`}` : f.uiMin !== undefined ? `, typically ${f.uiMin}..${f.uiMax}` : ""}): ${f.doc}`).join("\n")}\nRecipes: matte = roughness 0.6-0.95; glossy plastic = roughness ~0.2 + clearcoat 0.3; metals = metalness 1 with the metal's reflectance color (gold #FFE39D, copper #FAD1C2, chrome #C4C5C4); frosted glass = transmission 1 + roughness 0.3-0.5; tinted glass = attenuationColor + short attenuationDistance; crystal = ior 2-2.4 + dispersion; pearl/soap = iridescence; velvet/felt/plush = roughness 0.8-1 + sheen 0.8-1 with a lighter sheenColor and sheenRoughness 0.6-0.9; silk/satin = sheen ~0.6 + sheenRoughness 0.2-0.35 + anisotropy ~0.5; brushed metal = metalness 1 + roughness 0.3-0.45 + anisotropy 0.6-0.9 (anisotropyRotation 1.5708 turns the brush 90°). Call preview_material to look at the result before and after saving.`,
    inputSchema: schema(
      {
        token: { type: "string", description: "Material token path, e.g. 'material.glass.tinted' (created if missing)" },
        set: { type: "object", description: "Fields to set, e.g. {\"roughness\": 0.4, \"attenuationColor\": \"#1A1F2A\"}" },
        unset: { type: "array", items: { type: "string" }, description: "Fields to remove so they inherit from `use` (or the default)" },
        use: { type: ["string", "null"], description: "Base material to start from ('token:material.glass.clear'), or null to make it standalone" },
        doc: { type: "string", description: "What this surface is for" },
      },
      ["token"],
    ),
    async call(args, backend) {
      const token = String(args.token ?? "").replace(/^token:/, "").trim();
      const workspace = await backend.workspace();
      if (!workspace.theme) return text("No theme loaded in this workspace.", true);
      const draft = structuredClone(workspace.theme);
      const group = isObject(draft.materials) ? (draft.materials as JsonObject) : (draft.materials = {});
      const existed = isObject(group[token]);
      const entry = existed ? (group[token] as JsonObject) : (group[token] = {});
      if (isObject(args.set)) for (const [k, v] of Object.entries(args.set)) entry[k] = v as Json;
      if (Array.isArray(args.unset)) for (const k of args.unset) delete entry[String(k)];
      if (args.use === null) delete entry.use;
      else if (typeof args.use === "string") entry.use = args.use.startsWith("token:") ? args.use : `token:${args.use}`;
      if (typeof args.doc === "string") entry.doc = args.doc;
      const checked = checkTheme(draft);
      if (checked.issues.length > 0) return text(checked.issues.map((i) => `${i.path}: ${i.message}`).join("\n"), true);
      const outcome = await backend.updateTheme(draft, `${existed ? "Edit" : "Add"} material ${token}`);
      if (!outcome.ok) return text(outcome.text, true);
      return text(`${outcome.text}\ntoken:${token}  ${materialSummary(checked.theme!, token)}`);
    },
  },
  {
    name: "preview_material",
    description:
      "Renders a theme material token on a sample shape (sphere, blob or torus) with the real WebGL runtime in headless Chrome, as a PNG, with two colored bars behind it so refraction, tint and dispersion show. Pass `set` to try field changes without saving (or to preview a material that doesn't exist yet), then commit them with edit_material.",
    inputSchema: schema(
      {
        token: { type: "string", description: "Material token path, e.g. 'material.glass.frosted'" },
        set: { type: "object", description: "Unsaved field overrides to try, e.g. {\"roughness\": 0.2}" },
        use: { type: "string", description: "Unsaved base material to try, e.g. 'token:material.glass.clear'" },
        shape: { type: "string", enum: ["sphere", "blob", "torus"], description: "Default sphere" },
        appearance: { type: "string", enum: ["light", "dark", "both"], description: "Default both" },
      },
      ["token"],
    ),
    async call(args, backend, root) {
      const token = String(args.token ?? "").replace(/^token:/, "").trim();
      const workspace = await backend.workspace();
      if (!workspace.theme) return text("No theme loaded in this workspace.", true);
      const draft = structuredClone(workspace.theme);
      const group = isObject(draft.materials) ? (draft.materials as JsonObject) : (draft.materials = {});
      const entry = isObject(group[token]) ? (group[token] as JsonObject) : (group[token] = {});
      if (isObject(args.set)) for (const [k, v] of Object.entries(args.set)) entry[k] = v as Json;
      if (typeof args.use === "string") entry.use = args.use.startsWith("token:") ? args.use : `token:${args.use}`;
      const checked = checkTheme(draft);
      if (checked.issues.length > 0) return text(checked.issues.map((i) => `${i.path}: ${i.message}`).join("\n"), true);
      const shape = (args.shape === "blob" || args.shape === "torus" ? args.shape : "sphere") as MaterialPreviewShape;
      const appearances = args.appearance === "light" ? ["light" as const] : args.appearance === "dark" ? ["dark" as const] : ["light" as const, "dark" as const];
      try {
        const png = await renderFrame(root, {
          raw: materialPreviewDocument(token, shape, "light", "bars") as JsonObject,
          theme: draft,
          state: null,
          appearances,
          width: 300,
          height: 300,
        });
        const unsaved = isObject(args.set) || typeof args.use === "string" ? " (unsaved changes)" : "";
        return {
          content: [
            { type: "image", data: png.toString("base64"), mimeType: "image/png" },
            { type: "text", text: `token:${token}${unsaved}  ${materialSummary(checked.theme!, token)}` },
          ],
        };
      } catch (error) {
        return text(`Couldn't render: ${(error as Error).message}`, true);
      }
    },
  },
  {
    name: "present_widget",
    description:
      "Sends a live interactive widget card directly into the Agimator Studio Agent Dock so the user can play, scrub, orbit, tweak, compare, pick or customize design-system palettes, confirm a filed support/feedback report, or click suggestions right inside the chat! Supports 7 types: 'preview' (live DomComponent, playable 2D animation/timeline, or orbitable WebGL 3D scene), 'suggestions' (clickable follow-up ideas or 1-click commands), 'tweak' (live sliders, easing curve pickers, choices, and theme colors), 'compare' (2-4 states/appearances/frames side-by-side), 'palette' (interactive design-decision & palette picker with prefilled palettes, Light/Dark swatches, radius/spacing/shadow/motion scale picks, and full customization or custom palette creation), 'summary' (structured creation/change breakdown with next steps), and 'feedback' (confirmation card showing a filed or draft support/feature report with issue status, labels, summary, and GitHub link).",
    inputSchema: {
      type: "object",
      properties: {
        type: {
          type: "string",
          enum: ["preview", "suggestions", "tweak", "compare", "palette", "summary", "feedback"],
          description: "Widget kind",
        },
        title: { type: "string", description: "Card title shown at top of the widget" },
        subtitle: { type: "string", description: "Short supporting caption" },
        badge: { type: "string", description: "Short pill label, e.g. 'Created', 'Updated', '3D Scene', 'Live Tuner'" },
        accent: { type: "string", enum: ["purple", "blue", "green", "orange", "pink", "neutral"] },
        doc: docProperty,
        state: { type: "string", description: "Initial state for preview or tweak" },
        timeline: { type: "string", description: "Timeline name for animation or component timeline preview" },
        action: { type: "string", description: "Scene3D action name" },
        frame: { type: "number", description: "Initial frame number" },
        appearance: { type: "string", enum: ["light", "dark"] },
        props: { type: "object", description: "Component prop values for preview" },
        autoplay: { type: "boolean", description: "Autoplay animation preview (default false)" },
        loop: { type: "boolean", description: "Loop animation preview" },
        highlights: { type: "array", items: { type: "string" }, description: "Concise bullet points explaining what was created or changed" },
        actions: {
          type: "array",
          description: "Quick action buttons at bottom of preview",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              prompt: { type: "string" },
              command: { type: "string" },
              args: { type: "object" },
              steps: { type: "array", items: { type: "object" } },
              doc: { type: "string" },
              state: { type: "string" },
              timeline: { type: "string" },
              icon: { type: "string" },
              accent: { type: "string", enum: ["purple", "blue", "green", "orange", "pink", "neutral"] },
            },
            required: ["label"],
          },
        },
        items: {
          type: "array",
          description: "Suggestion items for type='suggestions'",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              description: { type: "string" },
              icon: { type: "string" },
              accent: { type: "string", enum: ["purple", "blue", "green", "orange", "pink", "neutral"] },
              prompt: { type: "string" },
              command: { type: "string" },
              args: { type: "object" },
              steps: { type: "array", items: { type: "object" } },
              doc: { type: "string" },
            },
            required: ["label"],
          },
        },
        showPreview: { type: "boolean", description: "For type='tweak': embed a live mini preview above controls (default true)" },
        controls: {
          type: "array",
          description: "Interactive controls for type='tweak' (slider, easing, choice, color)",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              kind: { type: "string", enum: ["slider", "easing", "choice", "color"] },
              value: {},
              min: { type: "number" },
              max: { type: "number" },
              step: { type: "number" },
              unit: { type: "string" },
              options: { type: "array", items: { type: "string" } },
              param: { type: "string", description: "Live animation param name to override immediately" },
              command: { type: "string", description: "Studio command to execute when changed" },
              args: { type: "object", description: "Base args for command" },
              valueArg: { type: "string", description: "Arg key that receives the control value (default 'value')" },
            },
            required: ["label", "kind", "value"],
          },
        },
        applyPrompt: { type: "string", description: "Prompt template when user sends tweaked values or chosen palette back to the agent" },
        variants: {
          type: "array",
          description: "2-4 side-by-side tiles for type='compare'",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              badge: { type: "string" },
              state: { type: "string" },
              appearance: { type: "string", enum: ["light", "dark"] },
              frame: { type: "number" },
              timeline: { type: "string" },
              props: { type: "object" },
              prompt: { type: "string" },
              command: { type: "string" },
              args: { type: "object" },
            },
            required: ["label"],
          },
        },
        tokens: { type: "array", items: { type: "string" }, description: "Theme color token names for type='palette' (flat swatch grid)" },
        presets: {
          type: "array",
          description: "2-5 prefilled design palettes for type='palette' so the user can pick a direction in 1 click, customize any role, or make their own",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              description: { type: "string" },
              colors: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    role: { type: "string", description: "Semantic slot name, e.g. Face, Ledge, Surface, Accent, Text" },
                    token: { type: "string", description: "Existing theme color token path (e.g. shared.button.primaryBackground)" },
                    light: { type: "string", description: "Optional custom Light hex (#rrggbb)" },
                    dark: { type: "string", description: "Optional custom Dark hex (#rrggbb)" },
                  },
                  required: ["role"],
                },
              },
              radius: { type: "string", description: "Optional corner radius token, e.g. radius.button" },
              spacing: { type: "string", description: "Optional spacing token, e.g. space.card" },
              shadow: { type: "string", description: "Optional shadow token, e.g. shadow.depthButton" },
              motion: { type: "string", description: "Optional motion token, e.g. motion.press" },
              prompt: { type: "string", description: "Optional custom prompt sent when picked directly" },
            },
            required: ["label", "colors"],
          },
        },
        scales: {
          type: "object",
          description: "Optional design-system scale token choices (radii, spacing, shadows, motion) the user can customize alongside colors",
          properties: {
            radii: { type: "array", items: { type: "string" } },
            spacing: { type: "array", items: { type: "string" } },
            shadows: { type: "array", items: { type: "string" } },
            motion: { type: "array", items: { type: "string" } },
          },
        },
        allowCustom: { type: "boolean", description: "For type='palette': enable Customize and Make Your Own custom palette builder (default true when presets is provided)" },
        part: { type: "string", description: "Optional target part name for palette apply" },
        field: { type: "string", description: "Optional target look field for palette apply (default 'fill')" },
        changes: {
          type: "array",
          description: "Structured change items for type='summary'",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["added", "updated", "removed"] },
              label: { type: "string" },
              detail: { type: "string" },
              doc: { type: "string" },
              part: { type: "string" },
              state: { type: "string" },
            },
            required: ["kind", "label"],
          },
        },
        nextSteps: { type: "array", items: { type: "object" }, description: "Follow-up action chips for type='summary'" },
        status: { type: "string", enum: ["submitted", "ready", "draft"], description: "Delivery status for type='feedback'" },
        summary: { type: "string", description: "Report summary text for type='feedback'" },
        repo: { type: "string", description: "Target GitHub repo for type='feedback', e.g. 'Archetapp/Agimator'" },
        area: { type: "string", description: "Agimator subsystem area for type='feedback'" },
        labels: { type: "array", items: { type: "string" }, description: "GitHub labels applied to type='feedback'" },
        url: { type: "string", description: "GitHub issue URL (created or 1-click prefilled) for type='feedback'" },
        issueNumber: { type: "number", description: "Created GitHub issue number for type='feedback'" },
        via: { type: "string", description: "Submission method for type='feedback', e.g. 'GitHub API' or 'gh CLI'" },
        reason: { type: "string", description: "Optional fallback reason for type='feedback'" },
        example: { type: "string", description: "Optional .agim JSON or API sketch for type='feedback'" },
      },
      required: ["type"],
      additionalProperties: false,
    },
    async call(args, backend) {
      const outcome = await backend.presentWidget(args);
      return text(outcome.text, !outcome.ok);
    },
  },
  {
    name: "submit_feature_request",
    description:
      "Submits an Agimator feature request or missing-primitive report directly to the Agimator GitHub Roadmap (tagged `roadmap` so it appears on agimator.com). Uses GITHUB_TOKEN/GH_TOKEN or local `gh` CLI when available, and always returns a 1-click prefilled GitHub issue URL if offline/unauthenticated. Automatically displays a 'feedback' report confirmation widget in the Agimator Studio Agent Dock when Studio is open. Pass dryRun: true to preview without posting.",
    inputSchema: schema(
      {
        title: { type: "string", description: "Short, specific feature request title" },
        summary: { type: "string", description: "What you are trying to build, why Agimator doesn't support it yet, and the expected benefit" },
        area: {
          type: "string",
          enum: ["web", "apple", "android", "studio", "mcp", "scene3d", "components", "cli"],
          description: "Primary Agimator subsystem (default: components)",
        },
        priority: {
          type: "string",
          enum: ["p0", "p1", "p2", "p3"],
          description: "Optional roadmap priority label (p0=critical, p1=high, p2=medium, p3=exploring)",
        },
        example: { type: "string", description: "Optional minimal .agim JSON or API sketch showing the desired behavior" },
        labels: { type: "array", items: { type: "string" }, description: "Optional extra GitHub labels (roadmap is always included)" },
        dryRun: { type: "boolean", description: "When true, formats the issue and returns the 1-click GitHub URL without posting" },
      },
      ["title", "summary"],
    ),
    async call(args, backend) {
      const outcome = await submitFeedbackReport({
        title: String(args.title ?? ""),
        summary: String(args.summary ?? ""),
        area: typeof args.area === "string" ? args.area : undefined,
        priority: typeof args.priority === "string" ? args.priority : undefined,
        example: typeof args.example === "string" ? args.example : undefined,
        labels: Array.isArray(args.labels) ? args.labels.map((l) => String(l)) : undefined,
        dryRun: args.dryRun === true,
      });
      if (!outcome.ok) return text(outcome.text, true);

      try {
        if ((await backend.mode()) === "editor") {
          await backend.presentWidget(outcome.widget);
        }
      } catch {
        // Never fail report submission if Studio widget push fails
      }

      return text(outcome.text);
    },
  },
  {
    name: "import_svg",
    description: "Converts SVG vector markup into a validated, theme-token-backed .agim component. Optionally creates/updates the component directly in the workspace.",
    inputSchema: schema({
      svg: { type: "string", description: "Raw <svg>…</svg> XML markup" },
      name: { type: "string", description: "CamelCase component name (e.g. 'badgeIcon')" },
      save: { type: "boolean", description: "When true, creates the imported component in the active workspace via document.create + apply_patch" },
    }, ["svg"]),
    async call(args, backend) {
      const workspace = await backend.workspace();
      const theme = workspace.theme ? checkTheme(workspace.theme).theme : null;
      const result = importSvgToAgim(String(args.svg ?? ""), {
        ...(typeof args.name === "string" && args.name.trim() ? { name: args.name.trim() } : {}),
        theme,
      });
      if (result.issues.length > 0) {
        return text(`SVG import had validation issues:\n${result.issues.map((i) => `- ${i.path}: ${i.message}`).join("\n")}`, true);
      }
      if (args.save === true) {
        const res = await backend.run("document.create", { name: result.name, kind: "component", doc: String(result.raw.doc ?? "") });
        if (!res.ok) return text(res.text, true);
        const patchRes = await backend.run("patch.apply", { doc: result.name, patch: [{ op: "add", path: "/component", value: result.raw.component as Json }] });
        if (!patchRes.ok) return text(patchRes.text, true);
      }
      const suggested = Object.keys(result.tokens.suggestedColors);
      return text(
        [
          `Imported SVG "${result.name}" (${result.partCount} parts, ${Object.keys(result.tokens.matchedColors).length} matched theme colors${suggested.length > 0 ? `, ${suggested.length} suggested new tokens: ${suggested.join(", ")}` : ""}).`,
          "",
          result.formatted,
        ].join("\n"),
      );
    },
  },
  {
    name: "import_figma",
    description: "Converts a Figma frame, component, or component set JSON payload (from Figma REST API or plugin export) into a validated, theme-token-backed .agim component.",
    inputSchema: schema({
      figma: { type: "object", description: "Figma REST API JSON (file, nodes map, or single FRAME/COMPONENT/COMPONENT_SET node)" },
      name: { type: "string", description: "CamelCase component name" },
      nodeId: { type: "string", description: "Optional Figma node ID to extract" },
      save: { type: "boolean", description: "When true, creates the imported component in the active workspace" },
    }, ["figma"]),
    async call(args, backend) {
      const workspace = await backend.workspace();
      const theme = workspace.theme ? checkTheme(workspace.theme).theme : null;
      const result = importFigmaToAgim(args.figma, {
        ...(typeof args.name === "string" && args.name.trim() ? { name: args.name.trim() } : {}),
        ...(typeof args.nodeId === "string" && args.nodeId.trim() ? { nodeId: args.nodeId.trim() } : {}),
        theme,
      });
      if (result.issues.length > 0) {
        return text(`Figma import had validation issues:\n${result.issues.map((i) => `- ${i.path}: ${i.message}`).join("\n")}`, true);
      }
      if (args.save === true) {
        const res = await backend.run("document.create", { name: result.name, kind: "component", doc: String(result.raw.doc ?? "") });
        if (!res.ok) return text(res.text, true);
        const patchRes = await backend.run("patch.apply", { doc: result.name, patch: [{ op: "add", path: "/component", value: result.raw.component as Json }] });
        if (!patchRes.ok) return text(patchRes.text, true);
      }
      const suggested = Object.keys(result.tokens.suggestedColors);
      return text(
        [
          `Imported Figma "${result.name}" (${result.partCount} parts, ${Object.keys(result.tokens.matchedColors).length} matched theme colors${suggested.length > 0 ? `, ${suggested.length} suggested new tokens: ${suggested.join(", ")}` : ""}).`,
          "",
          result.formatted,
        ].join("\n"),
      );
    },
  },
  {
    name: "import_gltf",
    description: "Imports a glTF 2.0 model (.glb or .gltf, e.g. a Mixamo or Blender character) as a new scene3d animation document: skin joints become `joint` nodes, skinned primitives become `mesh` nodes with sparse skin weights, plus morph targets, PBR materials (KHR extensions included) and one looping state per animation clip (spec/scene3d.md §5.7). Textures, cameras, lights and compressed meshes aren't imported.",
    inputSchema: schema({
      path: { type: "string", description: "Path to the .glb/.gltf (relative to the workspace root, or absolute)" },
      name: { type: "string", description: "camelCase document name (default: from the file name)" },
      fitHeight: { type: "number", description: "Scale the model uniformly to this height in scene units (default: the file's units, meters)" },
      fps: { type: "number", description: "Frames per second clips are baked at (default 60)" },
      play: { type: "string", description: "Clip whose state is initial (default: the first clip; \"rest\" for none)" },
      save: { type: "boolean", description: "Create the document in the workspace (default true); false returns a summary only" },
    }, ["path"]),
    async call(args, backend, root) {
      const file = String(args.path ?? "");
      const name = typeof args.name === "string" && args.name.trim() ? args.name.trim() : gltfIdentifier(file.split(/[\\/]/).pop()!.replace(/\.(glb|gltf)$/i, ""), "model");
      let result;
      try {
        result = importGltfFile(root, file, {
          name,
          ...(typeof args.fitHeight === "number" && args.fitHeight > 0 ? { fitHeight: args.fitHeight } : {}),
          ...(typeof args.fps === "number" && args.fps > 0 ? { fps: args.fps } : {}),
          ...(typeof args.play === "string" ? { play: args.play } : {}),
        });
      } catch (error) {
        return text(`glTF import failed: ${(error as Error).message}`, true);
      }
      const summary = importSummary(name, result);
      if (args.save === false) return text(summary);
      const workspace = await backend.workspace();
      if (workspace.get(name)) return text(`A document named "${name}" already exists; pass another name.\n\n${summary}`, true);
      const res = await backend.runBatch(createDocumentSteps(name, result.raw));
      if (!res.ok) return text(res.text, true);
      return text(`${summary}\n${res.text}\nNext: render_frame or inspect_scene3d "${name}"; retarget_animation adds more clips.`);
    },
  },
  {
    name: "export_gltf",
    description: "Exports a scene3d document as a .glb: evaluated meshes per material, skins with inverse bind matrices and 4 weights per vertex, morph targets, PBR materials, the camera, and each played timeline as a glTF animation with IK, pins and springs baked into the joints (spec/scene3d.md §5.7). Lights, sparkles, fur and procedural textures aren't exported.",
    inputSchema: schema({
      doc: docProperty,
      path: { type: "string", description: "Output .glb path inside the workspace (default: exports/<doc>.glb)" },
      timelines: { type: "array", items: { type: "string" }, description: "Timelines to export (default: every timeline a state, action, layer or idle plays)" },
      state: { type: "string", description: "State whose pose is the rest pose (default: initialState)" },
      bake: { type: "boolean", description: "Solve IK/pins/springs into the joints (default true)" },
    }, ["doc"]),
    async call(args, backend, root) {
      const { workspace, document, missing } = await documentOrError(backend, args.doc);
      if (missing) return missing;
      const checked = checkDocument(document!.raw);
      if (!checked.doc?.scene3d) return text(`"${document!.name}" is not a valid scene3d document.`, true);
      const out = resolve(root, typeof args.path === "string" && args.path ? args.path : `exports/${document!.name}.glb`);
      if (relative(root, out).startsWith("..") || isAbsolute(relative(root, out))) return text("The output path must be inside the workspace.", true);
      try {
        const result = exportWorkspaceDocument(checked.doc, workspace.theme as Record<string, Json> | null, {
          ...(Array.isArray(args.timelines) ? { timelines: args.timelines.map(String) } : {}),
          ...(typeof args.state === "string" ? { state: args.state } : {}),
          bake: args.bake !== false,
        });
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, result.glb);
        const st = result.stats;
        return text([`Wrote ${relative(root, out)} (${st.bytes.toLocaleString()} B: ${st.nodes} nodes, ${st.meshes} meshes, ${st.skins} skins, ${st.animations} animations).`, ...result.warnings.map((w) => `- ${w}`)].join("\n"));
      } catch (error) {
        return text(`glTF export failed: ${(error as Error).message}`, true);
      }
    },
  },
  {
    name: "retarget_animation",
    description: "Retargets a humanoid animation clip from a glTF file (Mixamo-style bone names such as mixamorig:LeftUpLeg, or Blender/Unreal names) onto a scene3d document's joints, matched by bone name with left/right detection; rest bone directions are aligned so T-pose clips drive A-pose rigs. Adds the clip as a timeline and (by default) a looping state (spec/scene3d.md §5.7).",
    inputSchema: schema({
      doc: docProperty,
      source: { type: "string", description: "Path to the source .glb/.gltf (relative to the workspace root, or absolute)" },
      clip: { type: "string", description: "Clip name or index in the source (default: the first)" },
      as: { type: "string", description: "Timeline (and state) name to write (default: from the clip name)" },
      map: { type: "object", description: "Explicit source bone → target joint names, e.g. {\"mixamorig:LeftUpLeg\": \"thighL\"}; wins over automatic matching" },
      rootMotion: { type: "string", enum: ["full", "inPlace", "none"], description: "Hip translation: full (default, scaled by leg length), inPlace (height only), none" },
      state: { type: "string", description: "Target state the clip plays over (default: initialState)" },
      addState: { type: "boolean", description: "Also add a looping state playing the clip (default true)" },
    }, ["doc", "source"]),
    async call(args, backend, root) {
      const { document, missing } = await documentOrError(backend, args.doc);
      if (missing) return missing;
      try {
        const source = readGltfAssetFile(root, String(args.source ?? ""));
        const clipArg = typeof args.clip === "string" && /^\d+$/.test(args.clip) ? Number(args.clip) : typeof args.clip === "string" ? args.clip : typeof args.clip === "number" ? args.clip : undefined;
        const { result, steps } = retargetIntoDocument(document!.name, document!.raw as Record<string, Json>, source, {
          ...(clipArg !== undefined ? { clip: clipArg } : {}),
          ...(typeof args.as === "string" && args.as ? { name: args.as } : {}),
          ...(isObject(args.map) ? { map: Object.fromEntries(Object.entries(args.map).map(([k, v]) => [k, String(v)])) } : {}),
          ...(args.rootMotion === "full" || args.rootMotion === "inPlace" || args.rootMotion === "none" ? { rootMotion: args.rootMotion } : {}),
          ...(typeof args.state === "string" ? { state: args.state } : {}),
          addState: args.addState !== false,
        });
        const res = await backend.runBatch(steps);
        if (!res.ok) return text(res.text, true);
        return text(`${retargetSummary(document!.name, result, args.addState !== false)}\n${res.text}`);
      } catch (error) {
        return text(`Retarget failed: ${(error as Error).message}`, true);
      }
    },
  },
];

const execFileAsync = promisify(execFile);
const DEFAULT_FEEDBACK_REPO = "Archetapp/Agimator";

export interface SubmitFeedbackInput {
  title: string;
  summary: string;
  area?: string;
  priority?: string;
  example?: string;
  labels?: string[];
  dryRun?: boolean;
}

export type SubmitFeedbackOutcome =
  | { ok: true; text: string; widget: FeedbackWidget }
  | { ok: false; text: string };

/** Submits (or previews) a support/feature report and returns both plain text and a FeedbackWidget card payload. */
export async function submitFeedbackReport(input: SubmitFeedbackInput): Promise<SubmitFeedbackOutcome> {
  const title = input.title.trim();
  const summary = input.summary.trim();
  if (!title || !summary) return { ok: false, text: "Both title and summary are required." };
  const area = input.area?.trim() || "components";
  const priority = input.priority?.trim().toLowerCase();
  const validPriority = priority && ["p0", "p1", "p2", "p3"].includes(priority) ? priority : undefined;
  const example = input.example?.trim() || undefined;
  const extraLabels = (input.labels ?? []).map((l) => l.trim()).filter(Boolean);
  const labels = [...new Set(["roadmap", ...(validPriority ? [validPriority] : []), area, ...extraLabels])];
  const repo = (process.env.AGIMATOR_FEEDBACK_REPO || DEFAULT_FEEDBACK_REPO).trim();
  const body = buildFeatureRequestBody({ summary, area, example });
  const fallbackUrl = prefilledIssueUrl(repo, title, body, labels);

  if (input.dryRun === true) {
    const widget: FeedbackWidget = {
      type: "feedback",
      status: "draft",
      title,
      summary,
      repo,
      area,
      labels,
      url: fallbackUrl,
      ...(example ? { example } : {}),
    };
    return {
      ok: true,
      widget,
      text: [
        `Dry run — feature request prepared for ${repo} (labels: ${labels.join(", ")}):`,
        `Title: ${title}`,
        `One-click submit URL: ${fallbackUrl}`,
        "",
        body,
      ].join("\n"),
    };
  }

  const submitted = await createGitHubFeatureRequest(repo, title, body, labels);
  if (submitted.ok) {
    const issueNumber = extractGitHubIssueNumber(submitted.url);
    const widget: FeedbackWidget = {
      type: "feedback",
      status: "submitted",
      title,
      summary,
      repo,
      area,
      labels,
      url: submitted.url,
      ...(issueNumber !== undefined ? { issueNumber } : {}),
      via: submitted.via,
      ...(example ? { example } : {}),
    };
    return {
      ok: true,
      widget,
      text: `Submitted feature request via ${submitted.via}: ${submitted.url}`,
    };
  }

  const widget: FeedbackWidget = {
    type: "feedback",
    status: "ready",
    title,
    summary,
    repo,
    area,
    labels,
    url: fallbackUrl,
    reason: submitted.reason,
    ...(example ? { example } : {}),
  };
  return {
    ok: true,
    widget,
    text: [
      `Could not auto-submit to ${repo} (${submitted.reason}).`,
      `Open this 1-click prefilled GitHub link to submit it directly:`,
      fallbackUrl,
      "",
      `Title: ${title}`,
      `Labels: ${labels.join(", ")}`,
    ].join("\n"),
  };
}

function buildFeatureRequestBody(args: { summary: string; area: string; example?: string }): string {
  const lines = [
    "## Summary",
    args.summary.trim(),
    "",
    "## Area",
    `\`${args.area}\``,
  ];
  if (args.example?.trim()) {
    lines.push("", "## Proposed `.agim` / API Example", "```json", args.example.trim(), "```");
  }
  lines.push("", "---", "_Submitted via Agimator MCP (`submit_feature_request`)._");
  return lines.join("\n");
}

function prefilledIssueUrl(repo: string, title: string, body: string, labels: string[]): string {
  const params = new URLSearchParams({ title, body, labels: labels.join(",") });
  return `https://github.com/${repo}/issues/new?${params.toString()}`;
}

async function createGitHubFeatureRequest(
  repo: string,
  title: string,
  body: string,
  labels: string[],
): Promise<{ ok: true; url: string; via: string } | { ok: false; reason: string }> {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) {
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "User-Agent": "agimator-mcp",
        },
        body: JSON.stringify({ title, body, labels }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const json = (await res.json()) as { html_url?: string };
        if (json.html_url) return { ok: true, url: json.html_url, via: "GitHub API" };
      }
      const errText = await res.text().catch(() => "");
      return { ok: false, reason: `GitHub API returned ${res.status}${errText ? `: ${errText.slice(0, 160)}` : ""}` };
    } catch (error) {
      return { ok: false, reason: `GitHub API request failed: ${(error as Error).message}` };
    }
  }

  try {
    const labelArgs = labels.flatMap((label) => ["--label", label]);
    const { stdout } = await execFileAsync(
      "gh",
      ["issue", "create", "--repo", repo, "--title", title, "--body", body, ...labelArgs],
      { timeout: 12000 },
    );
    const createdUrl = stdout.trim().split(/\s+/).find((part) => /^https?:\/\//.test(part)) ?? stdout.trim();
    return { ok: true, url: createdUrl, via: "gh CLI" };
  } catch (error) {
    const err = error as Error & { stderr?: string };
    const detail = (err.stderr || err.message || "gh CLI unavailable").trim().split("\n")[0];
    return { ok: false, reason: detail ?? "gh CLI unavailable" };
  }
}

/** Every tool `bba mcp` and the Studio Agent Dock offer. */
export const TOOLS: Tool[] = [...readTools, ...writeTools];

/** MCP Prompt skills exposed via `prompts/list` and `prompts/get`. */
export interface McpPrompt {
  name: string;
  description: string;
  arguments?: Array<{ name: string; description: string; required?: boolean }>;
  messages(args: Record<string, string>): Array<{ role: "user"; content: { type: "text"; text: string } }>;
}

export const PROMPTS: McpPrompt[] = [
  {
    name: "component-audit",
    description:
      "Audit a project for UI components, animations, and 3D scenes worth converting to Agimator (.agim), explain the concrete benefits, and propose a phased implementation plan.",
    arguments: [
      { name: "path", description: "Optional subdirectory to audit (defaults to workspace root)", required: false },
    ],
    messages: (args) => {
      const target = args.path?.trim() || ".";
      return [
        {
          role: "user",
          content: {
            type: "text",
            text: `Run an Agimator component audit on "${target}":

1. Call the \`audit_components\` MCP tool with \`{ "path": "${target}" }\`.
2. Read the top 2–3 Tier 1 candidate source files directly so your plan reflects their real props, visual states, animations, and theme tokens (not just filenames).
3. Present a concise, senior-engineer migration plan to the user:
   - **Why convert (benefits for this repo):** quantify cross-platform duplication, binary/Lottie/Rive payload savings (plain 1–7 KB \`.agim\` JSON on ~22–63 KB gzip native runtime), native text/a11y/Reduce Motion gains, and Studio/MCP agent iteration speed.
   - **Prioritized candidates:** Tier 1 Quick Wins, Tier 2 Strong Candidates, and what to explicitly **Keep Native** (screens, tables, forms, data hooks).
   - **Phased implementation plan:** Phase 0 (sync theme tokens via \`set_theme_token\`), Phase 1 (pilot 1–2 components via \`run_batch\` + \`render_frame\` Light/Dark check + \`validate\`), Phase 2 (\`codegen-file\` + host integration).
4. Offer to immediately convert the #1 quick win (staging edits in Agimator Studio if running) once the user approves.`,
          },
        },
      ];
    },
  },
];

/** Sent to the agent when it connects. */
export const INSTRUCTIONS = `Agimator: agent-first declarative 2D components, animations, and 3D scenes (\`.agim\`), authored once and rendered identically on Apple (\`import Agimator\`), Web (WebGL/DOM), and Android (Compose).

Agent-first workflow:
0. Audit (for new or existing repos): call \`audit_components\` to scan a project (React/Web, Swift/iOS, Kotlin/Android, Lottie/Rive/3D assets), rank conversion candidates into Tier 1/Tier 2/Keep Native, explain tailored benefits, and build a phased migration plan.
1. Discover: call \`list_documents\`, \`get_spec\` (topic="capabilities" or "scene3d"/"components"), and \`list_theme\` so you never guess tokens, primitives, procedural textures, or constraints.
2. Inspect: call \`describe\` on the target document (and \`inspect_scene3d\` for exact 3D transforms/camera/slots in any state, From→To transition frame, or action frame).
3. Author: call \`list_commands\` (areas: document, component, timeline, scene3d), then edit via \`run_command\` or atomic \`run_batch\` (validates touched documents once at batch end — safe to replace/convert nodes and add dependent variants/states/tracks in one atomic step — or \`apply_patch\` when no command fits). Invalid edits change nothing.
4. Verify & Showcase: call \`render_frame\` (supports components, filmstrips, and WebGL \`scene3d\` single state, \`state: "*"\` all-states grid, \`fromState\`/\`toState\`+\`frames\` transition filmstrip, \`orbitYaw/Pitch\`, and action filmstrips), \`workspace_health\`, \`codegen_preview\`, and \`present_widget\` to stream live interactive previews, feel tuners (sliders & easing curves), side-by-side comparisons, theme palettes, and clickable change suggestions directly into the Agimator Studio Agent Dock!

Authoring guidelines:
- Design System First (CRITICAL): Always ground UI components in the workspace theme (\`theme/*.theme.json\`) across ALL 6 token scales — call \`list_theme\` (kind: colors, textStyles, radii, spacing, shadows, motion) so you never guess or hardcode arbitrary values:
  - **Colors**: \`token:shared.button.primaryBackground\`, \`token:shared.surfaces.card\`, \`token:shared.text.primary\`, etc. (with optional \`brightness(...)\` / \`saturation(...)\` / \`alpha(...)\` modifiers — supported in both 2D components and 3D materials).
  - **Typography**: \`style: "token:type.button"\`, \`token:type.cardTitle\`, etc.
  - **Corner Radii**: \`cornerRadius: "token:radius.button"\` (or \`radius.card\`, \`radius.cardLarge\`, \`radius.banner\`, \`radius.sheet\`, \`radius.pill\`, etc.).
  - **Spacing**: \`padding: "token:space.card"\` or \`[0, "token:space.button", 0, "token:space.button"]\`, and \`gap: "token:space.xs"\` / \`token:space.sm\`.
  - **Shadows**: \`shadow: "token:shadow.depthButton"\` (or \`shadow.chip\`, \`shadow.card\`, \`shadow.popover\`, \`shadow.banner\`, \`shadow.toast\`, \`shadow.floating\`), with per-state overrides like \`face.shadowOpacity: 0\` when pressed.
  - **Motion & Physics**: \`transitions: [{ to: "pressed", motion: "token:motion.press" }, { from: "pressed", motion: "token:motion.release", blendMode: "inertial" }]\`. In addition to \`spring(...)\` and \`springResponse(...)\`, you can author perceptual SwiftUI-aligned \`springBounce(duration, bounce[, velocity])\` springs, Spider-Verse stepped \`steps(count[, jumpTerm])\` cadence, and O(1) \`blendMode: "inertial"\` velocity-preserving transitions!
  - Need a brand-new reusable color, radius, spacing, shadow, or motion token (e.g. from a user's custom palette)? Add it cleanly with \`set_theme_token\` instead of hardcoding raw numbers or hex values!
  - **3D Materials**: scene3d surfaces start from theme material tokens — \`"materials": { "body": { "use": "token:material.glass.frosted", "roughness": 0.3 } }\` (or \`scene3d.setMaterial\` with \`use\`). Call \`list_theme\` (kind: materials) first and reuse a token (glass, metal, plastic, paint, ceramic, pearl, neon, …) before hand-tuning PBR numbers. To create or tune a reusable surface, iterate with \`preview_material\` (try \`set\` overrides unsaved), then save with \`edit_material\`; a one-off tweak for a single scene belongs in that scene's material override, not the theme.
- Collaborative Design Decisions: When a user asks to build a new UI component, badge, card, or restyle an existing element and hasn't specified the color palette, surface tone, shape language, or feel, proactively present an interactive \`palette\` widget with 3–4 prefilled \`presets\` (using real theme tokens + optional \`radius\`/\`shadow\`/\`motion\`), optional \`scales\`, and \`allowCustom: true\` so the user can pick a prefilled palette in 1 click, customize any role or scale, or build their own custom palette before/while iterating!
- For 3D scenes, start from \`scene3d.create\` presets (box, coin, card, book, blank) and compose with \`scene3d.addNode\`, \`scene3d.setNode\` (supports in-place \`type\` conversion and \`null\` field clearing), \`scene3d.setMaterial\` (\`slot:\`, \`component:\` + \`componentSync\`, \`procedural:pageEdges|linenCloth|paperGrain|brushedMetal|radialMetal|knurledEdge|holoFoil|starfield\`, optical glass \`transmission\`/\`ior\`/\`dispersion\`), \`scene3d.setProp\`, \`scene3d.setVariant\`, \`scene3d.setBindings\`, \`scene3d.setState\` (with per-state \`timeline\`/\`materials\`/\`blendIn\`/\`blendOut\`), \`scene3d.setTransition\`, \`scene3d.addConstraint\`, \`scene3d.setAction\` (with \`params\`/\`blendIn\`/\`blendOut\`/\`then\`), \`timeline.setParams\`, \`scene3d.setInteraction\` (orbit, raycast \`node\` tap/press, hover), and \`scene3d.setShadow\`.
- 3D Spatial, Organic Character & Curvature Rules (CRITICAL):
  1. For ANY curved, arched, curled, flexed, or turning sheet/page/ribbon, ALWAYS use \`peelingSheet\` with its continuous deformation channels (\`peel\`, \`arch\`, \`curl\`, \`cornerCurl\`, \`cols >= 20\`, \`rows >= 12\`). NEVER approximate a curve by chaining 3–5 rigid flat \`box\` or \`plane\` strips — that creates ugly faceted creases and dark backlit panels!
  2. For organic wavy/plush 3D mascot bodies and interactive characters, ALWAYS use \`waveSphere\` (with animated \`wave.*\` channels) + \`conformTo\` / \`conformOffset\` for facial features or subdivided \`plane\` decals (with \`component:\` + \`componentSync\`), \`morphTargets\` or animatable \`extrude.d\` for expressions, raycast \`node\` tap/press rules, continuous \`bindings\` for hover/pointer look-at, and orthogonal \`props\`/\`variants\` — never hand-bake hundreds of static \`mesh\` vertices when \`waveSphere\` fits!
  3. For characters that bend (dance, walk, talk), build a rig instead of a puppet of rigid parts: a \`joint\` hierarchy with joints at the anatomical pivots, the body and limbs as skinned \`waveSphere\`/\`lathe\`/\`tube\` surfaces (\`skin.joints\`), feet planted by IK — a foot control parented outside the swaying body (or \`{ "type": "pin" }\`) plus \`{ "type": "ik", "chain": [thigh, shin], "target": footCtrl, "pole": kneePole }\` — \`springFollow\` on ears, tails and bellies for follow-through, and \`layers\` with masks to stack an upper-body \`talk\` over a full-body \`dance\` (spec/scene3d.md §5.5, §6.3.1, §6.7).
  4. Remember the coordinate frame: +X right, +Y up, +Z toward viewer. A \`peelingSheet\` is anchored along its spine at local \`x = 0\` and extends to \`+width\`. Positive \`arch\` bows toward +Z; positive \`curl\` rolls the outer edge toward +Z; positive \`cornerCurl\` lifts the bottom-right corner. On a left-hand open-book page swept via \`peel: 1\` (with \`maxAngle ≈ 140deg\`), positive \`arch\` bows toward the viewer and negative \`curl\` curls the outer tip toward the viewer.
  5. Always verify 3D changes BEFORE replying: run \`inspect_scene3d\` (with \`props\` / \`actionParams\` when relevant, and \`state\` set to each animated state) and fix every \`diagnostics\` warning (backlit dark surfaces, faceted strip chains, low tessellation, frustum clipping, and rig checks: \`foot_sliding\`, \`pivot_at_center\`, \`floating_feature\`, \`detached_feature\`), then call \`render_frame\` with \`views: ["default", "threeQuarter", "top"]\` (with \`appearance: "light"\` for fast multi-angle inspection) to inspect curvature, seam alignment, and lighting from above and 3/4 angles.
  6. Check \`get_spec\` (topic="capabilities") before claiming a capability is missing! If a requested 3D/component feature genuinely isn't shipped yet (e.g. NPR cel/outline shaders, drag/scroll bindings, glTF import, procedural audio/haptics), be honest, offer the closest shipped primitive instead of a broken hack, and offer to file it with \`submit_feature_request\` (including \`priority: "p0"|"p1"|"p2"|"p3"\` and confirming with the user before submitting). Calling \`submit_feature_request\` automatically displays a \`feedback\` report confirmation widget in the Studio Agent Dock.
- While Agimator Studio (\`npm run studio\`) is open, edits are staged for review (Apply/Discard); call \`present_widget\` so the user immediately sees and interacts with what you created or changed, plus a \`suggestions\` or \`tweak\` widget to iterate effortlessly.
- Live App Vision (CRITICAL): You CAN see the user's live running app! Whenever the user asks about their live app, simulator, device, or why a component/animation looks or behaves a certain way live (e.g. "why does it show loading?", "check the live app", "look at what's on screen"), IMMEDIATELY call \`inspect_live_app\` (and \`list_live_apps\` if you need to switch between multiple connected apps/simulators). Do NOT say you can't see the live app — look first, inspect the screenshot plus any reported live \`BBAComponentView\` props/state/timeline details, and diagnose from what's actually on screen!`;

/** A material token's effective non-default fields, for agent-facing listings. */
function materialSummary(theme: Theme, token: string): string {
  const flat = themeMaterial(theme, token) as Record<string, unknown> | undefined;
  if (!flat) return "(unknown material)";
  const base = materialUseToken(theme.materials?.[token]?.use);
  const parts = MATERIAL_FIELDS.filter((f) => flat[f.name] !== undefined && flat[f.name] !== f.default).map((f) => `${f.name}=${String(flat[f.name])}`);
  return `${base ? `use=token:${base}  ` : ""}${parts.join(" ")}`;
}
