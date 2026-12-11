import { CommandError, requireName, type Command, type CommandContext } from "./registry.js";
import { isObject, type Json, type JsonObject } from "./json.js";
import type { WorkspaceDocument } from "./workspace.js";

const docArg = { type: "string", doc: "The scene3d document's name" } as const;

const NODE_TYPES = ["group", "box", "roundedBoard", "plane", "cylinder", "sphere", "waveSphere", "torus", "lathe", "extrude", "tube", "sparkle", "mesh", "peelingSheet", "joint"];
const LIGHT_TYPES = ["ambient", "directional"];
const ENVIRONMENTS = ["studio", "warmJewelry", "dramaticDark", "softPastel"];
const TONE_MAPPING_CHOICES = ["pbrNeutral", "agx", "aces2", "none"];
const PRESETS = ["blank", "box", "coin", "card", "book"];

function sceneOf(raw: JsonObject): JsonObject {
  if (!isObject(raw.scene3d)) throw new CommandError("Document has no scene3d section");
  return raw.scene3d;
}

function findNodeRecursive(nodes: Json[], name: string): { list: JsonObject[]; index: number; node: JsonObject } | null {
  for (let i = 0; i < nodes.length; i += 1) {
    const entry = nodes[i];
    if (!isObject(entry)) continue;
    if (entry.name === name) return { list: nodes as JsonObject[], index: i, node: entry };
    if (Array.isArray(entry.children)) {
      const hit = findNodeRecursive(entry.children, name);
      if (hit) return hit;
    }
  }
  return null;
}

function defaultLights(): JsonObject[] {
  return [
    { name: "ambient", type: "ambient", color: "#ffffff", intensity: 420 },
    { name: "key", type: "directional", color: "#fff8f0", intensity: 880, rotation: [-0.55, 0.45, 0] },
    { name: "rim", type: "directional", color: "#d8e4ff", intensity: 420, rotation: [0.35, -2.5, 0] },
  ];
}

function defaultTransitionTimeline(): JsonObject {
  return {
    duration: 33,
    tracks: [
      { target: "transition", prop: "x-pose", keys: [[0, 0, "spring(0.82, 0.42)"], [33, 1]] },
    ],
  };
}

/** Builds a valid starter `scene3d` document from a preset (`blank`, `box`, `coin`, `card`, `book`). */
export function buildScene3DPreset(name: string, preset = "box", doc?: string): WorkspaceDocument {
  const baseTimelines: JsonObject = {
    stateTransition: defaultTransitionTimeline(),
  };

  let scene3d: JsonObject;
  let params: JsonObject = {};

  if (preset === "coin") {
    params = { radius: { default: 0.74 }, thickness: { default: 0.14 } };
    baseTimelines.celebrateSpin = {
      duration: 46,
      tracks: [
        { target: "coin", prop: "rotateY", keys: [[0, 0, "spring(0.76, 0.35)"], [46, 6.2832]] },
        { target: "coin", prop: "translateY", keys: [[0, 0, "easeOut"], [14, 0.24, "spring(0.68)"], [46, 0]] },
      ],
      cues: [{ at: 0, emit: "coinTapped" }],
    };
    baseTimelines.idleHover = {
      duration: 180,
      tracks: [
        { target: "coin", prop: "translateY", keys: [[0, 0, "easeInOut"], [90, 0.055, "easeInOut"], [180, 0]] },
        { target: "coin", prop: "rotateY", keys: [[0, 0, "easeInOut"], [90, 0.12, "easeInOut"], [180, 0]] },
      ],
    };
    scene3d = {
      environment: "warmJewelry",
      camera: { fov: 36, position: [0, 0.2, 4.1], lookAt: [0, 0, 0] },
      lights: defaultLights(),
      materials: {
        gold: { color: "#f5b82e", texture: "procedural:radialMetal", roughness: 0.2, metalness: 0.88, clearcoat: 0.25 },
        goldRim: { color: "#f0ab1e", texture: "procedural:knurledEdge", roughness: 0.24, metalness: 0.9 },
        goldBright: { color: "#ffd866", texture: "procedural:brushedMetal", roughness: 0.15, metalness: 0.92, clearcoat: 0.35 },
        ruby: { color: "#e11d48", roughness: 0.06, metalness: 0.12, opacity: 0.88, clearcoat: 0.95, emissive: "#9f1239", emissiveIntensity: 0.32 },
        glint: { color: "#fffbeb" },
      },
      nodes: [
        {
          name: "coin",
          type: "group",
          children: [
            {
              name: "body",
              type: "lathe",
              segments: 72,
              profile: [
                [0, "-thickness * 0.36"],
                ["radius * 0.78", "-thickness * 0.36"],
                ["radius * 0.84", "-thickness * 0.56"],
                ["radius * 0.94", "-thickness * 0.56"],
                ["radius", "-thickness * 0.38"],
                ["radius", "thickness * 0.38"],
                ["radius * 0.94", "thickness * 0.56"],
                ["radius * 0.84", "thickness * 0.56"],
                ["radius * 0.78", "thickness * 0.36"],
                [0, "thickness * 0.36"],
              ],
              materials: ["gold"],
              rotation: [1.5708, 0, 0],
            },
            {
              name: "reededRim",
              type: "torus",
              radius: "radius * 0.96",
              tubeRadius: "thickness * 0.34",
              segments: 72,
              tubeSegments: 24,
              materials: ["goldRim"],
              rotation: [1.5708, 0, 0],
            },
            {
              name: "bezelFront",
              type: "torus",
              radius: "radius * 0.35",
              tubeRadius: 0.032,
              segments: 64,
              tubeSegments: 24,
              materials: ["goldBright"],
              position: [0, 0, "thickness * 0.38"],
              rotation: [1.5708, 0, 0],
            },
            {
              name: "gemFront",
              type: "lathe",
              segments: 8,
              flatShading: true,
              profile: [
                [0, 0],
                ["radius * 0.33", 0],
                ["radius * 0.33", 0.025],
                ["radius * 0.21", 0.11],
                [0, 0.11],
              ],
              materials: ["ruby"],
              position: [0, 0, "thickness * 0.36"],
              rotation: [1.5708, 0, 0],
            },
            {
              name: "bezelBack",
              type: "torus",
              radius: "radius * 0.35",
              tubeRadius: 0.032,
              segments: 64,
              tubeSegments: 24,
              materials: ["goldBright"],
              position: [0, 0, "-thickness * 0.38"],
              rotation: [1.5708, 0, 0],
            },
            {
              name: "gemBack",
              type: "lathe",
              segments: 8,
              flatShading: true,
              profile: [
                [0, 0],
                ["radius * 0.33", 0],
                ["radius * 0.33", 0.025],
                ["radius * 0.21", 0.11],
                [0, 0.11],
              ],
              materials: ["ruby"],
              position: [0, 0, "-thickness * 0.36"],
              rotation: [-1.5708, 0, 0],
            },
            {
              name: "glintTop",
              type: "sparkle",
              size: 0.22,
              phase: 0.4,
              speed: 1.1,
              position: ["radius * 0.42", "radius * 0.56", "thickness * 0.65"],
              materials: ["glint"],
            },
            {
              name: "glintGem",
              type: "sparkle",
              size: 0.16,
              phase: 2.2,
              speed: 1.5,
              position: ["-0.11", "0.14", "thickness * 0.48 + 0.11"],
              materials: ["glint"],
            },
          ],
        },
      ],
      initialState: "front",
      states: {
        front: { nodes: { coin: { rotateX: 0.08, rotateY: -0.32, rotateZ: 0 } } },
        angled: { nodes: { coin: { rotateX: -0.18, rotateY: 0.52, rotateZ: 0.08 } } },
        back: { nodes: { coin: { rotateX: 0.08, rotateY: 2.8, rotateZ: 0 } } },
      },
      transitions: [{ from: "*", to: "*", timeline: "stateTransition", target: "transition" }],
      actions: {
        celebrate: { timeline: "celebrateSpin" },
      },
      idle: { timeline: "idleHover", speed: 1 },
      interaction: {
        orbit: { target: "coin", yawSensitivity: 0.65, pitchSensitivity: 0.35 },
        tap: [{ action: "celebrate", emit: "coinTapped" }],
      },
      shadow: { enabled: true, opacity: 0.28, radius: 1.0, offsetY: -0.95, liftScale: 0.25 },
    };
  } else if (preset === "card") {
    params = { width: { default: 1.6 }, height: { default: 1.0 }, depth: { default: 0.04 } };
    scene3d = {
      camera: { fov: 36, position: [0, 0.15, 4.4], lookAt: [0, 0, 0] },
      lights: defaultLights(),
      materials: {
        front: { color: "#1d4ed8", texture: "slot:frontArt", roughness: 0.35, metalness: 0.1 },
        back: { color: "#1e293b", texture: "procedural:linenCloth", roughness: 0.65, metalness: 0.05 },
        edge: { color: "#cbd5e1", roughness: 0.3, metalness: 0.5 },
      },
      nodes: [
        {
          name: "card",
          type: "box",
          width: "width",
          height: "height",
          depth: "depth",
          materials: ["front", "edge", "back", "edge", "edge", "edge"],
        },
      ],
      initialState: "front",
      states: {
        front: { nodes: { card: { rotateX: 0.05, rotateY: -0.18 } } },
        tilt: { nodes: { card: { rotateX: -0.15, rotateY: 0.35, translateY: 0.08 } } },
        back: { nodes: { card: { rotateX: 0.04, rotateY: 3.14159 } } },
      },
      transitions: [{ from: "*", to: "*", timeline: "stateTransition", target: "transition" }],
      interaction: { orbit: { target: "card", yawSensitivity: 0.65, pitchSensitivity: 0.35 } },
      shadow: { enabled: true, opacity: 0.25, radius: 1.15, offsetY: -0.78, liftScale: 0.28 },
    };
  } else if (preset === "book") {
    params = { width: { default: 1.35 }, height: { default: 1.95 }, thickness: { default: 0.28 } };
    baseTimelines.turnPage = {
      duration: 38,
      tracks: [
        { target: "pageTurn", prop: "x-progress", keys: [[0, 0, "easeInOut"], [38, 1]] },
      ],
    };
    scene3d = {
      let: {
        halfW: "width / 2",
        halfT: "thickness / 2",
        coverT: 0.028,
        pageW: "width - 0.06",
        pageH: "height - 0.08",
      },
      camera: { fov: 36, position: [0, 0.15, 5.2], lookAt: [0, 0, 0] },
      lights: defaultLights(),
      materials: {
        cover: { color: "slot:cloth", texture: "slot:frontCover", roughness: 0.45, metalness: 0.05 },
        cloth: { color: "slot:cloth", texture: "procedural:linenCloth", roughness: 0.72, metalness: 0.02 },
        paper: { color: "#f7f1e3", texture: "procedural:paperGrain", roughness: 0.9, metalness: 0 },
        pageEdges: { color: "#f2ebda", texture: "procedural:pageEdges", roughness: 0.88, metalness: 0 },
      },
      nodes: [
        {
          name: "book",
          type: "group",
          children: [
            {
              name: "pageBlock",
              type: "box",
              width: "pageW",
              height: "pageH",
              depth: "thickness - coverT * 2",
              materials: ["paper", "pageEdges", "paper", "pageEdges", "pageEdges", "pageEdges"],
            },
            {
              name: "frontHinge",
              type: "group",
              position: ["-halfW", 0, "halfT"],
              children: [
                {
                  name: "frontBoard",
                  type: "roundedBoard",
                  width: "width",
                  height: "height",
                  depth: "coverT",
                  spineRadius: 0.015,
                  outerRadius: 0.06,
                  materials: ["cover", "cloth", "cloth"],
                  position: ["halfW", 0, 0],
                },
              ],
            },
            {
              name: "backBoard",
              type: "roundedBoard",
              width: "width",
              height: "height",
              depth: "coverT",
              spineRadius: 0.015,
              outerRadius: 0.06,
              materials: ["cloth"],
              position: [0, 0, "-halfT"],
            },
            {
              name: "spine",
              type: "box",
              width: "coverT",
              height: "height",
              depth: "thickness",
              materials: ["cloth"],
              position: ["-halfW", 0, 0],
            },
            {
              name: "rightPage",
              type: "peelingSheet",
              width: "pageW",
              height: "pageH",
              outerRadius: 0.03,
              cols: 22,
              rows: 14,
              maxAngle: 2.42,
              curlBoost: 0.25,
              materials: ["paper", "paper"],
              position: ["-halfW + 0.025", 0, "halfT - coverT + 0.004"],
              visible: false,
            },
            {
              name: "leftPage",
              type: "peelingSheet",
              width: "pageW",
              height: "pageH",
              outerRadius: 0.03,
              cols: 22,
              rows: 14,
              maxAngle: 2.38,
              curlBoost: 0.25,
              materials: ["paper", "paper"],
              position: ["-halfW + 0.025", 0, "halfT - coverT + 0.006"],
              visible: false,
            },
            {
              name: "peelPage",
              type: "peelingSheet",
              width: "pageW",
              height: "pageH",
              outerRadius: 0.03,
              cols: 22,
              rows: 14,
              maxAngle: 2.4,
              curlBoost: 0.48,
              materials: ["paper", "paper"],
              position: ["-halfW + 0.025", 0, "halfT - coverT + 0.012"],
              visible: false,
            },
          ],
        },
      ],
      initialState: "front",
      states: {
        front: {
          nodes: {
            book: { translateX: 0, rotateX: 0.08, rotateY: -0.35 },
            frontHinge: { rotateY: 0 },
            rightPage: { visible: false, arch: 0, curl: 0 },
            leftPage: { visible: false, peel: 0, arch: 0, curl: 0 },
          },
          camera: { position: [0, 0.15, 5.2] },
        },
        opened: {
          nodes: {
            book: { translateX: 0.56, rotateX: 0.14, rotateY: 0.04 },
            frontHinge: { rotateY: -2.45 },
            rightPage: { visible: true, arch: 0.11, curl: 0.14 },
            leftPage: { visible: true, peel: 1, arch: 0.11, curl: -0.14 },
          },
          camera: { position: [0, 0.2, 6.2] },
        },
        back: {
          nodes: {
            book: { translateX: 0, rotateX: 0.06, rotateY: 2.85 },
            frontHinge: { rotateY: 0 },
            rightPage: { visible: false, arch: 0, curl: 0 },
            leftPage: { visible: false, peel: 0, arch: 0, curl: 0 },
          },
          camera: { position: [0, 0.15, 5.2] },
        },
      },
      transitions: [{ from: "*", to: "*", timeline: "stateTransition", target: "transition" }],
      actions: {
        turnPage: {
          timeline: "turnPage",
          sheetNode: "peelPage",
          target: "pageTurn",
          progressProp: "x-progress",
          forward: true,
          requireState: "opened",
        },
      },
      interaction: { orbit: { target: "book", yawSensitivity: 0.65, pitchSensitivity: 0.35 } },
      shadow: { enabled: true, opacity: 0.3, radius: 1.25, offsetY: -1.15, liftScale: 0.26 },
    };
  } else if (preset === "blank") {
    scene3d = {
      camera: { fov: 38, position: [0, 0.3, 4.5], lookAt: [0, 0, 0] },
      lights: defaultLights(),
      materials: {
        surface: { color: "#6366f1", roughness: 0.45, metalness: 0.1 },
      },
      nodes: [{ name: "root", type: "group" }],
      initialState: "rest",
      states: { rest: { nodes: { root: {} } } },
      transitions: [{ from: "*", to: "*", timeline: "stateTransition", target: "transition" }],
    };
  } else {
    // "box"
    params = { size: { default: 1.2 } };
    scene3d = {
      camera: { fov: 38, position: [0, 0.4, 4.5], lookAt: [0, 0, 0] },
      lights: defaultLights(),
      materials: {
        primary: { color: "#4f46e5", roughness: 0.38, metalness: 0.12 },
      },
      nodes: [
        { name: "cube", type: "box", width: "size", height: "size", depth: "size", materials: ["primary"] },
      ],
      initialState: "front",
      states: {
        front: { nodes: { cube: { rotateX: 0.25, rotateY: -0.45 } } },
        tilted: { nodes: { cube: { rotateX: -0.3, rotateY: 0.65, translateY: 0.15 } } },
      },
      transitions: [{ from: "*", to: "*", timeline: "stateTransition", target: "transition" }],
      interaction: { orbit: { target: "cube", yawSensitivity: 0.65, pitchSensitivity: 0.35 } },
      shadow: { enabled: true, opacity: 0.28, radius: 1.0, offsetY: -0.85, liftScale: 0.25 },
    };
  }

  return {
    name,
    kind: "animation",
    raw: {
      agim: 0,
      name,
      ...(doc ? { doc } : {}),
      fps: 60,
      ...(Object.keys(params).length > 0 ? { params } : {}),
      targets: { transition: {}, ...(preset === "book" ? { pageTurn: {} } : {}) },
      timelines: baseTimelines,
      scene3d,
    },
  };
}

function editScene(context: CommandContext, args: Record<string, Json>, change: (scene: JsonObject, raw: JsonObject) => Json | void): Json | null {
  let result: Json | null = null;
  context.edit(String(args.doc), (raw) => {
    const scene = sceneOf(raw);
    result = change(scene, raw) ?? null;
  });
  return result;
}

export const scene3dCommands: Command[] = [
  {
    name: "scene3d.create",
    title: "Create 3D scene",
    area: "scene3d",
    doc: "Creates a new scene3d animation document from a preset (box, coin, card, book, or blank).",
    args: {
      name: { type: "string", doc: "camelCase document name, e.g. heroBook" },
      preset: { type: "string", doc: "Starter template for the 3D scene", optional: true, values: PRESETS },
      doc: { type: "string", doc: "Human-readable description of the 3D scene", optional: true },
    },
    run(context, args) {
      const name = requireName(args.name, "document");
      const preset = typeof args.preset === "string" ? args.preset : "box";
      const docText = typeof args.doc === "string" ? args.doc : undefined;
      context.create(buildScene3DPreset(name, preset, docText));
      return { name, preset };
    },
  },
  {
    name: "scene3d.setLet",
    title: "Set 3D local variable",
    area: "scene3d",
    doc: "Sets or deletes (when value is null) a derived expression in scene3d.let.",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Variable name, e.g. halfWidth" },
      value: { type: "json", doc: "Number, expression string, or null to remove" },
    },
    run(context, args) {
      const name = requireName(args.name, "variable");
      editScene(context, args, (scene) => {
        const lets = isObject(scene.let) ? scene.let : (scene.let = {});
        if (args.value === null) {
          delete lets[name];
          if (Object.keys(lets).length === 0) delete scene.let;
        } else {
          lets[name] = args.value!;
        }
      });
    },
  },
  {
    name: "scene3d.setCamera",
    title: "Set 3D camera",
    area: "scene3d",
    doc: "Updates camera fov, position, lookAt, near, or far clipping planes.",
    args: {
      doc: docArg,
      fov: { type: "json", doc: "Vertical field of view in degrees (number or expression)", optional: true },
      position: { type: "json", doc: "[x, y, z] camera position", optional: true },
      lookAt: { type: "json", doc: "[x, y, z] camera target point", optional: true },
      near: { type: "number", doc: "Near clip plane", optional: true },
      far: { type: "number", doc: "Far clip plane", optional: true },
    },
    run(context, args) {
      editScene(context, args, (scene) => {
        const cam = isObject(scene.camera) ? scene.camera : (scene.camera = {});
        for (const key of ["fov", "position", "lookAt", "near", "far"] as const) {
          if (args[key] !== undefined) cam[key] = args[key]!;
        }
      });
    },
  },
  {
    name: "scene3d.setLight",
    title: "Set 3D light",
    area: "scene3d",
    doc: "Adds or updates a named light in scene3d.lights.",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Light name, e.g. key or rim" },
      type: { type: "string", doc: "Light kind", optional: true, values: LIGHT_TYPES },
      color: { type: "string", doc: "Hex color, token:<name>, or slot:<name>", optional: true },
      intensity: { type: "json", doc: "Light intensity (e.g. 800)", optional: true },
      position: { type: "json", doc: "[x, y, z] position for omni lights", optional: true },
      rotation: { type: "json", doc: "[rx, ry, rz] euler angles in radians for directional lights", optional: true },
    },
    run(context, args) {
      const name = String(args.name);
      editScene(context, args, (scene) => {
        const lights = Array.isArray(scene.lights) ? (scene.lights as JsonObject[]) : (scene.lights = []);
        let light = lights.find((l) => isObject(l) && l.name === name);
        if (!light) {
          light = { name, type: typeof args.type === "string" ? args.type : "directional", color: "#ffffff", intensity: 800 };
          lights.push(light);
        }
        for (const key of ["type", "color", "intensity", "position", "rotation"] as const) {
          if (args[key] !== undefined) light[key] = args[key]!;
        }
      });
    },
  },
  {
    name: "scene3d.removeLight",
    title: "Remove 3D light",
    area: "scene3d",
    doc: "Removes a named light from scene3d.lights.",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Light name to remove" },
    },
    run(context, args) {
      const name = String(args.name);
      editScene(context, args, (scene) => {
        const lights = Array.isArray(scene.lights) ? (scene.lights as JsonObject[]) : [];
        const index = lights.findIndex((l) => isObject(l) && l.name === name);
        if (index === -1) throw new CommandError(`No light named "${name}"`);
        lights.splice(index, 1);
      });
    },
  },
  {
    name: "scene3d.setMaterial",
    title: "Set 3D material",
    area: "scene3d",
    doc: "Adds or updates a PBR material in scene3d.materials (supports hex, token:, slot:, procedural:, and component: textures). Set `use` to start from a theme material token (list_theme kind=materials) and override only what differs.",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Material name, e.g. cover or gold" },
      use: { type: "json", doc: "Theme material token to start from, e.g. token:material.glass.frosted, or null to clear", optional: true },
      clearOverrides: { type: "boolean", doc: "With use: drop this material's own fields so the theme material shows as-is", optional: true },
      color: { type: "string", doc: "Hex color, token:<name>, or slot:<name>", optional: true },
      texture: { type: "json", doc: "Texture ref (slot:, procedural:, component:) or null to clear", optional: true },
      roughness: { type: "number", doc: "PBR roughness from 0 (glossy) to 1 (matte)", optional: true },
      metalness: { type: "number", doc: "PBR metalness from 0 to 1", optional: true },
      emissive: { type: "json", doc: "Emissive glow color (#rrggbb, token:, slot:) or null to clear", optional: true },
      emissiveIntensity: { type: "number", doc: "Emissive intensity (default 1 when emissive is set)", optional: true },
      opacity: { type: "number", doc: "Opacity 0..1 (< 1 enables translucent crystal/glass pass)", optional: true },
      clearcoat: { type: "number", doc: "Glossy clearcoat lacquer layer 0..1", optional: true },
      iridescence: { type: "number", doc: "View-angle holographic rainbow sheen 0..1", optional: true },
      sheen: { type: "number", doc: "Soft grazing-angle fuzz layer 0..1 (velvet, felt, plush)", optional: true },
      sheenColor: { type: "json", doc: "Sheen fuzz color (#rrggbb, token:, slot:) or null to clear", optional: true },
      sheenRoughness: { type: "number", doc: "Sheen spread 0..1 (low = tight silk rim, high = broad velvet glow)", optional: true },
      fur: { type: "number", doc: "Fur pile length in scene units (0 = none): a fuzzy coat of strands for plush, fur, felt, moss", optional: true },
      furDensity: { type: "number", doc: "Fur strands per scene unit along the surface (default 160; higher = finer pile)", optional: true },
      furClump: { type: "number", doc: "Fur clumping 0..1: strands gather into tufts (0 = even pile, 1 = matted locks; default 0.4)", optional: true },
      furStiffness: { type: "number", doc: "Fur stiffness 0..1: how little gravity, wind and motion bend it (0 = floppy, 1 = bristle; default 0.5)", optional: true },
      furDamping: { type: "number", doc: "Fur damping 0..1: how quickly the coat stops swinging (default 0.35)", optional: true },
      furFlow: { type: "number", doc: "Groomed lean 0..1 along the flow direction (0 = straight out; default 0)", optional: true },
      furFlowRotation: { type: "number", doc: "Groom direction rotation in radians from UV u (default 0)", optional: true },
      furComb: { type: "number", doc: "Comb the coat downhill 0..1 so it lies flat like plush (default 0)", optional: true },
      furSeam: { type: "number", doc: "Pile lengths over which fur fades where another piece meets the surface (default 1; 0 = off)", optional: true },
      furCurl: { type: "number", doc: "Strand curl 0..1 (0 = straight, 1 = lamb's-wool curls; default 0.25)", optional: true },
      furStrands: { type: "number", doc: "Soft outline strand wisps 0..1 around the coat's silhouette (0 = none; default 0.5)", optional: true },
      anisotropy: { type: "number", doc: "Stretched highlights along the surface tangent 0..1 (brushed metal, satin, hair)", optional: true },
      anisotropyRotation: { type: "number", doc: "Anisotropy direction rotation in radians (0 = along UV u)", optional: true },
      transmission: { type: "number", doc: "Optical glass transmission 0..1 (refracts background/scene behind mesh)", optional: true },
      ior: { type: "number", doc: "Index of refraction 1.0..2.5 (1.5 glass, 2.0 crystal/flint glass)", optional: true },
      thickness: { type: "number", doc: "Optical volume thickness in scene units (refraction & attenuation)", optional: true },
      dispersion: { type: "number", doc: "Chromatic prism dispersion (>= 0; e.g. 4..24 for rainbow caustics)", optional: true },
      attenuationColor: { type: "json", doc: "Beer-Lambert volume absorption tint (#rrggbb, token:, slot:) or null", optional: true },
      attenuationDistance: { type: "number", doc: "Beer-Lambert attenuation distance in scene units (> 0)", optional: true },
      doubleSided: { type: "boolean", doc: "Whether both sides of triangles render", optional: true },
      componentSync: { type: "json", doc: "Live component: texture sync config ({ syncState?, syncProps?, syncPointer?, syncTimeline?, resolution? }) or null to clear", optional: true },
    },
    run(context, args) {
      const name = requireName(args.name, "material");
      editScene(context, args, (scene) => {
        const mats = isObject(scene.materials) ? scene.materials : (scene.materials = {});
        const mat = isObject(mats[name])
          ? (mats[name] as JsonObject)
          : (mats[name] = typeof args.use === "string" ? {} : { color: "#ffffff" });
        if (args.use === null) delete mat.use;
        else if (args.use !== undefined) {
          if (typeof args.use !== "string" || !/^token:[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/.test(args.use)) {
            throw new CommandError('use must be "token:<theme material>", e.g. "token:material.glass.clear"');
          }
          mat.use = args.use;
          if (args.clearOverrides === true) {
            for (const key of Object.keys(mat)) if (key !== "use" && key !== "componentSync") delete mat[key];
          }
        }
        for (const key of [
          "color", "roughness", "metalness", "emissiveIntensity", "opacity", "clearcoat", "iridescence",
          "sheen", "sheenRoughness", "fur", "furDensity", "furClump", "furStiffness", "furDamping", "furFlow",
          "furFlowRotation", "furComb", "furSeam", "furCurl", "furStrands", "anisotropy", "anisotropyRotation",
          "transmission", "ior", "thickness", "dispersion", "attenuationDistance", "doubleSided",
        ] as const) {
          if (args[key] !== undefined) mat[key] = args[key]!;
        }
        if (args.texture === null) delete mat.texture;
        else if (args.texture !== undefined) mat.texture = args.texture;
        if (args.emissive === null) delete mat.emissive;
        else if (args.emissive !== undefined) mat.emissive = args.emissive;
        if (args.sheenColor === null) delete mat.sheenColor;
        else if (args.sheenColor !== undefined) mat.sheenColor = args.sheenColor;
        if (args.attenuationColor === null) delete mat.attenuationColor;
        else if (args.attenuationColor !== undefined) mat.attenuationColor = args.attenuationColor;
        if (args.componentSync === null) delete mat.componentSync;
        else if (args.componentSync !== undefined) mat.componentSync = args.componentSync;
      });
    },
  },
  {
    name: "scene3d.removeMaterial",
    title: "Remove 3D material",
    area: "scene3d",
    doc: "Removes an unused material from scene3d.materials.",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Material name to remove" },
    },
    run(context, args) {
      const name = String(args.name);
      editScene(context, args, (scene) => {
        const mats = isObject(scene.materials) ? scene.materials : {};
        if (!(name in mats)) throw new CommandError(`No material named "${name}"`);
        delete mats[name];
      });
    },
  },
  {
    name: "scene3d.addNode",
    title: "Add 3D node",
    area: "scene3d",
    doc: "Adds a 3D node (group, box, roundedBoard, plane, cylinder, sphere, waveSphere, torus, lathe, extrude, tube, sparkle, mesh, peelingSheet, or joint) to the scene graph. A joint draws nothing and marks a bone for skinning, IK and springs.",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Unique camelCase node name" },
      type: { type: "string", doc: "Primitive or custom geometry type", values: NODE_TYPES },
      parent: { type: "string", doc: "Parent node name (omit to add at root)", optional: true },
      width: { type: "json", doc: "Width number or expression", optional: true },
      height: { type: "json", doc: "Height number or expression", optional: true },
      depth: { type: "json", doc: "Depth number or expression (box, roundedBoard, extrude)", optional: true },
      radius: { type: "json", doc: "Radius for cylinder, sphere, waveSphere, or torus major ring", optional: true },
      radiusXY: { type: "json", doc: "Equatorial XY radius for waveSphere nodes", optional: true },
      radiusZ: { type: "json", doc: "Front/back Z thickness radius for waveSphere nodes", optional: true },
      latSegments: { type: "json", doc: "Latitudinal rings for waveSphere nodes (default 56; use 48–64 for smooth multi-lobe silhouettes)", optional: true },
      wave: { type: "json", doc: "Procedural two-harmonic wave config ({ lobes, amplitude, phase, secondaryLobes, secondaryAmplitude, secondaryPhase }) for waveSphere", optional: true },
      morphTargets: { type: "json", doc: "Named blendshape targets for mesh or lathe nodes", optional: true },
      morphWeights: { type: "json", doc: "Initial blendshape target weights", optional: true },
      conformTo: { type: "string", doc: "Target node name whose curved front surface this node conforms to", optional: true },
      attachTo: { type: "string", doc: "Node this part must keep touching (diagnostics only: inspect_scene3d reports detached_feature)", optional: true },
      conformOffset: { type: "json", doc: "Outward normal offset when conformTo is set (default 0.005)", optional: true },
      tap: { type: "string", doc: "Shorthand action/event name fired when this node is raycast-tapped", optional: true },
      pressedState: { type: "string", doc: "Anticipation state entered on pointer-down when this node is hit", optional: true },
      tubeRadius: { type: "json", doc: "Tube cross-section radius for torus or tube", optional: true },
      spineRadius: { type: "json", doc: "Spine corner radius for roundedBoard", optional: true },
      outerRadius: { type: "json", doc: "Outer corner radius for roundedBoard or peelingSheet", optional: true },
      chamferRadius: { type: "json", doc: "Edge bevel radius for box, cylinder, roundedBoard, or extrude", optional: true },
      segments: { type: "json", doc: "Radial/length subdivision count for cylinder (72), sphere (48), torus/lathe (64; 6–12 for gems), or tube (48)", optional: true },
      tubeSegments: { type: "json", doc: "Tubular cross-section subdivision count for torus or tube", optional: true },
      flatShading: { type: "boolean", doc: "Use crisp per-facet flat normals (ideal for cut gems, crystals, and polyhedra)", optional: true },
      profile: { type: "json", doc: "2D [[radius, y], ...] revolution profile for lathe nodes (revolved around Y axis)", optional: true },
      points: { type: "json", doc: "2D [[x, y], ...] closed polygon contour for extrude nodes (supports concave stars, shields, hearts, gems)", optional: true },
      holes: { type: "json", doc: "Optional array of 2D hole polygons for extrude nodes", optional: true },
      d: { type: "string", doc: "SVG path string (M, L, H, V, C, S, Q, T, A, Z) for curved extrude contours (multi-subpath holes supported)", optional: true },
      bevelSegments: { type: "json", doc: "Bevel ring subdivision count for extrude nodes (default 6; up to 24)", optional: true },
      curveSegments: { type: "json", doc: "Sampled segments per curve in SVG d paths (default 12; up to 96)", optional: true },
      center: { type: "boolean", doc: "Center extrude XY bounding box at (0, 0)", optional: true },
      flipY: { type: "boolean", doc: "Flip Y coordinates (SVG Y-down to 3D Y-up) for extrude nodes", optional: true },
      path: { type: "json", doc: "3D [[x, y, z], ...] Catmull-Rom spline control points for tube nodes", optional: true },
      closed: { type: "boolean", doc: "Whether a tube spline closes into a loop", optional: true },
      size: { type: "json", doc: "Star flare size for sparkle billboard nodes", optional: true },
      phase: { type: "json", doc: "Twinkle phase offset (radians) for sparkle nodes", optional: true },
      speed: { type: "json", doc: "Twinkle frequency (cycles/sec) for sparkle nodes", optional: true },
      vertices: { type: "json", doc: "3D [[x, y, z], ...] vertex positions for custom mesh nodes", optional: true },
      faces: { type: "json", doc: "Polygon face index lists (each >= 3 vertex indices) for custom mesh nodes", optional: true },
      cols: { type: "number", doc: "Grid columns for peelingSheet (default 22; use >= 20 for smooth curls)", optional: true },
      rows: { type: "number", doc: "Grid rows for peelingSheet (default 14)", optional: true },
      maxAngle: { type: "json", doc: "Max sweep angle in radians or deg expression for peelingSheet (default 140deg)", optional: true },
      curlBoost: { type: "json", doc: "Mid-turn curl arc boost for peelingSheet (default 0.58)", optional: true },
      peel: { type: "json", doc: "Base peel progress in [0, 1] for peelingSheet (renders in static poses & transitions)", optional: true },
      arch: { type: "json", doc: "Base spine-to-edge dome arch height along +Z for peelingSheet", optional: true },
      curl: { type: "json", doc: "Base outer-edge curl angle in radians or deg expression for peelingSheet", optional: true },
      cornerCurl: { type: "json", doc: "Base bottom-right corner curl angle in radians or deg expression for peelingSheet", optional: true },
      materials: { type: "json", doc: "Array of material names from scene3d.materials", optional: true },
      position: { type: "json", doc: "[x, y, z] base position (numbers or expressions)", optional: true },
      rotation: { type: "json", doc: "[rx, ry, rz] base euler rotation in radians", optional: true },
      scale: { type: "json", doc: "[sx, sy, sz] base scale", optional: true },
      visible: { type: "boolean", doc: "Initial visibility", optional: true },
      blendTrack: { type: "string", doc: "Custom transition blend track prop name (default 'x-pose')", optional: true },
      length: { type: "json", doc: "Bone length along local +Y from the pivot for joint nodes (used when it has no child joint)", optional: true },
      pivot: { type: "json", doc: "[x, y, z] local rotation/scale pivot (put it at the joint, e.g. the neck)", optional: true },
      skin: { type: "json", doc: "Skin binding ({ joints, weights?, influences? }) deforming this node by joints", optional: true },
      liftTrack: { type: "string", doc: "Optional transition vertical lift track prop name", optional: true },
    },
    run(context, args) {
      const name = requireName(args.name, "node");
      editScene(context, args, (scene) => {
        const nodes = Array.isArray(scene.nodes) ? scene.nodes : (scene.nodes = []);
        if (findNodeRecursive(nodes, name)) throw new CommandError(`Node "${name}" already exists`);
        const node: JsonObject = { name, type: String(args.type) };
        for (const key of [
          "width", "height", "depth", "radius", "radiusXY", "radiusZ", "latSegments", "wave", "morphTargets", "morphWeights", "conformTo", "conformOffset", "attachTo", "tap", "pressedState",
          "tubeRadius", "spineRadius", "outerRadius", "chamferRadius",
          "segments", "tubeSegments", "flatShading", "profile", "points", "holes", "d", "bevelSegments", "curveSegments", "center", "flipY", "path", "closed", "size", "phase", "speed", "vertices", "faces",
          "cols", "rows", "maxAngle", "curlBoost", "peel", "arch", "curl", "cornerCurl",
          "materials", "position", "rotation", "scale", "visible", "blendTrack", "liftTrack", "length", "pivot", "skin",
        ] as const) {
          if (args[key] !== undefined) node[key] = args[key]!;
        }
        if (typeof args.parent === "string") {
          const parent = findNodeRecursive(nodes, args.parent);
          if (!parent) throw new CommandError(`No parent node named "${args.parent}"`);
          const children = Array.isArray(parent.node.children) ? parent.node.children : (parent.node.children = []);
          children.push(node);
        } else {
          nodes.push(node);
        }
      });
    },
  },
  {
    name: "scene3d.setNode",
    title: "Update 3D node",
    area: "scene3d",
    doc: "Updates geometry type/dimensions, waveSphere/peelingSheet deformation, morphTargets, conformTo, materials, base transform, or visibility on an existing 3D node.",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Target node name" },
      type: { type: "string", doc: "Optional new node type to convert this node in place", values: NODE_TYPES, optional: true },
      width: { type: "json", doc: "Width number or expression", optional: true },
      height: { type: "json", doc: "Height number or expression", optional: true },
      depth: { type: "json", doc: "Depth number or expression", optional: true },
      radius: { type: "json", doc: "Radius for cylinder, sphere, waveSphere, or torus major ring", optional: true },
      radiusXY: { type: "json", doc: "Equatorial XY radius for waveSphere nodes", optional: true },
      radiusZ: { type: "json", doc: "Front/back Z thickness radius for waveSphere nodes", optional: true },
      latSegments: { type: "json", doc: "Latitudinal rings for waveSphere nodes (default 56; use 48–64 for smooth multi-lobe silhouettes)", optional: true },
      wave: { type: "json", doc: "Procedural two-harmonic wave config ({ lobes, amplitude, phase, secondaryLobes, secondaryAmplitude, secondaryPhase }) for waveSphere", optional: true },
      morphTargets: { type: "json", doc: "Named blendshape targets for mesh or lathe nodes", optional: true },
      morphWeights: { type: "json", doc: "Initial blendshape target weights", optional: true },
      conformTo: { type: "string", doc: "Target node name whose curved front surface this node conforms to", optional: true },
      attachTo: { type: "string", doc: "Node this part must keep touching (diagnostics only: inspect_scene3d reports detached_feature)", optional: true },
      conformOffset: { type: "json", doc: "Outward normal offset when conformTo is set (default 0.005)", optional: true },
      tap: { type: "string", doc: "Shorthand action/event name fired when this node is raycast-tapped", optional: true },
      pressedState: { type: "string", doc: "Anticipation state entered on pointer-down when this node is hit", optional: true },
      tubeRadius: { type: "json", doc: "Tube cross-section radius for torus", optional: true },
      spineRadius: { type: "json", doc: "Spine radius for roundedBoard", optional: true },
      outerRadius: { type: "json", doc: "Outer radius for roundedBoard/peelingSheet", optional: true },
      chamferRadius: { type: "json", doc: "Edge bevel radius for box, cylinder, roundedBoard, or extrude", optional: true },
      segments: { type: "json", doc: "Radial subdivision count for cylinder, sphere, torus, or lathe", optional: true },
      tubeSegments: { type: "json", doc: "Tubular cross-section subdivision count for torus", optional: true },
      flatShading: { type: "boolean", doc: "Use crisp per-facet flat normals (ideal for cut gems and crystals)", optional: true },
      profile: { type: "json", doc: "2D [[radius, y], ...] revolution profile for lathe nodes", optional: true },
      points: { type: "json", doc: "2D [[x, y], ...] closed polygon contour for extrude nodes", optional: true },
      holes: { type: "json", doc: "Optional array of 2D hole polygons for extrude nodes", optional: true },
      d: { type: "string", doc: "SVG path string for curved extrude contours (multi-subpath holes supported)", optional: true },
      bevelSegments: { type: "json", doc: "Bevel ring subdivision count for extrude nodes", optional: true },
      curveSegments: { type: "json", doc: "Sampled segments per curve in SVG d paths", optional: true },
      center: { type: "boolean", doc: "Center extrude XY bounding box at (0, 0)", optional: true },
      flipY: { type: "boolean", doc: "Flip Y coordinates (SVG Y-down to 3D Y-up)", optional: true },
      path: { type: "json", doc: "3D [[x, y, z], ...] spline control points for tube nodes", optional: true },
      closed: { type: "boolean", doc: "Whether a tube spline loops closed", optional: true },
      size: { type: "json", doc: "Star flare size for sparkle nodes", optional: true },
      phase: { type: "json", doc: "Twinkle phase offset for sparkle nodes", optional: true },
      speed: { type: "json", doc: "Twinkle speed for sparkle nodes", optional: true },
      vertices: { type: "json", doc: "3D [[x, y, z], ...] vertex positions for custom mesh nodes", optional: true },
      faces: { type: "json", doc: "Polygon face index lists for custom mesh nodes", optional: true },
      cols: { type: "number", doc: "Grid columns for peelingSheet", optional: true },
      rows: { type: "number", doc: "Grid rows for peelingSheet", optional: true },
      maxAngle: { type: "json", doc: "Max sweep angle for peelingSheet", optional: true },
      curlBoost: { type: "json", doc: "Mid-turn curl arc boost for peelingSheet", optional: true },
      peel: { type: "json", doc: "Base peel progress in [0, 1] for peelingSheet", optional: true },
      arch: { type: "json", doc: "Base dome arch height along +Z for peelingSheet", optional: true },
      curl: { type: "json", doc: "Base outer-edge curl angle for peelingSheet", optional: true },
      cornerCurl: { type: "json", doc: "Base bottom-right corner curl angle for peelingSheet", optional: true },
      materials: { type: "json", doc: "Array of material names", optional: true },
      position: { type: "json", doc: "[x, y, z] base position", optional: true },
      rotation: { type: "json", doc: "[rx, ry, rz] base euler rotation", optional: true },
      scale: { type: "json", doc: "[sx, sy, sz] base scale", optional: true },
      visible: { type: "boolean", doc: "Base visibility", optional: true },
      blendTrack: { type: "json", doc: "Blend track prop name or null to clear", optional: true },
      length: { type: "json", doc: "Joint bone length, or null to clear", optional: true },
      pivot: { type: "json", doc: "[x, y, z] local pivot, or null to clear", optional: true },
      skin: { type: "json", doc: "Skin binding, or null to clear", optional: true },
      liftTrack: { type: "json", doc: "Lift track prop name or null to clear", optional: true },
    },
    run(context, args) {
      const name = String(args.name);
      editScene(context, args, (scene) => {
        const nodes = Array.isArray(scene.nodes) ? scene.nodes : [];
        const hit = findNodeRecursive(nodes, name);
        if (!hit) throw new CommandError(`No node named "${name}"`);
        if (typeof args.type === "string" && args.type !== hit.node.type) {
          const prevType = hit.node.type;
          hit.node.type = args.type;
          if (prevType === "mesh" && args.type !== "mesh") {
            delete hit.node.vertices;
            delete hit.node.faces;
          }
        }
        for (const key of [
          "width", "height", "depth", "radius", "radiusXY", "radiusZ", "latSegments", "wave", "morphTargets", "morphWeights", "conformTo", "conformOffset", "attachTo", "tap", "pressedState",
          "tubeRadius", "spineRadius", "outerRadius", "chamferRadius",
          "segments", "tubeSegments", "flatShading", "profile", "points", "holes", "d", "bevelSegments", "curveSegments", "center", "flipY", "path", "closed", "size", "phase", "speed", "vertices", "faces",
          "cols", "rows", "maxAngle", "curlBoost", "peel", "arch", "curl", "cornerCurl",
          "materials", "position", "rotation", "scale", "visible", "length", "pivot", "skin",
        ] as const) {
          if (args[key] === null) delete hit.node[key];
          else if (args[key] !== undefined) hit.node[key] = args[key]!;
        }
        for (const key of ["blendTrack", "liftTrack"] as const) {
          if (args[key] === null) delete hit.node[key];
          else if (args[key] !== undefined) hit.node[key] = args[key]!;
        }
      });
    },
  },
  {
    name: "scene3d.removeNode",
    title: "Remove 3D node",
    area: "scene3d",
    doc: "Removes a 3D node (and its children) from scene3d.nodes and cleans up state overrides referencing it.",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Node name to remove" },
    },
    run(context, args) {
      const name = String(args.name);
      editScene(context, args, (scene) => {
        const nodes = Array.isArray(scene.nodes) ? scene.nodes : [];
        const hit = findNodeRecursive(nodes, name);
        if (!hit) throw new CommandError(`No node named "${name}"`);
        hit.list.splice(hit.index, 1);
        if (isObject(scene.states)) {
          for (const st of Object.values(scene.states)) {
            if (isObject(st) && isObject(st.nodes)) delete st.nodes[name];
          }
        }
        if (isObject(scene.variants)) {
          for (const bucket of Object.values(scene.variants)) {
            if (!isObject(bucket)) continue;
            for (const ov of Object.values(bucket)) {
              if (isObject(ov) && isObject(ov.nodes)) delete ov.nodes[name];
            }
          }
        }
      });
    },
  },
  {
    name: "scene3d.setState",
    title: "Set 3D pose state",
    area: "scene3d",
    doc: "Creates or updates a named 3D pose state (node transform, peelingSheet deformation channels peel/arch/curl/cornerCurl, visible overrides, and optional camera overrides).",
    args: {
      doc: docArg,
      state: { type: "string", doc: "State name, e.g. front, opened, or back" },
      nodes: { type: "json", doc: "Map of nodeName -> partial { translateX/Y/Z, rotateX/Y/Z, scaleX/Y/Z, peel, arch, curl, cornerCurl, wave.*, morph.*, d, materials, visible } overrides", optional: true },
      materials: { type: "json", doc: "Optional per-state material overrides (or null to clear)", optional: true },
      timeline: { type: "json", doc: "Optional per-state looping timeline name (or null to clear)", optional: true },
      speed: { type: "number", doc: "Optional playback speed multiplier for state timeline", optional: true },
      blendIn: { type: "json", doc: "Optional crossfade in duration (ms or token:motion.*) or null", optional: true },
      blendOut: { type: "json", doc: "Optional crossfade out duration (ms or token:motion.*) or null", optional: true },
      camera: { type: "json", doc: "Optional camera overrides ({ fov, position, lookAt }) or null to clear", optional: true },
      setInitial: { type: "boolean", doc: "If true, sets scene3d.initialState to this state", optional: true },
    },
    run(context, args) {
      const stateName = String(args.state);
      editScene(context, args, (scene) => {
        const states = isObject(scene.states) ? scene.states : (scene.states = {});
        const state = isObject(states[stateName]) ? (states[stateName] as JsonObject) : (states[stateName] = {});
        if (isObject(args.nodes)) {
          const prevNodes = isObject(state.nodes) ? state.nodes : {};
          const nextNodes: JsonObject = { ...prevNodes };
          for (const [nodeName, override] of Object.entries(args.nodes)) {
            if (override === null) delete nextNodes[nodeName];
            else if (isObject(override)) {
              nextNodes[nodeName] = { ...(isObject(prevNodes[nodeName]) ? (prevNodes[nodeName] as JsonObject) : {}), ...override };
            }
          }
          state.nodes = nextNodes;
        }
        if (args.materials === null) delete state.materials;
        else if (isObject(args.materials)) state.materials = { ...(isObject(state.materials) ? (state.materials as JsonObject) : {}), ...args.materials };
        for (const key of ["timeline", "blendIn", "blendOut"] as const) {
          if (args[key] === null) delete state[key];
          else if (args[key] !== undefined) state[key] = args[key]!;
        }
        if (typeof args.speed === "number") state.speed = args.speed;
        if (args.camera === null) delete state.camera;
        else if (isObject(args.camera)) state.camera = { ...(isObject(state.camera) ? (state.camera as JsonObject) : {}), ...args.camera };
        if (args.setInitial === true) scene.initialState = stateName;
      });
    },
  },
  {
    name: "scene3d.removeState",
    title: "Remove 3D pose state",
    area: "scene3d",
    doc: "Removes a named 3D pose state and any transitions that explicitly reference it.",
    args: {
      doc: docArg,
      state: { type: "string", doc: "State name to remove" },
    },
    run(context, args) {
      const stateName = String(args.state);
      editScene(context, args, (scene) => {
        const states = isObject(scene.states) ? scene.states : {};
        if (!(stateName in states)) throw new CommandError(`No state named "${stateName}"`);
        if (scene.initialState === stateName) throw new CommandError(`Cannot remove initialState "${stateName}"; set another state as initial first`);
        delete states[stateName];
        if (Array.isArray(scene.transitions)) {
          scene.transitions = scene.transitions.filter((t) => !isObject(t) || (t.from !== stateName && t.to !== stateName));
        }
      });
    },
  },
  {
    name: "scene3d.setTransition",
    title: "Set 3D transition",
    area: "scene3d",
    doc: "Adds or updates a transition rule between 3D states (use '*' as wildcard).",
    args: {
      doc: docArg,
      from: { type: "string", doc: "Source state name or '*'" },
      to: { type: "string", doc: "Destination state name or '*'" },
      timeline: { type: "string", doc: "Timeline name in document.timelines" },
      target: { type: "string", doc: "Track target name inside the timeline (default 'transition')", optional: true },
    },
    run(context, args) {
      const from = String(args.from);
      const to = String(args.to);
      editScene(context, args, (scene) => {
        const list = Array.isArray(scene.transitions) ? (scene.transitions as JsonObject[]) : (scene.transitions = []);
        const rule: JsonObject = { from, to, timeline: String(args.timeline) };
        if (typeof args.target === "string") rule.target = args.target;
        const idx = list.findIndex((t) => isObject(t) && t.from === from && t.to === to);
        if (idx >= 0) list[idx] = rule;
        else list.push(rule);
      });
    },
  },
  {
    name: "scene3d.addConstraint",
    title: "Add 3D constraint",
    area: "scene3d",
    doc: "Appends a deterministic post-pose constraint (clamp, followMin, visibility, drive, or driveCamera) to scene3d.constraints.",
    args: {
      doc: docArg,
      constraint: { type: "json", doc: "Constraint object with `type` ('clamp' | 'followMin' | 'visibility' | 'drive' | 'driveCamera') and its fields" },
    },
    run(context, args) {
      if (!isObject(args.constraint) || typeof args.constraint.type !== "string") {
        throw new CommandError("constraint must be an object with a string `type`");
      }
      return editScene(context, args, (scene) => {
        const list = Array.isArray(scene.constraints) ? (scene.constraints as JsonObject[]) : (scene.constraints = []);
        list.push(args.constraint as JsonObject);
        return list.length - 1;
      });
    },
  },
  {
    name: "scene3d.removeConstraint",
    title: "Remove 3D constraint",
    area: "scene3d",
    doc: "Removes a constraint from scene3d.constraints by its zero-based index.",
    args: {
      doc: docArg,
      index: { type: "number", doc: "Constraint index to remove" },
    },
    run(context, args) {
      const index = Number(args.index);
      editScene(context, args, (scene) => {
        const list = Array.isArray(scene.constraints) ? scene.constraints : [];
        if (index < 0 || index >= list.length) throw new CommandError(`No constraint at index ${index}`);
        list.splice(index, 1);
      });
    },
  },
  {
    name: "scene3d.setAction",
    title: "Set 3D action",
    area: "scene3d",
    doc: "Creates, updates, or deletes (when spec is null) a named one-shot 3D action (animates any node-targeted timeline tracks, plus optional peelingSheet page turns).",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Action name, e.g. celebrate or turnPage" },
      spec: { type: "json", doc: "Action object ({ timeline, params?, blendIn?, blendOut?, then?, sheetNode?, target?, progressProp?, forward?, rockNode?, rockXProp?, rockYProp?, requireState? }) or null to remove" },
    },
    run(context, args) {
      const name = requireName(args.name, "action");
      editScene(context, args, (scene) => {
        const actions = isObject(scene.actions) ? scene.actions : (scene.actions = {});
        if (args.spec === null) {
          delete actions[name];
          if (Object.keys(actions).length === 0) delete scene.actions;
        } else if (isObject(args.spec)) {
          actions[name] = args.spec;
        } else {
          throw new CommandError("spec must be an object or null");
        }
      });
    },
  },
  {
    name: "scene3d.setEnvironment",
    title: "Set 3D lighting environment",
    area: "scene3d",
    doc: "Sets the studio reflection environment preset (studio, warmJewelry, dramaticDark, or softPastel).",
    args: {
      doc: docArg,
      environment: { type: "string", doc: "Lighting/reflection environment preset", values: ENVIRONMENTS, optional: true },
      backdrop: { type: "json", doc: "Optional transmission-only refraction backdrop (slot:, component:, procedural:starfield) or null to clear", optional: true },
    },
    run(context, args) {
      editScene(context, args, (scene) => {
        if (args.environment !== undefined) scene.environment = String(args.environment);
        if (args.backdrop === null) delete scene.backdrop;
        else if (args.backdrop !== undefined) scene.backdrop = String(args.backdrop);
      });
    },
  },
  {
    name: "scene3d.setToneMapping",
    title: "Set 3D tone mapping",
    area: "scene3d",
    doc: "Sets the view transform (RFC-11): pbrNeutral (the default) keeps brand colors exact, agx is filmic, aces2 is the ACES 2.0 tonescale, none clips; default removes the field. Also turns dithering on or off and caps EDR headroom.",
    args: {
      doc: docArg,
      toneMapping: { type: "string", doc: "View transform; default removes the field (renders as pbrNeutral)", values: [...TONE_MAPPING_CHOICES, "default"], optional: true },
      dither: { type: "boolean", doc: "Add ±½ LSB noise before 8-bit output so dark gradients don't band (on by default)", optional: true },
      edrHeadroomMax: { type: "json", doc: "Most EDR headroom (1–16 × SDR white) highlights may use, or null to clear", optional: true },
    },
    run(context, args) {
      editScene(context, args, (scene) => {
        if (args.toneMapping === "default") delete scene.toneMapping;
        else if (args.toneMapping !== undefined) scene.toneMapping = String(args.toneMapping);
        if (args.dither === true) delete scene.dither;
        else if (args.dither === false) scene.dither = false;
        if (args.edrHeadroomMax === null) delete scene.edrHeadroomMax;
        else if (args.edrHeadroomMax !== undefined) {
          const value = Number(args.edrHeadroomMax);
          if (!Number.isFinite(value) || value < 1 || value > 16) throw new CommandError("edrHeadroomMax must be a number from 1 to 16");
          scene.edrHeadroomMax = value;
        }
      });
    },
  },
  {
    name: "scene3d.setWind",
    title: "Set 3D wind",
    area: "scene3d",
    doc: "Sets the wind that bends fur and sends gust ripples across it (spec/scene3d.md §3.4), or clears it (wind: null). Strength 0 is still air.",
    args: {
      doc: docArg,
      wind: { type: "json", doc: "null to clear, or { direction?: [x, y, z], strength?: >= 0 (pile lengths of bend), gust?: 0..1 }", optional: true },
      direction: { type: "json", doc: "World direction the wind blows toward, [x, y, z] (default [1, 0, 0])", optional: true },
      strength: { type: "number", doc: "Mean bend of the softest fur, in pile lengths (0 = still)", optional: true },
      gust: { type: "number", doc: "How much the wind gusts and ripples 0..1 (default 0.5)", optional: true },
    },
    run(context, args) {
      editScene(context, args, (scene) => {
        if (args.wind === null) {
          delete scene.wind;
          return;
        }
        const wind: JsonObject = isObject(scene.wind) ? (scene.wind as JsonObject) : {};
        const patch: JsonObject = isObject(args.wind) ? (args.wind as JsonObject) : {};
        const direction = args.direction ?? patch.direction;
        const strength = args.strength ?? patch.strength;
        const gust = args.gust ?? patch.gust;
        if (direction !== undefined) {
          if (!Array.isArray(direction) || direction.length !== 3 || !direction.every((v) => typeof v === "number" && Number.isFinite(v))) {
            throw new CommandError("wind direction must be [x, y, z] numbers");
          }
          wind.direction = direction;
        }
        if (strength !== undefined) {
          if (typeof strength !== "number" || !Number.isFinite(strength) || strength < 0) throw new CommandError("wind strength must be a number >= 0");
          wind.strength = strength;
        }
        if (gust !== undefined) {
          if (typeof gust !== "number" || !Number.isFinite(gust) || gust < 0 || gust > 1) throw new CommandError("wind gust must be a number from 0 to 1");
          wind.gust = gust;
        }
        scene.wind = wind;
      });
    },
  },
  {
    name: "scene3d.setIdle",
    title: "Set 3D idle motion",
    area: "scene3d",
    doc: "Sets or clears (when timeline is null) a looping ambient idle timeline layered on top of resting 3D poses.",
    args: {
      doc: docArg,
      timeline: { type: "json", doc: "Timeline name with node-targeted tracks (e.g. idleHover) or null to clear" },
      speed: { type: "number", doc: "Playback speed multiplier (default 1)", optional: true },
      whenState: { type: "json", doc: "Optional list of state names where idle plays", optional: true },
    },
    run(context, args) {
      editScene(context, args, (scene) => {
        if (args.timeline === null) {
          delete scene.idle;
          return;
        }
        const idle: JsonObject = { timeline: String(args.timeline) };
        if (typeof args.speed === "number") idle.speed = args.speed;
        if (Array.isArray(args.whenState)) idle.whenState = args.whenState;
        scene.idle = idle;
      });
    },
  },
  {
    name: "scene3d.setInteraction",
    title: "Set 3D interaction",
    area: "scene3d",
    doc: "Sets or clears scene3d.interaction (orbit drag config, raycast/region tap rules, press anticipation rules, and hover config).",
    args: {
      doc: docArg,
      interaction: { type: "json", doc: "Interaction object ({ orbit?, tap?: [{ whenState?, node?, minX?, maxX?, minY?, maxY?, transitionTo?, action?, params?, pressedState?, emit? }], press?: [{ whenState?, node?, minX?, maxX?, minY?, maxY?, state }], hover?: { state? } }) or null to clear" },
    },
    run(context, args) {
      editScene(context, args, (scene) => {
        if (args.interaction === null) delete scene.interaction;
        else if (isObject(args.interaction)) scene.interaction = args.interaction;
        else throw new CommandError("interaction must be an object or null");
      });
    },
  },
  {
    name: "scene3d.setFlight",
    title: "Set 3D flight",
    area: "scene3d",
    doc: "Sets or clears scene3d.flight (shared-element flight timeline and baseStageSize).",
    args: {
      doc: docArg,
      flight: { type: "json", doc: "Flight object ({ timeline, target?, baseStageSize? }) or null to clear" },
    },
    run(context, args) {
      editScene(context, args, (scene) => {
        if (args.flight === null) delete scene.flight;
        else if (isObject(args.flight)) scene.flight = args.flight;
        else throw new CommandError("flight must be an object or null");
      });
    },
  },
  {
    name: "scene3d.setShadow",
    title: "Set 3D contact shadow",
    area: "scene3d",
    doc: "Configures the soft ground contact shadow under the 3D scene.",
    args: {
      doc: docArg,
      enabled: { type: "boolean", doc: "Whether the contact shadow is visible", optional: true },
      opacity: { type: "number", doc: "Base shadow opacity (0..1)", optional: true },
      radius: { type: "number", doc: "Shadow disc radius in scene units", optional: true },
      offsetY: { type: "number", doc: "Vertical Y placement of the shadow plane", optional: true },
      liftScale: { type: "number", doc: "How much the shadow expands and softens as the object lifts", optional: true },
    },
    run(context, args) {
      editScene(context, args, (scene) => {
        const sh = isObject(scene.shadow) ? scene.shadow : (scene.shadow = { enabled: true });
        for (const key of ["enabled", "opacity", "radius", "offsetY", "liftScale"] as const) {
          if (args[key] !== undefined) sh[key] = args[key]!;
        }
      });
    },
  },
  {
    name: "scene3d.setProp",
    title: "Set 3D prop",
    area: "scene3d",
    doc: "Adds, updates, or removes (when spec is null) an orthogonal prop definition in scene3d.props.",
    args: {
      doc: docArg,
      name: { type: "string", doc: "Prop name (camelCase), e.g. body or palette" },
      spec: { type: "json", doc: "Prop spec ({ type: 'enum'|'bool'|'number'|'string', values?, default, doc? }) or null to remove" },
    },
    run(context, args) {
      const name = requireName(args.name, "prop");
      editScene(context, args, (scene) => {
        const props = isObject(scene.props) ? scene.props : (scene.props = {});
        if (args.spec === null) {
          delete props[name];
          if (Object.keys(props).length === 0) delete scene.props;
        } else if (isObject(args.spec)) {
          props[name] = args.spec;
        } else {
          throw new CommandError("spec must be an object or null");
        }
      });
    },
  },
  {
    name: "scene3d.setVariant",
    title: "Set 3D variant",
    area: "scene3d",
    doc: "Sets or clears (when override is null) a variant override for a prop value in scene3d.variants.",
    args: {
      doc: docArg,
      prop: { type: "string", doc: "Prop name from scene3d.props" },
      value: { type: "string", doc: "Prop value name" },
      override: { type: "json", doc: "Override object ({ nodes?: { nodeName: { translateX?, \"wave.amplitude\"?, \"morph.perk\"?, d?, materials?, visible? } }, materials?: { matName: { color?, roughness?, ... } } }) or null to remove" },
    },
    run(context, args) {
      const prop = String(args.prop);
      const val = String(args.value);
      editScene(context, args, (scene) => {
        const variants = isObject(scene.variants) ? scene.variants : (scene.variants = {});
        const bucket = isObject(variants[prop]) ? (variants[prop] as JsonObject) : (variants[prop] = {});
        if (args.override === null) {
          delete bucket[val];
          if (Object.keys(bucket).length === 0) delete variants[prop];
          if (Object.keys(variants).length === 0) delete scene.variants;
        } else if (isObject(args.override)) {
          bucket[val] = args.override;
        } else {
          throw new CommandError("override must be an object or null");
        }
      });
    },
  },
  {
    name: "scene3d.setBindings",
    title: "Set 3D reactive bindings",
    area: "scene3d",
    doc: "Replaces or clears (when bindings is null) scene3d.bindings for spring-smoothed hover/pointer reactive motion (+rotateY right, +rotateX down, +translateY up via 0.5-pointerY, clockwise tilt -rotateZ, additive: true for wave.phase/wave.secondaryPhase).",
    args: {
      doc: docArg,
      bindings: { type: "json", doc: "Array of binding objects ({ target|node, prop|field, expr, when?, motion|spring?, additive?, doc? }) or null to clear" },
    },
    run(context, args) {
      editScene(context, args, (scene) => {
        if (args.bindings === null) delete scene.bindings;
        else if (Array.isArray(args.bindings)) scene.bindings = args.bindings;
        else throw new CommandError("bindings must be an array or null");
      });
    },
  },
];
