// glTF 2.0 interchange for scene3d (spec/scene3d.md §5.7): reads and writes `.glb`/`.gltf`, imports a glTF scene as
// an `.agim` scene3d document (joints, skinned meshes with sparse weights, morph targets, materials, baked clips),
// exports a scene3d document as a `.glb` (evaluated meshes, skins, morph targets, materials, baked rig animation),
// and retargets a humanoid glTF clip (Mixamo-style names) onto a document's joints.
//
// This is authoring-time tooling: the result of an import is an ordinary document that every runtime already renders,
// so no runtime reads glTF. Everything here works on bytes and plain objects; file access lives in the CLI and MCP.

import {
  checkDocument,
  evaluateScene3DActionFrame,
  evaluateScene3DIdleFrame,
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  prepareScene3D,
  prepareTimeline,
  resolveScene3DActionParams,
  sampleTimeline,
  scene3DBindMatrices,
  scene3DNodeHead,
  scene3DNodeTail,
  scene3DPivotTranslation,
  scene3DSkinWeights,
  scene3DWorldMatrices,
  solveScene3DRig,
  type ColorResolver,
  type Document,
  type RGBA,
  type Scene3D,
  type Scene3DEvaluatedPose,
  type Scene3DNode,
  type Scene3DNodeTransform,
} from "../../web/src/index.js";

// MARK: - Math (column-major 4×4, quaternions [x, y, z, w], Euler R = Rz · Ry · Rx as in scene3d)

type V3 = [number, number, number];
type Q = [number, number, number, number];
type M4 = Float64Array;

const ident = (): M4 => Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function mul(a: M4, b: M4): M4 {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
  return o;
}

function invert(m: M4): M4 {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!, a03 = m[3]!;
  const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!, a13 = m[7]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!, a23 = m[11]!;
  const a30 = m[12]!, a31 = m[13]!, a32 = m[14]!, a33 = m[15]!;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-18) return ident();
  const i = 1 / det;
  return Float64Array.from([
    (a11 * b11 - a12 * b10 + a13 * b09) * i, (a02 * b10 - a01 * b11 - a03 * b09) * i, (a31 * b05 - a32 * b04 + a33 * b03) * i, (a22 * b04 - a21 * b05 - a23 * b03) * i,
    (a12 * b08 - a10 * b11 - a13 * b07) * i, (a00 * b11 - a02 * b08 + a03 * b07) * i, (a32 * b02 - a30 * b05 - a33 * b01) * i, (a20 * b05 - a22 * b02 + a23 * b01) * i,
    (a10 * b10 - a11 * b08 + a13 * b06) * i, (a01 * b08 - a00 * b10 - a03 * b06) * i, (a30 * b04 - a31 * b02 + a33 * b00) * i, (a21 * b02 - a20 * b04 - a23 * b00) * i,
    (a11 * b07 - a10 * b09 - a12 * b06) * i, (a00 * b09 - a01 * b07 + a02 * b06) * i, (a31 * b01 - a30 * b03 - a32 * b00) * i, (a20 * b03 - a21 * b01 + a22 * b00) * i,
  ]);
}

const xp = (m: M4, p: ArrayLike<number>, o = 0): V3 => [
  m[0]! * p[o]! + m[4]! * p[o + 1]! + m[8]! * p[o + 2]! + m[12]!,
  m[1]! * p[o]! + m[5]! * p[o + 1]! + m[9]! * p[o + 2]! + m[13]!,
  m[2]! * p[o]! + m[6]! * p[o + 1]! + m[10]! * p[o + 2]! + m[14]!,
];
const xd = (m: M4, v: ArrayLike<number>): V3 => [
  m[0]! * v[0]! + m[4]! * v[1]! + m[8]! * v[2]!,
  m[1]! * v[0]! + m[5]! * v[1]! + m[9]! * v[2]!,
  m[2]! * v[0]! + m[6]! * v[1]! + m[10]! * v[2]!,
];
const vsub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vlen = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const vnorm = (a: V3): V3 => {
  const l = vlen(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const vcross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vdot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function qmul(a: Q, b: Q): Q {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
const qconj = (q: Q): Q => [-q[0], -q[1], -q[2], q[3]];
function qnorm(q: Q): Q {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l > 1e-12 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
}
function qFromEuler(rx: number, ry: number, rz: number): Q {
  const qx: Q = [Math.sin(rx / 2), 0, 0, Math.cos(rx / 2)];
  const qy: Q = [0, Math.sin(ry / 2), 0, Math.cos(ry / 2)];
  const qz: Q = [0, 0, Math.sin(rz / 2), Math.cos(rz / 2)];
  return qmul(qmul(qz, qy), qx);
}
/** Row-major 3×3. */
function qToRows(q: Q): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}
function qFromRows(r: number[]): Q {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = r as [number, number, number, number, number, number, number, number, number];
  const tr = m00 + m11 + m22;
  let q: Q;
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
  return qnorm(q);
}
function qBetween(from: V3, to: V3): Q {
  const a = vnorm(from), b = vnorm(to);
  const d = vdot(a, b);
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) {
    let axis = vcross([1, 0, 0], a);
    if (vlen(axis) < 1e-6) axis = vcross([0, 1, 0], a);
    axis = vnorm(axis);
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = vcross(a, b);
  return qnorm([c[0], c[1], c[2], 1 + d]);
}
function qSlerp(a: Q, b: Q, t: number): Q {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (d < 0) { d = -d; bb = [-b[0], -b[1], -b[2], -b[3]]; }
  if (d > 0.9995) return qnorm([a[0] + (bb[0] - a[0]) * t, a[1] + (bb[1] - a[1]) * t, a[2] + (bb[2] - a[2]) * t, a[3] + (bb[3] - a[3]) * t]);
  const th = Math.acos(d), s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return [a[0] * wa + bb[0] * wb, a[1] * wa + bb[1] * wb, a[2] * wa + bb[2] * wb, a[3] * wa + bb[3] * wb];
}

const TAU = Math.PI * 2;
const wrapNear = (a: number, ref: number) => a + Math.round((ref - a) / TAU) * TAU;

/** Euler angles (R = Rz · Ry · Rx) of `q`, choosing of the two equivalent solutions the one nearest `near`. */
export function eulerFromQuat(q: Q, near: V3 = [0, 0, 0]): V3 {
  const r = qToRows(qnorm(q));
  const r20 = Math.max(-1, Math.min(1, r[6]!));
  let a: V3;
  if (Math.abs(r20) < 0.999999) {
    a = [Math.atan2(r[7]!, r[8]!), -Math.asin(r20), Math.atan2(r[3]!, r[0]!)];
  } else {
    a = [Math.atan2(-r[5]!, r[4]!), -Math.asin(r20), 0];
  }
  const alt: V3 = [a[0] + Math.PI, Math.PI - a[1], a[2] + Math.PI];
  const fit = (e: V3): V3 => [wrapNear(e[0], near[0]), wrapNear(e[1], near[1]), wrapNear(e[2], near[2])];
  const e1 = fit(a), e2 = fit(alt);
  const dist = (e: V3) => Math.abs(e[0] - near[0]) + Math.abs(e[1] - near[1]) + Math.abs(e[2] - near[2]);
  return dist(e2) < dist(e1) - 1e-9 ? e2 : e1;
}

function trs(t: V3, q: Q, s: V3): M4 {
  const r = qToRows(q);
  return Float64Array.from([
    r[0]! * s[0], r[3]! * s[0], r[6]! * s[0], 0,
    r[1]! * s[1], r[4]! * s[1], r[7]! * s[1], 0,
    r[2]! * s[2], r[5]! * s[2], r[8]! * s[2], 0,
    t[0], t[1], t[2], 1,
  ]);
}

/** Translation, rotation and scale of an affine matrix (a reflection goes into negative X scale); `shear` > 0 when it isn't exactly TRS. */
function decompose(m: M4): { t: V3; q: Q; s: V3; shear: number } {
  const c0: V3 = [m[0]!, m[1]!, m[2]!], c1: V3 = [m[4]!, m[5]!, m[6]!], c2: V3 = [m[8]!, m[9]!, m[10]!];
  let sx = vlen(c0);
  const sy = vlen(c1), sz = vlen(c2);
  const det = vdot(c0, vcross(c1, c2));
  if (det < 0) sx = -sx;
  const n0 = sx !== 0 ? (c0.map((v) => v / sx) as V3) : ([1, 0, 0] as V3);
  const n1 = sy !== 0 ? (c1.map((v) => v / sy) as V3) : ([0, 1, 0] as V3);
  const n2 = sz !== 0 ? (c2.map((v) => v / sz) as V3) : ([0, 0, 1] as V3);
  const shear = Math.abs(vdot(n0, n1)) + Math.abs(vdot(n0, n2)) + Math.abs(vdot(n1, n2));
  const q = qFromRows([n0[0], n1[0], n2[0], n0[1], n1[1], n2[1], n0[2], n1[2], n2[2]]);
  return { t: [m[12]!, m[13]!, m[14]!], q, s: [sx, sy, sz], shear };
}

const rotOf = (m: M4): Q => decompose(m).q;
const r6 = (n: number) => Number(n.toFixed(6)) || 0;

// MARK: - Container (GLB / glTF JSON, accessors)

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

export interface GltfFile {
  json: Json;
  buffers: Uint8Array[];
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/** Reads a `.glb` (binary) or `.gltf` (JSON text or bytes). External buffer URIs are read with `resolveUri`. */
export function readGltf(data: Uint8Array | string, resolveUri?: (uri: string) => Uint8Array): GltfFile {
  let json: Json;
  let glbBin: Uint8Array | undefined;
  if (typeof data !== "string" && data.length >= 12 && new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true) === GLB_MAGIC) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (view.getUint32(4, true) !== 2) throw new Error("Only glTF 2.0 binaries are supported");
    const total = Math.min(view.getUint32(8, true), data.byteLength);
    let offset = 12;
    while (offset + 8 <= total) {
      const len = view.getUint32(offset, true);
      const type = view.getUint32(offset + 4, true);
      const chunk = data.subarray(offset + 8, offset + 8 + len);
      if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(chunk));
      else if (type === CHUNK_BIN && !glbBin) glbBin = chunk;
      offset += 8 + len;
    }
    if (!json) throw new Error("The .glb has no JSON chunk");
  } else {
    json = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
  }
  if (!json.asset || String(json.asset.version ?? "").split(".")[0] !== "2") throw new Error("Not a glTF 2.0 asset (asset.version must be 2.x)");
  for (const ext of (json.extensionsRequired ?? []) as string[]) {
    if (ext === "KHR_draco_mesh_compression" || ext === "EXT_meshopt_compression" || ext === "KHR_mesh_quantization") {
      throw new Error(`The asset requires ${ext}, which this importer can't decode; re-export it without compression`);
    }
  }
  const buffers = ((json.buffers ?? []) as Json[]).map((b, i) => {
    if (b.uri === undefined) {
      if (!glbBin) throw new Error(`buffers[${i}] has no uri and there is no GLB binary chunk`);
      return glbBin;
    }
    const uri = String(b.uri);
    const m = /^data:[^;,]*(;base64)?,(.*)$/s.exec(uri);
    if (m) return m[1] ? Uint8Array.from(Buffer.from(m[2]!, "base64")) : new TextEncoder().encode(decodeURIComponent(m[2]!));
    if (!resolveUri) throw new Error(`buffers[${i}] points at "${uri}"; pass the file so its neighbours can be read`);
    return resolveUri(decodeURIComponent(uri));
  });
  return { json, buffers };
}

/** Writes a `.glb` from a glTF JSON object and its single binary buffer. */
export function writeGlb(json: Json, bin: Uint8Array): Uint8Array {
  const pad = (n: number) => (4 - (n % 4)) % 4;
  const jsonBytes0 = new TextEncoder().encode(JSON.stringify(json));
  const jsonBytes = new Uint8Array(jsonBytes0.length + pad(jsonBytes0.length)).fill(0x20);
  jsonBytes.set(jsonBytes0);
  const binBytes = new Uint8Array(bin.length + pad(bin.length));
  binBytes.set(bin);
  const total = 12 + 8 + jsonBytes.length + (binBytes.length > 0 ? 8 + binBytes.length : 0);
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  v.setUint32(0, GLB_MAGIC, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, total, true);
  v.setUint32(12, jsonBytes.length, true);
  v.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  if (binBytes.length > 0) {
    const o = 20 + jsonBytes.length;
    v.setUint32(o, binBytes.length, true);
    v.setUint32(o + 4, CHUNK_BIN, true);
    out.set(binBytes, o + 8);
  }
  return out;
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

function readComponent(view: DataView, offset: number, type: number, normalized: boolean): number {
  switch (type) {
    case 5120: { const v = view.getInt8(offset); return normalized ? Math.max(v / 127, -1) : v; }
    case 5121: { const v = view.getUint8(offset); return normalized ? v / 255 : v; }
    case 5122: { const v = view.getInt16(offset, true); return normalized ? Math.max(v / 32767, -1) : v; }
    case 5123: { const v = view.getUint16(offset, true); return normalized ? v / 65535 : v; }
    case 5125: return view.getUint32(offset, true);
    case 5126: return view.getFloat32(offset, true);
    default: throw new Error(`Unknown accessor componentType ${type}`);
  }
}

/** An accessor's values, flattened (`count × size`), normalized integers mapped to [0, 1] / [-1, 1]. */
export function readAccessor(file: GltfFile, index: number): { data: Float64Array; count: number; size: number } {
  const acc = file.json.accessors?.[index];
  if (!acc) throw new Error(`No accessor ${index}`);
  const size = COMPONENTS[acc.type as string];
  const cbytes = COMPONENT_BYTES[acc.componentType as number];
  if (!size || !cbytes) throw new Error(`accessors[${index}] has an unknown type`);
  const count = acc.count as number;
  const data = new Float64Array(count * size);
  const normalized = acc.normalized === true;
  const readView = (viewIndex: number, byteOffset: number, n: number, k: number, ctype: number, out: (i: number, c: number, v: number) => void) => {
    const bv = file.json.bufferViews[viewIndex];
    const buf = file.buffers[bv.buffer];
    if (!buf) throw new Error(`bufferViews[${viewIndex}] points at a missing buffer`);
    const view = new DataView(buf.buffer, buf.byteOffset + (bv.byteOffset ?? 0) + byteOffset, (bv.byteLength as number) - byteOffset);
    const elem = k * COMPONENT_BYTES[ctype]!;
    // Matrices pad each column to 4 bytes for byte/short components; the common float case has no padding.
    const stride = bv.byteStride ?? elem;
    for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) out(i, c, readComponent(view, i * stride + c * COMPONENT_BYTES[ctype]!, ctype, normalized));
  };
  if (acc.bufferView !== undefined) readView(acc.bufferView, acc.byteOffset ?? 0, count, size, acc.componentType, (i, c, v) => { data[i * size + c] = v; });
  if (acc.sparse) {
    const sp = acc.sparse;
    const idx: number[] = [];
    readView(sp.indices.bufferView, sp.indices.byteOffset ?? 0, sp.count, 1, sp.indices.componentType, (_i, _c, v) => idx.push(v));
    readView(sp.values.bufferView, sp.values.byteOffset ?? 0, sp.count, size, acc.componentType, (i, c, v) => { data[idx[i]! * size + c] = v; });
  }
  return { data, count, size };
}

// MARK: - Asset model

export interface GltfNodeInfo {
  index: number;
  name: string;
  parent: number | null;
  children: number[];
  t: V3;
  r: Q;
  s: V3;
  mesh?: number;
  skin?: number;
  weights?: number[];
}

export interface GltfChannel {
  node: number;
  path: "translation" | "rotation" | "scale" | "weights";
  input: Float64Array;
  output: Float64Array;
  size: number;
  interpolation: "LINEAR" | "STEP" | "CUBICSPLINE";
}

export interface GltfClip {
  name: string;
  duration: number;
  channels: GltfChannel[];
}

export interface GltfAsset {
  file: GltfFile;
  nodes: GltfNodeInfo[];
  roots: number[];
  clips: GltfClip[];
}

/** Parses a glTF file into nodes (rest TRS, hierarchy) and animation clips. */
export function loadGltfAsset(data: Uint8Array | string, resolveUri?: (uri: string) => Uint8Array): GltfAsset {
  const file = readGltf(data, resolveUri);
  const j = file.json;
  const nodes: GltfNodeInfo[] = ((j.nodes ?? []) as Json[]).map((n, index) => {
    let t: V3 = [0, 0, 0], r: Q = [0, 0, 0, 1], s: V3 = [1, 1, 1];
    if (Array.isArray(n.matrix)) {
      const d = decompose(Float64Array.from(n.matrix as number[]));
      t = d.t; r = d.q; s = d.s;
    } else {
      if (n.translation) t = [...n.translation] as V3;
      if (n.rotation) r = qnorm([...n.rotation] as Q);
      if (n.scale) s = [...n.scale] as V3;
    }
    return {
      index,
      name: typeof n.name === "string" ? n.name : "",
      parent: null,
      children: [...((n.children ?? []) as number[])],
      t, r, s,
      ...(n.mesh !== undefined ? { mesh: n.mesh as number } : {}),
      ...(n.skin !== undefined ? { skin: n.skin as number } : {}),
      ...(Array.isArray(n.weights) ? { weights: [...n.weights] as number[] } : {}),
    };
  });
  for (const n of nodes) for (const c of n.children) if (nodes[c]) nodes[c]!.parent = n.index;
  const sceneIndex = (j.scene ?? 0) as number;
  const sceneRoots = j.scenes?.[sceneIndex]?.nodes as number[] | undefined;
  const roots = sceneRoots ?? nodes.filter((n) => n.parent === null).map((n) => n.index);
  const clips: GltfClip[] = ((j.animations ?? []) as Json[]).map((a, ai) => {
    const channels: GltfChannel[] = [];
    let duration = 0;
    for (const ch of (a.channels ?? []) as Json[]) {
      const target = ch.target ?? {};
      if (target.node === undefined || !["translation", "rotation", "scale", "weights"].includes(target.path)) continue;
      const sampler = a.samplers[ch.sampler];
      const input = readAccessor(file, sampler.input).data;
      const out = readAccessor(file, sampler.output);
      const interpolation = (sampler.interpolation ?? "LINEAR") as GltfChannel["interpolation"];
      const keys = input.length;
      const perKey = interpolation === "CUBICSPLINE" ? out.data.length / keys / 3 : out.data.length / keys;
      channels.push({ node: target.node, path: target.path, input, output: out.data, size: perKey, interpolation });
      if (keys > 0) duration = Math.max(duration, input[keys - 1]!);
    }
    return { name: typeof a.name === "string" && a.name ? a.name : `clip${ai}`, duration, channels };
  });
  return { file, nodes, roots, clips };
}

/** A channel's value at `time` seconds (clamped to its keys). Rotations come back normalized. */
export function sampleChannel(ch: GltfChannel, time: number): number[] {
  const { input, output, size, interpolation } = ch;
  const n = input.length;
  const key = (i: number, part = 1): number[] => {
    const o = interpolation === "CUBICSPLINE" ? (i * 3 + part) * size : i * size;
    return Array.from(output.subarray(o, o + size));
  };
  let out: number[];
  if (n === 0) return [];
  if (time <= input[0]!) out = key(0);
  else if (time >= input[n - 1]!) out = key(n - 1);
  else {
    let i = 0;
    while (i + 1 < n && input[i + 1]! <= time) i++;
    const t0 = input[i]!, t1 = input[i + 1]!, dt = t1 - t0;
    const u = dt > 0 ? (time - t0) / dt : 0;
    if (interpolation === "STEP") out = key(i);
    else if (interpolation === "CUBICSPLINE") {
      const p0 = key(i, 1), m0 = key(i, 2).map((v) => v * dt), p1 = key(i + 1, 1), m1 = key(i + 1, 0).map((v) => v * dt);
      const u2 = u * u, u3 = u2 * u;
      out = p0.map((_, c) => (2 * u3 - 3 * u2 + 1) * p0[c]! + (u3 - 2 * u2 + u) * m0[c]! + (-2 * u3 + 3 * u2) * p1[c]! + (u3 - u2) * m1[c]!);
    } else if (ch.path === "rotation") out = qSlerp(key(i) as Q, key(i + 1) as Q, u);
    else {
      const a = key(i), b = key(i + 1);
      out = a.map((v, c) => v + (b[c]! - v) * u);
    }
  }
  return ch.path === "rotation" ? qnorm(out as Q) : out;
}

/** Local TRS of every node at `time` in `clip` (rest TRS where it isn't animated), plus animated morph weights. */
function poseAt(asset: GltfAsset, clip: GltfClip | undefined, time: number): { t: V3[]; r: Q[]; s: V3[]; weights: Map<number, number[]> } {
  const t = asset.nodes.map((n) => [...n.t] as V3), r = asset.nodes.map((n) => [...n.r] as Q), s = asset.nodes.map((n) => [...n.s] as V3);
  const weights = new Map<number, number[]>();
  for (const ch of clip?.channels ?? []) {
    const v = sampleChannel(ch, time);
    if (ch.path === "translation") t[ch.node] = v as V3;
    else if (ch.path === "rotation") r[ch.node] = v as Q;
    else if (ch.path === "scale") s[ch.node] = v as V3;
    else weights.set(ch.node, v);
  }
  return { t, r, s, weights };
}

function worldsOf(asset: GltfAsset, locals: M4[]): M4[] {
  const out: M4[] = new Array(asset.nodes.length);
  const visit = (i: number, parent: M4 | null) => {
    out[i] = parent ? mul(parent, locals[i]!) : locals[i]!;
    for (const c of asset.nodes[i]!.children) visit(c, out[i]!);
  };
  for (const root of asset.roots) visit(root, null);
  for (let i = 0; i < out.length; i++) if (!out[i]) visit(i, null);
  return out;
}

// MARK: - Names

const IDENT = /^[a-z][A-Za-z0-9]*$/;

/** A camelCase scene3d identifier for a glTF name: `mixamorig:LeftUpLeg` → `leftUpLeg`, `Armature.001` → `armature001`. */
export function gltfIdentifier(name: string, fallback: string): string {
  const stripped = name.replace(/^.*[:|]/, "");
  const parts = stripped.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  let id = parts.map((p, i) => (i === 0 ? p : p[0]!.toUpperCase() + p.slice(1))).join("");
  if (/^[A-Z]+$/.test(id)) id = id.toLowerCase();
  id = id[0]!.toLowerCase() + id.slice(1);
  if (!/^[a-z]/.test(id)) id = `n${id}`;
  return IDENT.test(id) ? id : fallback;
}

class NameSet {
  private used = new Set<string>();
  constructor(reserved: string[] = []) {
    for (const r of reserved) this.used.add(r);
  }
  take(base: string): string {
    let name = base, k = 2;
    while (this.used.has(name)) name = `${base}${k++}`;
    this.used.add(name);
    return name;
  }
}

// MARK: - Color

const encodeSrgb = (c: number) => {
  const v = Math.max(0, Math.min(1, c));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
};
const decodeSrgb = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hex2 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");
/** `#rrggbb` (sRGB) of a linear glTF color factor. */
const linearToHex = (c: ArrayLike<number>) => `#${hex2(encodeSrgb(c[0]!))}${hex2(encodeSrgb(c[1]!))}${hex2(encodeSrgb(c[2]!))}`;
const rgbaToLinear = (c: RGBA): V3 => [decodeSrgb(c[0]), decodeSrgb(c[1]), decodeSrgb(c[2])];

// MARK: - Key reduction

/** Ramer–Douglas–Peucker on one track's per-frame values: the frames to keep so linear interpolation stays within `tol`. */
function reduceKeys(values: number[], tol: number): number[] {
  const n = values.length;
  if (n <= 2) return values.map((_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    let worst = -1, worstErr = tol;
    for (let i = a + 1; i < b; i++) {
      const lerp = values[a]! + ((values[b]! - values[a]!) * (i - a)) / (b - a);
      const err = Math.abs(values[i]! - lerp);
      if (err > worstErr) { worstErr = err; worst = i; }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

/** A timeline track from per-frame values, or nothing when it never leaves `rest`. */
function trackOf(target: string, prop: string, values: number[], tol: number, rest: number): Json | undefined {
  if (values.every((v) => Math.abs(v - rest) <= tol)) return undefined;
  const frames = reduceKeys(values, tol);
  return {
    target,
    prop,
    keys: frames.map((f, i) => (i < frames.length - 1 ? [f, r6(values[f]!), "linear"] : [f, r6(values[f]!)])),
  };
}

// MARK: - Import

export interface GltfImportOptions {
  /** camelCase document name. */
  name: string;
  /** The document's `doc` line. */
  doc?: string;
  /** Frames per second clips are baked at (default 60). */
  fps?: number;
  /** Scale the model uniformly so its bind-pose height is this many scene units (default: keep glTF meters). */
  fitHeight?: number;
  /** Clip whose state starts playing (default: the first clip; `"rest"` for none). */
  play?: string;
}

export interface GltfImportResult {
  raw: Record<string, Json>;
  /** glTF node index → scene3d node name (joints, groups and meshes). */
  names: Record<number, string>;
  /** glTF animation name → timeline name. */
  clips: Record<string, string>;
  warnings: string[];
  stats: { joints: number; meshes: number; vertices: number; triangles: number; materials: number; clips: number };
}

interface PrimitiveGeometry {
  vertices: V3[];
  faces: number[][];
  /** Sparse skin rows: `[jointIndexInSkinList, weight]` pairs per vertex. */
  skinRows?: Array<Array<[number, number]>>;
  morphs: Array<V3[]>;
}

const TRIANGLES = 4, TRIANGLE_STRIP = 5, TRIANGLE_FAN = 6;

function primitiveGeometry(file: GltfFile, prim: Json, pre: M4 | null, warnings: string[], where: string): PrimitiveGeometry | undefined {
  const mode = prim.mode ?? TRIANGLES;
  if (mode !== TRIANGLES && mode !== TRIANGLE_STRIP && mode !== TRIANGLE_FAN) {
    warnings.push(`${where}: skipped a ${["points", "lines", "line loop", "line strip"][mode] ?? `mode ${mode}`} primitive (only triangles import)`);
    return undefined;
  }
  if (prim.attributes?.POSITION === undefined) return undefined;
  const pos = readAccessor(file, prim.attributes.POSITION);
  const nrm = prim.attributes.NORMAL !== undefined ? readAccessor(file, prim.attributes.NORMAL) : undefined;
  const jointSets: Float64Array[] = [], weightSets: Float64Array[] = [];
  for (let k = 0; prim.attributes[`JOINTS_${k}`] !== undefined && prim.attributes[`WEIGHTS_${k}`] !== undefined; k++) {
    jointSets.push(readAccessor(file, prim.attributes[`JOINTS_${k}`]).data);
    weightSets.push(readAccessor(file, prim.attributes[`WEIGHTS_${k}`]).data);
  }
  const targets = ((prim.targets ?? []) as Json[]).map((t) => (t.POSITION !== undefined ? readAccessor(file, t.POSITION).data : new Float64Array(pos.count * 3)));
  let idx: number[] = prim.indices !== undefined ? Array.from(readAccessor(file, prim.indices).data) : Array.from({ length: pos.count }, (_, i) => i);
  if (mode === TRIANGLE_STRIP) {
    const tri: number[] = [];
    for (let i = 0; i + 2 < idx.length; i++) tri.push(...(i % 2 === 0 ? [idx[i]!, idx[i + 1]!, idx[i + 2]!] : [idx[i + 1]!, idx[i]!, idx[i + 2]!]));
    idx = tri;
  } else if (mode === TRIANGLE_FAN) {
    const tri: number[] = [];
    for (let i = 1; i + 1 < idx.length; i++) tri.push(idx[0]!, idx[i]!, idx[i + 1]!);
    idx = tri;
  }
  const preN = pre ? invert(pre) : null; // normals transform by the inverse-transpose; only directions matter for welding
  // Weld vertices that share position, morph deltas and skin row and whose normals are within 40°: glTF splits vertices
  // at UV seams, which would otherwise crease the smooth normals scene3d computes.
  const remap = new Int32Array(pos.count).fill(-1);
  const vertices: V3[] = [];
  const morphs: V3[][] = targets.map(() => []);
  const skinRows: Array<Array<[number, number]>> = [];
  const normals: V3[] = [];
  const buckets = new Map<string, number[]>();
  for (let v = 0; v < pos.count; v++) {
    let p: V3 = [pos.data[v * 3]!, pos.data[v * 3 + 1]!, pos.data[v * 3 + 2]!];
    if (pre) p = xp(pre, p);
    p = [r6(p[0]), r6(p[1]), r6(p[2])];
    const deltas = targets.map((t) => {
      let d: V3 = [t[v * 3]!, t[v * 3 + 1]!, t[v * 3 + 2]!];
      if (pre) d = xd(pre, d);
      return [r6(p[0] + d[0]), r6(p[1] + d[1]), r6(p[2] + d[2])] as V3;
    });
    const row: Array<[number, number]> = [];
    for (let k = 0; k < jointSets.length; k++) {
      for (let c = 0; c < 4; c++) {
        const w = weightSets[k]![v * 4 + c]!;
        if (w > 0) {
          const j = jointSets[k]![v * 4 + c]!;
          const existing = row.find((e) => e[0] === j);
          if (existing) existing[1] += w;
          else row.push([j, w]);
        }
      }
    }
    const sum = row.reduce((a, e) => a + e[1], 0);
    const normRow = row.map(([j, w]) => [j, r6(sum > 0 ? w / sum : 0)] as [number, number]).filter((e) => e[1] > 0).sort((a, b) => a[0] - b[0]);
    let n: V3 = nrm ? [nrm.data[v * 3]!, nrm.data[v * 3 + 1]!, nrm.data[v * 3 + 2]!] : [0, 0, 0];
    if (preN && nrm) n = vnorm([preN[0]! * n[0] + preN[1]! * n[1] + preN[2]! * n[2], preN[4]! * n[0] + preN[5]! * n[1] + preN[6]! * n[2], preN[8]! * n[0] + preN[9]! * n[1] + preN[10]! * n[2]]);
    const key = JSON.stringify([p, deltas, normRow]);
    const bucket = buckets.get(key);
    let found = -1;
    if (bucket) for (const cand of bucket) if (!nrm || vdot(normals[cand]!, n) >= 0.766) { found = cand; break; }
    if (found < 0) {
      found = vertices.length;
      vertices.push(p);
      normals.push(n);
      deltas.forEach((d, k) => morphs[k]!.push(d));
      skinRows.push(normRow);
      if (bucket) bucket.push(found);
      else buckets.set(key, [found]);
    }
    remap[v] = found;
  }
  const faces: number[][] = [];
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = remap[idx[i]!]!, b = remap[idx[i + 1]!]!, c = remap[idx[i + 2]!]!;
    if (a < 0 || b < 0 || c < 0 || a === b || b === c || a === c) continue;
    faces.push([a, b, c]);
  }
  if (pre && pre[0]! * (pre[5]! * pre[10]! - pre[9]! * pre[6]!) - pre[4]! * (pre[1]! * pre[10]! - pre[9]! * pre[2]!) + pre[8]! * (pre[1]! * pre[6]! - pre[5]! * pre[2]!) < 0) {
    for (const f of faces) f.reverse();
  }
  if (faces.length === 0 || vertices.length < 3) return undefined;
  return { vertices, faces, morphs, ...(jointSets.length > 0 ? { skinRows } : {}) };
}

function importMaterial(m: Json, warnings: string[], label: string): Record<string, Json> {
  const out: Record<string, Json> = {};
  const pbr = m.pbrMetallicRoughness ?? {};
  const base = (pbr.baseColorFactor ?? [1, 1, 1, 1]) as number[];
  out.color = linearToHex(base);
  out.roughness = r6(pbr.roughnessFactor ?? 1);
  out.metalness = r6(pbr.metallicFactor ?? 1);
  if (m.alphaMode === "BLEND" && base[3]! < 1) out.opacity = r6(base[3]!);
  if (m.alphaMode === "MASK") warnings.push(`${label}: alphaMode MASK imports as opaque`);
  const emissive = (m.emissiveFactor ?? [0, 0, 0]) as number[];
  const strength = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
  if (emissive.some((c) => c > 0)) {
    out.emissive = linearToHex(emissive);
    // scene3d multiplies the sRGB-encoded emissive by its intensity before decoding: the 1/2.4 power keeps linear strength.
    out.emissiveIntensity = r6(Math.pow(strength, 1 / 2.4));
  }
  const ext = m.extensions ?? {};
  if (ext.KHR_materials_clearcoat) out.clearcoat = r6(ext.KHR_materials_clearcoat.clearcoatFactor ?? 0);
  if (ext.KHR_materials_sheen) {
    const sc = (ext.KHR_materials_sheen.sheenColorFactor ?? [0, 0, 0]) as number[];
    out.sheen = r6(Math.max(...sc));
    out.sheenColor = linearToHex(sc.map((c) => (Math.max(...sc) > 0 ? c / Math.max(...sc) : 0)));
    out.sheenRoughness = r6(ext.KHR_materials_sheen.sheenRoughnessFactor ?? 0);
  }
  if (ext.KHR_materials_transmission) out.transmission = r6(ext.KHR_materials_transmission.transmissionFactor ?? 0);
  if (ext.KHR_materials_ior) out.ior = r6(ext.KHR_materials_ior.ior ?? 1.5);
  if (ext.KHR_materials_volume) {
    const vol = ext.KHR_materials_volume;
    if (vol.thicknessFactor !== undefined) out.thickness = r6(vol.thicknessFactor);
    if (vol.attenuationColor) out.attenuationColor = linearToHex(vol.attenuationColor);
    if (vol.attenuationDistance !== undefined) out.attenuationDistance = r6(vol.attenuationDistance);
  }
  if (ext.KHR_materials_iridescence) out.iridescence = r6(ext.KHR_materials_iridescence.iridescenceFactor ?? 0);
  if (ext.KHR_materials_anisotropy) {
    out.anisotropy = r6(ext.KHR_materials_anisotropy.anisotropyStrength ?? 0);
    out.anisotropyRotation = r6(ext.KHR_materials_anisotropy.anisotropyRotation ?? 0);
  }
  if (ext.KHR_materials_dispersion) out.dispersion = r6(ext.KHR_materials_dispersion.dispersion ?? 0);
  if (m.doubleSided === true) out.doubleSided = true;
  const textures = ["baseColorTexture", "metallicRoughnessTexture"].filter((k) => pbr[k]).concat(["normalTexture", "occlusionTexture", "emissiveTexture"].filter((k) => m[k]));
  if (textures.length > 0) warnings.push(`${label}: textures (${textures.join(", ")}) aren't imported; the material uses its factors`);
  return out;
}

/** Converts a glTF scene into an `.agim` scene3d document (spec/scene3d.md §5.7). */
export function importGltfToAgim(data: Uint8Array | string | GltfAsset, options: GltfImportOptions, resolveUri?: (uri: string) => Uint8Array): GltfImportResult {
  const asset = typeof data === "object" && "nodes" in data && "file" in data ? data : loadGltfAsset(data as Uint8Array | string, resolveUri);
  const { file } = asset;
  const j = file.json;
  const fps = options.fps ?? 60;
  const warnings: string[] = [];
  if (!IDENT.test(options.name)) throw new Error(`"${options.name}" isn't a camelCase document name`);

  // Joints and their bind matrices (inverse of the first skin's inverse bind matrix that names them).
  const skins = (j.skins ?? []) as Json[];
  const jointSet = new Set<number>();
  const bind = new Map<number, M4>();
  const skinPre: Array<M4 | null> = [];
  const restLocal = asset.nodes.map((n) => trs(n.t, n.r, n.s));
  const restWorld = worldsOf(asset, restLocal);
  skins.forEach((skin, si) => {
    const joints = skin.joints as number[];
    const ibm = skin.inverseBindMatrices !== undefined ? readAccessor(file, skin.inverseBindMatrices).data : undefined;
    const ibmOf = (k: number) => (ibm ? Float64Array.from(ibm.subarray(k * 16, k * 16 + 16)) : ident());
    // IBM_j = B_j⁻¹ · C, where C takes mesh space to the scene at bind time (exporters often fold the armature into
    // it). Each joint's rest world W_j gives a candidate C_j = W_j · IBM_j; joints still at their bind agree on it, so
    // C is the candidate most joints share, and then every joint's bind is B_j = C · IBM_j⁻¹ (posed rests included).
    const ref = joints.map((jn) => bind.get(jn) ?? restWorld[jn] ?? ident());
    const cs = joints.map((_, k) => mul(ref[k]!, ibmOf(k)));
    const same = (a: M4, b: M4) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-4 * Math.max(1, Math.abs(b[i]!), Math.abs(v)));
    let c = cs[0] ?? ident(), votes = -1;
    for (const cand of cs) {
      const n = cs.filter((o) => same(o, cand)).length;
      if (n > votes) { votes = n; c = cand; }
    }
    joints.forEach((jn, k) => {
      jointSet.add(jn);
      const b = mul(c, invert(ibmOf(k)));
      const prev = bind.get(jn);
      if (!prev) bind.set(jn, b);
      else if (!same(prev, b)) warnings.push(`skins[${si}] binds "${asset.nodes[jn]?.name ?? jn}" in a different pose than an earlier skin; the first bind is kept`);
    });
    skinPre.push(c.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-9) ? null : c);
  });

  // Names.
  const docName = options.name;
  const names = new NameSet(["transition", "rest", docName]);
  const rootName = names.take("model");
  const nodeName: Record<number, string> = {};
  for (const n of asset.nodes) nodeName[n.index] = names.take(gltfIdentifier(n.name, jointSet.has(n.index) ? `joint${n.index}` : `node${n.index}`));

  // Materials.
  const matNames = new NameSet();
  const materials: Record<string, Json> = {};
  const materialName = ((j.materials ?? []) as Json[]).map((m, i) => {
    const name = matNames.take(gltfIdentifier(m.name ?? "", `material${i}`));
    materials[name] = importMaterial(m, warnings, `materials[${i}] "${m.name ?? ""}"`);
    return name;
  });
  let defaultMaterial: string | undefined;
  const materialFor = (index: number | undefined) => {
    if (index !== undefined && materialName[index]) return materialName[index]!;
    if (!defaultMaterial) {
      defaultMaterial = matNames.take("default");
      materials[defaultMaterial] = { color: "#cccccc", roughness: 0.6, metalness: 0 };
    }
    return defaultMaterial;
  };

  // Declared (bind) local transforms: a joint's world is its bind; everything else keeps its glTF local.
  const declLocal: M4[] = new Array(asset.nodes.length);
  const declWorld: M4[] = new Array(asset.nodes.length);
  const visitDecl = (i: number, parentWorld: M4) => {
    const b = bind.get(i);
    declLocal[i] = b ? mul(invert(parentWorld), b) : restLocal[i]!;
    declWorld[i] = mul(parentWorld, declLocal[i]!);
    for (const c of asset.nodes[i]!.children) visitDecl(c, declWorld[i]!);
  };
  for (const r of asset.roots) visitDecl(r, ident());

  const channelsOf = (m: M4): { position: V3; rotation: V3; scale: V3; shear: number } => {
    const d = decompose(m);
    return { position: d.t.map(r6) as V3, rotation: eulerFromQuat(d.q).map(r6) as V3, scale: d.s.map(r6) as V3, shear: d.shear };
  };

  // Rest overrides: joints whose glTF rest pose differs from their bind go into every state.
  const restOverrides: Record<string, Json> = {};
  const stateBase = new Map<number, { t: V3; e: V3; s: V3 }>();
  for (const n of asset.nodes) {
    if (!declLocal[n.index]) continue;
    const decl = channelsOf(declLocal[n.index]!);
    if (decl.shear > 1e-3) warnings.push(`"${nodeName[n.index]}" has a sheared bind transform; it imports as the nearest rotation and scale`);
    const rest = { t: n.t, e: eulerFromQuat(n.r, decl.rotation), s: n.s };
    const differs =
      rest.t.some((v, k) => Math.abs(v - decl.position[k]!) > 1e-5) ||
      rest.e.some((v, k) => Math.abs(v - decl.rotation[k]!) > 1e-4) ||
      rest.s.some((v, k) => Math.abs(v - decl.scale[k]!) > 1e-5);
    if (bind.has(n.index) && differs) {
      restOverrides[nodeName[n.index]!] = {
        translateX: r6(rest.t[0]), translateY: r6(rest.t[1]), translateZ: r6(rest.t[2]),
        rotateX: r6(rest.e[0]), rotateY: r6(rest.e[1]), rotateZ: r6(rest.e[2]),
        scaleX: r6(rest.s[0]), scaleY: r6(rest.s[1]), scaleZ: r6(rest.s[2]),
      };
      stateBase.set(n.index, rest);
    } else {
      stateBase.set(n.index, { t: decl.position, e: decl.rotation, s: decl.scale });
    }
  }

  // Nodes.
  const stats = { joints: jointSet.size, meshes: 0, vertices: 0, triangles: 0, materials: 0, clips: 0 };
  const morphNamesOf = new Map<number, string[]>(); // glTF mesh index → morph target names
  const meshParts = new Map<number, string[]>(); // glTF node index → its mesh part node names
  const skinnedRoots: Json[] = [];
  const boundsPts: V3[] = [];
  const targetNamesFor = (meshIndex: number): string[] => {
    let tn = morphNamesOf.get(meshIndex);
    if (!tn) {
      const mesh = j.meshes[meshIndex];
      const count = Math.max(0, ...((mesh.primitives ?? []) as Json[]).map((p) => (p.targets ?? []).length));
      const declared = (mesh.extras?.targetNames ?? []) as string[];
      const set = new NameSet();
      tn = Array.from({ length: count }, (_, k) => set.take(gltfIdentifier(declared[k] ?? "", `target${k}`)));
      morphNamesOf.set(meshIndex, tn);
    }
    return tn;
  };

  const meshNodesFor = (n: GltfNodeInfo): Json[] => {
    const mesh = j.meshes?.[n.mesh!];
    if (!mesh) return [];
    const skinned = n.skin !== undefined && skins[n.skin] !== undefined;
    const pre = skinned ? skinPre[n.skin!]! : null;
    const tNames = targetNamesFor(n.mesh!);
    const weights = n.weights ?? (mesh.weights as number[] | undefined);
    const out: Json[] = [];
    ((mesh.primitives ?? []) as Json[]).forEach((prim, pi) => {
      const geo = primitiveGeometry(file, prim, pre, warnings, `"${nodeName[n.index]}" primitive ${pi}`);
      if (!geo) return;
      const node: Json = { name: "", type: "mesh", flatShading: false, vertices: geo.vertices, faces: geo.faces, materials: [materialFor(prim.material)] };
      if (geo.morphs.length > 0) {
        node.morphTargets = Object.fromEntries(geo.morphs.map((pts, k) => [tNames[k]!, pts]));
        if (weights && weights.some((w) => w !== 0)) node.morphWeights = Object.fromEntries(tNames.map((tn, k) => [tn, r6(weights[k] ?? 0)]));
      }
      if (skinned && geo.skinRows) {
        const skinJoints = skins[n.skin!].joints as number[];
        const used = [...new Set(geo.skinRows.flatMap((row) => row.map((e) => e[0])))].sort((a, b) => a - b);
        const local = new Map(used.map((g, k) => [g, k]));
        node.skin = {
          joints: used.map((g) => nodeName[skinJoints[g]!]!),
          weights: geo.skinRows.map((row) => row.map(([g, w]) => [local.get(g)!, w])),
          influences: 4,
        };
        for (const v of geo.vertices) boundsPts.push(v);
      } else {
        // Bounds in model space go through the node's declared world.
        for (const v of geo.vertices) boundsPts.push(xp(declWorld[n.index] ?? ident(), v));
      }
      stats.meshes++;
      stats.vertices += geo.vertices.length;
      stats.triangles += geo.faces.length;
      out.push(node);
    });
    return out;
  };

  const buildNode = (i: number): Json | null => {
    const n = asset.nodes[i]!;
    const name = nodeName[i]!;
    const ch = channelsOf(declLocal[i]!);
    // Bone ends (Mixamo's `HeadTop_End`, Blender leaf bones) aren't skin joints but give their parent a tail.
    const boneEnd = !jointSet.has(i) && n.mesh === undefined && n.parent !== null && jointSet.has(n.parent) && n.children.length === 0 && j.nodes[i].camera === undefined;
    const node: Json = { name, type: jointSet.has(i) || boneEnd ? "joint" : "group" };
    if (ch.position.some((v) => v !== 0)) node.position = ch.position;
    if (ch.rotation.some((v) => v !== 0)) node.rotation = ch.rotation;
    if (ch.scale.some((v) => v !== 1)) node.scale = ch.scale;
    const children: Json[] = n.children.map(buildNode).filter((c): c is Json => c !== null);
    if (n.mesh !== undefined) {
      const parts = meshNodesFor(n);
      const skinned = n.skin !== undefined;
      const partNames: string[] = [];
      if (skinned) {
        // A skinned surface follows its joints in model space (glTF ignores the mesh node's own transform). When the
        // node holds nothing else it's dropped, and a single surface takes its name.
        const dropped = children.length === 0 && !jointSet.has(i);
        parts.forEach((p, k) => {
          p.name = dropped && parts.length === 1 ? name : names.take(parts.length === 1 ? `${name}Skin` : `${name}Skin${k + 1}`);
          partNames.push(p.name);
          skinnedRoots.push(p);
        });
      } else if (parts.length === 1 && !jointSet.has(i) && children.length === 0) {
        const p = parts[0]!;
        Object.assign(node, { ...p, name, type: "mesh" });
        partNames.push(name);
      } else {
        parts.forEach((p, k) => {
          p.name = names.take(parts.length === 1 ? `${name}Mesh` : `${name}Mesh${k + 1}`);
          partNames.push(p.name);
          children.push(p);
        });
      }
      meshParts.set(i, partNames);
    }
    if (children.length > 0) node.children = children;
    // A skinned mesh's own node only held the surface (now at the model root); drop it when nothing else hangs off it.
    if (n.skin !== undefined && n.mesh !== undefined && children.length === 0 && !jointSet.has(i)) return null;
    return node;
  };
  const sceneNodes = asset.roots.map(buildNode).filter((c): c is Json => c !== null);
  stats.materials = Object.keys(materials).length;

  // Model root: optional fit to height, feet on y = 0, centered in X and Z.
  let lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of boundsPts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, p[k]!); hi[k] = Math.max(hi[k]!, p[k]!); }
  if (!Number.isFinite(lo[0])) { lo = [-0.5, 0, -0.5]; hi = [0.5, 1, 0.5]; }
  const height = Math.max(1e-6, hi[1] - lo[1]);
  const s = options.fitHeight && options.fitHeight > 0 ? options.fitHeight / height : 1;
  const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2;
  const root: Json = { name: rootName, type: "group", position: [r6(-cx * s), r6(-lo[1] * s), r6(-cz * s)], children: [...sceneNodes, ...skinnedRoots] };
  if (s !== 1) root.scale = [r6(s), r6(s), r6(s)];

  // Clips: every frame sampled, as deltas over the state pose (translate/rotate add, scale multiplies, morph absolute).
  const timelines: Record<string, Json> = {
    toState: { duration: 12, tracks: [{ target: "transition", prop: "x-pose", keys: [[0, 0, "easeInOut"], [12, 1]] }] },
  };
  const clipNames = new NameSet(["toState", "rest"]);
  const clipMap: Record<string, string> = {};
  const size = Math.max(height, hi[0] - lo[0], hi[2] - lo[2]);
  for (const clip of asset.clips) {
    const tlName = clipNames.take(gltfIdentifier(clip.name, `clip${stats.clips}`));
    clipMap[clip.name] = tlName;
    const frames = Math.max(1, Math.round(clip.duration * fps));
    const tracks: Json[] = [];
    const byNode = new Map<number, GltfChannel[]>();
    for (const ch of clip.channels) {
      const list = byNode.get(ch.node) ?? [];
      list.push(ch);
      byNode.set(ch.node, list);
    }
    for (const [ni, chans] of byNode) {
      const n = asset.nodes[ni];
      if (!n) continue;
      const name = nodeName[ni]!;
      const base = stateBase.get(ni)!;
      const skinnedMesh = n.skin !== undefined && n.mesh !== undefined;
      for (const ch of chans) {
        if (ch.path === "weights") {
          const tn = n.mesh !== undefined ? targetNamesFor(n.mesh) : [];
          const parts = meshParts.get(ni) ?? [];
          for (let k = 0; k < tn.length; k++) {
            const values = Array.from({ length: frames + 1 }, (_, f) => sampleChannel(ch, f / fps)[k] ?? 0);
            for (const part of parts) {
              const tr = trackOf(part, `morph.${tn[k]}`, values, 1e-4, Number.NaN);
              if (tr) tracks.push(tr);
            }
          }
          continue;
        }
        if (skinnedMesh) continue; // glTF ignores a skinned mesh node's transform
        if (ch.path === "translation") {
          for (let k = 0; k < 3; k++) {
            const values = Array.from({ length: frames + 1 }, (_, f) => sampleChannel(ch, f / fps)[k]! - base.t[k]!);
            const tr = trackOf(name, ["translateX", "translateY", "translateZ"][k]!, values, 1e-5 * size, 0);
            if (tr) tracks.push(tr);
          }
        } else if (ch.path === "scale") {
          for (let k = 0; k < 3; k++) {
            if (Math.abs(base.s[k]!) < 1e-9) { warnings.push(`"${name}" animates scale from a rest scale of 0; skipped`); continue; }
            const values = Array.from({ length: frames + 1 }, (_, f) => sampleChannel(ch, f / fps)[k]! / base.s[k]!);
            const tr = trackOf(name, ["scaleX", "scaleY", "scaleZ"][k]!, values, 1e-5, 1);
            if (tr) tracks.push(tr);
          }
        } else {
          let prev: V3 = base.e;
          const eulers: V3[] = [];
          for (let f = 0; f <= frames; f++) {
            prev = eulerFromQuat(sampleChannel(ch, f / fps) as Q, prev);
            eulers.push(prev);
          }
          for (let k = 0; k < 3; k++) {
            const tr = trackOf(name, ["rotateX", "rotateY", "rotateZ"][k]!, eulers.map((e) => e[k]! - base.e[k]!), 1e-4, 0);
            if (tr) tracks.push(tr);
          }
        }
      }
    }
    timelines[tlName] = { duration: frames, tracks };
    stats.clips++;
  }

  // States: rest, and one looping state per clip.
  const states: Record<string, Json> = { rest: Object.keys(restOverrides).length > 0 ? { nodes: restOverrides } : {} };
  for (const tl of Object.values(clipMap)) states[tl] = { ...(Object.keys(restOverrides).length > 0 ? { nodes: restOverrides } : {}), timeline: tl };
  const firstClip = Object.values(clipMap)[0];
  const initialState = options.play ? (states[options.play] ? options.play : clipMap[options.play] ?? "rest") : (firstClip ?? "rest");

  // Camera: framed on the model's bind bounds, from the front (+Z).
  const h = height * s, w = Math.max(hi[0] - lo[0], hi[2] - lo[2]) * s;
  const fov = 30;
  const dist = (Math.max(h, w) * 0.5) / Math.tan((fov * Math.PI) / 360) * 1.35 + ((hi[2] - lo[2]) * s) / 2;
  const camera = { fov, position: [0, r6(h * 0.55), r6(dist)], lookAt: [0, r6(h * 0.5), 0], near: r6(Math.max(0.01, dist / 100)), far: r6(dist * 10) };

  const ignored = [
    j.cameras?.length ? "cameras" : "",
    j.extensions?.KHR_lights_punctual ? "lights" : "",
    j.textures?.length ? "textures" : "",
  ].filter(Boolean);
  if (ignored.length > 0) warnings.push(`Not imported: ${ignored.join(", ")} (scene3d gets its own camera and lights)`);

  const raw: Record<string, Json> = {
    $schema: "../spec/bba.schema.json",
    agim: 0,
    name: docName,
    doc: options.doc ?? `Imported from glTF${j.asset?.generator ? ` (${j.asset.generator})` : ""}: ${stats.joints} joints, ${stats.meshes} meshes, ${stats.clips} clips.`,
    fps,
    targets: { transition: {} },
    timelines,
    scene3d: {
      camera,
      lights: [
        { type: "ambient", color: "#ffffff", intensity: 380 },
        { type: "directional", color: "#ffffff", intensity: 1100, rotation: [-0.6, 0.5, 0] },
      ],
      materials,
      nodes: [root],
      initialState,
      states,
      transitions: [{ from: "*", to: "*", timeline: "toState" }],
    },
  };
  const { issues } = checkDocument(raw);
  for (const issue of issues.slice(0, 10)) warnings.push(`The imported document doesn't validate: ${issue.path}: ${issue.message}`);
  return { raw, names: nodeName, clips: clipMap, warnings, stats };
}

// MARK: - Export

export interface GltfExportOptions {
  /** Timelines to export as animations (default: every timeline a state, action, layer or idle plays). */
  timelines?: string[];
  /** Solve IK, pins and springs into the baked joints (default true; springs settle as without spring state). */
  bake?: boolean;
  /** State whose pose is the glTF rest pose and that state timelines play over (default: the initial state). */
  state?: string;
  resolveColor?: ColorResolver;
  /** Bundle theme whose `materials` scene materials `use`. */
  theme?: Parameters<typeof prepareScene3D>[2] extends infer O ? (O extends { theme?: infer T } ? T : never) : never;
}

export interface GltfExportResult {
  glb: Uint8Array;
  json: Json;
  warnings: string[];
  stats: { nodes: number; meshes: number; skins: number; animations: number; bytes: number };
}

class BinWriter {
  private chunks: Uint8Array[] = [];
  private length = 0;
  readonly bufferViews: Json[] = [];
  readonly accessors: Json[] = [];

  private push(bytes: Uint8Array, target?: number): number {
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) { this.chunks.push(new Uint8Array(pad)); this.length += pad; }
    this.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.length, ...(target ? { target } : {}) });
    this.chunks.push(bytes);
    this.length += bytes.length;
    return this.bufferViews.length - 1;
  }

  accessor(values: ArrayLike<number>, type: "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT4", componentType: 5126 | 5125 | 5123 | 5121, opts: { target?: number; minmax?: boolean } = {}): number {
    const size = COMPONENTS[type]!;
    const count = values.length / size;
    let bytes: Uint8Array;
    if (componentType === 5126) bytes = new Uint8Array(Float32Array.from(values).buffer);
    else if (componentType === 5125) bytes = new Uint8Array(Uint32Array.from(values).buffer);
    else if (componentType === 5123) bytes = new Uint8Array(Uint16Array.from(values).buffer);
    else bytes = Uint8Array.from(values);
    const view = this.push(bytes, opts.target);
    const acc: Json = { bufferView: view, componentType, count, type };
    if (opts.minmax) {
      const min = new Array(size).fill(Infinity), max = new Array(size).fill(-Infinity);
      const f = componentType === 5126 ? Float32Array.from(values) : values;
      for (let i = 0; i < count; i++) for (let c = 0; c < size; c++) { const v = f[i * size + c]!; if (v < min[c]) min[c] = v; if (v > max[c]) max[c] = v; }
      acc.min = min; acc.max = max;
    }
    this.accessors.push(acc);
    return this.accessors.length - 1;
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.length; }
    return out;
  }
}

/** Local TRS of a scene3d node for a plain-TRS consumer: the pivot folds into the translation. */
function nodeTRS(node: Scene3DNode, t: Scene3DNodeTransform): { t: V3; r: Q; s: V3 } {
  return { t: scene3DPivotTranslation(node, t) as V3, r: qFromEuler(t.rotateX, t.rotateY, t.rotateZ), s: [t.scaleX, t.scaleY, t.scaleZ] };
}

/** Converts a scene3d document into a `.glb` (spec/scene3d.md §5.7). */
export function exportAgimToGltf(doc: Document, options: GltfExportOptions = {}): GltfExportResult {
  if (!doc.scene3d) throw new Error(`"${doc.name}" has no scene3d`);
  const warnings: string[] = [];
  const scene = prepareScene3D(doc.scene3d, {}, {
    defaultParams: doc.params,
    ...(options.resolveColor ? { resolveColor: options.resolveColor } : {}),
    ...(options.theme ? { theme: options.theme } : {}),
  } as Parameters<typeof prepareScene3D>[2]);
  const params = Object.fromEntries(Object.entries(doc.params ?? {}).map(([k, v]) => [k, (v as { default: number }).default]));
  const stateName = options.state ?? scene.initialState;
  const bake = options.bake !== false;
  const solve = (pose: Scene3DEvaluatedPose) => (bake ? solveScene3DRig(scene, pose) : pose);
  const restPose = solve(evaluateScene3DState(scene, stateName));
  const bin = new BinWriter();
  const fps = doc.fps;

  // Materials.
  const matIndex = new Map<string, number>();
  const gltfMaterials: Json[] = [];
  for (const [name, m] of Object.entries(scene.materials)) {
    const ext: Json = {};
    const mat: Json = {
      name,
      pbrMetallicRoughness: { baseColorFactor: [...rgbaToLinear(m.color), Math.min(m.color[3], m.opacity)].map(r6), metallicFactor: r6(m.metalness), roughnessFactor: r6(m.roughness) },
    };
    if (mat.pbrMetallicRoughness.baseColorFactor[3] < 1 || m.transmission > 0) mat.alphaMode = m.transmission > 0 ? "OPAQUE" : "BLEND";
    if (m.emissiveIntensity > 0 && m.emissive.slice(0, 3).some((c) => c > 0)) {
      const enc: RGBA = [m.emissive[0] * m.emissiveIntensity, m.emissive[1] * m.emissiveIntensity, m.emissive[2] * m.emissiveIntensity, 1];
      const lin = rgbaToLinear(enc);
      const peak = Math.max(...lin);
      if (peak > 1) ext.KHR_materials_emissive_strength = { emissiveStrength: r6(peak) };
      mat.emissiveFactor = lin.map((c) => r6(peak > 1 ? c / peak : c));
    }
    if (m.clearcoat > 0) ext.KHR_materials_clearcoat = { clearcoatFactor: r6(m.clearcoat) };
    if (m.sheen > 0) ext.KHR_materials_sheen = { sheenColorFactor: rgbaToLinear(m.sheenColor).map((c) => r6(c * m.sheen)), sheenRoughnessFactor: r6(m.sheenRoughness) };
    if (m.transmission > 0) ext.KHR_materials_transmission = { transmissionFactor: r6(m.transmission) };
    if (m.ior !== 1.5) ext.KHR_materials_ior = { ior: r6(m.ior) };
    if (m.transmission > 0 && (m.thickness > 0 || m.attenuationDistance > 0)) {
      ext.KHR_materials_volume = { thicknessFactor: r6(m.thickness), attenuationColor: rgbaToLinear(m.attenuationColor).map(r6), ...(Number.isFinite(m.attenuationDistance) && m.attenuationDistance > 0 ? { attenuationDistance: r6(m.attenuationDistance) } : {}) };
    }
    if (m.iridescence > 0) ext.KHR_materials_iridescence = { iridescenceFactor: r6(m.iridescence) };
    if (m.anisotropy > 0) ext.KHR_materials_anisotropy = { anisotropyStrength: r6(m.anisotropy), anisotropyRotation: r6(m.anisotropyRotation) };
    if (m.dispersion > 0) ext.KHR_materials_dispersion = { dispersion: r6(m.dispersion) };
    if (m.doubleSided) mat.doubleSided = true;
    if (Object.keys(ext).length > 0) mat.extensions = ext;
    if (m.fur > 0) warnings.push(`material "${name}": fur has no glTF equivalent; exported as its base surface`);
    if (m.textureSlot || m.componentTexture || m.proceduralTexture || m.colorSlot) warnings.push(`material "${name}": slots, component and procedural textures aren't exported`);
    matIndex.set(name, gltfMaterials.length);
    gltfMaterials.push(mat);
  }

  // Nodes, in document order; meshes and skins as they come.
  const order: Scene3DNode[] = [];
  const walk = (list: Scene3DNode[]) => { for (const n of list) { order.push(n); walk(n.children); } };
  walk(scene.nodes);
  const index = new Map(order.map((n, i) => [n.name, i]));
  const bindWorlds = scene3DBindMatrices(scene);
  const gltfNodes: Json[] = order.map((n) => {
    const p = nodeTRS(n, restPose.nodes[n.name] ?? n.base);
    const out: Json = { name: n.name };
    if (p.t.some((v) => Math.abs(v) > 1e-12)) out.translation = p.t.map(r6);
    if (Math.abs(p.r[3] - 1) > 1e-12) out.rotation = p.r.map(r6);
    if (p.s.some((v) => Math.abs(v - 1) > 1e-12)) out.scale = p.s.map(r6);
    if (n.children.length > 0) out.children = n.children.map((c) => index.get(c.name)!);
    return out;
  });
  const meshes: Json[] = [];
  const skins: Json[] = [];
  const morphNodes = new Map<string, string[]>();
  for (const node of order) {
    if (node.type === "group" || node.type === "joint" || node.type === "sparkle") {
      if (node.type === "sparkle") warnings.push(`"${node.name}": sparkles aren't exported`);
      continue;
    }
    const t0 = restPose.nodes[node.name] ?? node.base;
    const targetNames = node.morphTargets ? Object.keys(node.morphTargets) : [];
    const zeroWeights = Object.fromEntries(targetNames.map((k) => [k, 0]));
    const poseWith = (weights: Record<string, number>): Scene3DEvaluatedPose => ({ ...restPose, nodes: { ...restPose.nodes, [node.name]: { ...t0, morphWeights: weights } } });
    const bare = node.skin ? ({ ...node, skin: undefined } as Scene3DNode) : node;
    // A skinned surface exports its bind-pose shape (no rig pose); others their shape in the rest state.
    const shapePose = node.skin ? { ...restPose, nodes: { [node.name]: { ...node.base, morphWeights: zeroWeights } } } : poseWith(zeroWeights);
    const base = evaluateScene3DNodeMeshes(scene, bare, shapePose).filter((m) => m.indices.length > 0);
    if (base.length === 0) continue;
    const targets = targetNames.map((k) => {
      const pose = node.skin ? { ...restPose, nodes: { [node.name]: { ...node.base, morphWeights: { ...zeroWeights, [k]: 1 } } } } : poseWith({ ...zeroWeights, [k]: 1 });
      return evaluateScene3DNodeMeshes(scene, bare, pose).filter((m) => m.indices.length > 0);
    });
    if (node.type === "tube" || node.type === "lathe") {
      if (targetNames.length > 0) warnings.push(`"${node.name}": ${node.type} morphs export as linear vertex targets (exact at weights 0 and 1)`);
    }
    if (node.type === "extrude" && doc.timelines && Object.values(doc.timelines).some((tl) => (tl.tracks ?? []).some((tr) => tr.target === node.name && tr.prop === "d"))) {
      warnings.push(`"${node.name}": animated extrude d isn't exported (glTF can't change topology); the rest shape is`);
    }
    const primitives: Json[] = base.map((m, si) => {
      const attributes: Json = {
        POSITION: bin.accessor(m.positions, "VEC3", 5126, { target: 34962, minmax: true }),
        NORMAL: bin.accessor(m.normals, "VEC3", 5126, { target: 34962 }),
      };
      if (node.skin) {
        const sw = scene3DSkinWeights(scene, node, m.materialSlot, m.positions);
        const count = m.positions.length / 3;
        const joints = new Array(count * 4).fill(0), weights = new Array(count * 4).fill(0);
        for (let v = 0; v < count; v++) {
          let sum = 0;
          for (let s = 0; s < Math.min(4, sw.k); s++) sum += sw.weights[v * sw.k + s]!;
          for (let s = 0; s < Math.min(4, sw.k); s++) {
            const w = sum > 0 ? sw.weights[v * sw.k + s]! / sum : s === 0 ? 1 : 0;
            joints[v * 4 + s] = w > 0 ? sw.joints[v * sw.k + s]! : 0; // unused slots point at joint 0, as validators expect
            weights[v * 4 + s] = w;
          }
        }
        attributes.JOINTS_0 = bin.accessor(joints, "VEC4", node.skin.joints.length > 255 ? 5123 : 5121, { target: 34962 });
        attributes.WEIGHTS_0 = bin.accessor(weights, "VEC4", 5126, { target: 34962 });
      }
      const prim: Json = {
        attributes,
        indices: bin.accessor(m.indices, "SCALAR", m.positions.length / 3 > 65535 ? 5125 : 5123, { target: 34963 }),
        material: matIndex.get(node.materials[Math.min(m.materialSlot, node.materials.length - 1)] ?? "") ?? undefined,
      };
      if (prim.material === undefined) delete prim.material;
      if (targets.length > 0) {
        prim.targets = targets.map((tm) => {
          const sub = tm[si];
          const deltas = new Float64Array(m.positions.length);
          if (sub && sub.positions.length === m.positions.length) for (let i = 0; i < deltas.length; i++) deltas[i] = sub.positions[i]! - m.positions[i]!;
          return { POSITION: bin.accessor(deltas, "VEC3", 5126, { target: 34962, minmax: true }) };
        });
      }
      return prim;
    });
    const mesh: Json = { name: node.name, primitives };
    if (targetNames.length > 0) {
      mesh.extras = { targetNames };
      mesh.weights = targetNames.map((k) => r6(t0.morphWeights?.[k] ?? 0));
      morphNodes.set(node.name, targetNames);
    }
    gltfNodes[index.get(node.name)!].mesh = meshes.length;
    meshes.push(mesh);
    if (node.skin) {
      const mBind = bindWorlds.get(node.name)!;
      const ibm: number[] = [];
      for (const jn of node.skin.joints) ibm.push(...mul(invert(bindWorlds.get(jn)!), mBind));
      gltfNodes[index.get(node.name)!].skin = skins.length;
      skins.push({ name: node.name, joints: node.skin.joints.map((jn) => index.get(jn)!), inverseBindMatrices: bin.accessor(ibm, "MAT4", 5126) });
    }
  }

  // glTF skins ignore the mesh node's transform and its parents', so skinned meshes go to the scene root: a leaf
  // skinned node moves there itself (without TRS); one with children leaves a `<name>Skin` holder there instead.
  const extraRoots: number[] = [];
  const meshNode = new Map(order.map((n) => [n.name, index.get(n.name)!]));
  for (const node of order) {
    const i = index.get(node.name)!;
    const g = gltfNodes[i];
    if (!node.skin || g.skin === undefined) continue;
    if (node.children.length === 0) {
      const parent = order.find((p) => p.children.includes(node));
      if (parent) {
        const pg = gltfNodes[index.get(parent.name)!];
        pg.children = (pg.children as number[]).filter((c) => c !== i);
        if (pg.children.length === 0) delete pg.children;
        extraRoots.push(i);
      }
      delete g.translation; delete g.rotation; delete g.scale;
    } else {
      const holder = gltfNodes.length;
      gltfNodes.push({ name: `${node.name}Skin`, mesh: g.mesh, skin: g.skin });
      delete g.mesh; delete g.skin;
      meshNode.set(node.name, holder);
      extraRoots.push(holder);
    }
  }

  // Animations: every frame of each clip, rig-solved when baking.
  const clipNames = options.timelines ?? [
    ...new Set([
      ...Object.values(scene.states).map((s) => s.timeline).filter((t): t is string => typeof t === "string"),
      ...Object.values(scene.actions).map((a) => a.timeline),
      ...scene.layers.map((l) => l.timeline).filter((t): t is string => typeof t === "string"),
      ...(scene.idle ? [scene.idle.timeline] : []),
    ]),
  ];
  const animations: Json[] = [];
  for (const name of clipNames) {
    if (!doc.timelines[name]) { warnings.push(`No timeline "${name}"`); continue; }
    const action = Object.values(scene.actions).find((a) => a.timeline === name);
    const tl = prepareTimeline(doc, name, { params: { ...params, ...(action ? resolveScene3DActionParams(scene, action, undefined, undefined) : {}) }, ...(options.resolveColor ? { resolveColor: options.resolveColor } : {}) });
    const ownerState = Object.entries(scene.states).find(([, s]) => s.timeline === name)?.[0];
    const over = ownerState ? evaluateScene3DState(scene, ownerState) : evaluateScene3DState(scene, stateName);
    const frames = Math.max(1, Math.round(tl.duration));
    const poses: Scene3DEvaluatedPose[] = [];
    for (let f = 0; f <= frames; f++) {
      const frame = sampleTimeline(tl, Math.min(f, tl.duration));
      poses.push(solve(action ? evaluateScene3DActionFrame(scene, over, action, frame) : evaluateScene3DIdleFrame(scene, over, frame)));
    }
    const times = poses.map((_, f) => f / fps);
    const input = bin.accessor(times, "SCALAR", 5126, { minmax: true });
    const samplers: Json[] = [], channels: Json[] = [];
    for (const node of order) {
      const trsPerFrame = poses.map((p) => nodeTRS(node, p.nodes[node.name] ?? node.base));
      const differs = (get: (x: { t: V3; r: Q; s: V3 }) => number[], tol: number) => {
        const first = get(trsPerFrame[0]!);
        const rest = get(nodeTRS(node, restPose.nodes[node.name] ?? node.base));
        return trsPerFrame.some((x) => get(x).some((v, k) => Math.abs(v - first[k]!) > tol || Math.abs(v - rest[k]!) > tol));
      };
      const add = (path: string, values: number[], type: "VEC3" | "VEC4" | "SCALAR") => {
        samplers.push({ input, output: bin.accessor(values, type, 5126), interpolation: "LINEAR" });
        channels.push({ sampler: samplers.length - 1, target: { node: index.get(node.name)!, path } });
      };
      if (node.skin) {
        // glTF ignores a skinned mesh node's transform; its joints carry the motion.
      } else {
        if (differs((x) => x.t, 1e-6)) add("translation", trsPerFrame.flatMap((x) => x.t), "VEC3");
        if (differs((x) => x.r, 1e-6)) {
          let prev: Q = trsPerFrame[0]!.r;
          add("rotation", trsPerFrame.flatMap((x) => {
            const q = prev[0] * x.r[0] + prev[1] * x.r[1] + prev[2] * x.r[2] + prev[3] * x.r[3] < 0 ? (x.r.map((v) => -v) as Q) : x.r;
            prev = q;
            return q;
          }), "VEC4");
        }
        if (differs((x) => x.s, 1e-6)) add("scale", trsPerFrame.flatMap((x) => x.s), "VEC3");
      }
      const tn = morphNodes.get(node.name);
      if (tn) {
        const ws = poses.map((p) => tn.map((k) => (p.nodes[node.name] ?? node.base).morphWeights?.[k] ?? 0));
        if (ws.some((w) => w.some((v, k) => Math.abs(v - ws[0]![k]!) > 1e-6))) {
          samplers.push({ input, output: bin.accessor(ws.flat(), "SCALAR", 5126), interpolation: "LINEAR" });
          channels.push({ sampler: samplers.length - 1, target: { node: meshNode.get(node.name)!, path: "weights" } });
        }
      }
      if (poses.some((p) => (p.nodes[node.name] ?? node.base).visible !== (restPose.nodes[node.name] ?? node.base).visible)) {
        warnings.push(`"${node.name}" changes visibility in "${name}"; glTF animations can't hide nodes`);
      }
    }
    if (channels.length > 0) animations.push({ name, samplers, channels });
  }

  // Camera as a glTF camera node looking down its -Z.
  const cam = scene.camera;
  const fwd = vnorm(vsub(cam.lookAt as V3, cam.position as V3));
  const zAxis: V3 = [-fwd[0], -fwd[1], -fwd[2]];
  let xAxis = vnorm(vcross([0, 1, 0], zAxis));
  if (vlen(xAxis) < 1e-6) xAxis = [1, 0, 0];
  const yAxis = vcross(zAxis, xAxis);
  const camQ = qFromRows([xAxis[0], yAxis[0], zAxis[0], xAxis[1], yAxis[1], zAxis[1], xAxis[2], yAxis[2], zAxis[2]]);
  const cameraNode = gltfNodes.length;
  gltfNodes.push({ name: "camera", camera: 0, translation: (cam.position as V3).map(r6), rotation: camQ.map(r6) });

  const usedExtensions = [...new Set(gltfMaterials.flatMap((m) => Object.keys(m.extensions ?? {})))];
  const binBytes = bin.bytes();
  const json: Json = {
    asset: { version: "2.0", generator: "Agimator scene3d glTF exporter" },
    scene: 0,
    scenes: [{ name: doc.name, nodes: [...new Set([...scene.nodes.map((n) => index.get(n.name)!), ...extraRoots]), cameraNode] }],
    nodes: gltfNodes,
    ...(meshes.length > 0 ? { meshes } : {}),
    ...(gltfMaterials.length > 0 ? { materials: gltfMaterials } : {}),
    ...(skins.length > 0 ? { skins } : {}),
    ...(animations.length > 0 ? { animations } : {}),
    cameras: [{ type: "perspective", perspective: { yfov: r6((cam.fov * Math.PI) / 180), znear: r6(Math.max(1e-4, cam.near)), ...(Number.isFinite(cam.far) ? { zfar: r6(cam.far) } : {}) } }],
    ...(usedExtensions.length > 0 ? { extensionsUsed: usedExtensions } : {}),
    buffers: [{ byteLength: binBytes.length }],
    bufferViews: bin.bufferViews,
    accessors: bin.accessors,
  };
  if (binBytes.length === 0) { delete json.buffers; delete json.bufferViews; delete json.accessors; }
  warnings.push("Lights aren't exported; glTF viewers bring their own");
  const glb = writeGlb(json, binBytes);
  return { glb, json, warnings, stats: { nodes: gltfNodes.length, meshes: meshes.length, skins: skins.length, animations: animations.length, bytes: glb.length } };
}

// MARK: - Retargeting

const HUMANOID_PARTS: Record<string, string[]> = {
  hips: ["hips", "hip", "pelvis"],
  spine: ["spine", "spine0", "spine00", "spine01", "abdomen", "torso"],
  chest: ["spine1", "spine02", "chest"],
  upperChest: ["spine2", "spine03", "upperchest"],
  neck: ["neck", "neck1", "neck01"],
  head: ["head"],
  shoulder: ["shoulder", "clavicle", "collar", "collarbone"],
  upperArm: ["arm", "upperarm", "uparm"],
  lowerArm: ["forearm", "lowerarm", "elbow", "loarm"],
  hand: ["hand", "wrist"],
  upperLeg: ["upleg", "upperleg", "thigh", "uleg"],
  lowerLeg: ["leg", "lowerleg", "shin", "calf", "knee", "loleg"],
  foot: ["foot", "ankle"],
  toes: ["toebase", "toe", "toes", "ball"],
};
const ALIAS = new Map<string, string>();
for (const [part, aliases] of Object.entries(HUMANOID_PARTS)) for (const a of aliases) ALIAS.set(a, part);

/**
 * A bone's humanoid key, `L:upperArm`, `hips`, …, or for bones outside the table (fingers, ears) `L:#index1` from its
 * side and normalized name: `mixamorig:LeftForeArm`, `forearm_l`, `lowerArmL` and `LeftLowerArm` all give `L:lowerArm`.
 */
export function humanoidBoneKey(name: string): string {
  let base = name.replace(/^.*[:|]/, "").replace(/^(?:mixamorig[_.\- ]*|(?:armature|bip0?1|def|rig)[_.\- ]+)/i, "");
  let side = "";
  const sides: Array<[RegExp, string]> = [
    [/^(?:left|Left|LEFT)(?=[A-Z_.\- ]|$)/, "L"], [/^l(?=[_.\- ])/i, "L"], [/^L(?=[A-Z])/, "L"],
    [/^(?:right|Right|RIGHT)(?=[A-Z_.\- ]|$)/, "R"], [/^r(?=[_.\- ])/i, "R"], [/^R(?=[A-Z])/, "R"],
    [/[_.\- ]?left$/i, "L"], [/[_.\- ]l$/i, "L"], [/(?<=[a-z0-9])L$/, "L"],
    [/[_.\- ]?right$/i, "R"], [/[_.\- ]r$/i, "R"], [/(?<=[a-z0-9])R$/, "R"],
  ];
  for (const [re, s] of sides) {
    if (re.test(base)) { side = s; base = base.replace(re, ""); break; }
  }
  const norm = base.toLowerCase().replace(/[^a-z0-9]/g, "");
  const part = ALIAS.get(norm);
  return `${side ? `${side}:` : ""}${part ?? `#${norm}`}`;
}

export interface RetargetOptions {
  /** Clip name or index in the source (default: the first). */
  clip?: string | number;
  /** Timeline name to write (default: the clip's identifier). */
  name?: string;
  /** Explicit source bone → target joint names; they win over automatic matching. */
  map?: Record<string, string>;
  /** `full` (default) carries hip translation scaled by leg length, `inPlace` keeps only its height, `none` drops it. */
  rootMotion?: "full" | "inPlace" | "none";
  /** Align each target bone to the source's rest direction before applying motion, so T-pose clips fit A-pose rigs (default true). */
  restAlign?: boolean;
  /** The target state the timeline plays over (default: the initial state). */
  state?: string;
  fps?: number;
}

export interface RetargetResult {
  name: string;
  timeline: Json;
  /** Target joint → source bone. */
  mapped: Record<string, string>;
  unmappedTarget: string[];
  unmappedSource: string[];
  warnings: string[];
}

/**
 * Retargets a source glTF clip onto a scene3d document's joints (spec/scene3d.md §5.7): each mapped joint takes the
 * source bone's world-space rotation change from its rest pose, applied to the joint's own rest world rotation (after
 * aligning the rest bone directions), then converted back to local rotate tracks over the target state.
 */
export function retargetGltfClip(doc: Document, source: GltfAsset, options: RetargetOptions = {}): RetargetResult {
  if (!doc.scene3d) throw new Error(`"${doc.name}" has no scene3d`);
  const warnings: string[] = [];
  const clip =
    typeof options.clip === "number" ? source.clips[options.clip] :
    typeof options.clip === "string" ? source.clips.find((c) => c.name === options.clip || gltfIdentifier(c.name, "") === options.clip) :
    source.clips[0];
  if (!clip) throw new Error(source.clips.length === 0 ? "The source has no animations" : `No clip "${String(options.clip)}"; the source has ${source.clips.map((c) => `"${c.name}"`).join(", ")}`);
  const scene = prepareScene3D(doc.scene3d, {}, { defaultParams: doc.params });
  const fps = options.fps ?? doc.fps;
  const stateName = options.state ?? scene.initialState;
  const restPose = evaluateScene3DState(scene, stateName);
  const tWorlds = scene3DWorldMatrices(scene, restPose.nodes);
  const joints = Object.values(scene.nodeMap).filter((n) => n.type === "joint");
  if (joints.length === 0) throw new Error(`"${doc.name}" has no joints to retarget onto`);

  // Source skeleton: skin joints, else every node.
  const skinJoints = new Set<number>(((source.file.json.skins ?? []) as Json[]).flatMap((s) => s.joints as number[]));
  // Bone ends (meshless leaves under a joint, like Mixamo's `HeadTop_End`) count too, matching the importer.
  const sourceBones = source.nodes.filter((n) =>
    skinJoints.size === 0 || skinJoints.has(n.index) ||
    (n.mesh === undefined && n.children.length === 0 && n.parent !== null && skinJoints.has(n.parent)));
  const sourceByKey = new Map<string, GltfNodeInfo>();
  for (const b of sourceBones) {
    const k = humanoidBoneKey(b.name);
    if (!sourceByKey.has(k)) sourceByKey.set(k, b);
  }
  const sourceByName = new Map(source.nodes.map((n) => [n.name, n]));
  const mapped = new Map<string, GltfNodeInfo>(); // target joint → source bone
  for (const [src, tgt] of Object.entries(options.map ?? {})) {
    const b = sourceByName.get(src);
    if (!b) warnings.push(`map: the source has no bone "${src}"`);
    else if (!scene.nodeMap[tgt] || scene.nodeMap[tgt]!.type !== "joint") warnings.push(`map: "${tgt}" isn't a joint of "${doc.name}"`);
    else mapped.set(tgt, b);
  }
  const taken = new Set([...mapped.values()].map((b) => b.index));
  for (const j of joints) {
    if (mapped.has(j.name)) continue;
    const b = sourceByKey.get(humanoidBoneKey(j.name));
    if (b && !taken.has(b.index)) { mapped.set(j.name, b); taken.add(b.index); }
  }
  if (mapped.size === 0) throw new Error(`No joint of "${doc.name}" matches a source bone by name; pass map: { "<source bone>": "<joint>" }`);

  // Source rest and per-frame worlds.
  const restLocals = source.nodes.map((n) => trs(n.t, n.r, n.s));
  const sRestW = worldsOf(source, restLocals);
  const frames = Math.max(1, Math.round(clip.duration * fps));
  const sW: M4[][] = [];
  for (let f = 0; f <= frames; f++) {
    const p = poseAt(source, clip, f / fps);
    sW.push(worldsOf(source, source.nodes.map((_, i) => trs(p.t[i]!, p.r[i]!, p.s[i]!))));
  }

  // Rest alignment: the shortest rotation taking the target bone's rest direction onto the source bone's.
  const align = new Map<string, Q>();
  const posOf = (m: M4): V3 => [m[12]!, m[13]!, m[14]!];
  for (const [tName, b] of mapped) {
    if (options.restAlign === false) { align.set(tName, [0, 0, 0, 1]); continue; }
    const node = scene.nodeMap[tName]!;
    const tw = tWorlds.get(tName)!;
    const tDir = vsub(scene3DNodeTail(scene, node, tWorlds) as V3, scene3DNodeHead(node, tw) as V3);
    const firstChildJoint = node.children.find((c) => c.type === "joint");
    const srcChild = (firstChildJoint && mapped.get(firstChildJoint.name)) ?? (b.children.length > 0 ? source.nodes[b.children[0]!] : undefined);
    const sDir = srcChild ? vsub(posOf(sRestW[srcChild.index]!), posOf(sRestW[b.index]!)) : ([0, 0, 0] as V3);
    align.set(tName, vlen(tDir) > 1e-6 && vlen(sDir) > 1e-6 ? qBetween(tDir, sDir) : [0, 0, 0, 1]);
  }

  // Root motion: the hips' world displacement, scaled by hip height above the lowest joint.
  const hipsTarget = [...mapped.entries()].find(([t]) => humanoidBoneKey(t) === "hips")?.[0] ?? [...mapped.keys()].find((t) => {
    for (let p = Object.values(scene.nodeMap).find((n) => n.children.some((c) => c.name === t)); p; p = Object.values(scene.nodeMap).find((n) => n.children.includes(p!))) {
      if (mapped.has(p.name)) return false;
    }
    return true;
  });
  const rootMode = options.rootMotion ?? "full";
  let hipScale = 1;
  if (hipsTarget) {
    const sb = mapped.get(hipsTarget)!;
    const sFloor = Math.min(...sourceBones.map((b) => posOf(sRestW[b.index]!)[1]));
    const tFloor = Math.min(...joints.map((j) => scene3DNodeHead(j, tWorlds.get(j.name)!)[1]));
    const sh = posOf(sRestW[sb.index]!)[1] - sFloor, th = scene3DNodeHead(scene.nodeMap[hipsTarget]!, tWorlds.get(hipsTarget)!)[1] - tFloor;
    if (sh > 1e-6 && th > 1e-6) hipScale = th / sh;
    else warnings.push("Couldn't measure hip heights; root motion isn't scaled");
  }

  // Per frame: world rotations down the target hierarchy, then local Euler deltas.
  const order: Scene3DNode[] = [];
  const walk = (list: Scene3DNode[]) => { for (const n of list) { order.push(n); walk(n.children); } };
  walk(scene.nodes);
  const parentOf = new Map<string, Scene3DNode | null>();
  const setParents = (list: Scene3DNode[], parent: Scene3DNode | null) => { for (const n of list) { parentOf.set(n.name, parent); setParents(n.children, n); } };
  setParents(scene.nodes, null);
  const restLocalQ = new Map(order.map((n) => {
    const t = restPose.nodes[n.name] ?? n.base;
    return [n.name, qFromEuler(t.rotateX, t.rotateY, t.rotateZ)] as const;
  }));
  const tRestWQ = new Map(order.map((n) => [n.name, rotOf(tWorlds.get(n.name)!)] as const));
  const values = new Map<string, V3[]>();
  const hipDeltas: V3[] = [];
  const prevE = new Map<string, V3>();
  for (let f = 0; f <= frames; f++) {
    const wq = new Map<string, Q>();
    for (const n of order) {
      const parent = parentOf.get(n.name);
      const pq = parent ? wq.get(parent.name)! : rotOf(mul(tWorlds.get(n.name)!, invert(scene3DLocalTRS(n, restPose.nodes[n.name] ?? n.base))));
      const b = mapped.get(n.name);
      if (b) {
        const delta = qmul(rotOf(sW[f]![b.index]!), qconj(rotOf(sRestW[b.index]!)));
        const world = qnorm(qmul(qmul(delta, align.get(n.name)!), tRestWQ.get(n.name)!));
        wq.set(n.name, world);
        const local = qnorm(qmul(qconj(pq), world));
        const t = restPose.nodes[n.name] ?? n.base;
        const base: V3 = [t.rotateX, t.rotateY, t.rotateZ];
        const e = eulerFromQuat(local, prevE.get(n.name) ?? base);
        prevE.set(n.name, e);
        const list = values.get(n.name) ?? [];
        list.push([e[0] - base[0], e[1] - base[1], e[2] - base[2]]);
        values.set(n.name, list);
      } else {
        wq.set(n.name, qnorm(qmul(pq, restLocalQ.get(n.name)!)));
      }
    }
    if (hipsTarget && rootMode !== "none") {
      const sb = mapped.get(hipsTarget)!;
      const d = vsub(posOf(sW[f]![sb.index]!), posOf(sRestW[sb.index]!)).map((v) => v * hipScale) as V3;
      if (rootMode === "inPlace") { d[0] = 0; d[2] = 0; }
      const parent = parentOf.get(hipsTarget);
      const pw = parent ? tWorlds.get(parent.name)! : ident();
      hipDeltas.push(xd(invert(pw), d));
    }
  }

  const tracks: Json[] = [];
  const size = Math.max(1e-3, ...joints.map((j) => vlen(scene3DNodeHead(j, tWorlds.get(j.name)!) as V3)));
  for (const [name, list] of values) {
    for (let k = 0; k < 3; k++) {
      const tr = trackOf(name, ["rotateX", "rotateY", "rotateZ"][k]!, list.map((v) => v[k]!), 1e-4, 0);
      if (tr) tracks.push(tr);
    }
  }
  if (hipsTarget && hipDeltas.length > 0) {
    for (let k = 0; k < 3; k++) {
      const tr = trackOf(hipsTarget, ["translateX", "translateY", "translateZ"][k]!, hipDeltas.map((v) => v[k]!), 1e-5 * size, 0);
      if (tr) tracks.push(tr);
    }
  }
  for (const c of scene.rigConstraints) {
    const chain = c.type === "ik" ? (c as { chain: string[] }).chain : [];
    const hit = chain.filter((n) => mapped.has(n));
    if (hit.length > 0) warnings.push(`The ik constraint on ${chain.join(" → ")} overrides the retargeted ${hit.join(", ")}; lower its weight or remove it to see the clip's legs`);
  }
  const name = options.name ?? gltfIdentifier(clip.name, "retargeted");
  const mappedOut = Object.fromEntries([...mapped].map(([t, b]) => [t, b.name]));
  return {
    name,
    timeline: { duration: frames, tracks },
    mapped: mappedOut,
    unmappedTarget: joints.map((j) => j.name).filter((n) => !mapped.has(n)),
    unmappedSource: sourceBones.filter((b) => !taken.has(b.index)).map((b) => b.name),
    warnings,
  };
}

/** A node's local matrix with its pivot, for recovering a parent's world from a child's. */
function scene3DLocalTRS(node: Scene3DNode, t: Scene3DNodeTransform): M4 {
  const p = nodeTRS(node, t);
  return trs(p.t, p.r, p.s);
}

/** JSON Patch operations that turn `current` (a document's raw JSON) into `next`, top-level key by key. */
export function replaceDocumentPatch(current: Record<string, Json>, next: Record<string, Json>): Json[] {
  const ops: Json[] = [];
  for (const k of Object.keys(current)) if (!(k in next) && k !== "name") ops.push({ op: "remove", path: `/${k}` });
  for (const [k, v] of Object.entries(next)) if (k !== "name") ops.push({ op: "add", path: `/${k}`, value: v });
  return ops;
}
