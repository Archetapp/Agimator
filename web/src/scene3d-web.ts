import type { Scene3DFrameProfiler } from "./scene3d-profiler.js";
import {
  evaluateComponentBindings,
  resolveBlendConfig,
  type BindingSpringState,
  type ComponentPointer,
} from "./component-bindings.js";
import type { ToneMapping } from "./tone-mapping.js";
import {
  applyComponentTimeline,
  prepareComponentTimeline,
  sampleComponentTimeline,
} from "./component-timeline.js";
import { isWaveLook, resolvedPathData } from "./component-wave.js";
import { componentLooks, componentState, layoutComponent, resolveProps, type Look, type PropValue } from "./component.js";
import { sampleTimeline } from "./evaluate.js";
import { Player, animationFrameClock, type Clock } from "./player.js";
import { prepareTimeline } from "./prepare.js";
import {
  applyScene3DLayer,
  blendScene3DPoses,
  scene3DLayerActive,
  type Scene3DLayer,
  classifyExtrudeContours,
  evaluateExtrudeMesh,
  evaluateExtrudeShapes,
  evaluateMorphedCustomMesh,
  evaluateMorphedLatheMesh,
  evaluatePeelingSheetMesh,
  evaluateScene3DActionFrame,
  evaluateScene3DBindings,
  evaluateScene3DIdleFrame,
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  scene3dNodeWorldMatrices,
  evaluateScene3DTransitionFrame,
  evaluateScene3DTransitionToPose,
  evaluateSubdividedPlaneMesh,
  evaluateTorusMesh,
  evaluateMorphedTubeMesh,
  evaluateWaveSphereMesh,
  findScene3DTransition,
  matchScene3DPress,
  matchScene3DTap,
  parseSvgPathContours,
  prepareScene3D,
  raycastScene3D,
  resolveScene3DActionParams,
  type Scene3D,
  type Scene3DEvaluatedPose,
  type Scene3DIndexedMesh,
  type Scene3DMaterial,
  type Scene3DNode,
  type Scene3DNodeTransform,
  type Vec3,
} from "./scene3d.js";
import type { Theme } from "./theme.js";
import type { ColorResolver, Document, Frame, RGBA } from "./types.js";
import { SCENE3D_FRAG_SRC, SCENE3D_VERT_SRC } from "./scene3d-shaders.js";
import { Scene3DRigState, scene3DPivotTranslation, scene3DSkinKey, solveScene3DRig } from "./scene3d-rig.js";
import {
  buildScene3DFurGroom,
  buildScene3DFurStrands,
  scene3dFurColliders,
  scene3dFurShellCount,
  Scene3DFurDynamics,
  updateScene3DFurStrandSurface,
  type Scene3DFurCollider,
  type Scene3DFurStrands,
  type Scene3DFurMotionUniforms,
} from "./scene3d-fur.js";

// MARK: - Minimal 4x4 Column-Major Matrix Math

type Mat4 = Float32Array;

function mat4Identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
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

function mat4Perspective(fovDeg: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(((fovDeg * Math.PI) / 180) * 0.5);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / Math.max(aspect, 0.001);
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

function mat4LookAt(eye: Vec3, center: Vec3, up: Vec3 = [0, 1, 0]): Mat4 {
  let zx = eye[0] - center[0];
  let zy = eye[1] - center[1];
  let zz = eye[2] - center[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const m = new Float32Array(16);
  m[0] = xx; m[1] = yx; m[2] = zx; m[3] = 0;
  m[4] = xy; m[5] = yy; m[6] = zy; m[7] = 0;
  m[8] = xz; m[9] = yz; m[10] = zz; m[11] = 0;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

function mat4TRS(
  tx: number, ty: number, tz: number,
  rx: number, ry: number, rz: number,
  sx: number, sy: number, sz: number,
): Mat4 {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);

  // SceneKit Euler order: Rz * Ry * Rx
  const r00 = cz * cy;
  const r01 = cz * syr * sxr - szr * cx;
  const r02 = cz * syr * cx + szr * sxr;
  const r10 = szr * cy;
  const r11 = szr * syr * sxr + cz * cx;
  const r12 = szr * syr * cx - cz * sxr;
  const r20 = -syr;
  const r21 = cy * sxr;
  const r22 = cy * cx;

  const m = new Float32Array(16);
  m[0] = r00 * sx; m[1] = r10 * sx; m[2] = r20 * sx; m[3] = 0;
  m[4] = r01 * sy; m[5] = r11 * sy; m[6] = r21 * sy; m[7] = 0;
  m[8] = r02 * sz; m[9] = r12 * sz; m[10] = r22 * sz; m[11] = 0;
  m[12] = tx; m[13] = ty; m[14] = tz; m[15] = 1;
  return m;
}

function mat3NormalFromMat4(m: Mat4): Float32Array {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!;
  const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!;
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  let det = a00 * b01 + a01 * b11 + a02 * b21;
  if (Math.abs(det) < 1e-8) {
    return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  }
  det = 1 / det;
  // Inverse-transpose in column-major order
  return new Float32Array([
    b01 * det,
    b11 * det,
    b21 * det,
    (-a22 * a01 + a02 * a21) * det,
    (a22 * a00 - a02 * a20) * det,
    (-a21 * a00 + a01 * a20) * det,
    (a12 * a01 - a02 * a11) * det,
    (-a12 * a00 + a02 * a10) * det,
    (a11 * a00 - a01 * a10) * det,
  ]);
}

// MARK: - Primitive Mesh Builders

export interface SubMesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array | Uint32Array;
  materialSlot: number;
}

/**
 * Per-vertex tangents for the canonical shader's `aTangent` (spec/scene3d.md §4.1): the direction in which texture u
 * grows, from each triangle's dP/du weighted by its area, summed across vertices that share a position and normal
 * (UV seams), made perpendicular to the vertex normal and normalized. Vertices whose triangles have no usable UVs get zero, which the shader replaces with a tangent around world up.
 * Android `computeVertexTangents` is the same algorithm.
 */
export function computeVertexTangents(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  uvs: ArrayLike<number>,
  indices: ArrayLike<number>,
  weld: ReadonlyArray<ArrayLike<number>> = scene3dTangentWeld(positions, normals),
): Float32Array {
  const n = Math.floor(positions.length / 3);
  const acc = new Float64Array(n * 3);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const i0 = indices[t]!, i1 = indices[t + 1]!, i2 = indices[t + 2]!;
    const e1x = positions[i1 * 3]! - positions[i0 * 3]!, e1y = positions[i1 * 3 + 1]! - positions[i0 * 3 + 1]!, e1z = positions[i1 * 3 + 2]! - positions[i0 * 3 + 2]!;
    const e2x = positions[i2 * 3]! - positions[i0 * 3]!, e2y = positions[i2 * 3 + 1]! - positions[i0 * 3 + 1]!, e2z = positions[i2 * 3 + 2]! - positions[i0 * 3 + 2]!;
    const du1 = (uvs[i1 * 2] ?? 0) - (uvs[i0 * 2] ?? 0), dv1 = (uvs[i1 * 2 + 1] ?? 0) - (uvs[i0 * 2 + 1] ?? 0);
    const du2 = (uvs[i2 * 2] ?? 0) - (uvs[i0 * 2] ?? 0), dv2 = (uvs[i2 * 2 + 1] ?? 0) - (uvs[i0 * 2 + 1] ?? 0);
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-12) continue;
    // dP/du = (e1·dv2 − e2·dv1) / det; scaling by |det| instead weights each triangle by its UV area's share.
    const s = Math.sign(det);
    const tx = (e1x * dv2 - e2x * dv1) * s, ty = (e1y * dv2 - e2y * dv1) * s, tz = (e1z * dv2 - e2z * dv1) * s;
    for (let k = 0; k < 3; k++) {
      const o = (k === 0 ? i0 : k === 1 ? i1 : i2) * 3;
      acc[o] = acc[o]! + tx;
      acc[o + 1] = acc[o + 1]! + ty;
      acc[o + 2] = acc[o + 2]! + tz;
    }
  }
  // Weld: vertices split only by a UV seam (same position and normal) share one tangent, so the seam's two copies,
  // each seeing only its own side's triangles, don't disagree by half a segment.
  for (const list of weld) {
    let sx = 0, sy = 0, sz = 0;
    for (let k = 0; k < list.length; k++) { const i = list[k]!; sx += acc[i * 3]!; sy += acc[i * 3 + 1]!; sz += acc[i * 3 + 2]!; }
    for (let k = 0; k < list.length; k++) { const i = list[k]!; acc[i * 3] = sx; acc[i * 3 + 1] = sy; acc[i * 3 + 2] = sz; }
  }
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const nx = normals[i * 3] ?? 0, ny = normals[i * 3 + 1] ?? 0, nz = normals[i * 3 + 2] ?? 0;
    const d = acc[i * 3]! * nx + acc[i * 3 + 1]! * ny + acc[i * 3 + 2]! * nz;
    const x = acc[i * 3]! - nx * d, y = acc[i * 3 + 1]! - ny * d, z = acc[i * 3 + 2]! - nz * d;
    const len = Math.hypot(x, y, z);
    if (len > 1e-9) {
      out[i * 3] = x / len;
      out[i * 3 + 1] = y / len;
      out[i * 3 + 2] = z / len;
    }
  }
  return out;
}

/**
 * The seam groups `computeVertexTangents` welds: vertices sharing a position and normal (to 1e-4), two or more to a
 * group. They depend only on how a mesh is built, so a mesh that deforms without tearing (a skin) can keep its own.
 */
export function scene3dTangentWeld(positions: ArrayLike<number>, normals: ArrayLike<number>): number[][] {
  const n = Math.floor(positions.length / 3);
  const groups = new Map<string, number[]>();
  const q = (x: number) => Math.round(x * 1e4);
  for (let i = 0; i < n; i++) {
    const key = `${q(positions[i * 3]!)},${q(positions[i * 3 + 1]!)},${q(positions[i * 3 + 2]!)},${q(normals[i * 3] ?? 0)},${q(normals[i * 3 + 1] ?? 0)},${q(normals[i * 3 + 2] ?? 0)}`;
    const list = groups.get(key);
    if (list) list.push(i);
    else groups.set(key, [i]);
  }
  return [...groups.values()].filter((list) => list.length > 1);
}

function indexedToSubMesh(mesh: Scene3DIndexedMesh): SubMesh {
  const maxIdx = mesh.positions.length / 3;
  return {
    positions: new Float32Array(mesh.positions),
    normals: new Float32Array(mesh.normals),
    uvs: new Float32Array(mesh.uvs),
    indices: maxIdx > 65535 ? new Uint32Array(mesh.indices) : new Uint16Array(mesh.indices),
    materialSlot: mesh.materialSlot,
  };
}

/**
 * Static `(theta, phi, pole)` lattice for a `waveSphere` (uDeformMode 1 in VERT_SRC deforms it), tessellated
 * exactly like `evaluateWaveSphereMesh` once `latSegments` is resolved.
 */
export function buildWaveSphereLattice(segments: number, latSegments: number): SubMesh {
  const lon = Math.max(8, Math.round(segments));
  const lat = Math.max(6, Math.round(latSegments));
  const stride = lon + 1;
  const vCount = (lat + 1) * stride;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  for (let j = 0; j <= lat; j++) {
    const v = j / lat;
    const pole = j === 0 ? 1 : j === lat ? -1 : 0;
    for (let i = 0; i <= lon; i++) {
      const u = i / lon;
      const idx = j * stride + i;
      positions[idx * 3] = v * Math.PI;
      positions[idx * 3 + 1] = u * Math.PI * 2;
      positions[idx * 3 + 2] = pole;
      normals[idx * 3 + 2] = 1;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }
  const indices = vCount > 65535 ? new Uint32Array(lat * lon * 6) : new Uint16Array(lat * lon * 6);
  let k = 0;
  for (let j = 0; j < lat; j++) {
    for (let i = 0; i < lon; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  return { positions, normals, uvs, indices, materialSlot: 0 };
}

export function buildBoxSubMeshes(w: number, h: number, d: number, chamferRadius = 0): SubMesh[] {
  const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
  const r = Math.max(0, Math.min(chamferRadius, hw * 0.98, hh * 0.98, hd * 0.98));
  if (r <= 1e-5) {
    const faces: Array<{ pos: number[]; norm: [number, number, number]; slot: number }> = [
      // 0: front (+Z)
      { pos: [-hw, -hh, hd, hw, -hh, hd, hw, hh, hd, -hw, hh, hd], norm: [0, 0, 1], slot: 0 },
      // 1: right (+X)
      { pos: [hw, -hh, hd, hw, -hh, -hd, hw, hh, -hd, hw, hh, hd], norm: [1, 0, 0], slot: 1 },
      // 2: back (-Z)
      { pos: [hw, -hh, -hd, -hw, -hh, -hd, -hw, hh, -hd, hw, hh, -hd], norm: [0, 0, -1], slot: 2 },
      // 3: left (-X)
      { pos: [-hw, -hh, -hd, -hw, -hh, hd, -hw, hh, hd, -hw, hh, -hd], norm: [-1, 0, 0], slot: 3 },
      // 4: top (+Y)
      { pos: [-hw, hh, hd, hw, hh, hd, hw, hh, -hd, -hw, hh, -hd], norm: [0, 1, 0], slot: 4 },
      // 5: bottom (-Y)
      { pos: [-hw, -hh, -hd, hw, -hh, -hd, hw, -hh, hd, -hw, -hh, hd], norm: [0, -1, 0], slot: 5 },
    ];
    return faces.map((f) => ({
      positions: new Float32Array(f.pos),
      normals: new Float32Array([...f.norm, ...f.norm, ...f.norm, ...f.norm]),
      uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      materialSlot: f.slot,
    }));
  }

  // Smooth chamfered box: subdivide each face with stops concentrated across the bevel arcs and project onto rounded-box SDF
  const ix = Math.max(0, hw - r);
  const iy = Math.max(0, hh - r);
  const iz = Math.max(0, hd - r);
  const axisStops = (half: number, inner: number): number[] => {
    const k = 4;
    const out: number[] = [];
    for (let i = 0; i <= k; i++) out.push(-half + (r * i) / k);
    if (inner > 1e-5) out.push(0);
    for (let i = 0; i <= k; i++) out.push(inner + (r * i) / k);
    // Deduplicate near-identical stops
    const uniq: number[] = [];
    for (const v of out) {
      if (uniq.length === 0 || Math.abs(v - uniq.at(-1)!) > 1e-6) uniq.push(v);
    }
    return uniq;
  };
  const xs = axisStops(hw, ix);
  const ys = axisStops(hh, iy);
  const zs = axisStops(hd, iz);

  const project = (px: number, py: number, pz: number, fallbackN: Vec3): { p: Vec3; n: Vec3 } => {
    const cx = Math.max(-ix, Math.min(ix, px));
    const cy = Math.max(-iy, Math.min(iy, py));
    const cz = Math.max(-iz, Math.min(iz, pz));
    let dx = px - cx, dy = py - cy, dz = pz - cz;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-7) {
      dx /= len; dy /= len; dz /= len;
    } else {
      [dx, dy, dz] = fallbackN;
    }
    return { p: [cx + dx * r, cy + dy * r, cz + dz * r], n: [dx, dy, dz] };
  };

  const buildFace = (
    uStops: number[],
    vStops: number[],
    toPos: (u: number, v: number) => Vec3,
    fallbackN: Vec3,
    slot: number,
  ): SubMesh => {
    const cols = uStops.length;
    const rows = vStops.length;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const uMin = uStops[0]!, uSpan = Math.max(uStops.at(-1)! - uMin, 1e-5);
    const vMin = vStops[0]!, vSpan = Math.max(vStops.at(-1)! - vMin, 1e-5);
    for (let j = 0; j < rows; j++) {
      const vVal = vStops[j]!;
      for (let i = 0; i < cols; i++) {
        const uVal = uStops[i]!;
        const rawP = toPos(uVal, vVal);
        const { p, n } = project(rawP[0], rawP[1], rawP[2], fallbackN);
        positions.push(p[0], p[1], p[2]);
        normals.push(n[0], n[1], n[2]);
        uvs.push((uVal - uMin) / uSpan, 1 - (vVal - vMin) / vSpan);
      }
    }
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      uvs: new Float32Array(uvs),
      indices: new Uint16Array(indices),
      materialSlot: slot,
    };
  };

  return [
    // 0: front (+Z): u = +X, v = +Y
    buildFace(xs, ys, (u, v) => [u, v, hd], [0, 0, 1], 0),
    // 1: right (+X): u = -Z, v = +Y
    buildFace([...zs].reverse(), ys, (u, v) => [hw, v, u], [1, 0, 0], 1),
    // 2: back (-Z): u = -X, v = +Y
    buildFace([...xs].reverse(), ys, (u, v) => [u, v, -hd], [0, 0, -1], 2),
    // 3: left (-X): u = +Z, v = +Y
    buildFace(zs, ys, (u, v) => [-hw, v, u], [-1, 0, 0], 3),
    // 4: top (+Y): u = +X, v = -Z
    buildFace(xs, [...zs].reverse(), (u, v) => [u, hh, v], [0, 1, 0], 4),
    // 5: bottom (-Y): u = +X, v = +Z
    buildFace(xs, zs, (u, v) => [u, -hh, v], [0, -1, 0], 5),
  ];
}

export function buildRoundedBoardSubMeshes(
  w: number, h: number, d: number, spineRadius: number, outerRadius: number, chamferRadius = 0,
): SubMesh[] {
  const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
  const lr = Math.min(spineRadius, Math.min(w, h) * 0.45);
  const rr = Math.min(outerRadius, Math.min(w, h) * 0.45);
  const segs = 14;
  const ring: Array<[number, number]> = [];
  const addArc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
    for (let i = 0; i <= segs; i++) {
      const a = a0 + ((a1 - a0) * i) / segs;
      ring.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  addArc(hw - rr, -hh + rr, rr, -Math.PI / 2, 0);
  addArc(hw - rr, hh - rr, rr, 0, Math.PI / 2);
  addArc(-hw + lr, hh - lr, lr, Math.PI / 2, Math.PI);
  addArc(-hw + lr, -hh + lr, lr, Math.PI, Math.PI * 1.5);

  if (chamferRadius > 1e-5) {
    return evaluateExtrudeMesh(ring, d, chamferRadius, false).map(indexedToSubMesh);
  }

  const n = ring.length;
  // Front face (slot 0)
  const fPos: number[] = [0, 0, hd];
  const fNorm: number[] = [0, 0, 1];
  const fUv: number[] = [0.5, 0.5];
  const fIdx: number[] = [];
  // Back face (slot 1)
  const bPos: number[] = [0, 0, -hd];
  const bNorm: number[] = [0, 0, -1];
  const bUv: number[] = [0.5, 0.5];
  const bIdx: number[] = [];

  for (let i = 0; i < n; i++) {
    const [x, y] = ring[i]!;
    const u = (x + hw) / w;
    const v = 1 - (y + hh) / h;
    fPos.push(x, y, hd); fNorm.push(0, 0, 1); fUv.push(u, v);
    bPos.push(x, y, -hd); bNorm.push(0, 0, -1); bUv.push(1 - u, v);
    const next = ((i + 1) % n) + 1;
    fIdx.push(0, i + 1, next);
    bIdx.push(0, next, i + 1);
  }

  // Side extrusion (slot 2)
  const sPos: number[] = [];
  const sNorm: number[] = [];
  const sUv: number[] = [];
  const sIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    const [x0, y0] = ring[i]!;
    const [x1, y1] = ring[(i + 1) % n]!;
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const nx = dy / len, ny = -dx / len;
    const base = i * 4;
    const u0 = i / n, u1 = (i + 1) / n;
    sPos.push(x0, y0, hd, x1, y1, hd, x1, y1, -hd, x0, y0, -hd);
    sNorm.push(nx, ny, 0, nx, ny, 0, nx, ny, 0, nx, ny, 0);
    sUv.push(u0, 0, u1, 0, u1, 1, u0, 1);
    sIdx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  return [
    { positions: new Float32Array(fPos), normals: new Float32Array(fNorm), uvs: new Float32Array(fUv), indices: new Uint16Array(fIdx), materialSlot: 0 },
    { positions: new Float32Array(bPos), normals: new Float32Array(bNorm), uvs: new Float32Array(bUv), indices: new Uint16Array(bIdx), materialSlot: 1 },
    { positions: new Float32Array(sPos), normals: new Float32Array(sNorm), uvs: new Float32Array(sUv), indices: new Uint16Array(sIdx), materialSlot: 2 },
  ];
}

export function buildPlaneSubMeshes(w: number, h: number): SubMesh[] {
  const hw = w * 0.5, hh = h * 0.5;
  return [{
    positions: new Float32Array([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    materialSlot: 0,
  }];
}

export function buildCylinderSubMeshes(
  radius: number,
  height: number,
  segs = 72,
  chamferRadius = 0,
  flatShading = false,
): SubMesh[] {
  const nSegs = Math.max(3, Math.round(segs));
  const hh = height * 0.5;
  const bevel = Math.max(0, Math.min(chamferRadius, radius * 0.45, hh * 0.85));
  const capRadius = radius - bevel;

  const sidePos: number[] = [], sideNorm: number[] = [], sideUv: number[] = [], sideIdx: number[] = [];
  const topPos: number[] = [0, hh, 0], topNorm: number[] = [0, 1, 0], topUv: number[] = [0.5, 0.5], topIdx: number[] = [];
  const botPos: number[] = [0, -hh, 0], botNorm: number[] = [0, -1, 0], botUv: number[] = [0.5, 0.5], botIdx: number[] = [];

  // Build profile rings along the barrel (+ optional rounded top/bottom bevel arcs)
  const rings: Array<{ r: number; y: number; nr: number; ny: number; v: number }> = [];
  if (bevel > 1e-5) {
    const bSteps = flatShading ? 1 : 4;
    for (let s = 0; s <= bSteps; s++) {
      const a = (s / bSteps) * (Math.PI * 0.5); // 0 = bottom cap edge, pi/2 = outer wall
      rings.push({
        r: capRadius + bevel * Math.sin(a),
        y: -hh + bevel * (1 - Math.cos(a)),
        nr: Math.sin(a),
        ny: -Math.cos(a),
        v: 1 - (s / bSteps) * 0.18,
      });
    }
    for (let s = 0; s <= bSteps; s++) {
      const a = (s / bSteps) * (Math.PI * 0.5); // 0 = outer wall, pi/2 = top cap edge
      rings.push({
        r: capRadius + bevel * Math.cos(a),
        y: hh - bevel * (1 - Math.sin(a)),
        nr: Math.cos(a),
        ny: Math.sin(a),
        v: 0.18 - (s / bSteps) * 0.18,
      });
    }
  } else {
    rings.push({ r: radius, y: -hh, nr: 1, ny: 0, v: 1 });
    rings.push({ r: radius, y: hh, nr: 1, ny: 0, v: 0 });
  }

  if (flatShading) {
    for (let rIdx = 0; rIdx < rings.length - 1; rIdx++) {
      const r0 = rings[rIdx]!;
      const r1 = rings[rIdx + 1]!;
      for (let i = 0; i < nSegs; i++) {
        const u0 = i / nSegs, u1 = (i + 1) / nSegs;
        const a0 = u0 * Math.PI * 2, a1 = u1 * Math.PI * 2;
        const am = (a0 + a1) * 0.5;
        const cm = Math.cos(am), sm = Math.sin(am);
        const nr = (r0.nr + r1.nr) * 0.5, ny = (r0.ny + r1.ny) * 0.5;
        const nl = Math.hypot(nr, ny) || 1;
        const nx = (nr / nl) * cm, nny = ny / nl, nz = (nr / nl) * sm;
        const b = sidePos.length / 3;
        sidePos.push(
          Math.cos(a0) * r0.r, r0.y, Math.sin(a0) * r0.r,
          Math.cos(a0) * r1.r, r1.y, Math.sin(a0) * r1.r,
          Math.cos(a1) * r0.r, r0.y, Math.sin(a1) * r0.r,
          Math.cos(a1) * r1.r, r1.y, Math.sin(a1) * r1.r,
        );
        sideNorm.push(nx, nny, nz, nx, nny, nz, nx, nny, nz, nx, nny, nz);
        sideUv.push(u0, r0.v, u0, r1.v, u1, r0.v, u1, r1.v);
        sideIdx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
      }
    }
  } else {
    const ringCount = rings.length;
    for (let rIdx = 0; rIdx < ringCount; rIdx++) {
      const ring = rings[rIdx]!;
      for (let i = 0; i <= nSegs; i++) {
        const u = i / nSegs;
        const a = u * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        sidePos.push(ca * ring.r, ring.y, sa * ring.r);
        sideNorm.push(ca * ring.nr, ring.ny, sa * ring.nr);
        sideUv.push(u, ring.v);
      }
    }
    const stride = nSegs + 1;
    for (let rIdx = 0; rIdx < ringCount - 1; rIdx++) {
      for (let i = 0; i < nSegs; i++) {
        const a = rIdx * stride + i;
        const b = a + stride;
        const c = a + 1;
        const d = b + 1;
        sideIdx.push(a, b, c, c, b, d);
      }
    }
  }

  for (let i = 0; i <= nSegs; i++) {
    const u = i / nSegs;
    const a = u * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const x = ca * capRadius, z = sa * capRadius;
    topPos.push(x, hh, z); topNorm.push(0, 1, 0); topUv.push(0.5 + ca * 0.5, 0.5 + sa * 0.5);
    botPos.push(x, -hh, z); botNorm.push(0, -1, 0); botUv.push(0.5 + ca * 0.5, 0.5 - sa * 0.5);
    if (i < nSegs) {
      topIdx.push(0, i + 2, i + 1);
      botIdx.push(0, i + 1, i + 2);
    }
  }
  return [
    { positions: new Float32Array(sidePos), normals: new Float32Array(sideNorm), uvs: new Float32Array(sideUv), indices: new Uint16Array(sideIdx), materialSlot: 0 },
    { positions: new Float32Array(topPos), normals: new Float32Array(topNorm), uvs: new Float32Array(topUv), indices: new Uint16Array(topIdx), materialSlot: 1 },
    { positions: new Float32Array(botPos), normals: new Float32Array(botNorm), uvs: new Float32Array(botUv), indices: new Uint16Array(botIdx), materialSlot: 2 },
  ];
}

export function buildSphereSubMeshes(radius: number, segs = 48, flatShading = false): SubMesh[] {
  const lon = Math.max(8, Math.round(segs));
  const lat = Math.max(6, Math.round(lon * 0.67));
  const pos: number[] = [], norm: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= lat; j++) {
    const v = j / lat;
    const theta = v * Math.PI;
    const st = Math.sin(theta), ct = Math.cos(theta);
    for (let i = 0; i <= lon; i++) {
      const u = i / lon;
      const phi = u * Math.PI * 2;
      const nx = st * Math.cos(phi), ny = ct, nz = st * Math.sin(phi);
      pos.push(nx * radius, ny * radius, nz * radius);
      norm.push(nx, ny, nz);
      uv.push(u, v);
    }
  }
  const stride = lon + 1;
  for (let j = 0; j < lat; j++) {
    for (let i = 0; i < lon; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
      // Counter-clockwise around the outward normal: gl_FrontFacing (and back-face culling) rely on it.
      idx.push(a, b, c, b, d, c);
    }
  }
  if (flatShading) {
    const fPos: number[] = [], fNorm: number[] = [], fUv: number[] = [], fIdx: number[] = [];
    for (let k = 0; k + 2 < idx.length; k += 3) {
      const i0 = idx[k]!, i1 = idx[k + 1]!, i2 = idx[k + 2]!;
      const ax = pos[i0 * 3]!, ay = pos[i0 * 3 + 1]!, az = pos[i0 * 3 + 2]!;
      const bx = pos[i1 * 3]!, by = pos[i1 * 3 + 1]!, bz = pos[i1 * 3 + 2]!;
      const cx = pos[i2 * 3]!, cy = pos[i2 * 3 + 1]!, cz = pos[i2 * 3 + 2]!;
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-9) continue;
      nx /= len; ny /= len; nz /= len;
      const base = fPos.length / 3;
      fPos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      fNorm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      fUv.push(uv[i0 * 2]!, uv[i0 * 2 + 1]!, uv[i1 * 2]!, uv[i1 * 2 + 1]!, uv[i2 * 2]!, uv[i2 * 2 + 1]!);
      fIdx.push(base, base + 1, base + 2);
    }
    return [{ positions: new Float32Array(fPos), normals: new Float32Array(fNorm), uvs: new Float32Array(fUv), indices: new Uint16Array(fIdx), materialSlot: 0 }];
  }
  return [{ positions: new Float32Array(pos), normals: new Float32Array(norm), uvs: new Float32Array(uv), indices: new Uint16Array(idx), materialSlot: 0 }];
}

const TINTED_PROCEDURALS = new Set(["brushedMetal", "radialMetal", "knurledEdge", "holoFoil", "linenCloth", "paperGrain"]);

function buildProceduralCanvas(name: string): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  if (name === "pageEdges") {
    ctx.fillStyle = "#f2ebda";
    ctx.fillRect(0, 0, size, size);
    for (let x = 0, i = 0; x < size; x += 5, i++) {
      ctx.fillStyle = i % 3 === 0 ? "#d6cbb6" : i % 2 === 0 ? "#e6dcc8" : "#f5efe0";
      ctx.fillRect(x, 0, 3, size);
    }
    return canvas;
  }
  if (name === "linenCloth") {
    ctx.fillStyle = "#ececec";
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 3) {
      ctx.fillStyle = y % 6 === 0 ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.09)";
      ctx.fillRect(0, y, size, 1.5);
    }
    for (let x = 0; x < size; x += 3) {
      ctx.fillStyle = x % 6 === 0 ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.08)";
      ctx.fillRect(x, 0, 1.5, size);
    }
    return canvas;
  }
  if (name === "paperGrain") {
    ctx.fillStyle = "#fcfbf9";
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 900; i++) {
      const px = ((i * 137) % size);
      const py = ((i * 89) % size);
      ctx.fillStyle = i % 2 === 0 ? "rgba(80,68,52,0.045)" : "rgba(255,255,255,0.18)";
      ctx.fillRect(px, py, 2, 2);
    }
    return canvas;
  }
  if (name === "brushedMetal") {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, "#e6e6e6");
    grad.addColorStop(0.32, "#ffffff");
    grad.addColorStop(0.65, "#d8d8d8");
    grad.addColorStop(1, "#f4f4f4");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 2) {
      const h = ((y * 73 + 17) % 19) / 19;
      ctx.fillStyle = h > 0.55 ? `rgba(255,255,255,${(0.06 + (h - 0.55) * 0.24).toFixed(3)})` : `rgba(0,0,0,${(0.03 + h * 0.1).toFixed(3)})`;
      ctx.fillRect(0, y, size, 1);
    }
    return canvas;
  }
  if (name === "radialMetal") {
    // True concentric spin-brushed metallic rings + subtle anisotropic sunburst sheen
    const cx = size * 0.5, cy = size * 0.5;
    ctx.fillStyle = "#f2f2f2";
    ctx.fillRect(0, 0, size, size);
    // Anisotropic 4-quadrant sunburst sheen
    for (let a = 0; a < 180; a++) {
      const rad = (a * Math.PI * 2) / 180;
      const sheen = 0.5 + 0.5 * Math.cos(rad * 2 - 0.8);
      ctx.strokeStyle = sheen > 0.5
        ? `rgba(255,255,255,${((sheen - 0.5) * 0.34).toFixed(3)})`
        : `rgba(0,0,0,${((0.5 - sheen) * 0.14).toFixed(3)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(rad) * size, cy + Math.sin(rad) * size);
      ctx.stroke();
    }
    // Fine concentric lathe grooves
    for (let r = 3; r < size * 0.72; r += 2) {
      const h = ((r * 37 + 11) % 17) / 17;
      ctx.strokeStyle = h > 0.5
        ? `rgba(255,255,255,${(0.04 + (h - 0.5) * 0.2).toFixed(3)})`
        : `rgba(0,0,0,${(0.02 + h * 0.09).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    return canvas;
  }
  if (name === "knurledEdge") {
    // Fine reeded / milled coin ridges along U
    ctx.fillStyle = "#ebebeb";
    ctx.fillRect(0, 0, size, size);
    const ridges = 64;
    const step = size / ridges;
    for (let i = 0; i < ridges; i++) {
      const x = i * step;
      ctx.fillStyle = "rgba(255,255,255,0.28)";
      ctx.fillRect(x, 0, step * 0.42, size);
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(x + step * 0.42, 0, step * 0.45, size);
    }
    return canvas;
  }
  if (name === "holoFoil") {
    // Micro-prism diagonal foil grain (pairs with material.iridescence > 0)
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, "#f5f5f5");
    grad.addColorStop(0.5, "#ffffff");
    grad.addColorStop(1, "#e6e6e6");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 650; i++) {
      const px = (i * 97 + 13) % size;
      const py = (i * 53 + 29) % size;
      ctx.fillStyle = i % 3 === 0 ? "rgba(255,255,255,0.32)" : "rgba(0,0,0,0.06)";
      ctx.fillRect(px, py, 3, 3);
    }
    return canvas;
  }
  if (name === "sparkleFlare") {
    const cx = size * 0.5, cy = size * 0.5;
    ctx.clearRect(0, 0, size, size);
    // Soft radial core glow
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.46);
    halo.addColorStop(0, "rgba(255,255,255,1.0)");
    halo.addColorStop(0.18, "rgba(255,252,240,0.72)");
    halo.addColorStop(0.45, "rgba(255,250,235,0.16)");
    halo.addColorStop(1, "rgba(255,255,255,0.0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, size, size);
    // Crisp 4-point star rays
    const drawRay = (angle: number, len: number, width: number) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      const g = ctx.createLinearGradient(-len, 0, len, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.38, "rgba(255,255,255,0.65)");
      g.addColorStop(0.5, "rgba(255,255,255,1)");
      g.addColorStop(0.62, "rgba(255,255,255,0.65)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.quadraticCurveTo(0, -width, len, 0);
      ctx.quadraticCurveTo(0, width, -len, 0);
      ctx.fill();
      ctx.restore();
    };
    drawRay(0, size * 0.48, size * 0.055);
    drawRay(Math.PI * 0.5, size * 0.48, size * 0.055);
    drawRay(Math.PI * 0.25, size * 0.24, size * 0.03);
    drawRay(-Math.PI * 0.25, size * 0.24, size * 0.03);
    return canvas;
  }
  if (name === "contactShadow") {
    const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, 4, size * 0.5, size * 0.5, size * 0.48);
    grad.addColorStop(0, "rgba(0,0,0,0.72)");
    grad.addColorStop(0.38, "rgba(0,0,0,0.38)");
    grad.addColorStop(0.72, "rgba(0,0,0,0.10)");
    grad.addColorStop(1, "rgba(0,0,0,0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return canvas;
  }
  if (name === "starfield") {
    const s = 512;
    canvas.width = s;
    canvas.height = s;
    ctx.fillStyle = "#0b0d13";
    ctx.fillRect(0, 0, s, s);
    // Subtle dark-space radial ambient glow
    const bg = ctx.createRadialGradient(s * 0.5, s * 0.5, 10, s * 0.5, s * 0.5, s * 0.54);
    bg.addColorStop(0, "rgba(180, 198, 235, 0.14)");
    bg.addColorStop(0.55, "rgba(95, 118, 165, 0.05)");
    bg.addColorStop(1, "rgba(8, 10, 16, 0)");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, s, s);
    // Fine orbital rings
    ctx.strokeStyle = "rgba(210, 224, 255, 0.11)";
    ctx.lineWidth = 1;
    for (const r of [96, 164, 232]) {
      ctx.beginPath();
      ctx.arc(s * 0.5, s * 0.5, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Deterministic galaxy clusters + bright starburst dots for crisp chromatic caustics
    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const hubs: Array<[number, number, string]> = [
      [s * 0.56, s * 0.38, "rgba(235, 245, 255, 0.95)"],
      [s * 0.34, s * 0.44, "rgba(190, 220, 255, 0.9)"],
      [s * 0.64, s * 0.62, "rgba(255, 232, 200, 0.92)"],
      [s * 0.42, s * 0.66, "rgba(210, 235, 255, 0.88)"],
      [s * 0.24, s * 0.28, "rgba(255, 244, 220, 0.85)"],
      [s * 0.78, s * 0.26, "rgba(180, 210, 255, 0.85)"],
    ];
    for (const [hx, hy, col] of hubs) {
      // Spoke lines + satellite nodes
      const count = 28;
      for (let i = 0; i < count; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = 12 + Math.pow(rand(), 0.75) * 86;
        const px = hx + Math.cos(ang) * dist;
        const py = hy + Math.sin(ang) * dist;
        ctx.strokeStyle = "rgba(220, 232, 255, 0.13)";
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(px, py);
        ctx.stroke();
        const rad = 1.4 + rand() * 3.8;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      // Bright cluster core
      const glow = ctx.createRadialGradient(hx, hy, 1, hx, hy, 22);
      glow.addColorStop(0, "rgba(255, 255, 255, 0.95)");
      glow.addColorStop(0.35, "rgba(190, 215, 255, 0.42)");
      glow.addColorStop(1, "rgba(190, 215, 255, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(hx, hy, 22, 0, Math.PI * 2);
      ctx.fill();
    }
    // Fine scattered stars across the whole field
    for (let i = 0; i < 180; i++) {
      const px = rand() * s;
      const py = rand() * s;
      const rad = 0.8 + rand() * 2.4;
      const alpha = 0.35 + rand() * 0.65;
      ctx.fillStyle = `rgba(245, 250, 255, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    return canvas;
  }
  return null;
}

// MARK: - WebGL Shader Sources



const BACKDROP_VERT_SRC = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.999, 1.0);
}
`;

// Draws the scene3d.backdrop texture (an sRGB texture, so samples are linear) into the transmission backdrop as
// premultiplied linear color, the same encoding the canonical shader writes there (uOutputMode 1).
const BACKDROP_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 fragColor;
void main() {
  vec4 c = texture(uTex, vUv);
  fragColor = vec4(c.rgb * c.a, c.a);
}
`;

// MARK: - Lights

/**
 * The `uToneMap` code for a scene's view transform (bbaToneMap in spec/shaders/scene3d-shading.glsl): 0 none,
 * 1 pbrNeutral (also when the scene sets none), 2 agx, 3 aces2.
 */
export function toneMapCode(mapping: ToneMapping | undefined): number {
  return mapping === "none" ? 0 : mapping === "agx" ? 2 : mapping === "aces2" ? 3 : 1;
}

/** Directional light slots in the canonical shader (`uLightDir[4]` / `uLightCol[4]`). */
export const SCENE3D_MAX_DIR_LIGHTS = 4;

/** sRGB transfer function decode (IEC 61966-2-1), extended to values above 1 (spec/scene3d.md §4.1). */
export function srgbToLinear(c: number): number {
  const x = Math.max(0, c);
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

/** Decodes the RGB of an sRGB color to linear light (alpha is unchanged). */
export function srgbToLinearRGBA(c: ReadonlyArray<number>): [number, number, number, number] {
  return [srgbToLinear(c[0] ?? 0), srgbToLinear(c[1] ?? 0), srgbToLinear(c[2] ?? 0), c[3] ?? 1];
}

/**
 * Packs scene lights into the canonical shader uniforms (spec/scene3d.md §4.1): the last ambient light wins,
 * the first four directional lights in document order fill the slots, and a directional light travels along the
 * rotated local -Z axis (SceneKit convention). Each color is the light's sRGB color decoded to linear, times
 * intensity / 1000 (spec/scene3d.md §4.1). With no ambient light the ambient term is 0.35 (linear) gray; with no
 * directional light, the default key/fill pair is used.
 */
export function scene3dLightUniforms(lights: ReadonlyArray<{ type: string; intensity: number; color: RGBA; rotation: Vec3 }>): {
  ambient: Float32Array;
  dirs: Float32Array;
  colors: Float32Array;
} {
  const ambient = new Float32Array([0.35, 0.35, 0.35]);
  const dirs = new Float32Array(SCENE3D_MAX_DIR_LIGHTS * 3);
  const colors = new Float32Array(SCENE3D_MAX_DIR_LIGHTS * 3);
  let n = 0;
  for (const light of lights) {
    const scale = light.intensity / 1000;
    const rgb = [srgbToLinear(light.color[0]) * scale, srgbToLinear(light.color[1]) * scale, srgbToLinear(light.color[2]) * scale];
    if (light.type === "ambient") {
      ambient.set(rgb);
    } else if (n < SCENE3D_MAX_DIR_LIGHTS) {
      const rot = mat4TRS(0, 0, 0, light.rotation[0], light.rotation[1], light.rotation[2], 1, 1, 1);
      dirs.set([-rot[8]!, -rot[9]!, -rot[10]!], n * 3);
      colors.set(rgb, n * 3);
      n++;
    }
  }
  if (n === 0) {
    dirs.set([0, 0, -1, 0, 0, 1]);
    colors.set([0.8, 0.8, 0.8, 0.4, 0.4, 0.45]);
  }
  return { ambient, dirs, colors };
}

// MARK: - WebGL Renderer

interface GLSubMesh {
  posBuf: WebGLBuffer;
  normBuf: WebGLBuffer;
  uvBuf: WebGLBuffer;
  /** Per-vertex tangents (computeVertexTangents). */
  tanBuf: WebGLBuffer;
  idxBuf: WebGLBuffer;
  indexType: number;
  /** CPU copy of the triangle indices; the wireframe edge buffer is built from it on first wireframe draw. */
  triIndices: ArrayLike<number>;
  wireBuf?: WebGLBuffer;
  wireCount?: number;
  wireIndexType?: number;
  count: number;
  materialSlot: number;
  /** CPU copies of the vertex data, kept for baking a fur groom and growing outline strands on first need. */
  src?: SubMesh;
  tangents?: Float32Array;
  /** The seam groups its tangents weld (scene3dTangentWeld), kept for re-skinning without re-welding. */
  weld?: number[][];
  /** The fur groom (§4.1, Fur groom) for this mesh, baked on its first fur draw; null when it gets none. */
  groom?: GLFurGroom | null;
  /** Outline strands (§4.1, Fur strands) for this mesh, grown on its first fur draw; null when it gets none. */
  strands?: GLFurStrands | null;
}

/** A mesh's baked fur groom: the per-vertex aGroom data and buffer, and the seam width it was baked for. */
interface GLFurGroom {
  seam: number;
  /** The furComb it was baked for: strands are walked along their combed direction. */
  comb: number;
  data: Float32Array;
  buf: WebGLBuffer;
}

/** A mesh's outline strands: their ribbon geometry plus its aStrand and aGroom buffers. */
interface GLFurStrands {
  key: string;
  /** The grown strands, kept so a skinned surface can move their roots (updateScene3DFurStrandSurface). */
  data: Scene3DFurStrands;
  mesh: GLSubMesh;
  strandBuf: WebGLBuffer;
  groomBuf: WebGLBuffer;
}

export type Scene3DDebugMode = "shaded" | "normals" | "wireframe";

export interface Scene3DRenderOptions {
  debug?: Scene3DDebugMode;
  cameraPosition?: Vec3;
  cameraLookAt?: Vec3;
  cameraFov?: number;
  /** Elapsed time in seconds for animated sparkle twinkle. */
  timeSec?: number;
  /**
   * Clock (seconds) that advances `springFollow` secondary motion (spec/scene3d.md §6.3.1); defaults to wall time.
   * Pass a fixed value to hold springs still, or a scripted clock for deterministic captures.
   */
  rigTimeSec?: number;
  /**
   * Clock (seconds) the fur motion steps by (spec/scene3d.md §4.1, Fur motion); defaults to the page's monotonic
   * clock. Tools that render frames at fixed times pass their own.
   */
  furTimeSec?: number;
  /** Fur only hangs under gravity: no wind and no swing from motion. */
  reduceMotion?: boolean;
}

interface PendingDraw {
  node: Scene3DNode;
  sub: GLSubMesh;
  world: Mat4;
  distSq: number;
}

interface PendingSparkle {
  node: Scene3DNode;
  worldPos: Vec3;
  worldScale: number;
  distSq: number;
}

/** The canonical shader's per-draw material uniforms, every color linear (spec/scene3d.md §4.1). */
export interface Scene3DMaterialUniforms {
  uColor: [number, number, number, number];
  uRoughness: number;
  uMetalness: number;
  uEmissive: [number, number, number];
  uOpacity: number;
  uClearcoat: number;
  uIridescence: number;
  uSheen: number;
  uSheenColor: [number, number, number];
  uSheenRoughness: number;
  uAnisotropy: number;
  uAnisotropyRotation: number;
  /** Fur pile length (0 unless the material is opaque and furry) and strand density; the shell t is per draw. */
  uFurLength: number;
  uFurDensity: number;
  uFurClump: number;
  uFurCurl: number;
  uFurComb: number;
  uFurStrands: number;
  uTransmission: number;
  uIor: number;
  uThickness: number;
  uDispersion: number;
  uAttenuationColor: [number, number, number];
  uAttenuationDistance: number;
}

/** Fur shells drawn over a furry surface (spec/scene3d.md §4.1, Fur); every runtime draws the same number. */
export const SCENE3D_FUR_SHELLS = 16;

/** Whether a material grows fur: a pile length above zero on an opaque surface (translucent and glass never do). */
export function scene3dMaterialHasFur(mat: Scene3DMaterial | undefined, color: RGBA): boolean {
  return Boolean(mat && mat.fur > 0 && mat.opacity >= 0.99 && mat.transmission <= 0.001 && color[3] >= 0.99);
}

/** Builds a material's uniforms from its (sRGB) document values and the resolved base color. */
export function scene3dMaterialUniforms(mat: Scene3DMaterial | undefined, color: RGBA): Scene3DMaterialUniforms {
  const em = mat?.emissive ?? [0, 0, 0, 1];
  const emInt = mat?.emissiveIntensity ?? 0;
  const atten = mat?.attenuationColor ?? [1, 1, 1, 1];
  const sheenColor = mat?.sheenColor ?? [1, 1, 1, 1];
  const [r, g, b, a] = srgbToLinearRGBA(color);
  return {
    uColor: [r!, g!, b!, a!],
    uRoughness: mat?.roughness ?? 0.5,
    uMetalness: mat?.metalness ?? 0,
    uEmissive: [srgbToLinear(em[0] * emInt), srgbToLinear(em[1] * emInt), srgbToLinear(em[2] * emInt)],
    uOpacity: mat?.opacity ?? 1,
    uClearcoat: mat?.clearcoat ?? 0,
    uIridescence: mat?.iridescence ?? 0,
    uSheen: mat?.sheen ?? 0,
    uSheenColor: [srgbToLinear(sheenColor[0]), srgbToLinear(sheenColor[1]), srgbToLinear(sheenColor[2])],
    uSheenRoughness: mat?.sheenRoughness ?? 0.5,
    uAnisotropy: mat?.anisotropy ?? 0,
    uAnisotropyRotation: mat?.anisotropyRotation ?? 0,
    uFurLength: scene3dMaterialHasFur(mat, color) ? mat!.fur : 0,
    uFurDensity: mat?.furDensity ?? 160,
    uFurClump: mat?.furClump ?? 0.4,
    uFurCurl: mat?.furCurl ?? 0.25,
    uFurComb: mat?.furComb ?? 0,
    uFurStrands: mat?.furStrands ?? 0.5,
    uTransmission: mat?.transmission ?? 0,
    uIor: mat?.ior ?? 1.5,
    uThickness: mat?.thickness ?? 0.5,
    uDispersion: mat?.dispersion ?? 0,
    uAttenuationColor: [srgbToLinear(atten[0]), srgbToLinear(atten[1]), srgbToLinear(atten[2])],
    uAttenuationDistance: mat?.attenuationDistance ?? 2.5,
  };
}

/** Options for tools and tests; apps never need them. */
export interface Scene3DRendererOptions {
  /** Replaces the canonical fragment shader (tools/bba/scene3d-sweep.ts renders shader variants with it). */
  fragmentSource?: string;
}

/** One draw the probe saw: which node and material, the material uniforms, and the document values behind them. */
export interface Scene3DProbeDraw {
  node: string;
  materialName: string | null;
  material: Scene3DMaterial | null;
  color: RGBA;
  uniforms: Scene3DMaterialUniforms;
}

/** What the GPU drew at one canvas pixel (x right, y down from the top-left). */
export interface Scene3DProbePoint {
  x: number;
  y: number;
  /** The displayed pixel: 8-bit sRGB, premultiplied. */
  pixel: [number, number, number, number];
  /** The nearest lit surface there, or null over the background (or an unlit/shadow/sparkle draw). */
  surface: {
    draw: number;
    /** Front-facing world normal, world position, normal derivatives and base color (texture × color) as the shader saw them. */
    N: [number, number, number];
    worldPos: [number, number, number];
    dNdx: [number, number, number];
    dNdy: [number, number, number];
    base: [number, number, number, number];
  } | null;
}

/**
 * Everything needed to re-evaluate the canonical shading model on the CPU for some pixels
 * (tools/bba/scene3d-probe.ts): per-pixel surface attributes, every draw's material, the frame's lights and
 * camera, and the transmission backdrop the glass sampled.
 */
export interface Scene3DProbeResult {
  width: number;
  height: number;
  camPos: [number, number, number];
  viewProj: number[];
  envMode: number;
  lights: { ambient: number[]; dirs: number[]; colors: number[] };
  /** The scene's `uToneMap` view transform code (`toneMapCode`) and whether its 8-bit output dithers. */
  toneMap: number;
  dither: boolean;
  draws: Scene3DProbeDraw[];
  points: Scene3DProbePoint[];
  /** Level 0 of the backdrop (premultiplied linear RGBA, rows bottom-up), when the frame had transmissive glass. */
  backdrop: { width: number; height: number; data: number[] } | null;
}

/** Disables every vertex attribute array of `gl` except location `keep`. */
function disableVertexAttribArrays(gl: WebGL2RenderingContext, keep: number): void {
  const count = gl.getParameter(gl.MAX_VERTEX_ATTRIBS) as number;
  for (let i = 0; i < count; i++) if (i !== keep) gl.disableVertexAttribArray(i);
}

export class Scene3DWebRenderer {
  frameProfiler?: Scene3DFrameProfiler;
  private readonly gl: WebGL2RenderingContext | null;
  /** Backdrop render target format: half-float when EXT_color_buffer_float is available, else sRGB8_ALPHA8. */
  private transmissionHalfFloat = false;
  private program: WebGLProgram | null = null;
  /** Height within the fur pile of the shell being drawn (0 = the surface itself). */
  private furShell = 0;
  /** 1 / the shell count of the furry mesh being drawn (uFurLook.y: the fragment stage's height dither). */
  private furShellStep = 0;
  /** While drawing outline strands: uFurStrand (amount, radians per pixel, node world scale, 0); null otherwise. */
  private furStrand: [number, number, number, number] | null = null;
  /** Node world matrices and colliders in the scene's starting pose, for baking fur grooms (§4.1, Fur groom). */
  private furRest: {
    pose: Scene3DEvaluatedPose;
    worlds: Map<string, Float64Array>;
    colliders: Scene3DFurCollider[];
    /** Skinned nodes' meshes in the starting pose, which their groom and outline strands are baked from. */
    skins: Map<string, SubMesh[]>;
  } | null = null;
  /** Motion uniforms of the furry node being drawn (shells and outline strands). */
  private furMotion: Scene3DFurMotionUniforms | null = null;
  /** Per-node fur springs (scene3d-fur.ts). */
  private furDynamics = new Scene3DFurDynamics();
  private backdropProgram: WebGLProgram | null = null;
  private backdropQuadBuf: WebGLBuffer | null = null;
  private transmissionFbo: WebGLFramebuffer | null = null;
  private transmissionTex: WebGLTexture | null = null;
  private transmissionDepth: WebGLRenderbuffer | null = null;
  private transmissionW = 0;
  private transmissionH = 0;
  private hasUint32Indices = false;
  private meshes = new Map<string, GLSubMesh[]>();
  private textures = new Map<string, WebGLTexture>();
  private colorSlots = new Map<string, RGBA>();
  private shadowMesh: GLSubMesh | null = null;
  private sparkleMesh: GLSubMesh | null = null;
  private lastSheetKeys = new Map<string, string>();
  private lastDynamicKeys = new Map<string, string>();
  /** Spring particles and fixed-step clock of the scene's rig (spec/scene3d.md §6.3.1). */
  private readonly rig = new Scene3DRigState();
  private springsEnabled = true;
  /** waveSphere nodes drawn from a static (theta, phi, pole) lattice and deformed in VERT_SRC (uDeformMode 1). */
  private gpuWaveNodes = new Set<string>();
  /** Nodes conformed onto a waveSphere host, projected in VERT_SRC (uDeformMode 2). */
  private gpuConformNodes = new Set<string>();
  private uniformLocs = new Map<string, WebGLUniformLocation | null>();
  /** Set only while probe() renders its attribute passes. */
  private probeTarget: { fbo: WebGLFramebuffer; mode: number; draws: Scene3DProbeDraw[] } | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private scene: Scene3D,
    private readonly options: Scene3DRendererOptions = {},
  ) {
    // WebGL2 (GLSL ES 3.00): the canonical shader needs textureLod, derivatives, sRGB textures, mipmaps at any size
    // and float render targets. Callers that pre-create the context must ask for "webgl2" too.
    this.gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });
    if (this.gl) {
      this.hasUint32Indices = true;
      this.transmissionHalfFloat = Boolean(this.gl.getExtension("EXT_color_buffer_float"));
      this.initGL();
      this.buildSceneMeshes(scene.nodes);
      for (const mat of Object.values(scene.materials)) {
        if (mat.proceduralTexture) {
          const proc = buildProceduralCanvas(mat.proceduralTexture);
          if (proc) this.setSlotTexture(`procedural:${mat.proceduralTexture}`, proc);
        }
      }
      if (scene.backdropProcedural) {
        const proc = buildProceduralCanvas(scene.backdropProcedural);
        if (proc) this.setSlotTexture(`procedural:${scene.backdropProcedural}`, proc);
      }
      if (scene.shadow?.enabled) {
        const shadowPlane = buildPlaneSubMeshes(scene.shadow.radius * 2, scene.shadow.radius * 2)[0];
        if (shadowPlane) this.shadowMesh = this.uploadSubMesh(shadowPlane);
        const proc = buildProceduralCanvas("contactShadow");
        if (proc) this.setSlotTexture("procedural:contactShadow", proc);
      }
      if (Object.values(scene.nodeMap).some((n) => n.type === "sparkle")) {
        const quad = buildPlaneSubMeshes(1, 1)[0];
        if (quad) this.sparkleMesh = this.uploadSubMesh(quad);
        const flare = buildProceduralCanvas("sparkleFlare");
        if (flare) this.setSlotTexture("procedural:sparkleFlare", flare);
      }
    }
  }

  setSlotColor(slot: string, rgba: RGBA): void {
    this.colorSlots.set(slot, rgba);
  }

  setSlotTexture(slot: string, source: TexImageSource): void {
    const gl = this.gl;
    if (!gl) return;
    let tex = this.textures.get(slot);
    if (!tex) {
      tex = gl.createTexture() ?? undefined;
      if (!tex) return;
      this.textures.set(slot, tex);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // Color textures are sRGB: the GPU decodes samples to linear (and filters in linear), as SceneKit does.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /** Renders a BrainblastAnimator `component` document to an offscreen canvas and binds it to `slot`. */
  setComponentTexture(
    slot: string,
    componentDoc: Document,
    options: {
      props?: Record<string, PropValue>;
      state?: string;
      looks?: Record<string, Look>;
      pointer?: ComponentPointer;
      hovered?: boolean;
      pressed?: boolean;
      timeline?: { name: string; frame: number; params?: Record<string, number> };
      width?: number;
      height?: number;
      resolveColor?: ColorResolver;
    } = {},
  ): void {
    const canvas = renderComponentToCanvas(componentDoc, options);
    if (canvas) this.setSlotTexture(slot, canvas);
  }

  /** Solves rig constraints once for this frame, advancing springs on the rig clock. */
  private solveRig(pose: Scene3DEvaluatedPose, options: Scene3DRenderOptions): Scene3DEvaluatedPose {
    if (this.scene.rigConstraints.length === 0) return pose;
    if (!this.springsEnabled) return solveScene3DRig(this.scene, pose);
    const now = options.rigTimeSec ?? (typeof performance !== "undefined" ? performance.now() : Date.now()) * 0.001;
    return solveScene3DRig(this.scene, pose, { state: this.rig, dt: this.rig.advance(now) });
  }

  /** True while a `springFollow` is still moving toward rest, so the host should keep drawing frames. */
  rigUnsettled(): boolean {
    return this.springsEnabled && !this.rig.settled;
  }

  /** Turns `springFollow` lag on or off (off for reduced motion: springs then rest on their goals). */
  setSpringsEnabled(enabled: boolean): void {
    if (this.springsEnabled === enabled) return;
    this.springsEnabled = enabled;
    this.rig.reset();
  }

  render(pose: Scene3DEvaluatedPose, options: Scene3DRenderOptions = {}): void {
    const gl = this.gl;
    if (!gl || !this.program) return;

    const profiler = this.frameProfiler;
    profiler?.beginFrame();
    profiler?.begin("rig solve");
    pose = this.solveRig(pose, options);
    profiler?.end();
    profiler?.begin("dynamic meshes");
    this.syncDynamicMeshes(pose);
    profiler?.end();

    profiler?.begin("pose apply / node transforms");

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.program);

    const camPos = options.cameraPosition ?? pose.cameraPosition;
    const camLook = options.cameraLookAt ?? pose.cameraLookAt;
    const camFov = options.cameraFov ?? pose.cameraFov;
    const debugMode = options.debug ?? "shaded";
    const probing = this.probeTarget !== null;
    const debugCode = this.probeTarget?.mode ?? (debugMode === "normals" ? 1 : 0);

    const aspect = this.canvas.width / Math.max(this.canvas.height, 1);
    const proj = mat4Perspective(camFov, aspect, this.scene.camera.near, this.scene.camera.far);
    const view = mat4LookAt(camPos, camLook);
    const viewProj = mat4Mul(proj, view);

    const envIdx =
      this.scene.environment === "warmJewelry"
        ? 1
        : this.scene.environment === "dramaticDark"
          ? 2
          : this.scene.environment === "softPastel"
            ? 3
            : 0;
    gl.uniformMatrix4fv(this.loc("uViewProj"), false, viewProj);
    gl.uniform3fv(this.loc("uCamPos"), camPos);
    gl.uniform1f(this.loc("uDebugMode"), debugCode);
    gl.uniform1f(this.loc("uEnvMode"), envIdx);
    this.uploadLights();

    const identity = mat4Identity();
    const opaqueQueue: PendingDraw[] = [];
    const transparentQueue: PendingDraw[] = [];
    const sparkleQueue: PendingSparkle[] = [];

    for (const root of this.scene.nodes) {
      this.collectNode(root, identity, pose, camPos, opaqueQueue, transparentQueue, sparkleQueue);
    }

    const resolveNodeMat = (node: Scene3DNode, slot: number): Scene3DMaterial | undefined => {
      const t = pose.nodes[node.name] ?? node.base;
      const mats = t.materials && t.materials.length > 0 ? t.materials : node.materials;
      if (mats.length === 0) return undefined;
      const matName = mats[Math.min(slot, mats.length - 1)];
      if (!matName) return undefined;
      return pose.materials?.[matName] ?? this.scene.materials[matName];
    };

    const translucentQueue: PendingDraw[] = [];
    const glassQueue: PendingDraw[] = [];
    for (const item of transparentQueue) {
      const mat = resolveNodeMat(item.node, item.sub.materialSlot);
      if ((mat?.transmission ?? 0) > 0.001) glassQueue.push(item);
      else translucentQueue.push(item);
    }
    const hasTransmissive = glassQueue.length > 0;

    profiler?.end();
    profiler?.begin("render submit");

    // Optional Pass 0: Render transmission backdrop + opaque + non-transmissive translucent geometry into offscreen FBO
    let hasTransmissionTex = false;
    if (hasTransmissive && !probing && this.ensureTransmissionFbo(this.canvas.width, this.canvas.height)) {
      // Unbind transmissionTex from both TEXTURE0 and TEXTURE1 before rendering into transmissionFbo to avoid WebGL feedback loop
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.transmissionFbo);
      gl.viewport(0, 0, this.transmissionW, this.transmissionH);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      const backdropKey =
        this.scene.backdropSlot
        ?? this.scene.backdropComponent
        ?? (this.scene.backdropProcedural ? `procedural:${this.scene.backdropProcedural}` : "backdrop");
      const backdropTex = this.textures.get(backdropKey);
      if (backdropTex) {
        this.drawBackdropQuad(backdropTex);
      }

      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.useProgram(this.program);
      gl.uniformMatrix4fv(this.loc("uViewProj"), false, viewProj);
      gl.uniform3fv(this.loc("uCamPos"), camPos);
      gl.uniform1f(this.loc("uDebugMode"), debugCode);
      gl.uniform1f(this.loc("uEnvMode"), envIdx);
      gl.uniform1i(this.loc("uTransmissionTex"), 1);
      gl.uniform1f(this.loc("uHasTransmissionTex"), 0);
      gl.uniform2f(this.loc("uResolution"), this.transmissionW, this.transmissionH);
      gl.uniform1f(this.loc("uOutputMode"), 1);
      this.uploadLights();
      for (const item of opaqueQueue) {
        this.drawSubMesh(item.node, item.sub, item.world, false, pose);
      }
      if (translucentQueue.length > 0) {
        translucentQueue.sort((a, b) => b.distSq - a.distSq);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        for (const item of translucentQueue) {
          this.drawSubMesh(item.node, item.sub, item.world, false, pose);
        }
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      // Generate hardware mipmap pyramid for gap-free optical bokeh blur through thick glass
      if (this.transmissionTex) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.transmissionTex);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      hasTransmissionTex = true;
    }

    // Main Pass: Render to visible transparent canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.probeTarget?.fbo ?? null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.loc("uViewProj"), false, viewProj);
    gl.uniform3fv(this.loc("uCamPos"), camPos);
    gl.uniform1f(this.loc("uDebugMode"), debugCode);
    gl.uniform1f(this.loc("uEnvMode"), envIdx);
    gl.uniform2f(this.loc("uResolution"), this.canvas.width, this.canvas.height);
    gl.uniform1f(this.loc("uHasTransmissionTex"), hasTransmissionTex ? 1 : 0);
    gl.uniform1f(this.loc("uOutputMode"), 0);
    if (hasTransmissionTex && this.transmissionTex) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.transmissionTex);
      gl.uniform1i(this.loc("uTransmissionTex"), 1);
    }
    this.uploadLights();

    gl.uniform1f(this.loc("uUnlit"), 0);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    for (const item of opaqueQueue) {
      this.drawSubMesh(item.node, item.sub, item.world, debugMode === "wireframe", pose);
    }

    if (this.scene.shadow?.enabled && this.shadowMesh && !probing) {
      const sh = this.scene.shadow;
      const rootName = this.scene.nodes[0]?.name;
      const rootT = rootName ? pose.nodes[rootName] : undefined;
      const lift = Math.max(0, (rootT?.translateY ?? 0) + (rootT?.translateZ ?? 0) * 0.2);
      const scale = 1 + lift * sh.liftScale;
      const alpha = Math.max(0.04, sh.opacity / (1 + lift * 0.8));
      const model = mat4TRS(
        rootT?.translateX ?? 0,
        sh.offsetY,
        (rootT?.translateZ ?? 0) * 0.35,
        -Math.PI / 2,
        0,
        0,
        scale,
        scale,
        1,
      );
      const tex = this.textures.get("procedural:contactShadow");
      if (tex) {
        gl.enable(gl.BLEND);
        // The canonical shader writes premultiplied color (spec/scene3d.md §4.1).
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.uniform1f(this.loc("uDeformMode"), 0);
        gl.uniformMatrix4fv(this.loc("uModel"), false, model);
        gl.uniformMatrix3fv(this.loc("uNormalMat"), false, mat3NormalFromMat4(model));
        gl.uniform4fv(this.loc("uColor"), [1, 1, 1, alpha]);
        gl.uniform1f(this.loc("uUnlit"), 1);
        gl.uniform1f(this.loc("uTexTint"), 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(this.loc("uTex"), 0);
        gl.uniform1f(this.loc("uHasTex"), 1);

        const aPos = gl.getAttribLocation(this.program, "aPos");
        const aNorm = gl.getAttribLocation(this.program, "aNorm");
        const aUv = gl.getAttribLocation(this.program, "aUv");
        gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowMesh.posBuf);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowMesh.normBuf);
        gl.enableVertexAttribArray(aNorm);
        gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowMesh.uvBuf);
        gl.enableVertexAttribArray(aUv);
        gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.shadowMesh.idxBuf);
        gl.drawElements(gl.TRIANGLES, this.shadowMesh.count, gl.UNSIGNED_SHORT, 0);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
    }

    // Pass 2b: fur (spec/scene3d.md §4.1, Fur) over the furry opaque surfaces just drawn, back to front: each mesh's
    // shells from the skin out, then its outline strands. They blend and test depth without writing it, so strands
    // never hide strands. Each node's strands bend with its fur motion (scene3d-fur.ts), stepped once per frame, and
    // follow its groom, baked once from the scene's starting pose.
    const furQueue = opaqueQueue.filter((item) => (resolveNodeMat(item.node, item.sub.materialSlot)?.fur ?? 0) > 0);
    const furSeen = new Set<string>();
    if (furQueue.length > 0 && !this.probeTarget && debugMode !== "wireframe" && debugMode !== "normals") {
      const furTime = options.furTimeSec ?? (typeof performance !== "undefined" ? performance.now() : Date.now()) * 0.001;
      const radiansPerPixel = (2 * Math.tan((camFov * Math.PI) / 360)) / Math.max(1, this.canvas.height);
      furQueue.sort((a, b) => b.distSq - a.distSq);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      for (const item of furQueue) {
        const mat = resolveNodeMat(item.node, item.sub.materialSlot)!;
        furSeen.add(item.node.name);
        profiler?.begin("fur strands/shells sync");
        this.furMotion = this.furDynamics.motion(item.node.name, item.world, mat, this.scene.wind, furTime, options.reduceMotion);
        const worldScale = (Math.hypot(item.world[0]!, item.world[1]!, item.world[2]!)
          + Math.hypot(item.world[4]!, item.world[5]!, item.world[6]!)
          + Math.hypot(item.world[8]!, item.world[9]!, item.world[10]!)) / 3;
        const shells = scene3dFurShellCount(mat.fur * worldScale, Math.sqrt(item.distSq), camFov, this.canvas.height);
        const groom = this.furGroomFor(item.node, item.sub, mat);
        profiler?.end();
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        this.furShellStep = 1 / shells;
        for (let shell = 1; shell <= shells; shell++) {
          this.furShell = shell / shells;
          this.drawSubMesh(item.node, item.sub, item.world, false, pose, groom ? { groom: groom.buf } : undefined);
        }
        this.furShell = 0;
        this.furShellStep = 0;
        profiler?.begin("fur strands/shells sync");
        const strands = mat.furStrands > 0 ? this.furStrandsFor(item.node, item.sub, mat, groom) : null;
        profiler?.end();
        if (strands) {
          gl.disable(gl.CULL_FACE);
          this.furStrand = [mat.furStrands, radiansPerPixel, worldScale, 0];
          this.drawSubMesh(item.node, strands.mesh, item.world, false, pose, { strand: strands.strandBuf, groom: strands.groomBuf });
          this.furStrand = null;
        }
      }
      this.furMotion = null;
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if (!this.probeTarget) this.furDynamics.endFrame(furSeen);

    // Pass 3a: Depth-sorted translucent & decal materials (drawn before glass so glass cleanly refracts them)
    if (translucentQueue.length > 0) {
      translucentQueue.sort((a, b) => b.distSq - a.distSq);
      gl.enable(gl.BLEND);
      // The canonical shader writes premultiplied color (spec/scene3d.md §4.1).
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      for (const item of translucentQueue) {
        // Canonical culling (Android and SceneKit match): back faces only on doubleSided materials, so a
        // translucent closed mesh shows its front shell instead of index-ordered blends of its inside.
        if (resolveNodeMat(item.node, item.sub.materialSlot)?.doubleSided) {
          gl.disable(gl.CULL_FACE);
        } else {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
        }
        this.drawSubMesh(item.node, item.sub, item.world, debugMode === "wireframe", pose);
      }
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // Pass 3b: Depth-sorted optically transmissive glass / crystal materials
    if (glassQueue.length > 0) {
      glassQueue.sort((a, b) => b.distSq - a.distSq);
      gl.enable(gl.BLEND);
      // The canonical shader writes premultiplied color (spec/scene3d.md §4.1).
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(true);
      for (const item of glassQueue) {
        const mat = resolveNodeMat(item.node, item.sub.materialSlot);
        if (!mat?.doubleSided) {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
        } else {
          gl.disable(gl.CULL_FACE);
        }
        this.drawSubMesh(item.node, item.sub, item.world, debugMode === "wireframe", pose);
      }
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
    }

    // Pass 4: Camera-facing additive 3D sparkle billboards
    if (sparkleQueue.length > 0 && this.sparkleMesh && !probing) {
      const flareTex = this.textures.get("procedural:sparkleFlare");
      if (flareTex) {
        const timeSec = options.timeSec ?? 0.35;
        sparkleQueue.sort((a, b) => b.distSq - a.distSq);
        gl.enable(gl.BLEND);
        // Additive flare: premultiplied color added onto the canvas.
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.depthMask(false);

        // Extract camera right/up/forward basis from view matrix for clean billboarding
        const rx = view[0]!, ry = view[4]!, rz = view[8]!;
        const ux = view[1]!, uy = view[5]!, uz = view[9]!;
        const fx = view[2]!, fy = view[6]!, fz = view[10]!;

        const aPos = gl.getAttribLocation(this.program, "aPos");
        const aNorm = gl.getAttribLocation(this.program, "aNorm");
        const aUv = gl.getAttribLocation(this.program, "aUv");
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, flareTex);
        gl.uniform1i(this.loc("uTex"), 0);
        gl.uniform1f(this.loc("uHasTex"), 1);
        gl.uniform1f(this.loc("uUnlit"), 1);
        gl.uniform1f(this.loc("uTexTint"), 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, this.sparkleMesh.posBuf);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.sparkleMesh.normBuf);
        gl.enableVertexAttribArray(aNorm);
        gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.sparkleMesh.uvBuf);
        gl.enableVertexAttribArray(aUv);
        gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.sparkleMesh.idxBuf);

        for (const sp of sparkleQueue) {
          const pulse = 0.55 + 0.45 * Math.sin(timeSec * sp.node.speed * Math.PI * 2 + sp.node.phase);
          const s = sp.node.size * sp.worldScale * (0.65 + 0.5 * pulse);
          const rotAngle = timeSec * 0.5 + sp.node.phase;
          const cr = Math.cos(rotAngle), sr = Math.sin(rotAngle);
          const bx = (rx * cr + ux * sr) * s;
          const by = (ry * cr + uy * sr) * s;
          const bz = (rz * cr + uz * sr) * s;
          const tx = (-rx * sr + ux * cr) * s;
          const ty = (-ry * sr + uy * cr) * s;
          const tz = (-rz * sr + uz * cr) * s;

          const bbModel = new Float32Array([
            bx, by, bz, 0,
            tx, ty, tz, 0,
            fx, fy, fz, 0,
            sp.worldPos[0], sp.worldPos[1], sp.worldPos[2], 1,
          ]);
          const matName = sp.node.materials[0];
          const mat = matName ? this.scene.materials[matName] : undefined;
          const col = (mat?.colorSlot && this.colorSlots.get(mat.colorSlot)) || mat?.color || [1, 0.98, 0.88, 1];
          gl.uniform1f(this.loc("uDeformMode"), 0);
          gl.uniformMatrix4fv(this.loc("uModel"), false, bbModel);
          gl.uniformMatrix3fv(this.loc("uNormalMat"), false, mat3NormalFromMat4(bbModel));
          const lc = srgbToLinearRGBA(col);
          gl.uniform4fv(this.loc("uColor"), [lc[0], lc[1], lc[2], lc[3] * (0.35 + 0.65 * pulse)]);
          gl.drawElements(gl.TRIANGLES, this.sparkleMesh.count, gl.UNSIGNED_SHORT, 0);
        }
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
    }
    profiler?.end();
    profiler?.endFrame();
  }

  /**
   * Renders the pose, then re-renders it into float attribute targets and reads back, for each canvas pixel
   * (x right, y down), the displayed color and the nearest lit surface's shader inputs. A debugging aid for
   * tools/bba/scene3d-probe.ts; needs EXT_color_buffer_float.
   */
  probe(pose: Scene3DEvaluatedPose, pixels: ReadonlyArray<[number, number]>, options: Scene3DRenderOptions = {}): Scene3DProbeResult {
    const gl = this.gl;
    if (!gl || !this.program) throw new Error("Scene3D probe: no WebGL2 context");
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("Scene3D probe: EXT_color_buffer_float is unavailable");
    const W = this.canvas.width;
    const H = this.canvas.height;
    const inside = pixels.map(([x, y]) => [Math.min(W - 1, Math.max(0, Math.round(x))), Math.min(H - 1, Math.max(0, Math.round(y)))] as const);

    // 1. The displayed frame (read before the task ends, so no preserveDrawingBuffer is needed).
    this.render(pose, options);
    const px = new Uint8Array(4);
    const displayed = inside.map(([x, y]) => {
      gl.readPixels(x, H - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return [px[0]!, px[1]!, px[2]!, px[3]!] as [number, number, number, number];
    });
    let backdrop: Scene3DProbeResult["backdrop"] = null;
    if (this.transmissionFbo && this.transmissionTex && this.transmissionW > 0) {
      const bw = this.transmissionW;
      const bh = this.transmissionH;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.transmissionFbo);
      let data: number[];
      if (this.transmissionHalfFloat) {
        const f = new Float32Array(bw * bh * 4);
        gl.readPixels(0, 0, bw, bh, gl.RGBA, gl.FLOAT, f);
        data = Array.from(f);
      } else {
        // An sRGB8_ALPHA8 attachment reads back encoded; decode to the linear values the shader samples.
        const b = new Uint8Array(bw * bh * 4);
        gl.readPixels(0, 0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, b);
        data = Array.from(b, (v, i) => (i % 4 === 3 ? v / 255 : srgbToLinear(v / 255)));
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      backdrop = { width: bw, height: bh, data };
    }

    // 2. Attribute passes: uDebugMode 2..7 write N, world position, dFdx(N), dFdy(N), base rgb, (base alpha, draw id).
    const fbo = gl.createFramebuffer()!;
    const tex = gl.createTexture()!;
    const depth = gl.createRenderbuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, H, 0, gl.RGBA, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      throw new Error("Scene3D probe: float render target incomplete");
    }
    const attributes: number[][][] = [];
    let draws: Scene3DProbeDraw[] = [];
    const f4 = new Float32Array(4);
    try {
      for (const mode of [2, 3, 4, 5, 6, 7]) {
        draws = [];
        this.probeTarget = { fbo, mode, draws };
        // Every write is opaque (alpha 1), so the premultiplied blends the passes use leave the nearest surface.
        this.render(pose, options);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        attributes.push(inside.map(([x, y]) => {
          gl.readPixels(x, H - 1 - y, 1, 1, gl.RGBA, gl.FLOAT, f4);
          return Array.from(f4);
        }));
      }
    } finally {
      this.probeTarget = null;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      gl.deleteRenderbuffer(depth);
    }
    const [nrm, pos, dx, dy, rgb, aId] = attributes as [number[][], number[][], number[][], number[][], number[][], number[][]];
    const v3 = (v: number[]): [number, number, number] => [v[0]!, v[1]!, v[2]!];

    const camPos = options.cameraPosition ?? pose.cameraPosition;
    const camLook = options.cameraLookAt ?? pose.cameraLookAt;
    const camFov = options.cameraFov ?? pose.cameraFov;
    const proj = mat4Perspective(camFov, W / Math.max(H, 1), this.scene.camera.near, this.scene.camera.far);
    const env = this.scene.environment;
    const lights = scene3dLightUniforms(this.scene.lights);
    return {
      width: W,
      height: H,
      camPos: [camPos[0], camPos[1], camPos[2]],
      viewProj: Array.from(mat4Mul(proj, mat4LookAt(camPos, camLook))),
      envMode: env === "warmJewelry" ? 1 : env === "dramaticDark" ? 2 : env === "softPastel" ? 3 : 0,
      lights: { ambient: Array.from(lights.ambient), dirs: Array.from(lights.dirs), colors: Array.from(lights.colors) },
      toneMap: toneMapCode(this.scene.toneMapping),
      dither: this.scene.dither,
      draws,
      points: inside.map(([x, y], i) => {
        const id = Math.round(aId[i]![1]!);
        return {
          x,
          y,
          pixel: displayed[i]!,
          surface: id >= 1 && id <= draws.length
            ? { draw: id - 1, N: v3(nrm[i]!), worldPos: v3(pos[i]!), dNdx: v3(dx[i]!), dNdy: v3(dy[i]!), base: [rgb[i]![0]!, rgb[i]![1]!, rgb[i]![2]!, aId[i]![0]!] }
            : null,
        };
      }),
      backdrop,
    };
  }

  private initGL(): void {
    const gl = this.gl!;
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        console.error(`Scene3D shader compile failed: ${gl.getShaderInfoLog(sh)}`);
      }
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, SCENE3D_VERT_SRC));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, this.options.fragmentSource ?? SCENE3D_FRAG_SRC));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) {
      console.error(`Scene3D shader link failed: ${gl.getProgramInfoLog(prog)}`);
    }
    this.program = prog;

    const bProg = gl.createProgram()!;
    gl.attachShader(bProg, compile(gl.VERTEX_SHADER, BACKDROP_VERT_SRC));
    gl.attachShader(bProg, compile(gl.FRAGMENT_SHADER, BACKDROP_FRAG_SRC));
    gl.linkProgram(bProg);
    this.backdropProgram = bProg;
    // Shaders are owned by their linked programs; flag them so deleteProgram (dispose) frees them too.
    for (const p of [prog, bProg]) for (const sh of gl.getAttachedShaders(p) ?? []) gl.deleteShader(sh);

    const qBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, qBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.backdropQuadBuf = qBuf;
  }

  /**
   * Releases every GL object this renderer created. The canvas's context is shared with any renderer that
   * replaces this one (e.g. after `setProps`), so without this each rebuild leaks the old buffers and programs.
   */
  dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    // The next renderer on this context inherits vertex-array state; leave no array pointing at a deleted buffer.
    disableVertexAttribArrays(gl, -1);
    const freeSub = (s: GLSubMesh) => {
      gl.deleteBuffer(s.posBuf);
      gl.deleteBuffer(s.normBuf);
      gl.deleteBuffer(s.uvBuf);
      gl.deleteBuffer(s.tanBuf);
      gl.deleteBuffer(s.idxBuf);
      if (s.wireBuf) gl.deleteBuffer(s.wireBuf);
      if (s.groom) gl.deleteBuffer(s.groom.buf);
      if (s.strands) {
        freeSub(s.strands.mesh);
        gl.deleteBuffer(s.strands.strandBuf);
        gl.deleteBuffer(s.strands.groomBuf);
      }
    };
    for (const subs of this.meshes.values()) subs.forEach(freeSub);
    this.meshes.clear();
    if (this.shadowMesh) freeSub(this.shadowMesh);
    if (this.sparkleMesh) freeSub(this.sparkleMesh);
    this.shadowMesh = null;
    this.sparkleMesh = null;
    for (const tex of this.textures.values()) gl.deleteTexture(tex);
    this.textures.clear();
    if (this.transmissionTex) gl.deleteTexture(this.transmissionTex);
    if (this.transmissionDepth) gl.deleteRenderbuffer(this.transmissionDepth);
    if (this.transmissionFbo) gl.deleteFramebuffer(this.transmissionFbo);
    this.transmissionTex = null;
    this.transmissionDepth = null;
    this.transmissionFbo = null;
    if (this.backdropQuadBuf) gl.deleteBuffer(this.backdropQuadBuf);
    if (this.backdropProgram) gl.deleteProgram(this.backdropProgram);
    if (this.program) gl.deleteProgram(this.program);
    this.backdropQuadBuf = null;
    this.backdropProgram = null;
    this.program = null;
    this.uniformLocs.clear();
  }

  private ensureTransmissionFbo(width: number, height: number): boolean {
    const gl = this.gl;
    if (!gl || width <= 0 || height <= 0) return false;
    // Aspect-matched half-resolution, mipmapped backdrop (same as Android and iOS). Half-float keeps dark refracted
    // detail from banding when the glass brightens it; sRGB8_ALPHA8 is the fallback with the same linear sampling.
    const potW = Math.max(16, Math.round(width * 0.5));
    const potH = Math.max(16, Math.round(height * 0.5));
    if (this.transmissionFbo && this.transmissionTex && this.transmissionW === potW && this.transmissionH === potH) {
      return true;
    }
    if (this.transmissionTex) gl.deleteTexture(this.transmissionTex);
    if (this.transmissionDepth) gl.deleteRenderbuffer(this.transmissionDepth);
    if (this.transmissionFbo) gl.deleteFramebuffer(this.transmissionFbo);

    const fbo = gl.createFramebuffer();
    const tex = gl.createTexture();
    const depth = gl.createRenderbuffer();
    if (!fbo || !tex || !depth) return false;

    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (this.transmissionHalfFloat) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, potW, potH, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, potW, potH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, potW, potH);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (!complete) {
      gl.deleteTexture(tex);
      gl.deleteRenderbuffer(depth);
      gl.deleteFramebuffer(fbo);
      if (this.transmissionHalfFloat) {
        this.transmissionHalfFloat = false;
        return this.ensureTransmissionFbo(width, height);
      }
      return false;
    }
    this.transmissionFbo = fbo;
    this.transmissionTex = tex;
    this.transmissionDepth = depth;
    this.transmissionW = potW;
    this.transmissionH = potH;
    return true;
  }

  private drawBackdropQuad(tex: WebGLTexture): void {
    const gl = this.gl!;
    if (!this.backdropProgram || !this.backdropQuadBuf) return;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.useProgram(this.backdropProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(this.backdropProgram, "uTex"), 0);
    const aPos = gl.getAttribLocation(this.backdropProgram, "aPos");
    // WebGL refuses a draw while any enabled attribute array lacks a live buffer, and this pass runs first in a
    // frame, before the mesh draws rebind theirs: arrays a previous renderer on the shared context left enabled
    // (their buffers since deleted) would silently drop the backdrop. Only aPos feeds this quad.
    disableVertexAttribArrays(gl, aPos);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.backdropQuadBuf);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
  }

  private buildSceneMeshes(nodes: Scene3DNode[]): void {
    for (const node of nodes) {
      let subs: SubMesh[] = [];
      if (node.skin) {
        // Skinned surfaces are deformed on the CPU each frame from the shared evaluators (syncDynamicMeshes), so
        // they skip the GPU wave/conform paths; fur shells then follow the skinned positions and normals.
        subs = evaluateScene3DNodeMeshes(this.scene, node, { nodes: {}, cameraPosition: [0, 0, 0], cameraLookAt: [0, 0, 0], cameraFov: 30 }, false)
          .filter((m) => m.indices.length > 0)
          .map(indexedToSubMesh);
        if (subs.length > 0) this.meshes.set(node.name, subs.map((s) => this.uploadSubMesh(s)));
        this.buildSceneMeshes(node.children);
        continue;
      }
      if (node.type === "box") subs = buildBoxSubMeshes(node.width, node.height, node.depth, node.chamferRadius);
      else if (node.type === "roundedBoard") {
        subs = buildRoundedBoardSubMeshes(node.width, node.height, node.depth, node.spineRadius, node.outerRadius, node.chamferRadius);
      } else if (node.type === "plane") {
        subs = node.conformTo
          ? [indexedToSubMesh(evaluateSubdividedPlaneMesh(node.width, node.height, node.cols, node.rows))]
          : buildPlaneSubMeshes(node.width, node.height);
      } else if (node.type === "cylinder") {
        subs = buildCylinderSubMeshes(node.radius, node.height, node.segments, node.chamferRadius, node.flatShading);
      } else if (node.type === "sphere") {
        subs = buildSphereSubMeshes(node.radius, node.segments, node.flatShading);
      } else if (node.type === "waveSphere" && !node.flatShading && !node.conformTo) {
        subs = [buildWaveSphereLattice(node.segments, node.latSegments)];
        this.gpuWaveNodes.add(node.name);
      } else if (node.type === "waveSphere") {
        const w = node.wave ?? { lobes: 6, amplitude: 0, phase: 0, secondaryLobes: 0, secondaryAmplitude: 0, secondaryPhase: 0 };
        subs = [indexedToSubMesh(evaluateWaveSphereMesh(node.radiusXY, node.radiusZ, w, node.segments, node.latSegments, node.flatShading))];
      } else if (node.type === "torus") {
        subs = [indexedToSubMesh(evaluateTorusMesh(node.radius, node.tubeRadius, node.segments, node.tubeSegments, node.flatShading))];
      } else if (node.type === "lathe") {
        const m = evaluateMorphedLatheMesh(node.profile, node.morphTargets, node.base.morphWeights, node.segments, node.flatShading);
        if (m.indices.length > 0) subs = [indexedToSubMesh(m)];
      } else if (node.type === "extrude") {
        subs = evaluateExtrudeShapes(
          node.shapes.length > 0 ? node.shapes : [{ outer: node.points, holes: node.holes }],
          node.depth,
          node.chamferRadius,
          node.flatShading,
          node.bevelSegments,
          node.center,
          node.flipY,
        )
          .filter((m) => m.indices.length > 0)
          .map(indexedToSubMesh);
      } else if (node.type === "tube") {
        const m = evaluateMorphedTubeMesh(node.path, node.morphTargets, node.base.morphWeights, node.tubeRadius, node.segments, node.tubeSegments, node.closed, node.flatShading);
        if (m.indices.length > 0) subs = [indexedToSubMesh(m)];
      } else if (node.type === "mesh") {
        const m = evaluateMorphedCustomMesh(node.vertices, node.faces, node.morphTargets, node.base.morphWeights, node.flatShading);
        if (m.indices.length > 0) subs = [indexedToSubMesh(m)];
      }
      if (node.conformTo && node.conformTo !== node.name && this.scene.nodeMap[node.conformTo]?.type === "waveSphere") {
        // syncDynamicMeshes uploads the unconformed mesh on first render; VERT_SRC projects it every frame.
        this.gpuConformNodes.add(node.name);
      }
      if (subs.length > 0) this.meshes.set(node.name, subs.map((s) => this.uploadSubMesh(s)));
      this.buildSceneMeshes(node.children);
    }
  }

  private replaceNodeMeshes(nodeName: string, subs: SubMesh[]): void {
    const prev = this.meshes.get(nodeName);
    if (prev && this.gl) {
      for (const s of prev) this.freeGLSubMesh(s);
    }
    if (subs.length > 0) {
      this.frameProfiler?.count("meshes rebuilt", subs.length);
      this.meshes.set(nodeName, subs.map((s) => this.uploadSubMesh(s)));
    }
  }

  /**
   * Moves a skinned node's meshes to a new pose in place: a skin keeps its vertices and triangles, so only positions,
   * normals and tangents are re-uploaded, the fur groom is re-baked for the new pose into its own buffer, and the
   * outline strands keep their roots, which ride the skin (updateScene3DFurStrandSurface), instead of being regrown.
   * Falls back to replacing the meshes when their shape changed.
   */
  private reskinNodeMeshes(nodeName: string, subs: SubMesh[]): void {
    const gl = this.gl;
    const prev = this.meshes.get(nodeName);
    const sameShape = prev && prev.length === subs.length && prev.every((g, i) =>
      g.src && g.src.positions.length === subs[i]!.positions.length && g.count === subs[i]!.indices.length && g.materialSlot === subs[i]!.materialSlot);
    if (!gl || !prev || !sameShape) {
      this.replaceNodeMeshes(nodeName, subs);
      return;
    }
    const write = (buf: WebGLBuffer, data: Float32Array) => {
      this.frameProfiler?.begin("buffer upload / geometry rebuild");
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      this.frameProfiler?.count("buffers uploaded");
      this.frameProfiler?.end();
    };
    prev.forEach((g, i) => {
      const s = subs[i]!;
      const tangents = computeVertexTangents(s.positions, s.normals, s.uvs, s.indices, g.weld);
      g.src = s;
      g.tangents = tangents;
      write(g.posBuf, s.positions);
      write(g.normBuf, s.normals);
      write(g.tanBuf, tangents);
      const groom = g.groom;
      if (groom) {
        const rest = this.furRestState();
        const world = rest.worlds.get(nodeName);
        if (world) {
          this.frameProfiler?.begin("fur groom bake");
          groom.data = buildScene3DFurGroom(s.positions, s.normals, world, rest.colliders, nodeName, groom.seam, groom.comb);
          this.frameProfiler?.end();
          this.frameProfiler?.count("grooms rebuilt");
          write(groom.buf, groom.data);
        }
      }
      if (g.strands) {
        const f = g.strands.data;
        this.frameProfiler?.begin("fur strands/shells sync");
        updateScene3DFurStrandSurface(f, s.positions, s.normals, tangents, groom?.data);
        this.frameProfiler?.end();
        write(g.strands.mesh.posBuf, f.positions);
        write(g.strands.mesh.normBuf, f.normals);
        write(g.strands.mesh.tanBuf, f.tangents);
        if (groom) write(g.strands.groomBuf, f.groom);
      }
    });
  }

  private syncDynamicMeshes(pose: Scene3DEvaluatedPose): void {
    this.syncPeelingSheets(pose);
    const waveKeyOf = (t: Scene3DNodeTransform) =>
      `${t.waveLobes.toFixed(3)}:${t.waveAmplitude.toFixed(4)}:${t.wavePhase.toFixed(4)}:${t.waveSecondaryLobes.toFixed(3)}:${t.waveSecondaryAmplitude.toFixed(4)}:${t.waveSecondaryPhase.toFixed(4)}`;
    const morphKeyOf = (t: Scene3DNodeTransform) =>
      t.morphWeights
        ? Object.entries(t.morphWeights)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}=${v.toFixed(4)}`)
            .join(",")
        : "";

    for (const node of Object.values(this.scene.nodeMap)) {
      const t = pose.nodes[node.name] ?? node.base;
      if (!t.visible) continue;

      if (node.skin) {
        const key = `skin:${scene3DSkinKey(this.scene, node, pose)}|${waveKeyOf(t)}|${morphKeyOf(t)}|${t.d ?? ""}`;
        if (this.lastDynamicKeys.get(node.name) !== key) {
          this.lastDynamicKeys.set(node.name, key);
          this.frameProfiler?.begin("skinning");
          const meshes = evaluateScene3DNodeMeshes(this.scene, node, pose, false).filter((m) => m.indices.length > 0);
          this.frameProfiler?.end();
          if (meshes.length > 0) this.reskinNodeMeshes(node.name, meshes.map(indexedToSubMesh));
        }
        continue;
      }

      if (this.gpuWaveNodes.has(node.name)) {
        continue;
      } else if (this.gpuConformNodes.has(node.name)) {
        const key = `gpuConform:${t.d ?? ""}:${morphKeyOf(t)}`;
        if (this.lastDynamicKeys.get(node.name) !== key) {
          this.lastDynamicKeys.set(node.name, key);
          const meshes = evaluateScene3DNodeMeshes(this.scene, node, pose, false).filter((m) => m.indices.length > 0);
          if (meshes.length > 0) this.replaceNodeMeshes(node.name, meshes.map(indexedToSubMesh));
        }
      } else if (node.type === "waveSphere") {
        const key = `wave:${waveKeyOf(t)}`;
        if (this.lastDynamicKeys.get(node.name) !== key) {
          this.lastDynamicKeys.set(node.name, key);
          const m = evaluateWaveSphereMesh(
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
          );
          this.replaceNodeMeshes(node.name, [indexedToSubMesh(m)]);
        }
      } else if (node.conformTo) {
        const targetNode = this.scene.nodeMap[node.conformTo];
        const targetT = targetNode ? (pose.nodes[targetNode.name] ?? targetNode.base) : undefined;
        const targetKey = targetT
          ? `${targetT.translateX.toFixed(3)}:${targetT.translateY.toFixed(3)}:${targetT.scaleX.toFixed(3)}:${targetT.scaleY.toFixed(3)}:${targetT.scaleZ.toFixed(3)}:${waveKeyOf(targetT)}`
          : "";
        const selfKey = `${t.translateX.toFixed(3)}:${t.translateY.toFixed(3)}:${t.d ?? ""}:${morphKeyOf(t)}:${targetKey}`;
        if (this.lastDynamicKeys.get(node.name) !== selfKey) {
          this.lastDynamicKeys.set(node.name, selfKey);
          const meshes = evaluateScene3DNodeMeshes(this.scene, node, pose);
          if (meshes.length > 0) this.replaceNodeMeshes(node.name, meshes.map(indexedToSubMesh));
        }
      } else if (node.type === "extrude" && t.d) {
        const key = `extrude:${t.d}`;
        if (this.lastDynamicKeys.get(node.name) !== key) {
          this.lastDynamicKeys.set(node.name, key);
          const contours = parseSvgPathContours(t.d, node.curveSegments);
          const shapes = classifyExtrudeContours(contours);
          if (shapes.length > 0) {
            const subs = evaluateExtrudeShapes(
              shapes,
              node.depth,
              node.chamferRadius,
              node.flatShading,
              node.bevelSegments,
              node.center,
              node.flipY,
            )
              .filter((m) => m.indices.length > 0)
              .map(indexedToSubMesh);
            if (subs.length > 0) this.replaceNodeMeshes(node.name, subs);
          }
        }
      } else if ((node.type === "mesh" || node.type === "lathe" || node.type === "tube") && node.morphTargets) {
        const key = `morph:${morphKeyOf(t)}`;
        if (this.lastDynamicKeys.get(node.name) !== key) {
          this.lastDynamicKeys.set(node.name, key);
          const m = node.type === "mesh"
            ? evaluateMorphedCustomMesh(node.vertices, node.faces, node.morphTargets, t.morphWeights, node.flatShading)
            : node.type === "tube"
              ? evaluateMorphedTubeMesh(node.path, node.morphTargets, t.morphWeights, node.tubeRadius, node.segments, node.tubeSegments, node.closed, node.flatShading)
              : evaluateMorphedLatheMesh(node.profile, node.morphTargets, t.morphWeights, node.segments, node.flatShading);
          if (m.indices.length > 0) this.replaceNodeMeshes(node.name, [indexedToSubMesh(m)]);
        }
      }
    }
  }

  private syncPeelingSheets(pose: Scene3DEvaluatedPose): void {
    for (const node of Object.values(this.scene.nodeMap)) {
      if (node.type !== "peelingSheet") continue;
      const t = pose.nodes[node.name] ?? node.base;
      const isActiveAction = pose.peel?.active && pose.peel.sheetNode === node.name;
      if (!t.visible && !isActiveAction) continue;
      const progress = isActiveAction ? pose.peel!.progress : t.peel;
      const forward = isActiveAction ? pose.peel!.forward : (t.peelForward ?? true);
      const key = `${progress.toFixed(4)}:${forward ? 1 : 0}:${t.arch.toFixed(4)}:${t.curl.toFixed(4)}:${t.cornerCurl.toFixed(4)}`;
      if (this.lastSheetKeys.get(node.name) !== key) {
        this.lastSheetKeys.set(node.name, key);
        this.updatePeelingSheet(node, progress, forward, t.arch, t.curl, t.cornerCurl);
      }
    }
  }

  private updatePeelingSheet(
    node: Scene3DNode,
    progress: number,
    forward: boolean,
    arch = 0,
    curl = 0,
    cornerCurl = 0,
  ): void {
    const data = evaluatePeelingSheetMesh(
      {
        width: node.width,
        height: node.height,
        outerRadius: node.outerRadius,
        cols: node.cols,
        rows: node.rows,
        maxAngle: node.maxAngle,
        curlBoost: node.curlBoost,
        arch,
        curl,
        cornerCurl,
      },
      progress,
      forward,
    );
    const prev = this.meshes.get(node.name);
    if (prev && this.gl) {
      for (const s of prev) this.freeGLSubMesh(s);
    }
    const pos = new Float32Array(data.positions);
    const norm = new Float32Array(data.normals);
    const uv = new Float32Array(data.uvs);
    const subs: SubMesh[] = [
      { positions: pos, normals: norm, uvs: uv, indices: new Uint16Array(data.frontIndices), materialSlot: 0 },
      { positions: pos, normals: norm, uvs: uv, indices: new Uint16Array(data.backIndices), materialSlot: 1 },
    ];
    this.frameProfiler?.count("meshes rebuilt", subs.length);
    this.meshes.set(node.name, subs.map((s) => this.uploadSubMesh(s)));
  }

  /** Edge index buffer for the wireframe debug overlay, built only when wireframe is first drawn. */
  private buildWireBuffer(sub: GLSubMesh): void {
    const gl = this.gl!;
    const tri = sub.triIndices;
    const wire = sub.wireIndexType === gl.UNSIGNED_INT ? new Uint32Array(tri.length * 2) : new Uint16Array(tri.length * 2);
    for (let i = 0, w = 0; i < tri.length; i += 3) {
      const a = tri[i]!, b = tri[i + 1]!, c = tri[i + 2]!;
      wire[w++] = a; wire[w++] = b;
      wire[w++] = b; wire[w++] = c;
      wire[w++] = c; wire[w++] = a;
    }
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, wire, gl.STATIC_DRAW);
    sub.wireBuf = buf;
    sub.wireCount = wire.length;
  }

  private uploadSubMesh(sub: SubMesh): GLSubMesh {
    const gl = this.gl!;
    const buf = (data: ArrayBufferView, target: number) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(target, b);
      gl.bufferData(target, data as BufferSource, gl.STATIC_DRAW);
      this.frameProfiler?.count("buffers uploaded");
      return b;
    };
    const useUint32 = sub.indices instanceof Uint32Array && this.hasUint32Indices;
    const idxData = useUint32
      ? sub.indices
      : sub.indices instanceof Uint16Array
        ? sub.indices
        : new Uint16Array(sub.indices);
    const indexType = useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    this.frameProfiler?.begin("buffer upload / geometry rebuild");
    const weld = scene3dTangentWeld(sub.positions, sub.normals);
    const tangents = computeVertexTangents(sub.positions, sub.normals, sub.uvs, sub.indices, weld);
    const uploaded = {
      src: sub,
      tangents,
      weld,
      posBuf: buf(sub.positions, gl.ARRAY_BUFFER),
      normBuf: buf(sub.normals, gl.ARRAY_BUFFER),
      uvBuf: buf(sub.uvs, gl.ARRAY_BUFFER),
      tanBuf: buf(tangents, gl.ARRAY_BUFFER),
      idxBuf: buf(idxData, gl.ELEMENT_ARRAY_BUFFER),
      indexType,
      triIndices: sub.indices,
      wireIndexType: indexType,
      count: sub.indices.length,
      materialSlot: sub.materialSlot,
    };
    this.frameProfiler?.end();
    return uploaded;
  }

  /** Deletes a mesh's buffers, its wireframe, fur groom and outline strands included. */
  private freeGLSubMesh(s: GLSubMesh): void {
    const gl = this.gl;
    if (!gl) return;
    for (const b of [s.posBuf, s.normBuf, s.uvBuf, s.tanBuf, s.idxBuf, s.wireBuf]) if (b) gl.deleteBuffer(b);
    if (s.groom) gl.deleteBuffer(s.groom.buf);
    if (s.strands) {
      this.freeGLSubMesh(s.strands.mesh);
      gl.deleteBuffer(s.strands.strandBuf);
      gl.deleteBuffer(s.strands.groomBuf);
    }
  }

  /**
   * The fur groom of a mesh (§4.1, Fur groom), baked and uploaded on first need, and again when the material's seam
   * width or comb changes. GPU-deformed meshes (wave spheres and meshes conformed onto them) get none: their vertices are
   * lattice coordinates, not positions, until the vertex stage runs.
   */
  private furRestState(): NonNullable<Scene3DWebRenderer["furRest"]> {
    if (!this.furRest) {
      const pose = evaluateScene3DState(this.scene, this.scene.initialState);
      const worlds = scene3dNodeWorldMatrices(this.scene, pose);
      this.furRest = { pose, worlds, colliders: scene3dFurColliders(this.scene.nodes, worlds), skins: new Map() };
    }
    return this.furRest;
  }

  /**
   * The surface a mesh's outline strands are rooted on: the mesh itself, or for a skinned node the same mesh skinned
   * to the scene's starting pose, so where strands grow doesn't depend on the pose they were first drawn in. The roots
   * then ride the skin (reskinNodeMeshes).
   */
  private furSourceFor(node: Scene3DNode, sub: GLSubMesh): SubMesh {
    if (!node.skin) return sub.src!;
    const rest = this.furRestState();
    let skins = rest.skins.get(node.name);
    if (!skins) {
      skins = evaluateScene3DNodeMeshes(this.scene, node, rest.pose, false).filter((m) => m.indices.length > 0).map(indexedToSubMesh);
      rest.skins.set(node.name, skins);
    }
    const restSub = skins[this.meshes.get(node.name)?.indexOf(sub) ?? -1];
    return restSub && restSub.positions.length === sub.src!.positions.length ? restSub : sub.src!;
  }

  private furGroomFor(node: Scene3DNode, sub: GLSubMesh, mat: Scene3DMaterial): GLFurGroom | null {
    const gl = this.gl;
    if (!gl || !sub.src || this.gpuWaveNodes.has(node.name) || this.gpuConformNodes.has(node.name)) return null;
    const rest = this.furRestState();
    const world = rest.worlds.get(node.name);
    if (!world) return null;
    const restScale = (Math.hypot(world[0]!, world[1]!, world[2]!) + Math.hypot(world[4]!, world[5]!, world[6]!) + Math.hypot(world[8]!, world[9]!, world[10]!)) / 3;
    const seam = mat.furSeam * mat.fur * restScale;
    const comb = mat.furComb;
    if (sub.groom && sub.groom.seam === seam && sub.groom.comb === comb) return sub.groom;
    this.frameProfiler?.begin("fur groom bake");
    const data = buildScene3DFurGroom(sub.src.positions, sub.src.normals, world, rest.colliders, node.name, seam, comb);
    this.frameProfiler?.end();
    this.frameProfiler?.count("grooms rebuilt");
    this.frameProfiler?.begin("buffer upload / geometry rebuild");
    const buf = sub.groom?.buf ?? gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    this.frameProfiler?.count("buffers uploaded");
    this.frameProfiler?.end();
    sub.groom = { seam, comb, data, buf };
    return sub.groom;
  }

  /**
   * The outline strands of a mesh (§4.1, Fur strands), grown and uploaded on first need, and again when the density
   * or groom changes. Like the groom, GPU-deformed meshes get none.
   */
  private furStrandsFor(node: Scene3DNode, sub: GLSubMesh, mat: Scene3DMaterial, groom: GLFurGroom | null): GLFurStrands | null {
    const gl = this.gl;
    if (!gl || !sub.src || !groom) return null;
    const key = `${mat.furDensity}|${groom.seam}|${groom.comb}`;
    if (sub.strands !== undefined && (sub.strands === null || sub.strands.key === key)) {
      if (sub.strands) this.frameProfiler?.count("fur parts reused");
      return sub.strands;
    }
    if (sub.strands) {
      this.freeGLSubMesh(sub.strands.mesh);
      gl.deleteBuffer(sub.strands.strandBuf);
      gl.deleteBuffer(sub.strands.groomBuf);
    }
    sub.strands = null;
    const src = this.furSourceFor(node, sub);
    const srcTangents = src === sub.src ? sub.tangents : computeVertexTangents(src.positions, src.normals, src.uvs, src.indices, sub.weld);
    const f = buildScene3DFurStrands(src.positions, src.normals, src.uvs, srcTangents ?? new Float32Array(0), src.indices, mat.furDensity, groom.data);
    if (f.count === 0) return null;
    if (src !== sub.src) updateScene3DFurStrandSurface(f, sub.src.positions, sub.src.normals, sub.tangents ?? new Float32Array(0), groom.data);
    this.frameProfiler?.count("fur parts rebuilt");
    const buf = (data: ArrayBufferView, target: number) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(target, b);
      this.frameProfiler?.begin("buffer upload / geometry rebuild");
      gl.bufferData(target, data as BufferSource, gl.STATIC_DRAW);
      this.frameProfiler?.count("buffers uploaded");
      this.frameProfiler?.end();
      return b;
    };
    sub.strands = {
      key,
      data: f,
      mesh: {
        posBuf: buf(f.positions, gl.ARRAY_BUFFER),
        normBuf: buf(f.normals, gl.ARRAY_BUFFER),
        uvBuf: buf(f.uvs, gl.ARRAY_BUFFER),
        tanBuf: buf(f.tangents, gl.ARRAY_BUFFER),
        idxBuf: buf(f.indices, gl.ELEMENT_ARRAY_BUFFER),
        indexType: f.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
        triIndices: f.indices,
        count: f.indices.length,
        materialSlot: sub.materialSlot,
      },
      strandBuf: buf(f.strand, gl.ARRAY_BUFFER),
      groomBuf: buf(f.groom, gl.ARRAY_BUFFER),
    };
    return sub.strands;
  }

  /** Whether fur is still moving (a swing settling or a wind blowing): hosts keep drawing frames while true. */
  get furAnimating(): boolean {
    return this.furDynamics.active;
  }

  /** Forgets the fur's motion, so the next frame starts it at rest. */
  resetFurMotion(): void {
    this.furDynamics.reset();
  }

  /**
   * Carries the fur's motion over from the renderer this one replaces, so re-preparing a scene (a material edit, new
   * props or params) lets a swinging coat swing on, and springs it toward its new rest instead of snapping there.
   */
  adoptFurMotion(previous: Scene3DWebRenderer): void {
    this.furDynamics = previous.furDynamics;
  }

  private uploadDeformUniforms(node: Scene3DNode, pose?: Scene3DEvaluatedPose): void {
    const gl = this.gl!;
    const t = pose?.nodes[node.name] ?? node.base;
    if (this.gpuWaveNodes.has(node.name)) {
      gl.uniform1f(this.loc("uDeformMode"), 1);
      gl.uniform4f(this.loc("uWave0"), node.radiusXY, node.radiusZ, t.waveLobes, t.waveAmplitude);
      gl.uniform4f(this.loc("uWave1"), t.wavePhase, t.waveSecondaryLobes, t.waveSecondaryAmplitude, t.waveSecondaryPhase);
      return;
    }
    const host = this.gpuConformNodes.has(node.name) && node.conformTo ? this.scene.nodeMap[node.conformTo] : undefined;
    if (host) {
      const ht = pose?.nodes[host.name] ?? host.base;
      // Same zero-scale guard as evaluateConformedMesh (`scale || 1`).
      gl.uniform1f(this.loc("uDeformMode"), 2);
      gl.uniform4f(this.loc("uWave0"), host.radiusXY, host.radiusZ, ht.waveLobes, ht.waveAmplitude);
      gl.uniform4f(this.loc("uWave1"), ht.wavePhase, ht.waveSecondaryLobes, ht.waveSecondaryAmplitude, ht.waveSecondaryPhase);
      gl.uniform4f(this.loc("uConform"), t.translateX - ht.translateX, t.translateY - ht.translateY, node.conformOffset, 1 / (ht.scaleX || 1));
      gl.uniform4f(this.loc("uConform2"), 1 / (ht.scaleY || 1), ht.scaleZ, 0, 0);
      return;
    }
    gl.uniform1f(this.loc("uDeformMode"), 0);
  }

  /** Cached uniform location on the main program (avoids a string lookup per uniform per draw). */
  private loc(name: string): WebGLUniformLocation | null {
    let l = this.uniformLocs.get(name);
    if (l === undefined) {
      l = this.gl!.getUniformLocation(this.program!, name);
      this.uniformLocs.set(name, l);
    }
    return l;
  }

  private uploadLights(): void {
    const gl = this.gl!;
    const prog = this.program!;
    const lights = scene3dLightUniforms(this.scene.lights);
    gl.uniform3fv(this.loc("uAmbient"), lights.ambient);
    gl.uniform3fv(this.loc("uLightDir[0]"), lights.dirs);
    gl.uniform3fv(this.loc("uLightCol[0]"), lights.colors);
    gl.uniform1f(this.loc("uToneMap"), toneMapCode(this.scene.toneMapping));
    gl.uniform1f(this.loc("uDither"), this.scene.dither ? 1 : 0);
  }

  private drawSubMesh(
    node: Scene3DNode,
    sub: GLSubMesh,
    world: Mat4,
    wireframe: boolean,
    pose?: Scene3DEvaluatedPose,
    furBufs?: { strand?: WebGLBuffer; groom?: WebGLBuffer },
  ): void {
    const gl = this.gl!;
    const prog = this.program!;
    this.uploadDeformUniforms(node, pose);
    gl.uniformMatrix4fv(this.loc("uModel"), false, world);
    gl.uniformMatrix3fv(this.loc("uNormalMat"), false, mat3NormalFromMat4(world));
    const aPos = gl.getAttribLocation(prog, "aPos");
    const aNorm = gl.getAttribLocation(prog, "aNorm");
    const aUv = gl.getAttribLocation(prog, "aUv");
    const aTangent = gl.getAttribLocation(prog, "aTangent");

    const t = pose?.nodes[node.name] ?? node.base;
    const mats = t.materials && t.materials.length > 0 ? t.materials : node.materials;
    const matName = mats[Math.min(sub.materialSlot, mats.length - 1)];
    const mat = matName ? (pose?.materials?.[matName] ?? this.scene.materials[matName]) : undefined;
    const color = (mat?.colorSlot && this.colorSlots.get(mat.colorSlot)) || mat?.color || [0.95, 0.93, 0.88, 1];
    const texKey = mat?.textureSlot ?? mat?.componentTexture ?? (mat?.proceduralTexture ? `procedural:${mat.proceduralTexture}` : undefined);
    const tex = texKey ? this.textures.get(texKey) : undefined;
    const texTint = Boolean(mat?.proceduralTexture && TINTED_PROCEDURALS.has(mat.proceduralTexture));
    const u = scene3dMaterialUniforms(mat, color);

    gl.uniform1f(this.loc("uUnlit"), 0);
    gl.uniform4fv(this.loc("uColor"), u.uColor);
    gl.uniform1f(this.loc("uRoughness"), u.uRoughness);
    gl.uniform1f(this.loc("uMetalness"), u.uMetalness);
    gl.uniform3fv(this.loc("uEmissive"), u.uEmissive);
    gl.uniform1f(this.loc("uOpacity"), u.uOpacity);
    gl.uniform1f(this.loc("uClearcoat"), u.uClearcoat);
    gl.uniform1f(this.loc("uIridescence"), u.uIridescence);
    gl.uniform1f(this.loc("uSheen"), u.uSheen);
    gl.uniform3fv(this.loc("uSheenColor"), u.uSheenColor);
    gl.uniform1f(this.loc("uSheenRoughness"), u.uSheenRoughness);
    gl.uniform1f(this.loc("uAnisotropy"), u.uAnisotropy);
    gl.uniform1f(this.loc("uAnisotropyRotation"), u.uAnisotropyRotation);
    gl.uniform4f(this.loc("uFur"), u.uFurLength > 0 ? this.furShell : 0, u.uFurLength, u.uFurDensity, this.furStrand ? 1 : 0);
    gl.uniform4f(this.loc("uFurLook"), u.uFurClump, this.furShellStep, u.uFurCurl, u.uFurComb);
    gl.uniform4fv(this.loc("uFurStrand"), this.furStrand ?? [0, 0, 1, 0]);
    const motion = this.furMotion;
    gl.uniform4fv(this.loc("uFurBend"), motion?.bend ?? [0, 0, 0, 0]);
    gl.uniform4fv(this.loc("uFurSwirl"), motion?.swirl ?? [0, 0, 0, 0]);
    gl.uniform4fv(this.loc("uFurWind"), motion?.wind ?? [0, 0, 0, 0]);
    gl.uniform1f(this.loc("uTransmission"), u.uTransmission);
    gl.uniform1f(this.loc("uIor"), u.uIor);
    gl.uniform1f(this.loc("uThickness"), u.uThickness);
    gl.uniform1f(this.loc("uDispersion"), u.uDispersion);
    gl.uniform3fv(this.loc("uAttenuationColor"), u.uAttenuationColor);
    gl.uniform1f(this.loc("uAttenuationDistance"), u.uAttenuationDistance);
    if (this.probeTarget) {
      const draws = this.probeTarget.draws;
      draws.push({ node: node.name, materialName: matName ?? null, material: mat ?? null, color, uniforms: u });
      gl.uniform1f(this.loc("uProbeId"), draws.length);
    }
    if (tex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(this.loc("uTex"), 0);
      gl.uniform1f(this.loc("uHasTex"), 1);
      gl.uniform1f(this.loc("uTexTint"), texTint ? 1 : 0);
    } else {
      gl.uniform1f(this.loc("uHasTex"), 0);
      gl.uniform1f(this.loc("uTexTint"), 0);
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, sub.posBuf);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, sub.normBuf);
    gl.enableVertexAttribArray(aNorm);
    gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, sub.uvBuf);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

    if (aTangent >= 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, sub.tanBuf);
      gl.enableVertexAttribArray(aTangent);
      gl.vertexAttribPointer(aTangent, 3, gl.FLOAT, false, 0, 0);
    }

    // Fur draws feed aStrand (outline strands) and aGroom; every other draw leaves them the constant (0, 0, 0, 1):
    // no strand, no comb and a full-length pile.
    const furAttribs: number[] = [];
    for (const [name, b] of [["aStrand", furBufs?.strand], ["aGroom", furBufs?.groom]] as const) {
      const loc = b ? gl.getAttribLocation(prog, name) : -1;
      if (b && loc >= 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0);
        furAttribs.push(loc);
      }
    }

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sub.idxBuf);
    gl.drawElements(gl.TRIANGLES, sub.count, sub.indexType, 0);
    // The shadow and sparkle draws don't bind tangents: leave them the constant zero (no stale buffer reads).
    if (aTangent >= 0) gl.disableVertexAttribArray(aTangent);
    for (const loc of furAttribs) {
      gl.disableVertexAttribArray(loc);
      gl.vertexAttrib4f(loc, 0, 0, 0, 1);
    }

    if (wireframe && !sub.wireBuf) this.buildWireBuffer(sub);
    if (wireframe && sub.wireBuf && sub.wireCount) {
      gl.uniform1f(this.loc("uUnlit"), 1);
      gl.uniform1f(this.loc("uHasTex"), 0);
      gl.uniform4fv(this.loc("uColor"), srgbToLinearRGBA([0.08, 0.14, 0.24, 0.7]));
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sub.wireBuf);
      gl.drawElements(gl.LINES, sub.wireCount, sub.wireIndexType ?? gl.UNSIGNED_SHORT, 0);
    }
  }

  private collectNode(
    node: Scene3DNode,
    parentMat: Mat4,
    pose: Scene3DEvaluatedPose,
    camPos: Vec3,
    opaqueQueue: PendingDraw[],
    transparentQueue: PendingDraw[],
    sparkleQueue: PendingSparkle[],
  ): void {
    const t = pose.nodes[node.name] ?? node.base;
    if (!t.visible) return;
    const [ptx, pty, ptz] = scene3DPivotTranslation(node, t);
    const local = mat4TRS(
      ptx, pty, ptz,
      t.rotateX, t.rotateY, t.rotateZ,
      t.scaleX, t.scaleY, t.scaleZ,
    );
    const world = mat4Mul(parentMat, local);
    const wx = world[12]!, wy = world[13]!, wz = world[14]!;
    const dx = wx - camPos[0], dy = wy - camPos[1], dz = wz - camPos[2];
    const distSq = dx * dx + dy * dy + dz * dz;

    if (node.type === "sparkle") {
      const worldScale = Math.hypot(world[0]!, world[1]!, world[2]!) || 1;
      sparkleQueue.push({ node, worldPos: [wx, wy, wz], worldScale, distSq });
    } else {
      const subs = this.meshes.get(node.name);
      if (subs) {
        const mats = t.materials && t.materials.length > 0 ? t.materials : node.materials;
        for (const sub of subs) {
          const matName = mats[Math.min(sub.materialSlot, mats.length - 1)];
          const mat = matName ? (pose.materials?.[matName] ?? this.scene.materials[matName]) : undefined;
          const color = (mat?.colorSlot && this.colorSlots.get(mat.colorSlot)) || mat?.color || [0.95, 0.93, 0.88, 1];
          const isDecal = Boolean(node.conformTo && mat?.componentTexture);
          const isTransparent = isDecal || (mat?.transmission ?? 0) > 0.001 || (mat?.opacity ?? 1) < 0.99 || color[3] < 0.99;
          if (isTransparent) {
            transparentQueue.push({ node, sub, world, distSq });
          } else {
            opaqueQueue.push({ node, sub, world, distSq });
          }
        }
      }
    }

    for (const child of node.children) {
      this.collectNode(child, world, pose, camPos, opaqueQueue, transparentQueue, sparkleQueue);
    }
  }
}

// MARK: - Component-to-Canvas Texture Renderer (spec/scene3d.md §4 `component:<name>`)

export function renderComponentToCanvas(
  doc: Document,
  options: {
    props?: Record<string, PropValue>;
    state?: string;
    looks?: Record<string, Look>;
    pointer?: ComponentPointer;
    hovered?: boolean;
    pressed?: boolean;
    timeline?: { name: string; frame: number; params?: Record<string, number> };
    width?: number;
    height?: number;
    resolveColor?: ColorResolver;
  } = {},
): HTMLCanvasElement | null {
  if (!doc.component || typeof document === "undefined") return null;
  const width = options.width ?? 512;
  const height = options.height ?? 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const comp = doc.component;
  const resolvedProps = resolveProps(comp, options.props ?? {});
  const inputs: Record<string, boolean> = {
    ...(options.hovered !== undefined ? { hovered: options.hovered } : {}),
    ...(options.pressed !== undefined ? { pressed: options.pressed } : {}),
  };
  const state = options.state ?? componentState(comp, resolvedProps, inputs);
  const resolveColor: ColorResolver = options.resolveColor ?? (() => [0.5, 0.5, 0.5, 1]);

  let looks: Record<string, Look> = options.looks
    ? options.looks
    : componentLooks(comp, resolvedProps, state, resolveColor, doc.theme);

  if (!options.looks && options.timeline && comp.timelines?.[options.timeline.name]) {
    try {
      const prepared = prepareComponentTimeline(
        comp,
        resolvedProps,
        options.timeline.name,
        doc.fps,
        options.timeline.params ?? {},
        [width, height],
      );
      const tFrame = sampleComponentTimeline(prepared, options.timeline.frame);
      looks = applyComponentTimeline(looks, tFrame);
    } catch {
      // keep base looks if timeline can't prepare
    }
  }

  if (!options.looks && comp.bindings && comp.bindings.length > 0 && (options.pointer || options.hovered || options.pressed)) {
    looks = evaluateComponentBindings(
      comp,
      looks,
      resolvedProps,
      inputs,
      state,
      doc.fps,
      [width, height],
      options.pointer ?? { x: 0.5, y: 0.5 },
    );
  }

  const { frames } = layoutComponent(comp, resolvedProps, [width, height], (text, _style, maxWidth) => {
    ctx.font = "600 18px system-ui, sans-serif";
    const m = ctx.measureText(text);
    return [Math.min(m.width, maxWidth), 24];
  }, doc.theme);

  const rgbaCss = (v: unknown): string => {
    if (!Array.isArray(v) || v.length < 4) return "transparent";
    return `rgba(${Math.round((v[0] as number) * 255)}, ${Math.round((v[1] as number) * 255)}, ${Math.round((v[2] as number) * 255)}, ${v[3]})`;
  };

  const drawPart = (name: string, part: NonNullable<typeof comp.parts[string]>, ox: number, oy: number) => {
    const f = name === "root" ? ([0, 0, width, height] as const) : frames[name];
    if (!f) return;
    const [fx, fy, fw, fh] = f;
    const look = looks[name] ?? {};
    const present = typeof look.present === "number" ? look.present : 1;
    const opacity = typeof look.opacity === "number" ? look.opacity : 1;
    if (present <= 0.001 || opacity <= 0.001) return;

    ctx.save();
    ctx.globalAlpha *= opacity;
    const tx = typeof look.translateX === "number" ? look.translateX : 0;
    const ty = typeof look.translateY === "number" ? look.translateY : 0;
    const sx = (typeof look.scale === "number" ? look.scale : 1) * (typeof look.scaleX === "number" ? look.scaleX : 1);
    const sy = (typeof look.scale === "number" ? look.scale : 1) * (typeof look.scaleY === "number" ? look.scaleY : 1);
    const rot = typeof look.rotate === "number" ? look.rotate : 0;
    const ax = typeof look.anchorX === "number" ? look.anchorX : 0.5;
    const ay = typeof look.anchorY === "number" ? look.anchorY : 0.5;

    const x = ox + fx + tx;
    const y = oy + fy + ty;
    if (rot !== 0 || sx !== 1 || sy !== 1) {
      const px = x + fw * ax;
      const py = y + fh * ay;
      ctx.translate(px, py);
      if (rot !== 0) ctx.rotate(rot);
      if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
      ctx.translate(-px, -py);
    }

    if (part.type === "rect" || part.type === "ellipse") {
      ctx.beginPath();
      if (part.type === "ellipse") {
        ctx.ellipse(x + fw * 0.5, y + fh * 0.5, fw * 0.5, fh * 0.5, 0, 0, Math.PI * 2);
      } else {
        const cr = Array.isArray(look.cornerRadius) ? Number(look.cornerRadius[0] ?? 0) : 0;
        ctx.roundRect(x, y, fw, fh, cr);
      }
      if (Array.isArray(look.fill) && Number(look.fill[3] ?? 0) > 0.001) {
        ctx.fillStyle = rgbaCss(look.fill);
        ctx.fill();
      }
      if (Array.isArray(look.stroke) && Number(look.stroke[3] ?? 0) > 0.001 && typeof look.strokeWidth === "number" && look.strokeWidth > 0) {
        ctx.strokeStyle = rgbaCss(look.stroke);
        ctx.lineWidth = look.strokeWidth;
        ctx.stroke();
      }
    } else if (part.type === "path") {
      const d = isWaveLook(look) ? resolvedPathData(look) : (typeof look.d === "string" ? look.d : "");
      if (d && typeof Path2D !== "undefined") {
        const vb = Array.isArray(look.viewBox) && look.viewBox.length === 4
          ? (look.viewBox as [number, number, number, number])
          : ([0, 0, Math.max(fw, 1), Math.max(fh, 1)] as [number, number, number, number]);
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(fw / Math.max(vb[2], 0.001), fh / Math.max(vb[3], 0.001));
        ctx.translate(-vb[0], -vb[1]);
        const p2d = new Path2D(d);
        if (Array.isArray(look.fill) && Number(look.fill[3] ?? 0) > 0.001) {
          ctx.fillStyle = rgbaCss(look.fill);
          ctx.fill(p2d);
        }
        if (Array.isArray(look.stroke) && Number(look.stroke[3] ?? 0) > 0.001 && typeof look.strokeWidth === "number" && look.strokeWidth > 0) {
          ctx.strokeStyle = rgbaCss(look.stroke);
          ctx.lineWidth = look.strokeWidth;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.stroke(p2d);
        }
        ctx.restore();
      }
    } else if (part.type === "text" && typeof look.text === "string" && look.text.length > 0) {
      ctx.fillStyle = rgbaCss(look.color ?? [1, 1, 1, 1]);
      ctx.font = "600 18px system-ui, sans-serif";
      ctx.textBaseline = "top";
      ctx.fillText(look.text, x, y, fw);
    }

    for (const [childName, childPart] of Object.entries(part.children ?? {})) {
      drawPart(childName, childPart, x, y);
    }
    ctx.restore();
  };

  for (const [rootName, rootPart] of Object.entries(comp.parts)) {
    drawPart(rootName, rootPart, 0, 0);
  }
  return canvas;
}

// MARK: - Interactive Web Scene3D Controller

export interface WebScene3DOptions {
  params?: Record<string, number>;
  props?: Record<string, PropValue>;
  theme?: Theme;
  resolveColor?: ColorResolver;
  colorSlots?: Record<string, RGBA>;
  componentTextures?: Record<string, Document>;
  interactive?: boolean;
  clock?: Clock;
  reduceMotion?: boolean;
  onEvent?: (event: string, value?: number) => void;
  onStateChange?: (state: string) => void;
}

interface LayerRuntime {
  layer: Scene3DLayer;
  timeline: string;
  prepared: ReturnType<typeof prepareTimeline> | null;
  startMs: number;
  fadeFrom: number;
  fadeTo: number;
  fadeStartMs: number;
  fadeMs: number;
  stopAfterFade: boolean;
}

interface RegisteredComponentTexture {
  doc: Document;
  width?: number;
  height?: number;
  resolveColor?: ColorResolver;
  lastKey?: string;
}

export class WebScene3DController {
  scene: Scene3D;
  renderer: Scene3DWebRenderer;
  currentState: string;
  currentPose: Scene3DEvaluatedPose;
  /** Pure resting/transitioned pose before ambient loop timelines and reactive pointer bindings. */
  private currentRestPose: Scene3DEvaluatedPose;
  /** Live base pose (resting/transitioned + active loop or action) before reactive pointer bindings. */
  private currentBasePose: Scene3DEvaluatedPose;
  private orbitYaw = 0;
  private orbitPitch = 0;
  private transitionPlayer: Player | null = null;
  private transitionBlendingLoops = false;
  private actionPlayer: Player | null = null;
  private activeActionName: string | null = null;
  private activeActionFrame = 0;
  private actionBlendOut: {
    startMs: number;
    durationMs: number;
    easing: (p: number, durSec: number) => number;
    fromPose: Scene3DEvaluatedPose;
    onComplete?: () => void;
  } | null = null;
  private sceneParams: Record<string, number>;
  private sceneProps: Record<string, PropValue>;
  private timelineParams: Record<string, number>;
  private theme?: Theme;
  private resolveColor?: ColorResolver;
  private readonly clock: Clock;
  private readonly reduceMotion: boolean;
  private readonly onEvent?: (event: string, value?: number) => void;
  private readonly onStateChange?: (state: string) => void;
  private readonly detachListeners: Array<() => void> = [];
  private readonly colorSlots = new Map<string, RGBA>();
  /** Host textures by slot, replayed onto each renderer a rebuild (setProps, setTheme, updateParams) creates. */
  private readonly slotTextures = new Map<string, TexImageSource>();
  private readonly componentTextures = new Map<string, RegisteredComponentTexture>();
  private idleRaf = 0;
  /** The fur settle loop (keepFurMoving); 0 when idle. */
  private furRaf = 0;
  private idleStartMs = 0;
  private lastTickMs = 0;
  private lastBindingsMs = 0;
  private stateTimelineStartMs = 0;
  private stateTimelineBlendStartMs = 0;
  private readonly timelineClockOrigins = new Map<string, number>();
  private stateTimelineName: string | null = null;
  private stateTimelineSpeed = 1;
  private stateTimelineBlendInMs = 0;
  private stateTimelineBlendInStartPose: Scene3DEvaluatedPose | null = null;
  private idlePrepared: ReturnType<typeof prepareTimeline> | null = null;
  private timeSec = 0.35;
  /** When true, external timeline scrubbing owns the rendered pose and pauses the idle/bindings loop. */
  private scrubFrozen = false;

  // Hover, pointer, press anticipation & reactive binding springs
  private hovered = false;
  private pressed = false;
  private pointerX = 0.5;
  private pointerY = 0.5;
  private activeInputs: Record<string, boolean> = {};
  private bindingSprings = new Map<number, BindingSpringState>();
  private prePressState: string | null = null;
  private preHoverState: string | null = null;
  /** Animation layer playback (spec/scene3d.md §6.7), keyed by layer name. */
  private layerRuntimes = new Map<string, LayerRuntime>();
  /** The last pose drawn: `currentPose` with animation layers applied (rig constraints are solved by the renderer). */
  private shownPose: Scene3DEvaluatedPose | null = null;

  constructor(
    private readonly document: Document,
    private readonly canvas: HTMLCanvasElement,
    options: WebScene3DOptions = {},
  ) {
    if (!document.scene3d) throw new Error(`Document "${document.name}" has no scene3d`);
    this.clock = options.clock ?? animationFrameClock;
    this.reduceMotion = options.reduceMotion ?? false;
    this.theme = options.theme ?? document.theme;
    this.resolveColor = options.resolveColor;
    this.onEvent = options.onEvent;
    this.onStateChange = options.onStateChange;
    this.sceneParams = { ...(options.params ?? {}) };
    this.sceneProps = { ...(options.props ?? {}) };
    if (options.colorSlots) {
      for (const [k, v] of Object.entries(options.colorSlots)) this.colorSlots.set(k, v);
    }
    this.timelineParams = {};
    for (const [k, v] of Object.entries(options.params ?? {})) {
      if (k === "unit" || k in document.params) this.timelineParams[k] = v;
    }
    this.scene = prepareScene3D(document.scene3d, this.sceneParams, {
      resolveColor: options.resolveColor,
      colorSlots: options.colorSlots,
      defaultParams: document.params,
      props: this.sceneProps,
      theme: this.theme,
    });
    this.renderer = new Scene3DWebRenderer(canvas, this.scene);
    this.renderer.setSpringsEnabled(!this.reduceMotion);
    for (const [k, v] of this.colorSlots) this.renderer.setSlotColor(k, v);
    for (const layer of this.scene.layers) {
      if (layer.timeline) this.startLayer(layer.name, layer.timeline, layer.weight, 0);
    }
    this.currentState = this.scene.initialState;
    this.currentRestPose = evaluateScene3DState(this.scene, this.currentState);
    this.currentBasePose = this.currentRestPose;
    this.currentPose = this.currentRestPose;
    if (options.componentTextures) {
      for (const [k, cdoc] of Object.entries(options.componentTextures)) {
        this.registerComponentTexture(k, cdoc);
      }
    }
    this.syncComponentTextures();
    this.draw();

    if (options.interactive ?? true) {
      this.attachPointerGestures();
    }
    this.syncIdleLoop();
  }

  private nowMs(): number {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }

  /**
   * Draws the current pose with animation layers applied (spec/scene3d.md §6.7), then keeps frames coming while
   * springs settle (§6.3.1) or its fur still moves (§4.1).
   */
  private draw(): void {
    this.shownPose = this.layeredPose(this.currentPose, this.nowMs());
    this.renderer.render(this.shownPose, { timeSec: this.timeSec, reduceMotion: this.reduceMotion });
    if (!this.idleRaf && (this.renderer.rigUnsettled() || this.hasActiveLayers()) && this.needsFrameLoop()) this.syncIdleLoop();
    this.keepFurMoving();
  }

  /**
   * Fur swings on after the pose that moved it stops, and wind never stops: while the renderer reports moving fur
   * and nothing else draws frames, a light loop redraws the current pose until the fur settles.
   */
  private keepFurMoving(): void {
    if (this.furRaf || this.idleRaf || this.scrubFrozen || this.reduceMotion) return;
    if (typeof requestAnimationFrame !== "function" || !this.renderer.furAnimating) return;
    const tick = () => {
      this.furRaf = 0;
      if (this.idleRaf || this.scrubFrozen) return;
      // A transition or action player draws its own frames; the fur steps with them.
      if (!this.transitionPlayer && !this.actionPlayer) {
        this.shownPose = this.layeredPose(this.currentPose, this.nowMs());
        this.renderer.render(this.shownPose, { timeSec: this.timeSec, reduceMotion: this.reduceMotion });
      }
      if (this.renderer.furAnimating) this.furRaf = requestAnimationFrame(tick);
    };
    this.furRaf = requestAnimationFrame(tick);
  }

  private stopFurLoop(): void {
    if (this.furRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this.furRaf);
    this.furRaf = 0;
  }

  private resolveActiveLoopConfig(): { timeline: string; speed: number; blendIn?: number | string } | null {
    const st = this.scene.states[this.currentState];
    if (st?.timeline && this.document.timelines[st.timeline]) {
      return { timeline: st.timeline, speed: st.speed, blendIn: st.blendIn };
    }
    const idle = this.scene.idle;
    if (idle && this.document.timelines[idle.timeline]) {
      if (!idle.whenState || idle.whenState.includes(this.currentState)) {
        return { timeline: idle.timeline, speed: idle.speed };
      }
    }
    return null;
  }

  private prepareActiveLoopTimeline(captureBlendStart = false): void {
    const cfg = this.resolveActiveLoopConfig();
    if (!cfg) {
      this.idlePrepared = null;
      this.stateTimelineName = null;
      return;
    }
    if (this.stateTimelineName !== cfg.timeline || !this.idlePrepared) {
      try {
        this.idlePrepared = prepareTimeline(this.document, cfg.timeline, { params: this.timelineParams });
        this.stateTimelineName = cfg.timeline;
        this.stateTimelineSpeed = cfg.speed;
        const now = this.nowMs();
        // Preserve continuous phase origin per timeline so ambient loops never rewind across brief press/action interruptions
        let origin = this.timelineClockOrigins.get(cfg.timeline);
        if (origin === undefined) {
          origin = now;
          this.timelineClockOrigins.set(cfg.timeline, origin);
        }
        this.stateTimelineStartMs = origin;
        this.stateTimelineBlendStartMs = now;
        const blend = resolveBlendConfig(cfg.blendIn, this.theme);
        this.stateTimelineBlendInMs = blend ? blend.durationMs : 0;
        this.stateTimelineBlendInStartPose = captureBlendStart && blend ? this.currentBasePose : null;
      } catch {
        this.idlePrepared = null;
        this.stateTimelineName = null;
      }
    } else {
      this.stateTimelineSpeed = cfg.speed;
    }
  }

  /** Layers the active continuous state/idle timeline at `now` onto `restPose` (before bindings). */
  private applyActiveLoopToPose(restPose: Scene3DEvaluatedPose, now: number): Scene3DEvaluatedPose {
    if (!this.idlePrepared || this.idlePrepared.duration <= 0) return restPose;
    const elapsedSec = Math.max(0, (now - this.stateTimelineStartMs) * 0.001);
    const f = (elapsedSec * this.idlePrepared.fps * this.stateTimelineSpeed) % this.idlePrepared.duration;
    const frame = sampleTimeline(this.idlePrepared, f);
    let loopedPose = evaluateScene3DIdleFrame(this.scene, restPose, frame);
    if (this.stateTimelineBlendInMs > 0 && this.stateTimelineBlendInStartPose) {
      const w = Math.min(1, (now - this.stateTimelineBlendStartMs) / this.stateTimelineBlendInMs);
      if (w < 1) {
        loopedPose = blendScene3DPoses(this.scene, this.stateTimelineBlendInStartPose, loopedPose, w);
      } else {
        this.stateTimelineBlendInStartPose = null;
      }
    }
    return loopedPose;
  }

  /** Evaluates the current resting state plus any live continuous ambient/state timeline at `now`. */
  private evaluateLiveBasePose(now: number): Scene3DEvaluatedPose {
    const rest = evaluateScene3DState(this.scene, this.currentState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
    return this.applyActiveLoopToPose(rest, now);
  }

  private stepBindingsDt(now: number): number {
    const raw = this.lastBindingsMs > 0 ? (now - this.lastBindingsMs) * 0.001 : 1 / 60;
    this.lastBindingsMs = now;
    return raw > 0 ? Math.min(0.05, raw) : 1 / 60;
  }

  private needsFrameLoop(): boolean {
    if (this.reduceMotion || this.scrubFrozen || typeof requestAnimationFrame !== "function") return false;
    if (this.idlePrepared) return true;
    if (this.actionBlendOut) return true;
    if (this.scene.bindings.length > 0) return true;
    if (Object.values(this.scene.nodeMap).some((n) => n.type === "sparkle")) return true;
    if (this.hasActiveLayers()) return true;
    if (this.renderer.rigUnsettled()) return true;
    return false;
  }

  // MARK: Animation layers (spec/scene3d.md §6.7)

  private hasActiveLayers(): boolean {
    for (const rt of this.layerRuntimes.values()) {
      if (rt.prepared && scene3DLayerActive(rt.layer, this.currentState)) return true;
    }
    return false;
  }

  private startLayer(name: string, timeline: string, weight: number, blendMs: number): boolean {
    const layer = this.scene.layers.find((l) => l.name === name);
    if (!layer || !this.document.timelines[timeline]) return false;
    let prepared: ReturnType<typeof prepareTimeline>;
    try {
      prepared = prepareTimeline(this.document, timeline, { params: this.timelineParams });
    } catch {
      return false;
    }
    const now = this.nowMs();
    const prev = this.layerRuntimes.get(name);
    const from = prev?.prepared ? this.layerWeightAt(prev, now) : 0;
    this.layerRuntimes.set(name, {
      layer,
      timeline,
      prepared,
      startMs: prev?.timeline === timeline ? prev.startMs : now,
      fadeFrom: blendMs > 0 ? from : weight,
      fadeTo: weight,
      fadeStartMs: now,
      fadeMs: Math.max(0, blendMs),
      stopAfterFade: false,
    });
    return true;
  }

  private layerWeightAt(rt: LayerRuntime, now: number): number {
    if (rt.fadeMs <= 0) return rt.fadeTo;
    const u = Math.min(1, Math.max(0, (now - rt.fadeStartMs) / rt.fadeMs));
    return rt.fadeFrom + (rt.fadeTo - rt.fadeFrom) * u;
  }

  /** Applies every playing layer, in document order, on top of `pose`. */
  private layeredPose(pose: Scene3DEvaluatedPose, now: number): Scene3DEvaluatedPose {
    if (this.layerRuntimes.size === 0) return pose;
    let out = pose;
    for (const layer of this.scene.layers) {
      const rt = this.layerRuntimes.get(layer.name);
      if (!rt?.prepared || !scene3DLayerActive(layer, this.currentState)) continue;
      const weight = this.layerWeightAt(rt, now);
      if (rt.stopAfterFade && now - rt.fadeStartMs >= rt.fadeMs) {
        this.layerRuntimes.delete(layer.name);
        continue;
      }
      if (weight <= 0 || rt.prepared.duration <= 0) continue;
      const elapsedSec = Math.max(0, (now - rt.startMs) * 0.001);
      const f = (elapsedSec * rt.prepared.fps * layer.speed) % rt.prepared.duration;
      out = applyScene3DLayer(this.scene, this.currentRestPose, out, layer, sampleTimeline(rt.prepared, f), weight);
    }
    return out;
  }

  /**
   * Plays `timeline` (default: the layer's own) on animation layer `name`, fading its weight in over `blendMs`
   * (spec/scene3d.md §6.7). Returns false for an unknown layer or timeline.
   */
  playLayer(name: string, timeline?: string, options: { blendMs?: number; weight?: number } = {}): boolean {
    const layer = this.scene.layers.find((l) => l.name === name);
    const tl = timeline ?? layer?.timeline;
    if (!layer || !tl) return false;
    const ok = this.startLayer(name, tl, Math.max(0, Math.min(1, options.weight ?? layer.weight)), options.blendMs ?? 0);
    if (ok) this.draw();
    return ok;
  }

  /** Fades animation layer `name` out over `blendMs` and stops it. */
  stopLayer(name: string, options: { blendMs?: number } = {}): void {
    const rt = this.layerRuntimes.get(name);
    if (!rt) return;
    const now = this.nowMs();
    const blendMs = Math.max(0, options.blendMs ?? 0);
    if (blendMs <= 0) {
      this.layerRuntimes.delete(name);
    } else {
      this.layerRuntimes.set(name, { ...rt, fadeFrom: this.layerWeightAt(rt, now), fadeTo: 0, fadeStartMs: now, fadeMs: blendMs, stopAfterFade: true });
    }
    this.draw();
  }

  /** Moves animation layer `name`'s weight (0–1) to `weight` over `blendMs`. */
  setLayerWeight(name: string, weight: number, options: { blendMs?: number } = {}): void {
    const rt = this.layerRuntimes.get(name);
    if (!rt) return;
    const now = this.nowMs();
    const w = Math.max(0, Math.min(1, weight));
    this.layerRuntimes.set(name, { ...rt, fadeFrom: this.layerWeightAt(rt, now), fadeTo: w, fadeStartMs: now, fadeMs: Math.max(0, options.blendMs ?? 0), stopAfterFade: false });
    this.draw();
  }

  /** The pose last drawn, with animation layers applied on top of `currentPose`. */
  get presentedPose(): Scene3DEvaluatedPose {
    return this.shownPose ?? this.currentPose;
  }

  /** Names and timelines of the layers now playing. */
  get playingLayers(): Array<{ name: string; timeline: string; weight: number }> {
    const now = this.nowMs();
    return [...this.layerRuntimes.values()]
      .filter((rt) => rt.prepared)
      .map((rt) => ({ name: rt.layer.name, timeline: rt.timeline, weight: this.layerWeightAt(rt, now) }));
  }

  private syncIdleLoop(): void {
    this.stopIdleLoop();
    this.prepareActiveLoopTimeline(false);
    if (!this.needsFrameLoop()) return;

    this.idleStartMs = this.nowMs();
    this.lastTickMs = this.idleStartMs;
    const tick = (now: number) => {
      this.idleRaf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0, (now - this.lastTickMs) * 0.001));
      this.lastTickMs = now;
      this.timeSec = (now - this.idleStartMs) * 0.001;

      const busy = Boolean(this.transitionPlayer || this.actionPlayer);
      if (busy) return;

      const rest = evaluateScene3DState(this.scene, this.currentState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
      let basePose = this.applyActiveLoopToPose(rest, now);

      // Layer action blend-out crossfade back to resting / state-timeline pose
      if (this.actionBlendOut) {
        const elapsed = now - this.actionBlendOut.startMs;
        const rawP = Math.min(1, Math.max(0, elapsed / this.actionBlendOut.durationMs));
        const eased = this.actionBlendOut.easing(rawP, this.actionBlendOut.durationMs * 0.001);
        basePose = blendScene3DPoses(this.scene, this.actionBlendOut.fromPose, basePose, eased);
        if (rawP >= 1) {
          const cb = this.actionBlendOut.onComplete;
          this.actionBlendOut = null;
          cb?.();
        }
      }

      this.currentRestPose = rest;
      this.currentBasePose = basePose;
      this.lastBindingsMs = now;

      // Layer continuous hover/pointer reactive bindings with spring smoothing
      let pose = basePose;
      if (this.scene.bindings.length > 0) {
        const res = evaluateScene3DBindings(this.scene, basePose, {
          hovered: this.hovered,
          pressed: this.pressed,
          pointerX: this.pointerX,
          pointerY: this.pointerY,
          state: this.currentState,
          inputs: this.activeInputs,
          dt,
          springStates: this.bindingSprings,
          theme: this.theme,
        });
        pose = res.pose;
      }

      this.currentPose = pose;
      this.syncComponentTextures();
      this.draw();
      // Springs settled and nothing else animates: let the loop sleep until the next change wakes it (fur may keep a light loop).
      if (!this.needsFrameLoop()) {
        this.stopIdleLoop();
        this.keepFurMoving();
      }
    };
    this.idleRaf = requestAnimationFrame(tick);
  }

  private stopIdleLoop(): void {
    if (this.idleRaf && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.idleRaf);
    }
    this.idleRaf = 0;
  }

  private applyBindingsInstant(pose: Scene3DEvaluatedPose, dt = 1 / 60): Scene3DEvaluatedPose {
    if (this.scene.bindings.length === 0) return pose;
    return evaluateScene3DBindings(this.scene, pose, {
      hovered: this.hovered,
      pressed: this.pressed,
      pointerX: this.pointerX,
      pointerY: this.pointerY,
      state: this.currentState,
      inputs: this.activeInputs,
      dt,
      springStates: this.bindingSprings,
      theme: this.theme,
    }).pose;
  }

  render(): void {
    this.syncComponentTextures();
    this.draw();
  }

  /** Registers a BrainblastAnimator 2D `component` document for live `component:<name>` texture sync. */
  registerComponentTexture(
    name: string,
    componentDoc: Document,
    options: { width?: number; height?: number; resolveColor?: ColorResolver } = {},
  ): void {
    this.componentTextures.set(name, {
      doc: componentDoc,
      ...(options.width !== undefined ? { width: options.width } : {}),
      ...(options.height !== undefined ? { height: options.height } : {}),
      ...(options.resolveColor ? { resolveColor: options.resolveColor } : {}),
    });
    this.syncComponentTextures();
    this.draw();
  }

  private syncComponentTextures(): void {
    if (this.componentTextures.size === 0) return;
    for (const mat of Object.values(this.scene.materials)) {
      const compName = mat.componentTexture;
      if (!compName) continue;
      const entry = this.componentTextures.get(compName);
      if (!entry) continue;
      const sync = mat.componentSync;
      const res = sync?.resolution ?? entry.width ?? 512;

      let mappedState: string | undefined;
      if (sync?.syncState === true) mappedState = this.currentState;
      else if (sync?.syncState && typeof sync.syncState === "object") mappedState = sync.syncState[this.currentState];

      const mappedProps: Record<string, PropValue> = {};
      if (sync?.syncProps === true) {
        Object.assign(mappedProps, this.scene.resolvedProps);
      } else if (sync?.syncProps && typeof sync.syncProps === "object") {
        for (const [sProp, cProp] of Object.entries(sync.syncProps)) {
          if (sProp in this.scene.resolvedProps) mappedProps[cProp] = this.scene.resolvedProps[sProp]!;
        }
      }

      let mappedTimeline: { name: string; frame: number } | undefined;
      if (sync?.syncTimeline && this.activeActionName) {
        const tlName = sync.syncTimeline === true
          ? this.activeActionName
          : sync.syncTimeline[this.activeActionName];
        if (tlName) mappedTimeline = { name: tlName, frame: this.activeActionFrame };
      }

      const key = JSON.stringify({
        s: mappedState,
        p: mappedProps,
        h: sync?.syncPointer ? this.hovered : false,
        pr: sync?.syncPointer ? this.pressed : false,
        px: sync?.syncPointer ? Math.round(this.pointerX * 100) : 50,
        py: sync?.syncPointer ? Math.round(this.pointerY * 100) : 50,
        tl: mappedTimeline ? `${mappedTimeline.name}@${Math.round(mappedTimeline.frame)}` : "",
        r: res,
      });
      if (entry.lastKey === key) continue;
      entry.lastKey = key;
      this.renderer.setComponentTexture(compName, entry.doc, {
        props: mappedProps,
        ...(mappedState ? { state: mappedState } : {}),
        ...(sync?.syncPointer ? { pointer: { x: this.pointerX, y: this.pointerY }, hovered: this.hovered, pressed: this.pressed } : {}),
        ...(mappedTimeline ? { timeline: mappedTimeline } : {}),
        width: res,
        height: entry.height ?? res,
        resolveColor: entry.resolveColor ?? this.resolveColor,
      });
    }
  }

  snap(state: string): void {
    this.scrubFrozen = false;
    this.actionPlayer?.cancel();
    this.actionPlayer = null;
    this.activeActionName = null;
    this.actionBlendOut = null;
    this.transitionPlayer?.cancel();
    this.transitionPlayer = null;
    this.transitionBlendingLoops = false;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.currentState = state;
    this.prepareActiveLoopTimeline(false);
    this.currentRestPose = evaluateScene3DState(this.scene, state);
    this.currentBasePose = this.applyActiveLoopToPose(this.currentRestPose, this.nowMs());
    this.currentPose = this.applyBindingsInstant(this.currentBasePose, 0);
    // A snap teleports the pose: the fur starts over at rest rather than whipping from the jump.
    this.renderer.resetFurMotion();
    this.syncComponentTextures();
    this.draw();
    this.onStateChange?.(state);
    if (!this.idleRaf && this.needsFrameLoop()) this.syncIdleLoop();
  }

  setSlotColor(slot: string, rgba: RGBA): void {
    this.colorSlots.set(slot, rgba);
    this.renderer.setSlotColor(slot, rgba);
    this.draw();
  }

  setSlotTexture(slot: string, source: TexImageSource): void {
    this.slotTextures.set(slot, source);
    this.renderer.setSlotTexture(slot, source);
    this.draw();
  }

  /** Updates orthogonal `scene3d.props` (applying `variants`) live without losing state or orbit. */
  setProps(props: Record<string, PropValue>): void {
    this.sceneProps = { ...this.sceneProps, ...props };
    this.rebuild();
  }

  /**
   * Swaps the theme the scene resolves `token:` colors and materials from (and, optionally, its color resolver)
   * without losing state or orbit, so an editor can show a material change on a scene the user has turned.
   */
  setTheme(theme: Theme | undefined, resolveColor?: ColorResolver): void {
    this.theme = theme;
    if (resolveColor) this.resolveColor = resolveColor;
    this.rebuild();
  }

  /** After a re-prepare: springs follow reduced motion, and playing layers rebind to the new layer definitions. */
  private adoptRebuiltScene(): void {
    this.renderer.setSpringsEnabled(!this.reduceMotion);
    for (const [name, rt] of [...this.layerRuntimes]) {
      const layer = this.scene.layers.find((l) => l.name === name);
      if (layer) this.layerRuntimes.set(name, { ...rt, layer });
      else this.layerRuntimes.delete(name);
    }
  }

  /** Re-prepares the scene and replaces the renderer, keeping state, orbit, color slots and slot textures. */
  private rebuild(): void {
    if (!this.document.scene3d) return;
    const slotRecord: Record<string, RGBA> = {};
    for (const [k, v] of this.colorSlots) slotRecord[k] = v;
    this.scene = prepareScene3D(this.document.scene3d, this.sceneParams, {
      resolveColor: this.resolveColor,
      colorSlots: slotRecord,
      defaultParams: this.document.params,
      props: this.sceneProps,
      theme: this.theme,
    });
    const previous = this.renderer;
    previous.dispose();
    this.renderer = new Scene3DWebRenderer(this.canvas, this.scene);
    this.adoptRebuiltScene();
    this.renderer.adoptFurMotion(previous);
    for (const [k, v] of this.colorSlots) this.renderer.setSlotColor(k, v);
    for (const [k, v] of this.slotTextures) this.renderer.setSlotTexture(k, v);
    for (const entry of this.componentTextures.values()) entry.lastKey = undefined;
    if (!this.scrubFrozen) {
      this.currentRestPose = evaluateScene3DState(this.scene, this.currentState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
      this.currentBasePose = this.applyActiveLoopToPose(this.currentRestPose, this.nowMs());
      this.currentPose = this.applyBindingsInstant(this.currentBasePose, 0);
    }
    this.syncComponentTextures();
    this.draw();
  }

  updateParams(params: Record<string, number>, colorSlots?: Record<string, RGBA>): void {
    if (!this.document.scene3d) return;
    this.sceneParams = { ...params };
    if (colorSlots) {
      for (const [k, v] of Object.entries(colorSlots)) this.colorSlots.set(k, v);
    }
    this.timelineParams = {};
    for (const [k, v] of Object.entries(params)) {
      if (k === "unit" || k in this.document.params) this.timelineParams[k] = v;
    }
    this.scene = prepareScene3D(this.document.scene3d, params, {
      resolveColor: this.resolveColor,
      colorSlots,
      defaultParams: this.document.params,
      props: this.sceneProps,
      theme: this.theme,
    });
    const previous = this.renderer;
    previous.dispose();
    this.renderer = new Scene3DWebRenderer(this.canvas, this.scene);
    this.adoptRebuiltScene();
    this.renderer.adoptFurMotion(previous);
    for (const [k, v] of this.colorSlots) this.renderer.setSlotColor(k, v);
    for (const [k, v] of this.slotTextures) this.renderer.setSlotTexture(k, v);
    for (const entry of this.componentTextures.values()) entry.lastKey = undefined;
    if (!this.scrubFrozen) {
      this.currentRestPose = evaluateScene3DState(this.scene, this.currentState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
      this.currentBasePose = this.applyActiveLoopToPose(this.currentRestPose, this.nowMs());
      this.currentPose = this.applyBindingsInstant(this.currentBasePose, 0);
    }
    this.syncComponentTextures();
    this.draw();
  }

  /** Programmatically updates hover state & normalized pointer `(x, y)` in `[0, 1]` for reactive bindings & hover state. */
  setPointer(x: number, y: number, hovered = true): void {
    const wasHovered = this.hovered;
    this.hovered = hovered;
    this.pointerX = Math.min(1, Math.max(0, x));
    this.pointerY = Math.min(1, Math.max(0, y));
    if (this.scrubFrozen) return;

    if (this.scene.hover?.state && this.scene.states[this.scene.hover.state]) {
      if (hovered && !wasHovered && !this.pressed) {
        this.preHoverState = this.currentState;
        if (this.currentState !== this.scene.hover.state) this.transition(this.scene.hover.state, { preserveOrbit: true });
      } else if (!hovered && wasHovered && this.preHoverState) {
        const restore = this.preHoverState;
        this.preHoverState = null;
        if (this.currentState === this.scene.hover.state) this.transition(restore, { preserveOrbit: true });
      }
    }

    if (!this.idleRaf && this.needsFrameLoop()) this.syncIdleLoop();
    if (!this.transitionPlayer && !this.actionPlayer && !this.idleRaf) {
      this.currentRestPose = evaluateScene3DState(this.scene, this.currentState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
      this.currentBasePose = this.applyActiveLoopToPose(this.currentRestPose, this.nowMs());
      this.currentPose = this.applyBindingsInstant(this.currentBasePose, 1 / 60);
      this.syncComponentTextures();
      this.draw();
    }
  }

  private canvasAspect(): number {
    const rect = this.canvas.getBoundingClientRect?.();
    const w = rect?.width || this.canvas.width || 1;
    const h = rect?.height || this.canvas.height || 1;
    return w / Math.max(h, 1);
  }

  private eventNormalizedXY(e: PointerEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect?.();
    const w = rect?.width || this.canvas.width || 1;
    const h = rect?.height || this.canvas.height || 1;
    const lx = rect ? e.clientX - rect.left : e.offsetX;
    const ly = rect ? e.clientY - rect.top : e.offsetY;
    return [Math.min(1, Math.max(0, lx / w)), Math.min(1, Math.max(0, ly / h))];
  }

  private attachPointerGestures(): void {
    const el = this.canvas;
    if (typeof el.addEventListener !== "function") return;
    let dragging = false;
    let moved = false;
    let lastX = 0;
    let lastY = 0;

    const releasePressAnticipation = (restoreMode: "transition" | "silent" | "none") => {
      this.pressed = false;
      this.activeInputs = {};
      if (restoreMode !== "none" && this.prePressState) {
        const prev = this.prePressState;
        this.prePressState = null;
        if (this.currentState !== prev) {
          if (restoreMode === "transition") {
            this.transition(prev, { preserveOrbit: true });
          } else {
            this.transitionPlayer?.cancel();
            this.transitionPlayer = null;
            this.currentState = prev;
            this.onStateChange?.(prev);
          }
        }
      } else {
        this.prePressState = null;
      }
    };

    const onEnter = (e: PointerEvent) => {
      const [nx, ny] = this.eventNormalizedXY(e);
      this.setPointer(nx, ny, true);
    };
    const onLeave = () => {
      this.setPointer(0.5, 0.5, false);
    };
    const onDown = (e: PointerEvent) => {
      if (this.scrubFrozen) return;
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
      this.pressed = true;
      el.setPointerCapture?.(e.pointerId);

      const [nx, ny] = this.eventNormalizedXY(e);
      this.pointerX = nx;
      this.pointerY = ny;
      const hit = raycastScene3D(this.scene, this.currentPose, nx, ny, this.canvasAspect());
      if (hit) {
        for (const n of hit.ancestors) this.activeInputs[`${n}Pressed`] = true;
      }
      const pressState = matchScene3DPress(this.scene, this.currentState, nx, ny, hit?.ancestors);
      if (pressState && this.scene.states[pressState]) {
        this.prePressState = this.currentState;
        this.transition(pressState, { preserveOrbit: true });
      }
    };
    const onMove = (e: PointerEvent) => {
      if (this.scrubFrozen) return;
      const [nx, ny] = this.eventNormalizedXY(e);
      if (!dragging) {
        this.setPointer(nx, ny, true);
        return;
      }
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (Math.hypot(dx, dy) > 2) {
        moved = true;
        if (this.scene.orbit && this.prePressState) {
          releasePressAnticipation("transition");
        }
      }
      lastX = e.clientX;
      lastY = e.clientY;
      this.pointerX = nx;
      this.pointerY = ny;
      this.applyOrbitDelta(dx, dy);
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (this.scrubFrozen) return;
      const [nx, ny] = this.eventNormalizedXY(e);
      if (!moved) {
        const tapState = this.prePressState ?? this.currentState;
        const hit = raycastScene3D(this.scene, this.currentPose, nx, ny, this.canvasAspect());
        const rule = matchScene3DTap(this.scene, tapState, nx, ny, hit?.ancestors);
        if (rule) {
          const restoreMode = rule.transitionTo ? "none" : rule.action ? "silent" : "transition";
          releasePressAnticipation(restoreMode);
          if (rule.transitionTo) this.transition(rule.transitionTo);
          if (rule.action) {
            const action = this.scene.actions[rule.action];
            const mergedParams = action ? resolveScene3DActionParams(this.scene, action, rule.params) : undefined;
            this.runAction(rule.action, mergedParams);
          }
          if (rule.emit) this.onEvent?.(rule.emit);
        } else {
          releasePressAnticipation("transition");
        }
      } else {
        releasePressAnticipation("transition");
      }
    };

    el.addEventListener("pointerenter", onEnter);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    this.detachListeners.push(() => {
      el.removeEventListener("pointerenter", onEnter);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
    });
  }

  transition(toState: string, options?: { preserveOrbit?: boolean }): void {
    this.scrubFrozen = false;
    this.actionPlayer?.cancel();
    this.actionPlayer = null;
    this.activeActionName = null;
    this.actionBlendOut = null;
    const wasBlendingLoops = this.transitionBlendingLoops;
    this.transitionPlayer?.cancel();
    this.transitionPlayer = null;
    this.transitionBlendingLoops = false;

    const fromState = this.currentState;
    const prevLoopName = this.stateTimelineName;
    const startRestPose = this.currentRestPose;
    const startBasePose = this.currentBasePose;
    this.currentState = toState;
    if (!options?.preserveOrbit) {
      this.orbitYaw = 0;
      this.orbitPitch = 0;
    }
    this.onStateChange?.(toState);

    const rule = findScene3DTransition(this.scene, fromState, toState);
    if (!rule || !this.document.timelines[rule.timeline]) {
      this.prepareActiveLoopTimeline(true);
      this.currentRestPose = evaluateScene3DState(this.scene, toState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
      this.currentBasePose = this.applyActiveLoopToPose(this.currentRestPose, this.nowMs());
      this.currentPose = this.applyBindingsInstant(this.currentBasePose, 0);
      this.syncComponentTextures();
      this.draw();
      if (!this.idleRaf && this.needsFrameLoop()) this.syncIdleLoop();
      return;
    }

    // Activate target state's continuous loop immediately so shared ambient timelines
    // (like breathe3d) flow uninterrupted through the transition with zero snap on settle,
    // and mismatched loops crossfade smoothly into the live target loop instead of static rest.
    this.prepareActiveLoopTimeline(false);
    const sharedLoop = Boolean(
      !wasBlendingLoops &&
      prevLoopName &&
      prevLoopName === this.stateTimelineName &&
      this.idlePrepared,
    );
    this.transitionBlendingLoops = !sharedLoop;

    const targetName = rule.target ?? "transition";
    const player = new Player(
      this.document,
      rule.timeline,
      (frame: Frame) => {
        const now = this.nowMs();
        const endRestPose = evaluateScene3DState(this.scene, toState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
        const restPose = evaluateScene3DTransitionToPose(this.scene, startRestPose, endRestPose, frame, targetName);
        let basePose: Scene3DEvaluatedPose;
        if (sharedLoop) {
          basePose = this.applyActiveLoopToPose(restPose, now);
        } else {
          const liveEndPose = this.applyActiveLoopToPose(endRestPose, now);
          basePose = evaluateScene3DTransitionToPose(this.scene, startBasePose, liveEndPose, frame, targetName);
        }
        this.currentRestPose = restPose;
        this.currentBasePose = basePose;
        this.currentPose = this.applyBindingsInstant(basePose, this.stepBindingsDt(now));
        this.syncComponentTextures();
        this.draw();
      },
      {
        params: this.timelineParams,
        clock: this.clock,
        reduceMotion: this.reduceMotion,
      },
    );
    player.on("*", (cue) => this.onEvent?.(cue.emit, cue.value));
    player.onEnd(() => {
      this.transitionPlayer = null;
      this.transitionBlendingLoops = false;
      this.currentRestPose = evaluateScene3DState(this.scene, toState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
      this.syncComponentTextures();
      this.draw();
      if (!this.idleRaf && this.needsFrameLoop()) this.syncIdleLoop();
    });
    this.transitionPlayer = player;
    player.play();
  }

  runAction(
    actionName: string,
    paramsOrOnComplete?: Record<string, number> | (() => void),
    maybeOnComplete?: () => void,
  ): void {
    const runtimeParams = typeof paramsOrOnComplete === "function" ? undefined : paramsOrOnComplete;
    const onComplete = typeof paramsOrOnComplete === "function" ? paramsOrOnComplete : maybeOnComplete;

    const action = this.scene.actions[actionName];
    if (!action) return;
    if (action.requireState && this.currentState !== action.requireState) return;
    this.scrubFrozen = false;
    this.actionPlayer?.cancel();
    this.actionPlayer = null;
    this.actionBlendOut = null;
    this.transitionPlayer?.cancel();
    this.transitionPlayer = null;
    this.transitionBlendingLoops = false;

    const mergedParams: Record<string, number> = {
      ...this.timelineParams,
      ...resolveScene3DActionParams(this.scene, action, undefined, runtimeParams),
    };
    // Ensure the active state's continuous ambient loop stays alive underneath the action layer
    this.prepareActiveLoopTimeline(false);
    const startLivePose = this.currentBasePose;
    const blendIn = resolveBlendConfig(action.blendIn, this.theme);
    const blendOut = resolveBlendConfig(action.blendOut, this.theme);
    const actionStartMs = this.nowMs();
    this.activeActionName = actionName;
    this.activeActionFrame = 0;

    let frameCounter = 0;
    const player = new Player(
      this.document,
      action.timeline,
      (frame: Frame) => {
        this.activeActionFrame = frameCounter++;
        const now = this.nowMs();
        const liveBase = this.evaluateLiveBasePose(now);
        let pose = evaluateScene3DActionFrame(this.scene, liveBase, action, frame);
        if (blendIn) {
          const elapsed = now - actionStartMs;
          const rawP = Math.min(1, Math.max(0, elapsed / blendIn.durationMs));
          if (rawP < 1) {
            const w = blendIn.easing.progress(rawP, blendIn.durationMs * 0.001);
            pose = blendScene3DPoses(this.scene, startLivePose, pose, w);
          }
        }
        this.currentBasePose = pose;
        this.currentPose = this.applyBindingsInstant(pose, this.stepBindingsDt(now));
        this.syncComponentTextures();
        this.draw();
      },
      {
        params: mergedParams,
        clock: this.clock,
        reduceMotion: this.reduceMotion,
      },
    );
    player.on("*", (cue) => this.onEvent?.(cue.emit, cue.value));
    player.onEnd(() => {
      const endPose = this.currentBasePose;
      this.actionPlayer = null;
      this.activeActionName = null;

      const finishAction = () => {
        if (action.then && action.then !== "resumeStateTimeline" && action.then !== "hold" && this.scene.states[action.then]) {
          this.transition(action.then);
        } else if (action.then !== "hold") {
          this.prepareActiveLoopTimeline(true);
          if (!this.idleRaf && this.needsFrameLoop()) this.syncIdleLoop();
        }
        onComplete?.();
      };

      if (action.then === "hold") {
        this.syncComponentTextures();
        this.draw();
        onComplete?.();
        return;
      }

      if (blendOut && !this.reduceMotion && typeof requestAnimationFrame === "function") {
        this.prepareActiveLoopTimeline(false);
        this.actionBlendOut = {
          startMs: this.nowMs(),
          durationMs: blendOut.durationMs,
          easing: (p, durSec) => blendOut.easing.progress(p, durSec),
          fromPose: endPose,
          onComplete: finishAction,
        };
        if (!this.idleRaf) this.syncIdleLoop();
      } else {
        const liveBase = this.evaluateLiveBasePose(this.nowMs());
        this.currentBasePose = liveBase;
        this.currentPose = this.applyBindingsInstant(liveBase, 0);
        this.syncComponentTextures();
        this.draw();
        finishAction();
      }
    });
    this.actionPlayer = player;
    player.play();
  }

  /** True when the controller is frozen on an externally scrubbed timeline frame. */
  get isScrubFrozen(): boolean {
    return this.scrubFrozen;
  }

  /** Freezes live idle/binding loops and renders an exact scrubbed pose on the canvas. */
  showScrubbedPose(pose: Scene3DEvaluatedPose, timeSec = 0): void {
    this.scrubFrozen = true;
    this.stop();
    this.currentRestPose = pose;
    this.currentBasePose = pose;
    this.currentPose = pose;
    this.timeSec = timeSec;
    this.syncComponentTextures();
    this.renderer.render(pose, { timeSec, rigTimeSec: timeSec });
  }

  /** Releases an externally frozen scrubbed frame and resumes live idle/binding loops. */
  releaseScrub(): void {
    if (!this.scrubFrozen) return;
    this.scrubFrozen = false;
    if (!this.idleRaf && this.needsFrameLoop()) this.syncIdleLoop();
  }

  /** Scrubs a state transition timeline at normalized progress `t` (0..1) for live preview. */
  showTransitionAt(fromState: string, toState: string, timelineName: string, t: number, targetName = "transition"): void {
    const fromPose = evaluateScene3DState(this.scene, fromState);
    const clamped = Math.max(0, Math.min(1, t));
    if (!this.document.timelines[timelineName]) {
      const pose = clamped >= 0.5 ? evaluateScene3DState(this.scene, toState) : fromPose;
      this.showScrubbedPose(pose, 0);
      return;
    }
    const prepared = prepareTimeline(this.document, timelineName, { params: this.timelineParams });
    const atFrame = clamped * prepared.duration;
    const frame = sampleTimeline(prepared, atFrame);
    const pose = evaluateScene3DTransitionFrame(this.scene, fromPose, toState, frame, targetName);
    this.showScrubbedPose(pose, atFrame / Math.max(1, prepared.fps));
  }

  /** Scrubs a 3D action timeline at normalized progress `t` (0..1) for live preview. */
  showActionAt(actionName: string, t: number, runtimeParams?: Record<string, number>): void {
    const action = this.scene.actions[actionName];
    if (!action) return;
    const stateName = action.requireState ?? this.currentState;
    const basePose = evaluateScene3DState(this.scene, stateName);
    const mergedParams: Record<string, number> = {
      ...this.timelineParams,
      ...resolveScene3DActionParams(this.scene, action, undefined, runtimeParams),
    };
    const prepared = prepareTimeline(this.document, action.timeline, { params: mergedParams });
    const atFrame = Math.max(0, Math.min(1, t)) * prepared.duration;
    const frame = sampleTimeline(prepared, atFrame);
    const pose = evaluateScene3DActionFrame(this.scene, basePose, action, frame);
    this.showScrubbedPose(pose, atFrame / Math.max(1, prepared.fps));
  }

  applyOrbitDelta(deltaX: number, deltaY: number): void {
    const orbit = this.scene.orbit;
    if (!orbit) return;
    const degToRad = Math.PI / 180;
    this.orbitYaw += deltaX * orbit.yawSensitivity * degToRad;
    this.orbitPitch = Math.min(
      orbit.maxOrbitPitch,
      Math.max(-orbit.maxOrbitPitch, this.orbitPitch + deltaY * orbit.pitchSensitivity * degToRad),
    );
    this.currentRestPose = evaluateScene3DState(this.scene, this.currentState, {
      yaw: this.orbitYaw,
      pitch: this.orbitPitch,
    });
    this.currentBasePose = this.applyActiveLoopToPose(this.currentRestPose, this.nowMs());
    this.currentPose = this.applyBindingsInstant(this.currentBasePose, 0);
    this.draw();
  }

  handleTap(normalizedX: number, normalizedY = 0.5): void {
    const hit = raycastScene3D(this.scene, this.currentPose, normalizedX, normalizedY, this.canvasAspect());
    const rule = matchScene3DTap(this.scene, this.currentState, normalizedX, normalizedY, hit?.ancestors);
    if (!rule) return;
    if (rule.transitionTo) this.transition(rule.transitionTo);
    if (rule.action) {
      const action = this.scene.actions[rule.action];
      const mergedParams = action ? resolveScene3DActionParams(this.scene, action, rule.params) : undefined;
      this.runAction(rule.action, mergedParams);
    }
    if (rule.emit) this.onEvent?.(rule.emit);
  }

  stop(): void {
    this.stopIdleLoop();
    this.transitionPlayer?.cancel();
    this.transitionPlayer = null;
    this.transitionBlendingLoops = false;
    this.actionPlayer?.cancel();
    this.actionPlayer = null;
    this.activeActionName = null;
    this.actionBlendOut = null;
  }

  destroy(): void {
    this.stopIdleLoop();
    this.stopFurLoop();
    this.stop();
    this.renderer.dispose();
    for (const detach of this.detachListeners.splice(0)) detach();
  }
}
