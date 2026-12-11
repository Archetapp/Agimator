/**
 * The agent reference both Studio agent harnesses share: the MCP tools (tools/bba/mcp-tools.ts) and the in-browser
 * agent (studio/app/browser-agent.ts). Browser-safe: no Node imports.
 *
 * - CAPABILITIES_CHEATSHEET: what Agimator can do, shipped vs planned, with copy-ready examples (section 8) that
 *   web/test/agent-reference.test.ts checks against the validator, so they can't drift from the format.
 * - readSpecTopic: one spec document, its outline, or just the sections an agent asks for, so a long spec never
 *   arrives truncated by an agent CLI's tool-output limit.
 */

/** A copy-ready example: a complete, valid document, of which the cheat sheet prints the `show` paths. */
export interface AgentExample {
  title: string;
  /** Where the spec explains it, e.g. "scene3d §6.3.1". */
  spec: string;
  /** Notes printed above the snippet. */
  notes: string[];
  document: Record<string, unknown>;
  /** Dot paths into `document` to print, e.g. "scene3d.constraints". */
  show: string[];
}

const RIG_TIMELINES = {
  dance: {
    duration: 60,
    tracks: [
      { target: "bodyCtrl", prop: "translateX", keys: [[0, 0, "easeInOut"], [15, 0.12, "easeInOut"], [45, -0.12, "easeInOut"], [60, 0]] },
      { target: "spine", prop: "rotateZ", keys: [[0, 0, "easeInOut"], [15, 0.2, "easeInOut"], [45, -0.2, "easeInOut"], [60, 0]] },
    ],
  },
  talk: {
    duration: 30,
    tracks: [{ target: "neck", prop: "rotateY", keys: [[0, 0, "easeInOut"], [10, 0.3, "easeInOut"], [20, -0.3, "easeInOut"], [30, 0]] }],
  },
};

const joint = (name: string, position: number[], children: unknown[] = [], extra: Record<string, unknown> = {}) => ({
  name,
  type: "joint",
  position,
  ...extra,
  ...(children.length ? { children } : {}),
});

/** The examples section 8 of the cheat sheet prints, each a document the validator accepts. */
export const AGENT_EXAMPLES: AgentExample[] = [
  {
    title: "Character rig: joints, a skinned body, planted feet (pin + two-bone ik with a knee pole), a springy ear, and an upper-body layer",
    spec: "scene3d §5.5, §6.3.1, §6.7",
    notes: [
      "`ik.chain` is exactly two joint names [upper, lower] (thigh, shin). `target` and `pole` must sit OUTSIDE the chain: parent the foot control beside the legs (here under bodyCtrl, or at the rig root), never inside thighL/shinL.",
      "`pin` holds a node's head where it is in the bind pose (or at `position`), on `axes` (default \"xyz\"); aim an `ik` at a pinned control to keep a foot planted while the body sways.",
      "`springFollow` takes `node` plus optional stiffness (180), damping (12), mass (1), mode (\"rotate\" | \"translate\"), tip, maxAngle (1 rad), maxDistance (0.25), weight.",
      "A layer's `mask` lists every node it drives (descendants are not included); `mode` is \"override\" (default) or \"additive\"; optional `whenState`. There are no other fields (no `enabled`, `bendDirection`, `stretch`, `to`).",
    ],
    document: {
      bba: 0,
      name: "rigExample",
      fps: 60,
      timelines: RIG_TIMELINES,
      scene3d: {
        camera: { position: [0, 1.2, 5], lookAt: [0, 1, 0], fov: 35 },
        lights: [{ type: "ambient", intensity: 400 }, { type: "directional", intensity: 1000, rotation: [-0.6, 0.4, 0] }],
        materials: { skin: { color: "#E8B48A", roughness: 0.6 } },
        nodes: [
          {
            name: "rig",
            type: "group",
            children: [
              {
                name: "bodyCtrl",
                type: "group",
                children: [
                  joint("hips", [0, 1, 0], [
                    joint("spine", [0, 0.3, 0], [
                      joint("neck", [0, 0.4, 0], [joint("earL", [-0.2, 0.25, 0], [], { length: 0.2 })], { length: 0.3 }),
                    ]),
                    joint("thighL", [-0.18, -0.05, 0], [joint("shinL", [0, -0.45, 0], [joint("footL", [0, -0.45, 0])])]),
                  ]),
                  { name: "footLCtrl", type: "group", position: [-0.18, 0.05, 0] },
                  { name: "kneeLPole", type: "group", position: [-0.18, 0.5, 1.2] },
                ],
              },
              { name: "body", type: "sphere", radius: 0.45, position: [0, 1.35, 0], skin: { joints: ["hips", "spine", "neck"] }, materials: ["skin"] },
              {
                name: "legL",
                type: "tube",
                path: [[-0.18, 0.95, 0], [-0.18, 0.5, 0], [-0.18, 0.05, 0]],
                tubeRadius: 0.08,
                skin: { joints: ["thighL", "shinL"], influences: 2 },
                materials: ["skin"],
              },
            ],
          },
        ],
        initialState: "stand",
        states: { stand: { timeline: "dance" } },
        constraints: [
          { type: "pin", node: "footLCtrl" },
          { type: "ik", chain: ["thighL", "shinL"], target: "footLCtrl", pole: "kneeLPole" },
          { type: "springFollow", node: "earL", stiffness: 120, damping: 8, maxAngle: 0.8 },
        ],
        layers: [{ name: "upper", mask: ["spine", "neck"], timeline: "talk", weight: 0.75 }],
      },
    },
    show: ["scene3d.constraints", "scene3d.layers", "scene3d.nodes"],
  },
  {
    title: "Fur: a plush coat from a theme preset with overrides, a breeze, and a tone mapping",
    spec: "scene3d §4 (fur fields), §4.1 Fur, §3.4 (wind)",
    notes: [
      "Start fur from a theme material (`list_theme` kind \"materials\": material.toy.teddy, material.toy.plush, material.fabric.velvet, …) and override only what differs. Fur needs an opaque material.",
      "`fur` is the pile length in scene units; `furDensity` strands per unit (lower = coarser, more visible strands); `furComb`, `furCurl`, `furStrands`, `furClump`, `furStiffness` are 0..1; `furSeam` ≥ 0 (0 turns the seam shortening off).",
      "`wind` is scene-level: { direction: [x, y, z], strength, gust }.",
    ],
    document: {
      bba: 0,
      name: "furExample",
      fps: 60,
      scene3d: {
        camera: { position: [0, 0, 4], lookAt: [0, 0, 0], fov: 35 },
        lights: [{ type: "ambient", intensity: 400 }, { type: "directional", intensity: 1000, rotation: [-0.6, 0.4, 0] }],
        toneMapping: "pbrNeutral",
        wind: { direction: [1, 0, 0], strength: 0.4, gust: 0.5 },
        materials: {
          coat: { use: "token:material.toy.teddy", color: "#7A4E2D", fur: 0.06, furDensity: 50, furComb: 0.6, furCurl: 0.4, furStrands: 0.5, furSeam: 0.3 },
        },
        nodes: [{ name: "bear", type: "sphere", radius: 0.8, segments: 64, materials: ["coat"] }],
      },
    },
    show: ["scene3d.materials", "scene3d.wind", "scene3d.toneMapping"],
  },
];

function pick(document: Record<string, unknown>, path: string): unknown {
  let value: unknown = document;
  for (const key of path.split(".")) value = (value as Record<string, unknown> | undefined)?.[key];
  return value;
}

/** One example as cheat-sheet text: notes, then each shown path as compact JSON (one array item per line). */
export function formatAgentExample(example: AgentExample): string {
  const lines = [`- **${example.title}** (spec ${example.spec}):`, ...example.notes.map((note) => `  - ${note}`)];
  for (const path of example.show) {
    const value = pick(example.document, path);
    const key = path.split(".").pop()!;
    const body = Array.isArray(value)
      ? `[\n${value.map((item) => `    ${JSON.stringify(item)}`).join(",\n")}\n  ]`
      : JSON.stringify(value);
    lines.push(`  "${key}": ${body}`);
  }
  return lines.join("\n");
}

export const CAPABILITIES_CHEATSHEET = `Agimator (.agim) Capabilities (Agent Reference)

1. Document Kinds & 2D Component Features
- component: Interactive 2D/2.5D UI parts (group, rect, ellipse, path, text, image), state machine, orthogonal props/variants, extrude/tiltX/tiltY solids, and component timelines.
  - Path parts support SVG path data (\`d\` + \`viewBox\`) with automatic cubic Bézier morphing across states, transitions, and timelines, plus procedural harmonic \`wave\` contours (\`wave.lobes/amplitude/phase/secondaryLobes/secondaryAmplitude/secondaryPhase\`).
  - Interactive features: per-state looping \`states.<name>.timeline\` (\`blendIn\`/\`blendOut\`), declarative \`triggers\` (\`on\`, \`play\`, \`params\`, \`blendIn\`/\`blendOut\`, \`then: "resumeStateTimeline" | "stop"\`), continuous \`bindings\` over \`pointerX\`/\`pointerY\`/\`hovered\`/\`pressed\`/props with closed-form \`spring\`, and O(1) inertial transition blending (\`blendMode: "inertial"\`).
- animation: Keyframe/spring timelines targeting host views or 2D nodes (with optional timeline-local \`params\`).
- scene3d: Declarative 3D scene graph inside an .agim document (\`scene3d\` key), rendered in WebGL (the reference), Apple SceneKit (\`import Agimator\`), and Android (OpenGL ES or Compose Canvas). Which platform renders which feature: \`get_spec\` topic \`capabilities\`, section \`"platform support"\`.

2. Scene3D Geometry, Sculpted Shapes & Deformers (scene3d.nodes[].type)
- Use MCP \`perf\` with a document name and state for scene3d phase timing and rebuild counters. For file fixtures or a Git baseline use \`agimator perf <doc> --state <name> --against <git-ref>\`. Timings are median and p95 milliseconds.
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
- PBR properties: roughness (0..1), metalness (0..1), emissive + emissiveIntensity, opacity (< 1 enables translucent pass), clearcoat (0..1), iridescence (0..1), sheen (0..1) + sheenColor + sheenRoughness (fuzz: velvet, felt, plush), fur (pile length in scene units) + furDensity (strands per unit; a real strand coat with depth and a fuzzy silhouette: plush, teddy fur, felt, velvet pile) + furClump (0..1 tufts) + furStiffness (0..1; low = floppy coat that sags, trails motion and swings when the node stops) + furDamping (0..1 settle speed) + furFlow (0..1 groomed lean) + furFlowRotation (radians) + furComb (0..1 lies down like plush) + furSeam (pile lengths a strand looks ahead to shorten where it would run into a piece lying over the skin; default 1, 0 = off) + furCurl (0..1) + furStrands (0..1 outline wisps), anisotropy (0..1) + anisotropyRotation (radians; brushed metal, satin, hair), transmission (0..1 optical glass refraction), ior (1.0..2.5), thickness, dispersion (>= 0 chromatic prism rainbow caustics), attenuationColor + attenuationDistance, wrap, doubleSided.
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
- \`constraints\`: channel constraints \`clamp\`, \`followMin\`, \`visibility\`, \`drive\`, \`driveCamera\`, and rig constraints \`ik\`, \`pin\`, \`springFollow\` (exact fields in section 8 below and spec scene3d §6.3.1). Top-level \`layers\` stack masked looping timelines (§6.7).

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

6. Easings & Inertial Blending (easings on every runtime; inertial blending plays on the web only so far)
- Standard: \`linear\`, \`hold\`, \`ease\`, \`easeIn\`, \`easeOut\`, \`easeInOut\`, \`quadIn\`, \`quadOut\`, \`cubic(x1,y1,x2,y2)\`
- Springs: \`spring(damping[,velocity])\`, \`springResponse(response,dampingFraction)\`, \`springBounce(duration,bounce[,velocity])\` (SwiftUI-aligned perceptual duration in seconds & bounce in [-1, 1])
- Stepped cadence: \`steps(count[,jumpTerm])\` (\`jump-end\` | \`jump-start\` | \`jump-none\` | \`jump-both\` | \`start\` | \`end\` — ideal for animated-on-2s/4s motion)
- Inertial blending: \`blendMode: "inertial"\` on component transitions preserves velocity smoothly across rapid mid-flight interruptions in O(1) time.

7. Roadmap Status & Platform Support
- What has shipped, what is planned, and which platforms render each feature live in docs/CAPABILITIES.md (also agimator.com/docs/capabilities): \`get_spec\` with \`topic: "capabilities"\` and \`section: "platform support"\` or \`section: "roadmap"\`. Shipped highlights: rigs (\`joint\`, \`skin\`, \`ik\`, \`pin\`, \`springFollow\`, \`layers\`), fur motion with \`scene3d.wind\`, glTF import/export/retargeting, trim paths and goo, OKLab/OKLCH and tone mapping. If a feature is planned rather than shipped, say so, offer the closest shipped primitive, and offer \`submit_feature_request\` with \`priority: p0..p3\`.

8. Copy-Ready Examples (checked against the validator; copy field names exactly, never invent fields)
${AGENT_EXAMPLES.map(formatAgentExample).join("\n\n")}

9. Reading the Spec
- \`get_spec\` with \`topic: "scene3d" | "components" | "format" | "bundle" | "schema"\` and no \`section\` returns the document's outline when it is long; then ask for a \`section\` by number (\`"6.3.1"\`) or words (\`"rig constraints"\`, \`"layers"\`, \`"fur"\`). For \`schema\`, a section is a definition name (\`"scene3dNode"\`). Read the section before writing a feature you haven't used, and read the one a validation error names before retrying.
- \`get_spec\` with \`topic: "capabilities"\` and a \`section\` reads docs/CAPABILITIES.md, the page people read too: \`"platform support"\`, \`"agent capabilities"\`, \`"roadmap"\`, \`"tooling"\`, or \`"all"\`.`;

/** The capabilities page (people and agents; agimator.com/docs/capabilities): `get_spec` topic `capabilities` with a `section`. */
export const CAPABILITIES_PAGE = "docs/CAPABILITIES.md";

/** Spec topics `get_spec` serves, and their files. */
export const SPEC_TOPIC_FILES = {
  scene3d: "spec/scene3d.md",
  components: "spec/components.md",
  format: "spec/format.md",
  bundle: "spec/bundle.md",
  schema: "spec/bba.schema.json",
} as const;
export type SpecTopic = keyof typeof SPEC_TOPIC_FILES;

/** What `get_spec` reads: every spec topic's file, plus the capabilities page under `capabilities`. */
export const SPEC_SOURCE_FILES = { capabilities: CAPABILITIES_PAGE, ...SPEC_TOPIC_FILES } as const;
export type SpecSource = keyof typeof SPEC_SOURCE_FILES;
export type SpecTexts = Partial<Record<SpecSource, string>>;

/** Documents longer than this answer with their outline unless a section (or "all") is asked for. */
export const SPEC_WHOLE_LIMIT = 24_000;

interface Heading {
  level: number;
  title: string;
  start: number;
  end: number;
}

function headings(markdown: string): Heading[] {
  const lines = markdown.split("\n");
  const out: Heading[] = [];
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) return;
    const m = /^(#{1,6})\s+(.*)$/.exec(line);
    if (m) out.push({ level: m[1]!.length, title: m[2]!.trim(), start: i, end: lines.length });
  });
  for (let i = 0; i < out.length; i++) {
    const h = out[i]!;
    const next = out.slice(i + 1).find((o) => o.level <= h.level);
    h.end = next ? next.start : lines.length;
  }
  return out;
}

/** A markdown document's outline: every heading, indented by level, with its section's length in lines. */
export function specOutline(markdown: string): string {
  return headings(markdown)
    .map((h) => `${"  ".repeat(Math.max(0, h.level - 1))}${h.title} (${h.end - h.start} lines)`)
    .join("\n");
}

/**
 * The sections of a markdown document matching `query`: a section number ("6.3.1" matches the heading that starts
 * with it) or words, all of which must appear in the heading (case-insensitive). Each match runs to the next heading
 * of the same or a higher level, so it includes its subsections. When no heading matches words, the deepest sections
 * whose text mentions them all match instead, most mentions first. At most `limit` matches are returned.
 */
export function specSections(markdown: string, query: string, limit = 2): { text: string; matched: string[] } {
  const lines = markdown.split("\n");
  const q = query.trim().toLowerCase();
  const all = headings(markdown);
  const numbered = /^\d+(\.\d+)*\.?$/.test(q);
  const words = q.split(/\s+/).filter(Boolean);
  const hits = all.filter((h) => {
    const title = h.title.toLowerCase().replace(/`/g, "");
    if (numbered) return new RegExp(`^${q.replace(/\.$/, "").replace(/\./g, "\\.")}(\\.|\\s)`).test(title);
    return words.every((w) => title.includes(w.replace(/`/g, "")));
  });
  // No heading names it (fur is documented in bullets inside §4.1): fall back to the deepest sections whose text
  // mentions every word, most mentions first.
  if (hits.length === 0 && !numbered && words.length > 0) {
    const count = (h: Heading) => {
      const body = lines.slice(h.start, h.end).join("\n").toLowerCase();
      if (!words.every((w) => body.includes(w))) return 0;
      return words.reduce((n, w) => n + body.split(w).length - 1, 0);
    };
    const leaves = all.filter((h) => !all.some((o) => o !== h && o.start > h.start && o.start < h.end));
    hits.push(...leaves.map((h) => ({ h, n: count(h) })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n).map((x) => x.h));
  }
  // Drop a match nested inside an earlier one: its text is already there.
  const kept: Heading[] = [];
  for (const h of hits) if (!kept.some((k) => h.start >= k.start && h.end <= k.end)) kept.push(h);
  const chosen = kept.slice(0, limit);
  return {
    text: chosen.map((h) => lines.slice(h.start, h.end).join("\n").trimEnd()).join("\n\n"),
    matched: kept.map((h) => h.title),
  };
}

/** The capabilities answer with no section: the cheat sheet, then where the capabilities page is and its outline. */
function capabilitiesAnswer(page: string | undefined): string {
  if (page === undefined) return CAPABILITIES_CHEATSHEET;
  return `${CAPABILITIES_CHEATSHEET}\n\n---\n\n${CAPABILITIES_PAGE} (agimator.com/docs/capabilities) lists platform support, every agent tool and the roadmap. Call get_spec with topic "capabilities" and a \`section\` from its outline (or "all"):\n\n${specOutline(page)}`;
}

/**
 * What `get_spec` answers: the capabilities cheat sheet (with the capabilities page's outline), or a section of that
 * page; or a spec document (`texts[topic]`) whole when short or
 * when `section` is "all"; its outline when long and no section is asked for; or the asked-for sections.
 */
export function readSpecTopic(texts: SpecTexts, topic: string, section?: string): { text: string; isError: boolean } {
  if (topic === "capabilities") {
    const page = texts.capabilities;
    const want = section?.trim() ?? "";
    if (!want || page === undefined) return { text: capabilitiesAnswer(page), isError: false };
    if (want.toLowerCase() === "all") return { text: page, isError: false };
    const { text, matched } = specSections(page, want);
    if (!text) return { text: `No section of ${CAPABILITIES_PAGE} matches "${want}". Its outline:\n\n${specOutline(page)}`, isError: true };
    const more = matched.length > 2 ? `\n\n(${matched.length - 2} more sections match: ${matched.slice(2).join("; ")})` : "";
    return { text: text + more, isError: false };
  }
  if (!(topic in SPEC_TOPIC_FILES)) return { text: `Unknown spec topic "${topic}". Topics: capabilities, ${Object.keys(SPEC_TOPIC_FILES).join(", ")}.`, isError: true };
  const source = texts[topic as SpecTopic];
  if (source === undefined) return { text: `Spec file not found: ${SPEC_TOPIC_FILES[topic as SpecTopic]}`, isError: true };
  const want = section?.trim() ?? "";
  if (topic === "schema") return readSchema(source, want);
  if (want.toLowerCase() === "all" || (!want && source.length <= SPEC_WHOLE_LIMIT)) return { text: source, isError: false };
  if (!want) {
    return {
      text: `${SPEC_TOPIC_FILES[topic as SpecTopic]} is long (${source.length} characters), so here is its outline. Call get_spec again with this topic and a \`section\`: a number ("6.3.1") or words from a heading ("rig constraints"). \`section: "all"\` returns the whole file.\n\n${specOutline(source)}`,
      isError: false,
    };
  }
  const { text, matched } = specSections(source, want);
  if (!text) return { text: `No section of ${SPEC_TOPIC_FILES[topic as SpecTopic]} matches "${want}". Its outline:\n\n${specOutline(source)}`, isError: true };
  const more = matched.length > 2 ? `\n\n(${matched.length - 2} more sections match: ${matched.slice(2).join("; ")})` : "";
  return { text: text + more, isError: false };
}

function readSchema(source: string, want: string): { text: string; isError: boolean } {
  if (want.toLowerCase() === "all") return { text: source, isError: false };
  let schema: { $defs?: Record<string, unknown>; properties?: Record<string, unknown> };
  try {
    schema = JSON.parse(source);
  } catch {
    return { text: source, isError: false };
  }
  const defs = schema.$defs ?? {};
  if (!want) {
    return {
      text: `spec/bba.schema.json: top-level properties ${Object.keys(schema.properties ?? {}).join(", ")}. Definitions (ask for one with \`section\`, or "all" for the whole schema): ${Object.keys(defs).join(", ")}.`,
      isError: false,
    };
  }
  const exact = Object.keys(defs).find((k) => k.toLowerCase() === want.toLowerCase());
  const keys = exact ? [exact] : Object.keys(defs).filter((k) => k.toLowerCase().includes(want.toLowerCase()));
  if (keys.length === 0) return { text: `No schema definition matches "${want}". Definitions: ${Object.keys(defs).join(", ")}.`, isError: true };
  return { text: keys.map((k) => `"${k}": ${JSON.stringify(defs[k], null, 2)}`).join("\n\n"), isError: false };
}
