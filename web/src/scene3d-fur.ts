// Fur motion (spec/scene3d.md §4.1, Fur motion): the per-node simulation behind the vertex stage's bent fur shells
// and fins (spec/shaders/scene3d-fur.glsl). Each furry node carries two damped springs, stepped with the exact
// closed-form oscillator `stepSpring`, so the coat moves the same at any frame rate:
//   - a linear one, the bend every strand shares: gravity, the mean wind, and drag from the node's own velocity;
//   - an angular one, the swirl a spinning node gives its strands (a strand rooted at p bends by swirl × p).
// Velocities are measured from the node's world transform between frames, so pose springs, timelines, orbit drags
// and pointer bindings all move the fur. iOS and Android port this file; fixtures/scene3d/furMotion.expected.json
// holds the reference trajectory every port must reproduce.
import { stepSpring, type SpringParams } from "./component-bindings.js";
import type { Vec3 } from "./scene3d.js";

/** A scene's wind (`scene3d.wind`): it bends fur and sends gust ripples across it. */
export interface Scene3DWind {
  /** World direction the wind blows toward (normalized on use; zero means no wind). */
  direction: Vec3;
  /** Mean bend, in pile lengths, the wind gives the softest fur (0 = no wind). */
  strength: number;
  /** In [0, 1]: how much the wind gusts above and below its mean, and how strong the ripples are. */
  gust: number;
}

/** The fur fields of a material that shape its motion. */
export interface Scene3DFurMotionMaterial {
  furStiffness: number;
  furDamping: number;
  furFlow: number;
  furFlowRotation: number;
}

/** The vertex stage's motion uniforms (scene3d-fur.glsl BbaFurMotion), in the node's local space. */
export interface Scene3DFurMotionUniforms {
  /** (bend, flowRotation) */
  bend: [number, number, number, number];
  /** (swirl, flow) */
  swirl: [number, number, number, number];
  /** (gust, phase) */
  wind: [number, number, number, number];
}

/** Fur motion constants, shared by every runtime. */
export const SCENE3D_FUR_MOTION = {
  /** Bend gravity gives the softest fur (stiffness 0); it falls with (1 − stiffness)². */
  gravity: 0.9,
  /** Bend per scene unit per second of the strand roots' speed, for the softest fur; falls to 0.2× when stiff. */
  drag: 0.45,
  /** Spring response (seconds per oscillation) of the softest and the stiffest fur. */
  responseSoft: 0.45,
  responseStiff: 0.15,
  /** Gust ripples: their share of the wind's strength, and how fast their crests travel (radians per second). */
  ripple: 0.5,
  rippleSpeed: 2 * Math.PI * 0.9,
  /** A gap between frames longer than this (seconds) restarts the motion at rest instead of measuring a velocity. */
  maxGap: 0.25,
} as const;

/** Smooth, deterministic gusting in [−1, 1]: three incommensurate sines of the time in seconds. */
export function scene3dWindGust(timeSec: number): number {
  return (Math.sin(1.3 * timeSec) + 0.6 * Math.sin(2.9 * timeSec + 1.7) + 0.3 * Math.sin(6.1 * timeSec + 0.4)) / 1.9;
}

/** Whether a wind moves anything. */
export function scene3dWindActive(wind: Scene3DWind | undefined): boolean {
  return Boolean(wind && wind.strength > 0 && Math.hypot(wind.direction[0], wind.direction[1], wind.direction[2]) > 1e-9);
}

/** The spring every furry node's motion follows, from its stiffness and damping. */
export function scene3dFurSpring(mat: Scene3DFurMotionMaterial): SpringParams {
  const k = clamp01(mat.furStiffness);
  const response = SCENE3D_FUR_MOTION.responseSoft + (SCENE3D_FUR_MOTION.responseStiff - SCENE3D_FUR_MOTION.responseSoft) * k;
  return { omega: (2 * Math.PI) / response, zeta: Math.min(Math.max(mat.furDamping, 0.05), 1.5) };
}

/** Bend (world, pile lengths) gravity and the mean wind give fur at rest at `timeSec`. */
export function scene3dFurRestBend(mat: Scene3DFurMotionMaterial, wind: Scene3DWind | undefined, timeSec: number): Vec3 {
  const k = clamp01(mat.furStiffness);
  const g = SCENE3D_FUR_MOTION.gravity * (1 - k) * (1 - k);
  const out: Vec3 = [0, -g, 0];
  if (scene3dWindActive(wind)) {
    const dir = normalize(wind!.direction);
    const mean = wind!.strength * (1 + clamp01(wind!.gust) * scene3dWindGust(timeSec)) * (1 - 0.6 * k);
    out[0] += dir[0] * mean;
    out[1] += dir[1] * mean;
    out[2] += dir[2] * mean;
  }
  return out;
}

interface SpringVec {
  x: Vec3;
  v: Vec3;
}

interface FurNodeState {
  time: number;
  pos: Vec3;
  /** Rotation part of the world transform, column-major 3×3 (columns normalized). */
  rot: number[];
  lin: SpringVec;
  ang: SpringVec;
  settled: boolean;
  uniforms: Scene3DFurMotionUniforms;
}

/** Fur motion state of every furry node of one renderer (one per `Scene3DWebRenderer`). */
export class Scene3DFurDynamics {
  private readonly states = new Map<string, FurNodeState>();
  private windActive = false;

  /**
   * Steps node `key`'s fur to `timeSec` (once per time: later calls at the same time return the same uniforms) given
   * its column-major world transform, and returns the vertex stage's motion uniforms. With `reduceMotion` the coat
   * only hangs under gravity.
   */
  motion(
    key: string,
    world: ArrayLike<number>,
    mat: Scene3DFurMotionMaterial,
    wind: Scene3DWind | undefined,
    timeSec: number,
    reduceMotion = false,
  ): Scene3DFurMotionUniforms {
    const activeWind = reduceMotion ? undefined : wind;
    if (scene3dWindActive(activeWind)) this.windActive = true;
    const pos: Vec3 = [world[12]!, world[13]!, world[14]!];
    const cols = [0, 4, 8].map((o) => [world[o]!, world[o + 1]!, world[o + 2]!] as Vec3);
    const scale = (Math.hypot(...cols[0]!) + Math.hypot(...cols[1]!) + Math.hypot(...cols[2]!)) / 3 || 1;
    const rot = cols.flatMap((c) => normalize(c));
    const rest = scene3dFurRestBend(mat, activeWind, timeSec);

    let state = this.states.get(key);
    const dt = state ? timeSec - state.time : 0;
    if (!state || dt < 0 || dt > SCENE3D_FUR_MOTION.maxGap || reduceMotion) {
      // Start (or restart) at rest: gravity and the mean wind, no inertia.
      state = {
        time: timeSec,
        pos,
        rot,
        lin: { x: [...rest], v: [0, 0, 0] },
        ang: { x: [0, 0, 0], v: [0, 0, 0] },
        settled: true,
        uniforms: emptyUniforms(),
      };
      this.states.set(key, state);
    } else if (dt > 0) {
      const k = clamp01(mat.furStiffness);
      const drag = SCENE3D_FUR_MOTION.drag * (1 - 0.8 * k);
      const velocity: Vec3 = [(pos[0] - state.pos[0]) / dt, (pos[1] - state.pos[1]) / dt, (pos[2] - state.pos[2]) / dt];
      const spin = rotationVector(rot, state.rot);
      const linTarget: Vec3 = [rest[0] - drag * velocity[0], rest[1] - drag * velocity[1], rest[2] - drag * velocity[2]];
      const angTarget: Vec3 = [-drag * scale * spin[0] / dt, -drag * scale * spin[1] / dt, -drag * scale * spin[2] / dt];
      const spring = scene3dFurSpring(mat);
      const linSettled = stepSpringVec(state.lin, linTarget, spring, dt);
      const angSettled = stepSpringVec(state.ang, angTarget, spring, dt);
      state.settled = linSettled && angSettled && Math.hypot(...velocity) < 1e-6 && Math.hypot(...spin) < 1e-9;
      state.time = timeSec;
      state.pos = pos;
      state.rot = rot;
    } else {
      return state.uniforms;
    }

    // World → local directions: the transpose of the rotation.
    const toLocal = (v: Vec3): Vec3 => [
      rot[0]! * v[0] + rot[1]! * v[1] + rot[2]! * v[2],
      rot[3]! * v[0] + rot[4]! * v[1] + rot[5]! * v[2],
      rot[6]! * v[0] + rot[7]! * v[1] + rot[8]! * v[2],
    ];
    const bend = toLocal(state.lin.x);
    const swirl = toLocal(state.ang.x);
    let gust: Vec3 = [0, 0, 0];
    if (scene3dWindActive(activeWind)) {
      const k = clamp01(mat.furStiffness);
      const amp = activeWind!.strength * clamp01(activeWind!.gust) * SCENE3D_FUR_MOTION.ripple * (1 - 0.6 * k);
      const dir = normalize(activeWind!.direction);
      gust = toLocal([dir[0] * amp, dir[1] * amp, dir[2] * amp]);
    }
    const phase = (timeSec * SCENE3D_FUR_MOTION.rippleSpeed) % (2 * Math.PI);
    state.uniforms = {
      bend: [bend[0], bend[1], bend[2], mat.furFlowRotation],
      swirl: [swirl[0], swirl[1], swirl[2], Math.max(0, mat.furFlow)],
      wind: [gust[0], gust[1], gust[2], phase],
    };
    return state.uniforms;
  }

  /** Whether the fur still moves: a spring hasn't settled or a wind blows. Hosts keep drawing frames while true. */
  get active(): boolean {
    if (this.windActive) return true;
    for (const s of this.states.values()) if (!s.settled) return true;
    return false;
  }

  /** Forgets nodes not stepped since the last call (removed or no longer furry) and clears the wind flag. */
  endFrame(seen: ReadonlySet<string>): void {
    for (const key of this.states.keys()) if (!seen.has(key)) this.states.delete(key);
    this.windActive = false;
  }

  reset(): void {
    this.states.clear();
    this.windActive = false;
  }
}

function emptyUniforms(): Scene3DFurMotionUniforms {
  return { bend: [0, 0, 0, 0], swirl: [0, 0, 0, 0], wind: [0, 0, 0, 0] };
}

function stepSpringVec(s: SpringVec, target: Vec3, spring: SpringParams, dt: number): boolean {
  let settled = true;
  for (let i = 0; i < 3; i++) {
    const r = stepSpring(s.x[i]!, s.v[i]!, target[i]!, spring, dt);
    s.x[i] = r.value;
    s.v[i] = r.velocity;
    settled &&= r.settled;
  }
  return settled;
}

/** World rotation vector (axis × angle) taking orientation `prev` to `next` (column-major 3×3 rotations). */
function rotationVector(next: number[], prev: number[]): Vec3 {
  // R = next · prevᵀ, element (row i, column j) = Σk next[k·3 + i] · prev[k·3 + j].
  const r = (i: number, j: number) => next[i]! * prev[j]! + next[3 + i]! * prev[3 + j]! + next[6 + i]! * prev[6 + j]!;
  const sx = r(2, 1) - r(1, 2);
  const sy = r(0, 2) - r(2, 0);
  const sz = r(1, 0) - r(0, 1);
  const cos = Math.min(1, Math.max(-1, (r(0, 0) + r(1, 1) + r(2, 2) - 1) / 2));
  const angle = Math.acos(cos);
  const sinLen = Math.hypot(sx, sy, sz);
  if (sinLen < 1e-12) return [0, 0, 0];
  const f = angle / sinLen;
  return [sx * f, sy * f, sz * f];
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/** Shells drawn over a furry surface: one per ~1.25 px of projected pile, from 16 up to 32 (every runtime). */
export const SCENE3D_FUR_MIN_SHELLS = 16;
export const SCENE3D_FUR_MAX_SHELLS = 32;

/**
 * Number of fur shells for a pile `pileLength` world units long (the material's fur × the node's world scale), seen
 * from `distance` world units through a camera of vertical field of view `fovDeg` on a viewport `viewportHeight`
 * pixels tall: enough that neighboring shells sit about 1.25 px apart, between the minimum and the maximum.
 */
export function scene3dFurShellCount(pileLength: number, distance: number, fovDeg: number, viewportHeight: number): number {
  const pixels = (pileLength * viewportHeight) / (2 * Math.tan((fovDeg * Math.PI) / 360) * Math.max(distance, 1e-3));
  return Math.min(SCENE3D_FUR_MAX_SHELLS, Math.max(SCENE3D_FUR_MIN_SHELLS, Math.round(pixels / 1.25)));
}

// MARK: - Groom (spec/scene3d.md §4.1, Fur groom)

/**
 * A solid the fur of other nodes stops at (scene3dFurColliders): an ellipsoid (sphere, waveSphere), a box (box,
 * roundedBoard), a y-axis cylinder or a torus around y, in its node's world placement.
 */
export interface Scene3DFurCollider {
  node: string;
  kind: "ellipsoid" | "box" | "cylinder" | "torus";
  /** World → the node's local space (the inverse of its world matrix). */
  inverse: Float64Array;
  /** World length of the node's local x, y and z axes. */
  scale: Vec3;
  /** Local size: ellipsoid radii, box half extents, cylinder (radius, half height, 0), torus (radius, tube radius, 0). */
  size: Vec3;
}

/** Minimal shape of a scene node that scene3dFurColliders reads. */
export interface Scene3DFurColliderNode {
  name: string;
  type: string;
  radius: number;
  radiusXY: number;
  radiusZ: number;
  width: number;
  height: number;
  depth: number;
  tubeRadius: number;
  children: ReadonlyArray<Scene3DFurColliderNode>;
}

/**
 * The solids fur stops at: every sphere, waveSphere, box, roundedBoard, cylinder and torus node, placed by its world
 * matrix (column-major, from scene3dNodeWorldMatrices) in the scene's starting pose. Other shapes are ignored.
 */
export function scene3dFurColliders(
  nodes: ReadonlyArray<Scene3DFurColliderNode>,
  worlds: ReadonlyMap<string, ArrayLike<number>>,
): Scene3DFurCollider[] {
  const out: Scene3DFurCollider[] = [];
  const walk = (node: Scene3DFurColliderNode) => {
    const world = worlds.get(node.name);
    let kind: Scene3DFurCollider["kind"] | null = null;
    let size: Vec3 = [0, 0, 0];
    switch (node.type) {
      case "sphere":
        kind = "ellipsoid";
        size = [node.radius, node.radius, node.radius];
        break;
      case "waveSphere":
        kind = "ellipsoid";
        size = [node.radiusXY, node.radiusXY, node.radiusZ];
        break;
      case "box":
      case "roundedBoard":
        kind = "box";
        size = [node.width * 0.5, node.height * 0.5, node.depth * 0.5];
        break;
      case "cylinder":
        kind = "cylinder";
        size = [node.radius, node.height * 0.5, 0];
        break;
      case "torus":
        kind = "torus";
        size = [node.radius, node.tubeRadius, 0];
        break;
    }
    if (kind && world) {
      const inverse = invertMat4(world);
      if (inverse) {
        out.push({
          node: node.name,
          kind,
          inverse,
          scale: [Math.hypot(world[0]!, world[1]!, world[2]!), Math.hypot(world[4]!, world[5]!, world[6]!), Math.hypot(world[8]!, world[9]!, world[10]!)],
          size,
        });
      }
    }
    for (const child of node.children) walk(child);
  };
  for (const node of nodes) walk(node);
  return out;
}

/**
 * Approximate signed world distance from (x, y, z) to a collider's surface (negative inside): the point is taken
 * into the node's local space, its axes are stretched back to world lengths, and the shape's distance is measured
 * there (exact for boxes, cylinders and tori under uniform scale; Quilez's bound for ellipsoids).
 */
export function scene3dFurColliderDistance(c: Scene3DFurCollider, x: number, y: number, z: number): number {
  const m = c.inverse;
  const lx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) * c.scale[0];
  const ly = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) * c.scale[1];
  const lz = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) * c.scale[2];
  switch (c.kind) {
    case "ellipsoid": {
      const rx = Math.max(c.size[0] * c.scale[0], 1e-9), ry = Math.max(c.size[1] * c.scale[1], 1e-9), rz = Math.max(c.size[2] * c.scale[2], 1e-9);
      const k0 = len3(lx / rx, ly / ry, lz / rz);
      const k1 = len3(lx / (rx * rx), ly / (ry * ry), lz / (rz * rz));
      return k1 > 1e-12 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
    }
    case "box": {
      const qx = Math.abs(lx) - c.size[0] * c.scale[0];
      const qy = Math.abs(ly) - c.size[1] * c.scale[1];
      const qz = Math.abs(lz) - c.size[2] * c.scale[2];
      return len3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);
    }
    case "cylinder": {
      const r = c.size[0] * (c.scale[0] + c.scale[2]) * 0.5;
      const dx = Math.sqrt(lx * lx + lz * lz) - r;
      const dy = Math.abs(ly) - c.size[1] * c.scale[1];
      return len3(Math.max(dx, 0), Math.max(dy, 0), 0) + Math.min(Math.max(dx, dy), 0);
    }
    case "torus": {
      const s = (c.scale[0] + c.scale[1] + c.scale[2]) / 3;
      const ring = Math.sqrt(lx * lx + lz * lz) - c.size[0] * s;
      return Math.sqrt(ring * ring + ly * ly) - c.size[1] * s;
    }
  }
}

/** Length of (x, y, z): Math.hypot without its overflow guard, which the groom's hot loop can't afford. */
function len3(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}

/**
 * A world sphere (center x, y, z, radius) holding a collider's shape, for the groom's broad phase: centered on the
 * node's origin, where every shape is centered, with the radius of its farthest point in world lengths.
 */
export function scene3dFurColliderBound(c: Scene3DFurCollider): [number, number, number, number] {
  const w = invertMat4(c.inverse);
  const [sx, sy, sz] = c.scale;
  let r: number;
  switch (c.kind) {
    case "ellipsoid":
      r = Math.max(c.size[0] * sx, c.size[1] * sy, c.size[2] * sz);
      break;
    case "box":
      r = Math.hypot(c.size[0] * sx, c.size[1] * sy, c.size[2] * sz);
      break;
    case "cylinder":
      r = Math.hypot(c.size[0] * Math.max(sx, sz), c.size[1] * sy);
      break;
    case "torus":
      r = (c.size[0] + c.size[1]) * Math.max(sx, sy, sz);
      break;
  }
  // A singular world (no inverse to undo) never culls.
  return w ? [w[12]!, w[13]!, w[14]!, r] : [0, 0, 0, Infinity];
}

/** Smoothstep on [e0, e1], as GLSL's. */
function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Bakes a furry mesh's groom: per vertex (local comb direction, length scale), from the node's world matrix `world`
 * in the scene's starting pose.
 *   - Comb: world down (0, −1, 0) laid onto the skin's tangent plane, in the node's local space. It is as long as the
 *     slope is steep: 1 on a vertical side, 0 on a top or bottom, where combed fur would have nowhere to lie. The
 *     material's furComb sets how strongly the vertex stage bends strands along it.
 *   - Length: 1, falling smoothly to 0 within `seam` world units of any other collider (scene3dFurColliders), so fur
 *     shortens into the places another piece cuts into the surface instead of poking through it. 0 turns seams off.
 */
export function buildScene3DFurGroom(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  world: ArrayLike<number>,
  colliders: ReadonlyArray<Scene3DFurCollider>,
  self: string,
  seam: number,
  comb = 0,
): Float32Array {
  const n = Math.floor(positions.length / 3);
  const out = new Float32Array(n * 4);
  const inv = invertMat4(world);
  const others = seam > 0 ? colliders.filter((c) => c.node !== self) : [];
  // Broad phase: a collider whose bounding sphere stays more than 2 × seam from a root can neither hold the strand's
  // root, nor be entered within its seam, nor be the nearest piece where the strand crosses into another (that
  // distance is under a step, seam / 8), so leaving it out changes no length; it only skips its distances.
  const bounds = others.map(scene3dFurColliderBound);
  const near: Scene3DFurCollider[] = [];
  for (let i = 0; i < n; i++) {
    const px = positions[i * 3]!, py = positions[i * 3 + 1]!, pz = positions[i * 3 + 2]!;
    const nx = normals[i * 3]!, ny = normals[i * 3 + 1]!, nz = normals[i * 3 + 2]!;
    // World normal: the inverse transpose of the world matrix applied to the local normal.
    let wx = 0, wy = 0, wz = 0;
    if (inv) {
      wx = inv[0]! * nx + inv[1]! * ny + inv[2]! * nz;
      wy = inv[4]! * nx + inv[5]! * ny + inv[6]! * nz;
      wz = inv[8]! * nx + inv[9]! * ny + inv[10]! * nz;
    }
    const wl = Math.hypot(wx, wy, wz);
    let cx = 0, cy = 0, cz = 0;
    if (wl > 1e-12 && inv) {
      wx /= wl; wy /= wl; wz /= wl;
      // Down minus its normal part: the steepest-descent direction on the skin, |c| = sin of the slope.
      const dn = -wy;
      const gx = -wx * dn, gy = -1 - wy * dn, gz = -wz * dn;
      const gl = Math.hypot(gx, gy, gz);
      if (gl > 1e-6) {
        // Into local space, then rescaled to the slope's strength.
        let lx = inv[0]! * gx + inv[4]! * gy + inv[8]! * gz;
        let ly = inv[1]! * gx + inv[5]! * gy + inv[9]! * gz;
        let lz = inv[2]! * gx + inv[6]! * gy + inv[10]! * gz;
        const ll = Math.hypot(lx, ly, lz);
        if (ll > 1e-12) {
          lx /= ll; ly /= ll; lz /= ll;
          cx = lx * gl; cy = ly * gl; cz = lz * gl;
        }
      }
    }
    let len = 1;
    if (others.length > 0) {
      const x = world[0]! * px + world[4]! * py + world[8]! * pz + world[12]!;
      const y = world[1]! * px + world[5]! * py + world[9]! * pz + world[13]!;
      const z = world[2]! * px + world[6]! * py + world[10]! * pz + world[14]!;
      // The strand's groomed direction: the normal leaning down the slope by furComb, as the vertex stage bends it.
      let sx = wx, sy = wy, sz = wz;
      if (comb > 0 && wl > 1e-12 && inv) {
        const dn = -wy;
        sx += -wx * dn * comb; sy += (-1 - wy * dn) * comb; sz += -wz * dn * comb;
        const sl = Math.hypot(sx, sy, sz);
        sx /= sl; sy /= sl; sz /= sl;
      }
      if (wl > 1e-12 && inv) {
        near.length = 0;
        for (let k = 0; k < others.length; k++) {
          const b = bounds[k]!;
          const r = b[3] + 2 * seam;
          const dx = x - b[0], dy = y - b[1], dz = z - b[2];
          if (dx * dx + dy * dy + dz * dz <= r * r) near.push(others[k]!);
        }
        len = near.length > 0 ? scene3dFurFreeLength(near, x, y, z, sx, sy, sz, seam) : 1;
      }
    }
    out[i * 4] = cx;
    out[i * 4 + 1] = cy;
    out[i * 4 + 2] = cz;
    out[i * 4 + 3] = len;
  }
  return out;
}

/** Samples along a strand in {@link scene3dFurFreeLength}. */
export const SCENE3D_FUR_SEAM_STEPS = 8;

/**
 * How much of a strand rooted at world point (x, y, z), growing along unit world direction (nx, ny, nz), stays outside
 * every collider, as a share of `reach` (the seam width): the strand is walked in {@link SCENE3D_FUR_SEAM_STEPS} steps
 * and stops where it first enters another piece (the crossing interpolated linearly), then eased with a smoothstep.
 * A root inside another piece gives 0. Where two pieces meet at a crease (a head on a body) the strands grow away
 * from the other piece and keep their length; where a piece lies over the skin (a patch, a muzzle) they would run
 * into it, and shorten.
 */
export function scene3dFurFreeLength(
  colliders: ReadonlyArray<Scene3DFurCollider>, x: number, y: number, z: number, nx: number, ny: number, nz: number, reach: number,
): number {
  const dist = (px: number, py: number, pz: number) => {
    let d = Infinity;
    for (let k = 0; k < colliders.length; k++) {
      const dk = scene3dFurColliderDistance(colliders[k]!, px, py, pz);
      if (dk < d) d = dk;
    }
    return d;
  };
  let prev = dist(x, y, z);
  if (prev <= 0) return 0;
  for (let i = 1; i <= SCENE3D_FUR_SEAM_STEPS; i++) {
    const s = (i / SCENE3D_FUR_SEAM_STEPS) * reach;
    const d = dist(x + nx * s, y + ny * s, z + nz * s);
    if (d <= 0) {
      const free = (i - 1 + prev / (prev - d)) / SCENE3D_FUR_SEAM_STEPS;
      return smoothstep(0, 1, free);
    }
    prev = d;
  }
  return 1;
}

/** Inverse of a column-major 4×4 matrix, or null when it is singular. */
function invertMat4(m: ArrayLike<number>): Float64Array | null {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!, a03 = m[3]!;
  const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!, a13 = m[7]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!, a23 = m[11]!;
  const a30 = m[12]!, a31 = m[13]!, a32 = m[14]!, a33 = m[15]!;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-18) return null;
  const id = 1 / det;
  const o = new Float64Array(16);
  o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * id;
  o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * id;
  o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * id;
  o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * id;
  o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * id;
  o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * id;
  o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * id;
  o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * id;
  o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * id;
  o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * id;
  o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * id;
  o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * id;
  o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * id;
  o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * id;
  o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * id;
  o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * id;
  return o;
}

// MARK: - Outline strands (spec/scene3d.md §4.1, Fur strands)

/** Ribbon segments per outline strand. */
export const SCENE3D_FUR_STRAND_SEGMENTS = 4;
/** Most outline strands one mesh grows. */
export const SCENE3D_FUR_MAX_STRANDS = 16000;

/** Outline strand geometry: ribbons the vertex stage bends, curls and turns toward the camera. */
export interface Scene3DFurStrands {
  /** Per vertex: the root's local position, normal, UV and tangent (every vertex of a strand shares them). */
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  tangents: Float32Array;
  /** Per vertex: (side −1 or 1, height along the strand 0..1, seed 0..1, length scale). */
  strand: Float32Array;
  /** Per vertex: the root's groom, interpolated like its normal. */
  groom: Float32Array;
  indices: Uint16Array | Uint32Array;
  count: number;
  /** Per strand: the corner vertices (a, b, c) of the triangle its root sits on. */
  rootCorners: Uint32Array;
  /** Per strand: the root's barycentric weights (u, v, w) on those corners. */
  rootWeights: Float32Array;
}

/**
 * A uniform hash of two integers into [0, 1) (murmur3's finalizer over a mix of both), in exact 32-bit integer
 * arithmetic, so every runtime draws the same strands.
 */
export function scene3dFurHash(a: number, b: number): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b + 0x632be5ab) | 0, 0x85ebca77);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * Seeds outline strands over a furry mesh: (density / 3)² strands per local unit², carried from triangle to
 * triangle in index order so small triangles still get their share, at hashed points (scene3dFurHash of the
 * triangle and the strand's index in it). Each strand is a ribbon of SCENE3D_FUR_STRAND_SEGMENTS segments whose
 * vertices all sit at the root; the vertex stage lifts them along the bent strand. Its seed sets its curl phase,
 * and its length scale (0.55 to 1) varies the outline.
 */
export function buildScene3DFurStrands(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  uvs: ArrayLike<number>,
  tangents: ArrayLike<number>,
  indices: ArrayLike<number>,
  density: number,
  groom?: ArrayLike<number>,
): Scene3DFurStrands {
  const rate = (density / 3) * (density / 3);
  type Root = { tri: number; a: number; b: number; c: number; u: number; v: number; w: number; seed: number; length: number };
  const roots: Root[] = [];
  let carry = 0;
  for (let t = 0, tri = 0; t + 2 < indices.length && roots.length < SCENE3D_FUR_MAX_STRANDS; t += 3, tri++) {
    const a = indices[t]!, b = indices[t + 1]!, c = indices[t + 2]!;
    const ex = positions[b * 3]! - positions[a * 3]!, ey = positions[b * 3 + 1]! - positions[a * 3 + 1]!, ez = positions[b * 3 + 2]! - positions[a * 3 + 2]!;
    const fx = positions[c * 3]! - positions[a * 3]!, fy = positions[c * 3 + 1]! - positions[a * 3 + 1]!, fz = positions[c * 3 + 2]! - positions[a * 3 + 2]!;
    const area = 0.5 * Math.hypot(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx);
    carry += area * rate;
    const count = Math.floor(carry);
    carry -= count;
    for (let k = 0; k < count && roots.length < SCENE3D_FUR_MAX_STRANDS; k++) {
      const r1 = Math.sqrt(scene3dFurHash(tri, k * 4));
      const r2 = scene3dFurHash(tri, k * 4 + 1);
      roots.push({
        tri, a, b, c,
        u: 1 - r1, v: r1 * (1 - r2), w: r1 * r2,
        seed: scene3dFurHash(tri, k * 4 + 2),
        length: 0.55 + 0.45 * scene3dFurHash(tri, k * 4 + 3),
      });
    }
  }
  const rows = SCENE3D_FUR_STRAND_SEGMENTS + 1;
  const perStrand = rows * 2;
  const n = roots.length * perStrand;
  const out: Scene3DFurStrands = {
    positions: new Float32Array(n * 3),
    normals: new Float32Array(n * 3),
    uvs: new Float32Array(n * 2),
    tangents: new Float32Array(n * 3),
    strand: new Float32Array(n * 4),
    groom: new Float32Array(n * 4),
    indices: n > 65535 ? new Uint32Array(roots.length * SCENE3D_FUR_STRAND_SEGMENTS * 6) : new Uint16Array(roots.length * SCENE3D_FUR_STRAND_SEGMENTS * 6),
    count: roots.length,
    rootCorners: new Uint32Array(roots.length * 3),
    rootWeights: new Float32Array(roots.length * 3),
  };
  const lerp3 = (src: ArrayLike<number>, r: Root, k: number) =>
    (src[r.a * 3 + k] ?? 0) * r.u + (src[r.b * 3 + k] ?? 0) * r.v + (src[r.c * 3 + k] ?? 0) * r.w;
  roots.forEach((r, s) => {
    out.rootCorners.set([r.a, r.b, r.c], s * 3);
    out.rootWeights.set([r.u, r.v, r.w], s * 3);
    const p: Vec3 = [lerp3(positions, r, 0), lerp3(positions, r, 1), lerp3(positions, r, 2)];
    const nn = normalize([lerp3(normals, r, 0), lerp3(normals, r, 1), lerp3(normals, r, 2)]);
    const tg: Vec3 = [lerp3(tangents, r, 0), lerp3(tangents, r, 1), lerp3(tangents, r, 2)];
    const uv = [
      (uvs[r.a * 2] ?? 0) * r.u + (uvs[r.b * 2] ?? 0) * r.v + (uvs[r.c * 2] ?? 0) * r.w,
      (uvs[r.a * 2 + 1] ?? 0) * r.u + (uvs[r.b * 2 + 1] ?? 0) * r.v + (uvs[r.c * 2 + 1] ?? 0) * r.w,
    ];
    const g = [0, 0, 0, 1];
    if (groom) {
      for (let k = 0; k < 4; k++) g[k] = groom[r.a * 4 + k]! * r.u + groom[r.b * 4 + k]! * r.v + groom[r.c * 4 + k]! * r.w;
    }
    for (let row = 0; row < rows; row++) {
      for (let side = 0; side < 2; side++) {
        const v = s * perStrand + row * 2 + side;
        out.positions.set(p, v * 3);
        out.normals.set(nn, v * 3);
        out.tangents.set(tg, v * 3);
        out.uvs.set(uv, v * 2);
        out.strand.set([side === 0 ? -1 : 1, row / SCENE3D_FUR_STRAND_SEGMENTS, r.seed, r.length], v * 4);
        out.groom.set(g, v * 4);
      }
    }
    for (let seg = 0; seg < SCENE3D_FUR_STRAND_SEGMENTS; seg++) {
      const v0 = s * perStrand + seg * 2;
      out.indices.set([v0, v0 + 1, v0 + 3, v0, v0 + 3, v0 + 2], (s * SCENE3D_FUR_STRAND_SEGMENTS + seg) * 6);
    }
  });
  return out;
}

/**
 * Moves grown outline strands onto a deformed copy of the surface they grew on (same vertices and triangles, such as
 * a skinned mesh in a new pose): each root keeps its triangle and barycentric weights, and takes that triangle's new
 * interpolated position, normal and tangent, and with `groom` its interpolated groom. Writes `strands.positions`,
 * `normals`, `tangents` (and `groom`) in place.
 */
export function updateScene3DFurStrandSurface(
  strands: Scene3DFurStrands,
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  tangents: ArrayLike<number>,
  groom?: ArrayLike<number>,
): void {
  const perStrand = (SCENE3D_FUR_STRAND_SEGMENTS + 1) * 2;
  const { rootCorners: rc, rootWeights: rw } = strands;
  for (let s = 0; s < strands.count; s++) {
    const a = rc[s * 3]!, b = rc[s * 3 + 1]!, c = rc[s * 3 + 2]!;
    const u = rw[s * 3]!, v = rw[s * 3 + 1]!, w = rw[s * 3 + 2]!;
    const lerp = (src: ArrayLike<number>, k: number) => (src[a * 3 + k] ?? 0) * u + (src[b * 3 + k] ?? 0) * v + (src[c * 3 + k] ?? 0) * w;
    const px = lerp(positions, 0), py = lerp(positions, 1), pz = lerp(positions, 2);
    let nx = lerp(normals, 0), ny = lerp(normals, 1), nz = lerp(normals, 2);
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-12) { nx /= nl; ny /= nl; nz /= nl; }
    const tx = lerp(tangents, 0), ty = lerp(tangents, 1), tz = lerp(tangents, 2);
    for (let k = 0, o = s * perStrand * 3; k < perStrand; k++, o += 3) {
      strands.positions[o] = px; strands.positions[o + 1] = py; strands.positions[o + 2] = pz;
      strands.normals[o] = nx; strands.normals[o + 1] = ny; strands.normals[o + 2] = nz;
      strands.tangents[o] = tx; strands.tangents[o + 1] = ty; strands.tangents[o + 2] = tz;
    }
    if (groom) {
      for (let ch = 0; ch < 4; ch++) {
        const g = groom[a * 4 + ch]! * u + groom[b * 4 + ch]! * v + groom[c * 4 + ch]! * w;
        for (let k = 0, o = s * perStrand * 4 + ch; k < perStrand; k++, o += 4) strands.groom[o] = g;
      }
    }
  }
}
