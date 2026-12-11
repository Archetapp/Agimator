import {
  evaluateComponentBindings,
  resolveBlendConfig,
  type BindingSpringState,
  type ComponentPointer,
} from "./component-bindings.js";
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
  blendScene3DPoses,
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
  evaluateScene3DTransitionFrame,
  evaluateScene3DTransitionToPose,
  evaluateSubdividedPlaneMesh,
  evaluateTorusMesh,
  evaluateTubeMesh,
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
function buildWaveSphereLattice(segments: number, latSegments: number): SubMesh {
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

// uDeformMode: 0 = static mesh; 1 = waveSphere lattice (aPos = theta, phi, pole), deformed here so animating
// wave.* never rebuilds vertex buffers; 2 = mesh conformed onto a waveSphere host (evaluateConformedMesh on the GPU).
// uWave0 = (radiusXY, radiusZ, lobes, amplitude), uWave1 = (phase, secondaryLobes, secondaryAmplitude, secondaryPhase),
// uConform = (offsetX, offsetY, conformOffset, 1/hostScaleX), uConform2 = (1/hostScaleY, hostScaleZ, 0, 0).
// Same math as Android Scene3DGLView.VERT_SRC and the iOS SceneKit shader modifiers.
const VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec2 aUv;
uniform mat4 uModel;
uniform mat3 uNormalMat;
uniform mat4 uViewProj;
uniform float uDeformMode;
uniform vec4 uWave0;
uniform vec4 uWave1;
uniform vec4 uConform;
uniform vec4 uConform2;
varying vec3 vNorm;
varying vec3 vWorld;
varying vec2 vUv;
void main() {
  vec3 lp = aPos;
  vec3 ln = aNorm;
  if (uDeformMode > 0.5) {
    float rxyBase = max(0.001, uWave0.x);
    float rzBase = max(0.001, uWave0.y);
    float k1 = uWave0.z; float a1 = uWave0.w; float p1 = uWave1.x;
    float k2 = uWave1.y; float a2 = uWave1.z; float p2 = uWave1.w;
    if (uDeformMode < 1.5) {
      float theta = aPos.x;
      float phi = aPos.y;
      float st = sin(theta); float ct = cos(theta);
      float cp = cos(phi); float sp = sin(phi);
      float arg1 = k1 * phi + p1;
      float arg2 = k2 * phi + p2;
      float w = a1 * cos(arg1) + a2 * cos(arg2);
      float dw = -a1 * k1 * sin(arg1) - a2 * k2 * sin(arg2);
      float r = max(0.001, rxyBase + w * st) * st;
      lp = vec3(r * cp, r * sp, rzBase * ct);
      if (aPos.z > 0.5) {
        ln = vec3(0.0, 0.0, 1.0);
      } else if (aPos.z < -0.5) {
        ln = vec3(0.0, 0.0, -1.0);
      } else {
        float tz = -rzBase * st;
        float drDTheta = (rxyBase + 2.0 * w * st) * ct;
        float drDPhi = dw * st * st;
        float tx = drDTheta * cp; float ty = drDTheta * sp;
        float bx = drDPhi * cp - r * sp; float by = drDPhi * sp + r * cp;
        vec3 nn = vec3(-tz * by, tz * bx, tx * by - ty * bx);
        float nl = length(nn);
        ln = nl > 1e-6 ? nn / nl : vec3(0.0, 0.0, ct >= 0.0 ? 1.0 : -1.0);
      }
    } else {
      float sx = (aPos.x + uConform.x) * uConform.w;
      float sy = (aPos.y + uConform.y) * uConform2.x;
      float rho = length(vec2(sx, sy));
      float phi = rho > 1e-6 ? atan(sy, sx) : 0.0;
      float waveOff = a1 * cos(k1 * phi + p1) + a2 * cos(k2 * phi + p2);
      float s;
      if (abs(waveOff) < 1e-5) {
        s = min(0.999, rho / rxyBase);
      } else {
        float disc = rxyBase * rxyBase + 4.0 * waveOff * rho;
        float rawS = disc >= 0.0 ? (-rxyBase + sqrt(disc)) / (2.0 * waveOff) : rho / max(0.001, rxyBase + waveOff);
        s = clamp(rawS, 0.0, 0.999);
      }
      float ct = sqrt(max(0.0, 1.0 - s * s));
      float surfZ = rzBase * ct * uConform2.y;
      float rEq = max(0.001, rxyBase + waveOff * s);
      float invREq2 = 1.0 / (rEq * rEq);
      vec3 surfN = normalize(vec3(sx * invREq2, sy * invREq2, ct / rzBase));
      float lift = aPos.z + uConform.z;
      lp = vec3(aPos.x + surfN.x * lift, aPos.y + surfN.y * lift, surfZ + surfN.z * lift);
      ln = abs(aNorm.z) > 0.85 ? surfN * (aNorm.z >= 0.0 ? 1.0 : -1.0) : normalize(aNorm + surfN * 0.25);
    }
  }
  vec4 world = uModel * vec4(lp, 1.0);
  vWorld = world.xyz;
  vNorm = normalize(uNormalMat * ln);
  vUv = aUv;
  gl_Position = uViewProj * world;
}
`;

const FRAG_SRC = `
precision highp float;
varying vec3 vNorm;
varying vec3 vWorld;
varying vec2 vUv;
uniform vec4 uColor;
uniform sampler2D uTex;
uniform float uHasTex;
uniform float uTexTint;
uniform float uUnlit;
uniform float uDebugMode;
uniform float uRoughness;
uniform float uMetalness;
uniform vec3 uEmissive;
uniform float uOpacity;
uniform float uClearcoat;
uniform float uIridescence;
uniform float uTransmission;
uniform float uIor;
uniform float uThickness;
uniform float uDispersion;
uniform vec3 uAttenuationColor;
uniform float uAttenuationDistance;
uniform sampler2D uTransmissionTex;
uniform float uHasTransmissionTex;
uniform vec2 uResolution;
uniform mat4 uViewProj;
uniform float uEnvMode;
uniform vec3 uCamPos;
uniform vec3 uAmbient;
uniform vec3 uLightDir0;
uniform vec3 uLightCol0;
uniform vec3 uLightDir1;
uniform vec3 uLightCol1;

const float PI = 3.14159265;

float D_GGX(float ndh, float a) {
  float a2 = a * a;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 0.0001);
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// Thin-film iridescent rainbow spectrum
vec3 evalIridescence(float ndv, vec3 worldPos) {
  float phase = (1.0 - ndv) * 6.2 + (worldPos.x * 1.4 + worldPos.y * 1.1);
  return 0.55 + 0.45 * cos(phase + vec3(0.0, 2.094, 4.188));
}

// Procedural studio softbox IBL with 4 selectable environments (0: studio, 1: warmJewelry, 2: dramaticDark, 3: softPastel)
vec3 sampleStudioEnv(vec3 R, float rough) {
  float y = clamp(R.y, -1.0, 1.0);
  vec3 skyLo = vec3(0.70, 0.71, 0.74);
  vec3 skyHi = vec3(1.06, 1.05, 1.03);
  vec3 floorLo = vec3(0.46, 0.43, 0.39);
  vec3 floorHi = vec3(0.68, 0.64, 0.59);
  vec3 keyTint = vec3(1.0, 0.98, 0.93);
  vec3 rimTint = vec3(0.88, 0.93, 1.0);

  if (uEnvMode > 0.5 && uEnvMode < 1.5) {
    // warmJewelry: golden champagne lightbox & rich amber bounce
    skyLo = vec3(0.76, 0.70, 0.60);
    skyHi = vec3(1.12, 1.05, 0.92);
    floorLo = vec3(0.48, 0.38, 0.26);
    floorHi = vec3(0.76, 0.64, 0.46);
    keyTint = vec3(1.08, 0.96, 0.80);
    rimTint = vec3(1.0, 0.90, 0.74);
  } else if (uEnvMode >= 1.5 && uEnvMode < 2.5) {
    // Crisp dark studio room softboxes for jewel-like glass bevels
    skyLo = vec3(0.05, 0.06, 0.09);
    skyHi = vec3(0.18, 0.21, 0.28);
    floorLo = vec3(0.03, 0.035, 0.05);
    floorHi = vec3(0.09, 0.10, 0.14);
    keyTint = vec3(1.45, 1.48, 1.55);
    rimTint = vec3(1.15, 1.28, 1.48);
  } else if (uEnvMode >= 2.5) {
    // softPastel: airy lavender-peach studio glow
    skyLo = vec3(0.82, 0.80, 0.92);
    skyHi = vec3(1.06, 1.02, 1.08);
    floorLo = vec3(0.66, 0.60, 0.68);
    floorHi = vec3(0.88, 0.80, 0.84);
    keyTint = vec3(1.05, 0.96, 0.98);
    rimTint = vec3(0.84, 0.92, 1.08);
  }

  vec3 sky = mix(skyLo, skyHi, smoothstep(-0.12, 0.70, y));
  vec3 floorBounce = mix(floorLo, floorHi, smoothstep(-1.0, -0.05, y));
  vec3 env = mix(floorBounce, sky, smoothstep(-0.18, 0.16, y));

  float sharpness = mix(32.0, 2.5, rough);
  float frontSoftbox = pow(max(dot(R, normalize(vec3(-0.22, 0.34, 0.91))), 0.0), mix(10.0, 1.8, rough));
  float keyCard = pow(max(dot(R, normalize(vec3(-0.48, 0.62, 0.62))), 0.0), sharpness);
  float topStrip = pow(max(dot(R, normalize(vec3(0.18, 0.88, 0.44))), 0.0), sharpness * 0.8);
  float rimCard = pow(max(dot(R, normalize(vec3(0.76, 0.24, -0.60))), 0.0), sharpness * 0.65);

  float cardGain = mix(1.15, 0.24, rough);
  env += keyTint * frontSoftbox * mix(0.46, 0.14, rough);
  env += keyTint * keyCard * cardGain;
  env += vec3(0.96, 0.98, 1.0) * topStrip * (cardGain * 0.72);
  env += rimTint * rimCard * (cardGain * 0.68);

  // Crisp jewel sparkle glint for glossy surfaces
  float sparkle = pow(max(dot(R, normalize(vec3(-0.32, 0.56, 0.76))), 0.0), 110.0) * (1.0 - smoothstep(0.04, 0.26, rough));
  env += vec3(1.38, 1.34, 1.28) * sparkle;

  float horizonDip = exp(-pow((y + 0.14) * mix(5.0, 1.8, rough), 2.0));
  env *= 1.0 - horizonDip * mix(0.20, 0.03, rough);
  return env;
}

vec3 evalDirLight(vec3 N, vec3 V, vec3 L, vec3 lightCol, vec3 baseRgb, vec3 F0, float r, float m, float coat) {
  float ndl = max(dot(N, L), 0.0);
  float wrap = r * 0.30 * (1.0 - m * 0.55);
  float ndlWrap = max((dot(N, L) + wrap) / (1.0 + wrap), 0.0);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float vdh = max(dot(V, H), 0.0);
  float ndv = max(dot(N, V), 0.001);

  float a = max(0.055, r * r);
  float D = D_GGX(ndh, a);
  vec3 F = fresnelSchlick(vdh, F0);
  float vis = 0.25 / max(ndv * max(ndl, 0.05) + 0.12, 0.12);
  vec3 spec = min(D * F * vis, vec3(3.4)) * ndl;

  // Optional glossy clearcoat layer
  if (coat > 0.01) {
    float Dc = D_GGX(ndh, 0.045);
    vec3 Fc = fresnelSchlick(vdh, vec3(0.04));
    spec += min(Dc * Fc * vis, vec3(2.5)) * ndl * coat;
  }

  vec3 kD = (vec3(1.0) - F) * (1.0 - m * 0.62);
  vec3 diff = kD * baseRgb * ndlWrap;
  return (diff + spec) * lightCol;
}

vec2 refractedUv(vec3 V, vec3 N, vec3 worldPos, float ior, float thick) {
  vec3 refr = refract(-V, N, 1.0 / max(ior, 1.001));
  if (dot(refr, refr) < 0.0001) {
    refr = reflect(-V, N);
  }
  vec4 clipExit = uViewProj * vec4(worldPos + refr * thick, 1.0);
  return clamp((clipExit.xy / max(abs(clipExit.w), 0.001)) * 0.5 + 0.5, vec2(0.002), vec2(0.998));
}

vec4 sampleRefracted(vec3 V, vec3 N, vec3 worldPos, float ior, float rough, float thick, vec2 dispBlurDir) {
  vec3 refr = refract(-V, N, 1.0 / max(ior, 1.001));
  if (dot(refr, refr) < 0.0001) {
    refr = reflect(-V, N);
  }
  vec3 envCol = sampleStudioEnv(refr, rough);
  vec3 darkGlass = mix(vec3(0.036, 0.044, 0.056), envCol * 0.22, 0.45);
  if (uHasTransmissionTex < 0.5) return vec4(darkGlass, 0.0);
  vec2 clampedUv = refractedUv(V, N, worldPos, ior, thick);
  // Hardware-mipmapped optical bokeh blur + continuous directional chromatic smear
  float lodBias = clamp(rough * 4.2 + thick * 1.05, 0.4, 3.2);
  vec2 bOff = (2.6 + thick * 1.6) / max(uResolution, vec2(1.0));
  vec2 d1 = dispBlurDir * 0.48;
  vec4 s0 = texture2D(uTransmissionTex, clampedUv, lodBias);
  vec4 s1 = texture2D(uTransmissionTex, clamp(clampedUv + d1 + vec2(bOff.x, 0.0), vec2(0.002), vec2(0.998)), lodBias);
  vec4 s2 = texture2D(uTransmissionTex, clamp(clampedUv - d1 + vec2(-bOff.x, 0.0), vec2(0.002), vec2(0.998)), lodBias);
  vec4 s3 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(0.0, bOff.y), vec2(0.002), vec2(0.998)), lodBias);
  vec4 s4 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(0.0, -bOff.y), vec2(0.002), vec2(0.998)), lodBias);
  vec4 bg = s0 * 0.34 + (s1 + s2) * 0.21 + (s3 + s4) * 0.12;
  float cov = clamp(bg.a * 2.45, 0.0, 1.0);
  vec3 refrLit = bg.rgb * 2.85;
  vec3 col = mix(darkGlass, refrLit, cov);
  return vec4(col, cov);
}

void main() {
  vec4 texel = uHasTex > 0.5 ? texture2D(uTex, vUv) : vec4(1.0);
  vec4 base = uHasTex > 0.5
    ? (uTexTint > 0.5 ? vec4(texel.rgb * uColor.rgb, texel.a * uColor.a) : texel)
    : uColor;
  if (uUnlit > 0.5) {
    gl_FragColor = vec4(base.rgb * uColor.rgb, base.a * uColor.a);
    return;
  }
  vec3 N = normalize(gl_FrontFacing ? vNorm : -vNorm);
  if (uDebugMode > 0.5 && uDebugMode < 1.5) {
    gl_FragColor = vec4(N * 0.5 + 0.5, 1.0);
    return;
  }
  vec3 V = normalize(uCamPos - vWorld);
  float r = clamp(uRoughness, 0.02, 1.0);
  float m = clamp(uMetalness, 0.0, 1.0);
  float coat = clamp(uClearcoat, 0.0, 1.0);
  float irid = clamp(uIridescence, 0.0, 1.0);
  float trans = clamp(uTransmission, 0.0, 1.0);
  float ior = clamp(uIor, 1.0, 2.5);
  float ndv = max(dot(N, V), 0.0);

  float dielF0 = trans > 0.001 ? pow((ior - 1.0) / (ior + 1.0), 2.0) : 0.05;
  vec3 F0 = mix(vec3(dielF0), base.rgb, m);
  if (irid > 0.01) {
    F0 = mix(F0, evalIridescence(ndv, vWorld), irid * (trans > 0.001 ? 0.45 : 0.65));
  }
  vec3 Fenv = fresnelSchlick(ndv, F0);

  // Diffuse hemisphere ambient + gentle camera fill (suppressed on optically transmissive glass)
  float hemi = mix(0.88, 1.12, N.y * 0.5 + 0.5);
  float camBounce = ndv * mix(0.20, 0.12, m) * mix(0.65, 1.0, r);
  vec3 kDEnv = (vec3(1.0) - Fenv * 0.55) * (1.0 - m * 0.52) * (1.0 - trans);
  vec3 lit = base.rgb * kDEnv * (uAmbient * hemi + vec3(camBounce));

  // Physically-based optical transmission + 7-band spectral chromatic dispersion
  float refractedCoverage = 0.0;
  float unbentCoverage = 0.0;
  if (trans > 0.001) {
    float thick = max(uThickness, 0.05);
    float halfSpread = min((ior - 1.0) * 0.025 * max(uDispersion, 0.0), (ior - 1.0) * 0.85);
    if (uHasTransmissionTex > 0.5) {
      vec2 screenUv = clamp(gl_FragCoord.xy / max(uResolution, vec2(1.0)), vec2(0.002), vec2(0.998));
      unbentCoverage = texture2D(uTransmissionTex, screenUv, -4.0).a;
    }
    vec3 transmitted;
    if (halfSpread > 0.001) {
      vec2 uvStart = refractedUv(V, N, vWorld, max(1.001, ior - halfSpread), thick);
      vec2 uvEnd = refractedUv(V, N, vWorld, ior + halfSpread, thick);
      vec2 bandStep = (uvEnd - uvStart) * (1.0 / 6.0);
      float stepLen = length(bandStep);
      vec2 dispBlurDir = stepLen > 0.06 ? bandStep * (0.06 / stepLen) : bandStep;
      vec4 s0 = sampleRefracted(V, N, vWorld, max(1.001, ior - halfSpread), r, thick, dispBlurDir);
      vec4 s1 = sampleRefracted(V, N, vWorld, max(1.001, ior - halfSpread * 0.66), r, thick, dispBlurDir);
      vec4 s2 = sampleRefracted(V, N, vWorld, max(1.001, ior - halfSpread * 0.33), r, thick, dispBlurDir);
      vec4 s3 = sampleRefracted(V, N, vWorld, ior, r, thick, dispBlurDir);
      vec4 s4 = sampleRefracted(V, N, vWorld, ior + halfSpread * 0.33, r, thick, dispBlurDir);
      vec4 s5 = sampleRefracted(V, N, vWorld, ior + halfSpread * 0.66, r, thick, dispBlurDir);
      vec4 s6 = sampleRefracted(V, N, vWorld, ior + halfSpread, r, thick, dispBlurDir);
      transmitted = vec3(
        s0.r * 0.42 + s1.r * 0.36 + s2.r * 0.22,
        s1.g * 0.12 + s2.g * 0.24 + s3.g * 0.32 + s4.g * 0.22 + s5.g * 0.10,
        s4.b * 0.20 + s5.b * 0.38 + s6.b * 0.42
      );
      refractedCoverage = max(max(max(s0.a, s1.a), max(s2.a, s3.a)), max(max(s4.a, s5.a), s6.a));
    } else {
      vec4 s = sampleRefracted(V, N, vWorld, ior, r, thick, vec2(0.0));
      transmitted = s.rgb;
      refractedCoverage = s.a;
    }
    // Beer-Lambert volume absorption tint
    vec3 atten = pow(max(uAttenuationColor, vec3(0.01)), vec3(thick / max(uAttenuationDistance, 0.01)));
    transmitted *= atten * base.rgb;
    lit += transmitted * (vec3(1.0) - Fenv) * trans;
  }

  // Studio IBL specular reflection along R = reflect(-V, N)
  vec3 R = reflect(-V, N);
  vec3 envSpec = sampleStudioEnv(R, r);
  float envStrength = mix(1.0, 0.14, r * r) * mix(trans > 0.001 ? 1.25 : 0.72, 1.18, m);
  lit += envSpec * Fenv * envStrength;

  // Clearcoat studio reflection + iridescent Fresnel sheen
  if (coat > 0.01) {
    vec3 coatEnv = sampleStudioEnv(R, 0.04);
    float coatF = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    lit += coatEnv * coatF * coat * (trans > 0.001 ? 1.15 : 0.9);
  }
  if (irid > 0.01) {
    vec3 iridCol = evalIridescence(ndv, vWorld);
    lit += iridCol * pow(1.0 - ndv, 2.2) * irid * (trans > 0.001 ? 0.35 : 0.55);
  }

  // Key & rim directional PBR lights (specular-only on fully transmissive glass)
  vec3 dirBase = base.rgb * (1.0 - trans);
  vec3 L0 = normalize(-uLightDir0);
  lit += evalDirLight(N, V, L0, uLightCol0, dirBase, F0, r, m, coat);

  vec3 L1 = normalize(-uLightDir1);
  lit += evalDirLight(N, V, L1, uLightCol1, dirBase, F0, r, m, coat);

  // Translucent crystal/gem internal rim luminescence & Fresnel alpha boost
  float outAlpha = clamp(base.a * uOpacity, 0.0, 1.0);
  if (trans > 0.001) {
    float rim = pow(1.0 - ndv, 2.8);
    float edgeHighlight = pow(1.0 - ndv, 4.5);
    // Razor-crisp liquid-glass silver bevel reflection + clean dark interior
    lit += vec3(0.86, 0.91, 0.98) * (rim * 0.22 + edgeHighlight * 0.68) * (0.4 + 0.6 * coat);
    float glassBodyAlpha = clamp(mix(0.76, 0.98, clamp(Fenv.r * 2.2 + rim * 0.82, 0.0, 1.0)) * uOpacity, 0.2, 1.0);
    float replaceUnbent = smoothstep(0.02, 0.12, unbentCoverage);
    float refractedBoost = clamp(refractedCoverage * 1.15, 0.0, 1.0);
    outAlpha = clamp(mix(outAlpha, max(max(glassBodyAlpha, refractedBoost), replaceUnbent), trans), 0.2, 1.0);
  } else if (uOpacity < 0.99) {
    float rim = pow(1.0 - ndv, 2.5);
    lit += base.rgb * (0.28 + 0.45 * (1.0 - r)) * (0.4 + 0.6 * ndv);
    outAlpha = clamp(outAlpha + rim * 0.35 + coat * 0.12, 0.08, 1.0);
  }

  // Self-illumination (emissive glow)
  lit += uEmissive;

  // Soft highlight shoulder
  vec3 soft = lit / (vec3(1.0) + max(lit - vec3(0.84), vec3(0.0)) * 0.65);
  gl_FragColor = vec4(clamp(soft, 0.0, 1.0), outAlpha);
}
`;

const BACKDROP_VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.999, 1.0);
}
`;

const BACKDROP_FRAG_SRC = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTex;
void main() {
  gl_FragColor = texture2D(uTex, vUv);
}
`;

// MARK: - WebGL Renderer

interface GLSubMesh {
  posBuf: WebGLBuffer;
  normBuf: WebGLBuffer;
  uvBuf: WebGLBuffer;
  idxBuf: WebGLBuffer;
  indexType: number;
  /** CPU copy of the triangle indices; the wireframe edge buffer is built from it on first wireframe draw. */
  triIndices: ArrayLike<number>;
  wireBuf?: WebGLBuffer;
  wireCount?: number;
  wireIndexType?: number;
  count: number;
  materialSlot: number;
}

export type Scene3DDebugMode = "shaded" | "normals" | "wireframe";

export interface Scene3DRenderOptions {
  debug?: Scene3DDebugMode;
  cameraPosition?: Vec3;
  cameraLookAt?: Vec3;
  cameraFov?: number;
  /** Elapsed time in seconds for animated sparkle twinkle. */
  timeSec?: number;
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

export class Scene3DWebRenderer {
  private readonly gl: WebGLRenderingContext | null;
  private program: WebGLProgram | null = null;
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
  /** waveSphere nodes drawn from a static (theta, phi, pole) lattice and deformed in VERT_SRC (uDeformMode 1). */
  private gpuWaveNodes = new Set<string>();
  /** Nodes conformed onto a waveSphere host, projected in VERT_SRC (uDeformMode 2). */
  private gpuConformNodes = new Set<string>();
  private uniformLocs = new Map<string, WebGLUniformLocation | null>();

  constructor(
    readonly canvas: HTMLCanvasElement,
    private scene: Scene3D,
  ) {
    this.gl = canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: true });
    if (this.gl) {
      this.hasUint32Indices = Boolean(this.gl.getExtension("OES_element_index_uint"));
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
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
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

  render(pose: Scene3DEvaluatedPose, options: Scene3DRenderOptions = {}): void {
    const gl = this.gl;
    if (!gl || !this.program) return;

    this.syncDynamicMeshes(pose);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.program);

    const camPos = options.cameraPosition ?? pose.cameraPosition;
    const camLook = options.cameraLookAt ?? pose.cameraLookAt;
    const camFov = options.cameraFov ?? pose.cameraFov;
    const debugMode = options.debug ?? "shaded";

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
    gl.uniform1f(this.loc("uDebugMode"), debugMode === "normals" ? 1 : 0);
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

    // Optional Pass 0: Render transmission backdrop + opaque + non-transmissive translucent geometry into offscreen FBO
    let hasTransmissionTex = false;
    if (hasTransmissive && this.ensureTransmissionFbo(this.canvas.width, this.canvas.height)) {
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
      gl.uniform1f(this.loc("uDebugMode"), debugMode === "normals" ? 1 : 0);
      gl.uniform1f(this.loc("uEnvMode"), envIdx);
      gl.uniform1i(this.loc("uTransmissionTex"), 1);
      gl.uniform1f(this.loc("uHasTransmissionTex"), 0);
      gl.uniform2f(this.loc("uResolution"), this.transmissionW, this.transmissionH);
      this.uploadLights();
      for (const item of opaqueQueue) {
        this.drawSubMesh(item.node, item.sub, item.world, false, pose);
      }
      if (translucentQueue.length > 0) {
        translucentQueue.sort((a, b) => b.distSq - a.distSq);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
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
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.loc("uViewProj"), false, viewProj);
    gl.uniform3fv(this.loc("uCamPos"), camPos);
    gl.uniform1f(this.loc("uDebugMode"), debugMode === "normals" ? 1 : 0);
    gl.uniform1f(this.loc("uEnvMode"), envIdx);
    gl.uniform2f(this.loc("uResolution"), this.canvas.width, this.canvas.height);
    gl.uniform1f(this.loc("uHasTransmissionTex"), hasTransmissionTex ? 1 : 0);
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

    if (this.scene.shadow?.enabled && this.shadowMesh) {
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
        // Straight-alpha color over a premultiplied canvas: alpha must accumulate as a + dst·(1 − a), not a².
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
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

    // Pass 3a: Depth-sorted translucent & decal materials (drawn before glass so glass cleanly refracts them)
    if (translucentQueue.length > 0) {
      translucentQueue.sort((a, b) => b.distSq - a.distSq);
      gl.enable(gl.BLEND);
      // Straight-alpha color over a premultiplied canvas: alpha must accumulate as a + dst·(1 − a), not a².
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      for (const item of translucentQueue) {
        // Matches SceneKit: back faces only on doubleSided materials, so a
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
      // Straight-alpha color over a premultiplied canvas: alpha must accumulate as a + dst·(1 − a), not a².
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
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
    if (sparkleQueue.length > 0 && this.sparkleMesh) {
      const flareTex = this.textures.get("procedural:sparkleFlare");
      if (flareTex) {
        const timeSec = options.timeSec ?? 0.35;
        sparkleQueue.sort((a, b) => b.distSq - a.distSq);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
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
          gl.uniform4fv(this.loc("uColor"), [col[0], col[1], col[2], col[3] * (0.35 + 0.65 * pulse)]);
          gl.drawElements(gl.TRIANGLES, this.sparkleMesh.count, gl.UNSIGNED_SHORT, 0);
        }
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
    }
  }

  private initGL(): void {
    const gl = this.gl!;
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT_SRC));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(prog);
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
    const freeSub = (s: GLSubMesh) => {
      gl.deleteBuffer(s.posBuf);
      gl.deleteBuffer(s.normBuf);
      gl.deleteBuffer(s.uvBuf);
      gl.deleteBuffer(s.idxBuf);
      if (s.wireBuf) gl.deleteBuffer(s.wireBuf);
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
    // Use power-of-two 512x512 transmission buffer so hardware mipmaps (LINEAR_MIPMAP_LINEAR) work universally on WebGL1 & WebGL2
    const potW = 512;
    const potH = 512;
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
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, potW, potH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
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
        const m = evaluateTubeMesh(node.path, node.tubeRadius, node.segments, node.tubeSegments, node.closed, node.flatShading);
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
      for (const s of prev) {
        this.gl.deleteBuffer(s.posBuf);
        this.gl.deleteBuffer(s.normBuf);
        this.gl.deleteBuffer(s.uvBuf);
        this.gl.deleteBuffer(s.idxBuf);
        if (s.wireBuf) this.gl.deleteBuffer(s.wireBuf);
      }
    }
    if (subs.length > 0) {
      this.meshes.set(nodeName, subs.map((s) => this.uploadSubMesh(s)));
    }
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
      } else if ((node.type === "mesh" || node.type === "lathe") && node.morphTargets) {
        const key = `morph:${morphKeyOf(t)}`;
        if (this.lastDynamicKeys.get(node.name) !== key) {
          this.lastDynamicKeys.set(node.name, key);
          const m = node.type === "mesh"
            ? evaluateMorphedCustomMesh(node.vertices, node.faces, node.morphTargets, t.morphWeights, node.flatShading)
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
      for (const s of prev) {
        this.gl.deleteBuffer(s.posBuf);
        this.gl.deleteBuffer(s.normBuf);
        this.gl.deleteBuffer(s.uvBuf);
        this.gl.deleteBuffer(s.idxBuf);
        if (s.wireBuf) this.gl.deleteBuffer(s.wireBuf);
      }
    }
    const pos = new Float32Array(data.positions);
    const norm = new Float32Array(data.normals);
    const uv = new Float32Array(data.uvs);
    const subs: SubMesh[] = [
      { positions: pos, normals: norm, uvs: uv, indices: new Uint16Array(data.frontIndices), materialSlot: 0 },
      { positions: pos, normals: norm, uvs: uv, indices: new Uint16Array(data.backIndices), materialSlot: 1 },
    ];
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
      return b;
    };
    const useUint32 = sub.indices instanceof Uint32Array && this.hasUint32Indices;
    const idxData = useUint32
      ? sub.indices
      : sub.indices instanceof Uint16Array
        ? sub.indices
        : new Uint16Array(sub.indices);
    const indexType = useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    return {
      posBuf: buf(sub.positions, gl.ARRAY_BUFFER),
      normBuf: buf(sub.normals, gl.ARRAY_BUFFER),
      uvBuf: buf(sub.uvs, gl.ARRAY_BUFFER),
      idxBuf: buf(idxData, gl.ELEMENT_ARRAY_BUFFER),
      indexType,
      triIndices: sub.indices,
      wireIndexType: indexType,
      count: sub.indices.length,
      materialSlot: sub.materialSlot,
    };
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
    let ambient: [number, number, number] = [0.35, 0.35, 0.35];
    const dirDirs: Array<[number, number, number]> = [[0, 0, -1], [0, 0, 1]];
    const dirCols: Array<[number, number, number]> = [[0.8, 0.8, 0.8], [0.4, 0.4, 0.45]];
    let dirIdx = 0;
    for (const light of this.scene.lights) {
      const scale = light.intensity / 1000;
      const rgb: [number, number, number] = [light.color[0] * scale, light.color[1] * scale, light.color[2] * scale];
      if (light.type === "ambient") {
        ambient = rgb;
      } else if (dirIdx < 2) {
        const rot = mat4TRS(0, 0, 0, light.rotation[0], light.rotation[1], light.rotation[2], 1, 1, 1);
        // Forward in SceneKit is (0, 0, -1)
        dirDirs[dirIdx] = [-rot[8]!, -rot[9]!, -rot[10]!];
        dirCols[dirIdx] = rgb;
        dirIdx++;
      }
    }
    gl.uniform3fv(this.loc("uAmbient"), ambient);
    gl.uniform3fv(this.loc("uLightDir0"), dirDirs[0]!);
    gl.uniform3fv(this.loc("uLightCol0"), dirCols[0]!);
    gl.uniform3fv(this.loc("uLightDir1"), dirDirs[1]!);
    gl.uniform3fv(this.loc("uLightCol1"), dirCols[1]!);
  }

  private drawSubMesh(node: Scene3DNode, sub: GLSubMesh, world: Mat4, wireframe: boolean, pose?: Scene3DEvaluatedPose): void {
    const gl = this.gl!;
    const prog = this.program!;
    this.uploadDeformUniforms(node, pose);
    gl.uniformMatrix4fv(this.loc("uModel"), false, world);
    gl.uniformMatrix3fv(this.loc("uNormalMat"), false, mat3NormalFromMat4(world));
    const aPos = gl.getAttribLocation(prog, "aPos");
    const aNorm = gl.getAttribLocation(prog, "aNorm");
    const aUv = gl.getAttribLocation(prog, "aUv");

    const t = pose?.nodes[node.name] ?? node.base;
    const mats = t.materials && t.materials.length > 0 ? t.materials : node.materials;
    const matName = mats[Math.min(sub.materialSlot, mats.length - 1)];
    const mat = matName ? (pose?.materials?.[matName] ?? this.scene.materials[matName]) : undefined;
    const color = (mat?.colorSlot && this.colorSlots.get(mat.colorSlot)) || mat?.color || [0.95, 0.93, 0.88, 1];
    const texKey = mat?.textureSlot ?? mat?.componentTexture ?? (mat?.proceduralTexture ? `procedural:${mat.proceduralTexture}` : undefined);
    const tex = texKey ? this.textures.get(texKey) : undefined;
    const texTint = Boolean(mat?.proceduralTexture && TINTED_PROCEDURALS.has(mat.proceduralTexture));
    const em = mat?.emissive ?? [0, 0, 0, 1];
    const emInt = mat?.emissiveIntensity ?? 0;

    gl.uniform1f(this.loc("uUnlit"), 0);
    gl.uniform4fv(this.loc("uColor"), color);
    gl.uniform1f(this.loc("uRoughness"), mat?.roughness ?? 0.5);
    gl.uniform1f(this.loc("uMetalness"), mat?.metalness ?? 0);
    gl.uniform3fv(this.loc("uEmissive"), [em[0] * emInt, em[1] * emInt, em[2] * emInt]);
    gl.uniform1f(this.loc("uOpacity"), mat?.opacity ?? 1);
    gl.uniform1f(this.loc("uClearcoat"), mat?.clearcoat ?? 0);
    gl.uniform1f(this.loc("uIridescence"), mat?.iridescence ?? 0);
    gl.uniform1f(this.loc("uTransmission"), mat?.transmission ?? 0);
    gl.uniform1f(this.loc("uIor"), mat?.ior ?? 1.5);
    gl.uniform1f(this.loc("uThickness"), mat?.thickness ?? 0.5);
    gl.uniform1f(this.loc("uDispersion"), mat?.dispersion ?? 0);
    const atten = mat?.attenuationColor ?? [1, 1, 1, 1];
    gl.uniform3fv(this.loc("uAttenuationColor"), [atten[0], atten[1], atten[2]]);
    gl.uniform1f(this.loc("uAttenuationDistance"), mat?.attenuationDistance ?? 2.5);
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

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sub.idxBuf);
    gl.drawElements(gl.TRIANGLES, sub.count, sub.indexType, 0);

    if (wireframe && !sub.wireBuf) this.buildWireBuffer(sub);
    if (wireframe && sub.wireBuf && sub.wireCount) {
      gl.uniform1f(this.loc("uUnlit"), 1);
      gl.uniform1f(this.loc("uHasTex"), 0);
      gl.uniform4fv(this.loc("uColor"), [0.08, 0.14, 0.24, 0.7]);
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
    const local = mat4TRS(
      t.translateX, t.translateY, t.translateZ,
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
  private readonly theme?: Theme;
  private readonly resolveColor?: ColorResolver;
  private readonly clock: Clock;
  private readonly reduceMotion: boolean;
  private readonly onEvent?: (event: string, value?: number) => void;
  private readonly onStateChange?: (state: string) => void;
  private readonly detachListeners: Array<() => void> = [];
  private readonly colorSlots = new Map<string, RGBA>();
  private readonly componentTextures = new Map<string, RegisteredComponentTexture>();
  private idleRaf = 0;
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
    for (const [k, v] of this.colorSlots) this.renderer.setSlotColor(k, v);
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
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });

    if (options.interactive ?? true) {
      this.attachPointerGestures();
    }
    this.syncIdleLoop();
  }

  private nowMs(): number {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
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
    return false;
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
      this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
    this.syncComponentTextures();
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });
    this.onStateChange?.(state);
    if (!this.idleRaf && this.needsFrameLoop()) this.syncIdleLoop();
  }

  setSlotColor(slot: string, rgba: RGBA): void {
    this.colorSlots.set(slot, rgba);
    this.renderer.setSlotColor(slot, rgba);
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });
  }

  setSlotTexture(slot: string, source: TexImageSource): void {
    this.renderer.setSlotTexture(slot, source);
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });
  }

  /** Updates orthogonal `scene3d.props` (applying `variants`) live without losing state or orbit. */
  setProps(props: Record<string, PropValue>): void {
    if (!this.document.scene3d) return;
    this.sceneProps = { ...this.sceneProps, ...props };
    const slotRecord: Record<string, RGBA> = {};
    for (const [k, v] of this.colorSlots) slotRecord[k] = v;
    this.scene = prepareScene3D(this.document.scene3d, this.sceneParams, {
      resolveColor: this.resolveColor,
      colorSlots: slotRecord,
      defaultParams: this.document.params,
      props: this.sceneProps,
      theme: this.theme,
    });
    this.renderer.dispose();
    this.renderer = new Scene3DWebRenderer(this.canvas, this.scene);
    for (const [k, v] of this.colorSlots) this.renderer.setSlotColor(k, v);
    for (const entry of this.componentTextures.values()) entry.lastKey = undefined;
    if (!this.scrubFrozen) {
      this.currentRestPose = evaluateScene3DState(this.scene, this.currentState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
      this.currentBasePose = this.applyActiveLoopToPose(this.currentRestPose, this.nowMs());
      this.currentPose = this.applyBindingsInstant(this.currentBasePose, 0);
    }
    this.syncComponentTextures();
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
    this.renderer.dispose();
    this.renderer = new Scene3DWebRenderer(this.canvas, this.scene);
    for (const [k, v] of this.colorSlots) this.renderer.setSlotColor(k, v);
    for (const entry of this.componentTextures.values()) entry.lastKey = undefined;
    if (!this.scrubFrozen) {
      this.currentRestPose = evaluateScene3DState(this.scene, this.currentState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
      this.currentBasePose = this.applyActiveLoopToPose(this.currentRestPose, this.nowMs());
      this.currentPose = this.applyBindingsInstant(this.currentBasePose, 0);
    }
    this.syncComponentTextures();
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
      this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
      this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
        this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
      this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
        this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
        this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
        this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
    this.renderer.render(pose, { timeSec });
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
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });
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
    this.stop();
    this.renderer.dispose();
    for (const detach of this.detachListeners.splice(0)) detach();
  }
}
