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

/** Fin geometry for a furry mesh (spec/scene3d.md §4.1, Fur fins): one quad standing on every edge of the mesh. */
export interface Scene3DFurFins {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  tangents: Float32Array;
  /** Per vertex: (unit local edge direction, height in the pile: 0 at the root, 1 at the tip). */
  fin: Float32Array;
  indices: Uint16Array | Uint32Array;
}

/**
 * Builds silhouette fins for a triangle mesh: every edge (welded by position, so UV seams get one fin) becomes a quad
 * of four vertices, two at the root and two at the tip, each copying the position, normal, UV and tangent of the
 * edge's end it stands on. The vertex stage lifts the tips along the bent strands as it lifts shells, and the
 * fragment stage shows a fin only where the skin turns away from the camera. Edges are visited in triangle order,
 * so every runtime builds the same fins.
 */
export function buildScene3DFurFins(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  uvs: ArrayLike<number>,
  tangents: ArrayLike<number>,
  indices: ArrayLike<number>,
): Scene3DFurFins {
  const key = (i: number) => `${Math.round(positions[i * 3]! * 1e5)},${Math.round(positions[i * 3 + 1]! * 1e5)},${Math.round(positions[i * 3 + 2]! * 1e5)}`;
  const seen = new Set<string>();
  const edges: Array<[number, number]> = [];
  for (let t = 0; t + 2 < indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = indices[t + e]!;
      const b = indices[t + ((e + 1) % 3)]!;
      const ka = key(a);
      const kb = key(b);
      if (ka === kb) continue;
      const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (seen.has(id)) continue;
      seen.add(id);
      edges.push([a, b]);
    }
  }
  const n = edges.length * 4;
  const out: Scene3DFurFins = {
    positions: new Float32Array(n * 3),
    normals: new Float32Array(n * 3),
    uvs: new Float32Array(n * 2),
    tangents: new Float32Array(n * 3),
    fin: new Float32Array(n * 4),
    indices: n > 65535 ? new Uint32Array(edges.length * 6) : new Uint16Array(edges.length * 6),
  };
  edges.forEach(([a, b], e) => {
    const dx = positions[b * 3]! - positions[a * 3]!;
    const dy = positions[b * 3 + 1]! - positions[a * 3 + 1]!;
    const dz = positions[b * 3 + 2]! - positions[a * 3 + 2]!;
    const len = Math.hypot(dx, dy, dz) || 1;
    // Root a, root b, tip b, tip a.
    const corners: Array<[number, number]> = [[a, 0], [b, 0], [b, 1], [a, 1]];
    corners.forEach(([src, h], c) => {
      const v = e * 4 + c;
      for (let k = 0; k < 3; k++) {
        out.positions[v * 3 + k] = positions[src * 3 + k]!;
        out.normals[v * 3 + k] = normals[src * 3 + k]!;
        out.tangents[v * 3 + k] = tangents[src * 3 + k] ?? 0;
      }
      out.uvs[v * 2] = uvs[src * 2] ?? 0;
      out.uvs[v * 2 + 1] = uvs[src * 2 + 1] ?? 0;
      out.fin[v * 4] = dx / len;
      out.fin[v * 4 + 1] = dy / len;
      out.fin[v * 4 + 2] = dz / len;
      out.fin[v * 4 + 3] = h;
    });
    const base = e * 4;
    out.indices.set([base, base + 1, base + 2, base, base + 2, base + 3], e * 6);
  });
  return out;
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
