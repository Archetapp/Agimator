import { resolveColorRef } from "./component-color.js";
import { evaluateExpression, RESERVED_NAMES } from "./expr.js";
import { parseHexColor } from "./theme.js";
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
  | "torus"
  | "lathe"
  | "extrude"
  | "tube"
  | "sparkle"
  | "mesh"
  | "peelingSheet";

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

export interface RawScene3DMaterial {
  color?: string;
  texture?: string;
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
  wrap?: "clamp" | "repeat";
  doubleSided?: boolean;
  doc?: string;
}

export interface RawScene3DNode {
  name: string;
  type: Scene3DNodeType;
  doc?: string;
  position?: Vec3Expr;
  rotation?: Vec3Expr;
  scale?: Vec3Expr;
  visible?: boolean;
  blendTrack?: string;
  liftTrack?: string;
  width?: ScalarExpr;
  height?: ScalarExpr;
  depth?: ScalarExpr;
  radius?: ScalarExpr;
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
  /** SVG path string (`M`, `L`, `H`, `V`, `C`, `S`, `Q`, `T`, `Z`) for curved `extrude` nodes. */
  d?: string;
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
  visible?: boolean;
}

export interface RawScene3DState {
  doc?: string;
  nodes?: Record<string, RawScene3DNodePose>;
  camera?: {
    position?: Vec3Expr;
    lookAt?: Vec3Expr;
    fov?: ScalarExpr;
  };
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
    };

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
  | "cornerCurl";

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
  minX?: number;
  maxX?: number;
  transitionTo?: string;
  action?: string;
  emit?: string;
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
  camera?: RawScene3DCamera;
  lights?: RawScene3DLight[];
  materials?: Record<string, RawScene3DMaterial>;
  nodes: RawScene3DNode[];
  initialState?: string;
  states?: Record<string, RawScene3DState>;
  transitions?: RawScene3DTransition[];
  constraints?: RawScene3DConstraint[];
  actions?: Record<string, RawScene3DAction>;
  /** Optional looping ambient idle timeline layered on top of resting poses. */
  idle?: RawScene3DIdle;
  interaction?: {
    orbit?: RawScene3DOrbit;
    tap?: RawScene3DTapRule[];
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
  proceduralTexture?: string;
  roughness: number;
  metalness: number;
  emissive: RGBA;
  emissiveIntensity: number;
  opacity: number;
  clearcoat: number;
  iridescence: number;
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
  visible: boolean;
}

export interface Scene3DNode {
  name: string;
  type: Scene3DNodeType;
  base: Scene3DNodeTransform;
  blendTrack: string;
  liftTrack?: string;
  width: number;
  height: number;
  depth: number;
  radius: number;
  tubeRadius: number;
  spineRadius: number;
  outerRadius: number;
  chamferRadius: number;
  segments: number;
  tubeSegments: number;
  flatShading: boolean;
  profile: Vec2[];
  points: Vec2[];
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
}

export interface Scene3DConstraint {
  type: "clamp" | "followMin" | "visibility" | "drive" | "driveCamera";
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
  camera: Scene3DCamera;
  lights: Scene3DLight[];
  materials: Record<string, Scene3DMaterial>;
  nodes: Scene3DNode[];
  nodeMap: Record<string, Scene3DNode>;
  initialState: string;
  states: Record<string, Scene3DStatePose>;
  transitions: RawScene3DTransition[];
  constraints: Scene3DConstraint[];
  actions: Record<string, Scene3DAction>;
  idle?: Scene3DIdle;
  orbit?: Scene3DOrbitConfig;
  tapRules: RawScene3DTapRule[];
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
  cameraPosition: Vec3;
  cameraLookAt: Vec3;
  cameraFov: number;
  peel?: Scene3DPeelState;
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
  "group", "box", "roundedBoard", "plane", "cylinder", "sphere",
  "torus", "lathe", "extrude", "tube", "sparkle", "mesh", "peelingSheet",
]);
const ENVIRONMENTS = new Set<string>(["studio", "warmJewelry", "dramaticDark", "softPastel"]);
const CHANNELS = new Set<string>([
  "translateX", "translateY", "translateZ",
  "rotateX", "rotateY", "rotateZ",
  "scaleX", "scaleY", "scaleZ",
  "peel", "arch", "curl", "cornerCurl",
]);
const CONSTRAINT_TYPES = new Set<string>(["clamp", "followMin", "visibility", "drive", "driveCamera"]);

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const isScalar = (v: unknown): v is ScalarExpr => typeof v === "number" || typeof v === "string";
const isVec2 = (v: unknown): v is Vec2Expr => Array.isArray(v) && v.length === 2 && v.every(isScalar);
const isVec3 = (v: unknown): v is Vec3Expr => Array.isArray(v) && v.length === 3 && v.every(isScalar);

export function checkScene3D(raw: unknown, timelines: Record<string, unknown>, issues: Issue[]): void {
  if (!isObject(raw)) {
    issues.push({ path: "scene3d", message: "Must be an object" });
    return;
  }
  const allowedTop = new Set([
    "doc", "let", "environment", "camera", "lights", "materials", "nodes",
    "initialState", "states", "transitions", "constraints", "actions", "idle", "interaction", "flight", "shadow",
  ]);
  for (const k of Object.keys(raw)) {
    if (!allowedTop.has(k)) issues.push({ path: `scene3d.${k}`, message: `Unknown field "${k}"` });
  }
  if (raw.environment !== undefined && (typeof raw.environment !== "string" || !ENVIRONMENTS.has(raw.environment))) {
    issues.push({ path: "scene3d.environment", message: 'Must be "studio", "warmJewelry", "dramaticDark", or "softPastel"' });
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
        for (const f of ["roughness", "metalness", "emissiveIntensity", "opacity", "clearcoat", "iridescence"] as const) {
          if (mat[f] !== undefined && !isScalar(mat[f])) {
            issues.push({ path: `${p}.${f}`, message: "Must be a number or expression" });
          }
        }
        if (mat.wrap !== undefined && mat.wrap !== "clamp" && mat.wrap !== "repeat") {
          issues.push({ path: `${p}.wrap`, message: 'Must be "clamp" or "repeat"' });
        }
      }
    }
  }

  const nodeNames = new Set<string>();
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
      for (const f of ["position", "rotation", "scale"] as const) {
        if (node[f] !== undefined && !isVec3(node[f])) {
          issues.push({ path: `${p}.${f}`, message: "Must be a 3-element vector" });
        }
      }
      if (node.type === "lathe") {
        if (!Array.isArray(node.profile) || node.profile.length < 2 || !node.profile.every(isVec2)) {
          issues.push({ path: `${p}.profile`, message: "lathe requires profile: [[r, y], ...] with at least 2 points" });
        }
      }
      if (node.type === "extrude") {
        const hasPoints = Array.isArray(node.points) && node.points.length >= 3 && node.points.every(isVec2);
        const hasPath = typeof node.d === "string" && node.d.trim().length > 0;
        if (!hasPoints && !hasPath) {
          issues.push({ path: `${p}.points`, message: "extrude requires points: [[x, y], ...] (>= 3 vertices) or SVG path string `d`" });
        }
      }
      if (node.type === "tube") {
        if (!Array.isArray(node.path) || node.path.length < 2 || !node.path.every(isVec3)) {
          issues.push({ path: `${p}.path`, message: "tube requires path: [[x, y, z], ...] with at least 2 control points" });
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
      if (node.children !== undefined) checkNodes(node.children, `${p}.children`);
    });
  };
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    issues.push({ path: "scene3d.nodes", message: "Needs at least one 3D node" });
  } else {
    checkNodes(raw.nodes, "scene3d.nodes");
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
        if (st.nodes !== undefined) {
          if (!isObject(st.nodes)) issues.push({ path: `${p}.nodes`, message: "Must be an object" });
          else {
            for (const [nName, pose] of Object.entries(st.nodes)) {
              if (!nodeNames.has(nName)) issues.push({ path: `${p}.nodes.${nName}`, message: `No node named "${nName}"` });
              if (!isObject(pose)) { issues.push({ path: `${p}.nodes.${nName}`, message: "Must be an object" }); continue; }
              for (const [ch, val] of Object.entries(pose)) {
                if (ch === "visible") {
                  if (typeof val !== "boolean") issues.push({ path: `${p}.nodes.${nName}.visible`, message: "Must be a boolean" });
                  continue;
                }
                if (!CHANNELS.has(ch)) issues.push({ path: `${p}.nodes.${nName}.${ch}`, message: `Unknown channel "${ch}"` });
                if (!isScalar(val)) issues.push({ path: `${p}.nodes.${nName}.${ch}`, message: "Must be a number or expression" });
              }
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
      }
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

function evalVec3(expr: Vec3Expr | undefined, scope: Record<string, number>, fallback: Vec3): Vec3 {
  if (!expr) return [...fallback];
  return [
    evalScalar(expr[0], scope, fallback[0]),
    evalScalar(expr[1], scope, fallback[1]),
    evalScalar(expr[2], scope, fallback[2]),
  ];
}

export function resolveScene3DColor(
  raw: string | undefined,
  resolveColor?: ColorResolver,
  colorSlots?: Record<string, RGBA>,
): { rgba: RGBA; slot?: string } {
  if (!raw) return { rgba: [1, 1, 1, 1] };
  if (raw.startsWith("slot:")) {
    const slot = raw.slice(5);
    return { rgba: colorSlots?.[slot] ?? [0.11, 0.10, 0.09, 1], slot };
  }
  if (raw.startsWith("token:")) {
    if (resolveColor) {
      const c = resolveColorRef(raw, resolveColor, "scene3d.color");
      return { rgba: [c[0] ?? 1, c[1] ?? 1, c[2] ?? 1, c[3] ?? 1] };
    }
    return { rgba: [1, 1, 1, 1] };
  }
  if (raw.startsWith("#")) {
    return { rgba: parseHexColor(raw) };
  }
  return { rgba: [1, 1, 1, 1] };
}

export function prepareScene3D(
  raw: RawScene3D,
  params: Record<string, number> = {},
  options: {
    resolveColor?: ColorResolver;
    colorSlots?: Record<string, RGBA>;
    defaultParams?: Record<string, { default: number }>;
  } = {},
): Scene3D {
  const scope: Record<string, number> = { unit: 1 };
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
    const c = resolveScene3DColor(m.color, options.resolveColor, options.colorSlots);
    const em = m.emissive ? resolveScene3DColor(m.emissive, options.resolveColor, options.colorSlots).rgba : ([0, 0, 0, 1] as RGBA);
    const textureSlot = m.texture?.startsWith("slot:") ? m.texture.slice(5) : undefined;
    const componentTexture = m.texture?.startsWith("component:") ? m.texture.slice(10) : undefined;
    const proceduralTexture = m.texture?.startsWith("procedural:") ? m.texture.slice(11) : undefined;
    materials[name] = {
      name,
      color: c.rgba,
      ...(c.slot ? { colorSlot: c.slot } : {}),
      ...(textureSlot ? { textureSlot } : {}),
      ...(componentTexture ? { componentTexture } : {}),
      ...(proceduralTexture ? { proceduralTexture } : {}),
      roughness: evalScalar(m.roughness, scope, 0.5),
      metalness: evalScalar(m.metalness, scope, 0),
      emissive: em,
      emissiveIntensity: evalScalar(m.emissiveIntensity, scope, m.emissive ? 1 : 0),
      opacity: Math.max(0, Math.min(1, evalScalar(m.opacity, scope, 1))),
      clearcoat: Math.max(0, Math.min(1, evalScalar(m.clearcoat, scope, 0))),
      iridescence: Math.max(0, Math.min(1, evalScalar(m.iridescence, scope, 0))),
      wrap: m.wrap ?? "clamp",
      doubleSided: m.doubleSided ?? false,
    };
  }

  const nodeMap: Record<string, Scene3DNode> = {};
  const resolveNode = (n: RawScene3DNode): Scene3DNode => {
    const pos = evalVec3(n.position, scope, [0, 0, 0]);
    const rot = evalVec3(n.rotation, scope, [0, 0, 0]);
    const scl = evalVec3(n.scale, scope, [1, 1, 1]);
    const resolved: Scene3DNode = {
      name: n.name,
      type: n.type,
      base: {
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
        visible: n.visible ?? true,
      },
      blendTrack: n.blendTrack ?? "x-pose",
      ...(n.liftTrack ? { liftTrack: n.liftTrack } : {}),
      width: evalScalar(n.width, scope, 1),
      height: evalScalar(n.height, scope, 1),
      depth: evalScalar(n.depth, scope, 1),
      radius: evalScalar(n.radius, scope, 0.5),
      tubeRadius: evalScalar(n.tubeRadius, scope, 0.12),
      spineRadius: evalScalar(n.spineRadius, scope, 0.05),
      outerRadius: evalScalar(n.outerRadius, scope, 0.15),
      chamferRadius: evalScalar(n.chamferRadius, scope, 0),
      segments: Math.max(3, Math.round(evalScalar(
        n.segments,
        scope,
        n.type === "sphere" ? 48 : n.type === "tube" ? 48 : n.type === "torus" || n.type === "lathe" ? 64 : 72,
      ))),
      tubeSegments: Math.max(3, Math.round(evalScalar(n.tubeSegments, scope, n.type === "tube" ? 20 : 28))),
      flatShading: n.flatShading ?? (n.type === "mesh"),
      profile: Array.isArray(n.profile)
        ? n.profile.map((pt) => [evalScalar(pt[0], scope, 0), evalScalar(pt[1], scope, 0)] as Vec2)
        : [],
      points: Array.isArray(n.points) && n.points.length >= 3
        ? n.points.map((pt) => [evalScalar(pt[0], scope, 0), evalScalar(pt[1], scope, 0)] as Vec2)
        : typeof n.d === "string" && n.d.trim().length > 0
          ? parseSvgPathToPolygon(n.d)
          : [],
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
      cols: Math.max(1, Math.round(evalScalar(n.cols, scope, 22))),
      rows: Math.max(1, Math.round(evalScalar(n.rows, scope, 14))),
      maxAngle: evalScalar(n.maxAngle, scope, (140 * Math.PI) / 180),
      curlBoost: evalScalar(n.curlBoost, scope, 0.58),
      materials: n.materials ? [...n.materials] : [],
      children: (n.children ?? []).map(resolveNode),
    };
    nodeMap[resolved.name] = resolved;
    return resolved;
  };
  const nodes = raw.nodes.map(resolveNode);

  const states: Record<string, Scene3DStatePose> = {};
  for (const [sName, st] of Object.entries(raw.states ?? {})) {
    const stateNodes: Record<string, Scene3DNodeTransform> = {};
    for (const [nName, node] of Object.entries(nodeMap)) {
      const ov = st.nodes?.[nName];
      stateNodes[nName] = {
        translateX: evalScalar(ov?.translateX, scope, node.base.translateX),
        translateY: evalScalar(ov?.translateY, scope, node.base.translateY),
        translateZ: evalScalar(ov?.translateZ, scope, node.base.translateZ),
        rotateX: evalScalar(ov?.rotateX, scope, node.base.rotateX),
        rotateY: evalScalar(ov?.rotateY, scope, node.base.rotateY),
        rotateZ: evalScalar(ov?.rotateZ, scope, node.base.rotateZ),
        scaleX: evalScalar(ov?.scaleX, scope, node.base.scaleX),
        scaleY: evalScalar(ov?.scaleY, scope, node.base.scaleY),
        scaleZ: evalScalar(ov?.scaleZ, scope, node.base.scaleZ),
        peel: evalScalar(ov?.peel, scope, node.base.peel),
        arch: evalScalar(ov?.arch, scope, node.base.arch),
        curl: evalScalar(ov?.curl, scope, node.base.curl),
        cornerCurl: evalScalar(ov?.cornerCurl, scope, node.base.cornerCurl),
        peelForward: true,
        visible: ov?.visible ?? node.base.visible,
      };
    }
    states[sName] = {
      nodes: stateNodes,
      cameraPosition: evalVec3(st.camera?.position, scope, camera.position),
      cameraLookAt: evalVec3(st.camera?.lookAt, scope, camera.lookAt),
      cameraFov: evalScalar(st.camera?.fov, scope, camera.fov),
    };
  }
  const initialState = raw.initialState ?? Object.keys(states)[0] ?? "";

  const constraints: Scene3DConstraint[] = (raw.constraints ?? []).map((c) => {
    switch (c.type) {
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

  const actions: Record<string, Scene3DAction> = {};
  for (const [name, a] of Object.entries(raw.actions ?? {})) {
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

  return {
    scope,
    environment: raw.environment ?? "studio",
    camera,
    lights,
    materials,
    nodes,
    nodeMap,
    initialState,
    states,
    transitions: raw.transitions ?? [],
    constraints,
    actions,
    ...(idle ? { idle } : {}),
    ...(orbit ? { orbit } : {}),
    tapRules: raw.interaction?.tap ?? [],
    ...(flight ? { flight } : {}),
    ...(shadow ? { shadow } : {}),
  };
}

function cloneNodes(nodes: Record<string, Scene3DNodeTransform>): Record<string, Scene3DNodeTransform> {
  const out: Record<string, Scene3DNodeTransform> = {};
  for (const [k, v] of Object.entries(nodes)) out[k] = { ...v };
  return out;
}

export function applyScene3DConstraints(scene: Scene3D, pose: Scene3DEvaluatedPose): Scene3DEvaluatedPose {
  for (const c of scene.constraints) {
    if (c.type === "clamp" && c.prop) {
      const target = pose.nodes[c.node];
      if (!target) continue;
      let val = target[c.prop];
      if (c.min !== undefined) val = Math.max(c.min, val);
      if (c.max !== undefined) val = Math.min(c.max, val);
      target[c.prop] = val;
    } else if (c.type === "followMin" && c.prop && c.sourceNode && c.sourceProp) {
      const target = pose.nodes[c.node];
      const source = pose.nodes[c.sourceNode];
      if (!target || !source) continue;
      let val = Math.max(source[c.sourceProp] + (c.offset ?? 0), target[c.prop]);
      if (c.max !== undefined) val = Math.min(c.max, val);
      target[c.prop] = val;
    } else if (c.type === "visibility" && c.sourceNode && c.sourceProp) {
      const target = pose.nodes[c.node];
      const source = pose.nodes[c.sourceNode];
      if (!target || !source) continue;
      const mag = Math.abs(source[c.sourceProp]);
      if (c.absGreaterThan !== undefined) target.visible = mag >= c.absGreaterThan;
      else if (c.absLessThan !== undefined) target.visible = mag <= c.absLessThan;
    } else if (c.type === "drive" && c.prop && c.sourceNode && c.sourceProp && c.inputAbsMax) {
      const target = pose.nodes[c.node];
      const source = pose.nodes[c.sourceNode];
      if (!target || !source) continue;
      const ratio = Math.min(1, Math.max(0, Math.abs(source[c.sourceProp]) / c.inputAbsMax));
      target[c.prop] = (c.from ?? 0) + ((c.to ?? 0) - (c.from ?? 0)) * ratio;
    } else if (c.type === "driveCamera" && c.sourceNode && c.sourceProp && c.inputAbsMax && c.fromPosition && c.toPosition) {
      const source = pose.nodes[c.sourceNode];
      if (!source) continue;
      const ratio = Math.min(1, Math.max(0, Math.abs(source[c.sourceProp]) / c.inputAbsMax));
      pose.cameraPosition = [
        c.fromPosition[0] + (c.toPosition[0] - c.fromPosition[0]) * ratio,
        c.fromPosition[1] + (c.toPosition[1] - c.fromPosition[1]) * ratio,
        c.fromPosition[2] + (c.toPosition[2] - c.fromPosition[2]) * ratio,
      ];
    }
  }
  return pose;
}

export function evaluateScene3DState(
  scene: Scene3D,
  stateName: string,
  orbit: { yaw?: number; pitch?: number } = {},
): Scene3DEvaluatedPose {
  const st = scene.states[stateName];
  const nodes: Record<string, Scene3DNodeTransform> = {};
  if (st) {
    for (const [k, v] of Object.entries(st.nodes)) nodes[k] = { ...v };
  } else {
    for (const [k, n] of Object.entries(scene.nodeMap)) nodes[k] = { ...n.base };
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
    nodes[name] = {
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
      visible: e.visible,
    };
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
  };
  return applyScene3DConstraints(scene, pose);
}

/** Applies any node-targeted delta tracks from a sampled timeline frame onto a cloned node transform map. */
export function applyScene3DTimelineFrame(
  nodes: Record<string, Scene3DNodeTransform>,
  frame: Frame,
): void {
  for (const [targetName, props] of Object.entries(frame)) {
    const node = nodes[targetName];
    if (!node || !props) continue;
    for (const [prop, rawVal] of Object.entries(props)) {
      if (typeof rawVal !== "number") continue;
      if (prop === "translateX" || prop === "x-translateX") node.translateX += rawVal;
      else if (prop === "translateY" || prop === "x-translateY") node.translateY += rawVal;
      else if (prop === "x-translateZ") node.translateZ += rawVal;
      else if (prop === "rotateX" || prop === "x-rotateX") node.rotateX += rawVal;
      else if (prop === "rotateY" || prop === "x-rotateY") node.rotateY += rawVal;
      else if (prop === "rotate" || prop === "x-rotateZ") node.rotateZ += rawVal;
      else if (prop === "scale" || prop === "x-scale") {
        node.scaleX *= rawVal;
        node.scaleY *= rawVal;
        node.scaleZ *= rawVal;
      } else if (prop === "scaleX" || prop === "x-scaleX") node.scaleX *= rawVal;
      else if (prop === "scaleY" || prop === "x-scaleY") node.scaleY *= rawVal;
      else if (prop === "x-scaleZ") node.scaleZ *= rawVal;
      else if (prop === "x-peel") node.peel += rawVal;
      else if (prop === "x-arch") node.arch += rawVal;
      else if (prop === "x-curl") node.curl += rawVal;
      else if (prop === "x-cornerCurl") node.cornerCurl += rawVal;
    }
  }
}

/** Evaluates a looping `idle` timeline frame layered on top of a resting pose. */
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
  };
  return applyScene3DConstraints(scene, pose);
}

export function matchScene3DTap(
  scene: Scene3D,
  currentState: string,
  normalizedX: number,
): RawScene3DTapRule | undefined {
  for (const rule of scene.tapRules) {
    if (rule.whenState && !rule.whenState.includes(currentState)) continue;
    if (rule.minX !== undefined && normalizedX < rule.minX) continue;
    if (rule.maxX !== undefined && normalizedX >= rule.maxX) continue;
    return rule;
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
      if (cross(a, b, c) <= 1e-9) continue;
      let hasInside = false;
      for (let j = 0; j < len; j++) {
        const idx = active[j]!;
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        if (inTri(pts[idx]!, a, b, c)) {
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
      // Fallback fan for near-degenerate polygons
      for (let i = 1; i + 1 < active.length; i++) out.push(active[0]!, active[i]!, active[i + 1]!);
      return out;
    }
  }
  if (active.length === 3) out.push(active[0]!, active[1]!, active[2]!);
  return out;
}

/**
 * Extrudes any 2D closed polygon (convex or concave) along Z by `depth`, with optional edge bevel (`chamferRadius`).
 * Returns 3 submeshes matching material slots [front, back, side].
 */
export function evaluateExtrudeMesh(
  rawPoints: ReadonlyArray<Vec2>,
  depth: number,
  chamferRadius = 0,
  flatShading = false,
): Scene3DIndexedMesh[] {
  // Filter duplicate consecutive points
  const cleaned: Vec2[] = [];
  for (const pt of rawPoints) {
    const prev = cleaned.at(-1);
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-6) cleaned.push([pt[0], pt[1]]);
  }
  if (cleaned.length >= 2 && Math.hypot(cleaned[0]![0] - cleaned.at(-1)![0], cleaned[0]![1] - cleaned.at(-1)![1]) <= 1e-6) {
    cleaned.pop();
  }
  if (cleaned.length < 3) return [];

  // Ensure CCW winding
  let area2 = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const a = cleaned[i]!, b = cleaned[(i + 1) % cleaned.length]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  const poly: Vec2[] = area2 < 0 ? [...cleaned].reverse() : cleaned;
  const n = poly.length;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let minEdge = Infinity;
  for (let i = 0; i < n; i++) {
    const [x, y] = poly[i]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    const next = poly[(i + 1) % n]!;
    const eLen = Math.hypot(next[0] - x, next[1] - y);
    if (eLen < minEdge) minEdge = eLen;
  }
  const spanX = Math.max(maxX - minX, 1e-5);
  const spanY = Math.max(maxY - minY, 1e-5);
  const hd = Math.max(depth, 0.002) * 0.5;
  const bevel = Math.max(0, Math.min(chamferRadius, hd * 0.85, minEdge * 0.35));

  // Compute clamped miter inward offset vectors for beveled rings
  const miter: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = poly[(i + n - 1) % n]!;
    const curr = poly[i]!;
    const next = poly[(i + 1) % n]!;
    const e0x = curr[0] - prev[0], e0y = curr[1] - prev[1];
    const l0 = Math.hypot(e0x, e0y) || 1;
    const e1x = next[0] - curr[0], e1y = next[1] - curr[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    // Outward 2D normal for CCW edge (ex, ey) is (ey, -ex), so inward is (-ey, ex)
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

  const insetPoly = (amount: number): Vec2[] =>
    amount <= 1e-7 ? poly : poly.map(([x, y], i) => [x + miter[i]![0] * amount, y + miter[i]![1] * amount] as Vec2);

  const capPoly = insetPoly(bevel);
  const capTris = triangulatePolygon2D(capPoly);

  // Front cap (slot 0)
  const fPos: number[] = [], fNorm: number[] = [], fUv: number[] = [], fIdx: number[] = [];
  // Back cap (slot 1)
  const bPos: number[] = [], bNorm: number[] = [], bUv: number[] = [], bIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y] = capPoly[i]!;
    const u = (x - minX) / spanX;
    const v = 1 - (y - minY) / spanY;
    fPos.push(x, y, hd); fNorm.push(0, 0, 1); fUv.push(u, v);
    bPos.push(x, y, -hd); bNorm.push(0, 0, -1); bUv.push(1 - u, v);
  }
  for (let k = 0; k + 2 < capTris.length; k += 3) {
    const a = capTris[k]!, b = capTris[k + 1]!, c = capTris[k + 2]!;
    fIdx.push(a, b, c);
    bIdx.push(a, c, b);
  }

  // Side extrusion + optional bevel bands (slot 2)
  const bevelSteps = bevel > 1e-6 ? (flatShading ? 1 : 3) : 0;
  // Build Z-ordered rings from front (+hd) to back (-hd): [insetAmount, z, radialWeight, zWeight]
  const rings: Array<{ pts: Vec2[]; z: number; nr: number; nz: number }> = [];
  if (bevelSteps > 0) {
    for (let s = 0; s <= bevelSteps; s++) {
      const a = (s / bevelSteps) * (Math.PI * 0.5); // 0 = front cap edge, pi/2 = outer wall
      const inset = bevel * (1 - Math.sin(a));
      const z = (hd - bevel) + bevel * Math.cos(a);
      rings.push({ pts: insetPoly(inset), z, nr: Math.sin(a), nz: Math.cos(a) });
    }
    for (let s = 0; s <= bevelSteps; s++) {
      const a = (s / bevelSteps) * (Math.PI * 0.5); // 0 = outer wall, pi/2 = back cap edge
      const inset = bevel * (1 - Math.cos(a));
      const z = -(hd - bevel) - bevel * Math.sin(a);
      rings.push({ pts: insetPoly(inset), z, nr: Math.cos(a), nz: -Math.sin(a) });
    }
  } else {
    rings.push({ pts: poly, z: hd, nr: 1, nz: 0 });
    rings.push({ pts: poly, z: -hd, nr: 1, nz: 0 });
  }

  const sPos: number[] = [], sNorm: number[] = [], sUv: number[] = [], sIdx: number[] = [];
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
      const dx = b0[0] - a0[0], dy = b0[1] - a0[1];
      const len = Math.hypot(dx, dy) || 1;
      const ox = dy / len, oy = -dx / len; // outward XY edge normal
      const n0x = ox * r0.nr, n0y = oy * r0.nr, n0z = r0.nz;
      const n1x = ox * r1.nr, n1y = oy * r1.nr, n1z = r1.nz;
      const base = sPos.length / 3;
      const u0 = i / n, u1 = (i + 1) / n;
      sPos.push(a0[0], a0[1], r0.z, b0[0], b0[1], r0.z, b1[0], b1[1], r1.z, a1[0], a1[1], r1.z);
      sNorm.push(n0x, n0y, n0z, n0x, n0y, n0z, n1x, n1y, n1z, n1x, n1y, n1z);
      sUv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      // CCW outward winding for ring going from +Z to -Z along CCW perimeter: (a0, a1, b1), (a0, b1, b0)
      sIdx.push(base, base + 3, base + 2, base, base + 2, base + 1);
    }
  }

  const sideMesh: Scene3DIndexedMesh = { positions: sPos, normals: sNorm, uvs: sUv, indices: sIdx, materialSlot: 2 };
  return [
    { positions: fPos, normals: fNorm, uvs: fUv, indices: fIdx, materialSlot: 0 },
    { positions: bPos, normals: bNorm, uvs: bUv, indices: bIdx, materialSlot: 1 },
    flatShading ? expandFlatTriangles(sideMesh) : sideMesh,
  ];
}

/** Parses an SVG path string (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `Z/z`) into sampled 2D polygon vertices. */
export function parseSvgPathToPolygon(d: string, curveSegments = 12): Vec2[] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
  if (!tokens || tokens.length === 0) return [];

  const pts: Vec2[] = [];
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

  while (i < tokens.length) {
    if (isCmd(tokens[i])) {
      cmd = tokens[i++]!;
    }
    if (!cmd) break;

    if (cmd === "Z" || cmd === "z") {
      cx = sx; cy = sy;
      lastCmd = cmd;
      cmd = "";
      continue;
    }

    if (cmd === "M" || cmd === "m") {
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

    i++;
  }
  return pts;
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
      indices.push(a, b, c, c, b, d);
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

function trsMat4(t: Scene3DNodeTransform): Float64Array {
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
        peel: 0, arch: 0, curl: 0, cornerCurl: 0, visible: true,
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
    const world = mulMat4(parentMat, trsMat4(t));
    const origin = xformPoint(world, 0, 0, 0);

    let triangles = 0;
    const pts: Vec3[] = [];
    let illuminationSamples: number[] = [];

    if (visible) {
      if (node.type === "box" || node.type === "roundedBoard") {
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
      } else if (node.type === "sphere") {
        const lon = Math.max(8, Math.round(node.segments || 48));
        const lat = Math.max(6, Math.round(lon * 0.67));
        triangles = lat * lon * 2;
        const r = node.radius;
        for (const sx of [-r, r]) {
          for (const sy of [-r, r]) {
            for (const sz of [-r, r]) pts.push(xformPoint(world, sx, sy, sz));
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
              ? evaluateExtrudeMesh(node.points, node.depth, node.chamferRadius, node.flatShading)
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
