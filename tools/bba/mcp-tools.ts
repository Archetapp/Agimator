import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { auditProjectComponents, formatAuditReport } from "./component-audit.js";
import {
  analyzeScene3DPose,
  checkDocument,
  checkTheme,
  evaluateScene3DActionFrame,
  evaluateScene3DState,
  evaluateScene3DTransition,
  findScene3DTransition,
  parseHexColor,
  prepareScene3D,
  prepareTimeline,
  sampleTimeline,
  themeColor,
  themeColorResolver,
  type RGBA,
  type Scene3DDebugMode,
} from "../../web/src/index.js";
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

1. Document Kinds
- component: Interactive 2D/2.5D UI parts (group, rect, ellipse, path, text, image), state machine, variants, extrude/tiltX/tiltY solids, and component timelines.
- animation: Keyframe/spring timelines targeting host views or 2D nodes.
- scene3d: Declarative 3D scene graph inside an .agim document (\`scene3d\` key), rendered identically in WebGL, Apple SceneKit (\`import Agimator\`), and Android Compose Canvas.

2. Scene3D Geometry & Sculpted Shapes (scene3d.nodes[].type)
- group: transform container with children
- box: width, height, depth, chamferRadius? (renders smooth rounded bevel edges); materials [front, right, back, left, top, bottom] (or 1 material for all faces)
- roundedBoard: width, height, depth, spineRadius, outerRadius, chamferRadius?; materials [front, back, side]
- plane: width, height; materials [front] (rigid flat quad — NEVER chain multiple planes/boxes to approximate a curved page!)
- cylinder: radius, height, chamferRadius? (beveled top/bottom rims), segments? (default 72 for silky-smooth silhouettes), flatShading?; materials [side, top, bottom] or [all]
- sphere: radius, segments? (default 48), flatShading?; materials [surface]
- torus: radius (major ring radius in XZ around Y), tubeRadius, segments? (default 64), tubeSegments? (default 28), flatShading?; materials [surface] — great for raised bezels, coin rims, halos, rings
- lathe: profile (2D [[radius, y], ...] points revolved around Y), segments? (default 64), flatShading? (default false); materials [surface].
  - High segments (64–72) + smooth shading: sculpted coins with raised beveled lips & recessed dishes (zero z-fighting!), trophies, goblets, domes, chess pieces.
  - Low segments (6–12) + flatShading: true: sparkling brilliant-cut gems, diamonds, rubies, crystals (e.g. culet -> girdle -> crown -> table profile!).
- extrude: points (2D [[x, y], ...] closed polygon) OR SVG path string d ("M, L, H, V, C, S, Q, T, Z" for silky curved hearts, shields, crowns, lightning bolts, logos, gems), depth, chamferRadius? (beveled front/back edges), flatShading?; materials [front, back, side]
- tube: path (3D [[x, y, z], ...] Catmull-Rom spline control points), tubeRadius? (default 0.06), segments? (48), tubeSegments? (20), closed? (boolean), flatShading?; materials [surface] — great for ribbons, handles, neon arcs, halos, swooshes
- sparkle: camera-facing additive 4-point twinkling star glint (size, phase, speed); materials [colorMat] — attach to gem corners, coin rims, or magic cores
- mesh: arbitrary custom 3D polyhedron with vertices ([[x, y, z], ...]), faces ([[i0, i1, i2, ...], ...], triangles or n-gons), flatShading? (default true); materials [surface] — build any custom multi-faceted gem, crystal, crown, or sculpture!
- peelingSheet: spine-pinned deformable curved surface (anchored along local x = 0, extending along +X to width).
  - Geometry fields: width, height, outerRadius?, cols? (default 22; keep >= 20 for smooth curls), rows? (default 14), maxAngle? (default "140deg"), curlBoost? (default 0.58).
  - Materials: [front, back].
  - Stateful deformation channels (supported on base node, in states.*.nodes.*, interpolated during transitions, and drivable by constraints):
    - peel (0..1): sweep progress from right stack (0) across to left stack (1) with smooth curl arc.
    - arch (scene units): spine-to-edge dome bow along local +Z (e.g. 0.10–0.16 gives natural open-book gutter curve; stays pinned at spine x=0 and settles at outer edge x=width).
    - curl (radians or deg, e.g. "28deg"): rolls the outer +X edge smoothly toward +Z (positive) or -Z (negative) while preserving arc length.
    - cornerCurl (radians or deg, e.g. "45deg"): lifts/dog-ears the bottom-right corner smoothly.
  - Works in static Pose states, Transitions, AND one-shot Actions. Multiple peelingSheets can curl simultaneously (e.g. curved leftPage + rightPage spreads, or 5 sequential flipping pages with blendTrack: "x-leaf1".."x-leaf5" animating peel from 0 in front to 1 in opened — closing transitions automatically reverse curl direction so tips trail naturally!).
  - Left-page orientation tip: a sheet resting on the left via peel=1 (with maxAngle ≈ "140deg") bows toward the viewer with positive arch (e.g. 0.11) and curls its outer tip toward the viewer with negative curl (e.g. -0.16).

3. Material Colors, PBR & Environments
- Environments (scene3d.environment via scene3d.setEnvironment): "studio" (default), "warmJewelry" (golden champagne reflections for coins/gems), "dramaticDark" (moody rim-lit showcase), "softPastel".
- Colors: "#rrggbb", "#rrggbbaa", "token:<themeToken>", "slot:<slotName>"
- Textures (all tintable procedurals multiply with material.color!):
  - "slot:<slotName>" — host-supplied runtime image (e.g. book cover, card art)
  - "component:<componentDocName>" — renders a BrainblastAnimator 2D component directly into a PBR texture
  - "procedural:pageEdges" — cream stacked paper edge stripes
  - "procedural:linenCloth" — woven bookcloth grain (tints with color)
  - "procedural:paperGrain" — subtle paper fibers (tints with color)
  - "procedural:brushedMetal" — linear brushed metallic grain (tints with color)
  - "procedural:radialMetal" — concentric spin-brushed metal rings + sunburst sheen (ideal for coin faces & discs; tints with color)
  - "procedural:knurledEdge" — fine reeded/milled grooves (ideal for coin edges; tints with color)
  - "procedural:holoFoil" — micro-prism foil grain (pair with iridescence: 0.7 for holographic cards/badges!)
  - "procedural:starfield" — dark obsidian galaxy constellation (ideal as scene3d.backdrop for dispersive glass!)
- PBR properties: roughness (0..1), metalness (0..1), emissive + emissiveIntensity (inner glow for gems/cores/screens), opacity (< 1 enables depth-sorted translucent crystal/glass pass!), clearcoat (0..1 glossy lacquer coat), iridescence (0..1 view-angle rainbow foil sheen), transmission (0..1 optical glass refraction!), ior (1.0..2.5, e.g. 2.0 flint glass), thickness (volume thickness), dispersion (>= 0 chromatic prism rainbow caustics, e.g. 12..24), attenuationColor + attenuationDistance (Beer-Lambert absorption), wrap, doubleSided
- Top-level scene3d.backdrop ("slot:<name>", "component:<name>", or "procedural:starfield") provides a transmission-only refraction backdrop while keeping the canvas alpha-transparent.
- Extrude supports compound SVG d paths with evenodd holes, A/a arcs, holes, bevelSegments, curveSegments, center, and flipY.

4. Scene3D States, Transitions, Actions, Idle & Constraints
- states[name].nodes[nodeName]: { translateX?, translateY?, translateZ?, rotateX?, rotateY?, rotateZ?, scaleX?, scaleY?, scaleZ?, peel?, arch?, curl?, cornerCurl?, visible? }
- transitions: [{ from, to, timeline, target? }] (use "*" wildcard; node.blendTrack defaults to "x-pose")
- actions[name]: { timeline, sheetNode?, target?, progressProp?, forward?, rockNode?, rockXProp?, rockYProp?, requireState? } — sheetNode is optional! Any track in timeline targeting a 3D node name (e.g. target: "coin", props rotateY, translateY, scaleX/Y/Z) automatically animates as a one-shot action on tap/trigger.
- idle (scene3d.setIdle): { timeline, speed?, whenState? } — loops node-targeted tracks (gentle float, slow showcase sway, pulse) automatically on top of resting poses!
- constraints (evaluated deterministically after pose interpolation; work on all numeric channels including peel/arch/curl/cornerCurl):
  - clamp: { type: "clamp", node, prop, min?, max? }
  - followMin: { type: "followMin", node, prop, sourceNode, sourceProp, offset?, max? }
  - visibility: { type: "visibility", node, sourceNode, sourceProp, absGreaterThan?, absLessThan? }
  - drive: { type: "drive", node, prop, sourceNode, sourceProp, inputAbsMax, from, to }
  - driveCamera: { type: "driveCamera", sourceNode, sourceProp, inputAbsMax, fromPosition, toPosition }

5. Scene3D Interaction, Flight & Shadow
- interaction: { orbit?: { target, yawSensitivity?, pitchSensitivity?, minPitch?, maxPitch?, maxOrbitPitch? }, tap?: [{ whenState?, minX?, maxX?, transitionTo?, action?, emit? }] }
- flight: { timeline, target?, progressProp?, baseStageSize?, stageWidthScale?, stageHeightScale?, openDelayMs? }
- shadow: { enabled, opacity, radius, offsetY, liftScale }
- Presets via scene3d.create: "box", "coin", "card", "book", "blank"

6. Easings
- linear, hold, ease, easeIn, easeOut, easeInOut, quadIn, quadOut, cubic(x1,y1,x2,y2), spring(damping[,velocity]), springResponse(response,dampingFraction)`;

const readTools: Tool[] = [
  {
    name: "list_documents",
    description: "Lists every component, 2D animation, and scene3d document in the BrainblastAnimator workspace with its one-line description. Start here.",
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
    description: "Reads BrainblastAnimator's capabilities cheat sheet or official spec/schema docs so you never guess syntax, primitives, procedural textures, constraints, or easings.",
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
    description: "Lists available theme color tokens (Light and Dark hex), text styles, corner radii, spacing, shadows, and motion presets in the workspace. Use this before referencing token:<name> so you never guess a token.",
    inputSchema: schema({
      filter: { type: "string", description: "Optional case-insensitive substring filter, e.g. 'button' or 'surface'" },
      kind: { type: "string", enum: ["colors", "textStyles", "radii", "spacing", "shadows", "motion", "all"], description: "Default: all" },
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
      return text(lines.join("\n"));
    },
  },
  {
    name: "inspect_scene3d",
    description: "Evaluates a scene3d document with the real 3D math engine and returns exact computed node transforms, sheet deformation channels (peel/arch/curl/cornerCurl), world-space bounding boxes, camera framing coverage, per-node camera-facing illumination, and actionable 3D geometry/lighting diagnostics (catching backlit dark faces, chained flat strip curve hacks, low tessellation, and frustum clipping).",
    inputSchema: schema({
      doc: docProperty,
      state: { type: "string", description: "State name (default: initialState)" },
      fromState: { type: "string", description: "Transition start state (use with toState + frame to inspect mid-transition poses)" },
      toState: { type: "string", description: "Transition destination state (use with fromState + frame)" },
      action: { type: "string", description: "Optional action name to evaluate at `frame`" },
      frame: { type: "number", description: "Frame number when evaluating a transition or action (default: 0)" },
      params: { type: "object", description: "Optional numeric param overrides" },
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
      const colorSlots: Record<string, RGBA> = {};
      if (isObject(args.colorSlots)) {
        for (const [k, v] of Object.entries(args.colorSlots)) {
          if (typeof v === "string" && v.startsWith("#")) colorSlots[k] = parseHexColor(v);
        }
      }
      const scene = prepareScene3D(checked.doc.scene3d, params, { resolveColor, colorSlots, defaultParams: checked.doc.params });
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
        const prepared = prepareTimeline(checked.doc, action.timeline, { params: declaredParams, resolveColor });
        pose = evaluateScene3DActionFrame(scene, pose, action, sampleTimeline(prepared, Number(args.frame ?? 0)));
      }
      const analysis = analyzeScene3DPose(scene, pose);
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
        diagnostics: analysis.diagnostics,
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
            const scene = prepareScene3D(loaded.scene3d!, {}, { resolveColor, defaultParams: loaded.params });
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
      "Creates or updates a design-system token in the workspace theme (colors, textStyles, radii, spacing, shadows, or motion). Use this when the user creates a custom color palette or asks for a new reusable token so components reference token:<name> instead of hardcoded values.",
    inputSchema: schema(
      {
        section: {
          type: "string",
          enum: ["colors", "textStyles", "radii", "spacing", "shadows", "motion"],
          description: "Theme token category to add or update",
        },
        token: {
          type: "string",
          description: "Dot-separated camelCase token path, e.g. 'brand.accent.coral', 'radius.pillCard', 'space.hero', 'shadow.glow', or 'motion.snappy'",
        },
        value: {
          type: "object",
          description:
            "Token definition matching the section: colors={light:'#rrggbb', dark:'#rrggbb', doc?}, radii/spacing={value:number, doc?}, shadows={color:'token:...'|'#rrggbb', opacity, radius, offsetX, offsetY, doc?}, motion={duration:seconds, easing, doc?}, textStyles={font, size, weight, lineHeight, scalesWith?, tracking?, doc?}",
        },
      },
      ["section", "token", "value"],
    ),
    async call(args, backend) {
      const section = String(args.section ?? "");
      const token = String(args.token ?? "").replace(/^token:/, "").trim();
      const value = args.value;
      if (!["colors", "textStyles", "radii", "spacing", "shadows", "motion"].includes(section)) {
        return text(`Invalid section "${section}". Use colors, textStyles, radii, spacing, shadows, or motion.`, true);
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
        const patchRes = await backend.run("document.patch", { doc: result.name, patch: { component: result.raw.component as Json } });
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
        const patchRes = await backend.run("document.patch", { doc: result.name, patch: { component: result.raw.component as Json } });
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
3. Author: call \`list_commands\` (areas: document, component, timeline, scene3d), then edit via \`run_command\` or atomic \`run_batch\` (or \`apply_patch\` when no command fits). Every change is strictly validated; invalid edits change nothing.
4. Verify & Showcase: call \`render_frame\` (supports components, filmstrips, and WebGL \`scene3d\` single state, \`state: "*"\` all-states grid, \`fromState\`/\`toState\`+\`frames\` transition filmstrip, \`orbitYaw/Pitch\`, and action filmstrips), \`workspace_health\`, \`codegen_preview\`, and \`present_widget\` to stream live interactive previews, feel tuners (sliders & easing curves), side-by-side comparisons, theme palettes, and clickable change suggestions directly into the Agimator Studio Agent Dock!

Authoring guidelines:
- Design System First (CRITICAL): Always ground UI components in the workspace theme (\`theme/*.theme.json\`) across ALL 6 token scales — call \`list_theme\` (kind: colors, textStyles, radii, spacing, shadows, motion) so you never guess or hardcode arbitrary values:
  - **Colors**: \`token:shared.button.primaryBackground\`, \`token:shared.surfaces.card\`, \`token:shared.text.primary\`, etc. (with optional \`alpha(...)\` / \`brightness(...)\` modifiers).
  - **Typography**: \`style: "token:type.button"\`, \`token:type.cardTitle\`, etc.
  - **Corner Radii**: \`cornerRadius: "token:radius.button"\` (or \`radius.card\`, \`radius.cardLarge\`, \`radius.banner\`, \`radius.sheet\`, \`radius.pill\`, etc.).
  - **Spacing**: \`padding: "token:space.card"\` or \`[0, "token:space.button", 0, "token:space.button"]\`, and \`gap: "token:space.xs"\` / \`token:space.sm\`.
  - **Shadows**: \`shadow: "token:shadow.depthButton"\` (or \`shadow.chip\`, \`shadow.card\`, \`shadow.popover\`, \`shadow.banner\`, \`shadow.toast\`, \`shadow.floating\`), with per-state overrides like \`face.shadowOpacity: 0\` when pressed.
  - **Motion**: \`transitions: [{ to: "pressed", motion: "token:motion.press" }, { from: "pressed", motion: "token:motion.release" }]\` (or \`motion.chipPress\`/\`motion.chipRelease\`, \`motion.cardPress\`/\`motion.cardRelease\`, \`motion.optionPress\`, etc.).
  - Need a brand-new reusable color, radius, spacing, shadow, or motion token (e.g. from a user's custom palette)? Add it cleanly with \`set_theme_token\` instead of hardcoding raw numbers or hex values!
- Collaborative Design Decisions: When a user asks to build a new UI component, badge, card, or restyle an existing element and hasn't specified the color palette, surface tone, shape language, or feel, proactively present an interactive \`palette\` widget with 3–4 prefilled \`presets\` (using real theme tokens + optional \`radius\`/\`shadow\`/\`motion\`), optional \`scales\`, and \`allowCustom: true\` so the user can pick a prefilled palette in 1 click, customize any role or scale, or build their own custom palette before/while iterating!
- For 3D scenes, start from \`scene3d.create\` presets (box, coin, card, book, blank) and compose with \`scene3d.addNode\`, \`scene3d.setNode\`, \`scene3d.setMaterial\` (supports \`slot:\`, \`component:\`, \`procedural:pageEdges|linenCloth|paperGrain|brushedMetal\`), \`scene3d.setState\`, \`scene3d.setTransition\`, \`scene3d.addConstraint\`, \`scene3d.setAction\`, and \`scene3d.setShadow\`.
- 3D Spatial & Curvature Rules (CRITICAL):
  1. For ANY curved, arched, curled, flexed, or turning sheet/page/ribbon, ALWAYS use \`peelingSheet\` with its continuous deformation channels (\`peel\`, \`arch\`, \`curl\`, \`cornerCurl\`, \`cols >= 20\`, \`rows >= 12\`). NEVER approximate a curve by chaining 3–5 rigid flat \`box\` or \`plane\` strips — that creates ugly faceted creases and dark backlit panels!
  2. Remember the coordinate frame: +X right, +Y up, +Z toward viewer. A \`peelingSheet\` is anchored along its spine at local \`x = 0\` and extends to \`+width\`. Positive \`arch\` bows toward +Z; positive \`curl\` rolls the outer edge toward +Z; positive \`cornerCurl\` lifts the bottom-right corner. On a left-hand open-book page swept via \`peel: 1\` (with \`maxAngle ≈ 140deg\`), positive \`arch\` bows toward the viewer and negative \`curl\` curls the outer tip toward the viewer.
  3. Always verify 3D changes BEFORE replying: run \`inspect_scene3d\` and fix every \`diagnostics\` warning (backlit dark surfaces, faceted strip chains, low tessellation, frustum clipping), then call \`render_frame\` with \`views: ["default", "threeQuarter", "top"]\` (with \`appearance: "light"\` for fast multi-angle inspection) to inspect curvature, seam alignment, and lighting from above and 3/4 angles.
  4. If a requested 3D shape/deformer or component capability isn't supported by the engine's primitives, be honest, offer the closest native primitive instead of hacking a broken approximation, and offer to file it with \`submit_feature_request\` (confirming with the user before submitting). Calling \`submit_feature_request\` automatically displays a \`feedback\` report confirmation widget in the Studio Agent Dock so the user clearly sees their filed report.
- While Agimator Studio (\`npm run studio\`) is open, edits are staged for review (Apply/Discard); call \`present_widget\` so the user immediately sees and interacts with what you created or changed, plus a \`suggestions\` or \`tweak\` widget to iterate effortlessly.
- Live App Vision (CRITICAL): You CAN see the user's live running app! Whenever the user asks about their live app, simulator, device, or why a component/animation looks or behaves a certain way live (e.g. "why does it show loading?", "check the live app", "look at what's on screen"), IMMEDIATELY call \`inspect_live_app\` (and \`list_live_apps\` if you need to switch between multiple connected apps/simulators). Do NOT say you can't see the live app — look first, inspect the screenshot plus any reported live \`BBAComponentView\` props/state/timeline details, and diagnose from what's actually on screen!`;
