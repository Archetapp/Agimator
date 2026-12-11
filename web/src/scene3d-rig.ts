// Scene3D character rigging (spec/scene3d.md §5.5, §6.3.1): pivots, joint world matrices, linear-blend skinning,
// two-bone IK, world pins and damped-spring secondary motion.
//
// This module is the reference the Swift and Kotlin runtimes port line for line, so it keeps to plain arithmetic in a
// fixed order: column-major 4×4 matrices in Float64Array, quaternions as [x, y, z, w], Euler angles composed as
// R = Rz · Ry · Rx (SceneKit order, the same as every renderer's TRS).

import type {
  Scene3D,
  Scene3DConstraint,
  Scene3DEvaluatedPose,
  Scene3DIndexedMesh,
  Scene3DNode,
  Scene3DNodeTransform,
  Vec3,
} from "./scene3d.js";

export type RigMat4 = Float64Array;
type Quat = [number, number, number, number];

// MARK: - Matrix and quaternion helpers

function mat4Identity(): RigMat4 {
  const m = new Float64Array(16);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
  return m;
}

function mat4Mul(a: RigMat4, b: RigMat4): RigMat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

/** General 4×4 inverse (cofactor expansion); returns identity for a singular matrix. */
function mat4Invert(m: RigMat4): RigMat4 {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!, a03 = m[3]!;
  const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!, a13 = m[7]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!, a23 = m[11]!;
  const a30 = m[12]!, a31 = m[13]!, a32 = m[14]!, a33 = m[15]!;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-12) return mat4Identity();
  const inv = 1 / det;
  const out = new Float64Array(16);
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * inv;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * inv;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * inv;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * inv;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * inv;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * inv;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * inv;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * inv;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * inv;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * inv;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * inv;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * inv;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * inv;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * inv;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * inv;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * inv;
  return out;
}

function xformPoint(m: RigMat4, p: Vec3): Vec3 {
  return [
    m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
    m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
    m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
  ];
}

function xformDir(m: RigMat4, v: Vec3): Vec3 {
  return [
    m[0]! * v[0] + m[4]! * v[1] + m[8]! * v[2],
    m[1]! * v[0] + m[5]! * v[1] + m[9]! * v[2],
    m[2]! * v[0] + m[6]! * v[1] + m[10]! * v[2],
  ];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3): number => Math.sqrt(dot(a, a));
const normalize = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

const quatConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l > 1e-12 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
}

/** Quaternion for R = Rz(rz) · Ry(ry) · Rx(rx). */
function quatFromEuler(rx: number, ry: number, rz: number): Quat {
  const qx: Quat = [Math.sin(rx / 2), 0, 0, Math.cos(rx / 2)];
  const qy: Quat = [0, Math.sin(ry / 2), 0, Math.cos(ry / 2)];
  const qz: Quat = [0, 0, Math.sin(rz / 2), Math.cos(rz / 2)];
  return quatMul(quatMul(qz, qy), qx);
}

/** Row-major 3×3 rotation matrix of a unit quaternion. */
function quatToMat3(q: Quat): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

/** Quaternion of a row-major orthonormal 3×3 rotation matrix (Shepperd's method). */
function quatFromMat3(r: number[]): Quat {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = r as [number, number, number, number, number, number, number, number, number];
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return quatNormalize(q);
}

/** Euler angles (R = Rz · Ry · Rx) of a unit quaternion, each wrapped to the value nearest `near`. */
function eulerFromQuat(q: Quat, near: Vec3): Vec3 {
  const r = quatToMat3(q);
  const r20 = Math.max(-1, Math.min(1, r[6]!));
  let rx: number, ry: number, rz: number;
  ry = -Math.asin(r20);
  if (Math.abs(r20) < 0.999999) {
    rx = Math.atan2(r[7]!, r[8]!);
    rz = Math.atan2(r[3]!, r[0]!);
  } else {
    // Gimbal lock: fold all roll into X.
    rx = Math.atan2(-r[5]!, r[4]!);
    rz = 0;
  }
  const TAU = Math.PI * 2;
  const wrapNear = (a: number, ref: number) => a + Math.round((ref - a) / TAU) * TAU;
  return [wrapNear(rx, near[0]), wrapNear(ry, near[1]), wrapNear(rz, near[2])];
}

/** Shortest-arc rotation taking direction `from` onto direction `to`. */
function quatBetween(from: Vec3, to: Vec3): Quat {
  const a = normalize(from), b = normalize(to);
  const d = dot(a, b);
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) {
    let axis = cross([1, 0, 0], a);
    if (len(axis) < 1e-6) axis = cross([0, 1, 0], a);
    axis = normalize(axis);
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(a, b);
  return quatNormalize([c[0], c[1], c[2], 1 + d]);
}

function quatAngle(q: Quat): number {
  return 2 * Math.acos(Math.min(1, Math.abs(q[3])));
}

/** Scales a rotation's angle by `t` (slerp from identity). */
function quatScaleAngle(q: Quat, t: number): Quat {
  if (t >= 1) return q;
  const half = Math.acos(Math.max(-1, Math.min(1, q[3])));
  const s = Math.sin(half);
  if (s < 1e-9) return [0, 0, 0, 1];
  const nh = half * Math.max(0, t);
  const k = Math.sin(nh) / s;
  return [q[0] * k, q[1] * k, q[2] * k, Math.cos(nh)];
}

/** Rotation part of a matrix's linear 3×3 with per-column scale removed (row-major). */
function mat4RotationRows(m: RigMat4): number[] {
  const c0 = normalize([m[0]!, m[1]!, m[2]!]);
  const c1 = normalize([m[4]!, m[5]!, m[6]!]);
  const c2 = normalize([m[8]!, m[9]!, m[10]!]);
  return [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2]];
}

// MARK: - Local and world matrices (pivot-aware)

/**
 * A node's local matrix: `T(position) · T(pivot) · Rz · Ry · Rx · S · T(-pivot)`. Rotation and scale turn about
 * `pivot`, which a renderer with a plain TRS gets by using `scene3DPivotTranslation` as the translation.
 */
export function scene3DLocalMatrix(node: Scene3DNode | undefined, t: Scene3DNodeTransform): RigMat4 {
  const cx = Math.cos(t.rotateX), sx = Math.sin(t.rotateX);
  const cy = Math.cos(t.rotateY), sy = Math.sin(t.rotateY);
  const cz = Math.cos(t.rotateZ), sz = Math.sin(t.rotateZ);
  const r00 = cz * cy, r01 = cz * sy * sx - sz * cx, r02 = cz * sy * cx + sz * sx;
  const r10 = sz * cy, r11 = sz * sy * sx + cz * cx, r12 = sz * sy * cx - cz * sx;
  const r20 = -sy, r21 = cy * sx, r22 = cy * cx;
  const m = new Float64Array(16);
  m[0] = r00 * t.scaleX; m[1] = r10 * t.scaleX; m[2] = r20 * t.scaleX;
  m[4] = r01 * t.scaleY; m[5] = r11 * t.scaleY; m[6] = r21 * t.scaleY;
  m[8] = r02 * t.scaleZ; m[9] = r12 * t.scaleZ; m[10] = r22 * t.scaleZ;
  const tr = scene3DPivotTranslationFromLinear(node?.pivot, m, t);
  m[12] = tr[0]; m[13] = tr[1]; m[14] = tr[2]; m[15] = 1;
  return m;
}

function scene3DPivotTranslationFromLinear(pivot: Vec3 | undefined, m: RigMat4, t: Scene3DNodeTransform): Vec3 {
  if (!pivot || (pivot[0] === 0 && pivot[1] === 0 && pivot[2] === 0)) return [t.translateX, t.translateY, t.translateZ];
  const [px, py, pz] = pivot;
  return [
    t.translateX + px - (m[0]! * px + m[4]! * py + m[8]! * pz),
    t.translateY + py - (m[1]! * px + m[5]! * py + m[9]! * pz),
    t.translateZ + pz - (m[2]! * px + m[6]! * py + m[10]! * pz),
  ];
}

/** The translation a plain `T · Rz·Ry·Rx · S` must use so the node turns about its `pivot`: `t + p − R·S·p`. */
export function scene3DPivotTranslation(node: Scene3DNode | undefined, t: Scene3DNodeTransform): Vec3 {
  if (!node || (node.pivot[0] === 0 && node.pivot[1] === 0 && node.pivot[2] === 0)) {
    return [t.translateX, t.translateY, t.translateZ];
  }
  return [...scene3DLocalMatrix(node, t).subarray(12, 15)] as Vec3;
}

/** World matrices of every node at `pose` (missing node transforms fall back to the node's bind `base`). */
export function scene3DWorldMatrices(
  scene: Scene3D,
  nodes: Record<string, Scene3DNodeTransform> | null,
): Map<string, RigMat4> {
  const out = new Map<string, RigMat4>();
  const walk = (list: Scene3DNode[], parent: RigMat4) => {
    for (const n of list) {
      const t = (nodes && nodes[n.name]) ?? n.base;
      const w = mat4Mul(parent, scene3DLocalMatrix(n, t));
      out.set(n.name, w);
      walk(n.children, w);
    }
  };
  walk(scene.nodes, mat4Identity());
  return out;
}

const bindCache = new WeakMap<Scene3D, Map<string, RigMat4>>();
/** Bind-pose (rest) world matrices: every node at its declared `base` transform. */
export function scene3DBindMatrices(scene: Scene3D): Map<string, RigMat4> {
  let m = bindCache.get(scene);
  if (!m) {
    m = scene3DWorldMatrices(scene, null);
    bindCache.set(scene, m);
  }
  return m;
}

const parentCache = new WeakMap<Scene3D, Map<string, string | null>>();
/** Parent name of every node (`null` for roots). */
export function scene3DParents(scene: Scene3D): Map<string, string | null> {
  let m = parentCache.get(scene);
  if (!m) {
    const map = new Map<string, string | null>();
    const walk = (list: Scene3DNode[], parent: string | null) => {
      for (const n of list) {
        map.set(n.name, parent);
        walk(n.children, n.name);
      }
    };
    walk(scene.nodes, null);
    m = map;
    parentCache.set(scene, m);
  }
  return m;
}

/** World position of a node's pivot (a joint's head). */
export function scene3DNodeHead(node: Scene3DNode, world: RigMat4): Vec3 {
  return xformPoint(world, node.pivot);
}

/**
 * World position of a joint's tail: the head of its first child `joint`, else `length` along local `+Y` from the
 * pivot, else the head itself (a zero-length bone).
 */
export function scene3DNodeTail(scene: Scene3D, node: Scene3DNode, worlds: Map<string, RigMat4>): Vec3 {
  const world = worlds.get(node.name)!;
  const childJoint = node.children.find((c) => c.type === "joint");
  if (childJoint) return scene3DNodeHead(childJoint, worlds.get(childJoint.name)!);
  if (node.length > 0) return xformPoint(world, [node.pivot[0], node.pivot[1] + node.length, node.pivot[2]]);
  return scene3DNodeHead(node, world);
}

// MARK: - Linear-blend skinning

/** Per-vertex joint influences: `k` slots per vertex, joint indices into `skin.joints` and weights summing to 1. */
export interface Scene3DSkinWeights {
  k: number;
  joints: Int32Array;
  weights: Float64Array;
}

function distanceToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < 1e-12) return len(sub(p, a));
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return len(sub(p, add(a, scale(ab, t))));
}

/** Normalized influences under this share are dropped from auto-weights, so far joints don't drag a surface. */
export const SCENE3D_SKIN_WEIGHT_CUTOFF = 0.01;

/**
 * Keeps the `k` largest weights (earlier joint wins a tie) and renormalizes them to sum to 1; with `cutoff`, then
 * zeroes any share under it and renormalizes again.
 */
function topInfluences(raw: number[], k: number, outJoints: Int32Array, outWeights: Float64Array, offset: number, cutoff = 0): void {
  const order = raw.map((w, j) => j).sort((a, b) => (raw[b]! - raw[a]!) || a - b);
  let sum = 0;
  for (let s = 0; s < k; s++) {
    const j = order[s];
    const w = j !== undefined ? Math.max(0, raw[j]!) : 0;
    outJoints[offset + s] = j ?? 0;
    outWeights[offset + s] = w;
    sum += w;
  }
  if (sum <= 1e-12) {
    for (let s = 0; s < k; s++) outWeights[offset + s] = s === 0 ? 1 : 0;
    outJoints[offset] = 0;
    return;
  }
  for (let s = 0; s < k; s++) outWeights[offset + s] = outWeights[offset + s]! / sum;
  if (cutoff <= 0) return;
  let kept = 0;
  for (let s = 0; s < k; s++) {
    if (outWeights[offset + s]! < cutoff) outWeights[offset + s] = 0;
    kept += outWeights[offset + s]!;
  }
  for (let s = 0; s < k; s++) outWeights[offset + s] = outWeights[offset + s]! / kept;
}

/**
 * Automatic weights from bone proximity (spec/scene3d.md §5.5): each vertex, in bind-pose world space, weighs joint
 * `j` by `1 / max(d_j, 1e-4)^falloff`, where `d_j` is its distance to the joint's bone segment (head → tail), then
 * keeps the `influences` largest, normalizes them, drops any share under `SCENE3D_SKIN_WEIGHT_CUTOFF` and
 * normalizes again.
 */
export function computeScene3DAutoWeights(scene: Scene3D, node: Scene3DNode, positions: ArrayLike<number>): Scene3DSkinWeights {
  const skin = node.skin!;
  const bind = scene3DBindMatrices(scene);
  const nodeBind = bind.get(node.name) ?? mat4Identity();
  const segments: Array<[Vec3, Vec3]> = skin.joints.map((jn) => {
    const j = scene.nodeMap[jn];
    if (!j) return [[0, 0, 0], [0, 0, 0]];
    return [scene3DNodeHead(j, bind.get(jn)!), scene3DNodeTail(scene, j, bind)];
  });
  const k = Math.min(skin.influences, skin.joints.length);
  const count = Math.floor(positions.length / 3);
  const joints = new Int32Array(count * k);
  const weights = new Float64Array(count * k);
  const raw = new Array<number>(skin.joints.length);
  for (let v = 0; v < count; v++) {
    const p = xformPoint(nodeBind, [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!]);
    for (let j = 0; j < segments.length; j++) {
      const d = Math.max(distanceToSegment(p, segments[j]![0], segments[j]![1]), 1e-4);
      raw[j] = 1 / Math.pow(d, skin.falloff);
    }
    topInfluences(raw, k, joints, weights, v * k, SCENE3D_SKIN_WEIGHT_CUTOFF);
  }
  return { k, joints, weights };
}

/**
 * Explicit `mesh` weights: output vertex `i` takes the row of the first source vertex at exactly the same position
 * (flat shading splits one source vertex into several output vertices), else of the nearest source vertex.
 */
function explicitScene3DWeights(node: Scene3DNode, positions: ArrayLike<number>): Scene3DSkinWeights {
  const skin = node.skin!;
  const rows = skin.weights!;
  const k = Math.min(skin.influences, skin.joints.length);
  const count = Math.floor(positions.length / 3);
  const joints = new Int32Array(count * k);
  const weights = new Float64Array(count * k);
  const exact = new Map<string, number>();
  for (let s = node.vertices.length - 1; s >= 0; s--) {
    const q = node.vertices[s]!;
    exact.set(`${q[0]},${q[1]},${q[2]}`, s);
  }
  for (let v = 0; v < count; v++) {
    const p: Vec3 = [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
    let best = exact.get(`${p[0]},${p[1]},${p[2]}`) ?? -1;
    if (best < 0) {
      let bestD = Infinity;
      best = 0;
      for (let s = 0; s < node.vertices.length; s++) {
        const d = len(sub(p, node.vertices[s]!));
        if (d < bestD) { bestD = d; best = s; }
      }
    }
    topInfluences(rows[best] ?? [1], k, joints, weights, v * k);
  }
  return { k, joints, weights };
}

const weightCache = new WeakMap<Scene3DNode, Map<string, Scene3DSkinWeights>>();

/** Skin weights for one submesh, cached per node, material slot and vertex count. */
export function scene3DSkinWeights(
  scene: Scene3D,
  node: Scene3DNode,
  slot: number,
  positions: ArrayLike<number>,
): Scene3DSkinWeights {
  let cache = weightCache.get(node);
  if (!cache) { cache = new Map(); weightCache.set(node, cache); }
  const key = `${slot}:${positions.length}`;
  let w = cache.get(key);
  if (!w) {
    w = node.skin?.weights && node.type === "mesh" ? explicitScene3DWeights(node, positions) : computeScene3DAutoWeights(scene, node, positions);
    cache.set(key, w);
  }
  return w;
}

/**
 * Skin matrices, one per joint: `S_j = M⁻¹ · W_j · B_j⁻¹ · M_bind`, where `M` is the skinned node's world matrix,
 * `W_j` the joint's world matrix at the pose and `B_j` at bind. A vertex `v` of the node lands at `Σ w_j S_j v` in
 * the node's own space, so the surface follows the joints whatever the node's own transform (as in glTF).
 */
export function scene3DSkinMatrices(scene: Scene3D, node: Scene3DNode, worlds: Map<string, RigMat4>): RigMat4[] {
  const bind = scene3DBindMatrices(scene);
  const m = worlds.get(node.name) ?? mat4Identity();
  const mInv = mat4Invert(m);
  const mBind = bind.get(node.name) ?? mat4Identity();
  return node.skin!.joints.map((jn) => {
    const w = worlds.get(jn);
    const b = bind.get(jn);
    if (!w || !b) return mat4Identity();
    return mat4Mul(mat4Mul(mat4Mul(mInv, w), mat4Invert(b)), mBind);
  });
}

/**
 * Deforms a skinned node's meshes to `pose` (which should already be rig-solved): positions by `Σ w_j S_j v`,
 * normals by the weighted cofactor (inverse-transpose) of each `S_j`'s linear part, renormalized.
 * `restPositions` supplies bind-pose vertex positions for weights when the topology matches.
 */
export function skinScene3DMeshes(
  scene: Scene3D,
  node: Scene3DNode,
  pose: Scene3DEvaluatedPose,
  meshes: Scene3DIndexedMesh[],
  restMeshes?: () => Scene3DIndexedMesh[],
): Scene3DIndexedMesh[] {
  if (!node.skin || node.skin.joints.length === 0) return meshes;
  const worlds = scene3DWorldMatrices(scene, pose.nodes);
  const mats = scene3DSkinMatrices(scene, node, worlds);
  const cof = mats.map((s) => {
    // Cofactor matrix of the linear part (det · inverse-transpose), sign-corrected for mirrored joints.
    const a = s[0]!, b = s[4]!, c = s[8]!, d = s[1]!, e = s[5]!, f = s[9]!, g = s[2]!, h = s[6]!, i = s[10]!;
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    const sg = det < 0 ? -1 : 1;
    return [
      sg * (e * i - f * h), sg * (f * g - d * i), sg * (d * h - e * g),
      sg * (c * h - b * i), sg * (a * i - c * g), sg * (b * g - a * h),
      sg * (b * f - c * e), sg * (c * d - a * f), sg * (a * e - b * d),
    ];
  });
  let rest: Scene3DIndexedMesh[] | undefined;
  return meshes.map((mesh, mi) => {
    let source: ArrayLike<number> = mesh.positions;
    if (restMeshes) {
      rest ??= restMeshes();
      const r = rest[mi];
      if (r && r.positions.length === mesh.positions.length) source = r.positions;
    }
    const sw = scene3DSkinWeights(scene, node, mesh.materialSlot * 1000 + mi, source);
    const n = Math.floor(mesh.positions.length / 3);
    const positions = new Array<number>(mesh.positions.length);
    const normals = new Array<number>(mesh.normals.length);
    for (let v = 0; v < n; v++) {
      const px = mesh.positions[v * 3]!, py = mesh.positions[v * 3 + 1]!, pz = mesh.positions[v * 3 + 2]!;
      const nx = mesh.normals[v * 3] ?? 0, ny = mesh.normals[v * 3 + 1] ?? 0, nz = mesh.normals[v * 3 + 2] ?? 0;
      let ox = 0, oy = 0, oz = 0, qx = 0, qy = 0, qz = 0;
      for (let s = 0; s < sw.k; s++) {
        const w = sw.weights[v * sw.k + s]!;
        if (w === 0) continue;
        const j = sw.joints[v * sw.k + s]!;
        const m = mats[j]!;
        ox += w * (m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!);
        oy += w * (m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!);
        oz += w * (m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!);
        const c = cof[j]!;
        qx += w * (c[0]! * nx + c[1]! * ny + c[2]! * nz);
        qy += w * (c[3]! * nx + c[4]! * ny + c[5]! * nz);
        qz += w * (c[6]! * nx + c[7]! * ny + c[8]! * nz);
      }
      positions[v * 3] = ox; positions[v * 3 + 1] = oy; positions[v * 3 + 2] = oz;
      const nl = Math.hypot(qx, qy, qz) || 1;
      normals[v * 3] = qx / nl; normals[v * 3 + 1] = qy / nl; normals[v * 3 + 2] = qz / nl;
    }
    return { ...mesh, positions, normals };
  });
}

// MARK: - Rig constraints (ik, pin, springFollow)

/** Spring particle of one `springFollow` constraint, in world space. */
interface SpringParticle {
  p: Vec3;
  v: Vec3;
}

/** Fixed simulation step for `springFollow` (s): every runtime steps the same, so springs match across platforms. */
export const SCENE3D_SPRING_STEP = 1 / 240;
/** Most substeps one solve runs (0.2 s of simulation); a longer gap drops the rest. */
export const SCENE3D_SPRING_MAX_STEPS = 48;

/**
 * Persistent state of a rig across frames: spring particles and the fixed-step time accumulator. A renderer keeps
 * one; a stateless solve (inspection, raycasts) leaves every spring at rest on its goal.
 */
export class Scene3DRigState {
  springs = new Map<number, SpringParticle>();
  accumulator = 0;
  settled = true;
  private lastTimeSec: number | null = null;

  /** Seconds since the previous call (0 on the first), clamped to `[0, 0.05]`. */
  advance(timeSec: number): number {
    const dt = this.lastTimeSec === null ? 0 : Math.min(0.05, Math.max(0, timeSec - this.lastTimeSec));
    this.lastTimeSec = timeSec;
    return dt;
  }

  reset(): void {
    this.springs.clear();
    this.accumulator = 0;
    this.settled = true;
    this.lastTimeSec = null;
  }
}

function cloneTransforms(nodes: Record<string, Scene3DNodeTransform>): Record<string, Scene3DNodeTransform> {
  const out: Record<string, Scene3DNodeTransform> = {};
  for (const [k, v] of Object.entries(nodes)) out[k] = { ...v };
  return out;
}

/** Rotates node `name` by world-space rotation `q` about its pivot, by rewriting its local Euler angles. */
function rotateNodeWorld(
  scene: Scene3D,
  nodes: Record<string, Scene3DNodeTransform>,
  worlds: Map<string, RigMat4>,
  name: string,
  q: Quat,
): void {
  const node = scene.nodeMap[name];
  if (!node) return;
  const t = nodes[name] ?? (nodes[name] = { ...node.base });
  const parent = scene3DParents(scene).get(name);
  const pw = parent ? worlds.get(parent) : undefined;
  const rp = pw ? quatFromMat3(mat4RotationRows(pw)) : ([0, 0, 0, 1] as Quat);
  const ql = quatFromEuler(t.rotateX, t.rotateY, t.rotateZ);
  const next = quatNormalize(quatMul(quatMul(quatMul(quatConj(rp), q), rp), ql));
  const e = eulerFromQuat(next, [t.rotateX, t.rotateY, t.rotateZ]);
  t.rotateX = e[0]; t.rotateY = e[1]; t.rotateZ = e[2];
}

/** Two-bone analytic IK (spec/scene3d.md §6.3.1). */
function solveTwoBoneIK(
  scene: Scene3D,
  nodes: Record<string, Scene3DNodeTransform>,
  c: Scene3DConstraint,
): void {
  const [upperName, lowerName] = c.chain!;
  const upper = scene.nodeMap[upperName], lower = scene.nodeMap[lowerName], target = scene.nodeMap[c.target!];
  if (!upper || !lower || !target) return;
  let worlds = scene3DWorldMatrices(scene, nodes);
  const a = scene3DNodeHead(upper, worlds.get(upperName)!);
  const b = scene3DNodeHead(lower, worlds.get(lowerName)!);
  const endNode = c.end ? scene.nodeMap[c.end] : undefined;
  const cEnd = endNode ? scene3DNodeHead(endNode, worlds.get(endNode.name)!) : scene3DNodeTail(scene, lower, worlds);
  const tgt = scene3DNodeHead(target, worlds.get(target.name)!);
  const la = len(sub(b, a)), lb = len(sub(cEnd, b));
  if (la < 1e-6 || lb < 1e-6) return;
  const toT = sub(tgt, a);
  const rawDist = len(toT);
  if (rawDist < 1e-6) return;
  const dir = scale(toT, 1 / rawDist);
  const dist = Math.max(Math.abs(la - lb) + 1e-5, Math.min(la + lb - 1e-5, rawDist));
  // The bend direction: toward the pole if any, else toward the current elbow/knee; degenerate falls back to the
  // current chain plane's normal crossed with the reach direction.
  let bend: Vec3 = c.pole && scene.nodeMap[c.pole]
    ? sub(scene3DNodeHead(scene.nodeMap[c.pole]!, worlds.get(c.pole)!), a)
    : sub(b, a);
  bend = sub(bend, scale(dir, dot(bend, dir)));
  if (len(bend) < 1e-6) {
    const planeN = cross(sub(b, a), sub(cEnd, b));
    bend = len(planeN) > 1e-6 ? cross(planeN, dir) : sub(b, a);
    bend = sub(bend, scale(dir, dot(bend, dir)));
    if (len(bend) < 1e-6) return;
  }
  const perp = normalize(bend);
  const cosA = Math.max(-1, Math.min(1, (la * la + dist * dist - lb * lb) / (2 * la * dist)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const bTarget = add(a, add(scale(dir, la * cosA), scale(perp, la * sinA)));
  const cTarget = add(a, scale(dir, dist));
  const w = c.weight ?? 1;

  const q1 = quatScaleAngle(quatBetween(sub(b, a), sub(bTarget, a)), w);
  rotateNodeWorld(scene, nodes, worlds, upperName, q1);
  worlds = scene3DWorldMatrices(scene, nodes);
  const b2 = scene3DNodeHead(lower, worlds.get(lowerName)!);
  const c2 = endNode ? scene3DNodeHead(endNode, worlds.get(endNode.name)!) : scene3DNodeTail(scene, lower, worlds);
  const q2 = quatScaleAngle(quatBetween(sub(c2, b2), sub(cTarget, b2)), w);
  rotateNodeWorld(scene, nodes, worlds, lowerName, q2);
}

/** Holds a node's pivot at a world position (plus its own animated offset) while its parents move. */
function solvePin(scene: Scene3D, nodes: Record<string, Scene3DNodeTransform>, c: Scene3DConstraint): void {
  const node = scene.nodeMap[c.node];
  if (!node) return;
  const t = nodes[c.node] ?? (nodes[c.node] = { ...node.base });
  const worlds = scene3DWorldMatrices(scene, nodes);
  const bind = scene3DBindMatrices(scene);
  const anchor = c.position ?? scene3DNodeHead(node, bind.get(c.node)!);
  const own: Vec3 = [t.translateX - node.base.translateX, t.translateY - node.base.translateY, t.translateZ - node.base.translateZ];
  const desired = add(anchor, own);
  const current = scene3DNodeHead(node, worlds.get(c.node)!);
  const axes = c.axes ?? "xyz";
  const goal: Vec3 = [
    axes.includes("x") ? desired[0] : current[0],
    axes.includes("y") ? desired[1] : current[1],
    axes.includes("z") ? desired[2] : current[2],
  ];
  const parent = scene3DParents(scene).get(c.node);
  const pInv = parent ? mat4Invert(worlds.get(parent)!) : mat4Identity();
  const local = sub(xformPoint(pInv, goal), node.pivot);
  const w = c.weight ?? 1;
  t.translateX += (local[0] - t.translateX) * w;
  t.translateY += (local[1] - t.translateY) * w;
  t.translateZ += (local[2] - t.translateZ) * w;
}

/** Local tip a `springFollow` tracks: `tip`, else the first child joint's head, else `length` (or 0.25) along `+Y`. */
function springTipLocal(node: Scene3DNode, c: Scene3DConstraint): Vec3 {
  if (c.tip) return c.tip;
  const childJoint = node.children.find((ch) => ch.type === "joint");
  if (childJoint) {
    return [
      childJoint.base.translateX + childJoint.pivot[0],
      childJoint.base.translateY + childJoint.pivot[1],
      childJoint.base.translateZ + childJoint.pivot[2],
    ];
  }
  return [node.pivot[0], node.pivot[1] + (node.length > 0 ? node.length : 0.25), node.pivot[2]];
}

function solveSpringFollow(
  scene: Scene3D,
  nodes: Record<string, Scene3DNodeTransform>,
  c: Scene3DConstraint,
  index: number,
  state: Scene3DRigState | undefined,
  steps: number,
): boolean {
  const node = scene.nodeMap[c.node];
  if (!node || !state) return true;
  const worlds = scene3DWorldMatrices(scene, nodes);
  const world = worlds.get(c.node)!;
  const goal = xformPoint(world, springTipLocal(node, c));
  let sp = state.springs.get(index);
  if (!sp) {
    sp = { p: [...goal], v: [0, 0, 0] };
    state.springs.set(index, sp);
  }
  const k = c.stiffness ?? 180, damping = c.damping ?? 12, mass = Math.max(1e-3, c.mass ?? 1);
  for (let s = 0; s < steps; s++) {
    const ax = (k * (goal[0] - sp.p[0]) - damping * sp.v[0]) / mass;
    const ay = (k * (goal[1] - sp.p[1]) - damping * sp.v[1]) / mass;
    const az = (k * (goal[2] - sp.p[2]) - damping * sp.v[2]) / mass;
    sp.v = [sp.v[0] + ax * SCENE3D_SPRING_STEP, sp.v[1] + ay * SCENE3D_SPRING_STEP, sp.v[2] + az * SCENE3D_SPRING_STEP];
    sp.p = [sp.p[0] + sp.v[0] * SCENE3D_SPRING_STEP, sp.p[1] + sp.v[1] * SCENE3D_SPRING_STEP, sp.p[2] + sp.v[2] * SCENE3D_SPRING_STEP];
  }
  const settled = len(sp.v) < 1e-3 && len(sub(sp.p, goal)) < 1e-4;
  const w = c.weight ?? 1;
  if (c.mode === "translate") {
    let off = sub(sp.p, goal);
    const maxD = c.maxDistance ?? 0.25;
    const ol = len(off);
    if (ol > maxD) off = scale(off, maxD / ol);
    off = scale(off, w);
    const t = nodes[c.node] ?? (nodes[c.node] = { ...node.base });
    const parent = scene3DParents(scene).get(c.node);
    const local = parent ? xformDir(mat4Invert(worlds.get(parent)!), off) : off;
    t.translateX += local[0]; t.translateY += local[1]; t.translateZ += local[2];
  } else {
    const origin = scene3DNodeHead(node, world);
    let q = quatBetween(sub(goal, origin), sub(sp.p, origin));
    const maxA = c.maxAngle ?? 1;
    const ang = quatAngle(q);
    if (ang > maxA) q = quatScaleAngle(q, maxA / ang);
    rotateNodeWorld(scene, nodes, worlds, c.node, quatScaleAngle(q, w));
  }
  return settled;
}

/**
 * Solves the scene's rig constraints (`ik`, `pin`, `springFollow`) in document order on a copy of `pose`. Run it
 * once per rendered frame, after layers, bindings and channel constraints. With `state` and `dt`, springs advance
 * by whole fixed steps of `SCENE3D_SPRING_STEP`; without `state` they rest on their goals.
 */
export function solveScene3DRig(
  scene: Scene3D,
  pose: Scene3DEvaluatedPose,
  options: { state?: Scene3DRigState; dt?: number } = {},
): Scene3DEvaluatedPose {
  if (scene.rigConstraints.length === 0 || pose.rigSolved) return pose;
  const nodes = cloneTransforms(pose.nodes);
  const state = options.state;
  let steps = 0;
  if (state) {
    state.accumulator += Math.max(0, options.dt ?? 0);
    steps = Math.floor(state.accumulator / SCENE3D_SPRING_STEP + 1e-9);
    state.accumulator -= steps * SCENE3D_SPRING_STEP;
    if (steps > SCENE3D_SPRING_MAX_STEPS) {
      steps = SCENE3D_SPRING_MAX_STEPS;
      state.accumulator = 0;
    }
  }
  let settled = true;
  scene.rigConstraints.forEach((c, i) => {
    if (c.type === "ik") solveTwoBoneIK(scene, nodes, c);
    else if (c.type === "pin") solvePin(scene, nodes, c);
    else if (c.type === "springFollow") settled = solveSpringFollow(scene, nodes, c, i, state, steps) && settled;
  });
  if (state) state.settled = settled;
  return { ...pose, nodes, rigSolved: true };
}

/** True when the scene has anything that deforms at render time (rig constraints or skins). */
export function scene3DHasRig(scene: Scene3D): boolean {
  return scene.rigConstraints.length > 0 || Object.values(scene.nodeMap).some((n) => n.skin);
}

/** True when a skinned node's joints (or the node) moved away from bind at this pose; used to skip re-skinning. */
export function scene3DSkinKey(scene: Scene3D, node: Scene3DNode, pose: Scene3DEvaluatedPose): string {
  const worlds = scene3DWorldMatrices(scene, pose.nodes);
  const mats = scene3DSkinMatrices(scene, node, worlds);
  let key = "";
  for (const m of mats) {
    for (let i = 0; i < 16; i++) {
      if (i % 4 === 3) continue;
      key += m[i]!.toFixed(5) + ",";
    }
  }
  return key;
}
