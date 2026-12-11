// Theme material tokens (`theme.materials`, spec/bundle.md §1) and the `use` merge shared by the theme checker,
// the scene3d evaluator, Studio and the agent tools. One list of fields drives validation, editors and docs.
import type { Issue } from "./types.js";

/** How a material field is written. */
export type MaterialFieldKind = "scalar" | "color" | "texture" | "wrap" | "bool";

/** Which lobe or layer of the surface a field belongs to, for grouping in editors. */
export type MaterialFieldGroup =
  | "base"
  | "specular"
  | "sheen"
  | "fur"
  | "emission"
  | "opacity"
  | "coat"
  | "thinFilm"
  | "transmission"
  | "texture";

/** One material field: its kind, default, valid range and meaning. */
export interface MaterialFieldInfo {
  name: string;
  kind: MaterialFieldKind;
  group: MaterialFieldGroup;
  /** The value a runtime uses when neither the scene nor a theme token sets the field. */
  default: number | string | boolean;
  /** Smallest valid value (scalars). */
  min?: number;
  /** Largest valid value (scalars). Unbounded scalars give `uiMax` instead. */
  max?: number;
  /** Lower end of an editor slider for scalars without a hard minimum. */
  uiMin?: number;
  /** Upper end of an editor slider for scalars without a hard maximum. */
  uiMax?: number;
  doc: string;
}

/** Every field a `scene3d` material or a theme material token may set, in editor order. */
export const MATERIAL_FIELDS: readonly MaterialFieldInfo[] = [
  { name: "color", kind: "color", group: "base", default: "#FFFFFF", doc: "Base color (albedo for dielectrics, reflection color for metals)" },
  { name: "roughness", kind: "scalar", group: "base", default: 0.5, min: 0, max: 1, doc: "Microsurface roughness: 0 mirror-sharp, 1 fully diffuse" },
  { name: "metalness", kind: "scalar", group: "base", default: 0, min: 0, max: 1, doc: "0 dielectric (plastic, glass, paint), 1 conductor (gold, chrome)" },
  { name: "anisotropy", kind: "scalar", group: "specular", default: 0, min: 0, max: 1, doc: "Stretches highlights along the surface tangent (brushed metal, satin, hair, vinyl grooves)" },
  { name: "anisotropyRotation", kind: "scalar", group: "specular", default: 0, uiMin: -3.1416, uiMax: 3.1416, doc: "Rotation of the anisotropy direction around the normal, in radians (0 = along the UV u axis)" },
  { name: "sheen", kind: "scalar", group: "sheen", default: 0, min: 0, max: 1, doc: "Soft grazing-angle fuzz layer (velvet, felt, peach skin, plush toys)" },
  { name: "sheenColor", kind: "color", group: "sheen", default: "#FFFFFF", doc: "Color of the sheen fuzz highlight" },
  { name: "sheenRoughness", kind: "scalar", group: "sheen", default: 0.5, min: 0, max: 1, doc: "Sheen spread: low = tight rim on silk/satin, high = broad velvet glow" },
  { name: "fur", kind: "scalar", group: "fur", default: 0, min: 0, uiMax: 0.2, doc: "Pile length in scene units: grows a fuzzy coat of strands (plush, fur, felt, moss); 0 = none" },
  { name: "furDensity", kind: "scalar", group: "fur", default: 160, min: 1, uiMax: 600, doc: "Fur strands per scene unit along the surface: higher = finer, denser pile" },
  { name: "furClump", kind: "scalar", group: "fur", default: 0.4, min: 0, max: 1, doc: "Gathers strands into tufts: 0 = an even pile, 1 = distinct clumps (wet or matted fur)" },
  { name: "furStiffness", kind: "scalar", group: "fur", default: 0.5, min: 0, max: 1, doc: "How strands resist bending: 0 = long and limp (droops, swings), 1 = stands straight and only quivers" },
  { name: "furDamping", kind: "scalar", group: "fur", default: 0.35, min: 0, max: 1, doc: "How fast the coat stops swinging after the object moves: low = wobbly plush, high = dense felt" },
  { name: "furFlow", kind: "scalar", group: "fur", default: 0, min: 0, max: 1, doc: "Combs the coat in one direction across the surface (the nap); 0 = strands lean at random" },
  { name: "furFlowRotation", kind: "scalar", group: "fur", default: 0, uiMin: -3.1416, uiMax: 3.1416, doc: "Comb direction around the normal, in radians (0 = along the UV u axis, like anisotropyRotation)" },
  { name: "furComb", kind: "scalar", group: "fur", default: 0, min: 0, max: 1, doc: "Combs the coat downhill so it lies flat the way plush does, on every part the same way; 0 = strands stand out" },
  { name: "furSeam", kind: "scalar", group: "fur", default: 1, min: 0, uiMax: 3, doc: "Shortens the fur, over this many pile lengths, where another piece cuts into the surface, so seams don't poke through; 0 = off" },
  { name: "furCurl", kind: "scalar", group: "fur", default: 0.25, min: 0, max: 1, doc: "Winds each strand around its path: 0 = straight, 1 = curly (lamb's wool)" },
  { name: "furStrands", kind: "scalar", group: "fur", default: 0.5, min: 0, max: 1, doc: "Soft wisps of real strands around the coat's outline: 0 = none, 1 = a full fringe" },
  { name: "emissive", kind: "color", group: "emission", default: "#000000", doc: "Self-illumination color" },
  { name: "emissiveIntensity", kind: "scalar", group: "emission", default: 0, min: 0, uiMax: 10, doc: "Emissive strength (1 when emissive is set and this is not)" },
  { name: "opacity", kind: "scalar", group: "opacity", default: 1, min: 0, max: 1, doc: "Alpha coverage; below 1 renders in the translucent pass" },
  { name: "clearcoat", kind: "scalar", group: "coat", default: 0, min: 0, max: 1, doc: "Glossy lacquer layer strength (car paint, glazed ceramic)" },
  { name: "iridescence", kind: "scalar", group: "thinFilm", default: 0, min: 0, max: 1, doc: "View-angle thin-film rainbow sheen (soap bubble, pearl, holo foil)" },
  { name: "transmission", kind: "scalar", group: "transmission", default: 0, min: 0, max: 1, doc: "Light passing through the surface with refraction (glass, water, crystal)" },
  { name: "ior", kind: "scalar", group: "transmission", default: 1.5, min: 1, max: 2.5, doc: "Index of refraction: 1.33 water, 1.5 glass, 1.77 sapphire, 2.42 diamond" },
  { name: "thickness", kind: "scalar", group: "transmission", default: 0.5, min: 0, uiMax: 3, doc: "Optical volume thickness in scene units (refraction bend and absorption depth); 0 = thin-walled film (soap bubble): no bend, body or absorption" },
  { name: "dispersion", kind: "scalar", group: "transmission", default: 0, min: 0, uiMax: 30, doc: "Prism rainbow split of refracted light" },
  { name: "attenuationColor", kind: "color", group: "transmission", default: "#FFFFFF", doc: "Color light takes on as it travels through the volume" },
  { name: "attenuationDistance", kind: "scalar", group: "transmission", default: 2.5, min: 0.01, uiMax: 10, doc: "Distance at which light is tinted to attenuationColor, in scene units" },
  { name: "texture", kind: "texture", group: "texture", default: "", doc: "procedural:<name> or slot:<name> image texture" },
  { name: "wrap", kind: "wrap", group: "texture", default: "clamp", doc: "Texture wrap: clamp or repeat" },
  { name: "doubleSided", kind: "bool", group: "texture", default: false, doc: "Render back faces too" },
];

/** Built-in procedural textures a material's `texture` may name (`procedural:<name>`). */
export const PROCEDURAL_TEXTURES = [
  "pageEdges",
  "linenCloth",
  "paperGrain",
  "brushedMetal",
  "radialMetal",
  "knurledEdge",
  "holoFoil",
  "starfield",
] as const;

/** A material token as the theme writes it: material fields with literal values, an optional `use` base and a doc note. */
export interface ThemeMaterialToken {
  /** `token:material.<path>`: start from another theme material and override its fields. */
  use?: string;
  doc?: string;
  color?: string;
  texture?: string;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  opacity?: number;
  clearcoat?: number;
  iridescence?: number;
  sheen?: number;
  sheenColor?: string;
  sheenRoughness?: number;
  fur?: number;
  furDensity?: number;
  furClump?: number;
  furStiffness?: number;
  furDamping?: number;
  furFlow?: number;
  furFlowRotation?: number;
  furComb?: number;
  furSeam?: number;
  furCurl?: number;
  furStrands?: number;
  anisotropy?: number;
  anisotropyRotation?: number;
  transmission?: number;
  ior?: number;
  thickness?: number;
  dispersion?: number;
  attenuationColor?: string;
  attenuationDistance?: number;
  wrap?: "clamp" | "repeat";
  doubleSided?: boolean;
}

const FIELD_BY_NAME = new Map(MATERIAL_FIELDS.map((f) => [f.name, f]));
const HEX = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const TOKEN_PATH = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The theme token path a `use` value names (`token:material.glass.clear` → `material.glass.clear`), or undefined. */
export function materialUseToken(use: unknown): string | undefined {
  if (typeof use !== "string" || !use.startsWith("token:")) return undefined;
  const token = use.slice(6);
  return TOKEN_PATH.test(token) ? token : undefined;
}

/**
 * Checks the `materials` section of a theme: field kinds and ranges, literal values only, colors that are hex or
 * name a theme color, and `use` chains that name existing materials without cycles.
 */
export function checkThemeMaterials(materials: unknown, colors: Record<string, unknown>, issues: Issue[]): void {
  const fail = (path: string, message: string) => issues.push({ path, message });
  if (!isObject(materials)) {
    fail("materials", "Must be an object of material tokens");
    return;
  }
  for (const [name, entry] of Object.entries(materials)) {
    const path = `materials.${name}`;
    if (!TOKEN_PATH.test(name)) fail(path, `"${name}" is not a token path`);
    if (!isObject(entry)) {
      fail(path, "Must be an object");
      continue;
    }
    for (const [key, value] of Object.entries(entry)) {
      const fp = `${path}.${key}`;
      if (key === "doc") {
        if (typeof value !== "string") fail(fp, "Must be a string");
        continue;
      }
      if (key === "use") {
        const token = materialUseToken(value);
        if (!token) fail(fp, 'Must be "token:<material path>"');
        else if (!(token in materials)) fail(fp, `No material named ${JSON.stringify(token)}`);
        continue;
      }
      const field = FIELD_BY_NAME.get(key);
      if (!field) {
        fail(fp, `Unknown material field "${key}"`);
        continue;
      }
      checkFieldValue(field, value, fp, colors, fail);
    }
  }
  // `use` cycles
  for (const name of Object.keys(materials)) {
    const seen = new Set<string>([name]);
    let current: unknown = materials[name];
    while (isObject(current) && current.use !== undefined) {
      const next = materialUseToken(current.use);
      if (!next || !(next in materials)) break;
      if (seen.has(next)) {
        fail(`materials.${name}.use`, `Material "use" chain loops back to "${next}"`);
        break;
      }
      seen.add(next);
      current = materials[next];
    }
  }
}

function checkFieldValue(
  field: MaterialFieldInfo,
  value: unknown,
  path: string,
  colors: Record<string, unknown>,
  fail: (path: string, message: string) => void,
): void {
  switch (field.kind) {
    case "scalar": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        fail(path, "Needs a number (theme materials take literal values, not expressions)");
        return;
      }
      if (field.min !== undefined && value < field.min) fail(path, `Must be at least ${field.min}`);
      if (field.max !== undefined && value > field.max) fail(path, `Must be at most ${field.max}`);
      return;
    }
    case "color": {
      if (typeof value !== "string") {
        fail(path, "Needs a #rrggbb, #rrggbbaa or token: color");
        return;
      }
      const head = value.split(/\s+/)[0] ?? "";
      if (head.startsWith("token:")) {
        if (!(head.slice(6) in colors)) fail(path, `No color named ${JSON.stringify(head.slice(6))}`);
      } else if (!HEX.test(head) && !head.startsWith("slot:")) {
        fail(path, "Needs a #rrggbb, #rrggbbaa, token: or slot: color");
      }
      return;
    }
    case "texture": {
      if (typeof value !== "string") {
        fail(path, "Needs a procedural:<name> or slot:<name> texture");
        return;
      }
      if (value.startsWith("procedural:")) {
        if (!(PROCEDURAL_TEXTURES as readonly string[]).includes(value.slice(11))) fail(path, `Unknown procedural texture "${value.slice(11)}"`);
      } else if (!value.startsWith("slot:")) {
        fail(path, "Needs a procedural:<name> or slot:<name> texture");
      }
      return;
    }
    case "wrap":
      if (value !== "clamp" && value !== "repeat") fail(path, 'Must be "clamp" or "repeat"');
      return;
    case "bool":
      if (typeof value !== "boolean") fail(path, "Must be true or false");
      return;
  }
}

/**
 * The fields of the theme material `token` (without `token:`) with its `use` chain applied, without `use` or `doc`,
 * or undefined when the theme has no such material. A chain that loops stops at the first repeat.
 */
export function flattenThemeMaterial(
  materials: Record<string, ThemeMaterialToken> | undefined,
  token: string,
): Omit<ThemeMaterialToken, "use" | "doc"> | undefined {
  if (!materials || !(token in materials)) return undefined;
  const chain: ThemeMaterialToken[] = [];
  const seen = new Set<string>();
  let name: string | undefined = token;
  while (name !== undefined && materials[name] && !seen.has(name)) {
    seen.add(name);
    const entry: ThemeMaterialToken = materials[name]!;
    chain.unshift(entry);
    name = materialUseToken(entry.use);
  }
  const out: Record<string, unknown> = {};
  for (const entry of chain) {
    for (const [k, v] of Object.entries(entry)) if (k !== "use" && k !== "doc" && v !== undefined) out[k] = v;
  }
  return out as Omit<ThemeMaterialToken, "use" | "doc">;
}

/**
 * A scene material with its `use` applied: the theme material's fields under the scene's own. The result has no
 * `use`. An unknown token leaves only the scene's fields (`bba validate` reports it).
 */
export function applyMaterialUse<M extends { use?: string }>(
  material: M,
  themeMaterials: Record<string, ThemeMaterialToken> | undefined,
): Omit<M, "use"> {
  const { use, ...own } = material;
  const token = materialUseToken(use);
  if (!token) return own;
  const base = flattenThemeMaterial(themeMaterials, token);
  return base ? ({ ...base, ...own } as Omit<M, "use">) : own;
}

/** A compact starter library for new themes (Studio's "Seed Starter Materials"). */
export const STARTER_MATERIALS: Record<string, ThemeMaterialToken> = {
  "material.plastic.matte": {"color": "#E9EAEE", "roughness": 0.62, "metalness": 0, "doc": "Matte injection-molded plastic: soft broad highlight, no coat"},
  "material.plastic.glossy": {"color": "#E9EAEE", "roughness": 0.22, "metalness": 0, "clearcoat": 0.35, "doc": "Glossy toy plastic: tight highlight with a thin lacquer"},
  "material.rubber.softTouch": {"color": "#2B2D33", "roughness": 0.92, "metalness": 0, "doc": "Soft-touch rubber / silicone: almost no highlight"},
  "material.ceramic.glazed": {"color": "#F4F1EA", "roughness": 0.42, "metalness": 0, "clearcoat": 1, "doc": "Glazed ceramic: diffuse body under a mirror glaze"},
  "material.metal.chrome": {"color": "#C4C5C4", "roughness": 0.06, "metalness": 1, "doc": "Polished chrome: mirror conductor"},
  "material.metal.gold": {"color": "#FFE39D", "roughness": 0.16, "metalness": 1, "doc": "Polished gold"},
  "material.metal.brushedSteel": {"color": "#C5C7C8", "texture": "procedural:brushedMetal", "roughness": 0.36, "metalness": 1, "anisotropy": 0.85, "wrap": "repeat", "doc": "Brushed stainless steel: streaks with highlights stretched along the grain"},
  "material.fabric.velvet": {"color": "#5B1A3A", "roughness": 0.95, "metalness": 0, "sheen": 1, "sheenColor": "#E8A6C4", "sheenRoughness": 0.4, "fur": 0.012, "furDensity": 220, "doc": "Velvet: dark body under a short, dense pile with a bright grazing-angle glow"},
  "material.paint.car": {"color": "#B3122E", "roughness": 0.38, "metalness": 0.55, "clearcoat": 1, "doc": "Car paint: metallic base under a mirror clearcoat"},
  "material.glass.clear": {"color": "#FFFFFF", "roughness": 0.02, "metalness": 0, "transmission": 1, "ior": 1.5, "thickness": 0.5, "attenuationColor": "#FFFFFF", "attenuationDistance": 2.5, "doc": "Clear window glass"},
  "material.glass.frosted": {"use": "token:material.glass.clear", "roughness": 0.42, "doc": "Frosted / sandblasted glass"},
  "material.glass.prism": {"color": "#FFFFFF", "roughness": 0.02, "metalness": 0, "clearcoat": 1, "iridescence": 0.14, "transmission": 1, "ior": 2.0, "thickness": 1.45, "dispersion": 22, "attenuationColor": "#EEF4FF", "attenuationDistance": 3.0, "opacity": 0.96, "doc": "Dispersive prism crystal with rainbow refraction (Agimator glass mark)"},
  "material.pearl.lustre": {"color": "#F3EEE6", "roughness": 0.3, "metalness": 0, "clearcoat": 0.6, "iridescence": 0.55, "doc": "Pearl: soft lustre with a pastel thin-film"},
  "material.light.neon": {"color": "#FFFFFF", "roughness": 0.4, "metalness": 0, "emissive": "#FF2D95", "emissiveIntensity": 3, "doc": "Neon tube: saturated glow"},
};
