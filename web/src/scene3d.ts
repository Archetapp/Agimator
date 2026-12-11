import {
  bindingMatchesWhen,
  resolveBindingSpring,
  stepSpring,
  type BindingSpringSpec,
  type BindingSpringState,
} from "./component-bindings.js";
import { isToneMapping, TONE_MAPPINGS, type ToneMapping } from "./tone-mapping.js";
import { hsbToRgb, resolveColorRef, rgbToHsb } from "./component-color.js";
import { interpolatePathData, isValidPathData } from "./component-path.js";
import type { PropValue } from "./component.js";
import { evaluateExpression, RESERVED_NAMES } from "./expr.js";
import { applyMaterialUse, materialUseToken } from "./material.js";
import { scene3DLocalMatrix, scene3DNodeHead, scene3DParents, scene3DWorldMatrices, skinScene3DMeshes, solveScene3DRig, type RigMat4 } from "./scene3d-rig.js";
import type { Scene3DWind } from "./scene3d-fur.js";
import { parseHexColor, type Theme } from "./theme.js";
import type { ColorResolver, Frame, Issue, RGBA, Timeline } from "./types.js";
import { sampleTimeline } from "./evaluate.js";

export type ScalarExpr = number | string;
export type Vec3Expr = [ScalarExpr, ScalarExpr, ScalarExpr];
export type Vec3 = [number, number, number];

export type Scene3DNodeType =
  | "group"
  | "box"
  | "roundedBoard"
  | "plane"
  | "cylinder"
  | "sphere"
  | "waveSphere"
  | "torus"
  | "lathe"
  | "extrude"
  | "tube"
  | "sparkle"
  | "mesh"
  | "peelingSheet"
  | "joint";

export type Scene3DEnvironment = "studio" | "warmJewelry" | "dramaticDark" | "softPastel";

export type Vec2Expr = [ScalarExpr, ScalarExpr];
export type Vec2 = [number, number];

export interface RawScene3DCamera {
  fov?: ScalarExpr;
  near?: ScalarExpr;
  far?: ScalarExpr;
  position?: Vec3Expr;
  lookAt?: Vec3Expr;
}

export interface RawScene3DLight {
  type: "directional" | "ambient";
  intensity?: ScalarExpr;
  color?: string;
  rotation?: Vec3Expr;
  doc?: string;
}

export interface RawScene3DComponentSync {
  /** Forward scene3d state name as component state (or map scene state -> component state). */
  syncState?: boolean | Record<string, string>;
  /** Forward scene3d props (or map scene prop -> component prop). */
  syncProps?: boolean | Record<string, string>;
  /** Forward hover & pointerX/pointerY to the 2D component's bindings and hover state. */
  syncPointer?: boolean;
  /** Forward active scene3d action/state timeline playback to a matching component timeline. */
  syncTimeline?: boolean | Record<string, string>;
  /** Offscreen texture resolution in pixels (default 512). */
  resolution?: number;
}

export interface RawScene3DWave {
  lobes?: ScalarExpr;
  amplitude?: ScalarExpr;
  phase?: ScalarExpr;
  secondaryLobes?: ScalarExpr;
  secondaryAmplitude?: ScalarExpr;
  secondaryPhase?: ScalarExpr;
}

export interface Scene3DWave {
  lobes: number;
  amplitude: number;
  phase: number;
  secondaryLobes: number;
  secondaryAmplitude: number;
  secondaryPhase: number;
}

export interface RawScene3DMaterial {
  /** `token:material.<path>`: start from a theme material token and override its fields (top-level materials only). */
  use?: string;
  color?: string;
  texture?: string;
  componentSync?: RawScene3DComponentSync;
  roughness?: ScalarExpr;
  metalness?: ScalarExpr;
  /** Optional self-illumination color (#rrggbb, token:, or slot:) for glowing gems, cores, and screens. */
  emissive?: string;
  /** Emissive strength (defaults to 1 when `emissive` is set, 0 otherwise). */
  emissiveIntensity?: ScalarExpr;
  /** Material opacity in [0, 1] (< 1 renders in a depth-sorted translucent glass/crystal pass). */
  opacity?: ScalarExpr;
  /** Glossy clearcoat lacquer layer strength in [0, 1]. */
  clearcoat?: ScalarExpr;
  /** View-angle thin-film iridescence / holographic rainbow sheen in [0, 1]. */
  iridescence?: ScalarExpr;
  /** Soft grazing-angle fuzz layer (velvet, felt, plush) in [0, 1] (KHR_materials_sheen / OpenPBR fuzz). */
  sheen?: ScalarExpr;
  /** Sheen highlight color (#rrggbb, token:, or slot:); default white. */
  sheenColor?: string;
  /** Sheen spread in [0, 1]: low = tight silk rim, high = broad velvet glow (default 0.5). */
  sheenRoughness?: ScalarExpr;
  /** Fur pile length in scene units (0 = none): the renderer grows shells of strands over the surface. */
  fur?: ScalarExpr;
  /** Fur strands per scene unit along the surface (default 160). */
  furDensity?: ScalarExpr;
  /** In [0, 1]: gathers fur strands into tufts (default 0.4). */
  furClump?: ScalarExpr;
  /** In [0, 1]: how fur resists bending under gravity, wind and motion (default 0.5). */
  furStiffness?: ScalarExpr;
  /** In [0, 1]: damping of the fur's swing after the object moves (default 0.35). */
  furDamping?: ScalarExpr;
  /** In [0, 1]: combs the fur along the surface (default 0). */
  furFlow?: ScalarExpr;
  /** Comb direction around the normal in radians (0 = along the mesh's UV u axis). */
  furFlowRotation?: ScalarExpr;
  /** In [0, 1]: combs the fur downhill in the scene's starting pose, so it lies flat (default 0). */
  furComb?: ScalarExpr;
  /** Pile lengths over which fur shortens where another piece cuts into the surface (default 1; 0 = off). */
  furSeam?: ScalarExpr;
  /** In [0, 1]: winds each strand around its path (default 0.25). */
  furCurl?: ScalarExpr;
  /** In [0, 1]: soft outline strands around the coat (default 0.5; 0 = none). */
  furStrands?: ScalarExpr;
  /** Specular stretch along the surface tangent in [0, 1] (brushed metal, satin, hair; KHR_materials_anisotropy). */
  anisotropy?: ScalarExpr;
  /** Anisotropy direction rotation around the normal in radians (0 = along the mesh's UV u axis). */
  anisotropyRotation?: ScalarExpr;
  /** Physically-based optical transmission in [0, 1] (> 0 refracts background & scene behind mesh). */
  transmission?: ScalarExpr;
  /** Index of refraction in [1.0, 2.5] (1.5 glass, 2.0 crystal/flint glass, 2.4 diamond). */
  ior?: ScalarExpr;
  /** Optical volume thickness (scene units) controlling refraction displacement & Beer-Lambert absorption. */
  thickness?: ScalarExpr;
  /** Spectral chromatic dispersion strength (>= 0) splitting R/G/B refracted rays for prism caustics. */
  dispersion?: ScalarExpr;
  /** Beer-Lambert volume absorption tint (#rrggbb, token:, or slot:) for transmissive glass. */
  attenuationColor?: string;
  /** Beer-Lambert attenuation distance in scene units (> 0, default 2.5). */
  attenuationDistance?: ScalarExpr;
  wrap?: "clamp" | "repeat";
  doubleSided?: boolean;
  doc?: string;
}

/** True for a dense skin weight row (`jointCount` non-negative numbers) or a sparse one (`[jointIndex, weight]` pairs). */
export function isScene3DSkinWeightRow(row: unknown, jointCount: number): boolean {
  if (!Array.isArray(row)) return false;
  if (row.length > 0 && row.every((x) => typeof x === "number")) return row.length === jointCount && row.every((x) => x >= 0);
  const seen = new Set<number>();
  return row.every((pair) => {
    if (!Array.isArray(pair) || pair.length !== 2) return false;
    const [j, w] = pair as unknown[];
    if (typeof j !== "number" || !Number.isInteger(j) || j < 0 || j >= jointCount || seen.has(j)) return false;
    seen.add(j);
    return typeof w === "number" && w >= 0;
  });
}

/** A skin weight row as one weight per joint: sparse `[jointIndex, weight]` pairs expand, unlisted joints weigh 0. */
export function denseScene3DSkinWeightRow(row: number[] | Array<[number, number]>, jointCount: number): number[] {
  if (row.length === 0 || typeof row[0] === "number") return [...(row as number[])];
  const out = new Array<number>(jointCount).fill(0);
  for (const [j, w] of row as Array<[number, number]>) if (j >= 0 && j < jointCount) out[j] = w;
  return out;
}

/** Linear-blend skin binding (spec/scene3d.md §5.5). */
export interface RawScene3DSkin {
  /** Joint (or any node) names whose motion deforms this surface. */
  joints: string[];
  /**
   * `"auto"` (default): weights from joint-bone proximity. `mesh` nodes may list one row per vertex, either dense (one
   * number per joint) or sparse (`[jointIndex, weight]` pairs, the form glTF imports write).
   */
  weights?: "auto" | Array<number[] | Array<[number, number]>>;
  /** Most joints that may move one vertex (1–4, default 4). */
  influences?: number;
  /** Auto-weight distance falloff exponent (default 4): higher gives sharper bends at joints. */
  falloff?: number;
}

export interface RawScene3DNode {
  name: string;
  type: Scene3DNodeType;
  doc?: string;
  position?: Vec3Expr;
  rotation?: Vec3Expr;
  scale?: Vec3Expr;
  /** Local point that rotation and scale turn about (default `[0, 0, 0]`), separate from `position`. */
  pivot?: Vec3Expr;
  /** Bone length along local `+Y` from the pivot for a `joint` with no child joint (auto-weights, spring tips). */
  length?: ScalarExpr;
  /** Linear-blend skinning: bends this surface with the listed joints. */
  skin?: RawScene3DSkin;
  visible?: boolean;
  blendTrack?: string;
  liftTrack?: string;
  width?: ScalarExpr;
  height?: ScalarExpr;
  depth?: ScalarExpr;
  radius?: ScalarExpr;
  /** Equatorial XY radius for `waveSphere` nodes (defaults to `radius`). */
  radiusXY?: ScalarExpr;
  /** Front/back Z depth radius for `waveSphere` nodes (defaults to `radiusXY`). */
  radiusZ?: ScalarExpr;
  /** Latitudinal ring count for `waveSphere` nodes. */
  latSegments?: ScalarExpr;
  /** Procedural two-harmonic surface wave deformation for `waveSphere` nodes. */
  wave?: RawScene3DWave;
  /**
   * Named morph targets / blendshapes: one `[x, y, z]` per vertex for `mesh`, per `path` control point for `tube`, or
   * one `[r, y]` per `profile` point for `lathe`. Driven by `morph.<name>` channels.
   */
  morphTargets?: Record<string, Vec3Expr[] | Vec2Expr[]>;
  /** Initial morph target weights for `mesh`, `tube` or `lathe` nodes. */
  morphWeights?: Record<string, ScalarExpr>;
  /** Optional target node name (`waveSphere`, `sphere`, or `mesh`) whose front curved surface this node conforms to. */
  conformTo?: string;
  /**
   * Authoring hint: the node (or group/joint subtree) this part must stay touching, e.g. a mouth opening on its lip
   * line. Rendering ignores it; `analyzeScene3DMotion` reports `detached_feature` when the two drift apart.
   */
  attachTo?: string;
  /** Outward surface normal lift offset when `conformTo` is set (default `0.005`). */
  conformOffset?: ScalarExpr;
  /** Optional shorthand action/event name invoked when this node is directly tapped via 3D raycasting. */
  tap?: string;
  /** Optional pointer-down anticipation state entered when this node is pressed. */
  pressedState?: string;
  tubeRadius?: ScalarExpr;
  spineRadius?: ScalarExpr;
  outerRadius?: ScalarExpr;
  chamferRadius?: ScalarExpr;
  segments?: ScalarExpr;
  tubeSegments?: ScalarExpr;
  flatShading?: boolean;
  /** 2D [radius, y] revolution profile for `lathe` nodes (revolved around the Y axis). */
  profile?: Vec2Expr[];
  /** 2D [x, y] closed polygon contour for `extrude` nodes (extruded along Z by `depth`). */
  points?: Vec2Expr[];
  /** Optional 2D hole contours for `extrude` nodes (when using `points`; SVG `d` detects holes automatically). */
  holes?: Vec2Expr[][];
  /** SVG path string (`M`, `L`, `H`, `V`, `C`, `S`, `Q`, `T`, `A`, `Z`) for curved `extrude` nodes (multi-subpath `evenodd` holes supported). */
  d?: string;
  /** Number of bevel profile segments per front/back edge for `extrude` nodes (default 6 when smooth). */
  bevelSegments?: ScalarExpr;
  /** Number of sampled segments per cubic/quadratic/arc curve in SVG `d` paths (default 12). */
  curveSegments?: ScalarExpr;
  /** When true, centers an `extrude` node's XY bounding box at (0, 0). */
  center?: boolean;
  /** When true, flips Y coordinates (SVG Y-down -> 3D Y-up) for an `extrude` node. */
  flipY?: boolean;
  /** 3D [x, y, z] spline control points for `tube` nodes. */
  path?: Vec3Expr[];
  /** Whether a `tube` spline loops closed. */
  closed?: boolean;
  /** Star flare size for `sparkle` billboard nodes. */
  size?: ScalarExpr;
  /** Twinkle phase offset (radians) for `sparkle` nodes. */
  phase?: ScalarExpr;
  /** Twinkle frequency (cycles/sec) for `sparkle` nodes. */
  speed?: ScalarExpr;
  /** 3D [x, y, z] vertex positions for custom `mesh` nodes. */
  vertices?: Vec3Expr[];
  /** Polygon face index lists (each >= 3 vertex indices) for custom `mesh` nodes. */
  faces?: number[][];
  cols?: ScalarExpr;
  rows?: ScalarExpr;
  maxAngle?: ScalarExpr;
  curlBoost?: ScalarExpr;
  peel?: ScalarExpr;
  arch?: ScalarExpr;
  curl?: ScalarExpr;
  cornerCurl?: ScalarExpr;
  materials?: string[];
  children?: RawScene3DNode[];
}

export interface RawScene3DNodePose {
  translateX?: ScalarExpr;
  translateY?: ScalarExpr;
  translateZ?: ScalarExpr;
  rotateX?: ScalarExpr;
  rotateY?: ScalarExpr;
  rotateZ?: ScalarExpr;
  scaleX?: ScalarExpr;
  scaleY?: ScalarExpr;
  scaleZ?: ScalarExpr;
  peel?: ScalarExpr;
  arch?: ScalarExpr;
  curl?: ScalarExpr;
  cornerCurl?: ScalarExpr;
  "wave.lobes"?: ScalarExpr;
  "wave.amplitude"?: ScalarExpr;
  "wave.phase"?: ScalarExpr;
  "wave.secondaryLobes"?: ScalarExpr;
  "wave.secondaryAmplitude"?: ScalarExpr;
  "wave.secondaryPhase"?: ScalarExpr;
  d?: string;
  morphWeights?: Record<string, ScalarExpr>;
  materials?: string[];
  visible?: boolean;
  [key: `morph.${string}`]: ScalarExpr | undefined;
}

export interface RawScene3DState {
  doc?: string;
  timeline?: string;
  speed?: ScalarExpr;
  blendIn?: number | string;
  blendOut?: number | string;
  materials?: Record<string, Partial<RawScene3DMaterial>>;
  nodes?: Record<string, RawScene3DNodePose>;
  camera?: {
    position?: Vec3Expr;
    lookAt?: Vec3Expr;
    fov?: ScalarExpr;
  };
}

export interface RawScene3DProp {
  type: "enum" | "bool" | "number" | "string" | "text";
  values?: string[];
  default?: PropValue;
  min?: number;
  max?: number;
  doc?: string;
}

export interface RawScene3DVariantOverride {
  doc?: string;
  nodes?: Record<string, RawScene3DNodePose>;
  materials?: Record<string, Partial<RawScene3DMaterial>>;
}

export interface RawScene3DBinding {
  target?: string;
  node?: string;
  prop?: string;
  field?: string;
  expr: ScalarExpr;
  when?: Record<string, PropValue>;
  motion?: BindingSpringSpec;
  spring?: BindingSpringSpec;
  additive?: boolean;
  doc?: string;
}

export interface Scene3DBinding {
  target: string;
  prop: string;
  expr: ScalarExpr;
  when?: Record<string, PropValue>;
  motion?: BindingSpringSpec;
  additive?: boolean;
}

export interface RawScene3DTransition {
  from: string;
  to: string;
  timeline: string;
  target?: string;
  doc?: string;
}

export type RawScene3DConstraint =
  | {
      type: "clamp";
      node: string;
      prop: Scene3DNodeChannel;
      min?: ScalarExpr;
      max?: ScalarExpr;
    }
  | {
      type: "followMin";
      node: string;
      prop: Scene3DNodeChannel;
      sourceNode: string;
      sourceProp: Scene3DNodeChannel;
      offset?: ScalarExpr;
      max?: ScalarExpr;
    }
  | {
      type: "visibility";
      node: string;
      sourceNode: string;
      sourceProp: Scene3DNodeChannel;
      absGreaterThan?: ScalarExpr;
      absLessThan?: ScalarExpr;
    }
  | {
      type: "drive";
      node: string;
      prop: Scene3DNodeChannel;
      sourceNode: string;
      sourceProp: Scene3DNodeChannel;
      inputAbsMax: ScalarExpr;
      from: ScalarExpr;
      to: ScalarExpr;
    }
  | {
      type: "driveCamera";
      sourceNode: string;
      sourceProp: Scene3DNodeChannel;
      inputAbsMax: ScalarExpr;
      fromPosition: Vec3Expr;
      toPosition: Vec3Expr;
    }
  | {
      /** Two-bone analytic IK (spec/scene3d.md §6.3.1): bends `chain` so its end reaches `target`. */
      type: "ik";
      chain: [string, string];
      target: string;
      pole?: string;
      end?: string;
      weight?: ScalarExpr;
    }
  | {
      /** Holds a node at a world-space position while its parents move (feet planted while the body sways). */
      type: "pin";
      node: string;
      position?: Vec3Expr;
      axes?: string;
      weight?: ScalarExpr;
    }
  | {
      /** Damped-spring secondary motion: the node lags and overshoots its parent's motion (ears, belly, tails). */
      type: "springFollow";
      node: string;
      stiffness?: ScalarExpr;
      damping?: ScalarExpr;
      mass?: ScalarExpr;
      mode?: "rotate" | "translate";
      tip?: Vec3Expr;
      maxAngle?: ScalarExpr;
      maxDistance?: ScalarExpr;
      weight?: ScalarExpr;
    };

/** An animation layer (spec/scene3d.md §6.7): a timeline that drives only the masked nodes, with a weight. */
export interface RawScene3DLayer {
  name: string;
  mask: string[];
  timeline?: string;
  weight?: ScalarExpr;
  speed?: ScalarExpr;
  mode?: "override" | "additive";
  whenState?: string[];
  doc?: string;
}

export type Scene3DNodeChannel =
  | "translateX"
  | "translateY"
  | "translateZ"
  | "rotateX"
  | "rotateY"
  | "rotateZ"
  | "scaleX"
  | "scaleY"
  | "scaleZ"
  | "peel"
  | "arch"
  | "curl"
  | "cornerCurl"
  | "wave.lobes"
  | "wave.amplitude"
  | "wave.phase"
  | "wave.secondaryLobes"
  | "wave.secondaryAmplitude"
  | "wave.secondaryPhase"
  | `morph.${string}`;

export interface RawScene3DAction {
  timeline: string;
  /** Optional `peelingSheet` node name for page-turn actions; omit for general node-driven actions (spin, pop, wobble). */
  sheetNode?: string;
  target?: string;
  progressProp?: string;
  forward?: boolean;
  rockNode?: string;
  rockXProp?: string;
  rockYProp?: string;
  requireState?: string;
  /** Default runtime parameter values passed into the action timeline. */
  params?: Record<string, ScalarExpr>;
  /** Smooth pose crossfade in duration (ms or `"token:motion.*"`). */
  blendIn?: number | string;
  /** Smooth pose crossfade out duration (ms or `"token:motion.*"`). */
  blendOut?: number | string;
  /** Completion behavior: `"resumeStateTimeline"`, `"hold"`, or a target state name. */
  then?: string;
  doc?: string;
}

export interface RawScene3DIdle {
  timeline: string;
  speed?: ScalarExpr;
  whenState?: string[];
  doc?: string;
}

export interface RawScene3DOrbit {
  target: string;
  yawSensitivity?: ScalarExpr;
  pitchSensitivity?: ScalarExpr;
  minPitch?: ScalarExpr;
  maxPitch?: ScalarExpr;
  maxOrbitPitch?: ScalarExpr;
}

export interface RawScene3DTapRule {
  whenState?: string[];
  node?: string;
  minX?: number;
  maxX?: number;
  minY?: number;
  maxY?: number;
  pressedState?: string;
  transitionTo?: string;
  action?: string;
  params?: Record<string, ScalarExpr>;
  emit?: string;
}

export interface RawScene3DPressRule {
  whenState?: string[];
  node?: string;
  minX?: number;
  maxX?: number;
  minY?: number;
  maxY?: number;
  state: string;
}

export interface RawScene3DHoverConfig {
  state?: string;
}

export interface RawScene3DFlight {
  timeline: string;
  target?: string;
  progressProp?: string;
  baseStageSize?: number;
  stageWidthScale?: number;
  stageHeightScale?: number;
  openDelayMs?: number;
}

export interface RawScene3DShadow {
  enabled?: boolean;
  opacity?: ScalarExpr;
  radius?: ScalarExpr;
  offsetY?: ScalarExpr;
  liftScale?: ScalarExpr;
}

export interface Scene3DShadow {
  enabled: boolean;
  opacity: number;
  radius: number;
  offsetY: number;
  liftScale: number;
}

export interface RawScene3D {
  doc?: string;
  let?: Record<string, ScalarExpr>;
  /** Procedural studio lighting environment preset for reflections & ambiance. */
  environment?: Scene3DEnvironment;
  /**
   * View transform (RFC-11, spec/scene3d.md §4.1): how linear HDR light maps to the display. Khronos PBR Neutral
   * (`pbrNeutral`, the default), AgX, the ACES 2.0 tonescale, or a plain clip (`none`).
   */
  toneMapping?: ToneMapping;
  /** `false` turns off the ±½ LSB noise added before 8-bit output to keep dark gradients from banding. */
  dither?: boolean;
  /** The most EDR headroom (× SDR white) highlights may use on displays that have it; 1 (default) keeps SDR. */
  edrHeadroomMax?: number;
  /** Wind that bends fur and sends gust ripples across it (spec/scene3d.md §4.1, Fur motion). */
  wind?: { direction?: [number, number, number]; strength?: number; gust?: number };
  /** Optional transmission-only refraction backdrop (`slot:<name>`, `component:<name>`, or `procedural:starfield`). */
  backdrop?: string;
  camera?: RawScene3DCamera;
  lights?: RawScene3DLight[];
  materials?: Record<string, RawScene3DMaterial>;
  props?: Record<string, RawScene3DProp>;
  variants?: Record<string, Record<string, RawScene3DVariantOverride>>;
  nodes: RawScene3DNode[];
  initialState?: string;
  states?: Record<string, RawScene3DState>;
  transitions?: RawScene3DTransition[];
  constraints?: RawScene3DConstraint[];
  /** Animation layers: per-body-part timelines with masks and weights (spec/scene3d.md §6.7). */
  layers?: RawScene3DLayer[];
  bindings?: RawScene3DBinding[];
  actions?: Record<string, RawScene3DAction>;
  /** Optional looping ambient idle timeline layered on top of resting poses. */
  idle?: RawScene3DIdle;
  interaction?: {
    orbit?: RawScene3DOrbit;
    tap?: RawScene3DTapRule[];
    press?: RawScene3DPressRule[];
    hover?: RawScene3DHoverConfig;
  };
  flight?: RawScene3DFlight;
  shadow?: RawScene3DShadow;
}

// MARK: - Resolved Scene3D structures

export interface Scene3DCamera {
  fov: number;
  near: number;
  far: number;
  position: Vec3;
  lookAt: Vec3;
}

export interface Scene3DLight {
  type: "directional" | "ambient";
  intensity: number;
  color: RGBA;
  colorSlot?: string;
  rotation: Vec3;
}

export interface Scene3DMaterial {
  name: string;
  color: RGBA;
  colorSlot?: string;
  textureSlot?: string;
  componentTexture?: string;
  componentSync?: RawScene3DComponentSync;
  proceduralTexture?: string;
  roughness: number;
  metalness: number;
  emissive: RGBA;
  emissiveIntensity: number;
  opacity: number;
  clearcoat: number;
  iridescence: number;
  sheen: number;
  sheenColor: RGBA;
  sheenRoughness: number;
  fur: number;
  furDensity: number;
  furClump: number;
  furStiffness: number;
  furDamping: number;
  furFlow: number;
  furFlowRotation: number;
  furComb: number;
  furSeam: number;
  furCurl: number;
  furStrands: number;
  anisotropy: number;
  anisotropyRotation: number;
  transmission: number;
  ior: number;
  thickness: number;
  dispersion: number;
  attenuationColor: RGBA;
  attenuationDistance: number;
  wrap: "clamp" | "repeat";
  doubleSided: boolean;
}

export interface Scene3DNodeTransform {
  translateX: number;
  translateY: number;
  translateZ: number;
  rotateX: number;
  rotateY: number;
  rotateZ: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  peel: number;
  arch: number;
  curl: number;
  cornerCurl: number;
  peelForward?: boolean;
  waveLobes: number;
  waveAmplitude: number;
  wavePhase: number;
  waveSecondaryLobes: number;
  waveSecondaryAmplitude: number;
  waveSecondaryPhase: number;
  d?: string;
  morphWeights?: Record<string, number>;
  materials?: string[];
  visible: boolean;
}

export interface Scene3DExtrudeShape {
  outer: Vec2[];
  holes: Vec2[][];
}

export interface Scene3DSkin {
  joints: string[];
  /** Explicit per-source-vertex weights (`mesh` only), one row per vertex, one column per joint; rows sum to 1. */
  weights?: number[][];
  influences: number;
  falloff: number;
}

export interface Scene3DNode {
  name: string;
  type: Scene3DNodeType;
  base: Scene3DNodeTransform;
  /** Local rotation/scale center (default `[0, 0, 0]`). */
  pivot: Vec3;
  /** Joint bone length along local `+Y` (0 when unset). */
  length: number;
  skin?: Scene3DSkin;
  blendTrack: string;
  liftTrack?: string;
  width: number;
  height: number;
  depth: number;
  radius: number;
  radiusXY: number;
  radiusZ: number;
  latSegments: number;
  wave?: Scene3DWave;
  morphTargets?: Record<string, Vec3[] | Vec2[]>;
  conformTo?: string;
  conformOffset: number;
  /** Node whose geometry this one must stay touching (diagnostics only). */
  attachTo?: string;
  tap?: string;
  pressedState?: string;
  tubeRadius: number;
  spineRadius: number;
  outerRadius: number;
  chamferRadius: number;
  segments: number;
  tubeSegments: number;
  flatShading: boolean;
  profile: Vec2[];
  points: Vec2[];
  holes: Vec2[][];
  shapes: Scene3DExtrudeShape[];
  bevelSegments: number;
  curveSegments: number;
  center: boolean;
  flipY: boolean;
  d?: string;
  path: Vec3[];
  closed: boolean;
  size: number;
  phase: number;
  speed: number;
  vertices: Vec3[];
  faces: number[][];
  cols: number;
  rows: number;
  maxAngle: number;
  curlBoost: number;
  materials: string[];
  children: Scene3DNode[];
}

export interface Scene3DStatePose {
  nodes: Record<string, Scene3DNodeTransform>;
  cameraPosition: Vec3;
  cameraLookAt: Vec3;
  cameraFov: number;
  timeline?: string;
  speed: number;
  blendIn?: number | string;
  blendOut?: number | string;
  materials?: Record<string, Scene3DMaterial>;
}

export type Scene3DRigConstraintType = "ik" | "pin" | "springFollow";

export interface Scene3DConstraint {
  type: "clamp" | "followMin" | "visibility" | "drive" | "driveCamera" | Scene3DRigConstraintType;
  node: string;
  prop?: Scene3DNodeChannel;
  sourceNode?: string;
  sourceProp?: Scene3DNodeChannel;
  min?: number;
  max?: number;
  offset?: number;
  absGreaterThan?: number;
  absLessThan?: number;
  inputAbsMax?: number;
  from?: number;
  to?: number;
  fromPosition?: Vec3;
  toPosition?: Vec3;
  // Rig constraints (`ik`, `pin`, `springFollow`), solved once per rendered frame (spec/scene3d.md §6.3.1).
  chain?: [string, string];
  target?: string;
  pole?: string;
  end?: string;
  /** World position a `pin` holds (default: the node's bind-pose world pivot). */
  position?: Vec3;
  /** World axes a `pin` holds, any of `x`, `y`, `z` (default `"xyz"`). */
  axes?: string;
  weight?: number;
  stiffness?: number;
  damping?: number;
  mass?: number;
  mode?: "rotate" | "translate";
  tip?: Vec3;
  maxAngle?: number;
  maxDistance?: number;
}

export interface Scene3DLayer {
  name: string;
  mask: string[];
  timeline?: string;
  weight: number;
  speed: number;
  mode: "override" | "additive";
  whenState?: string[];
}

export interface Scene3DAction {
  name: string;
  timeline: string;
  sheetNode?: string;
  target: string;
  progressProp: string;
  forward: boolean;
  rockNode?: string;
  rockXProp?: string;
  rockYProp?: string;
  requireState?: string;
  params?: Record<string, number>;
  blendIn?: number | string;
  blendOut?: number | string;
  then?: string;
}

export interface Scene3DIdle {
  timeline: string;
  speed: number;
  whenState?: string[];
}

export interface Scene3DOrbitConfig {
  target: string;
  yawSensitivity: number;
  pitchSensitivity: number;
  minPitch: number;
  maxPitch: number;
  maxOrbitPitch: number;
}

export interface Scene3D {
  scope: Record<string, number>;
  environment: Scene3DEnvironment;
  /** The view transform; undefined renders as `pbrNeutral`. */
  toneMapping?: ToneMapping;
  dither: boolean;
  edrHeadroomMax: number;
  /** The scene's wind; absent when it sets none. */
  wind?: Scene3DWind;
  backdropSlot?: string;
  backdropComponent?: string;
  backdropProcedural?: string;
  camera: Scene3DCamera;
  lights: Scene3DLight[];
  materials: Record<string, Scene3DMaterial>;
  propDefs: Record<string, RawScene3DProp>;
  resolvedProps: Record<string, PropValue>;
  variants: Record<string, Record<string, RawScene3DVariantOverride>>;
  nodes: Scene3DNode[];
  nodeMap: Record<string, Scene3DNode>;
  initialState: string;
  states: Record<string, Scene3DStatePose>;
  transitions: RawScene3DTransition[];
  /** Channel constraints, re-applied after every pose stage. */
  constraints: Scene3DConstraint[];
  /** Rig constraints (`ik`, `pin`, `springFollow`) in document order, solved once per rendered frame. */
  rigConstraints: Scene3DConstraint[];
  layers: Scene3DLayer[];
  bindings: Scene3DBinding[];
  actions: Record<string, Scene3DAction>;
  idle?: Scene3DIdle;
  orbit?: Scene3DOrbitConfig;
  tapRules: RawScene3DTapRule[];
  pressRules: RawScene3DPressRule[];
  hover?: RawScene3DHoverConfig;
  flight?: Required<RawScene3DFlight>;
  shadow?: Scene3DShadow;
}

export interface Scene3DPeelState {
  sheetNode: string;
  active: boolean;
  progress: number;
  forward: boolean;
}

export interface Scene3DEvaluatedPose {
  nodes: Record<string, Scene3DNodeTransform>;
  /** Set by `solveScene3DRig`: rig constraints already ran on this pose, so another solve leaves it as is. */
  rigSolved?: boolean;
  cameraPosition: Vec3;
  cameraLookAt: Vec3;
  cameraFov: number;
  peel?: Scene3DPeelState;
  materials?: Record<string, Scene3DMaterial>;
}

export interface Scene3DRaycastHit {
  node: string;
  ancestors: string[];
  distance: number;
  point: Vec3;
  normal: Vec3;
}

export interface PeelingSheetMeshData {
  cols: number;
  rows: number;
  positions: number[]; // flat [x,y,z, ...] front side then back side
  normals: number[];   // flat [nx,ny,nz, ...] front side then back side
  uvs: number[];       // flat [u,v, ...] front side then back side
  frontIndices: number[];
  backIndices: number[];
}

/** Deterministic indexed triangle mesh produced by Scene3D geometry evaluators (torus, lathe, extrude, custom mesh). */
export interface Scene3DIndexedMesh {
  positions: number[]; // flat [x, y, z, ...]
  normals: number[];   // flat [nx, ny, nz, ...]
  uvs: number[];       // flat [u, v, ...]
  indices: number[];   // triangle index triplets
  materialSlot: number;
}

// MARK: - Structural Validation

const IDENTIFIER = /^[a-z][A-Za-z0-9]*$/;
const NODE_TYPES = new Set<string>([
  "group", "box", "roundedBoard", "plane", "cylinder", "sphere", "waveSphere",
  "torus", "lathe", "extrude", "tube", "sparkle", "mesh", "peelingSheet", "joint",
]);
/**
 * Node types whose surface may carry a `skin`: the ones tessellated finely enough along their length to bend.
 * (`box`, `roundedBoard`, `plane` and `cylinder` have no interior rings; use a `lathe` or `tube` for a limb.)
 */
const SKINNABLE_TYPES = new Set<string>(["sphere", "waveSphere", "lathe", "tube", "mesh", "torus", "extrude"]);
const ENVIRONMENTS = new Set<string>(["studio", "warmJewelry", "dramaticDark", "softPastel"]);
const CHANNELS = new Set<string>([
  "translateX", "translateY", "translateZ",
  "rotateX", "rotateY", "rotateZ",
  "scaleX", "scaleY", "scaleZ",
  "peel", "arch", "curl", "cornerCurl",
  "wave.lobes", "wave.amplitude", "wave.phase",
  "wave.secondaryLobes", "wave.secondaryAmplitude", "wave.secondaryPhase",
]);
const MORPH_CHANNEL = /^morph\.([a-z][A-Za-z0-9]*)$/;
const isValidChannel = (ch: string): boolean => CHANNELS.has(ch) || MORPH_CHANNEL.test(ch);
const CONSTRAINT_TYPES = new Set<string>(["clamp", "followMin", "visibility", "drive", "driveCamera", "ik", "pin", "springFollow"]);
const RIG_CONSTRAINT_TYPES = new Set<string>(["ik", "pin", "springFollow"]);

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const isScalar = (v: unknown): v is ScalarExpr => typeof v === "number" || typeof v === "string";
const isVec2 = (v: unknown): v is Vec2Expr => Array.isArray(v) && v.length === 2 && v.every(isScalar);
const isVec3 = (v: unknown): v is Vec3Expr => Array.isArray(v) && v.length === 3 && v.every(isScalar);

function checkNodePoseObject(
  pose: Json,
  path: string,
  materialNames: Set<string>,
  issues: Issue[],
): void {
  for (const [ch, val] of Object.entries(pose)) {
    if (ch === "visible") {
      if (typeof val !== "boolean") issues.push({ path: `${path}.visible`, message: "Must be a boolean" });
      continue;
    }
    if (ch === "d") {
      if (!isValidPathData(val)) issues.push({ path: `${path}.d`, message: "Must be a valid SVG path string starting with M/m" });
      continue;
    }
    if (ch === "materials") {
      if (!Array.isArray(val) || !val.every((m) => typeof m === "string" && materialNames.has(m))) {
        issues.push({ path: `${path}.materials`, message: "Must be a list of declared material names" });
      }
      continue;
    }
    if (ch === "morphWeights") {
      if (!isObject(val)) {
        issues.push({ path: `${path}.morphWeights`, message: "Must be an object of morph target weights" });
      } else {
        for (const [mwKey, mwVal] of Object.entries(val)) {
          if (!isScalar(mwVal)) issues.push({ path: `${path}.morphWeights.${mwKey}`, message: "Must be a number or expression" });
        }
      }
      continue;
    }
    if (!isValidChannel(ch)) {
      issues.push({ path: `${path}.${ch}`, message: `Unknown channel "${ch}"` });
      continue;
    }
    if (!isScalar(val)) issues.push({ path: `${path}.${ch}`, message: "Must be a number or expression" });
  }
}

function checkRigConstraint(
  c: Json,
  p: string,
  nodeNames: Set<string>,
  isAncestor: (anc: string, node: string) => boolean,
  issues: Issue[],
): void {
  const allowed: Record<string, string[]> = {
    ik: ["type", "chain", "target", "pole", "end", "weight", "doc"],
    pin: ["type", "node", "position", "axes", "weight", "doc"],
    springFollow: ["type", "node", "stiffness", "damping", "mass", "mode", "tip", "maxAngle", "maxDistance", "weight", "doc"],
  };
  for (const k of Object.keys(c)) {
    if (!allowed[c.type as string]!.includes(k)) issues.push({ path: `${p}.${k}`, message: `Unknown field "${k}" for ${String(c.type)}` });
  }
  const needNode = (field: string, optional = false): string | undefined => {
    const v = c[field];
    if (v === undefined && optional) return undefined;
    if (typeof v !== "string" || !nodeNames.has(v)) {
      issues.push({ path: `${p}.${field}`, message: `No node named ${JSON.stringify(v)}` });
      return undefined;
    }
    return v;
  };
  if (c.weight !== undefined && !isScalar(c.weight)) issues.push({ path: `${p}.weight`, message: "Must be a number or expression" });
  if (c.type === "ik") {
    const chain = c.chain;
    if (!Array.isArray(chain) || chain.length !== 2 || !chain.every((n) => typeof n === "string")) {
      issues.push({ path: `${p}.chain`, message: "Needs exactly two node names: [upper, lower] (e.g. thigh, shin)" });
    } else {
      const [upper, lower] = chain as [string, string];
      for (const n of chain as string[]) if (!nodeNames.has(n)) issues.push({ path: `${p}.chain`, message: `No node named "${n}"` });
      if (nodeNames.has(upper) && nodeNames.has(lower) && !isAncestor(upper, lower)) {
        issues.push({ path: `${p}.chain`, message: `"${lower}" must be a descendant of "${upper}"` });
      }
      const end = needNode("end", true);
      if (end && nodeNames.has(lower) && !isAncestor(lower, end)) {
        issues.push({ path: `${p}.end`, message: `"${end}" must be a descendant of "${lower}"` });
      }
      const target = needNode("target");
      if (target && nodeNames.has(upper) && (target === upper || isAncestor(upper, target))) {
        issues.push({ path: `${p}.target`, message: `The IK target "${target}" can't sit inside the chain it moves; parent it outside "${upper}"` });
      }
      const pole = needNode("pole", true);
      if (pole && nodeNames.has(upper) && (pole === upper || isAncestor(upper, pole))) {
        issues.push({ path: `${p}.pole`, message: `The pole "${pole}" can't sit inside the chain it aims` });
      }
    }
  } else if (c.type === "pin") {
    needNode("node");
    if (c.position !== undefined && !isVec3(c.position)) issues.push({ path: `${p}.position`, message: "Must be a 3-element vector" });
    if (c.axes !== undefined && (typeof c.axes !== "string" || !/^[xyz]{1,3}$/.test(c.axes))) {
      issues.push({ path: `${p}.axes`, message: 'Must name world axes, e.g. "xyz" or "xz"' });
    }
  } else if (c.type === "springFollow") {
    needNode("node");
    for (const f of ["stiffness", "damping", "mass", "maxAngle", "maxDistance"] as const) {
      if (c[f] !== undefined && !isScalar(c[f])) issues.push({ path: `${p}.${f}`, message: "Must be a number or expression" });
    }
    if (c.mode !== undefined && c.mode !== "rotate" && c.mode !== "translate") {
      issues.push({ path: `${p}.mode`, message: 'Must be "rotate" or "translate"' });
    }
    if (c.tip !== undefined && !isVec3(c.tip)) issues.push({ path: `${p}.tip`, message: "Must be a 3-element vector" });
  }
}

export function checkScene3D(raw: unknown, timelines: Record<string, unknown>, issues: Issue[]): void {
  if (!isObject(raw)) {
    issues.push({ path: "scene3d", message: "Must be an object" });
    return;
  }
  const allowedTop = new Set([
    "doc", "let", "environment", "toneMapping", "dither", "edrHeadroomMax", "wind", "backdrop", "camera", "lights", "materials", "props", "variants", "nodes",
    "initialState", "states", "transitions", "constraints", "layers", "bindings", "actions", "idle", "interaction", "flight", "shadow",
  ]);
  for (const k of Object.keys(raw)) {
    if (!allowedTop.has(k)) issues.push({ path: `scene3d.${k}`, message: `Unknown field "${k}"` });
  }
  if (raw.environment !== undefined && (typeof raw.environment !== "string" || !ENVIRONMENTS.has(raw.environment))) {
    issues.push({ path: "scene3d.environment", message: 'Must be "studio", "warmJewelry", "dramaticDark", or "softPastel"' });
  }
  if (raw.toneMapping !== undefined && !isToneMapping(raw.toneMapping)) {
    issues.push({ path: "scene3d.toneMapping", message: `Must be ${TONE_MAPPINGS.map((name) => `"${name}"`).join(", ")}` });
  }
  if (raw.dither !== undefined && typeof raw.dither !== "boolean") issues.push({ path: "scene3d.dither", message: "Must be true or false" });
  if (raw.edrHeadroomMax !== undefined && (typeof raw.edrHeadroomMax !== "number" || !(raw.edrHeadroomMax >= 1 && raw.edrHeadroomMax <= 16))) {
    issues.push({ path: "scene3d.edrHeadroomMax", message: "Must be a number from 1 to 16 (times SDR white)" });
  }
  if (raw.wind !== undefined) {
    if (!isObject(raw.wind)) issues.push({ path: "scene3d.wind", message: "Must be an object" });
    else {
      const w = raw.wind;
      for (const k of Object.keys(w)) {
        if (k !== "direction" && k !== "strength" && k !== "gust") issues.push({ path: `scene3d.wind.${k}`, message: `Unknown field "${k}"` });
      }
      if (w.direction !== undefined && !(Array.isArray(w.direction) && w.direction.length === 3 && w.direction.every((x) => typeof x === "number" && Number.isFinite(x)))) {
        issues.push({ path: "scene3d.wind.direction", message: "Must be [x, y, z] numbers" });
      }
      if (w.strength !== undefined && !(typeof w.strength === "number" && w.strength >= 0)) {
        issues.push({ path: "scene3d.wind.strength", message: "Must be a number >= 0" });
      }
      if (w.gust !== undefined && !(typeof w.gust === "number" && w.gust >= 0 && w.gust <= 1)) {
        issues.push({ path: "scene3d.wind.gust", message: "Must be a number from 0 to 1" });
      }
    }
  }
  if (raw.let !== undefined) {
    if (!isObject(raw.let)) issues.push({ path: "scene3d.let", message: "Must be an object" });
    else {
      for (const [k, v] of Object.entries(raw.let)) {
        if (!IDENTIFIER.test(k) || RESERVED_NAMES.has(k)) {
          issues.push({ path: `scene3d.let.${k}`, message: `"${k}" can't be a let name` });
        }
        if (!isScalar(v)) issues.push({ path: `scene3d.let.${k}`, message: "Must be a number or expression" });
      }
    }
  }
  if (raw.camera !== undefined) {
    if (!isObject(raw.camera)) issues.push({ path: "scene3d.camera", message: "Must be an object" });
    else {
      for (const k of Object.keys(raw.camera)) {
        if (!["fov", "near", "far", "position", "lookAt"].includes(k)) {
          issues.push({ path: `scene3d.camera.${k}`, message: `Unknown field "${k}"` });
        }
      }
      for (const f of ["fov", "near", "far"] as const) {
        if (raw.camera[f] !== undefined && !isScalar(raw.camera[f])) {
          issues.push({ path: `scene3d.camera.${f}`, message: "Must be a number or expression" });
        }
      }
      for (const f of ["position", "lookAt"] as const) {
        if (raw.camera[f] !== undefined && !isVec3(raw.camera[f])) {
          issues.push({ path: `scene3d.camera.${f}`, message: "Must be a 3-element vector" });
        }
      }
    }
  }
  if (raw.lights !== undefined) {
    if (!Array.isArray(raw.lights)) issues.push({ path: "scene3d.lights", message: "Must be a list" });
    else {
      raw.lights.forEach((light, i) => {
        const p = `scene3d.lights[${i}]`;
        if (!isObject(light)) { issues.push({ path: p, message: "Must be an object" }); return; }
        if (light.type !== "directional" && light.type !== "ambient") {
          issues.push({ path: `${p}.type`, message: 'Must be "directional" or "ambient"' });
        }
        if (light.intensity !== undefined && !isScalar(light.intensity)) {
          issues.push({ path: `${p}.intensity`, message: "Must be a number or expression" });
        }
        if (light.rotation !== undefined && !isVec3(light.rotation)) {
          issues.push({ path: `${p}.rotation`, message: "Must be a 3-element vector" });
        }
      });
    }
  }
  const materialNames = new Set<string>();
  if (raw.materials !== undefined) {
    if (!isObject(raw.materials)) issues.push({ path: "scene3d.materials", message: "Must be an object" });
    else {
      for (const [mName, mat] of Object.entries(raw.materials)) {
        const p = `scene3d.materials.${mName}`;
        if (!IDENTIFIER.test(mName)) issues.push({ path: p, message: `"${mName}" must be camelCase` });
        materialNames.add(mName);
        if (!isObject(mat)) { issues.push({ path: p, message: "Must be an object" }); continue; }
        for (const f of [
          "roughness",
          "metalness",
          "emissiveIntensity",
          "opacity",
          "clearcoat",
          "iridescence",
          "sheen",
          "sheenRoughness",
          "fur",
          "furDensity",
          "furClump",
          "furStiffness",
          "furDamping",
          "furFlow",
          "furFlowRotation",
          "furComb",
          "furSeam",
          "furCurl",
          "furStrands",
          "anisotropy",
          "anisotropyRotation",
          "transmission",
          "ior",
          "thickness",
          "dispersion",
          "attenuationDistance",
        ] as const) {
          if (mat[f] !== undefined && !isScalar(mat[f])) {
            issues.push({ path: `${p}.${f}`, message: "Must be a number or expression" });
          }
        }
        if (mat.wrap !== undefined && mat.wrap !== "clamp" && mat.wrap !== "repeat") {
          issues.push({ path: `${p}.wrap`, message: 'Must be "clamp" or "repeat"' });
        }
        if (mat.use !== undefined && !materialUseToken(mat.use)) {
          issues.push({ path: `${p}.use`, message: 'Must be "token:<theme material path>", e.g. "token:material.glass.clear"' });
        }
      }
    }
  }

  const nodeNames = new Set<string>();
  const deferredConformTargets: Array<{ path: string; target: string }> = [];
  const deferredAttachTargets: Array<{ path: string; target: string; owner: string }> = [];
  const deferredSkinJoints: Array<{ path: string; target: string; owner: string }> = [];
  /** Parent of every checked node, for rig checks (chains, masks). */
  const parentOf = new Map<string, string | null>();
  const checkNodes = (list: unknown, path: string): void => {
    if (!Array.isArray(list)) {
      issues.push({ path, message: "Must be a list of nodes" });
      return;
    }
    list.forEach((node, i) => {
      const p = `${path}[${i}]`;
      if (!isObject(node)) { issues.push({ path: p, message: "Must be an object" }); return; }
      if (typeof node.name !== "string" || !IDENTIFIER.test(node.name)) {
        issues.push({ path: `${p}.name`, message: "Needs a camelCase name" });
      } else if (nodeNames.has(node.name)) {
        issues.push({ path: `${p}.name`, message: `Duplicate node name "${node.name}"` });
      } else {
        nodeNames.add(node.name);
      }
      if (typeof node.type !== "string" || !NODE_TYPES.has(node.type)) {
        issues.push({ path: `${p}.type`, message: `Unknown 3D node type ${JSON.stringify(node.type)}` });
      }
      for (const f of ["position", "rotation", "scale", "pivot"] as const) {
        if (node[f] !== undefined && !isVec3(node[f])) {
          issues.push({ path: `${p}.${f}`, message: "Must be a 3-element vector" });
        }
      }
      if (node.length !== undefined) {
        if (node.type !== "joint") issues.push({ path: `${p}.length`, message: "length is only for joint nodes" });
        else if (!isScalar(node.length)) issues.push({ path: `${p}.length`, message: "Must be a number or expression" });
      }
      if (node.type === "joint" && Array.isArray(node.materials) && node.materials.length > 0) {
        issues.push({ path: `${p}.materials`, message: "A joint has no surface; put materials on the nodes it moves" });
      }
      if (node.skin !== undefined) {
        const sp = `${p}.skin`;
        if (typeof node.type !== "string" || !SKINNABLE_TYPES.has(node.type)) {
          issues.push({ path: sp, message: `skin needs a surface that bends: one of ${[...SKINNABLE_TYPES].join(", ")}` });
        }
        if (!isObject(node.skin)) issues.push({ path: sp, message: "Must be an object" });
        else {
          for (const k of Object.keys(node.skin)) {
            if (!["joints", "weights", "influences", "falloff"].includes(k)) issues.push({ path: `${sp}.${k}`, message: `Unknown field "${k}"` });
          }
          const joints = node.skin.joints;
          if (!Array.isArray(joints) || joints.length === 0 || !joints.every((j) => typeof j === "string")) {
            issues.push({ path: `${sp}.joints`, message: "Needs a non-empty list of joint names" });
          } else {
            if (new Set(joints).size !== joints.length) issues.push({ path: `${sp}.joints`, message: "Lists a joint twice" });
            for (const j of joints as string[]) deferredSkinJoints.push({ path: `${sp}.joints`, target: j, owner: String(node.name) });
          }
          const w = node.skin.weights;
          if (w !== undefined && w !== "auto") {
            const vCount = Array.isArray(node.vertices) ? node.vertices.length : -1;
            const jCount = Array.isArray(joints) ? joints.length : 0;
            if (node.type !== "mesh") {
              issues.push({ path: `${sp}.weights`, message: 'Only a mesh can list weights; use "auto" for generated surfaces' });
            } else if (!Array.isArray(w) || w.length !== vCount || !w.every((row) => isScene3DSkinWeightRow(row, jCount))) {
              issues.push({
                path: `${sp}.weights`,
                message: `Must have ${vCount} rows (one per vertex), each ${jCount} non-negative numbers (one per joint) or [jointIndex, weight] pairs with distinct indices from 0 to ${jCount - 1}`,
              });
            }
          }
          const inf = node.skin.influences;
          if (inf !== undefined && !(typeof inf === "number" && Number.isInteger(inf) && inf >= 1 && inf <= 4)) {
            issues.push({ path: `${sp}.influences`, message: "Must be a whole number from 1 to 4" });
          }
          const fo = node.skin.falloff;
          if (fo !== undefined && !(typeof fo === "number" && fo > 0 && fo <= 16)) {
            issues.push({ path: `${sp}.falloff`, message: "Must be a number above 0 and at most 16" });
          }
        }
      }
      if (node.type === "waveSphere") {
        for (const f of ["radius", "radiusXY", "radiusZ", "segments", "latSegments"] as const) {
          if (node[f] !== undefined && !isScalar(node[f])) {
            issues.push({ path: `${p}.${f}`, message: "Must be a number or expression" });
          }
        }
        if (node.wave !== undefined) {
          if (!isObject(node.wave)) issues.push({ path: `${p}.wave`, message: "Must be an object" });
          else {
            for (const [wk, wv] of Object.entries(node.wave)) {
              if (!["lobes", "amplitude", "phase", "secondaryLobes", "secondaryAmplitude", "secondaryPhase"].includes(wk)) {
                issues.push({ path: `${p}.wave.${wk}`, message: `Unknown wave field "${wk}"` });
              } else if (!isScalar(wv)) {
                issues.push({ path: `${p}.wave.${wk}`, message: "Must be a number or expression" });
              }
            }
          }
        }
      }
      if (node.type === "lathe") {
        if (!Array.isArray(node.profile) || node.profile.length < 2 || !node.profile.every(isVec2)) {
          issues.push({ path: `${p}.profile`, message: "lathe requires profile: [[r, y], ...] with at least 2 points" });
        }
        if (node.morphTargets !== undefined) {
          const pLen = Array.isArray(node.profile) ? node.profile.length : 0;
          if (!isObject(node.morphTargets)) issues.push({ path: `${p}.morphTargets`, message: "Must be an object" });
          else {
            for (const [mtName, mtPts] of Object.entries(node.morphTargets)) {
              if (!IDENTIFIER.test(mtName)) issues.push({ path: `${p}.morphTargets.${mtName}`, message: `"${mtName}" must be camelCase` });
              if (!Array.isArray(mtPts) || mtPts.length !== pLen || !mtPts.every(isVec2)) {
                issues.push({ path: `${p}.morphTargets.${mtName}`, message: `Must have ${pLen} [r, y] points matching profile` });
              }
            }
          }
        }
      }
      if (node.type === "extrude") {
        const hasPoints = Array.isArray(node.points) && node.points.length >= 3 && node.points.every(isVec2);
        const hasPath = typeof node.d === "string" && node.d.trim().length > 0;
        if (!hasPoints && !hasPath) {
          issues.push({ path: `${p}.points`, message: "extrude requires points: [[x, y], ...] (>= 3 vertices) or SVG path string `d`" });
        }
        if (node.holes !== undefined) {
          if (!Array.isArray(node.holes) || !node.holes.every((h) => Array.isArray(h) && h.length >= 3 && h.every(isVec2))) {
            issues.push({ path: `${p}.holes`, message: "extrude holes must be an array of polygons (each >= 3 [x, y] points)" });
          }
        }
        for (const f of ["bevelSegments", "curveSegments"] as const) {
          if (node[f] !== undefined && !isScalar(node[f])) {
            issues.push({ path: `${p}.${f}`, message: "Must be a number or expression" });
          }
        }
      }
      if (node.type === "tube") {
        if (!Array.isArray(node.path) || node.path.length < 2 || !node.path.every(isVec3)) {
          issues.push({ path: `${p}.path`, message: "tube requires path: [[x, y, z], ...] with at least 2 control points" });
        }
        if (node.morphTargets !== undefined) {
          const cLen = Array.isArray(node.path) ? node.path.length : 0;
          if (!isObject(node.morphTargets)) issues.push({ path: `${p}.morphTargets`, message: "Must be an object" });
          else {
            for (const [mtName, mtPts] of Object.entries(node.morphTargets)) {
              if (!IDENTIFIER.test(mtName)) issues.push({ path: `${p}.morphTargets.${mtName}`, message: `"${mtName}" must be camelCase` });
              if (!Array.isArray(mtPts) || mtPts.length !== cLen || !mtPts.every(isVec3)) {
                issues.push({ path: `${p}.morphTargets.${mtName}`, message: `Must have ${cLen} [x, y, z] points matching path` });
              }
            }
          }
        }
      }
      if (node.type === "mesh") {
        if (!Array.isArray(node.vertices) || node.vertices.length < 3 || !node.vertices.every(isVec3)) {
          issues.push({ path: `${p}.vertices`, message: "mesh requires vertices: [[x, y, z], ...] with at least 3 vertices" });
        }
        const vCount = Array.isArray(node.vertices) ? node.vertices.length : 0;
        if (!Array.isArray(node.faces) || node.faces.length < 1) {
          issues.push({ path: `${p}.faces`, message: "mesh requires faces: [[i0, i1, i2, ...], ...] with at least 1 face" });
        } else {
          for (let fi = 0; fi < node.faces.length; fi++) {
            const face = node.faces[fi];
            if (!Array.isArray(face) || face.length < 3 || !face.every((idx) => typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < vCount)) {
              issues.push({ path: `${p}.faces[${fi}]`, message: `Each face must list >= 3 integer indices in [0, ${Math.max(0, vCount - 1)}]` });
              break;
            }
          }
        }
        if (node.morphTargets !== undefined) {
          if (!isObject(node.morphTargets)) issues.push({ path: `${p}.morphTargets`, message: "Must be an object" });
          else {
            for (const [mtName, mtVerts] of Object.entries(node.morphTargets)) {
              if (!IDENTIFIER.test(mtName)) issues.push({ path: `${p}.morphTargets.${mtName}`, message: `"${mtName}" must be camelCase` });
              if (!Array.isArray(mtVerts) || mtVerts.length !== vCount || !mtVerts.every(isVec3)) {
                issues.push({ path: `${p}.morphTargets.${mtName}`, message: `Must have ${vCount} [x, y, z] vertices matching mesh vertices` });
              }
            }
          }
        }
      }
      if (node.conformTo !== undefined) {
        if (typeof node.conformTo !== "string" || !IDENTIFIER.test(node.conformTo)) {
          issues.push({ path: `${p}.conformTo`, message: "Must be a node name" });
        } else {
          deferredConformTargets.push({ path: `${p}.conformTo`, target: node.conformTo });
        }
      }
      if (node.attachTo !== undefined) {
        if (typeof node.attachTo !== "string" || !IDENTIFIER.test(node.attachTo)) {
          issues.push({ path: `${p}.attachTo`, message: "Must be a node name" });
        } else if (typeof node.name === "string") {
          deferredAttachTargets.push({ path: `${p}.attachTo`, target: node.attachTo, owner: node.name });
        }
      }
      if (node.materials !== undefined) {
        if (!Array.isArray(node.materials)) issues.push({ path: `${p}.materials`, message: "Must be a list" });
        else {
          for (const matName of node.materials) {
            if (typeof matName !== "string" || !materialNames.has(matName)) {
              issues.push({ path: `${p}.materials`, message: `No material named ${JSON.stringify(matName)}` });
            }
          }
        }
      }
      if (node.children !== undefined) {
        if (Array.isArray(node.children)) {
          for (const ch of node.children) {
            if (isObject(ch) && typeof ch.name === "string" && typeof node.name === "string") parentOf.set(ch.name, node.name);
          }
        }
        checkNodes(node.children, `${p}.children`);
      }
    });
  };
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    issues.push({ path: "scene3d.nodes", message: "Needs at least one 3D node" });
  } else {
    checkNodes(raw.nodes, "scene3d.nodes");
  }
  for (const ref of deferredConformTargets) {
    if (!nodeNames.has(ref.target)) {
      issues.push({ path: ref.path, message: `No node named "${ref.target}"` });
    }
  }
  const isAncestor = (anc: string, node: string): boolean => {
    for (let p = parentOf.get(node); p; p = parentOf.get(p)) if (p === anc) return true;
    return false;
  };
  for (const ref of deferredAttachTargets) {
    if (!nodeNames.has(ref.target)) issues.push({ path: ref.path, message: `No node named "${ref.target}"` });
    else if (ref.target === ref.owner || isAncestor(ref.owner, ref.target)) {
      issues.push({ path: ref.path, message: `"${ref.owner}" can't attach to "${ref.target}", which it contains` });
    }
  }
  for (const ref of deferredSkinJoints) {
    if (!nodeNames.has(ref.target)) issues.push({ path: ref.path, message: `No node named "${ref.target}"` });
    else if (ref.target === ref.owner || isAncestor(ref.owner, ref.target)) {
      issues.push({ path: ref.path, message: `"${ref.target}" can't drive the skin of "${ref.owner}", which contains it` });
    }
  }

  const propDefs: Record<string, Json> = {};
  if (raw.props !== undefined) {
    if (!isObject(raw.props)) issues.push({ path: "scene3d.props", message: "Must be an object" });
    else {
      for (const [propName, propDef] of Object.entries(raw.props)) {
        const p = `scene3d.props.${propName}`;
        if (!IDENTIFIER.test(propName)) issues.push({ path: p, message: `"${propName}" must be camelCase` });
        if (!isObject(propDef)) { issues.push({ path: p, message: "Must be an object" }); continue; }
        propDefs[propName] = propDef;
        if (!["enum", "bool", "boolean", "number", "string", "text"].includes(String(propDef.type))) {
          issues.push({ path: `${p}.type`, message: 'Must be "enum", "bool", "boolean", "number", or "string"' });
        }
        if (propDef.type === "enum") {
          if (!Array.isArray(propDef.values) || propDef.values.length === 0 || !propDef.values.every((v) => typeof v === "string")) {
            issues.push({ path: `${p}.values`, message: "enum prop needs a non-empty list of string values" });
          }
        }
      }
    }
  }

  if (raw.variants !== undefined) {
    if (!isObject(raw.variants)) issues.push({ path: "scene3d.variants", message: "Must be an object" });
    else {
      for (const [propName, valueMap] of Object.entries(raw.variants)) {
        const p = `scene3d.variants.${propName}`;
        if (!(propName in propDefs)) issues.push({ path: p, message: `No prop named "${propName}"` });
        if (!isObject(valueMap)) { issues.push({ path: p, message: "Must be an object" }); continue; }
        for (const [propVal, override] of Object.entries(valueMap)) {
          const vp = `${p}.${propVal}`;
          if (!isObject(override)) { issues.push({ path: vp, message: "Must be an object" }); continue; }
          if (override.nodes !== undefined) {
            if (!isObject(override.nodes)) issues.push({ path: `${vp}.nodes`, message: "Must be an object" });
            else {
              for (const [nName, pose] of Object.entries(override.nodes)) {
                if (!nodeNames.has(nName)) issues.push({ path: `${vp}.nodes.${nName}`, message: `No node named "${nName}"` });
                if (!isObject(pose)) { issues.push({ path: `${vp}.nodes.${nName}`, message: "Must be an object" }); continue; }
                checkNodePoseObject(pose, `${vp}.nodes.${nName}`, materialNames, issues);
              }
            }
          }
          if (override.materials !== undefined) {
            if (!isObject(override.materials)) issues.push({ path: `${vp}.materials`, message: "Must be an object" });
            else {
              for (const [mName, matOv] of Object.entries(override.materials)) {
                if (!materialNames.has(mName)) issues.push({ path: `${vp}.materials.${mName}`, message: `No material named "${mName}"` });
                if (!isObject(matOv)) issues.push({ path: `${vp}.materials.${mName}`, message: "Must be an object" });
                else if (matOv.use !== undefined) issues.push({ path: `${vp}.materials.${mName}.use`, message: '"use" is only allowed on scene3d.materials, not in variant overrides' });
              }
            }
          }
        }
      }
    }
  }

  const stateNames = new Set<string>();
  if (raw.states !== undefined) {
    if (!isObject(raw.states)) issues.push({ path: "scene3d.states", message: "Must be an object" });
    else {
      for (const [sName, st] of Object.entries(raw.states)) {
        const p = `scene3d.states.${sName}`;
        if (!IDENTIFIER.test(sName)) issues.push({ path: p, message: `"${sName}" must be camelCase` });
        stateNames.add(sName);
        if (!isObject(st)) { issues.push({ path: p, message: "Must be an object" }); continue; }
        if (st.timeline !== undefined && (typeof st.timeline !== "string" || !(st.timeline in timelines))) {
          issues.push({ path: `${p}.timeline`, message: `No timeline named ${JSON.stringify(st.timeline)}` });
        }
        if (st.materials !== undefined) {
          if (!isObject(st.materials)) issues.push({ path: `${p}.materials`, message: "Must be an object" });
          else {
            for (const [mName, matOv] of Object.entries(st.materials)) {
              if (!materialNames.has(mName)) issues.push({ path: `${p}.materials.${mName}`, message: `No material named "${mName}"` });
              if (!isObject(matOv)) issues.push({ path: `${p}.materials.${mName}`, message: "Must be an object" });
              else if (matOv.use !== undefined) issues.push({ path: `${p}.materials.${mName}.use`, message: '"use" is only allowed on scene3d.materials, not in state overrides' });
            }
          }
        }
        if (st.nodes !== undefined) {
          if (!isObject(st.nodes)) issues.push({ path: `${p}.nodes`, message: "Must be an object" });
          else {
            for (const [nName, pose] of Object.entries(st.nodes)) {
              if (!nodeNames.has(nName)) issues.push({ path: `${p}.nodes.${nName}`, message: `No node named "${nName}"` });
              if (!isObject(pose)) { issues.push({ path: `${p}.nodes.${nName}`, message: "Must be an object" }); continue; }
              checkNodePoseObject(pose, `${p}.nodes.${nName}`, materialNames, issues);
            }
          }
        }
      }
    }
  }
  if (raw.initialState !== undefined) {
    if (typeof raw.initialState !== "string" || (stateNames.size > 0 && !stateNames.has(raw.initialState))) {
      issues.push({ path: "scene3d.initialState", message: `Unknown initial state ${JSON.stringify(raw.initialState)}` });
    }
  }
  if (raw.transitions !== undefined) {
    if (!Array.isArray(raw.transitions)) issues.push({ path: "scene3d.transitions", message: "Must be a list" });
    else {
      raw.transitions.forEach((tr, i) => {
        const p = `scene3d.transitions[${i}]`;
        if (!isObject(tr)) { issues.push({ path: p, message: "Must be an object" }); return; }
        if (typeof tr.timeline !== "string" || !(tr.timeline in timelines)) {
          issues.push({ path: `${p}.timeline`, message: `No timeline named ${JSON.stringify(tr.timeline)}` });
        }
      });
    }
  }
  if (raw.constraints !== undefined) {
    if (!Array.isArray(raw.constraints)) issues.push({ path: "scene3d.constraints", message: "Must be a list" });
    else {
      raw.constraints.forEach((c, i) => {
        const p = `scene3d.constraints[${i}]`;
        if (!isObject(c) || typeof c.type !== "string" || !CONSTRAINT_TYPES.has(c.type)) {
          issues.push({ path: `${p}.type`, message: "Unknown constraint type" });
          return;
        }
        if (RIG_CONSTRAINT_TYPES.has(c.type)) checkRigConstraint(c, p, nodeNames, isAncestor, issues);
      });
    }
  }
  if (raw.layers !== undefined) {
    if (!Array.isArray(raw.layers)) issues.push({ path: "scene3d.layers", message: "Must be a list" });
    else {
      const layerNames = new Set<string>();
      raw.layers.forEach((layer, i) => {
        const p = `scene3d.layers[${i}]`;
        if (!isObject(layer)) { issues.push({ path: p, message: "Must be an object" }); return; }
        for (const k of Object.keys(layer)) {
          if (!["name", "mask", "timeline", "weight", "speed", "mode", "whenState", "doc"].includes(k)) {
            issues.push({ path: `${p}.${k}`, message: `Unknown field "${k}"` });
          }
        }
        if (typeof layer.name !== "string" || !IDENTIFIER.test(layer.name)) issues.push({ path: `${p}.name`, message: "Needs a camelCase name" });
        else if (layerNames.has(layer.name)) issues.push({ path: `${p}.name`, message: `Duplicate layer name "${layer.name}"` });
        else layerNames.add(layer.name);
        if (!Array.isArray(layer.mask) || layer.mask.length === 0) {
          issues.push({ path: `${p}.mask`, message: "Needs a non-empty list of node names" });
        } else {
          for (const m of layer.mask) {
            if (typeof m !== "string" || !nodeNames.has(m)) issues.push({ path: `${p}.mask`, message: `No node named ${JSON.stringify(m)}` });
          }
        }
        if (layer.timeline !== undefined && (typeof layer.timeline !== "string" || !(layer.timeline in timelines))) {
          issues.push({ path: `${p}.timeline`, message: `No timeline named ${JSON.stringify(layer.timeline)}` });
        }
        for (const f of ["weight", "speed"] as const) {
          if (layer[f] !== undefined && !isScalar(layer[f])) issues.push({ path: `${p}.${f}`, message: "Must be a number or expression" });
        }
        if (layer.mode !== undefined && layer.mode !== "override" && layer.mode !== "additive") {
          issues.push({ path: `${p}.mode`, message: 'Must be "override" or "additive"' });
        }
        if (layer.whenState !== undefined && (!Array.isArray(layer.whenState) || !layer.whenState.every((st) => typeof st === "string"))) {
          issues.push({ path: `${p}.whenState`, message: "Must be a list of state names" });
        }
      });
    }
  }
  if (raw.bindings !== undefined) {
    if (!Array.isArray(raw.bindings)) issues.push({ path: "scene3d.bindings", message: "Must be a list" });
    else {
      raw.bindings.forEach((b, i) => {
        const p = `scene3d.bindings[${i}]`;
        if (!isObject(b)) { issues.push({ path: p, message: "Must be an object" }); return; }
        const target = b.target ?? b.node;
        const prop = b.prop ?? b.field;
        if (typeof target !== "string" || !nodeNames.has(target)) {
          issues.push({ path: `${p}.target`, message: `No node named ${JSON.stringify(target)}` });
        }
        if (typeof prop !== "string" || !isValidChannel(prop)) {
          issues.push({ path: `${p}.prop`, message: `Unknown channel ${JSON.stringify(prop)}` });
        }
        if (!isScalar(b.expr)) {
          issues.push({ path: `${p}.expr`, message: "Must be a number or expression" });
        }
      });
    }
  }
  if (raw.actions !== undefined) {
    if (!isObject(raw.actions)) issues.push({ path: "scene3d.actions", message: "Must be an object" });
    else {
      for (const [aName, act] of Object.entries(raw.actions)) {
        const p = `scene3d.actions.${aName}`;
        if (!isObject(act)) { issues.push({ path: p, message: "Must be an object" }); continue; }
        if (typeof act.timeline !== "string" || !(act.timeline in timelines)) {
          issues.push({ path: `${p}.timeline`, message: `No timeline named ${JSON.stringify(act.timeline)}` });
        }
        if (act.sheetNode !== undefined && (typeof act.sheetNode !== "string" || !nodeNames.has(act.sheetNode))) {
          issues.push({ path: `${p}.sheetNode`, message: `No node named ${JSON.stringify(act.sheetNode)}` });
        }
        if (act.params !== undefined) {
          if (!isObject(act.params)) issues.push({ path: `${p}.params`, message: "Must be an object" });
          else {
            for (const [pk, pv] of Object.entries(act.params)) {
              if (!isScalar(pv)) issues.push({ path: `${p}.params.${pk}`, message: "Must be a number or expression" });
            }
          }
        }
      }
    }
  }
  if (raw.interaction !== undefined && isObject(raw.interaction)) {
    if (Array.isArray(raw.interaction.tap)) {
      raw.interaction.tap.forEach((rule, i) => {
        const p = `scene3d.interaction.tap[${i}]`;
        if (!isObject(rule)) { issues.push({ path: p, message: "Must be an object" }); return; }
        if (rule.node !== undefined && (typeof rule.node !== "string" || !nodeNames.has(rule.node))) {
          issues.push({ path: `${p}.node`, message: `No node named ${JSON.stringify(rule.node)}` });
        }
        if (rule.pressedState !== undefined && (typeof rule.pressedState !== "string" || (stateNames.size > 0 && !stateNames.has(rule.pressedState)))) {
          issues.push({ path: `${p}.pressedState`, message: `Unknown state ${JSON.stringify(rule.pressedState)}` });
        }
      });
    }
    if (Array.isArray(raw.interaction.press)) {
      raw.interaction.press.forEach((rule, i) => {
        const p = `scene3d.interaction.press[${i}]`;
        if (!isObject(rule)) { issues.push({ path: p, message: "Must be an object" }); return; }
        if (rule.node !== undefined && (typeof rule.node !== "string" || !nodeNames.has(rule.node))) {
          issues.push({ path: `${p}.node`, message: `No node named ${JSON.stringify(rule.node)}` });
        }
        if (typeof rule.state !== "string" || (stateNames.size > 0 && !stateNames.has(rule.state))) {
          issues.push({ path: `${p}.state`, message: `Unknown state ${JSON.stringify(rule.state)}` });
        }
      });
    }
  }
  if (raw.idle !== undefined) {
    if (!isObject(raw.idle)) issues.push({ path: "scene3d.idle", message: "Must be an object" });
    else if (typeof raw.idle.timeline !== "string" || !(raw.idle.timeline in timelines)) {
      issues.push({ path: "scene3d.idle.timeline", message: `No timeline named ${JSON.stringify(raw.idle.timeline)}` });
    }
  }
  if (raw.flight !== undefined) {
    if (!isObject(raw.flight)) issues.push({ path: "scene3d.flight", message: "Must be an object" });
    else if (typeof raw.flight.timeline !== "string" || !(raw.flight.timeline in timelines)) {
      issues.push({ path: "scene3d.flight.timeline", message: `No timeline named ${JSON.stringify(raw.flight.timeline)}` });
    }
  }
}

// MARK: - Resolution & Evaluation

function evalScalar(expr: ScalarExpr | undefined, scope: Record<string, number>, fallback: number): number {
  if (expr === undefined) return fallback;
  if (typeof expr === "number") return expr;
  return evaluateExpression(expr, scope);
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function evalVec3(expr: Vec3Expr | undefined, scope: Record<string, number>, fallback: Vec3): Vec3 {
  if (!expr) return [...fallback];
  return [
    evalScalar(expr[0], scope, fallback[0]),
    evalScalar(expr[1], scope, fallback[1]),
    evalScalar(expr[2], scope, fallback[2]),
  ];
}

const COLOR_MODIFIER = /^(brightness|saturation|alpha)\((-?\d+(?:\.\d+)?)\)$/;

function applyColorModifiers(rgba: RGBA, modifiers: string[]): RGBA {
  let brightness = 0;
  let saturation = 0;
  let alpha = 1;
  for (const word of modifiers) {
    const m = COLOR_MODIFIER.exec(word);
    if (!m) continue;
    const val = Number(m[2]);
    if (m[1] === "alpha") alpha *= val;
    else if (m[1] === "brightness") brightness += val;
    else if (m[1] === "saturation") saturation += val;
  }
  if (brightness === 0 && saturation === 0) {
    return [rgba[0], rgba[1], rgba[2], Math.min(1, Math.max(0, rgba[3] * alpha))];
  }
  const [h, s, v] = rgbToHsb(rgba[0], rgba[1], rgba[2]);
  const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
  const [r, g, b] = hsbToRgb(h, clamp01(s + saturation), clamp01(v + brightness));
  return [r, g, b, clamp01(rgba[3] * alpha)];
}

export function resolveScene3DColor(
  raw: string | undefined,
  resolveColor?: ColorResolver,
  colorSlots?: Record<string, RGBA>,
): { rgba: RGBA; slot?: string } {
  if (!raw) return { rgba: [1, 1, 1, 1] };
  const parts = raw.trim().split(/\s+/);
  const head = parts[0] ?? "";
  const rest = parts.slice(1);
  if (head.startsWith("slot:")) {
    const slot = head.slice(5);
    const base: RGBA = colorSlots?.[slot] ?? [0.11, 0.10, 0.09, 1];
    return { rgba: rest.length > 0 ? applyColorModifiers(base, rest) : base, slot };
  }
  if (head.startsWith("token:")) {
    if (resolveColor) {
      const c = resolveColorRef(raw, resolveColor, "scene3d.color");
      return { rgba: [c[0] ?? 1, c[1] ?? 1, c[2] ?? 1, c[3] ?? 1] };
    }
    return { rgba: [1, 1, 1, 1] };
  }
  if (head.startsWith("#")) {
    const base = parseHexColor(head);
    return { rgba: rest.length > 0 ? applyColorModifiers(base, rest) : base };
  }
  return { rgba: [1, 1, 1, 1] };
}

function resolveMaterialSpec(
  name: string,
  m: RawScene3DMaterial,
  scope: Record<string, number>,
  resolveColor?: ColorResolver,
  colorSlots?: Record<string, RGBA>,
  base?: Scene3DMaterial,
): Scene3DMaterial {
  const c = m.color !== undefined
    ? resolveScene3DColor(m.color, resolveColor, colorSlots)
    : base
      ? { rgba: [...base.color] as RGBA, slot: base.colorSlot }
      : { rgba: [1, 1, 1, 1] as RGBA };
  const em = m.emissive !== undefined
    ? resolveScene3DColor(m.emissive, resolveColor, colorSlots).rgba
    : base
      ? ([...base.emissive] as RGBA)
      : ([0, 0, 0, 1] as RGBA);
  const atten = m.attenuationColor !== undefined
    ? resolveScene3DColor(m.attenuationColor, resolveColor, colorSlots).rgba
    : base
      ? ([...base.attenuationColor] as RGBA)
      : ([1, 1, 1, 1] as RGBA);
  const sheenColor = m.sheenColor !== undefined
    ? resolveScene3DColor(m.sheenColor, resolveColor, colorSlots).rgba
    : base
      ? ([...base.sheenColor] as RGBA)
      : ([1, 1, 1, 1] as RGBA);
  const textureSlot = m.texture !== undefined
    ? (m.texture.startsWith("slot:") ? m.texture.slice(5) : undefined)
    : base?.textureSlot;
  const componentTexture = m.texture !== undefined
    ? (m.texture.startsWith("component:") ? m.texture.slice(10) : undefined)
    : base?.componentTexture;
  const proceduralTexture = m.texture !== undefined
    ? (m.texture.startsWith("procedural:") ? m.texture.slice(11) : undefined)
    : base?.proceduralTexture;
  const componentSync = m.componentSync ?? base?.componentSync;
  return {
    name,
    color: c.rgba,
    ...(c.slot ? { colorSlot: c.slot } : {}),
    ...(textureSlot ? { textureSlot } : {}),
    ...(componentTexture ? { componentTexture } : {}),
    ...(componentSync ? { componentSync } : {}),
    ...(proceduralTexture ? { proceduralTexture } : {}),
    roughness: evalScalar(m.roughness, scope, base?.roughness ?? 0.5),
    metalness: evalScalar(m.metalness, scope, base?.metalness ?? 0),
    emissive: em,
    emissiveIntensity: evalScalar(m.emissiveIntensity, scope, m.emissive ? 1 : (base?.emissiveIntensity ?? 0)),
    opacity: Math.max(0, Math.min(1, evalScalar(m.opacity, scope, base?.opacity ?? 1))),
    clearcoat: Math.max(0, Math.min(1, evalScalar(m.clearcoat, scope, base?.clearcoat ?? 0))),
    iridescence: Math.max(0, Math.min(1, evalScalar(m.iridescence, scope, base?.iridescence ?? 0))),
    sheen: Math.max(0, Math.min(1, evalScalar(m.sheen, scope, base?.sheen ?? 0))),
    sheenColor,
    sheenRoughness: Math.max(0, Math.min(1, evalScalar(m.sheenRoughness, scope, base?.sheenRoughness ?? 0.5))),
    fur: Math.max(0, evalScalar(m.fur, scope, base?.fur ?? 0)),
    furDensity: Math.max(1, evalScalar(m.furDensity, scope, base?.furDensity ?? 160)),
    furClump: clamp01(evalScalar(m.furClump, scope, base?.furClump ?? 0.4)),
    furStiffness: clamp01(evalScalar(m.furStiffness, scope, base?.furStiffness ?? 0.5)),
    furDamping: clamp01(evalScalar(m.furDamping, scope, base?.furDamping ?? 0.35)),
    furFlow: clamp01(evalScalar(m.furFlow, scope, base?.furFlow ?? 0)),
    furFlowRotation: evalScalar(m.furFlowRotation, scope, base?.furFlowRotation ?? 0),
    furComb: clamp01(evalScalar(m.furComb, scope, base?.furComb ?? 0)),
    furSeam: Math.max(0, evalScalar(m.furSeam, scope, base?.furSeam ?? 1)),
    furCurl: clamp01(evalScalar(m.furCurl, scope, base?.furCurl ?? 0.25)),
    furStrands: clamp01(evalScalar(m.furStrands, scope, base?.furStrands ?? 0.5)),
    anisotropy: Math.max(0, Math.min(1, evalScalar(m.anisotropy, scope, base?.anisotropy ?? 0))),
    anisotropyRotation: evalScalar(m.anisotropyRotation, scope, base?.anisotropyRotation ?? 0),
    transmission: Math.max(0, Math.min(1, evalScalar(m.transmission, scope, base?.transmission ?? 0))),
    ior: Math.max(1, Math.min(2.5, evalScalar(m.ior, scope, base?.ior ?? 1.5))),
    thickness: Math.max(0, evalScalar(m.thickness, scope, base?.thickness ?? 0.5)),
    dispersion: Math.max(0, evalScalar(m.dispersion, scope, base?.dispersion ?? 0)),
    attenuationColor: atten,
    attenuationDistance: Math.max(0.01, evalScalar(m.attenuationDistance, scope, base?.attenuationDistance ?? 2.5)),
    wrap: m.wrap ?? base?.wrap ?? "clamp",
    doubleSided: m.doubleSided ?? base?.doubleSided ?? false,
  };
}

function applyNodePoseOverride(
  base: Scene3DNodeTransform,
  ov: RawScene3DNodePose | undefined,
  scope: Record<string, number>,
): Scene3DNodeTransform {
  const morphWeights: Record<string, number> | undefined =
    base.morphWeights || ov?.morphWeights || (ov && Object.keys(ov).some((k) => k.startsWith("morph.")))
      ? { ...(base.morphWeights ?? {}) }
      : undefined;
  if (morphWeights && ov) {
    if (ov.morphWeights) {
      for (const [k, v] of Object.entries(ov.morphWeights)) {
        morphWeights[k] = evalScalar(v, scope, morphWeights[k] ?? 0);
      }
    }
    for (const [k, v] of Object.entries(ov)) {
      if (k.startsWith("morph.") && isScalar(v)) {
        const mName = k.slice(6);
        morphWeights[mName] = evalScalar(v, scope, morphWeights[mName] ?? 0);
      }
    }
  }
  const d = ov?.d ?? base.d;
  const materials = ov?.materials ? [...ov.materials] : (base.materials ? [...base.materials] : undefined);
  return {
    translateX: evalScalar(ov?.translateX, scope, base.translateX),
    translateY: evalScalar(ov?.translateY, scope, base.translateY),
    translateZ: evalScalar(ov?.translateZ, scope, base.translateZ),
    rotateX: evalScalar(ov?.rotateX, scope, base.rotateX),
    rotateY: evalScalar(ov?.rotateY, scope, base.rotateY),
    rotateZ: evalScalar(ov?.rotateZ, scope, base.rotateZ),
    scaleX: evalScalar(ov?.scaleX, scope, base.scaleX),
    scaleY: evalScalar(ov?.scaleY, scope, base.scaleY),
    scaleZ: evalScalar(ov?.scaleZ, scope, base.scaleZ),
    peel: evalScalar(ov?.peel, scope, base.peel),
    arch: evalScalar(ov?.arch, scope, base.arch),
    curl: evalScalar(ov?.curl, scope, base.curl),
    cornerCurl: evalScalar(ov?.cornerCurl, scope, base.cornerCurl),
    peelForward: base.peelForward ?? true,
    waveLobes: evalScalar(ov?.["wave.lobes"], scope, base.waveLobes),
    waveAmplitude: evalScalar(ov?.["wave.amplitude"], scope, base.waveAmplitude),
    wavePhase: evalScalar(ov?.["wave.phase"], scope, base.wavePhase),
    waveSecondaryLobes: evalScalar(ov?.["wave.secondaryLobes"], scope, base.waveSecondaryLobes),
    waveSecondaryAmplitude: evalScalar(ov?.["wave.secondaryAmplitude"], scope, base.waveSecondaryAmplitude),
    waveSecondaryPhase: evalScalar(ov?.["wave.secondaryPhase"], scope, base.waveSecondaryPhase),
    ...(d !== undefined ? { d } : {}),
    ...(morphWeights ? { morphWeights } : {}),
    ...(materials ? { materials } : {}),
    visible: ov?.visible ?? base.visible,
  };
}

export function resolveScene3DProps(
  propDefs: Record<string, RawScene3DProp> | undefined,
  supplied: Record<string, PropValue> = {},
): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  if (!propDefs) return out;
  for (const [k, def] of Object.entries(propDefs)) {
    const rawVal = supplied[k];
    if (rawVal !== undefined) {
      if (def.type === "enum" && def.values && !def.values.includes(String(rawVal))) {
        out[k] = def.default ?? def.values[0] ?? "";
      } else {
        out[k] = rawVal;
      }
    } else if (def.default !== undefined) {
      out[k] = def.default;
    } else if (def.type === "enum") {
      out[k] = def.values?.[0] ?? "";
    } else if (def.type === "bool") {
      out[k] = false;
    } else if (def.type === "number") {
      out[k] = 0;
    } else {
      out[k] = "";
    }
  }
  return out;
}

export function prepareScene3D(
  raw: RawScene3D,
  params: Record<string, number> = {},
  options: {
    resolveColor?: ColorResolver;
    colorSlots?: Record<string, RGBA>;
    defaultParams?: Record<string, { default: number }>;
    props?: Record<string, PropValue>;
    /** The theme whose `materials` a scene material's `use` names (the document's bundle theme). */
    theme?: Theme;
  } = {},
): Scene3D {
  const propDefs = raw.props ?? {};
  const resolvedProps = resolveScene3DProps(propDefs, options.props);

  const scope: Record<string, number> = { unit: 1 };
  for (const [k, v] of Object.entries(resolvedProps)) {
    if (typeof v === "number") scope[k] = v;
    else if (typeof v === "boolean") scope[k] = v ? 1 : 0;
  }
  if (options.defaultParams) {
    for (const [k, p] of Object.entries(options.defaultParams)) scope[k] = p.default;
  }
  for (const [k, v] of Object.entries(params)) scope[k] = v;
  if (raw.let) {
    for (const [k, expr] of Object.entries(raw.let)) {
      scope[k] = evalScalar(expr, scope, 0);
    }
  }

  const camera: Scene3DCamera = {
    fov: evalScalar(raw.camera?.fov, scope, 32),
    near: evalScalar(raw.camera?.near, scope, 0.1),
    far: evalScalar(raw.camera?.far, scope, 50),
    position: evalVec3(raw.camera?.position, scope, [0, 0, 5]),
    lookAt: evalVec3(raw.camera?.lookAt, scope, [0, 0, 0]),
  };

  const lights: Scene3DLight[] = (raw.lights ?? []).map((l) => {
    const c = resolveScene3DColor(l.color, options.resolveColor, options.colorSlots);
    return {
      type: l.type,
      intensity: evalScalar(l.intensity, scope, l.type === "ambient" ? 400 : 1000),
      color: c.rgba,
      ...(c.slot ? { colorSlot: c.slot } : {}),
      rotation: evalVec3(l.rotation, scope, [0, 0, 0]),
    };
  });

  const materials: Record<string, Scene3DMaterial> = {};
  for (const [name, m] of Object.entries(raw.materials ?? {})) {
    materials[name] = resolveMaterialSpec(name, applyMaterialUse(m, options.theme?.materials), scope, options.resolveColor, options.colorSlots);
  }

  // Apply active variant material overrides
  const variants = raw.variants ?? {};
  const activeVariantOverrides: RawScene3DVariantOverride[] = [];
  for (const [propName, valueMap] of Object.entries(variants)) {
    const propVal = resolvedProps[propName];
    if (propVal === undefined) continue;
    const ov = valueMap[String(propVal)];
    if (!ov) continue;
    activeVariantOverrides.push(ov);
    if (ov.materials) {
      for (const [mName, matPatch] of Object.entries(ov.materials)) {
        const existing = materials[mName];
        if (!existing) continue;
        materials[mName] = resolveMaterialSpec(mName, matPatch, scope, options.resolveColor, options.colorSlots, existing);
      }
    }
  }

  const nodeMap: Record<string, Scene3DNode> = {};
  const resolveNode = (n: RawScene3DNode): Scene3DNode => {
    const pos = evalVec3(n.position, scope, [0, 0, 0]);
    const rot = evalVec3(n.rotation, scope, [0, 0, 0]);
    const scl = evalVec3(n.scale, scope, [1, 1, 1]);
    const radius = evalScalar(n.radius, scope, n.type === "waveSphere" ? 1 : 0.5);
    const radiusXY = evalScalar(n.radiusXY, scope, radius);
    const radiusZ = evalScalar(n.radiusZ, scope, radiusXY);
    const segs = Math.max(3, Math.round(evalScalar(
      n.segments,
      scope,
      n.type === "waveSphere" ? 128 : n.type === "sphere" || n.type === "tube" ? 48 : n.type === "torus" || n.type === "lathe" ? 64 : 72,
    )));
    const defaultLat = n.type === "waveSphere" ? Math.min(64, Math.max(24, Math.round(segs * 0.45))) : Math.round(segs * 0.67);
    const latSegments = Math.max(6, Math.round(evalScalar(n.latSegments, scope, defaultLat)));
    const wave: Scene3DWave | undefined = n.wave || n.type === "waveSphere"
      ? {
          lobes: evalScalar(n.wave?.lobes, scope, 6),
          amplitude: evalScalar(n.wave?.amplitude, scope, 0),
          phase: evalScalar(n.wave?.phase, scope, 0),
          secondaryLobes: evalScalar(n.wave?.secondaryLobes, scope, 0),
          secondaryAmplitude: evalScalar(n.wave?.secondaryAmplitude, scope, 0),
          secondaryPhase: evalScalar(n.wave?.secondaryPhase, scope, 0),
        }
      : undefined;

    let morphTargets: Record<string, Vec3[] | Vec2[]> | undefined;
    if (n.morphTargets) {
      morphTargets = {};
      for (const [mtName, pts] of Object.entries(n.morphTargets)) {
        if (n.type === "lathe") {
          morphTargets[mtName] = (pts as Vec2Expr[]).map((pt) => [evalScalar(pt[0], scope, 0), evalScalar(pt[1], scope, 0)] as Vec2);
        } else {
          morphTargets[mtName] = (pts as Vec3Expr[]).map((pt) => evalVec3(pt, scope, [0, 0, 0]));
        }
      }
    }
    let initialMorphWeights: Record<string, number> | undefined;
    if (morphTargets || n.morphWeights) {
      initialMorphWeights = {};
      if (morphTargets) {
        for (const k of Object.keys(morphTargets)) initialMorphWeights[k] = 0;
      }
      if (n.morphWeights) {
        for (const [k, v] of Object.entries(n.morphWeights)) initialMorphWeights[k] = evalScalar(v, scope, 0);
      }
    }

    const baseMaterials = n.materials ? [...n.materials] : [];
    const base: Scene3DNodeTransform = {
      translateX: pos[0],
      translateY: pos[1],
      translateZ: pos[2],
      rotateX: rot[0],
      rotateY: rot[1],
      rotateZ: rot[2],
      scaleX: scl[0],
      scaleY: scl[1],
      scaleZ: scl[2],
      peel: evalScalar(n.peel, scope, 0),
      arch: evalScalar(n.arch, scope, 0),
      curl: evalScalar(n.curl, scope, 0),
      cornerCurl: evalScalar(n.cornerCurl, scope, 0),
      peelForward: true,
      waveLobes: wave?.lobes ?? 0,
      waveAmplitude: wave?.amplitude ?? 0,
      wavePhase: wave?.phase ?? 0,
      waveSecondaryLobes: wave?.secondaryLobes ?? 0,
      waveSecondaryAmplitude: wave?.secondaryAmplitude ?? 0,
      waveSecondaryPhase: wave?.secondaryPhase ?? 0,
      ...(typeof n.d === "string" ? { d: n.d } : {}),
      ...(initialMorphWeights ? { morphWeights: initialMorphWeights } : {}),
      ...(baseMaterials.length > 0 ? { materials: [...baseMaterials] } : {}),
      visible: n.visible ?? true,
    };

    const resolved: Scene3DNode = {
      name: n.name,
      type: n.type,
      base,
      pivot: evalVec3(n.pivot, scope, [0, 0, 0]),
      length: Math.max(0, evalScalar(n.length, scope, 0)),
      ...(n.skin && Array.isArray(n.skin.joints) && n.skin.joints.length > 0
        ? {
            skin: {
              joints: [...n.skin.joints],
              ...(Array.isArray(n.skin.weights) ? { weights: n.skin.weights.map((row) => denseScene3DSkinWeightRow(row, n.skin!.joints.length)) } : {}),
              influences: Math.max(1, Math.min(4, Math.round(n.skin.influences ?? 4))),
              falloff: n.skin.falloff ?? 4,
            },
          }
        : {}),
      blendTrack: n.blendTrack ?? "x-pose",
      ...(n.liftTrack ? { liftTrack: n.liftTrack } : {}),
      width: evalScalar(n.width, scope, 1),
      height: evalScalar(n.height, scope, 1),
      depth: evalScalar(n.depth, scope, 1),
      radius,
      radiusXY,
      radiusZ,
      latSegments,
      ...(wave ? { wave } : {}),
      ...(morphTargets ? { morphTargets } : {}),
      ...(n.conformTo ? { conformTo: n.conformTo } : {}),
      conformOffset: evalScalar(n.conformOffset, scope, 0.005),
      ...(n.attachTo ? { attachTo: n.attachTo } : {}),
      ...(n.tap ? { tap: n.tap } : {}),
      ...(n.pressedState ? { pressedState: n.pressedState } : {}),
      tubeRadius: evalScalar(n.tubeRadius, scope, 0.12),
      spineRadius: evalScalar(n.spineRadius, scope, 0.05),
      outerRadius: evalScalar(n.outerRadius, scope, 0.15),
      chamferRadius: evalScalar(n.chamferRadius, scope, 0),
      segments: segs,
      tubeSegments: Math.max(3, Math.round(evalScalar(n.tubeSegments, scope, n.type === "tube" ? 20 : 28))),
      flatShading: n.flatShading ?? (n.type === "mesh"),
      profile: Array.isArray(n.profile)
        ? n.profile.map((pt) => [evalScalar(pt[0], scope, 0), evalScalar(pt[1], scope, 0)] as Vec2)
        : [],
      ...(() => {
        const curveSegs = Math.max(4, Math.min(96, Math.round(evalScalar(n.curveSegments, scope, 24))));
        const bevelSegs = Math.max(1, Math.min(24, Math.round(evalScalar(n.bevelSegments, scope, 8))));
        const center = n.center ?? false;
        const flipY = n.flipY ?? false;
        let points: Vec2[] = [];
        let holes: Vec2[][] = [];
        let shapes: Scene3DExtrudeShape[] = [];
        if (Array.isArray(n.points) && n.points.length >= 3) {
          points = n.points.map((pt) => [evalScalar(pt[0], scope, 0), evalScalar(pt[1], scope, 0)] as Vec2);
          holes = Array.isArray(n.holes)
            ? n.holes
                .filter((h) => Array.isArray(h) && h.length >= 3)
                .map((h) => h.map((pt) => [evalScalar(pt[0], scope, 0), evalScalar(pt[1], scope, 0)] as Vec2))
            : [];
          shapes = [{ outer: points, holes }];
        } else if (typeof n.d === "string" && n.d.trim().length > 0) {
          const contours = parseSvgPathContours(n.d, curveSegs);
          shapes = classifyExtrudeContours(contours);
          if (shapes.length > 0) {
            points = shapes[0]!.outer;
            holes = shapes[0]!.holes;
          }
        }
        return { points, holes, shapes, bevelSegments: bevelSegs, curveSegments: curveSegs, center, flipY };
      })(),
      ...(typeof n.d === "string" ? { d: n.d } : {}),
      path: Array.isArray(n.path)
        ? n.path.map((pt) => evalVec3(pt, scope, [0, 0, 0]))
        : [],
      closed: n.closed ?? false,
      size: evalScalar(n.size, scope, evalScalar(n.radius, scope, 0.14)),
      phase: evalScalar(n.phase, scope, 0),
      speed: evalScalar(n.speed, scope, 1.4),
      vertices: Array.isArray(n.vertices)
        ? n.vertices.map((pt) => evalVec3(pt, scope, [0, 0, 0]))
        : [],
      faces: Array.isArray(n.faces)
        ? n.faces.map((f) => f.map((i) => Math.trunc(i)))
        : [],
      cols: Math.max(1, Math.round(evalScalar(n.cols, scope, n.type === "plane" ? 16 : 22))),
      rows: Math.max(1, Math.round(evalScalar(n.rows, scope, n.type === "plane" ? 16 : 14))),
      maxAngle: evalScalar(n.maxAngle, scope, (140 * Math.PI) / 180),
      curlBoost: evalScalar(n.curlBoost, scope, 0.58),
      materials: baseMaterials,
      children: (n.children ?? []).map(resolveNode),
    };
    nodeMap[resolved.name] = resolved;
    return resolved;
  };
  const nodes = raw.nodes.map(resolveNode);

  // Apply active variant node overrides onto node.base (and node.materials)
  for (const ov of activeVariantOverrides) {
    if (!ov.nodes) continue;
    for (const [nName, nodePatch] of Object.entries(ov.nodes)) {
      const node = nodeMap[nName];
      if (!node) continue;
      node.base = applyNodePoseOverride(node.base, nodePatch, scope);
      if (nodePatch.materials) node.materials = [...nodePatch.materials];
    }
  }

  const states: Record<string, Scene3DStatePose> = {};
  for (const [sName, st] of Object.entries(raw.states ?? {})) {
    const stateNodes: Record<string, Scene3DNodeTransform> = {};
    for (const [nName, node] of Object.entries(nodeMap)) {
      stateNodes[nName] = applyNodePoseOverride(node.base, st.nodes?.[nName], scope);
    }
    let stateMaterials: Record<string, Scene3DMaterial> | undefined;
    if (st.materials && Object.keys(st.materials).length > 0) {
      stateMaterials = { ...materials };
      for (const [mName, matPatch] of Object.entries(st.materials)) {
        const existing = materials[mName];
        if (!existing) continue;
        stateMaterials[mName] = resolveMaterialSpec(mName, matPatch, scope, options.resolveColor, options.colorSlots, existing);
      }
    }
    states[sName] = {
      nodes: stateNodes,
      cameraPosition: evalVec3(st.camera?.position, scope, camera.position),
      cameraLookAt: evalVec3(st.camera?.lookAt, scope, camera.lookAt),
      cameraFov: evalScalar(st.camera?.fov, scope, camera.fov),
      ...(st.timeline ? { timeline: st.timeline } : {}),
      speed: Math.max(0.05, evalScalar(st.speed, scope, 1)),
      ...(st.blendIn !== undefined ? { blendIn: st.blendIn } : {}),
      ...(st.blendOut !== undefined ? { blendOut: st.blendOut } : {}),
      ...(stateMaterials ? { materials: stateMaterials } : {}),
    };
  }
  const initialState = raw.initialState ?? Object.keys(states)[0] ?? "";

  const allConstraints: Scene3DConstraint[] = (raw.constraints ?? []).map((c): Scene3DConstraint => {
    switch (c.type) {
      case "ik":
        return {
          type: "ik",
          node: c.chain[1],
          chain: [c.chain[0], c.chain[1]],
          target: c.target,
          ...(c.pole ? { pole: c.pole } : {}),
          ...(c.end ? { end: c.end } : {}),
          weight: Math.max(0, Math.min(1, evalScalar(c.weight, scope, 1))),
        };
      case "pin":
        return {
          type: "pin",
          node: c.node,
          ...(c.position ? { position: evalVec3(c.position, scope, [0, 0, 0]) } : {}),
          axes: c.axes ?? "xyz",
          weight: Math.max(0, Math.min(1, evalScalar(c.weight, scope, 1))),
        };
      case "springFollow":
        return {
          type: "springFollow",
          node: c.node,
          stiffness: Math.max(0, evalScalar(c.stiffness, scope, 180)),
          damping: Math.max(0, evalScalar(c.damping, scope, 12)),
          mass: Math.max(1e-3, evalScalar(c.mass, scope, 1)),
          mode: c.mode === "translate" ? "translate" : "rotate",
          ...(c.tip ? { tip: evalVec3(c.tip, scope, [0, 0, 0]) } : {}),
          maxAngle: Math.max(0, evalScalar(c.maxAngle, scope, 1)),
          maxDistance: Math.max(0, evalScalar(c.maxDistance, scope, 0.25)),
          weight: Math.max(0, Math.min(1, evalScalar(c.weight, scope, 1))),
        };
      case "clamp":
        return {
          type: "clamp",
          node: c.node,
          prop: c.prop,
          ...(c.min !== undefined ? { min: evalScalar(c.min, scope, -Infinity) } : {}),
          ...(c.max !== undefined ? { max: evalScalar(c.max, scope, Infinity) } : {}),
        };
      case "followMin":
        return {
          type: "followMin",
          node: c.node,
          prop: c.prop,
          sourceNode: c.sourceNode,
          sourceProp: c.sourceProp,
          offset: evalScalar(c.offset, scope, 0),
          ...(c.max !== undefined ? { max: evalScalar(c.max, scope, Infinity) } : {}),
        };
      case "visibility":
        return {
          type: "visibility",
          node: c.node,
          sourceNode: c.sourceNode,
          sourceProp: c.sourceProp,
          ...(c.absGreaterThan !== undefined ? { absGreaterThan: evalScalar(c.absGreaterThan, scope, 0) } : {}),
          ...(c.absLessThan !== undefined ? { absLessThan: evalScalar(c.absLessThan, scope, 0) } : {}),
        };
      case "drive":
        return {
          type: "drive",
          node: c.node,
          prop: c.prop,
          sourceNode: c.sourceNode,
          sourceProp: c.sourceProp,
          inputAbsMax: evalScalar(c.inputAbsMax, scope, 1),
          from: evalScalar(c.from, scope, 0),
          to: evalScalar(c.to, scope, 0),
        };
      case "driveCamera":
        return {
          type: "driveCamera",
          node: "",
          sourceNode: c.sourceNode,
          sourceProp: c.sourceProp,
          inputAbsMax: evalScalar(c.inputAbsMax, scope, 1),
          fromPosition: evalVec3(c.fromPosition, scope, camera.position),
          toPosition: evalVec3(c.toPosition, scope, camera.position),
        };
    }
  });
  const constraints = allConstraints.filter((c) => !RIG_CONSTRAINT_TYPES.has(c.type));
  const rigConstraints = allConstraints.filter((c) => RIG_CONSTRAINT_TYPES.has(c.type));
  const layers: Scene3DLayer[] = (raw.layers ?? []).map((l) => ({
    name: l.name,
    mask: [...l.mask],
    ...(l.timeline ? { timeline: l.timeline } : {}),
    weight: Math.max(0, Math.min(1, evalScalar(l.weight, scope, 1))),
    speed: evalScalar(l.speed, scope, 1),
    mode: l.mode === "additive" ? "additive" : "override",
    ...(l.whenState ? { whenState: [...l.whenState] } : {}),
  }));

  const bindings: Scene3DBinding[] = (raw.bindings ?? [])
    .map((b) => {
      const target = b.target ?? b.node ?? "";
      const prop = b.prop ?? b.field ?? "";
      const motion = b.motion ?? b.spring;
      return {
        target,
        prop,
        expr: b.expr,
        ...(b.when ? { when: { ...b.when } } : {}),
        ...(motion !== undefined ? { motion } : {}),
        ...(b.additive !== undefined ? { additive: b.additive } : {}),
      };
    })
    .filter((b) => b.target.length > 0 && b.prop.length > 0);

  const actions: Record<string, Scene3DAction> = {};
  for (const [name, a] of Object.entries(raw.actions ?? {})) {
    let resolvedParams: Record<string, number> | undefined;
    if (a.params) {
      resolvedParams = {};
      for (const [pk, pv] of Object.entries(a.params)) {
        resolvedParams[pk] = evalScalar(pv, scope, 0);
      }
    }
    actions[name] = {
      name,
      timeline: a.timeline,
      ...(a.sheetNode ? { sheetNode: a.sheetNode } : {}),
      target: a.target ?? "pageTurn",
      progressProp: a.progressProp ?? "x-progress",
      forward: a.forward ?? true,
      ...(a.rockNode ? { rockNode: a.rockNode } : {}),
      ...(a.rockXProp ? { rockXProp: a.rockXProp } : {}),
      ...(a.rockYProp ? { rockYProp: a.rockYProp } : {}),
      ...(a.requireState ? { requireState: a.requireState } : {}),
      ...(resolvedParams ? { params: resolvedParams } : {}),
      ...(a.blendIn !== undefined ? { blendIn: a.blendIn } : {}),
      ...(a.blendOut !== undefined ? { blendOut: a.blendOut } : {}),
      ...(a.then ? { then: a.then } : {}),
    };
  }

  const idle: Scene3DIdle | undefined = raw.idle
    ? {
        timeline: raw.idle.timeline,
        speed: Math.max(0.05, evalScalar(raw.idle.speed, scope, 1)),
        ...(raw.idle.whenState ? { whenState: [...raw.idle.whenState] } : {}),
      }
    : undefined;

  const orbit: Scene3DOrbitConfig | undefined = raw.interaction?.orbit
    ? {
        target: raw.interaction.orbit.target,
        yawSensitivity: evalScalar(raw.interaction.orbit.yawSensitivity, scope, 0.65),
        pitchSensitivity: evalScalar(raw.interaction.orbit.pitchSensitivity, scope, 0.35),
        minPitch: evalScalar(raw.interaction.orbit.minPitch, scope, (-42 * Math.PI) / 180),
        maxPitch: evalScalar(raw.interaction.orbit.maxPitch, scope, (48 * Math.PI) / 180),
        maxOrbitPitch: evalScalar(raw.interaction.orbit.maxOrbitPitch, scope, (35 * Math.PI) / 180),
      }
    : undefined;

  const flight = raw.flight
    ? {
        timeline: raw.flight.timeline,
        target: raw.flight.target ?? "transition",
        progressProp: raw.flight.progressProp ?? "x-flight",
        baseStageSize: raw.flight.baseStageSize ?? 224,
        stageWidthScale: raw.flight.stageWidthScale ?? 2.15,
        stageHeightScale: raw.flight.stageHeightScale ?? 1.68,
        openDelayMs: raw.flight.openDelayMs ?? 45,
      }
    : undefined;

  const shadow: Scene3DShadow | undefined = raw.shadow
    ? {
        enabled: raw.shadow.enabled ?? true,
        opacity: evalScalar(raw.shadow.opacity, scope, 0.28),
        radius: evalScalar(raw.shadow.radius, scope, 1.35),
        offsetY: evalScalar(raw.shadow.offsetY, scope, -1.22),
        liftScale: evalScalar(raw.shadow.liftScale, scope, 0.4),
      }
    : undefined;

  const backdropSlot = raw.backdrop?.startsWith("slot:") ? raw.backdrop.slice(5) : undefined;
  const backdropComponent = raw.backdrop?.startsWith("component:") ? raw.backdrop.slice(10) : undefined;
  const backdropProcedural = raw.backdrop?.startsWith("procedural:") ? raw.backdrop.slice(11) : undefined;

  return {
    scope,
    environment: raw.environment ?? "studio",
    ...(raw.toneMapping ? { toneMapping: raw.toneMapping } : {}),
    dither: raw.dither !== false,
    edrHeadroomMax: raw.edrHeadroomMax ?? 1,
    ...(raw.wind
      ? {
          wind: {
            direction: raw.wind.direction ?? [1, 0, 0],
            strength: Math.max(0, raw.wind.strength ?? 0),
            gust: Math.min(1, Math.max(0, raw.wind.gust ?? 0.5)),
          },
        }
      : {}),
    ...(backdropSlot ? { backdropSlot } : {}),
    ...(backdropComponent ? { backdropComponent } : {}),
    ...(backdropProcedural ? { backdropProcedural } : {}),
    camera,
    lights,
    materials,
    propDefs,
    resolvedProps,
    variants,
    nodes,
    nodeMap,
    initialState,
    states,
    transitions: raw.transitions ?? [],
    constraints,
    rigConstraints,
    layers,
    bindings,
    actions,
    ...(idle ? { idle } : {}),
    ...(orbit ? { orbit } : {}),
    tapRules: raw.interaction?.tap ?? [],
    pressRules: raw.interaction?.press ?? [],
    ...(raw.interaction?.hover ? { hover: raw.interaction.hover } : {}),
    ...(flight ? { flight } : {}),
    ...(shadow ? { shadow } : {}),
  };
}

function cloneNodeTransform(t: Scene3DNodeTransform): Scene3DNodeTransform {
  return {
    ...t,
    ...(t.morphWeights ? { morphWeights: { ...t.morphWeights } } : {}),
    ...(t.materials ? { materials: [...t.materials] } : {}),
  };
}

function cloneNodes(nodes: Record<string, Scene3DNodeTransform>): Record<string, Scene3DNodeTransform> {
  const out: Record<string, Scene3DNodeTransform> = {};
  for (const [k, v] of Object.entries(nodes)) out[k] = cloneNodeTransform(v);
  return out;
}

export function readScene3DNodeChannel(t: Scene3DNodeTransform, channel: string): number {
  switch (channel) {
    case "translateX": return t.translateX;
    case "translateY": return t.translateY;
    case "translateZ": return t.translateZ;
    case "rotateX": return t.rotateX;
    case "rotateY": return t.rotateY;
    case "rotateZ": return t.rotateZ;
    case "scaleX": return t.scaleX;
    case "scaleY": return t.scaleY;
    case "scaleZ": return t.scaleZ;
    case "peel": return t.peel;
    case "arch": return t.arch;
    case "curl": return t.curl;
    case "cornerCurl": return t.cornerCurl;
    case "wave.lobes": return t.waveLobes;
    case "wave.amplitude": return t.waveAmplitude;
    case "wave.phase": return t.wavePhase;
    case "wave.secondaryLobes": return t.waveSecondaryLobes;
    case "wave.secondaryAmplitude": return t.waveSecondaryAmplitude;
    case "wave.secondaryPhase": return t.waveSecondaryPhase;
    default:
      if (channel.startsWith("morph.")) return t.morphWeights?.[channel.slice(6)] ?? 0;
      return 0;
  }
}

export function writeScene3DNodeChannel(t: Scene3DNodeTransform, channel: string, value: number): void {
  switch (channel) {
    case "translateX": t.translateX = value; break;
    case "translateY": t.translateY = value; break;
    case "translateZ": t.translateZ = value; break;
    case "rotateX": t.rotateX = value; break;
    case "rotateY": t.rotateY = value; break;
    case "rotateZ": t.rotateZ = value; break;
    case "scaleX": t.scaleX = value; break;
    case "scaleY": t.scaleY = value; break;
    case "scaleZ": t.scaleZ = value; break;
    case "peel": t.peel = value; break;
    case "arch": t.arch = value; break;
    case "curl": t.curl = value; break;
    case "cornerCurl": t.cornerCurl = value; break;
    case "wave.lobes": t.waveLobes = value; break;
    case "wave.amplitude": t.waveAmplitude = value; break;
    case "wave.phase": t.wavePhase = value; break;
    case "wave.secondaryLobes": t.waveSecondaryLobes = value; break;
    case "wave.secondaryAmplitude": t.waveSecondaryAmplitude = value; break;
    case "wave.secondaryPhase": t.waveSecondaryPhase = value; break;
    default:
      if (channel.startsWith("morph.")) {
        if (!t.morphWeights) t.morphWeights = {};
        t.morphWeights[channel.slice(6)] = value;
      }
      break;
  }
}

export function applyScene3DConstraints(scene: Scene3D, pose: Scene3DEvaluatedPose): Scene3DEvaluatedPose {
  for (const c of scene.constraints) {
    if (c.type === "clamp" && c.prop) {
      const target = pose.nodes[c.node];
      if (!target) continue;
      let val = readScene3DNodeChannel(target, c.prop);
      if (c.min !== undefined) val = Math.max(c.min, val);
      if (c.max !== undefined) val = Math.min(c.max, val);
      writeScene3DNodeChannel(target, c.prop, val);
    } else if (c.type === "followMin" && c.prop && c.sourceNode && c.sourceProp) {
      const target = pose.nodes[c.node];
      const source = pose.nodes[c.sourceNode];
      if (!target || !source) continue;
      let val = Math.max(readScene3DNodeChannel(source, c.sourceProp) + (c.offset ?? 0), readScene3DNodeChannel(target, c.prop));
      if (c.max !== undefined) val = Math.min(c.max, val);
      writeScene3DNodeChannel(target, c.prop, val);
    } else if (c.type === "visibility" && c.sourceNode && c.sourceProp) {
      const target = pose.nodes[c.node];
      const source = pose.nodes[c.sourceNode];
      if (!target || !source) continue;
      const mag = Math.abs(readScene3DNodeChannel(source, c.sourceProp));
      if (c.absGreaterThan !== undefined) target.visible = mag >= c.absGreaterThan;
      else if (c.absLessThan !== undefined) target.visible = mag <= c.absLessThan;
    } else if (c.type === "drive" && c.prop && c.sourceNode && c.sourceProp && c.inputAbsMax) {
      const target = pose.nodes[c.node];
      const source = pose.nodes[c.sourceNode];
      if (!target || !source) continue;
      const ratio = Math.min(1, Math.max(0, Math.abs(readScene3DNodeChannel(source, c.sourceProp)) / c.inputAbsMax));
      writeScene3DNodeChannel(target, c.prop, (c.from ?? 0) + ((c.to ?? 0) - (c.from ?? 0)) * ratio);
    } else if (c.type === "driveCamera" && c.sourceNode && c.sourceProp && c.inputAbsMax && c.fromPosition && c.toPosition) {
      const source = pose.nodes[c.sourceNode];
      if (!source) continue;
      const ratio = Math.min(1, Math.max(0, Math.abs(readScene3DNodeChannel(source, c.sourceProp)) / c.inputAbsMax));
      pose.cameraPosition = [
        c.fromPosition[0] + (c.toPosition[0] - c.fromPosition[0]) * ratio,
        c.fromPosition[1] + (c.toPosition[1] - c.fromPosition[1]) * ratio,
        c.fromPosition[2] + (c.toPosition[2] - c.fromPosition[2]) * ratio,
      ];
    }
  }
  return pose;
}

function interpolateNodeTransform(
  s: Scene3DNodeTransform,
  e: Scene3DNodeTransform,
  t: number,
  lift = 0,
): Scene3DNodeTransform {
  const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
  const TAU = Math.PI * 2;
  const lerpPhase2Pi = (a: number, b: number, u: number) => {
    const diff = ((((b - a) % TAU) + Math.PI * 3) % TAU) - Math.PI;
    return a + diff * u;
  };
  let morphWeights: Record<string, number> | undefined;
  if (s.morphWeights || e.morphWeights) {
    morphWeights = {};
    const keys = new Set([...Object.keys(s.morphWeights ?? {}), ...Object.keys(e.morphWeights ?? {})]);
    for (const k of keys) {
      morphWeights[k] = lerp(s.morphWeights?.[k] ?? 0, e.morphWeights?.[k] ?? 0, t);
    }
  }
  let d: string | undefined;
  if (s.d && e.d) {
    const dt = Math.max(0, Math.min(1, t));
    d = s.d === e.d ? e.d : (interpolatePathData(s.d, e.d, dt) ?? (dt < 0.5 ? s.d : e.d));
  } else {
    d = t < 0.5 ? (s.d ?? e.d) : (e.d ?? s.d);
  }
  const materials = t < 0.5 ? (s.materials ?? e.materials) : (e.materials ?? s.materials);
  return {
    translateX: lerp(s.translateX, e.translateX, t),
    translateY: lerp(s.translateY, e.translateY, t) + lift,
    translateZ: lerp(s.translateZ, e.translateZ, t),
    rotateX: lerp(s.rotateX, e.rotateX, t),
    rotateY: lerp(s.rotateY, e.rotateY, t),
    rotateZ: lerp(s.rotateZ, e.rotateZ, t),
    scaleX: lerp(s.scaleX, e.scaleX, t),
    scaleY: lerp(s.scaleY, e.scaleY, t),
    scaleZ: lerp(s.scaleZ, e.scaleZ, t),
    peel: lerp(s.peel, e.peel, t),
    arch: lerp(s.arch, e.arch, t),
    curl: lerp(s.curl, e.curl, t),
    cornerCurl: lerp(s.cornerCurl, e.cornerCurl, t),
    peelForward: e.peel >= s.peel,
    waveLobes: lerp(s.waveLobes, e.waveLobes, t),
    waveAmplitude: lerp(s.waveAmplitude, e.waveAmplitude, t),
    wavePhase: lerpPhase2Pi(s.wavePhase, e.wavePhase, t),
    waveSecondaryLobes: lerp(s.waveSecondaryLobes, e.waveSecondaryLobes, t),
    waveSecondaryAmplitude: lerp(s.waveSecondaryAmplitude, e.waveSecondaryAmplitude, t),
    waveSecondaryPhase: lerpPhase2Pi(s.waveSecondaryPhase, e.waveSecondaryPhase, t),
    ...(d !== undefined ? { d } : {}),
    ...(morphWeights ? { morphWeights } : {}),
    ...(materials ? { materials: [...materials] } : {}),
    visible: e.visible,
  };
}

/** Smoothly crossfades between two full Scene3D poses (used for action/state timeline `blendIn`/`blendOut`). */
export function blendScene3DPoses(
  scene: Scene3D,
  fromPose: Scene3DEvaluatedPose,
  toPose: Scene3DEvaluatedPose,
  weight: number,
): Scene3DEvaluatedPose {
  const t = Number.isFinite(weight) ? weight : 1;
  const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
  const TAU = Math.PI * 2;
  const lerpPhase2Pi = (a: number, b: number, u: number) => {
    const diff = ((((b - a) % TAU) + Math.PI * 3) % TAU) - Math.PI;
    return a + diff * u;
  };
  const nodes: Record<string, Scene3DNodeTransform> = {};
  for (const [name, node] of Object.entries(scene.nodeMap)) {
    const s = fromPose.nodes[name] ?? node.base;
    const e = toPose.nodes[name] ?? node.base;
    nodes[name] = interpolateNodeTransform(s, e, t);
  }
  const pose: Scene3DEvaluatedPose = {
    nodes,
    cameraPosition: [
      lerp(fromPose.cameraPosition[0], toPose.cameraPosition[0], t),
      lerp(fromPose.cameraPosition[1], toPose.cameraPosition[1], t),
      lerp(fromPose.cameraPosition[2], toPose.cameraPosition[2], t),
    ],
    cameraLookAt: [
      lerp(fromPose.cameraLookAt[0], toPose.cameraLookAt[0], t),
      lerp(fromPose.cameraLookAt[1], toPose.cameraLookAt[1], t),
      lerp(fromPose.cameraLookAt[2], toPose.cameraLookAt[2], t),
    ],
    cameraFov: lerp(fromPose.cameraFov, toPose.cameraFov, t),
    ...(toPose.peel ? { peel: toPose.peel } : fromPose.peel ? { peel: fromPose.peel } : {}),
    ...(toPose.materials ? { materials: toPose.materials } : fromPose.materials ? { materials: fromPose.materials } : {}),
  };
  return applyScene3DConstraints(scene, pose);
}

export function evaluateScene3DState(
  scene: Scene3D,
  stateName: string,
  orbit: { yaw?: number; pitch?: number } = {},
): Scene3DEvaluatedPose {
  const st = scene.states[stateName];
  const nodes: Record<string, Scene3DNodeTransform> = {};
  if (st) {
    for (const [k, v] of Object.entries(st.nodes)) nodes[k] = cloneNodeTransform(v);
  } else {
    for (const [k, n] of Object.entries(scene.nodeMap)) nodes[k] = cloneNodeTransform(n.base);
  }
  if (scene.orbit && (orbit.yaw || orbit.pitch)) {
    const target = nodes[scene.orbit.target];
    if (target) {
      target.rotateY += orbit.yaw ?? 0;
      target.rotateX = Math.min(
        scene.orbit.maxPitch,
        Math.max(scene.orbit.minPitch, target.rotateX + (orbit.pitch ?? 0)),
      );
    }
  }
  const pose: Scene3DEvaluatedPose = {
    nodes,
    cameraPosition: st ? [...st.cameraPosition] : [...scene.camera.position],
    cameraLookAt: st ? [...st.cameraLookAt] : [...scene.camera.lookAt],
    cameraFov: st ? st.cameraFov : scene.camera.fov,
    ...(st?.materials ? { materials: st.materials } : {}),
  };
  return applyScene3DConstraints(scene, pose);
}

export function findScene3DTransition(
  scene: Scene3D,
  fromState: string,
  toState: string,
): RawScene3DTransition | undefined {
  return scene.transitions.find(
    (tr) => (tr.from === fromState || tr.from === "*") && (tr.to === toState || tr.to === "*"),
  );
}

function frameScalar(frame: Frame, target: string, prop: string, fallback: number): number {
  const v = frame[target]?.[prop];
  return typeof v === "number" ? v : fallback;
}

export function evaluateScene3DTransition(
  scene: Scene3D,
  startPose: Scene3DEvaluatedPose,
  toState: string,
  timeline: Timeline,
  frameNumber: number,
  targetName = "transition",
): Scene3DEvaluatedPose {
  const frame = sampleTimeline(timeline, frameNumber);
  return evaluateScene3DTransitionFrame(scene, startPose, toState, frame, targetName);
}

/** Interpolates from `startPose` to an arbitrary live `endPose` driven by a transition timeline frame. */
export function evaluateScene3DTransitionToPose(
  scene: Scene3D,
  startPose: Scene3DEvaluatedPose,
  endPose: Scene3DEvaluatedPose,
  frame: Frame,
  targetName = "transition",
): Scene3DEvaluatedPose {
  const poseT = frameScalar(frame, targetName, "x-pose", 1);
  const nodes: Record<string, Scene3DNodeTransform> = {};
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  for (const [name, node] of Object.entries(scene.nodeMap)) {
    const s = startPose.nodes[name] ?? node.base;
    const e = endPose.nodes[name] ?? node.base;
    const t = frameScalar(frame, targetName, node.blendTrack, poseT);
    const lift = node.liftTrack ? frameScalar(frame, targetName, node.liftTrack, 0) : 0;
    nodes[name] = interpolateNodeTransform(s, e, t, lift);
  }
  const pose: Scene3DEvaluatedPose = {
    nodes,
    cameraPosition: [
      lerp(startPose.cameraPosition[0], endPose.cameraPosition[0], poseT),
      lerp(startPose.cameraPosition[1], endPose.cameraPosition[1], poseT),
      lerp(startPose.cameraPosition[2], endPose.cameraPosition[2], poseT),
    ],
    cameraLookAt: [
      lerp(startPose.cameraLookAt[0], endPose.cameraLookAt[0], poseT),
      lerp(startPose.cameraLookAt[1], endPose.cameraLookAt[1], poseT),
      lerp(startPose.cameraLookAt[2], endPose.cameraLookAt[2], poseT),
    ],
    cameraFov: lerp(startPose.cameraFov, endPose.cameraFov, poseT),
    ...(endPose.materials ? { materials: endPose.materials } : startPose.materials ? { materials: startPose.materials } : {}),
  };
  return applyScene3DConstraints(scene, pose);
}

export function evaluateScene3DTransitionFrame(
  scene: Scene3D,
  startPose: Scene3DEvaluatedPose,
  toState: string,
  frame: Frame,
  targetName = "transition",
): Scene3DEvaluatedPose {
  const endState = scene.states[toState];
  const poseT = frameScalar(frame, targetName, "x-pose", 1);
  const nodes: Record<string, Scene3DNodeTransform> = {};
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  for (const [name, node] of Object.entries(scene.nodeMap)) {
    const s = startPose.nodes[name] ?? node.base;
    const e = endState?.nodes[name] ?? node.base;
    const t = frameScalar(frame, targetName, node.blendTrack, poseT);
    const lift = node.liftTrack ? frameScalar(frame, targetName, node.liftTrack, 0) : 0;
    nodes[name] = interpolateNodeTransform(s, e, t, lift);
  }
  const endCamPos = endState?.cameraPosition ?? scene.camera.position;
  const endCamLook = endState?.cameraLookAt ?? scene.camera.lookAt;
  const endFov = endState?.cameraFov ?? scene.camera.fov;
  const pose: Scene3DEvaluatedPose = {
    nodes,
    cameraPosition: [
      lerp(startPose.cameraPosition[0], endCamPos[0], poseT),
      lerp(startPose.cameraPosition[1], endCamPos[1], poseT),
      lerp(startPose.cameraPosition[2], endCamPos[2], poseT),
    ],
    cameraLookAt: [
      lerp(startPose.cameraLookAt[0], endCamLook[0], poseT),
      lerp(startPose.cameraLookAt[1], endCamLook[1], poseT),
      lerp(startPose.cameraLookAt[2], endCamLook[2], poseT),
    ],
    cameraFov: lerp(startPose.cameraFov, endFov, poseT),
    ...(endState?.materials ? { materials: endState.materials } : startPose.materials ? { materials: startPose.materials } : {}),
  };
  return applyScene3DConstraints(scene, pose);
}

/** Applies any node-targeted tracks (deltas, wave.*, morph.*, path d) from a sampled timeline frame onto a cloned node transform map. */
export function applyScene3DTimelineFrame(
  nodes: Record<string, Scene3DNodeTransform>,
  frame: Frame,
): void {
  for (const [targetName, props] of Object.entries(frame)) {
    const node = nodes[targetName];
    if (!node || !props) continue;
    for (const [prop, rawVal] of Object.entries(props)) {
      if (prop === "d" && typeof rawVal === "string") {
        node.d = rawVal;
        continue;
      }
      if (typeof rawVal !== "number") continue;
      if (prop === "translateX" || prop === "x-translateX") node.translateX += rawVal;
      else if (prop === "translateY" || prop === "x-translateY") node.translateY += rawVal;
      else if (prop === "translateZ" || prop === "x-translateZ") node.translateZ += rawVal;
      else if (prop === "rotateX" || prop === "x-rotateX") node.rotateX += rawVal;
      else if (prop === "rotateY" || prop === "x-rotateY") node.rotateY += rawVal;
      else if (prop === "rotate" || prop === "rotateZ" || prop === "x-rotateZ") node.rotateZ += rawVal;
      else if (prop === "scale" || prop === "x-scale") {
        node.scaleX *= rawVal;
        node.scaleY *= rawVal;
        node.scaleZ *= rawVal;
      } else if (prop === "scaleX" || prop === "x-scaleX") node.scaleX *= rawVal;
      else if (prop === "scaleY" || prop === "x-scaleY") node.scaleY *= rawVal;
      else if (prop === "scaleZ" || prop === "x-scaleZ") node.scaleZ *= rawVal;
      else if (prop === "peel" || prop === "x-peel") node.peel += rawVal;
      else if (prop === "arch" || prop === "x-arch") node.arch += rawVal;
      else if (prop === "curl" || prop === "x-curl") node.curl += rawVal;
      else if (prop === "cornerCurl" || prop === "x-cornerCurl") node.cornerCurl += rawVal;
      else if (prop === "wave.lobes") node.waveLobes = rawVal;
      else if (prop === "wave.amplitude") node.waveAmplitude = rawVal;
      else if (prop === "wave.phase") node.wavePhase = rawVal;
      else if (prop === "wave.secondaryLobes") node.waveSecondaryLobes = rawVal;
      else if (prop === "wave.secondaryAmplitude") node.waveSecondaryAmplitude = rawVal;
      else if (prop === "wave.secondaryPhase") node.waveSecondaryPhase = rawVal;
      else if (prop === "x-wavePhase") node.wavePhase += rawVal;
      else if (prop === "x-waveSecondaryPhase") node.waveSecondaryPhase += rawVal;
      else if (prop === "x-waveAmplitude") node.waveAmplitude += rawVal;
      else if (prop === "x-waveSecondaryAmplitude") node.waveSecondaryAmplitude += rawVal;
      else if (prop.startsWith("morph.")) {
        if (!node.morphWeights) node.morphWeights = {};
        node.morphWeights[prop.slice(6)] = rawVal;
      }
    }
  }
}

/**
 * Applies one animation layer's sampled timeline `frame` to the masked nodes of `pose` (spec/scene3d.md §6.7).
 * `override` replaces what lower layers did to a masked node: it blends from the node's value in `pose` toward its
 * value in `restPose` with the layer's tracks applied, by `weight`. `additive` applies the layer's tracks on top of
 * `pose`, scaled by `weight` (deltas scale, multipliers blend from 1, absolute channels blend toward the track value).
 * Nodes outside the mask are untouched.
 */
export function applyScene3DLayer(
  scene: Scene3D,
  restPose: Scene3DEvaluatedPose,
  pose: Scene3DEvaluatedPose,
  layer: Scene3DLayer,
  frame: Frame,
  weight = layer.weight,
): Scene3DEvaluatedPose {
  const w = Math.max(0, Math.min(1, weight));
  if (w <= 0) return pose;
  const nodes = { ...pose.nodes };
  for (const name of layer.mask) {
    const node = scene.nodeMap[name];
    if (!node) continue;
    const current = pose.nodes[name] ?? node.base;
    const masked: Frame = frame[name] ? { [name]: frame[name]! } : {};
    if (layer.mode === "override") {
      const layered: Record<string, Scene3DNodeTransform> = { [name]: cloneNodeTransform(restPose.nodes[name] ?? node.base) };
      applyScene3DTimelineFrame(layered, masked);
      const blended = interpolateNodeTransform(current, layered[name]!, w);
      blended.visible = current.visible;
      blended.peelForward = current.peelForward ?? true;
      nodes[name] = blended;
    } else {
      const scaled: Record<string, number | string> = {};
      for (const [prop, v] of Object.entries(frame[name] ?? {})) {
        if (typeof v !== "number") continue;
        if (/^(x-)?scale[XYZ]?$/.test(prop)) scaled[prop] = 1 + (v - 1) * w;
        else if (prop.startsWith("morph.")) scaled[prop] = (current.morphWeights?.[prop.slice(6)] ?? 0) * (1 - w) + v * w;
        else if (/^wave\.(lobes|amplitude|phase|secondaryLobes|secondaryAmplitude|secondaryPhase)$/.test(prop)) {
          scaled[prop] = readScene3DNodeChannel(current, prop) * (1 - w) + v * w;
        } else scaled[prop] = v * w;
      }
      const layered: Record<string, Scene3DNodeTransform> = { [name]: cloneNodeTransform(current) };
      applyScene3DTimelineFrame(layered, { [name]: scaled });
      nodes[name] = layered[name]!;
    }
  }
  return applyScene3DConstraints(scene, { ...pose, nodes: cloneNodes(nodes) });
}

/** Whether a layer plays in `state` (`whenState` unset means every state). */
export function scene3DLayerActive(layer: Scene3DLayer, state: string): boolean {
  return !layer.whenState || layer.whenState.includes(state);
}

/** Evaluates a looping `idle` or per-state timeline frame layered on top of a resting pose. */
export function evaluateScene3DIdleFrame(
  scene: Scene3D,
  basePose: Scene3DEvaluatedPose,
  frame: Frame,
): Scene3DEvaluatedPose {
  const nodes = cloneNodes(basePose.nodes);
  applyScene3DTimelineFrame(nodes, frame);
  const pose: Scene3DEvaluatedPose = {
    nodes,
    cameraPosition: [...basePose.cameraPosition],
    cameraLookAt: [...basePose.cameraLookAt],
    cameraFov: basePose.cameraFov,
    ...(basePose.peel ? { peel: basePose.peel } : {}),
    ...(basePose.materials ? { materials: basePose.materials } : {}),
  };
  return applyScene3DConstraints(scene, pose);
}

export function evaluateScene3DActionFrame(
  scene: Scene3D,
  basePose: Scene3DEvaluatedPose,
  action: Scene3DAction,
  frame: Frame,
): Scene3DEvaluatedPose {
  const nodes = cloneNodes(basePose.nodes);
  applyScene3DTimelineFrame(nodes, frame);
  const rockNode = action.rockNode ? nodes[action.rockNode] : undefined;
  if (rockNode) {
    if (action.rockXProp) rockNode.rotateX += frameScalar(frame, action.target, action.rockXProp, 0);
    if (action.rockYProp) rockNode.rotateY += frameScalar(frame, action.target, action.rockYProp, 0);
  }
  let peel: Scene3DPeelState | undefined;
  if (action.sheetNode) {
    const progress = frameScalar(frame, action.target, action.progressProp, action.forward ? 1 : 0);
    const sheet = nodes[action.sheetNode];
    if (sheet) {
      sheet.visible = true;
      sheet.peel = progress;
      sheet.peelForward = action.forward;
    }
    peel = {
      sheetNode: action.sheetNode,
      active: true,
      progress,
      forward: action.forward,
    };
  }
  const pose: Scene3DEvaluatedPose = {
    nodes,
    cameraPosition: [...basePose.cameraPosition],
    cameraLookAt: [...basePose.cameraLookAt],
    cameraFov: basePose.cameraFov,
    ...(peel ? { peel } : {}),
    ...(basePose.materials ? { materials: basePose.materials } : {}),
  };
  return applyScene3DConstraints(scene, pose);
}

/** Resolves merged numeric parameters for an action (action defaults <- tap rule params <- runtime caller params). */
export function resolveScene3DActionParams(
  scene: Scene3D,
  action: Scene3DAction,
  tapParams?: Record<string, ScalarExpr>,
  runtimeParams?: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = { ...(action.params ?? {}) };
  if (tapParams) {
    for (const [k, v] of Object.entries(tapParams)) {
      merged[k] = evalScalar(v, scene.scope, 0);
    }
  }
  if (runtimeParams) {
    for (const [k, v] of Object.entries(runtimeParams)) {
      merged[k] = v;
    }
  }
  return merged;
}

const DEFAULT_SCENE3D_ADDITIVE_CHANNELS = new Set([
  "translateX", "translateY", "translateZ",
  "rotateX", "rotateY", "rotateZ",
]);
const DEFAULT_SCENE3D_MULTIPLICATIVE_CHANNELS = new Set([
  "scaleX", "scaleY", "scaleZ",
]);

function scene3DBindingMode(b: Scene3DBinding): "add" | "multiply" | "replace" {
  if (b.additive === true) return "add";
  if (b.additive === false) return "replace";
  if (DEFAULT_SCENE3D_ADDITIVE_CHANNELS.has(b.prop)) return "add";
  if (DEFAULT_SCENE3D_MULTIPLICATIVE_CHANNELS.has(b.prop)) return "multiply";
  return "replace";
}

/**
 * Evaluates reactive `scene3d.bindings` (continuous hover/pointer tracking with closed-form spring smoothing)
 * on top of `basePose`. Mutates/populates `springStates` in place and returns `{ pose, settled }`.
 */
export function evaluateScene3DBindings(
  scene: Scene3D,
  basePose: Scene3DEvaluatedPose,
  options: {
    hovered?: boolean;
    pressed?: boolean;
    pointerX?: number;
    pointerY?: number;
    state?: string;
    inputs?: Record<string, boolean>;
    dt?: number;
    springStates?: Map<number, BindingSpringState>;
    theme?: Theme;
  } = {},
): { pose: Scene3DEvaluatedPose; settled: boolean } {
  if (scene.bindings.length === 0) return { pose: basePose, settled: true };

  const nodes = cloneNodes(basePose.nodes);
  const hovered = options.hovered ?? false;
  const pressed = options.pressed ?? false;
  const pointerX = Math.min(1, Math.max(0, options.pointerX ?? 0.5));
  const pointerY = Math.min(1, Math.max(0, options.pointerY ?? 0.5));
  const stateName = options.state ?? scene.initialState;
  const inputs: Record<string, boolean> = {
    ...(options.inputs ?? {}),
    hovered,
    pressed,
  };
  const scope: Record<string, number> = {
    ...scene.scope,
    pointerX,
    pointerY,
    hovered: hovered ? 1 : 0,
    pressed: pressed ? 1 : 0,
  };
  for (const [k, v] of Object.entries(inputs)) {
    if (!(k in scope)) scope[k] = v ? 1 : 0;
  }

  let settled = true;
  const dt = options.dt ?? 0;

  scene.bindings.forEach((b, idx) => {
    const node = nodes[b.target];
    if (!node) return;
    const active = bindingMatchesWhen(b.when, scene.resolvedProps, inputs, stateName);
    const mode = scene3DBindingMode(b);
    const baseVal = readScene3DNodeChannel(node, b.prop);
    const restVal = mode === "add" ? 0 : mode === "multiply" ? 1 : baseVal;
    const rawTarget = active ? evalScalar(b.expr, scope, restVal) : restVal;

    const springParams = b.motion !== undefined ? resolveBindingSpring(b.motion, options.theme) : null;
    let applied = rawTarget;

    if (springParams && options.springStates) {
      let st = options.springStates.get(idx);
      if (!st) {
        st = { value: restVal, velocity: 0, initialized: true, engaging: active };
        options.springStates.set(idx, st);
      }
      if (active) st.engaging = true;
      if (st.engaging) {
        const res = stepSpring(st.value, st.velocity, rawTarget, springParams, dt);
        st.value = res.value;
        st.velocity = res.velocity;
        if (!res.settled) settled = false;
        else if (!active) st.engaging = false;
        applied = st.value;
      } else {
        applied = restVal;
      }
    } else if (!active) {
      return;
    }

    if (mode === "add") {
      writeScene3DNodeChannel(node, b.prop, baseVal + applied);
    } else if (mode === "multiply") {
      writeScene3DNodeChannel(node, b.prop, baseVal * applied);
    } else {
      if (active || (springParams && options.springStates?.get(idx)?.engaging)) {
        writeScene3DNodeChannel(node, b.prop, applied);
      }
    }
  });

  const pose: Scene3DEvaluatedPose = {
    nodes,
    cameraPosition: [...basePose.cameraPosition],
    cameraLookAt: [...basePose.cameraLookAt],
    cameraFov: basePose.cameraFov,
    ...(basePose.peel ? { peel: basePose.peel } : {}),
    ...(basePose.materials ? { materials: basePose.materials } : {}),
  };
  return { pose: applyScene3DConstraints(scene, pose), settled };
}

function matchesPointerRule(
  rule: { whenState?: string[]; node?: string; minX?: number; maxX?: number; minY?: number; maxY?: number },
  currentState: string,
  normalizedX: number,
  normalizedY: number,
  hitChain: ReadonlyArray<string>,
): boolean {
  if (rule.whenState && !rule.whenState.includes(currentState)) return false;
  if (rule.node !== undefined) {
    if (!hitChain.includes(rule.node)) return false;
  }
  if (rule.minX !== undefined && normalizedX < rule.minX) return false;
  if (rule.maxX !== undefined && (rule.maxX >= 1 ? normalizedX > rule.maxX : normalizedX >= rule.maxX)) return false;
  if (rule.minY !== undefined && normalizedY < rule.minY) return false;
  if (rule.maxY !== undefined && (rule.maxY >= 1 ? normalizedY > rule.maxY : normalizedY >= rule.maxY)) return false;
  return true;
}

export function matchScene3DTap(
  scene: Scene3D,
  currentState: string,
  normalizedX: number,
  normalizedY = 0.5,
  hitNodeOrChain?: string | ReadonlyArray<string>,
): RawScene3DTapRule | undefined {
  const hitChain = Array.isArray(hitNodeOrChain)
    ? hitNodeOrChain
    : typeof hitNodeOrChain === "string"
      ? [hitNodeOrChain]
      : [];
  for (const rule of scene.tapRules) {
    if (matchesPointerRule(rule, currentState, normalizedX, normalizedY, hitChain)) {
      return rule;
    }
  }
  // Fallback to node-level shorthand `tap` attribute on closest hit node (or ancestor)
  for (const nName of hitChain) {
    const node = scene.nodeMap[nName];
    if (node?.tap) {
      if (node.tap in scene.actions) return { node: nName, action: node.tap, emit: node.tap };
      if (node.tap in scene.states) return { node: nName, transitionTo: node.tap, emit: node.tap };
      return { node: nName, emit: node.tap };
    }
  }
  return undefined;
}

/** Matches pointer-down press/anticipation state from `interaction.press`, `interaction.tap[].pressedState`, or `node.pressedState`. */
export function matchScene3DPress(
  scene: Scene3D,
  currentState: string,
  normalizedX: number,
  normalizedY = 0.5,
  hitNodeOrChain?: string | ReadonlyArray<string>,
): string | undefined {
  const hitChain = Array.isArray(hitNodeOrChain)
    ? hitNodeOrChain
    : typeof hitNodeOrChain === "string"
      ? [hitNodeOrChain]
      : [];
  for (const rule of scene.pressRules) {
    if (matchesPointerRule(rule, currentState, normalizedX, normalizedY, hitChain)) {
      return rule.state;
    }
  }
  for (const rule of scene.tapRules) {
    if (rule.pressedState && matchesPointerRule(rule, currentState, normalizedX, normalizedY, hitChain)) {
      return rule.pressedState;
    }
  }
  for (const nName of hitChain) {
    const node = scene.nodeMap[nName];
    if (node?.pressedState) return node.pressedState;
  }
  return undefined;
}

// MARK: - Peeling Sheet Reference Mesh Math (spec/scene3d.md §5.2)

export function peelSheetAngle(
  u: number,
  v: number,
  progress: number,
  isForward: boolean,
  maxAngle = (140 * Math.PI) / 180,
  curlBoost = 0.58,
): number {
  const delay = (1 - u) * 0.34 + v * 0.14;
  const span = 0.52;
  if (isForward) {
    const raw = Math.min(Math.max((progress - delay) / span, 0), 1);
    const s = raw * raw * (3 - 2 * raw);
    const curl = curlBoost * Math.sin(s * Math.PI) * u;
    return maxAngle * s + curl;
  } else {
    const rev = 1 - progress;
    const raw = Math.min(Math.max((rev - delay) / span, 0), 1);
    const sRev = raw * raw * (3 - 2 * raw);
    const s = 1 - sRev;
    const curl = curlBoost * Math.sin(sRev * Math.PI) * u;
    return Math.max(0, maxAngle * s - curl);
  }
}

export function evaluatePeelingSheetMesh(
  params: {
    width: number;
    height: number;
    outerRadius: number;
    cols?: number;
    rows?: number;
    maxAngle?: number;
    curlBoost?: number;
    arch?: number;
    curl?: number;
    cornerCurl?: number;
  },
  progress: number,
  isForward: boolean,
): PeelingSheetMeshData {
  const cols = params.cols ?? 22;
  const rows = params.rows ?? 14;
  const w = params.width;
  const h = params.height;
  const r = Math.min(params.outerRadius, Math.min(w, h) * 0.45);
  const maxAngle = params.maxAngle ?? (140 * Math.PI) / 180;
  const curlBoost = params.curlBoost ?? 0.58;
  const arch = params.arch ?? 0;
  const curl = params.curl ?? 0;
  const cornerCurl = params.cornerCurl ?? 0;
  const halfH = h * 0.5;
  const stride = cols + 1;
  const countPerSide = stride * (rows + 1);
  const t = Math.min(Math.max(progress, 0), 1);

  const baseX = new Float64Array(countPerSide);
  const baseY = new Float64Array(countPerSide);
  const uvs = new Array<number>(countPerSide * 4);

  for (let j = 0; j <= rows; j++) {
    const vNorm = j / rows;
    const rawY = (vNorm - 0.5) * h;
    for (let i = 0; i <= cols; i++) {
      const uNorm = i / cols;
      let x = uNorm * w;
      let y = rawY;
      if (x > w - r && Math.abs(y) > halfH - r) {
        const cx = w - r;
        const cy = y >= 0 ? halfH - r : -(halfH - r);
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > r && dist > 0.0001) {
          const s = r / dist;
          x = cx + dx * s;
          y = cy + dy * s;
        }
      }
      const idx = j * stride + i;
      baseX[idx] = x;
      baseY[idx] = y;
      const uFront = x / w;
      const vTex = 1 - (y / h + 0.5);
      uvs[idx * 2] = uFront;
      uvs[idx * 2 + 1] = vTex;
      const backIdx = countPerSide + idx;
      uvs[backIdx * 2] = 1 - uFront;
      uvs[backIdx * 2 + 1] = vTex;
    }
  }

  const midX = new Float64Array(countPerSide);
  const midY = new Float64Array(countPerSide);
  const midZ = new Float64Array(countPerSide);

  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    const cornerWeight = (1 - v) * (1 - v);
    let px = 0;
    let pz = 0;
    for (let i = 0; i <= cols; i++) {
      const idx = j * stride + i;
      if (i > 0) {
        const prev = idx - 1;
        const bx = baseX[idx]!;
        const bp = baseX[prev]!;
        const ds = Math.max(bx - bp, 0);
        const uMid = ((bp + bx) * 0.5) / w;
        let theta = peelSheetAngle(uMid, v, t, isForward, maxAngle, curlBoost);
        if (curl !== 0) theta += curl * uMid * uMid;
        if (cornerCurl !== 0) theta += cornerCurl * uMid * uMid * cornerWeight;
        px += ds * Math.cos(theta);
        pz += ds * Math.sin(theta);
      }
      const uCur = w > 0 ? Math.min(Math.max(baseX[idx]! / w, 0), 1) : 0;
      const archZ = arch !== 0 ? arch * Math.sin(Math.PI * Math.pow(uCur, 0.78)) : 0;
      midX[idx] = px;
      midY[idx] = baseY[idx]!;
      midZ[idx] = pz + archZ;
    }
  }

  const positions = new Array<number>(countPerSide * 6);
  const normals = new Array<number>(countPerSide * 6);

  for (let j = 0; j <= rows; j++) {
    const jPrev = Math.max(j - 1, 0);
    const jNext = Math.min(j + 1, rows);
    for (let i = 0; i <= cols; i++) {
      const iPrev = Math.max(i - 1, 0);
      const iNext = Math.min(i + 1, cols);
      const idx = j * stride + i;
      const uA = j * stride + iPrev;
      const uB = j * stride + iNext;
      const vA = jPrev * stride + i;
      const vB = jNext * stride + i;

      const tux = midX[uB]! - midX[uA]!;
      const tuy = midY[uB]! - midY[uA]!;
      const tuz = midZ[uB]! - midZ[uA]!;
      const tvx = midX[vB]! - midX[vA]!;
      const tvy = midY[vB]! - midY[vA]!;
      const tvz = midZ[vB]! - midZ[vA]!;

      const rx = tuy * tvz - tuz * tvy;
      const ry = tuz * tvx - tux * tvz;
      const rz = tux * tvy - tuy * tvx;
      const len = Math.hypot(rx, ry, rz);
      const nx = len > 0.00001 ? rx / len : 0;
      const ny = len > 0.00001 ? ry / len : 0;
      const nz = len > 0.00001 ? rz / len : 1;

      const halfThick = i === 0 ? 0.0004 : 0.0016;
      const px = midX[idx]!;
      const py = midY[idx]!;
      const pz = midZ[idx]!;

      const f3 = idx * 3;
      positions[f3] = px + nx * halfThick;
      positions[f3 + 1] = py + ny * halfThick;
      positions[f3 + 2] = pz + nz * halfThick;
      normals[f3] = nx;
      normals[f3 + 1] = ny;
      normals[f3 + 2] = nz;

      const b3 = (countPerSide + idx) * 3;
      positions[b3] = px - nx * halfThick;
      positions[b3 + 1] = py - ny * halfThick;
      positions[b3 + 2] = pz - nz * halfThick;
      normals[b3] = -nx;
      normals[b3 + 1] = -ny;
      normals[b3 + 2] = -nz;
    }
  }

  const frontIndices: number[] = [];
  const backIndices: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = (j + 1) * stride + i;
      const d = c + 1;
      frontIndices.push(a, b, c, b, d, c);
      backIndices.push(
        countPerSide + a, countPerSide + c, countPerSide + b,
        countPerSide + b, countPerSide + c, countPerSide + d,
      );
    }
  }

  return { cols, rows, positions, normals, uvs, frontIndices, backIndices };
}

// MARK: - Expressive Geometry Evaluators (torus, lathe, extrude, mesh)

function expandFlatTriangles(mesh: Scene3DIndexedMesh): Scene3DIndexedMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let k = 0; k + 2 < mesh.indices.length; k += 3) {
    const i0 = mesh.indices[k]!, i1 = mesh.indices[k + 1]!, i2 = mesh.indices[k + 2]!;
    const ax = mesh.positions[i0 * 3]!, ay = mesh.positions[i0 * 3 + 1]!, az = mesh.positions[i0 * 3 + 2]!;
    const bx = mesh.positions[i1 * 3]!, by = mesh.positions[i1 * 3 + 1]!, bz = mesh.positions[i1 * 3 + 2]!;
    const cx = mesh.positions[i2 * 3]!, cy = mesh.positions[i2 * 3 + 1]!, cz = mesh.positions[i2 * 3 + 2]!;
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) continue;
    nx /= len; ny /= len; nz /= len;
    const base = positions.length / 3;
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(
      mesh.uvs[i0 * 2] ?? 0, mesh.uvs[i0 * 2 + 1] ?? 0,
      mesh.uvs[i1 * 2] ?? 0, mesh.uvs[i1 * 2 + 1] ?? 0,
      mesh.uvs[i2 * 2] ?? 0, mesh.uvs[i2 * 2 + 1] ?? 0,
    );
    indices.push(base, base + 1, base + 2);
  }
  return { positions, normals, uvs, indices, materialSlot: mesh.materialSlot };
}

/** Builds a smooth (or faceted) torus lying in the XZ plane around the Y axis (matching SceneKit SCNTorus). */
export function evaluateTorusMesh(
  radius: number,
  tubeRadius: number,
  segments = 64,
  tubeSegments = 28,
  flatShading = false,
): Scene3DIndexedMesh {
  const segs = Math.max(3, Math.round(segments));
  const tSegs = Math.max(3, Math.round(tubeSegments));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const phi = u * Math.PI * 2;
    const cp = Math.cos(phi), sp = Math.sin(phi);
    for (let j = 0; j <= tSegs; j++) {
      const v = j / tSegs;
      const theta = v * Math.PI * 2;
      const ct = Math.cos(theta), st = Math.sin(theta);
      const r = radius + tubeRadius * ct;
      positions.push(r * cp, tubeRadius * st, r * sp);
      normals.push(ct * cp, st, ct * sp);
      uvs.push(u, v);
    }
  }
  const stride = tSegs + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < tSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = a + 1;
      const d = b + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const smooth: Scene3DIndexedMesh = { positions, normals, uvs, indices, materialSlot: 0 };
  return flatShading ? expandFlatTriangles(smooth) : smooth;
}

/**
 * Revolves a 2D [radius, y] profile around the Y axis.
 * - Use high `segments` (e.g. 64–72) with `flatShading: false` for sculpted beveled coins, trophies, goblets, or domes.
 * - Use low `segments` (e.g. 6–12) with `flatShading: true` for sparkling faceted gems, diamonds, and crystals.
 */
export function evaluateLatheMesh(
  rawProfile: ReadonlyArray<Vec2>,
  segments = 64,
  flatShading = false,
): Scene3DIndexedMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  if (rawProfile.length < 2) return { positions, normals, uvs, indices, materialSlot: 0 };

  const segs = Math.max(3, Math.round(segments));
  // Normalize profile direction so outward normal is consistently (dy, -dr)
  let signedFlux = 0;
  for (let j = 0; j < rawProfile.length - 1; j++) {
    const [r0, y0] = rawProfile[j]!;
    const [r1, y1] = rawProfile[j + 1]!;
    signedFlux += (Math.max(0, r0) + Math.max(0, r1)) * (y1 - y0);
  }
  const profile: Vec2[] = (signedFlux < 0 ? [...rawProfile].reverse() : [...rawProfile]).map(([r, y]) => [Math.max(0, r), y]);

  // Compute cumulative arc length for clean V coordinates and segment normals for crease splitting
  const m = profile.length;
  const arcV: number[] = [0];
  let totalLen = 0;
  const segNormals: Vec2[] = [];
  for (let j = 0; j < m - 1; j++) {
    const [r0, y0] = profile[j]!;
    const [r1, y1] = profile[j + 1]!;
    const dr = r1 - r0, dy = y1 - y0;
    const len = Math.hypot(dr, dy);
    totalLen += len;
    arcV.push(totalLen);
    if (len > 1e-8) segNormals.push([dy / len, -dr / len]);
    else segNormals.push([1, 0]);
  }
  const invLen = totalLen > 1e-8 ? 1 / totalLen : 1;

  if (flatShading) {
    for (let j = 0; j < m - 1; j++) {
      const [r0, y0] = profile[j]!;
      const [r1, y1] = profile[j + 1]!;
      if (Math.hypot(r1 - r0, y1 - y0) < 1e-8) continue;
      const v0 = arcV[j]! * invLen;
      const v1 = arcV[j + 1]! * invLen;
      for (let i = 0; i < segs; i++) {
        const u0 = i / segs, u1 = (i + 1) / segs;
        const a0 = u0 * Math.PI * 2, a1 = u1 * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        const p00: Vec3 = [r0 * c0, y0, r0 * s0];
        const p10: Vec3 = [r0 * c1, y0, r0 * s1];
        const p01: Vec3 = [r1 * c0, y1, r1 * s0];
        const p11: Vec3 = [r1 * c1, y1, r1 * s1];

        const pushTri = (a: Vec3, b: Vec3, c: Vec3, ua: number, va: number, ub: number, vb: number, uc: number, vc: number) => {
          const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
          const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
          let nx = e1y * e2z - e1z * e2y;
          let ny = e1z * e2x - e1x * e2z;
          let nz = e1x * e2y - e1y * e2x;
          const l = Math.hypot(nx, ny, nz);
          if (l < 1e-9) return;
          nx /= l; ny /= l; nz /= l;
          const base = positions.length / 3;
          positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
          normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
          uvs.push(ua, va, ub, vb, uc, vc);
          indices.push(base, base + 1, base + 2);
        };

        if (r0 > 1e-6 && r1 > 1e-6) {
          pushTri(p00, p01, p10, u0, v0, u0, v1, u1, v0);
          pushTri(p10, p01, p11, u1, v0, u0, v1, u1, v1);
        } else if (r0 <= 1e-6 && r1 > 1e-6) {
          pushTri(p00, p01, p11, (u0 + u1) * 0.5, v0, u0, v1, u1, v1);
        } else if (r0 > 1e-6 && r1 <= 1e-6) {
          pushTri(p00, p01, p10, u0, v0, (u0 + u1) * 0.5, v1, u1, v0);
        }
      }
    }
    return { positions, normals, uvs, indices, materialSlot: 0 };
  }

  // Smooth revolution with automatic sharp-crease splitting (> 46 deg between adjacent profile segments)
  const creaseCos = 0.7;
  for (let j = 0; j < m - 1; j++) {
    const [r0, y0] = profile[j]!;
    const [r1, y1] = profile[j + 1]!;
    if (Math.hypot(r1 - r0, y1 - y0) < 1e-8) continue;
    const sn = segNormals[j]!;

    const n0: Vec2 = [sn[0], sn[1]];
    if (j > 0) {
      const prev = segNormals[j - 1]!;
      if (prev[0] * sn[0] + prev[1] * sn[1] >= creaseCos) {
        const sx = prev[0] + sn[0], sy = prev[1] + sn[1];
        const l = Math.hypot(sx, sy) || 1;
        n0[0] = sx / l; n0[1] = sy / l;
      }
    }
    const n1: Vec2 = [sn[0], sn[1]];
    if (j + 1 < segNormals.length) {
      const next = segNormals[j + 1]!;
      if (next[0] * sn[0] + next[1] * sn[1] >= creaseCos) {
        const sx = next[0] + sn[0], sy = next[1] + sn[1];
        const l = Math.hypot(sx, sy) || 1;
        n1[0] = sx / l; n1[1] = sy / l;
      }
    }

    const v0 = arcV[j]! * invLen;
    const v1 = arcV[j + 1]! * invLen;
    const ringBase = positions.length / 3;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      positions.push(r0 * ca, y0, r0 * sa, r1 * ca, y1, r1 * sa);
      normals.push(n0[0] * ca, n0[1], n0[0] * sa, n1[0] * ca, n1[1], n1[0] * sa);
      uvs.push(u, v0, u, v1);
      if (i < segs) {
        const b = ringBase + i * 2;
        if (r0 > 1e-6) indices.push(b, b + 1, b + 2);
        if (r1 > 1e-6) indices.push(b + 2, b + 1, b + 3);
      }
    }
  }
  return { positions, normals, uvs, indices, materialSlot: 0 };
}

/** Ear-clipping triangulation for any simple 2D CCW polygon (supports concave stars, hearts, shields, lightning bolts). */
function triangulatePolygon2D(pts: ReadonlyArray<Vec2>): number[] {
  const n = pts.length;
  if (n < 3) return [];
  const active: number[] = [];
  for (let i = 0; i < n; i++) active.push(i);
  const out: number[] = [];

  const cross = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p: Vec2, a: Vec2, b: Vec2, c: Vec2) => {
    const c1 = cross(a, b, p);
    const c2 = cross(b, c, p);
    const c3 = cross(c, a, p);
    return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
  };

  let guard = n * n;
  while (active.length > 3 && guard-- > 0) {
    let clipped = false;
    const len = active.length;
    for (let i = 0; i < len; i++) {
      const iPrev = active[(i + len - 1) % len]!;
      const iCurr = active[i]!;
      const iNext = active[(i + 1) % len]!;
      const a = pts[iPrev]!, b = pts[iCurr]!, c = pts[iNext]!;
      if (cross(a, b, c) <= 1e-11) continue;
      let hasInside = false;
      for (let j = 0; j < len; j++) {
        const idx = active[j]!;
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        const p = pts[idx]!;
        if (
          (Math.abs(p[0] - a[0]) <= 1e-11 && Math.abs(p[1] - a[1]) <= 1e-11) ||
          (Math.abs(p[0] - b[0]) <= 1e-11 && Math.abs(p[1] - b[1]) <= 1e-11) ||
          (Math.abs(p[0] - c[0]) <= 1e-11 && Math.abs(p[1] - c[1]) <= 1e-11)
        ) continue;
        if (inTri(p, a, b, c)) {
          hasInside = true;
          break;
        }
      }
      if (!hasInside) {
        out.push(iPrev, iCurr, iNext);
        active.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) {
      // Remove any near-collinear vertex safely before falling back
      let removedCollinear = false;
      for (let i = 0; i < len; i++) {
        const iPrev = active[(i + len - 1) % len]!;
        const iCurr = active[i]!;
        const iNext = active[(i + 1) % len]!;
        if (Math.abs(cross(pts[iPrev]!, pts[iCurr]!, pts[iNext]!)) <= 1e-11) {
          active.splice(i, 1);
          removedCollinear = true;
          break;
        }
      }
      if (removedCollinear) continue;
      // Fallback fan for near-degenerate polygons
      for (let i = 1; i + 1 < active.length; i++) out.push(active[0]!, active[i]!, active[i + 1]!);
      return out;
    }
  }
  if (active.length === 3) out.push(active[0]!, active[1]!, active[2]!);
  return out;
}

function signedArea2D(pts: ReadonlyArray<Vec2>): number {
  let area2 = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return area2 * 0.5;
}

function cleanPolygon2D(rawPoints: ReadonlyArray<Vec2>): Vec2[] {
  const cleaned: Vec2[] = [];
  for (const pt of rawPoints) {
    const prev = cleaned.at(-1);
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-6) cleaned.push([pt[0], pt[1]]);
  }
  if (cleaned.length >= 2 && Math.hypot(cleaned[0]![0] - cleaned.at(-1)![0], cleaned[0]![1] - cleaned.at(-1)![1]) <= 1e-6) {
    cleaned.pop();
  }
  return cleaned;
}

function pointInPolygon2D(pt: Vec2, poly: ReadonlyArray<Vec2>): boolean {
  let inside = false;
  const px = pt[0], py = pt[1];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]![0], yi = poly[i]![1];
    const xj = poly[j]![0], yj = poly[j]![1];
    const intersects = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Classifies multi-subpath contours using SVG `evenodd` nesting parity into outer shapes with their contained holes. */
export function classifyExtrudeContours(contours: ReadonlyArray<ReadonlyArray<Vec2>>): Scene3DExtrudeShape[] {
  const valid = contours
    .map((c) => cleanPolygon2D(c))
    .filter((c) => c.length >= 3 && Math.abs(signedArea2D(c)) > 1e-9);
  if (valid.length === 0) return [];
  if (valid.length === 1) return [{ outer: valid[0]!, holes: [] }];

  const areas = valid.map((c) => Math.abs(signedArea2D(c)));
  const parents: number[] = new Array(valid.length).fill(-1);
  const depths: number[] = new Array(valid.length).fill(0);

  for (let i = 0; i < valid.length; i++) {
    const sample = valid[i]![0]!;
    let depth = 0;
    let bestParent = -1;
    let bestArea = Infinity;
    for (let j = 0; j < valid.length; j++) {
      if (i === j || areas[j]! <= areas[i]!) continue;
      if (pointInPolygon2D(sample, valid[j]!)) {
        depth++;
        if (areas[j]! < bestArea) {
          bestArea = areas[j]!;
          bestParent = j;
        }
      }
    }
    depths[i] = depth;
    parents[i] = bestParent;
  }

  const shapeByOuter = new Map<number, Scene3DExtrudeShape>();
  const shapes: Scene3DExtrudeShape[] = [];
  for (let i = 0; i < valid.length; i++) {
    if ((depths[i]! & 1) === 0) {
      const shape: Scene3DExtrudeShape = { outer: valid[i]!, holes: [] };
      shapeByOuter.set(i, shape);
      shapes.push(shape);
    }
  }
  for (let i = 0; i < valid.length; i++) {
    if ((depths[i]! & 1) === 1) {
      const p = parents[i]!;
      const owner = shapeByOuter.get(p) ?? shapes[0];
      if (owner) owner.holes.push(valid[i]!);
    }
  }
  return shapes;
}

/**
 * Triangulates a CCW outer polygon with zero or more CW hole polygons by bridging each hole
 * (rightmost-first, Eberly visible-vertex algorithm) into a single simple loop and ear-clipping.
 * Returns triangle indices referencing the concatenated vertex list `[...outerCCW, ...holesCW.flat()]`.
 */
function triangulatePolygonWithHoles(
  outerCCW: ReadonlyArray<Vec2>,
  holesCW: ReadonlyArray<ReadonlyArray<Vec2>>,
): { verts: Vec2[]; tris: number[] } {
  const verts: Vec2[] = outerCCW.map((p) => [p[0], p[1]]);
  if (holesCW.length === 0) {
    return { verts, tris: triangulatePolygon2D(verts) };
  }

  // Record base offsets in `verts` for each hole while sorting bridge order by max X descending
  const holeInfos = holesCW.map((hole) => {
    const base = verts.length;
    let maxIdx = 0;
    for (let i = 0; i < hole.length; i++) {
      const p = hole[i]!;
      verts.push([p[0], p[1]]);
      if (p[0] > hole[maxIdx]![0] || (p[0] === hole[maxIdx]![0] && p[1] < hole[maxIdx]![1])) {
        maxIdx = i;
      }
    }
    return { hole, base, maxIdx, maxX: hole[maxIdx]![0] };
  });
  holeInfos.sort((a, b) => b.maxX - a.maxX);

  const ring: number[] = [];
  for (let i = 0; i < outerCCW.length; i++) ring.push(i);

  const cross = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p: Vec2, a: Vec2, b: Vec2, c: Vec2) => {
    const c1 = cross(a, b, p);
    const c2 = cross(b, c, p);
    const c3 = cross(c, a, p);
    const hasNeg = c1 < -1e-9 || c2 < -1e-9 || c3 < -1e-9;
    const hasPos = c1 > 1e-9 || c2 > 1e-9 || c3 > 1e-9;
    return !(hasNeg && hasPos);
  };

  for (const info of holeInfos) {
    const M = info.hole[info.maxIdx]!;
    const rLen = ring.length;
    let bestHitX = Infinity;
    let bestEdgePos = -1;
    let exactVertexPos = -1;

    for (let i = 0; i < rLen; i++) {
      const a = verts[ring[i]!]!;
      const b = verts[ring[(i + 1) % rLen]!]!;
      // Check if edge crosses ray (+X from M)
      if ((a[1] <= M[1] && b[1] > M[1]) || (b[1] <= M[1] && a[1] > M[1])) {
        const t = (M[1] - a[1]) / (b[1] - a[1]);
        const ix = a[0] + t * (b[0] - a[0]);
        if (ix >= M[0] - 1e-9 && ix < bestHitX) {
          bestHitX = ix;
          bestEdgePos = i;
          exactVertexPos = Math.abs(a[1] - M[1]) < 1e-9 && Math.abs(a[0] - ix) < 1e-9 ? i : -1;
        }
      } else if (Math.abs(a[1] - M[1]) < 1e-9 && a[0] >= M[0] - 1e-9 && a[0] < bestHitX) {
        bestHitX = a[0];
        bestEdgePos = i;
        exactVertexPos = i;
      }
    }

    let bridgePos = exactVertexPos;
    if (bridgePos < 0 && bestEdgePos >= 0) {
      const i0 = bestEdgePos;
      const i1 = (bestEdgePos + 1) % rLen;
      const a = verts[ring[i0]!]!;
      const b = verts[ring[i1]!]!;
      bridgePos = a[0] >= b[0] ? i0 : i1;
      const I: Vec2 = [bestHitX, M[1]];
      const P = verts[ring[bridgePos]!]!;

      // Check for reflex vertices strictly inside triangle (M, I, P)
      let bestAngle = Infinity;
      let bestDistSq = Infinity;
      for (let i = 0; i < rLen; i++) {
        if (i === bridgePos) continue;
        const vIdx = ring[i]!;
        const v = verts[vIdx]!;
        if (v[0] < M[0] - 1e-9) continue;
        const prev = verts[ring[(i + rLen - 1) % rLen]!]!;
        const next = verts[ring[(i + 1) % rLen]!]!;
        // Reflex vertex in CCW outer boundary has cross <= 0
        if (cross(prev, v, next) > 1e-9) continue;
        if (inTri(v, M, I, P)) {
          const dx = v[0] - M[0];
          const dy = Math.abs(v[1] - M[1]);
          const ang = Math.atan2(dy, Math.max(dx, 1e-9));
          const distSq = dx * dx + dy * dy;
          if (ang < bestAngle - 1e-9 || (Math.abs(ang - bestAngle) <= 1e-9 && distSq < bestDistSq)) {
            bestAngle = ang;
            bestDistSq = distSq;
            bridgePos = i;
          }
        }
      }
    }

    if (bridgePos < 0) {
      // Fallback: nearest vertex to M with X >= M.x (or globally nearest)
      let bestD = Infinity;
      for (let i = 0; i < rLen; i++) {
        const v = verts[ring[i]!]!;
        const d = Math.hypot(v[0] - M[0], v[1] - M[1]);
        if (d < bestD) { bestD = d; bridgePos = i; }
      }
    }

    const hLen = info.hole.length;
    const insert: number[] = [];
    for (let k = 0; k <= hLen; k++) {
      insert.push(info.base + ((info.maxIdx + k) % hLen));
    }
    insert.push(ring[bridgePos]!);
    ring.splice(bridgePos + 1, 0, ...insert);
  }

  const mergedPts = ring.map((idx) => verts[idx]!);
  const localTris = triangulatePolygon2D(mergedPts);
  const tris = localTris.map((li) => ring[li]!);
  return { verts, tris };
}

function computeMiterVectors(poly: ReadonlyArray<Vec2>): Vec2[] {
  const n = poly.length;
  const miter: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = poly[(i + n - 1) % n]!;
    const curr = poly[i]!;
    const next = poly[(i + 1) % n]!;
    const e0x = curr[0] - prev[0], e0y = curr[1] - prev[1];
    const l0 = Math.hypot(e0x, e0y) || 1;
    const e1x = next[0] - curr[0], e1y = next[1] - curr[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    // Inward 2D normal into solid: (-ey, ex) works for BOTH CCW outer and CW hole contours!
    const n0x = -e0y / l0, n0y = e0x / l0;
    const n1x = -e1y / l1, n1y = e1x / l1;
    let mx = n0x + n1x, my = n0y + n1y;
    const ml = Math.hypot(mx, my);
    if (ml < 1e-5) {
      miter.push([n0x, n0y]);
    } else {
      mx /= ml; my /= ml;
      const denom = Math.max(0.55, mx * n0x + my * n0y);
      const scale = Math.min(1.6, 1 / denom);
      miter.push([mx * scale, my * scale]);
    }
  }
  return miter;
}

function pointToSegmentDistSq2D(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b[0] - a[0], aby = b[1] - a[1];
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= 1e-14) return (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / abLenSq));
  const dx = p[0] - (a[0] + t * abx);
  const dy = p[1] - (a[1] + t * aby);
  return dx * dx + dy * dy;
}

function segmentsProperlyIntersect2D(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const cross = (p: Vec2, q: Vec2, r: Vec2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 1e-11 && d2 < -1e-11) || (d1 < -1e-11 && d2 > 1e-11)) &&
    ((d3 > 1e-11 && d4 < -1e-11) || (d3 < -1e-11 && d4 > 1e-11));
}

function hasPolygonSelfIntersection2D(poly: ReadonlyArray<Vec2>): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!, b = poly[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsProperlyIntersect2D(a, b, poly[j]!, poly[(j + 1) % n]!)) return true;
    }
  }
  return false;
}

/**
 * Computes per-vertex bevel displacement vectors (`miter * localAmount`) guaranteed to keep
 * thin concave shapes (crescent arches, chevrons, sharp star tips) non-self-intersecting.
 */
function computeSafeBevelOffsets(
  contour: ReadonlyArray<Vec2>,
  miter: ReadonlyArray<Vec2>,
  bevel: number,
): Vec2[] {
  const n = contour.length;
  if (bevel <= 1e-7 || n < 3) return contour.map(() => [0, 0] as Vec2);

  // 1. Clamp each vertex's inset against distance to opposing non-adjacent edges (so thin tips taper cleanly
  // without crushing smooth subdivided curves against their own neighboring arc segments)
  const amounts = new Array<number>(n).fill(bevel);
  for (let i = 0; i < n; i++) {
    const p = contour[i]!;
    const m = miter[i]!;
    const mLen = Math.hypot(m[0], m[1]) || 1;
    const mnx = m[0] / mLen, mny = m[1] / mLen;
    let minClearSq = Infinity;
    for (let j = 0; j < n; j++) {
      if (j === i || (j + 1) % n === i) continue;
      const a = contour[j]!, b = contour[(j + 1) % n]!;
      const edx = b[0] - a[0], edy = b[1] - a[1];
      const el = Math.hypot(edx, edy) || 1;
      const enx = -edy / el, eny = edx / el;
      // Skip same-facing neighboring curve segments; only clamp against opposing walls
      if (enx * mnx + eny * mny > -0.15) continue;
      const dSq = pointToSegmentDistSq2D(p, a, b);
      if (dSq < minClearSq) minClearSq = dSq;
    }
    if (Number.isFinite(minClearSq)) {
      const maxSafe = (Math.sqrt(minClearSq) * 0.42) / mLen;
      if (maxSafe < amounts[i]!) amounts[i] = Math.max(0, maxSafe);
    }
  }

  // 2. Smoothly taper bevel amounts into narrow tips without ever exceeding any vertex's safe limit
  for (let pass = 0; pass < 2; pass++) {
    const prev = [...amounts];
    for (let i = 0; i < n; i++) {
      const avg = (prev[(i + n - 1) % n]! + 2 * prev[i]! + prev[(i + 1) % n]!) * 0.25;
      amounts[i] = Math.min(prev[i]!, avg);
    }
  }

  const baseOffsets: Vec2[] = contour.map((_, i) => [miter[i]![0] * amounts[i]!, miter[i]![1] * amounts[i]!] as Vec2);
  const origAreaSign = Math.sign(signedArea2D(contour)) || 1;

  const isOffsetValid = (scale: number): boolean => {
    const pts: Vec2[] = contour.map(([x, y], i) => [x + baseOffsets[i]![0] * scale, y + baseOffsets[i]![1] * scale]);
    const area = signedArea2D(pts);
    if (area * origAreaSign <= 1e-10) return false;
    // Reject any edge that reversed direction relative to the original contour
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const ox = contour[next]![0] - contour[i]![0], oy = contour[next]![1] - contour[i]![1];
      const nx = pts[next]![0] - pts[i]![0], ny = pts[next]![1] - pts[i]![1];
      if (ox * nx + oy * ny <= 0) return false;
    }
    return !hasPolygonSelfIntersection2D(pts);
  };

  if (isOffsetValid(1)) return baseOffsets;

  // 3. Binary-search global multiplier if an extreme cusp still flipped an edge
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 8; iter++) {
    const mid = (lo + hi) * 0.5;
    if (isOffsetValid(mid)) lo = mid;
    else hi = mid;
  }
  return baseOffsets.map(([dx, dy]) => [dx * lo, dy * lo] as Vec2);
}

/**
 * Extrudes one or more 2D closed shapes (each with optional holes) along Z by `depth`,
 * with smooth rounded edge bevels (`chamferRadius`, `bevelSegments`) and creased-angle normals.
 * Returns 3 submeshes matching material slots [front, back, side].
 */
export function evaluateExtrudeShapes(
  rawShapes: ReadonlyArray<Scene3DExtrudeShape>,
  depth: number,
  chamferRadius = 0,
  flatShading = false,
  bevelSegments?: number,
  center = false,
  flipY = false,
): Scene3DIndexedMesh[] {
  const preparedShapes: Array<{ outer: Vec2[]; holes: Vec2[][] }> = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

  for (const sh of rawShapes) {
    const cleaned = cleanPolygon2D(sh.outer);
    if (cleaned.length < 3) continue;
    const mappedOuter = flipY ? cleaned.map(([x, y]) => [x, -y] as Vec2) : cleaned;
    const outerCCW = signedArea2D(mappedOuter) < 0 ? [...mappedOuter].reverse() : mappedOuter;
    const holesCW: Vec2[][] = [];
    for (const h of sh.holes) {
      const ch = cleanPolygon2D(h);
      if (ch.length < 3) continue;
      const mappedHole = flipY ? ch.map(([x, y]) => [x, -y] as Vec2) : ch;
      holesCW.push(signedArea2D(mappedHole) > 0 ? [...mappedHole].reverse() : mappedHole);
    }
    for (const [x, y] of outerCCW) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    preparedShapes.push({ outer: outerCCW, holes: holesCW });
  }
  if (preparedShapes.length === 0) return [];

  const cx = center ? (minX + maxX) * 0.5 : 0;
  const cy = center ? (minY + maxY) * 0.5 : 0;
  if (center) {
    minX -= cx; maxX -= cx; minY -= cy; maxY -= cy;
    for (const sh of preparedShapes) {
      sh.outer = sh.outer.map(([x, y]) => [x - cx, y - cy]);
      sh.holes = sh.holes.map((h) => h.map(([x, y]) => [x - cx, y - cy]));
    }
  }

  const spanX = Math.max(maxX - minX, 1e-5);
  const spanY = Math.max(maxY - minY, 1e-5);
  const hd = Math.max(depth, 0.002) * 0.5;
  const bevel = Math.max(0, Math.min(chamferRadius, hd * 0.92, Math.min(spanX, spanY) * 0.25));
  const bevelSteps = bevel > 1e-6 ? (flatShading ? 1 : Math.max(2, Math.min(24, Math.round(bevelSegments ?? 6)))) : 0;

  const fPos: number[] = [], fNorm: number[] = [], fUv: number[] = [], fIdx: number[] = [];
  const bPos: number[] = [], bNorm: number[] = [], bUv: number[] = [], bIdx: number[] = [];
  const sPos: number[] = [], sNorm: number[] = [], sUv: number[] = [], sIdx: number[] = [];

  const creaseCos = Math.cos((35 * Math.PI) / 180);

  const appendSideWall = (contour: ReadonlyArray<Vec2>, offsets: ReadonlyArray<Vec2>) => {
    const n = contour.length;
    const insetContour = (frac: number): Vec2[] =>
      frac <= 1e-7 ? [...contour] : contour.map(([x, y], i) => [x + offsets[i]![0] * frac, y + offsets[i]![1] * frac] as Vec2);

    const rings: Array<{ pts: Vec2[]; z: number; nr: number; nz: number }> = [];
    if (bevelSteps > 0) {
      for (let s = 0; s <= bevelSteps; s++) {
        const a = (s / bevelSteps) * (Math.PI * 0.5);
        const insetFrac = 1 - Math.sin(a);
        const z = (hd - bevel) + bevel * Math.cos(a);
        rings.push({ pts: insetContour(insetFrac), z, nr: Math.sin(a), nz: Math.cos(a) });
      }
      for (let s = 0; s <= bevelSteps; s++) {
        const a = (s / bevelSteps) * (Math.PI * 0.5);
        const insetFrac = 1 - Math.cos(a);
        const z = -(hd - bevel) - bevel * Math.sin(a);
        rings.push({ pts: insetContour(insetFrac), z, nr: Math.cos(a), nz: -Math.sin(a) });
      }
    } else {
      rings.push({ pts: [...contour], z: hd, nr: 1, nz: 0 });
      rings.push({ pts: [...contour], z: -hd, nr: 1, nz: 0 });
    }

    // Precompute per-edge outward 2D normals and crease-aware vertex normals
    const edgeN: Vec2[] = [];
    for (let i = 0; i < n; i++) {
      const a = contour[i]!, b = contour[(i + 1) % n]!;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1;
      edgeN.push([dy / len, -dx / len]);
    }

    const vNormStart: Vec2[] = [];
    const vNormEnd: Vec2[] = [];
    for (let i = 0; i < n; i++) {
      const eCur = edgeN[i]!;
      const ePrev = edgeN[(i + n - 1) % n]!;
      const eNext = edgeN[(i + 1) % n]!;
      if (!flatShading && ePrev[0] * eCur[0] + ePrev[1] * eCur[1] >= creaseCos) {
        const sx = ePrev[0] + eCur[0], sy = ePrev[1] + eCur[1];
        const l = Math.hypot(sx, sy) || 1;
        vNormStart.push([sx / l, sy / l]);
      } else {
        vNormStart.push(eCur);
      }
      if (!flatShading && eCur[0] * eNext[0] + eCur[1] * eNext[1] >= creaseCos) {
        const sx = eCur[0] + eNext[0], sy = eCur[1] + eNext[1];
        const l = Math.hypot(sx, sy) || 1;
        vNormEnd.push([sx / l, sy / l]);
      } else {
        vNormEnd.push(eCur);
      }
    }

    // Check if every vertex is smooth — if so we can share vertices along each ring (4x fewer vertices!)
    for (let r = 0; r < rings.length - 1; r++) {
      const r0 = rings[r]!;
      const r1 = rings[r + 1]!;
      if (Math.abs(r0.z - r1.z) < 1e-7 && r0.pts === r1.pts) continue;
      const v0 = r / (rings.length - 1);
      const v1 = (r + 1) / (rings.length - 1);
      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        const a0 = r0.pts[i]!, b0 = r0.pts[next]!;
        const a1 = r1.pts[i]!, b1 = r1.pts[next]!;
        const ns = vNormStart[i]!;
        const ne = vNormEnd[i]!;
        const n0aX = ns[0] * r0.nr, n0aY = ns[1] * r0.nr, n0z = r0.nz;
        const n0bX = ne[0] * r0.nr, n0bY = ne[1] * r0.nr;
        const n1aX = ns[0] * r1.nr, n1aY = ns[1] * r1.nr, n1z = r1.nz;
        const n1bX = ne[0] * r1.nr, n1bY = ne[1] * r1.nr;
        const base = sPos.length / 3;
        const u0 = i / n, u1 = (i + 1) / n;
        sPos.push(a0[0], a0[1], r0.z, b0[0], b0[1], r0.z, b1[0], b1[1], r1.z, a1[0], a1[1], r1.z);
        sNorm.push(n0aX, n0aY, n0z, n0bX, n0bY, n0z, n1bX, n1bY, n1z, n1aX, n1aY, n1z);
        sUv.push(u0, v0, u1, v0, u1, v1, u0, v1);
        sIdx.push(base, base + 3, base + 2, base, base + 2, base + 1);
      }
    }
  };

  for (const sh of preparedShapes) {
    const outerMiter = computeMiterVectors(sh.outer);
    const holeMiters = sh.holes.map((h) => computeMiterVectors(h));
    const outerOffsets = computeSafeBevelOffsets(sh.outer, outerMiter, bevel);
    const holeOffsets = sh.holes.map((h, idx) => computeSafeBevelOffsets(h, holeMiters[idx]!, bevel));

    const applyOffsets = (pts: ReadonlyArray<Vec2>, offsets: ReadonlyArray<Vec2>): Vec2[] =>
      bevel <= 1e-7 ? [...pts] : pts.map(([x, y], i) => [x + offsets[i]![0], y + offsets[i]![1]] as Vec2);

    const outerCap = applyOffsets(sh.outer, outerOffsets);
    const holeCaps = sh.holes.map((h, idx) => applyOffsets(h, holeOffsets[idx]!));
    const { verts: capVerts, tris: capTris } = triangulatePolygonWithHoles(outerCap, holeCaps);

    const fBase = fPos.length / 3;
    const bBase = bPos.length / 3;
    for (const [x, y] of capVerts) {
      const u = (x - minX) / spanX;
      const v = 1 - (y - minY) / spanY;
      fPos.push(x, y, hd); fNorm.push(0, 0, 1); fUv.push(u, v);
      bPos.push(x, y, -hd); bNorm.push(0, 0, -1); bUv.push(1 - u, v);
    }
    for (let k = 0; k + 2 < capTris.length; k += 3) {
      const a = capTris[k]!, b = capTris[k + 1]!, c = capTris[k + 2]!;
      fIdx.push(fBase + a, fBase + b, fBase + c);
      bIdx.push(bBase + a, bBase + c, bBase + b);
    }

    appendSideWall(sh.outer, outerOffsets);
    for (let hi = 0; hi < sh.holes.length; hi++) {
      appendSideWall(sh.holes[hi]!, holeOffsets[hi]!);
    }
  }

  const sideMesh: Scene3DIndexedMesh = { positions: sPos, normals: sNorm, uvs: sUv, indices: sIdx, materialSlot: 2 };
  return [
    { positions: fPos, normals: fNorm, uvs: fUv, indices: fIdx, materialSlot: 0 },
    { positions: bPos, normals: bNorm, uvs: bUv, indices: bIdx, materialSlot: 1 },
    flatShading ? expandFlatTriangles(sideMesh) : sideMesh,
  ];
}

/**
 * Extrudes any 2D closed polygon (convex or concave, with optional holes) along Z by `depth`,
 * with optional edge bevel (`chamferRadius`).
 * Returns 3 submeshes matching material slots [front, back, side].
 */
export function evaluateExtrudeMesh(
  rawPoints: ReadonlyArray<Vec2>,
  depth: number,
  chamferRadius = 0,
  flatShading = false,
  rawHoles: ReadonlyArray<ReadonlyArray<Vec2>> = [],
  bevelSegments?: number,
  center = false,
  flipY = false,
): Scene3DIndexedMesh[] {
  return evaluateExtrudeShapes(
    [{ outer: rawPoints.map((p) => [p[0], p[1]]), holes: rawHoles.map((h) => h.map((p) => [p[0], p[1]])) }],
    depth,
    chamferRadius,
    flatShading,
    bevelSegments,
    center,
    flipY,
  );
}

/** Parses an SVG path string (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `A/a`, `Z/z`) into closed 2D contours (supports multi-subpath holes). */
export function parseSvgPathContours(d: string, curveSegments = 12): Vec2[][] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
  if (!tokens || tokens.length === 0) return [];

  const contours: Vec2[][] = [];
  let pts: Vec2[] = [];
  let i = 0;
  let cmd = "";
  let cx = 0, cy = 0;
  let sx = 0, sy = 0;
  let lastCtrlX = 0, lastCtrlY = 0;
  let lastCmd = "";

  const nextNum = (): number => Number(tokens[i++] ?? "0");
  const isCmd = (tok: string | undefined): boolean => Boolean(tok && /^[a-zA-Z]$/.test(tok));
  const pushPt = (x: number, y: number) => {
    const prev = pts.at(-1);
    if (!prev || Math.hypot(x - prev[0], y - prev[1]) > 1e-5) pts.push([x, y]);
  };
  const flushContour = () => {
    if (pts.length >= 2 && Math.hypot(pts[0]![0] - pts.at(-1)![0], pts[0]![1] - pts.at(-1)![1]) <= 1e-5) {
      pts.pop();
    }
    if (pts.length >= 3) contours.push(pts);
    pts = [];
  };

  while (i < tokens.length) {
    if (isCmd(tokens[i])) {
      cmd = tokens[i++]!;
    }
    if (!cmd) break;

    if (cmd === "Z" || cmd === "z") {
      cx = sx; cy = sy;
      flushContour();
      lastCmd = cmd;
      cmd = "";
      continue;
    }

    if (cmd === "M" || cmd === "m") {
      if (pts.length > 0) flushContour();
      const rel = cmd === "m";
      const x = (rel ? cx : 0) + nextNum();
      const y = (rel ? cy : 0) + nextNum();
      cx = x; cy = y; sx = x; sy = y;
      pushPt(cx, cy);
      lastCmd = cmd;
      cmd = rel ? "l" : "L";
      continue;
    }

    if (cmd === "L" || cmd === "l") {
      const rel = cmd === "l";
      cx = (rel ? cx : 0) + nextNum();
      cy = (rel ? cy : 0) + nextNum();
      pushPt(cx, cy);
      lastCmd = cmd;
      continue;
    }

    if (cmd === "H" || cmd === "h") {
      cx = (cmd === "h" ? cx : 0) + nextNum();
      pushPt(cx, cy);
      lastCmd = cmd;
      continue;
    }

    if (cmd === "V" || cmd === "v") {
      cy = (cmd === "v" ? cy : 0) + nextNum();
      pushPt(cx, cy);
      lastCmd = cmd;
      continue;
    }

    if (cmd === "C" || cmd === "c" || cmd === "S" || cmd === "s") {
      const rel = cmd === "c" || cmd === "s";
      let x1: number, y1: number;
      if (cmd === "S" || cmd === "s") {
        const hadCubic = lastCmd === "C" || lastCmd === "c" || lastCmd === "S" || lastCmd === "s";
        x1 = hadCubic ? 2 * cx - lastCtrlX : cx;
        y1 = hadCubic ? 2 * cy - lastCtrlY : cy;
      } else {
        x1 = (rel ? cx : 0) + nextNum();
        y1 = (rel ? cy : 0) + nextNum();
      }
      const x2 = (rel ? cx : 0) + nextNum();
      const y2 = (rel ? cy : 0) + nextNum();
      const x = (rel ? cx : 0) + nextNum();
      const y = (rel ? cy : 0) + nextNum();
      const x0 = cx, y0 = cy;
      for (let s = 1; s <= curveSegments; s++) {
        const t = s / curveSegments, mt = 1 - t;
        const px = mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x;
        const py = mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y;
        pushPt(px, py);
      }
      lastCtrlX = x2; lastCtrlY = y2;
      cx = x; cy = y;
      lastCmd = cmd;
      continue;
    }

    if (cmd === "Q" || cmd === "q" || cmd === "T" || cmd === "t") {
      const rel = cmd === "q" || cmd === "t";
      let x1: number, y1: number;
      if (cmd === "T" || cmd === "t") {
        const hadQuad = lastCmd === "Q" || lastCmd === "q" || lastCmd === "T" || lastCmd === "t";
        x1 = hadQuad ? 2 * cx - lastCtrlX : cx;
        y1 = hadQuad ? 2 * cy - lastCtrlY : cy;
      } else {
        x1 = (rel ? cx : 0) + nextNum();
        y1 = (rel ? cy : 0) + nextNum();
      }
      const x = (rel ? cx : 0) + nextNum();
      const y = (rel ? cy : 0) + nextNum();
      const x0 = cx, y0 = cy;
      for (let s = 1; s <= curveSegments; s++) {
        const t = s / curveSegments, mt = 1 - t;
        const px = mt * mt * x0 + 2 * mt * t * x1 + t * t * x;
        const py = mt * mt * y0 + 2 * mt * t * y1 + t * t * y;
        pushPt(px, py);
      }
      lastCtrlX = x1; lastCtrlY = y1;
      cx = x; cy = y;
      lastCmd = cmd;
      continue;
    }

    if (cmd === "A" || cmd === "a") {
      const rel = cmd === "a";
      let rx = Math.abs(nextNum());
      let ry = Math.abs(nextNum());
      const phi = (nextNum() * Math.PI) / 180;
      const largeArc = nextNum() !== 0;
      const sweep = nextNum() !== 0;
      const x = (rel ? cx : 0) + nextNum();
      const y = (rel ? cy : 0) + nextNum();
      if (rx < 1e-6 || ry < 1e-6) {
        pushPt(x, y);
      } else {
        const cosPhi = Math.cos(phi), sinPhi = Math.sin(phi);
        const dx2 = (cx - x) * 0.5, dy2 = (cy - y) * 0.5;
        const x1p = cosPhi * dx2 + sinPhi * dy2;
        const y1p = -sinPhi * dx2 + cosPhi * dy2;
        const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
        if (lambda > 1) {
          const s = Math.sqrt(lambda);
          rx *= s; ry *= s;
        }
        const rx2 = rx * rx, ry2 = ry * ry;
        const num = Math.max(0, rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p);
        const den = Math.max(1e-12, rx2 * y1p * y1p + ry2 * x1p * x1p);
        const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(num / den);
        const cxp = coef * ((rx * y1p) / ry);
        const cyp = coef * (-(ry * x1p) / rx);
        const arcCx = cosPhi * cxp - sinPhi * cyp + (cx + x) * 0.5;
        const arcCy = sinPhi * cxp + cosPhi * cyp + (cy + y) * 0.5;
        const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
          const dot = ux * vx + uy * vy;
          const mag = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
          const a = Math.acos(Math.max(-1, Math.min(1, dot / mag)));
          return ux * vy - uy * vx < 0 ? -a : a;
        };
        const t1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
        let dt = vecAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
        if (!sweep && dt > 0) dt -= Math.PI * 2;
        if (sweep && dt < 0) dt += Math.PI * 2;
        const steps = Math.max(curveSegments, Math.ceil((Math.abs(dt) / (Math.PI * 0.5)) * curveSegments));
        for (let s = 1; s <= steps; s++) {
          const ang = t1 + (dt * s) / steps;
          const ex = rx * Math.cos(ang), ey = ry * Math.sin(ang);
          pushPt(cosPhi * ex - sinPhi * ey + arcCx, sinPhi * ex + cosPhi * ey + arcCy);
        }
      }
      cx = x; cy = y;
      lastCmd = cmd;
      continue;
    }

    i++;
  }
  if (pts.length > 0) flushContour();
  return contours;
}

/** Parses an SVG path string (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `A/a`, `Z/z`) into sampled 2D polygon vertices (first contour). */
export function parseSvgPathToPolygon(d: string, curveSegments = 12): Vec2[] {
  return parseSvgPathContours(d, curveSegments)[0] ?? [];
}

/** Sweeps a circular cross-section along a smooth 3D Catmull-Rom spline using twist-free parallel transport framing. */
export function evaluateTubeMesh(
  controlPoints: ReadonlyArray<Vec3>,
  tubeRadius = 0.06,
  segments = 48,
  tubeSegments = 20,
  closed = false,
  flatShading = false,
): Scene3DIndexedMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  if (controlPoints.length < 2) return { positions, normals, uvs, indices, materialSlot: 0 };

  const segs = Math.max(4, Math.round(segments));
  const tSegs = Math.max(3, Math.round(tubeSegments));
  const n = controlPoints.length;

  const getPt = (idx: number): Vec3 => {
    if (closed) return controlPoints[((idx % n) + n) % n]!;
    return controlPoints[Math.max(0, Math.min(n - 1, idx))]!;
  };

  const spanCount = closed ? n : n - 1;
  const sampleSpline = (u: number): Vec3 => {
    const scaled = Math.max(0, Math.min(0.999999, u)) * spanCount;
    const seg = Math.floor(scaled);
    const t = scaled - seg;
    const p0 = getPt(seg - 1);
    const p1 = getPt(seg);
    const p2 = getPt(seg + 1);
    const p3 = getPt(seg + 2);
    const t2 = t * t, t3 = t2 * t;
    const cr = (a: number, b: number, c: number, d: number) =>
      0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
    return [cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1]), cr(p0[2], p1[2], p2[2], p3[2])];
  };

  const centers: Vec3[] = [];
  for (let i = 0; i <= segs; i++) {
    centers.push(closed && i === segs ? [...centers[0]!] : sampleSpline(i / segs));
  }

  const normalize3 = (v: Vec3): Vec3 => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const cross3 = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  const tangents: Vec3[] = [];
  for (let i = 0; i <= segs; i++) {
    const prev = centers[i === 0 ? (closed ? segs - 1 : 0) : i - 1]!;
    const next = centers[i === segs ? (closed ? 1 : segs) : i + 1]!;
    tangents.push(normalize3([next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]]));
  }

  const t0 = tangents[0]!;
  const upRef: Vec3 = Math.abs(t0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let N = normalize3(cross3(upRef, t0));
  let B = normalize3(cross3(t0, N));
  const framesN: Vec3[] = [N];
  const framesB: Vec3[] = [B];

  for (let i = 1; i <= segs; i++) {
    const tPrev = tangents[i - 1]!;
    const tCurr = tangents[i]!;
    const axis = cross3(tPrev, tCurr);
    const axisLen = Math.hypot(axis[0], axis[1], axis[2]);
    if (axisLen > 1e-6) {
      const k: Vec3 = [axis[0] / axisLen, axis[1] / axisLen, axis[2] / axisLen];
      const angle = Math.acos(Math.max(-1, Math.min(1, dot3(tPrev, tCurr))));
      const c = Math.cos(angle), s = Math.sin(angle);
      const rot = (v: Vec3): Vec3 => {
        const kv = cross3(k, v);
        const dk = dot3(k, v);
        return [
          v[0] * c + kv[0] * s + k[0] * dk * (1 - c),
          v[1] * c + kv[1] * s + k[1] * dk * (1 - c),
          v[2] * c + kv[2] * s + k[2] * dk * (1 - c),
        ];
      };
      N = normalize3(rot(N));
    }
    B = normalize3(cross3(tCurr, N));
    N = normalize3(cross3(B, tCurr));
    framesN.push(N);
    framesB.push(B);
  }

  for (let i = 0; i <= segs; i++) {
    const c = centers[i]!;
    const nVec = framesN[i]!;
    const bVec = framesB[i]!;
    const u = i / segs;
    for (let j = 0; j <= tSegs; j++) {
      const v = j / tSegs;
      const a = v * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nx = nVec[0] * ca + bVec[0] * sa;
      const ny = nVec[1] * ca + bVec[1] * sa;
      const nz = nVec[2] * ca + bVec[2] * sa;
      positions.push(c[0] + nx * tubeRadius, c[1] + ny * tubeRadius, c[2] + nz * tubeRadius);
      normals.push(nx, ny, nz);
      uvs.push(u, v);
    }
  }

  const stride = tSegs + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < tSegs; j++) {
      const a = i * stride + j;
      const b = a + stride;
      const c = a + 1;
      const d = b + 1;
      // Counter-clockwise around the outward normal (N, B, T is right-handed, so a→c→b winds outward).
      indices.push(a, c, b, c, d, b);
    }
  }

  if (!closed) {
    const addCap = (center: Vec3, capNorm: Vec3, ringStart: number, flip: boolean) => {
      const cIdx = positions.length / 3;
      positions.push(center[0], center[1], center[2]);
      normals.push(capNorm[0], capNorm[1], capNorm[2]);
      uvs.push(0.5, 0.5);
      for (let j = 0; j < tSegs; j++) {
        const a = ringStart + j;
        const b = ringStart + j + 1;
        if (flip) indices.push(cIdx, b, a);
        else indices.push(cIdx, a, b);
      }
    };
    addCap(centers[0]!, [-t0[0], -t0[1], -t0[2]], 0, true);
    const tEnd = tangents[segs]!;
    addCap(centers[segs]!, tEnd, segs * stride, false);
  }

  const smooth: Scene3DIndexedMesh = { positions, normals, uvs, indices, materialSlot: 0 };
  return flatShading ? expandFlatTriangles(smooth) : smooth;
}

/** Builds a custom polyhedron / triangle mesh from arbitrary vertices and polygon face index lists. */
export function evaluateCustomMesh(
  vertices: ReadonlyArray<Vec3>,
  faces: ReadonlyArray<ReadonlyArray<number>>,
  flatShading = true,
): Scene3DIndexedMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  if (vertices.length < 3 || faces.length === 0) return { positions, normals, uvs, indices, materialSlot: 0 };

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of vertices) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const spanX = Math.max(maxX - minX, 1e-5);
  const spanY = Math.max(maxY - minY, 1e-5);

  if (flatShading) {
    for (const face of faces) {
      if (face.length < 3) continue;
      const v0 = vertices[face[0]!];
      if (!v0) continue;
      for (let k = 1; k + 1 < face.length; k++) {
        const v1 = vertices[face[k]!];
        const v2 = vertices[face[k + 1]!];
        if (!v1 || !v2) continue;
        const e1x = v1[0] - v0[0], e1y = v1[1] - v0[1], e1z = v1[2] - v0[2];
        const e2x = v2[0] - v0[0], e2y = v2[1] - v0[1], e2z = v2[2] - v0[2];
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-9) continue;
        nx /= len; ny /= len; nz /= len;
        const base = positions.length / 3;
        positions.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2]);
        normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
        uvs.push(
          (v0[0] - minX) / spanX, 1 - (v0[1] - minY) / spanY,
          (v1[0] - minX) / spanX, 1 - (v1[1] - minY) / spanY,
          (v2[0] - minX) / spanX, 1 - (v2[1] - minY) / spanY,
        );
        indices.push(base, base + 1, base + 2);
      }
    }
    return { positions, normals, uvs, indices, materialSlot: 0 };
  }

  // Smooth vertex normals (area-weighted average across incident triangles)
  const acc = new Float64Array(vertices.length * 3);
  for (const face of faces) {
    if (face.length < 3) continue;
    const i0 = face[0]!;
    const v0 = vertices[i0];
    if (!v0) continue;
    for (let k = 1; k + 1 < face.length; k++) {
      const i1 = face[k]!, i2 = face[k + 1]!;
      const v1 = vertices[i1], v2 = vertices[i2];
      if (!v1 || !v2) continue;
      const e1x = v1[0] - v0[0], e1y = v1[1] - v0[1], e1z = v1[2] - v0[2];
      const e2x = v2[0] - v0[0], e2y = v2[1] - v0[1], e2z = v2[2] - v0[2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      for (const idx of [i0, i1, i2]) {
        acc[idx * 3] = acc[idx * 3]! + nx;
        acc[idx * 3 + 1] = acc[idx * 3 + 1]! + ny;
        acc[idx * 3 + 2] = acc[idx * 3 + 2]! + nz;
      }
      indices.push(i0, i1, i2);
    }
  }
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i]!;
    positions.push(v[0], v[1], v[2]);
    const nx = acc[i * 3]!, ny = acc[i * 3 + 1]!, nz = acc[i * 3 + 2]!;
    const len = Math.hypot(nx, ny, nz) || 1;
    normals.push(nx / len, ny / len, nz / len);
    uvs.push((v[0] - minX) / spanX, 1 - (v[1] - minY) / spanY);
  }
  return { positions, normals, uvs, indices, materialSlot: 0 };
}

// MARK: - Procedural 3D Wave Sphere, Morph Targets, Surface Conforming & Raycasting

/**
 * Evaluates a Z-axis-aligned spheroid with procedural two-harmonic XY silhouette waves (spec/scene3d.md §5.3).
 * At latitude `theta = 0` (`+Z` front pole) and `theta = PI` (`-Z` back pole) the wave smoothly tapers to zero
 * via `sin(theta)` so poles stay C1-smooth and pinch-free.
 */
export function evaluateWaveSphereMesh(
  radiusXY: number,
  radiusZ: number,
  wave: Scene3DWave,
  segments = 128,
  latSegments?: number,
  flatShading = false,
): Scene3DIndexedMesh {
  const lon = Math.max(8, Math.round(segments));
  const lat = Math.max(6, Math.round(latSegments ?? Math.min(64, Math.max(24, lon * 0.45))));
  const stride = lon + 1;
  const vertCount = (lat + 1) * stride;

  const positions = new Array<number>(vertCount * 3);
  const normals = new Array<number>(vertCount * 3);
  const uvs = new Array<number>(vertCount * 2);
  const indices: number[] = [];

  const rxyBase = Math.max(0.001, radiusXY);
  const rzBase = Math.max(0.001, radiusZ);
  const k1 = wave.lobes;
  const a1 = wave.amplitude;
  const p1 = wave.phase;
  const k2 = wave.secondaryLobes;
  const a2 = wave.secondaryAmplitude;
  const p2 = wave.secondaryPhase;

  // Precompute longitude trig & harmonic wave values once per column
  const cosPhi = new Float64Array(stride);
  const sinPhi = new Float64Array(stride);
  const waveVal = new Float64Array(stride);
  const dWaveDPhi = new Float64Array(stride);
  for (let i = 0; i <= lon; i++) {
    const phi = (i / lon) * Math.PI * 2;
    cosPhi[i] = Math.cos(phi);
    sinPhi[i] = Math.sin(phi);
    const a1Arg = k1 * phi + p1;
    const a2Arg = k2 * phi + p2;
    waveVal[i] = a1 * Math.cos(a1Arg) + a2 * Math.cos(a2Arg);
    dWaveDPhi[i] = -a1 * k1 * Math.sin(a1Arg) - a2 * k2 * Math.sin(a2Arg);
  }

  for (let j = 0; j <= lat; j++) {
    const v = j / lat;
    const theta = v * Math.PI;
    const st = Math.sin(theta);
    const ct = Math.cos(theta);
    const st2 = st * st;
    const pz = rzBase * ct;
    const tz = -rzBase * st;

    for (let i = 0; i <= lon; i++) {
      const u = i / lon;
      const cp = cosPhi[i]!;
      const sp = sinPhi[i]!;
      const w = waveVal[i]!;
      const dw = dWaveDPhi[i]!;
      const idx = j * stride + i;

      const r = Math.max(0.001, rxyBase + w * st) * st;
      positions[idx * 3] = r * cp;
      positions[idx * 3 + 1] = r * sp;
      positions[idx * 3 + 2] = pz;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;

      // Exact analytic outward normal: dP/dtheta × dP/dphi
      if (j === 0) {
        normals[idx * 3] = 0;
        normals[idx * 3 + 1] = 0;
        normals[idx * 3 + 2] = 1;
      } else if (j === lat) {
        normals[idx * 3] = 0;
        normals[idx * 3 + 1] = 0;
        normals[idx * 3 + 2] = -1;
      } else {
        const drDTheta = (rxyBase + 2 * w * st) * ct;
        const drDPhi = dw * st2;
        const tx = drDTheta * cp;
        const ty = drDTheta * sp;
        const bx = drDPhi * cp - r * sp;
        const by = drDPhi * sp + r * cp;
        let nx = -tz * by;
        let ny = tz * bx;
        let nz = tx * by - ty * bx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;
        normals[idx * 3] = nx;
        normals[idx * 3 + 1] = ny;
        normals[idx * 3 + 2] = nz;
      }
    }
  }

  for (let j = 0; j < lat; j++) {
    for (let i = 0; i < lon; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // Front-facing CCW winding matching outward normal (+Z at j=0)
      indices.push(a, c, b, b, c, d);
    }
  }

  const smooth: Scene3DIndexedMesh = { positions, normals, uvs, indices, materialSlot: 0 };
  return flatShading ? expandFlatTriangles(smooth) : smooth;
}

/**
 * Samples the front (`+Z`) hemisphere of a `waveSphere` at local `(x, y)` coordinates,
 * returning `{ z, normal }` for surface conforming (`conformTo`) and curved decal projection.
 */
export function sampleWaveSphereSurface(
  radiusXY: number,
  radiusZ: number,
  wave: Scene3DWave,
  x: number,
  y: number,
): { z: number; normal: Vec3 } {
  const rxyBase = Math.max(0.001, radiusXY);
  const rzBase = Math.max(0.001, radiusZ);
  const rho = Math.hypot(x, y);
  const phi = rho > 1e-7 ? Math.atan2(y, x) : 0;
  const waveOff =
    wave.amplitude * Math.cos(wave.lobes * phi + wave.phase) +
    wave.secondaryAmplitude * Math.cos(wave.secondaryLobes * phi + wave.secondaryPhase);
  // Solve (rxyBase + waveOff * s) * s = rho for s = sin(theta) in [0, 1]
  let s = 0;
  if (Math.abs(waveOff) < 1e-6) {
    s = Math.min(0.999, rho / rxyBase);
  } else {
    const disc = rxyBase * rxyBase + 4 * waveOff * rho;
    if (disc >= 0) {
      s = (-rxyBase + Math.sqrt(disc)) / (2 * waveOff);
    } else {
      s = rho / Math.max(0.001, rxyBase + waveOff);
    }
    s = Math.min(0.999, Math.max(0, s));
  }
  const ct = Math.sqrt(Math.max(0, 1 - s * s));
  const z = rzBase * ct;
  const rEq = Math.max(0.001, rxyBase + waveOff * s);
  // Outward ellipsoid-like normal
  let nx = (x / (rEq * rEq));
  let ny = (y / (rEq * rEq));
  let nz = ct / rzBase;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  return { z, normal: [nx, ny, nz] };
}

/** Evaluates a custom `mesh` with active blendshape `morphWeights`. */
export function evaluateMorphedCustomMesh(
  vertices: ReadonlyArray<Vec3>,
  faces: ReadonlyArray<ReadonlyArray<number>>,
  morphTargets?: Record<string, Vec3[] | Vec2[]>,
  morphWeights?: Record<string, number>,
  flatShading = true,
): Scene3DIndexedMesh {
  if (!morphTargets || !morphWeights) {
    return evaluateCustomMesh(vertices, faces, flatShading);
  }
  const active: Array<{ target: Vec3[]; weight: number }> = [];
  for (const [k, w] of Object.entries(morphWeights)) {
    if (!Number.isFinite(w) || Math.abs(w) < 1e-6) continue;
    const t = morphTargets[k];
    if (t && t.length === vertices.length) active.push({ target: t as Vec3[], weight: w });
  }
  if (active.length === 0) return evaluateCustomMesh(vertices, faces, flatShading);
  const blended: Vec3[] = vertices.map((v, i) => {
    let x = v[0], y = v[1], z = v[2];
    for (const { target, weight } of active) {
      const tv = target[i]!;
      x += (tv[0] - v[0]) * weight;
      y += (tv[1] - v[1]) * weight;
      z += (tv[2] - v[2]) * weight;
    }
    return [x, y, z];
  });
  return evaluateCustomMesh(blended, faces, flatShading);
}

/**
 * Evaluates a `tube` with active blendshape `morphWeights`: each `path` control point moves by the weighted sum of its
 * target deltas before the spline and its frames are built, so a lip line can bend from closed to open as one surface.
 */
export function evaluateMorphedTubeMesh(
  path: ReadonlyArray<Vec3>,
  morphTargets?: Record<string, Vec3[] | Vec2[]>,
  morphWeights?: Record<string, number>,
  tubeRadius = 0.06,
  segments = 48,
  tubeSegments = 20,
  closed = false,
  flatShading = false,
): Scene3DIndexedMesh {
  return evaluateTubeMesh(morphScene3DTubePath(path, morphTargets, morphWeights), tubeRadius, segments, tubeSegments, closed, flatShading);
}

/** A tube's control points with active `morphWeights` applied (the base `path` when none are active). */
export function morphScene3DTubePath(
  path: ReadonlyArray<Vec3>,
  morphTargets?: Record<string, Vec3[] | Vec2[]>,
  morphWeights?: Record<string, number>,
): Vec3[] {
  const active: Array<{ target: Vec3[]; weight: number }> = [];
  if (morphTargets && morphWeights) {
    for (const [k, w] of Object.entries(morphWeights)) {
      if (!Number.isFinite(w) || Math.abs(w) < 1e-6) continue;
      const t = morphTargets[k];
      if (t && t.length === path.length) active.push({ target: t as Vec3[], weight: w });
    }
  }
  return path.map((v, i) => {
    let x = v[0], y = v[1], z = v[2];
    for (const { target, weight } of active) {
      const tv = target[i]!;
      x += (tv[0] - v[0]) * weight;
      y += (tv[1] - v[1]) * weight;
      z += (tv[2] - v[2]) * weight;
    }
    return [x, y, z];
  });
}

/** Evaluates a `lathe` mesh with active blendshape `morphWeights`. */
export function evaluateMorphedLatheMesh(
  profile: ReadonlyArray<Vec2>,
  morphTargets?: Record<string, Vec3[] | Vec2[]>,
  morphWeights?: Record<string, number>,
  segments = 64,
  flatShading = false,
): Scene3DIndexedMesh {
  if (!morphTargets || !morphWeights) {
    return evaluateLatheMesh(profile, segments, flatShading);
  }
  const active: Array<{ target: Vec2[]; weight: number }> = [];
  for (const [k, w] of Object.entries(morphWeights)) {
    if (!Number.isFinite(w) || Math.abs(w) < 1e-6) continue;
    const t = morphTargets[k];
    if (t && t.length === profile.length) active.push({ target: t as Vec2[], weight: w });
  }
  if (active.length === 0) return evaluateLatheMesh(profile, segments, flatShading);
  const blended: Vec2[] = profile.map((pt, i) => {
    let r = pt[0], y = pt[1];
    for (const { target, weight } of active) {
      const tp = target[i]!;
      r += (tp[0] - pt[0]) * weight;
      y += (tp[1] - pt[1]) * weight;
    }
    return [Math.max(0, r), y];
  });
  return evaluateLatheMesh(blended, segments, flatShading);
}

/** Builds a subdivided XY plane mesh (`cols × rows`) suitable for curved `conformTo` decal projection. */
export function evaluateSubdividedPlaneMesh(
  width: number,
  height: number,
  cols = 16,
  rows = 16,
): Scene3DIndexedMesh {
  const c = Math.max(1, Math.round(cols));
  const r = Math.max(1, Math.round(rows));
  const hw = width * 0.5;
  const hh = height * 0.5;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const stride = c + 1;
  for (let j = 0; j <= r; j++) {
    const v = j / r;
    const y = (0.5 - v) * height;
    for (let i = 0; i <= c; i++) {
      const u = i / c;
      const x = -hw + u * width;
      positions.push(x, y, 0);
      normals.push(0, 0, 1);
      uvs.push(u, v);
    }
  }
  for (let j = 0; j < r; j++) {
    for (let i = 0; i < c; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }
  void hh;
  return { positions, normals, uvs, indices, materialSlot: 0 };
}

function sampleMeshFrontZ(
  meshes: ReadonlyArray<Scene3DIndexedMesh>,
  px: number,
  py: number,
): { z: number; normal: Vec3 } | null {
  let bestZ = -Infinity;
  let bestNormal: Vec3 = [0, 0, 1];
  for (const m of meshes) {
    const pos = m.positions;
    const idx = m.indices;
    for (let k = 0; k + 2 < idx.length; k += 3) {
      const i0 = idx[k]! * 3, i1 = idx[k + 1]! * 3, i2 = idx[k + 2]! * 3;
      const ax = pos[i0]!, ay = pos[i0 + 1]!, az = pos[i0 + 2]!;
      const bx = pos[i1]!, by = pos[i1 + 1]!, bz = pos[i1 + 2]!;
      const cx = pos[i2]!, cy = pos[i2 + 1]!, cz = pos[i2 + 2]!;
      const v0x = cx - ax, v0y = cy - ay;
      const v1x = bx - ax, v1y = by - ay;
      const v2x = px - ax, v2y = py - ay;
      const dot00 = v0x * v0x + v0y * v0y;
      const dot01 = v0x * v1x + v0y * v1y;
      const dot02 = v0x * v2x + v0y * v2y;
      const dot11 = v1x * v1x + v1y * v1y;
      const dot12 = v1x * v2x + v1y * v2y;
      const denom = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(denom) < 1e-10) continue;
      const inv = 1 / denom;
      const u = (dot11 * dot02 - dot01 * dot12) * inv;
      const v = (dot00 * dot12 - dot01 * dot02) * inv;
      if (u >= -1e-4 && v >= -1e-4 && u + v <= 1 + 1e-4) {
        const w = 1 - u - v;
        const z = w * az + v * bz + u * cz;
        if (z > bestZ) {
          bestZ = z;
          const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
          const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
          let nx = e1y * e2z - e1z * e2y;
          let ny = e1z * e2x - e1x * e2z;
          let nz = e1x * e2y - e1y * e2x;
          const len = Math.hypot(nx, ny, nz) || 1;
          nx /= len; ny /= len; nz /= len;
          if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
          bestNormal = [nx, ny, nz];
        }
      }
    }
  }
  return bestZ > -Infinity ? { z: bestZ, normal: bestNormal } : null;
}

/**
 * Conforms a local-space mesh onto the `+Z` front curved surface of `targetNode` (e.g. a `waveSphere`, `sphere`, or `mesh`),
 * preserving local `vz` depth along the curved outward normal plus `conformOffset`.
 */
export function evaluateConformedMesh(
  mesh: Scene3DIndexedMesh,
  nodeOffsetXY: Vec2,
  targetNode: Scene3DNode,
  targetTransform: Scene3DNodeTransform,
  conformOffset = 0.005,
  targetMeshes?: ReadonlyArray<Scene3DIndexedMesh>,
): Scene3DIndexedMesh {
  const positions = [...mesh.positions];
  const normals = [...mesh.normals];
  const vCount = Math.floor(positions.length / 3);
  const ox = nodeOffsetXY[0];
  const oy = nodeOffsetXY[1];

  const sampleSurface = (wx: number, wy: number): { z: number; normal: Vec3 } => {
    const sx = wx / (targetTransform.scaleX || 1);
    const sy = wy / (targetTransform.scaleY || 1);
    if (targetNode.type === "waveSphere") {
      const res = sampleWaveSphereSurface(
        targetNode.radiusXY,
        targetNode.radiusZ,
        {
          lobes: targetTransform.waveLobes,
          amplitude: targetTransform.waveAmplitude,
          phase: targetTransform.wavePhase,
          secondaryLobes: targetTransform.waveSecondaryLobes,
          secondaryAmplitude: targetTransform.waveSecondaryAmplitude,
          secondaryPhase: targetTransform.waveSecondaryPhase,
        },
        sx,
        sy,
      );
      return { z: res.z * targetTransform.scaleZ, normal: res.normal };
    }
    if (targetNode.type === "sphere") {
      const r = Math.max(0.001, targetNode.radius);
      const r2 = sx * sx + sy * sy;
      const z = r2 < r * r ? Math.sqrt(r * r - r2) : 0;
      const len = Math.hypot(sx, sy, z) || 1;
      return { z: z * targetTransform.scaleZ, normal: [sx / len, sy / len, z / len] };
    }
    if (targetMeshes && targetMeshes.length > 0) {
      const hit = sampleMeshFrontZ(targetMeshes, sx, sy);
      if (hit) return { z: hit.z * targetTransform.scaleZ, normal: hit.normal };
    }
    return { z: 0, normal: [0, 0, 1] };
  };

  for (let i = 0; i < vCount; i++) {
    const i3 = i * 3;
    const vx = positions[i3]!;
    const vy = positions[i3 + 1]!;
    const vz = positions[i3 + 2]!;
    const surf = sampleSurface(vx + ox, vy + oy);
    const [snx, sny, snz] = surf.normal;
    const lift = vz + conformOffset;
    positions[i3] = vx + snx * lift;
    positions[i3 + 1] = vy + sny * lift;
    positions[i3 + 2] = surf.z + snz * lift;

    // Blend/align vertex normal with curved surface normal
    const lnx = normals[i3]!;
    const lny = normals[i3 + 1]!;
    const lnz = normals[i3 + 2]!;
    if (Math.abs(lnz) > 0.85) {
      const sign = lnz >= 0 ? 1 : -1;
      normals[i3] = snx * sign;
      normals[i3 + 1] = sny * sign;
      normals[i3 + 2] = snz * sign;
    } else {
      const bx = lnx + snx * 0.25;
      const by = lny + sny * 0.25;
      const bz = lnz + snz * 0.25;
      const bl = Math.hypot(bx, by, bz) || 1;
      normals[i3] = bx / bl;
      normals[i3 + 1] = by / bl;
      normals[i3 + 2] = bz / bl;
    }
  }
  return { positions, normals, uvs: [...mesh.uvs], indices: [...mesh.indices], materialSlot: mesh.materialSlot };
}

/**
 * Evaluates a node's dynamic/static local indexed meshes for a given pose (supports waveSphere, extrude.d morph,
 * mesh/lathe morphTargets, conformTo). Pass `conform = false` to get the unconformed local mesh, e.g. for a
 * renderer that projects onto the `conformTo` host on the GPU.
 */
export function evaluateScene3DNodeMeshes(
  scene: Scene3D,
  node: Scene3DNode,
  pose: Scene3DEvaluatedPose,
  conform = true,
): Scene3DIndexedMesh[] {
  const t = pose.nodes[node.name] ?? node.base;
  let meshes: Scene3DIndexedMesh[] = [];

  if (node.type === "waveSphere") {
    meshes = [
      evaluateWaveSphereMesh(
        node.radiusXY,
        node.radiusZ,
        {
          lobes: t.waveLobes,
          amplitude: t.waveAmplitude,
          phase: t.wavePhase,
          secondaryLobes: t.waveSecondaryLobes,
          secondaryAmplitude: t.waveSecondaryAmplitude,
          secondaryPhase: t.waveSecondaryPhase,
        },
        node.segments,
        node.latSegments,
        node.flatShading,
      ),
    ];
  } else if (node.type === "sphere") {
    meshes = [
      evaluateWaveSphereMesh(
        node.radius,
        node.radius,
        { lobes: 0, amplitude: 0, phase: 0, secondaryLobes: 0, secondaryAmplitude: 0, secondaryPhase: 0 },
        node.segments,
        Math.max(6, Math.round(node.segments * 0.67)),
        node.flatShading,
      ),
    ];
  } else if (node.type === "plane") {
    meshes = [
      node.conformTo
        ? evaluateSubdividedPlaneMesh(node.width, node.height, node.cols, node.rows)
        : evaluateSubdividedPlaneMesh(node.width, node.height, 1, 1),
    ];
  } else if (node.type === "box" || node.type === "roundedBoard") {
    const hw = node.width * 0.5, hh = node.height * 0.5, hd = node.depth * 0.5;
    meshes = [
      evaluateCustomMesh(
        [
          [-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd],
          [-hw, -hh, -hd], [hw, -hh, -hd], [hw, hh, -hd], [-hw, hh, -hd],
        ],
        [
          [0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7],
          [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0],
        ],
        true,
      ),
    ];
  } else if (node.type === "cylinder") {
    const r = node.radius, hh = node.height * 0.5;
    meshes = [evaluateLatheMesh([[0, -hh], [r, -hh], [r, hh], [0, hh]], node.segments, node.flatShading)];
  } else if (node.type === "torus") {
    meshes = [evaluateTorusMesh(node.radius, node.tubeRadius, node.segments, node.tubeSegments, node.flatShading)];
  } else if (node.type === "lathe") {
    const m = evaluateMorphedLatheMesh(node.profile, node.morphTargets, t.morphWeights, node.segments, node.flatShading);
    if (m.indices.length > 0) meshes = [m];
  } else if (node.type === "extrude") {
    let shapes = node.shapes;
    if (typeof t.d === "string" && t.d.trim().length > 0 && t.d !== node.d) {
      const contours = parseSvgPathContours(t.d, node.curveSegments);
      shapes = classifyExtrudeContours(contours);
    } else if (shapes.length === 0 && node.points.length >= 3) {
      shapes = [{ outer: node.points, holes: node.holes }];
    }
    if (shapes.length > 0) {
      meshes = evaluateExtrudeShapes(
        shapes,
        node.depth,
        node.chamferRadius,
        node.flatShading,
        node.bevelSegments,
        node.center,
        node.flipY,
      ).filter((m) => m.indices.length > 0);
    }
  } else if (node.type === "tube") {
    const m = evaluateMorphedTubeMesh(node.path, node.morphTargets, t.morphWeights, node.tubeRadius, node.segments, node.tubeSegments, node.closed, node.flatShading);
    if (m.indices.length > 0) meshes = [m];
  } else if (node.type === "mesh") {
    const m = evaluateMorphedCustomMesh(node.vertices, node.faces, node.morphTargets, t.morphWeights, node.flatShading);
    if (m.indices.length > 0) meshes = [m];
  } else if (node.type === "peelingSheet") {
    const isActivePeel = pose.peel?.active && pose.peel.sheetNode === node.name;
    const progress = isActivePeel ? pose.peel!.progress : t.peel;
    const forward = isActivePeel ? pose.peel!.forward : (t.peelForward ?? true);
    const data = evaluatePeelingSheetMesh(
      {
        width: node.width,
        height: node.height,
        outerRadius: node.outerRadius,
        cols: node.cols,
        rows: node.rows,
        maxAngle: node.maxAngle,
        curlBoost: node.curlBoost,
        arch: t.arch,
        curl: t.curl,
        cornerCurl: t.cornerCurl,
      },
      progress,
      forward,
    );
    meshes = [
      { positions: data.positions, normals: data.normals, uvs: data.uvs, indices: data.frontIndices, materialSlot: 0 },
      { positions: data.positions, normals: data.normals, uvs: data.uvs, indices: data.backIndices, materialSlot: 1 },
    ];
  }

  if (node.skin && meshes.length > 0) {
    const restPose: Scene3DEvaluatedPose = { ...pose, nodes: {} };
    const { skin: _skin, ...bare } = node;
    return skinScene3DMeshes(scene, node, pose, meshes, () => evaluateScene3DNodeMeshes(scene, bare, restPose, false));
  }

  if (conform && node.conformTo && meshes.length > 0) {
    const targetNode = scene.nodeMap[node.conformTo];
    if (targetNode && targetNode.name !== node.name) {
      const targetTransform = pose.nodes[targetNode.name] ?? targetNode.base;
      const targetMeshes =
        targetNode.type !== "waveSphere" && targetNode.type !== "sphere"
          ? evaluateScene3DNodeMeshes(scene, targetNode, pose)
          : undefined;
      meshes = meshes.map((m) =>
        evaluateConformedMesh(m, [t.translateX - targetTransform.translateX, t.translateY - targetTransform.translateY], targetNode, targetTransform, node.conformOffset, targetMeshes),
      );
    }
  }

  return meshes;
}

function rayTriangleIntersect(
  orig: Vec3,
  dir: Vec3,
  v0: Vec3,
  v1: Vec3,
  v2: Vec3,
): { t: number; normal: Vec3 } | null {
  const e1x = v1[0] - v0[0], e1y = v1[1] - v0[1], e1z = v1[2] - v0[2];
  const e2x = v2[0] - v0[0], e2y = v2[1] - v0[1], e2z = v2[2] - v0[2];
  const hx = dir[1] * e2z - dir[2] * e2y;
  const hy = dir[2] * e2x - dir[0] * e2z;
  const hz = dir[0] * e2y - dir[1] * e2x;
  const a = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(a) < 1e-8) return null;
  const f = 1 / a;
  const sx = orig[0] - v0[0], sy = orig[1] - v0[1], sz = orig[2] - v0[2];
  const u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return null;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = f * (dir[0] * qx + dir[1] * qy + dir[2] * qz);
  if (v < 0 || u + v > 1) return null;
  const t = f * (e2x * qx + e2y * qy + e2z * qz);
  if (t <= 1e-5) return null;
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { t, normal: [nx / len, ny / len, nz / len] };
}

/**
 * Casts a camera ray through normalized viewport coordinates `(normalizedX, normalizedY)` (`[0, 1]`, top-left origin)
 * against all visible 3D nodes in `scene` at `pose`, returning the strictly closest hit node and its ancestor chain.
 */
export function raycastScene3D(
  scene: Scene3D,
  pose: Scene3DEvaluatedPose,
  normalizedX: number,
  normalizedY: number,
  aspect = 1,
): Scene3DRaycastHit | null {
  const cam = pose.cameraPosition;
  const look = pose.cameraLookAt;
  const fovRad = (pose.cameraFov * Math.PI) / 180;
  const tanHalf = Math.tan(fovRad * 0.5);

  // Camera basis (right, up, forward = -Z)
  let fx = look[0] - cam[0], fy = look[1] - cam[1], fz = look[2] - cam[2];
  let len = Math.hypot(fx, fy, fz) || 1;
  fx /= len; fy /= len; fz /= len;
  // right = normalize(forward × worldUp(0,1,0))
  let rx = -fz, ry = 0, rz = fx;
  len = Math.hypot(rx, ry, rz);
  if (len < 1e-6) { rx = 1; ry = 0; rz = 0; } else { rx /= len; ry /= len; rz /= len; }
  // up = right × forward
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const ndcX = normalizedX * 2 - 1;
  const ndcY = 1 - normalizedY * 2;
  const dx0 = fx + rx * (ndcX * aspect * tanHalf) + ux * (ndcY * tanHalf);
  const dy0 = fy + ry * (ndcX * aspect * tanHalf) + uy * (ndcY * tanHalf);
  const dz0 = fz + rz * (ndcX * aspect * tanHalf) + uz * (ndcY * tanHalf);
  const dLen = Math.hypot(dx0, dy0, dz0) || 1;
  const rayOrig: Vec3 = [cam[0], cam[1], cam[2]];
  const rayDir: Vec3 = [dx0 / dLen, dy0 / dLen, dz0 / dLen];

  const identity = new Float64Array(16);
  identity[0] = identity[5] = identity[10] = identity[15] = 1;
  pose = solveScene3DRig(scene, pose);

  let bestHit: Scene3DRaycastHit | null = null;

  const walk = (node: Scene3DNode, parentMat: Float64Array, chain: string[]) => {
    const t = pose.nodes[node.name] ?? node.base;
    if (!t.visible) return;
    const world = mulMat4(parentMat, scene3DLocalMatrix(node, t));
    const nextChain = [node.name, ...chain];

    if (node.type !== "group" && node.type !== "sparkle" && node.type !== "joint") {
      const meshes = evaluateScene3DNodeMeshes(scene, node, pose);
      for (const m of meshes) {
        const pos = m.positions;
        const idx = m.indices;
        const vCount = Math.floor(pos.length / 3);
        if (vCount === 0 || idx.length < 3) continue;

        // World-space bounding sphere quick rejection
        let cx = 0, cy = 0, cz = 0;
        const worldPts: Vec3[] = new Array(vCount);
        for (let i = 0; i < vCount; i++) {
          const p = xformPoint(world, pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!);
          worldPts[i] = p;
          cx += p[0]; cy += p[1]; cz += p[2];
        }
        cx /= vCount; cy /= vCount; cz /= vCount;
        let maxR2 = 0;
        for (let i = 0; i < vCount; i++) {
          const p = worldPts[i]!;
          const d2 = (p[0] - cx) ** 2 + (p[1] - cy) ** 2 + (p[2] - cz) ** 2;
          if (d2 > maxR2) maxR2 = d2;
        }
        const ocx = cx - rayOrig[0], ocy = cy - rayOrig[1], ocz = cz - rayOrig[2];
        const proj = ocx * rayDir[0] + ocy * rayDir[1] + ocz * rayDir[2];
        const perpSq = ocx * ocx + ocy * ocy + ocz * ocz - proj * proj;
        if (perpSq > maxR2 + 1e-4) continue;
        if (bestHit && proj - Math.sqrt(maxR2) > bestHit.distance) continue;

        for (let k = 0; k + 2 < idx.length; k += 3) {
          const v0 = worldPts[idx[k]!];
          const v1 = worldPts[idx[k + 1]!];
          const v2 = worldPts[idx[k + 2]!];
          if (!v0 || !v1 || !v2) continue;
          const hit = rayTriangleIntersect(rayOrig, rayDir, v0, v1, v2);
          if (hit && (!bestHit || hit.t < bestHit.distance)) {
            bestHit = {
              node: node.name,
              ancestors: nextChain,
              distance: hit.t,
              point: [
                rayOrig[0] + rayDir[0] * hit.t,
                rayOrig[1] + rayDir[1] * hit.t,
                rayOrig[2] + rayDir[2] * hit.t,
              ],
              normal: hit.normal,
            };
          }
        }
      }
    }

    for (const child of node.children) walk(child, world, nextChain);
  };

  for (const root of scene.nodes) walk(root, identity, []);
  return bestHit;
}

// MARK: - Spatial & Lighting Diagnostics (for Agent Reasoning & Verification)

export interface Scene3DBounds {
  min: Vec3;
  max: Vec3;
  center: Vec3;
  size: Vec3;
}

export interface Scene3DDiagnostic {
  severity: "warning" | "info";
  code: string;
  node?: string;
  message: string;
}

export interface Scene3DNodeAnalysis {
  type: Scene3DNodeType;
  visible: boolean;
  triangles: number;
  worldOrigin: Vec3;
  worldBounds?: Scene3DBounds;
  cameraFacingIllumination?: number;
  deform?: { peel: number; arch: number; curl: number; cornerCurl: number };
}

export interface Scene3DPoseAnalysis {
  nodes: Record<string, Scene3DNodeAnalysis>;
  sceneBounds: Scene3DBounds | null;
  cameraFraming: {
    widthCoverage: number;
    heightCoverage: number;
    clippedByNear: boolean;
    outsideFrustum: boolean;
  } | null;
  diagnostics: Scene3DDiagnostic[];
}

/**
 * Every node's world matrix (column-major 4×4) in `pose`, keyed by node name: each node's translate, rotate and
 * scale composed under its parent's, as the renderers and raycastScene3D place it. Invisible nodes are included.
 */
export function scene3dNodeWorldMatrices(scene: Scene3D, pose: Scene3DEvaluatedPose): Map<string, Float64Array> {
  const out = new Map<string, Float64Array>();
  const identity = new Float64Array(16);
  identity[0] = identity[5] = identity[10] = identity[15] = 1;
  const walk = (node: Scene3DNode, parent: Float64Array) => {
    const world = mulMat4(parent, trsMat4(pose.nodes[node.name] ?? node.base));
    out.set(node.name, world);
    for (const child of node.children) walk(child, world);
  };
  for (const node of scene.nodes) walk(node, identity);
  return out;
}

function mulMat4(a: Float64Array, b: Float64Array): Float64Array {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r]! * b[c * 4 + 0]! +
        a[1 * 4 + r]! * b[c * 4 + 1]! +
        a[2 * 4 + r]! * b[c * 4 + 2]! +
        a[3 * 4 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

function trsMat4(t: Pick<Scene3DNodeTransform, "translateX" | "translateY" | "translateZ" | "rotateX" | "rotateY" | "rotateZ" | "scaleX" | "scaleY" | "scaleZ">): Float64Array {
  const cx = Math.cos(t.rotateX), sx = Math.sin(t.rotateX);
  const cy = Math.cos(t.rotateY), sy = Math.sin(t.rotateY);
  const cz = Math.cos(t.rotateZ), sz = Math.sin(t.rotateZ);
  const r00 = cz * cy;
  const r01 = cz * sy * sx - sz * cx;
  const r02 = cz * sy * cx + sz * sx;
  const r10 = sz * cy;
  const r11 = sz * sy * sx + cz * cx;
  const r12 = sz * sy * cx - cz * sx;
  const r20 = -sy;
  const r21 = cy * sx;
  const r22 = cy * cx;
  const m = new Float64Array(16);
  m[0] = r00 * t.scaleX; m[1] = r10 * t.scaleX; m[2] = r20 * t.scaleX;
  m[4] = r01 * t.scaleY; m[5] = r11 * t.scaleY; m[6] = r21 * t.scaleY;
  m[8] = r02 * t.scaleZ; m[9] = r12 * t.scaleZ; m[10] = r22 * t.scaleZ;
  m[12] = t.translateX; m[13] = t.translateY; m[14] = t.translateZ; m[15] = 1;
  return m;
}

function xformPoint(m: Float64Array, x: number, y: number, z: number): Vec3 {
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
}

function xformNormal(m: Float64Array, x: number, y: number, z: number): Vec3 {
  const nx = m[0]! * x + m[4]! * y + m[8]! * z;
  const ny = m[1]! * x + m[5]! * y + m[9]! * z;
  const nz = m[2]! * x + m[6]! * y + m[10]! * z;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function boundsFromPoints(pts: Vec3[]): Scene3DBounds | undefined {
  if (pts.length === 0) return undefined;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [x, y, z] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const r = (n: number) => Number(n.toFixed(4));
  return {
    min: [r(minX), r(minY), r(minZ)],
    max: [r(maxX), r(maxY), r(maxZ)],
    center: [r((minX + maxX) * 0.5), r((minY + maxY) * 0.5), r((minZ + maxZ) * 0.5)],
    size: [r(maxX - minX), r(maxY - minY), r(maxZ - minZ)],
  };
}

/**
 * Evaluates world-space bounds, camera-facing illumination, tessellation stats,
 * and actionable 3D geometry/lighting diagnostics for an evaluated pose.
 */
export function analyzeScene3DPose(scene: Scene3D, pose: Scene3DEvaluatedPose): Scene3DPoseAnalysis {
  pose = solveScene3DRig(scene, pose);
  const r4 = (n: number) => Number(n.toFixed(4));

  // Extract active ambient + up to 2 directional light vectors (matching Scene3DWebRenderer)
  let ambientLum = 0.35;
  const dirLights: Array<{ dirToLight: Vec3; lum: number }> = [];
  for (const light of scene.lights) {
    const scale = light.intensity / 1000;
    const lum = (0.2126 * light.color[0] + 0.7152 * light.color[1] + 0.0722 * light.color[2]) * scale;
    if (light.type === "ambient") {
      ambientLum = lum;
    } else if (dirLights.length < 2) {
      const rot = trsMat4({
        translateX: 0, translateY: 0, translateZ: 0,
        rotateX: light.rotation[0], rotateY: light.rotation[1], rotateZ: light.rotation[2],
        scaleX: 1, scaleY: 1, scaleZ: 1,
      });
      // Light travels along -Z in local space, so L (surface -> light) is +localZ = (rot[8], rot[9], rot[10])
      const lx = rot[8]!, ly = rot[9]!, lz = rot[10]!;
      const len = Math.hypot(lx, ly, lz) || 1;
      dirLights.push({ dirToLight: [lx / len, ly / len, lz / len], lum });
    }
  }

  const evalIrradiance = (worldPos: Vec3, worldNormal: Vec3): number => {
    const vx = pose.cameraPosition[0] - worldPos[0];
    const vy = pose.cameraPosition[1] - worldPos[1];
    const vz = pose.cameraPosition[2] - worldPos[2];
    const flip = worldNormal[0] * vx + worldNormal[1] * vy + worldNormal[2] * vz < 0 ? -1 : 1;
    const nx = worldNormal[0] * flip;
    const ny = worldNormal[1] * flip;
    const nz = worldNormal[2] * flip;
    let total = ambientLum;
    for (const dl of dirLights) {
      const ndl = Math.max(0, nx * dl.dirToLight[0] + ny * dl.dirToLight[1] + nz * dl.dirToLight[2]);
      total += ndl * dl.lum;
    }
    return total;
  };

  const nodeAnalyses: Record<string, Scene3DNodeAnalysis> = {};
  const allPoints: Vec3[] = [];
  const diagnostics: Scene3DDiagnostic[] = [];
  const flatChainCount = new Map<string, number>();

  const identity = new Float64Array(16);
  identity[0] = identity[5] = identity[10] = identity[15] = 1;

  const isThinFlatMesh = (n: Scene3DNode): boolean =>
    n.type === "plane" || (n.type === "box" && Math.min(n.width, n.height, n.depth) <= 0.04);

  const walk = (node: Scene3DNode, parentMat: Float64Array, parentVisible: boolean, chainRoot: string | null, chainDepth: number) => {
    const t = pose.nodes[node.name] ?? node.base;
    const visible = parentVisible && t.visible;
    const world = mulMat4(parentMat, scene3DLocalMatrix(node, t));
    const origin = xformPoint(world, 0, 0, 0);

    let triangles = 0;
    const pts: Vec3[] = [];
    let illuminationSamples: number[] = [];

    if (visible) {
      if (node.skin) {
        // Skinned: sample the deformed surface itself, so bounds and lighting follow the bent pose.
        for (const m of evaluateScene3DNodeMeshes(scene, node, pose, false)) {
          triangles += Math.floor(m.indices.length / 3);
          const vCount = Math.floor(m.positions.length / 3);
          const step = Math.max(1, Math.floor(vCount / 96));
          for (let idx = 0; idx < vCount; idx += step) {
            const i3 = idx * 3;
            const wp = xformPoint(world, m.positions[i3]!, m.positions[i3 + 1]!, m.positions[i3 + 2]!);
            pts.push(wp);
            illuminationSamples.push(evalIrradiance(wp, xformNormal(world, m.normals[i3]!, m.normals[i3 + 1]!, m.normals[i3 + 2]!)));
          }
        }
      } else if (node.type === "box" || node.type === "roundedBoard") {
        triangles = node.type === "box" ? 12 : 112;
        const hw = node.width * 0.5, hh = node.height * 0.5, hd = node.depth * 0.5;
        for (const sx of [-hw, hw]) {
          for (const sy of [-hh, hh]) {
            for (const sz of [-hd, hd]) pts.push(xformPoint(world, sx, sy, sz));
          }
        }
        const nFront = xformNormal(world, 0, 0, 1);
        illuminationSamples.push(evalIrradiance(origin, nFront));
      } else if (node.type === "plane") {
        triangles = 2;
        const hw = node.width * 0.5, hh = node.height * 0.5;
        pts.push(
          xformPoint(world, -hw, -hh, 0),
          xformPoint(world, hw, -hh, 0),
          xformPoint(world, hw, hh, 0),
          xformPoint(world, -hw, hh, 0),
        );
        const nFront = xformNormal(world, 0, 0, 1);
        illuminationSamples.push(evalIrradiance(origin, nFront));
      } else if (node.type === "cylinder") {
        const segs = Math.max(3, Math.round(node.segments || 72));
        triangles = segs * (node.chamferRadius > 0 ? 12 : 4);
        const r = node.radius, hh = node.height * 0.5;
        for (const sx of [-r, r]) {
          for (const sy of [-hh, hh]) {
            for (const sz of [-r, r]) pts.push(xformPoint(world, sx, sy, sz));
          }
        }
        illuminationSamples.push(evalIrradiance(origin, xformNormal(world, 0, 1, 0)));
      } else if (node.type === "sphere" || node.type === "waveSphere") {
        const lon = Math.max(8, Math.round(node.segments || 48));
        const lat = Math.max(6, Math.round(node.type === "waveSphere" ? node.latSegments : lon * 0.67));
        triangles = lat * lon * 2;
        const rxy = node.type === "waveSphere"
          ? node.radiusXY + Math.abs(t.waveAmplitude) + Math.abs(t.waveSecondaryAmplitude)
          : node.radius;
        const rz = node.type === "waveSphere" ? node.radiusZ : node.radius;
        for (const sx of [-rxy, rxy]) {
          for (const sy of [-rxy, rxy]) {
            for (const sz of [-rz, rz]) pts.push(xformPoint(world, sx, sy, sz));
          }
        }
        illuminationSamples.push(evalIrradiance(origin, xformNormal(world, 0, 0, 1)));
      } else if (node.type === "torus") {
        const segs = Math.max(3, Math.round(node.segments || 64));
        const tSegs = Math.max(3, Math.round(node.tubeSegments || 28));
        triangles = segs * tSegs * 2;
        const R = node.radius + node.tubeRadius;
        const h = node.tubeRadius;
        for (const sx of [-R, R]) {
          for (const sy of [-h, h]) {
            for (const sz of [-R, R]) pts.push(xformPoint(world, sx, sy, sz));
          }
        }
        illuminationSamples.push(evalIrradiance(origin, xformNormal(world, 0, 1, 0)));
      } else if (node.type === "sparkle") {
        triangles = 2;
        const s = node.size;
        pts.push(xformPoint(world, -s, -s, 0), xformPoint(world, s, s, 0));
      } else if (node.type === "lathe" || node.type === "extrude" || node.type === "tube" || node.type === "mesh") {
        const meshes =
          node.type === "lathe"
            ? [evaluateLatheMesh(node.profile, node.segments, node.flatShading)]
            : node.type === "extrude"
              ? evaluateExtrudeShapes(
                  node.shapes.length > 0 ? node.shapes : [{ outer: node.points, holes: node.holes }],
                  node.depth,
                  node.chamferRadius,
                  node.flatShading,
                  node.bevelSegments,
                  node.center,
                  node.flipY,
                )
              : node.type === "tube"
                ? [evaluateTubeMesh(node.path, node.tubeRadius, node.segments, node.tubeSegments, node.closed, node.flatShading)]
                : [evaluateCustomMesh(node.vertices, node.faces, node.flatShading)];
        for (const m of meshes) {
          triangles += Math.floor(m.indices.length / 3);
          const vCount = Math.floor(m.positions.length / 3);
          const step = Math.max(1, Math.floor(vCount / 48));
          for (let idx = 0; idx < vCount; idx += step) {
            const i3 = idx * 3;
            const wp = xformPoint(world, m.positions[i3]!, m.positions[i3 + 1]!, m.positions[i3 + 2]!);
            pts.push(wp);
            const wn = xformNormal(world, m.normals[i3]!, m.normals[i3 + 1]!, m.normals[i3 + 2]!);
            illuminationSamples.push(evalIrradiance(wp, wn));
          }
        }
      } else if (node.type === "peelingSheet") {
        const isActivePeel = pose.peel?.active && pose.peel.sheetNode === node.name;
        const progress = isActivePeel ? pose.peel!.progress : t.peel;
        const forward = isActivePeel ? pose.peel!.forward : (t.peelForward ?? true);
        const mesh = evaluatePeelingSheetMesh(
          {
            width: node.width,
            height: node.height,
            outerRadius: node.outerRadius,
            cols: node.cols,
            rows: node.rows,
            maxAngle: node.maxAngle,
            curlBoost: node.curlBoost,
            arch: t.arch,
            curl: t.curl,
            cornerCurl: t.cornerCurl,
          },
          progress,
          forward,
        );
        triangles = (mesh.frontIndices.length + mesh.backIndices.length) / 3;
        const vertCount = (node.cols + 1) * (node.rows + 1);
        const step = Math.max(1, Math.floor(vertCount / 64));
        for (let idx = 0; idx < vertCount; idx += step) {
          const i3 = idx * 3;
          const wp = xformPoint(world, mesh.positions[i3]!, mesh.positions[i3 + 1]!, mesh.positions[i3 + 2]!);
          pts.push(wp);
          const wn = xformNormal(world, mesh.normals[i3]!, mesh.normals[i3 + 1]!, mesh.normals[i3 + 2]!);
          illuminationSamples.push(evalIrradiance(wp, wn));
        }
        const hasCurve = Math.abs(progress) > 0.001 || Math.abs(t.arch) > 0.001 || Math.abs(t.curl) > 0.001 || Math.abs(t.cornerCurl) > 0.001;
        if (hasCurve && node.cols < 12) {
          diagnostics.push({
            severity: "warning",
            code: "low_sheet_subdivision",
            node: node.name,
            message: `peelingSheet "${node.name}" has cols=${node.cols} while deformed; raise cols to 20–28 (and rows to 12–16) for smooth curvature.`,
          });
        }
      }
    }

    for (const p of pts) allPoints.push(p);
    const bounds = boundsFromPoints(pts);
    const avgIllum = illuminationSamples.length > 0
      ? illuminationSamples.reduce((a, b) => a + b, 0) / illuminationSamples.length
      : undefined;

    if (visible && avgIllum !== undefined && avgIllum < 0.5 && node.type !== "group") {
      diagnostics.push({
        severity: "warning",
        code: "backlit_surface",
        node: node.name,
        message: `Visible node "${node.name}" receives low camera-facing irradiance (${avgIllum.toFixed(2)}); bright/cream materials will render muddy gray. Adjust rotation/curl or add a directional fill/ambient light.`,
      });
    }

    const isDeformable = node.type === "peelingSheet" || Math.abs(t.peel) > 0 || Math.abs(t.arch) > 0 || Math.abs(t.curl) > 0 || Math.abs(t.cornerCurl) > 0;
    nodeAnalyses[node.name] = {
      type: node.type,
      visible,
      triangles,
      worldOrigin: [r4(origin[0]), r4(origin[1]), r4(origin[2])],
      ...(bounds ? { worldBounds: bounds } : {}),
      ...(avgIllum !== undefined ? { cameraFacingIllumination: r4(avgIllum) } : {}),
      ...(isDeformable ? { deform: { peel: r4(t.peel), arch: r4(t.arch), curl: r4(t.curl), cornerCurl: r4(t.cornerCurl) } } : {}),
    };

    // Detect chained hinged flat strips approximating a curve (e.g. pageSeg1 -> pageSeg2 -> pageSeg3)
    const hasFlatChild = node.children.some(isThinFlatMesh);
    const angled = Math.abs(t.rotateX) > 0.05 || Math.abs(t.rotateY) > 0.05 || Math.abs(t.rotateZ) > 0.05;
    let nextRoot = chainRoot;
    let nextDepth = chainDepth;
    if (visible && (isThinFlatMesh(node) || (node.type === "group" && hasFlatChild && angled))) {
      if (!nextRoot) nextRoot = node.name;
      nextDepth = chainDepth + (isThinFlatMesh(node) ? 1 : 0);
      if (nextDepth >= 2) {
        flatChainCount.set(nextRoot, Math.max(flatChainCount.get(nextRoot) ?? 0, nextDepth));
      }
    } else if (node.type !== "group") {
      nextRoot = null;
      nextDepth = 0;
    }

    // Also detect sibling flat strips arranged in a fan/chain under the same parent
    if (visible && node.children.length >= 3) {
      const thinChildren = node.children.filter((ch) => {
        const ct = pose.nodes[ch.name] ?? ch.base;
        if (!ct.visible) return false;
        if (isThinFlatMesh(ch)) return true;
        return ch.type === "group" && ch.children.length === 1 && isThinFlatMesh(ch.children[0]!);
      });
      const distinctAngles = new Set(
        thinChildren.map((ch) => {
          const ct = pose.nodes[ch.name] ?? ch.base;
          return `${Math.round(ct.rotateY * 10)}:${Math.round(ct.rotateX * 10)}`;
        }),
      );
      if (thinChildren.length >= 3 && distinctAngles.size >= 3) {
        diagnostics.push({
          severity: "warning",
          code: "faceted_curve_hack",
          node: node.name,
          message: `Node "${node.name}" has ${thinChildren.length} angled flat strips — if you are trying to curl/bend a page or ribbon, replace them with a single "peelingSheet" node using peel, arch, curl, or cornerCurl for smooth continuous shading.`,
        });
      }
    }

    for (const child of node.children) walk(child, world, visible, nextRoot, nextDepth);
  };

  for (const root of scene.nodes) walk(root, identity, true, null, 0);

  for (const [rootName, count] of flatChainCount) {
    if (count >= 2) {
      diagnostics.push({
        severity: "warning",
        code: "faceted_curve_hack",
        node: rootName,
        message: `Detected a chain of ${count} hinged flat strips starting at "${rootName}". Replace rigid strip chains with a single "peelingSheet" node (peel, arch, curl, cornerCurl) so the surface curves smoothly without hard creases.`,
      });
    }
  }

  // Camera framing & near-clip analysis
  const sceneBounds = boundsFromPoints(allPoints) ?? null;
  let cameraFraming: Scene3DPoseAnalysis["cameraFraming"] = null;
  if (sceneBounds) {
    const cam = pose.cameraPosition;
    const look = pose.cameraLookAt;
    let zx = cam[0] - look[0], zy = cam[1] - look[1], zz = cam[2] - look[2];
    const zLen = Math.hypot(zx, zy, zz) || 1;
    zx /= zLen; zy /= zLen; zz /= zLen;
    let xx = zz, xy = 0, xz = -zx;
    const xLen = Math.hypot(xx, xy, xz) || 1;
    xx /= xLen; xy /= xLen; xz /= xLen;
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;
    const halfTan = Math.tan(((pose.cameraFov * Math.PI) / 180) * 0.5);
    let minNdcX = Infinity, maxNdcX = -Infinity, minNdcY = Infinity, maxNdcY = -Infinity;
    let clippedByNear = false;
    for (const p of allPoints) {
      const dx = p[0] - cam[0], dy = p[1] - cam[1], dz = p[2] - cam[2];
      const cx = dx * xx + dy * xy + dz * xz;
      const cy = dx * yx + dy * yy + dz * yz;
      const cz = -(dx * zx + dy * zy + dz * zz);
      if (cz <= scene.camera.near) {
        clippedByNear = true;
        continue;
      }
      const ndcX = cx / (cz * halfTan);
      const ndcY = cy / (cz * halfTan);
      if (ndcX < minNdcX) minNdcX = ndcX;
      if (ndcX > maxNdcX) maxNdcX = ndcX;
      if (ndcY < minNdcY) minNdcY = ndcY;
      if (ndcY > maxNdcY) maxNdcY = ndcY;
    }
    const widthCoverage = Number.isFinite(minNdcX) ? r4((maxNdcX - minNdcX) * 0.5) : 0;
    const heightCoverage = Number.isFinite(minNdcY) ? r4((maxNdcY - minNdcY) * 0.5) : 0;
    const outsideFrustum = Number.isFinite(minNdcX) && (minNdcX < -1 || maxNdcX > 1 || minNdcY < -1 || maxNdcY > 1);
    cameraFraming = { widthCoverage, heightCoverage, clippedByNear, outsideFrustum };
    if (clippedByNear || outsideFrustum) {
      diagnostics.push({
        severity: "warning",
        code: "frustum_clip",
        message: clippedByNear
          ? "Part of the scene extends behind the camera near clip plane; pull camera.position back or reduce scene scale."
          : `Visible geometry extends outside the camera frame (coverage ${Math.round(widthCoverage * 100)}%w × ${Math.round(heightCoverage * 100)}%h); increase camera Z distance or fov.`,
      });
    }
  }

  return { nodes: nodeAnalyses, sceneBounds, cameraFraming, diagnostics };
}

// MARK: - Motion and rig diagnostics (spec/scene3d.md §5.5, §6.3.1)

/** A node counts as touching the ground when its lowest point is within this of the sample's lowest geometry. */
export const SCENE3D_GROUND_CONTACT_EPS = 0.02;
/** Contact-point drift (scene units, in XZ) above this while a node stays on the ground is reported as foot sliding. */
export const SCENE3D_FOOT_SLIDE_TOLERANCE = 0.02;
/** A rotation channel varying by more than this (radians) across samples means the node is animated to turn. */
export const SCENE3D_ROTATION_VARIES = 0.02;
/** A rotation center within this share of its subtree's largest extent from the subtree's center is "at the center". */
export const SCENE3D_PIVOT_CENTER_SHARE = 0.15;
/** Bounds closer than this share of the larger extent count as touching (pivot check). */
export const SCENE3D_TOUCH_SHARE = 0.02;
/** A geometry node separated from all others in its root by more than this share of the root's size floats. */
export const SCENE3D_FLOATING_SHARE = 0.02;
/** An `attachTo` part may sit this share of its own size off its target's surface before it counts as detached. */
export const SCENE3D_ATTACH_SHARE = 0.05;
/** Smallest attach tolerance (scene units), so tiny parts aren't held to sub-pixel contact. */
export const SCENE3D_ATTACH_EPS = 0.005;
/** Most vertices sampled per mesh when measuring bounds. */
const MOTION_BOUNDS_SAMPLES = 160;

/** One pose to measure, labeled for messages. Samples with the same `sequence` are consecutive frames of one clip. */
export interface Scene3DMotionSample {
  label: string;
  pose: Scene3DEvaluatedPose;
  sequence?: string;
}

interface MotionBox {
  min: Vec3;
  max: Vec3;
}

const boxUnion = (a: MotionBox | undefined, b: MotionBox): MotionBox =>
  a
    ? {
        min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
        max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
      }
    : { min: [...b.min], max: [...b.max] };
const boxCenter = (b: MotionBox): Vec3 => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
const boxExtent = (b: MotionBox): number => Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
/** Euclidean gap between two boxes (0 when they overlap or touch). */
const boxGap = (a: MotionBox, b: MotionBox): number => {
  let sq = 0;
  for (let i = 0; i < 3; i++) {
    const d = Math.max(0, a.min[i]! - b.max[i]!, b.min[i]! - a.max[i]!);
    sq += d * d;
  }
  return Math.sqrt(sq);
};
const clampToBox = (p: Vec3, b: MotionBox): Vec3 => [
  Math.min(b.max[0], Math.max(b.min[0], p[0])),
  Math.min(b.max[1], Math.max(b.min[1], p[1])),
  Math.min(b.max[2], Math.max(b.min[2], p[2])),
];
const isGeometryNode = (n: Scene3DNode): boolean => n.type !== "group" && n.type !== "joint" && n.type !== "sparkle";
const rnd = (n: number, d = 3) => Number(n.toFixed(d)) || 0;
const fmtVec = (v: Vec3) => `[${v.map((x) => rnd(x)).join(", ")}]`;

/** Local point of an affine world matrix that lands on world point `p`. */
function affineInversePoint(m: RigMat4, p: Vec3): Vec3 {
  const a = m[0]!, b = m[4]!, c = m[8]!, d = m[1]!, e = m[5]!, f = m[9]!, g = m[2]!, h = m[6]!, i = m[10]!;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return [0, 0, 0];
  const x = p[0] - m[12]!, y = p[1] - m[13]!, z = p[2] - m[14]!;
  return [
    ((e * i - f * h) * x + (c * h - b * i) * y + (b * f - c * e) * z) / det,
    ((f * g - d * i) * x + (a * i - c * g) * y + (c * d - a * f) * z) / det,
    ((d * h - e * g) * x + (b * g - a * h) * y + (a * e - b * d) * z) / det,
  ];
}

/** World bounds of every visible geometry node at a (rig-solved) pose, with skinning, waves and morphs applied. */
function motionBounds(
  scene: Scene3D,
  pose: Scene3DEvaluatedPose,
): { boxes: Map<string, MotionBox>; points: Map<string, Vec3[]>; worlds: Map<string, RigMat4> } {
  const worlds = scene3DWorldMatrices(scene, pose.nodes);
  const boxes = new Map<string, MotionBox>();
  // The sampled world vertices of each node, in the same order at every pose of a fixed topology.
  const pointsByNode = new Map<string, Vec3[]>();
  const walk = (list: Scene3DNode[], parentVisible: boolean) => {
    for (const node of list) {
      const t = pose.nodes[node.name] ?? node.base;
      const visible = parentVisible && t.visible;
      if (visible && isGeometryNode(node)) {
        const w = worlds.get(node.name)!;
        let box: MotionBox | undefined;
        const points: Vec3[] = [];
        for (const m of evaluateScene3DNodeMeshes(scene, node, pose)) {
          const count = Math.floor(m.positions.length / 3);
          const step = Math.max(1, Math.floor(count / MOTION_BOUNDS_SAMPLES));
          for (let v = 0; v < count; v += step) {
            const q = xformPoint(w, m.positions[v * 3]!, m.positions[v * 3 + 1]!, m.positions[v * 3 + 2]!);
            points.push(q);
            box = boxUnion(box, { min: q, max: q });
          }
        }
        if (box) {
          boxes.set(node.name, box);
          pointsByNode.set(node.name, points);
        }
      }
      walk(node.children, visible);
    }
  };
  walk(scene.nodes, true);
  return { boxes, points: pointsByNode, worlds };
}

/** World triangles (flat xyz triples) of the visible geometry nodes in `names` at `pose`. */
function motionTriangles(scene: Scene3D, pose: Scene3DEvaluatedPose, names: readonly string[], worlds: Map<string, RigMat4>): Float64Array {
  const out: number[] = [];
  for (const n of names) {
    const node = scene.nodeMap[n]!;
    const w = worlds.get(n)!;
    for (const m of evaluateScene3DNodeMeshes(scene, node, pose)) {
      for (let i = 0; i + 2 < m.indices.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = m.indices[i + k]! * 3;
          const q = xformPoint(w, m.positions[v]!, m.positions[v + 1]!, m.positions[v + 2]!);
          out.push(q[0], q[1], q[2]);
        }
      }
    }
  }
  return Float64Array.from(out);
}

/** Squared distance from `p` to triangle `t[o..o+8]` (closest point by Voronoi region). */
function pointTriangleDistSq(p: Vec3, t: Float64Array, o: number): number {
  const ax = t[o]!, ay = t[o + 1]!, az = t[o + 2]!;
  const abx = t[o + 3]! - ax, aby = t[o + 4]! - ay, abz = t[o + 5]! - az;
  const acx = t[o + 6]! - ax, acy = t[o + 7]! - ay, acz = t[o + 8]! - az;
  const apx = p[0] - ax, apy = p[1] - ay, apz = p[2] - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  let u: number, v: number;
  if (d1 <= 0 && d2 <= 0) { u = 0; v = 0; }
  else {
    const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz;
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz;
    const d5 = abx * cpx + aby * cpy + abz * cpz;
    const d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) { u = 1; v = 0; }
    else if (d6 >= 0 && d5 <= d6) { u = 0; v = 1; }
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) { u = d1 / (d1 - d3); v = 0; }
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) { u = 0; v = d2 / (d2 - d6); }
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); u = 1 - w; v = w; }
    else { const den = 1 / (va + vb + vc); u = vb * den; v = vc * den; }
  }
  const dx = apx - abx * u - acx * v, dy = apy - aby * u - acy * v, dz = apz - abz * u - acz * v;
  return dx * dx + dy * dy + dz * dz;
}

/** Smallest distance from any of `points` to the triangle soup `tris`. */
function pointsToSurfaceDistance(points: readonly Vec3[], tris: Float64Array): number {
  let best = Infinity;
  for (const p of points) {
    for (let o = 0; o + 8 < tris.length; o += 9) {
      const d = pointTriangleDistSq(p, tris, o);
      if (d < best) {
        best = d;
        if (best === 0) return 0;
      }
    }
  }
  return Math.sqrt(best);
}

function subtreeNames(node: Scene3DNode, out: string[] = []): string[] {
  out.push(node.name);
  for (const c of node.children) subtreeNames(c, out);
  return out;
}

/**
 * Rig and motion diagnostics over a set of poses (states' rest poses, frames of a looping clip): each sample is
 * rig-solved without spring state and skinned before it is measured.
 *
 * - `foot_sliding`: a node on the ground whose sole (its vertices within the contact epsilon of its lowest point when it
 *   lands) drifts in XZ while it stays in contact over consecutive samples of a clip.
 * - `pivot_at_center`: a node animated to turn about the middle of its own geometry while that geometry touches its
 *   parent's, e.g. a head turning about its center instead of the neck.
 * - `floating_feature`: a geometry node detached from every other geometry node under the same root.
 * - `detached_feature`: a node with an `attachTo` hint whose geometry (its subtree's) leaves the target's surface (the
 *   target subtree's, less the part's own) in any sample, e.g. a mouth opening growing beside its lip line.
 */
export function analyzeScene3DMotion(scene: Scene3D, samples: readonly Scene3DMotionSample[]): Scene3DDiagnostic[] {
  const diagnostics: Scene3DDiagnostic[] = [];
  if (samples.length === 0) return diagnostics;
  const measured = samples.map((s) => {
    const pose = solveScene3DRig(scene, s.pose);
    return { ...s, pose, ...motionBounds(scene, pose) };
  });

  // foot_sliding: when a node first touches the ground, its sole is the sampled vertices within the contact epsilon of
  // its lowest point. While it stays down, the drift is how far the centroid of those same vertices moves in XZ, so a
  // foot that rolls about a planted joint isn't a slide but one carried along by the body is.
  const slide = new Map<string, { drift: number; label: string }>();
  const streaks = new Map<string, { sequence: string; sole: number[]; count: number; start: [number, number]; index: number }>();
  const centroid = (pts: Vec3[], idx: number[]): [number, number] => {
    let x = 0, z = 0;
    for (const i of idx) {
      x += pts[i]![0];
      z += pts[i]![2];
    }
    return [x / idx.length, z / idx.length];
  };
  measured.forEach((m, index) => {
    let ground = Infinity;
    for (const b of m.boxes.values()) ground = Math.min(ground, b.min[1]);
    for (const [name, b] of m.boxes) {
      const seq = m.sequence ?? `#${index}`;
      const prev = streaks.get(name);
      if (b.min[1] - ground > SCENE3D_GROUND_CONTACT_EPS) {
        streaks.delete(name);
        continue;
      }
      const pts = m.points.get(name)!;
      if (!prev || prev.sequence !== seq || prev.index !== index - 1 || prev.count !== pts.length) {
        const sole: number[] = [];
        pts.forEach((q, i) => {
          if (q[1] - b.min[1] <= SCENE3D_GROUND_CONTACT_EPS) sole.push(i);
        });
        streaks.set(name, { sequence: seq, sole, count: pts.length, start: centroid(pts, sole), index });
        continue;
      }
      prev.index = index;
      const xz = centroid(pts, prev.sole);
      const drift = Math.hypot(xz[0] - prev.start[0], xz[1] - prev.start[1]);
      if (drift > (slide.get(name)?.drift ?? 0)) slide.set(name, { drift, label: m.label });
    }
  });
  for (const [name, { drift, label }] of slide) {
    if (drift <= SCENE3D_FOOT_SLIDE_TOLERANCE) continue;
    diagnostics.push({
      severity: "warning",
      code: "foot_sliding",
      node: name,
      message: `"${name}" touches the ground but slides ${rnd(drift)} units in XZ (by ${label}). Plant it: give it a foot control parented outside the moving body (or \`pin\` the control), and aim a two-bone \`ik\` with a pole at it (spec/scene3d.md §6.3.1).`,
    });
  }

  // pivot_at_center
  const parents = scene3DParents(scene);
  const ref = measured[0]!;
  for (const node of Object.values(scene.nodeMap)) {
    const parent = parents.get(node.name);
    if (!parent) continue;
    let varies = false;
    for (const ch of ["rotateX", "rotateY", "rotateZ"] as const) {
      let lo = Infinity, hi = -Infinity;
      for (const m of measured) {
        const v = (m.pose.nodes[node.name] ?? node.base)[ch];
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      if (hi - lo > SCENE3D_ROTATION_VARIES) varies = true;
    }
    if (!varies) continue;
    const own = new Set(subtreeNames(node));
    let sub: MotionBox | undefined;
    for (const n of own) {
      const b = ref.boxes.get(n);
      if (b) sub = boxUnion(sub, b);
    }
    if (!sub) continue;
    // Geometry the subtree hangs from: the nearest ancestor subtree with geometry outside this node's subtree.
    let host: MotionBox | undefined;
    for (let anc: string | null | undefined = parent; anc && !host; anc = parents.get(anc)) {
      for (const n of subtreeNames(scene.nodeMap[anc]!)) {
        if (own.has(n)) continue;
        const b = ref.boxes.get(n);
        if (b) host = boxUnion(host, b);
      }
    }
    if (!host) continue;
    const extent = boxExtent(sub);
    if (extent <= 1e-6) continue;
    if (boxGap(sub, host) > SCENE3D_TOUCH_SHARE * Math.max(extent, boxExtent(host))) continue;
    const world = ref.worlds.get(node.name)!;
    const head = scene3DNodeHead(node, world);
    const center = boxCenter(sub);
    const off = Math.hypot(head[0] - center[0], head[1] - center[1], head[2] - center[2]);
    if (off > SCENE3D_PIVOT_CENTER_SHARE * extent) continue;
    const suggestWorld = clampToBox(boxCenter(host), sub);
    const suggestLocal = affineInversePoint(world, suggestWorld);
    diagnostics.push({
      severity: "warning",
      code: "pivot_at_center",
      node: node.name,
      message: `"${node.name}" turns about the middle of its geometry (${fmtVec(head)}) instead of where it joins its parent, so it swivels in place. Set \`pivot\` to ${fmtVec(suggestLocal)} (world ${fmtVec(suggestWorld)}), or move the motion to a \`joint\` at that point (spec/scene3d.md §5.5).`,
    });
  }

  // floating_feature
  for (const root of scene.nodes) {
    const names = subtreeNames(root).filter((n) => {
      const node = scene.nodeMap[n]!;
      return ref.boxes.has(n) && !node.conformTo && !node.attachTo;
    });
    if (names.length < 2) continue;
    let all: MotionBox | undefined;
    for (const n of names) all = boxUnion(all, ref.boxes.get(n)!);
    const limit = SCENE3D_FLOATING_SHARE * boxExtent(all!);
    for (const n of names) {
      const b = ref.boxes.get(n)!;
      let nearest = Infinity;
      for (const o of names) if (o !== n) nearest = Math.min(nearest, boxGap(b, ref.boxes.get(o)!));
      if (nearest <= limit) continue;
      diagnostics.push({
        severity: "warning",
        code: "floating_feature",
        node: n,
        message: `"${n}" floats ${rnd(nearest)} units from every other part under "${root.name}" (in ${ref.label}). Move it onto the surface it belongs to (or \`conformTo\` that surface), or parent it to the joint that carries it.`,
      });
    }
  }

  // detached_feature: the closest approach of the part's sampled vertices to the target's triangles, per sample.
  for (const node of Object.values(scene.nodeMap)) {
    const targetName = node.attachTo;
    const target = targetName ? scene.nodeMap[targetName] : undefined;
    if (!target || target === node) continue;
    const own = subtreeNames(node);
    const ownSet = new Set(own);
    const targetNames = subtreeNames(target).filter((n) => !ownSet.has(n) && isGeometryNode(scene.nodeMap[n]!));
    let worst: { gap: number; label: string } | undefined;
    for (const m of measured) {
      const points: Vec3[] = [];
      let box: MotionBox | undefined;
      for (const n of own) {
        const b = m.boxes.get(n);
        if (!b) continue;
        box = boxUnion(box, b);
        points.push(...m.points.get(n)!);
      }
      if (!box || boxExtent(box) < 1e-4) continue; // hidden or collapsed: nothing to see detached
      const visible = targetNames.filter((n) => m.boxes.has(n));
      if (visible.length === 0) continue;
      const tolerance = Math.max(SCENE3D_ATTACH_EPS, SCENE3D_ATTACH_SHARE * boxExtent(box));
      const gap = pointsToSurfaceDistance(points, motionTriangles(scene, m.pose, visible, m.worlds));
      if (gap > tolerance && gap > (worst?.gap ?? 0)) worst = { gap, label: m.label };
    }
    if (!worst) continue;
    diagnostics.push({
      severity: "warning",
      code: "detached_feature",
      node: node.name,
      message: `"${node.name}" should stay on "${target.name}" (\`attachTo\`) but comes ${rnd(worst.gap)} units off it (in ${worst.label}). Grow it from the target instead of beside it: morph one shape from closed to open (a \`tube\` with \`morphTargets\`, or an \`extrude\` whose \`d\` changes) and \`conformTo\` the surface, or parent it to the target and place it on the target's surface (spec/scene3d.md §5.6).`,
    });
  }
  return diagnostics;
}
