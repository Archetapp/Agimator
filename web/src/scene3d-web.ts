import { componentLooks, componentState, layoutComponent, resolveProps, type PropValue } from "./component.js";
import { sampleTimeline } from "./evaluate.js";
import { Player, animationFrameClock, type Clock } from "./player.js";
import { prepareTimeline } from "./prepare.js";
import {
  evaluateCustomMesh,
  evaluateExtrudeMesh,
  evaluateExtrudeShapes,
  evaluateLatheMesh,
  evaluatePeelingSheetMesh,
  evaluateScene3DActionFrame,
  evaluateScene3DIdleFrame,
  evaluateScene3DState,
  evaluateScene3DTransitionFrame,
  evaluateTorusMesh,
  evaluateTubeMesh,
  findScene3DTransition,
  matchScene3DTap,
  prepareScene3D,
  type Scene3D,
  type Scene3DEvaluatedPose,
  type Scene3DIndexedMesh,
  type Scene3DNode,
  type Vec3,
} from "./scene3d.js";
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

interface SubMesh {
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

function buildBoxSubMeshes(w: number, h: number, d: number, chamferRadius = 0): SubMesh[] {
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

function buildRoundedBoardSubMeshes(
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

function buildPlaneSubMeshes(w: number, h: number): SubMesh[] {
  const hw = w * 0.5, hh = h * 0.5;
  return [{
    positions: new Float32Array([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    materialSlot: 0,
  }];
}

function buildCylinderSubMeshes(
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

function buildSphereSubMeshes(radius: number, segs = 48, flatShading = false): SubMesh[] {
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
      idx.push(a, c, b, b, c, d);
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

const VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec2 aUv;
uniform mat4 uModel;
uniform mat3 uNormalMat;
uniform mat4 uViewProj;
varying vec3 vNorm;
varying vec3 vWorld;
varying vec2 vUv;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vWorld = world.xyz;
  vNorm = normalize(uNormalMat * aNorm);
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
    // dramaticDark: moody obsidian studio with razor-bright rim & key strips
    skyLo = vec3(0.18, 0.21, 0.30);
    skyHi = vec3(0.55, 0.60, 0.76);
    floorLo = vec3(0.10, 0.11, 0.16);
    floorHi = vec3(0.24, 0.26, 0.34);
    keyTint = vec3(1.25, 1.18, 1.08);
    rimTint = vec3(0.65, 0.88, 1.35);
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

vec3 sampleRefracted(vec3 V, vec3 N, vec3 worldPos, float ior, float rough, float thick, float spreadBoost) {
  vec3 refr = refract(-V, N, 1.0 / max(ior, 1.001));
  if (dot(refr, refr) < 0.0001) {
    refr = reflect(-V, N);
  }
  vec3 envCol = sampleStudioEnv(refr, rough);
  if (uHasTransmissionTex < 0.5) return envCol;
  vec4 clipExit = uViewProj * vec4(worldPos + refr * thick, 1.0);
  vec2 uv = (clipExit.xy / max(abs(clipExit.w), 0.001)) * 0.5 + 0.5;
  vec2 clampedUv = clamp(uv, vec2(0.002), vec2(0.998));
  float ndv = max(dot(N, V), 0.0);
  float blurPx = (rough * 14.0 + spreadBoost * 16.0 + (1.0 - ndv) * 4.5 + 1.8) / max(min(uResolution.x, uResolution.y), 1.0);
  vec4 s0 = texture2D(uTransmissionTex, clampedUv);
  vec4 s1 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(blurPx, blurPx * 0.5), vec2(0.002), vec2(0.998)));
  vec4 s2 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(-blurPx, blurPx * 0.5), vec2(0.002), vec2(0.998)));
  vec4 s3 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(blurPx * 0.5, -blurPx), vec2(0.002), vec2(0.998)));
  vec4 s4 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(-blurPx * 0.5, -blurPx), vec2(0.002), vec2(0.998)));
  vec4 s5 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(0.0, blurPx * 1.4), vec2(0.002), vec2(0.998)));
  vec4 s6 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(0.0, -blurPx * 1.4), vec2(0.002), vec2(0.998)));
  vec4 s7 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(blurPx * 1.4, 0.0), vec2(0.002), vec2(0.998)));
  vec4 s8 = texture2D(uTransmissionTex, clamp(clampedUv + vec2(-blurPx * 1.4, 0.0), vec2(0.002), vec2(0.998)));
  vec4 bg = s0 * 0.24 + (s1 + s2 + s3 + s4) * 0.11 + (s5 + s6 + s7 + s8) * 0.08;
  return mix(envCol * 0.35, bg.rgb, bg.a);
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

  // Physically-based optical transmission + spectral chromatic dispersion
  if (trans > 0.001) {
    float thick = max(uThickness, 0.05);
    float halfSpread = min((ior - 1.0) * 0.025 * max(uDispersion, 0.0), (ior - 1.0) * 0.85);
    vec3 transmitted;
    if (halfSpread > 0.001) {
      vec3 cR = sampleRefracted(V, N, vWorld, max(1.001, ior - halfSpread), r, thick, halfSpread);
      vec3 cY = sampleRefracted(V, N, vWorld, max(1.001, ior - halfSpread * 0.5), r, thick, halfSpread);
      vec3 cG = sampleRefracted(V, N, vWorld, ior, r, thick, halfSpread);
      vec3 cC = sampleRefracted(V, N, vWorld, ior + halfSpread * 0.5, r, thick, halfSpread);
      vec3 cB = sampleRefracted(V, N, vWorld, ior + halfSpread, r, thick, halfSpread);
      transmitted = vec3(
        cR.r * 0.55 + cY.r * 0.45,
        cY.g * 0.30 + cG.g * 0.40 + cC.g * 0.30,
        cC.b * 0.45 + cB.b * 0.55
      );
    } else {
      transmitted = sampleRefracted(V, N, vWorld, ior, r, thick, 0.0);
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
    float rim = pow(1.0 - ndv, 2.2);
    // Crisp dark-glass edge rim + clean alpha silhouette over host canvas
    lit += vec3(0.88, 0.93, 1.0) * rim * 0.22 * (0.4 + 0.6 * coat);
    outAlpha = clamp(mix(outAlpha, min(1.0, uOpacity + rim * 0.25), trans), 0.12, 1.0);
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

    this.syncPeelingSheets(pose);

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
    gl.uniformMatrix4fv(gl.getUniformLocation(this.program, "uViewProj"), false, viewProj);
    gl.uniform3fv(gl.getUniformLocation(this.program, "uCamPos"), camPos);
    gl.uniform1f(gl.getUniformLocation(this.program, "uDebugMode"), debugMode === "normals" ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(this.program, "uEnvMode"), envIdx);
    this.uploadLights();

    const identity = mat4Identity();
    const opaqueQueue: PendingDraw[] = [];
    const transparentQueue: PendingDraw[] = [];
    const sparkleQueue: PendingSparkle[] = [];

    for (const root of this.scene.nodes) {
      this.collectNode(root, identity, pose, camPos, opaqueQueue, transparentQueue, sparkleQueue);
    }

    const hasTransmissive = transparentQueue.some((item) => {
      const matName = item.node.materials[Math.min(item.sub.materialSlot, item.node.materials.length - 1)];
      const mat = matName ? this.scene.materials[matName] : undefined;
      return (mat?.transmission ?? 0) > 0.001;
    });

    // Optional Pass 0: Render transmission backdrop + opaque geometry into offscreen FBO for refraction
    let hasTransmissionTex = false;
    if (hasTransmissive && this.ensureTransmissionFbo(this.canvas.width, this.canvas.height)) {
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
      gl.uniformMatrix4fv(gl.getUniformLocation(this.program, "uViewProj"), false, viewProj);
      gl.uniform3fv(gl.getUniformLocation(this.program, "uCamPos"), camPos);
      gl.uniform1f(gl.getUniformLocation(this.program, "uDebugMode"), debugMode === "normals" ? 1 : 0);
      gl.uniform1f(gl.getUniformLocation(this.program, "uEnvMode"), envIdx);
      gl.uniform1f(gl.getUniformLocation(this.program, "uHasTransmissionTex"), 0);
      gl.uniform2f(gl.getUniformLocation(this.program, "uResolution"), this.transmissionW, this.transmissionH);
      this.uploadLights();
      for (const item of opaqueQueue) {
        this.drawSubMesh(item.node, item.sub, item.world, false);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      hasTransmissionTex = true;
    }

    // Main Pass: Render to visible transparent canvas
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.program, "uViewProj"), false, viewProj);
    gl.uniform3fv(gl.getUniformLocation(this.program, "uCamPos"), camPos);
    gl.uniform1f(gl.getUniformLocation(this.program, "uDebugMode"), debugMode === "normals" ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(this.program, "uEnvMode"), envIdx);
    gl.uniform2f(gl.getUniformLocation(this.program, "uResolution"), this.canvas.width, this.canvas.height);
    gl.uniform1f(gl.getUniformLocation(this.program, "uHasTransmissionTex"), hasTransmissionTex ? 1 : 0);
    if (hasTransmissionTex && this.transmissionTex) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.transmissionTex);
      gl.uniform1i(gl.getUniformLocation(this.program, "uTransmissionTex"), 1);
    }
    this.uploadLights();

    gl.uniform1f(gl.getUniformLocation(this.program, "uUnlit"), 0);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    for (const item of opaqueQueue) {
      this.drawSubMesh(item.node, item.sub, item.world, debugMode === "wireframe");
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
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.uniformMatrix4fv(gl.getUniformLocation(this.program, "uModel"), false, model);
        gl.uniformMatrix3fv(gl.getUniformLocation(this.program, "uNormalMat"), false, mat3NormalFromMat4(model));
        gl.uniform4fv(gl.getUniformLocation(this.program, "uColor"), [1, 1, 1, alpha]);
        gl.uniform1f(gl.getUniformLocation(this.program, "uUnlit"), 1);
        gl.uniform1f(gl.getUniformLocation(this.program, "uTexTint"), 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(gl.getUniformLocation(this.program, "uTex"), 0);
        gl.uniform1f(gl.getUniformLocation(this.program, "uHasTex"), 1);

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

    // Pass 3: Depth-sorted translucent & optically transmissive glass / crystal materials
    if (transparentQueue.length > 0) {
      transparentQueue.sort((a, b) => b.distSq - a.distSq);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const item of transparentQueue) {
        const matName = item.node.materials[Math.min(item.sub.materialSlot, item.node.materials.length - 1)];
        const mat = matName ? this.scene.materials[matName] : undefined;
        // Transmissive solid glass writes depth so front bevels cleanly occlude back bevels
        const isGlass = (mat?.transmission ?? 0) > 0.001;
        gl.depthMask(isGlass);
        if (isGlass && !mat?.doubleSided) {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
        } else {
          gl.disable(gl.CULL_FACE);
        }
        this.drawSubMesh(item.node, item.sub, item.world, debugMode === "wireframe");
      }
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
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
        gl.uniform1i(gl.getUniformLocation(this.program, "uTex"), 0);
        gl.uniform1f(gl.getUniformLocation(this.program, "uHasTex"), 1);
        gl.uniform1f(gl.getUniformLocation(this.program, "uUnlit"), 1);
        gl.uniform1f(gl.getUniformLocation(this.program, "uTexTint"), 0);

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
          gl.uniformMatrix4fv(gl.getUniformLocation(this.program, "uModel"), false, bbModel);
          gl.uniformMatrix3fv(gl.getUniformLocation(this.program, "uNormalMat"), false, mat3NormalFromMat4(bbModel));
          gl.uniform4fv(gl.getUniformLocation(this.program, "uColor"), [col[0], col[1], col[2], col[3] * (0.35 + 0.65 * pulse)]);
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

    const qBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, qBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.backdropQuadBuf = qBuf;
  }

  private ensureTransmissionFbo(width: number, height: number): boolean {
    const gl = this.gl;
    if (!gl || width <= 0 || height <= 0) return false;
    if (this.transmissionFbo && this.transmissionTex && this.transmissionW === width && this.transmissionH === height) {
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
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!complete) {
      gl.deleteTexture(tex);
      gl.deleteRenderbuffer(depth);
      gl.deleteFramebuffer(fbo);
      return false;
    }
    this.transmissionFbo = fbo;
    this.transmissionTex = tex;
    this.transmissionDepth = depth;
    this.transmissionW = width;
    this.transmissionH = height;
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
      } else if (node.type === "plane") subs = buildPlaneSubMeshes(node.width, node.height);
      else if (node.type === "cylinder") {
        subs = buildCylinderSubMeshes(node.radius, node.height, node.segments, node.chamferRadius, node.flatShading);
      } else if (node.type === "sphere") {
        subs = buildSphereSubMeshes(node.radius, node.segments, node.flatShading);
      } else if (node.type === "torus") {
        subs = [indexedToSubMesh(evaluateTorusMesh(node.radius, node.tubeRadius, node.segments, node.tubeSegments, node.flatShading))];
      } else if (node.type === "lathe") {
        const m = evaluateLatheMesh(node.profile, node.segments, node.flatShading);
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
        const m = evaluateCustomMesh(node.vertices, node.faces, node.flatShading);
        if (m.indices.length > 0) subs = [indexedToSubMesh(m)];
      }
      if (subs.length > 0) this.meshes.set(node.name, subs.map((s) => this.uploadSubMesh(s)));
      this.buildSceneMeshes(node.children);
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

  private uploadSubMesh(sub: SubMesh): GLSubMesh {
    const gl = this.gl!;
    const buf = (data: ArrayBufferView, target: number) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(target, b);
      gl.bufferData(target, data as BufferSource, gl.STATIC_DRAW);
      return b;
    };
    // Build edge index buffer for wireframe debug overlay
    const useUint32 = sub.indices instanceof Uint32Array && this.hasUint32Indices;
    const wireIndices = useUint32 ? new Uint32Array(sub.indices.length * 2) : new Uint16Array(sub.indices.length * 2);
    for (let i = 0, w = 0; i < sub.indices.length; i += 3) {
      const a = sub.indices[i]!, b = sub.indices[i + 1]!, c = sub.indices[i + 2]!;
      wireIndices[w++] = a; wireIndices[w++] = b;
      wireIndices[w++] = b; wireIndices[w++] = c;
      wireIndices[w++] = c; wireIndices[w++] = a;
    }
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
      wireBuf: buf(wireIndices, gl.ELEMENT_ARRAY_BUFFER),
      wireCount: wireIndices.length,
      wireIndexType: indexType,
      count: sub.indices.length,
      materialSlot: sub.materialSlot,
    };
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
    gl.uniform3fv(gl.getUniformLocation(prog, "uAmbient"), ambient);
    gl.uniform3fv(gl.getUniformLocation(prog, "uLightDir0"), dirDirs[0]!);
    gl.uniform3fv(gl.getUniformLocation(prog, "uLightCol0"), dirCols[0]!);
    gl.uniform3fv(gl.getUniformLocation(prog, "uLightDir1"), dirDirs[1]!);
    gl.uniform3fv(gl.getUniformLocation(prog, "uLightCol1"), dirCols[1]!);
  }

  private drawSubMesh(node: Scene3DNode, sub: GLSubMesh, world: Mat4, wireframe: boolean): void {
    const gl = this.gl!;
    const prog = this.program!;
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, "uModel"), false, world);
    gl.uniformMatrix3fv(gl.getUniformLocation(prog, "uNormalMat"), false, mat3NormalFromMat4(world));
    const aPos = gl.getAttribLocation(prog, "aPos");
    const aNorm = gl.getAttribLocation(prog, "aNorm");
    const aUv = gl.getAttribLocation(prog, "aUv");

    const matName = node.materials[Math.min(sub.materialSlot, node.materials.length - 1)];
    const mat = matName ? this.scene.materials[matName] : undefined;
    const color = (mat?.colorSlot && this.colorSlots.get(mat.colorSlot)) || mat?.color || [0.95, 0.93, 0.88, 1];
    const texKey = mat?.textureSlot ?? mat?.componentTexture ?? (mat?.proceduralTexture ? `procedural:${mat.proceduralTexture}` : undefined);
    const tex = texKey ? this.textures.get(texKey) : undefined;
    const texTint = Boolean(mat?.proceduralTexture && TINTED_PROCEDURALS.has(mat.proceduralTexture));
    const em = mat?.emissive ?? [0, 0, 0, 1];
    const emInt = mat?.emissiveIntensity ?? 0;

    gl.uniform1f(gl.getUniformLocation(prog, "uUnlit"), 0);
    gl.uniform4fv(gl.getUniformLocation(prog, "uColor"), color);
    gl.uniform1f(gl.getUniformLocation(prog, "uRoughness"), mat?.roughness ?? 0.5);
    gl.uniform1f(gl.getUniformLocation(prog, "uMetalness"), mat?.metalness ?? 0);
    gl.uniform3fv(gl.getUniformLocation(prog, "uEmissive"), [em[0] * emInt, em[1] * emInt, em[2] * emInt]);
    gl.uniform1f(gl.getUniformLocation(prog, "uOpacity"), mat?.opacity ?? 1);
    gl.uniform1f(gl.getUniformLocation(prog, "uClearcoat"), mat?.clearcoat ?? 0);
    gl.uniform1f(gl.getUniformLocation(prog, "uIridescence"), mat?.iridescence ?? 0);
    gl.uniform1f(gl.getUniformLocation(prog, "uTransmission"), mat?.transmission ?? 0);
    gl.uniform1f(gl.getUniformLocation(prog, "uIor"), mat?.ior ?? 1.5);
    gl.uniform1f(gl.getUniformLocation(prog, "uThickness"), mat?.thickness ?? 0.5);
    gl.uniform1f(gl.getUniformLocation(prog, "uDispersion"), mat?.dispersion ?? 0);
    const atten = mat?.attenuationColor ?? [1, 1, 1, 1];
    gl.uniform3fv(gl.getUniformLocation(prog, "uAttenuationColor"), [atten[0], atten[1], atten[2]]);
    gl.uniform1f(gl.getUniformLocation(prog, "uAttenuationDistance"), mat?.attenuationDistance ?? 2.5);
    if (tex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(gl.getUniformLocation(prog, "uTex"), 0);
      gl.uniform1f(gl.getUniformLocation(prog, "uHasTex"), 1);
      gl.uniform1f(gl.getUniformLocation(prog, "uTexTint"), texTint ? 1 : 0);
    } else {
      gl.uniform1f(gl.getUniformLocation(prog, "uHasTex"), 0);
      gl.uniform1f(gl.getUniformLocation(prog, "uTexTint"), 0);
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

    if (wireframe && sub.wireBuf && sub.wireCount) {
      gl.uniform1f(gl.getUniformLocation(prog, "uUnlit"), 1);
      gl.uniform1f(gl.getUniformLocation(prog, "uHasTex"), 0);
      gl.uniform4fv(gl.getUniformLocation(prog, "uColor"), [0.08, 0.14, 0.24, 0.7]);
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
        for (const sub of subs) {
          const matName = node.materials[Math.min(sub.materialSlot, node.materials.length - 1)];
          const mat = matName ? this.scene.materials[matName] : undefined;
          const color = (mat?.colorSlot && this.colorSlots.get(mat.colorSlot)) || mat?.color || [0.95, 0.93, 0.88, 1];
          const isTransparent = (mat?.transmission ?? 0) > 0.001 || (mat?.opacity ?? 1) < 0.99 || color[3] < 0.99;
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
  const state = options.state ?? componentState(comp, resolvedProps, {});
  const resolveColor: ColorResolver = options.resolveColor ?? (() => [0.5, 0.5, 0.5, 1]);
  const looks = componentLooks(comp, resolvedProps, state, resolveColor, doc.theme);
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
    const opacity = typeof look.opacity === "number" ? look.opacity : 1;
    if (opacity <= 0.001) return;

    ctx.save();
    ctx.globalAlpha *= opacity;
    const x = ox + fx + (typeof look.translateX === "number" ? look.translateX : 0);
    const y = oy + fy + (typeof look.translateY === "number" ? look.translateY : 0);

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
  resolveColor?: ColorResolver;
  colorSlots?: Record<string, RGBA>;
  interactive?: boolean;
  clock?: Clock;
  reduceMotion?: boolean;
  onEvent?: (event: string, value?: number) => void;
  onStateChange?: (state: string) => void;
}

export class WebScene3DController {
  scene: Scene3D;
  renderer: Scene3DWebRenderer;
  currentState: string;
  currentPose: Scene3DEvaluatedPose;
  private orbitYaw = 0;
  private orbitPitch = 0;
  private transitionPlayer: Player | null = null;
  private actionPlayer: Player | null = null;
  private timelineParams: Record<string, number>;
  private readonly resolveColor?: ColorResolver;
  private readonly clock: Clock;
  private readonly reduceMotion: boolean;
  private readonly onEvent?: (event: string, value?: number) => void;
  private readonly onStateChange?: (state: string) => void;
  private readonly detachListeners: Array<() => void> = [];
  private idleRaf = 0;
  private idleStartMs = 0;
  private idlePrepared: ReturnType<typeof prepareTimeline> | null = null;
  private timeSec = 0.35;

  constructor(
    private readonly document: Document,
    private readonly canvas: HTMLCanvasElement,
    options: WebScene3DOptions = {},
  ) {
    if (!document.scene3d) throw new Error(`Document "${document.name}" has no scene3d`);
    this.clock = options.clock ?? animationFrameClock;
    this.reduceMotion = options.reduceMotion ?? false;
    this.resolveColor = options.resolveColor;
    this.onEvent = options.onEvent;
    this.onStateChange = options.onStateChange;
    this.timelineParams = {};
    for (const [k, v] of Object.entries(options.params ?? {})) {
      if (k === "unit" || k in document.params) this.timelineParams[k] = v;
    }
    this.scene = prepareScene3D(document.scene3d, options.params ?? {}, {
      resolveColor: options.resolveColor,
      colorSlots: options.colorSlots,
      defaultParams: document.params,
    });
    this.renderer = new Scene3DWebRenderer(canvas, this.scene);
    this.currentState = this.scene.initialState;
    this.currentPose = evaluateScene3DState(this.scene, this.currentState);
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });

    if (options.interactive ?? true) {
      this.attachPointerGestures();
    }
    this.syncIdleLoop();
  }

  private syncIdleLoop(): void {
    this.stopIdleLoop();
    if (this.reduceMotion || typeof requestAnimationFrame !== "function") return;
    const hasSparkle = Object.values(this.scene.nodeMap).some((n) => n.type === "sparkle");
    const idle = this.scene.idle;
    this.idlePrepared = null;
    if (idle && this.document.timelines[idle.timeline]) {
      try {
        this.idlePrepared = prepareTimeline(this.document, idle.timeline, { params: this.timelineParams });
      } catch {
        this.idlePrepared = null;
      }
    }
    if (!this.idlePrepared && !hasSparkle) return;

    this.idleStartMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const tick = (now: number) => {
      this.idleRaf = requestAnimationFrame(tick);
      this.timeSec = (now - this.idleStartMs) * 0.001;
      const busy = Boolean(this.transitionPlayer || this.actionPlayer);
      if (busy) return;
      const idleDef = this.scene.idle;
      const stateOk = !idleDef?.whenState || idleDef.whenState.includes(this.currentState);
      if (this.idlePrepared && idleDef && stateOk && this.idlePrepared.duration > 0) {
        const basePose = evaluateScene3DState(this.scene, this.currentState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
        const f = (this.timeSec * this.idlePrepared.fps * idleDef.speed) % this.idlePrepared.duration;
        const frame = sampleTimeline(this.idlePrepared, f);
        this.currentPose = evaluateScene3DIdleFrame(this.scene, basePose, frame);
      }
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

  render(): void {
    this.renderer.render(this.currentPose, { timeSec: this.timeSec });
  }

  snap(state: string): void {
    this.actionPlayer?.cancel();
    this.actionPlayer = null;
    this.transitionPlayer?.cancel();
    this.transitionPlayer = null;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.currentState = state;
    this.currentPose = evaluateScene3DState(this.scene, state);
    this.renderer.render(this.currentPose);
    this.onStateChange?.(state);
  }

  setSlotColor(slot: string, rgba: RGBA): void {
    this.renderer.setSlotColor(slot, rgba);
    this.renderer.render(this.currentPose);
  }

  setSlotTexture(slot: string, source: TexImageSource): void {
    this.renderer.setSlotTexture(slot, source);
    this.renderer.render(this.currentPose);
  }

  updateParams(params: Record<string, number>, colorSlots?: Record<string, RGBA>): void {
    if (!this.document.scene3d) return;
    this.timelineParams = {};
    for (const [k, v] of Object.entries(params)) {
      if (k === "unit" || k in this.document.params) this.timelineParams[k] = v;
    }
    this.scene = prepareScene3D(this.document.scene3d, params, {
      resolveColor: this.resolveColor,
      colorSlots,
      defaultParams: this.document.params,
    });
    this.renderer = new Scene3DWebRenderer(this.canvas, this.scene);
    if (colorSlots) {
      for (const [k, v] of Object.entries(colorSlots)) this.renderer.setSlotColor(k, v);
    }
    this.currentPose = evaluateScene3DState(this.scene, this.currentState, { yaw: this.orbitYaw, pitch: this.orbitPitch });
    this.renderer.render(this.currentPose);
  }

  private attachPointerGestures(): void {
    const el = this.canvas;
    if (typeof el.addEventListener !== "function") return;
    let dragging = false;
    let moved = false;
    let lastX = 0;
    let lastY = 0;

    const onDown = (e: PointerEvent) => {
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
      el.setPointerCapture?.(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (Math.hypot(dx, dy) > 2) moved = true;
      lastX = e.clientX;
      lastY = e.clientY;
      this.applyOrbitDelta(dx, dy);
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (!moved) {
        const rect = el.getBoundingClientRect?.();
        const width = rect?.width || el.width || 1;
        const localX = rect ? e.clientX - rect.left : e.offsetX;
        this.handleTap(Math.min(Math.max(localX / width, 0), 1));
      }
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    this.detachListeners.push(() => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
    });
  }

  transition(toState: string): void {
    this.actionPlayer?.cancel();
    this.actionPlayer = null;
    this.transitionPlayer?.cancel();
    this.transitionPlayer = null;

    const fromState = this.currentState;
    const startPose = this.currentPose;
    this.currentState = toState;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.onStateChange?.(toState);

    const rule = findScene3DTransition(this.scene, fromState, toState);
    if (!rule || !this.document.timelines[rule.timeline]) {
      this.currentPose = evaluateScene3DState(this.scene, toState);
      this.renderer.render(this.currentPose);
      return;
    }

    const targetName = rule.target ?? "transition";
    const player = new Player(
      this.document,
      rule.timeline,
      (frame: Frame) => {
        this.currentPose = evaluateScene3DTransitionFrame(this.scene, startPose, toState, frame, targetName);
        this.renderer.render(this.currentPose);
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
      this.renderer.render(this.currentPose, { timeSec: this.timeSec });
    });
    this.transitionPlayer = player;
    player.play();
  }

  runAction(actionName: string, onComplete?: () => void): void {
    const action = this.scene.actions[actionName];
    if (!action) return;
    if (action.requireState && this.currentState !== action.requireState) return;
    this.actionPlayer?.cancel();
    this.actionPlayer = null;

    const basePose = evaluateScene3DState(this.scene, this.currentState);
    const player = new Player(
      this.document,
      action.timeline,
      (frame: Frame) => {
        this.currentPose = evaluateScene3DActionFrame(this.scene, basePose, action, frame);
        this.renderer.render(this.currentPose);
      },
      {
        params: this.timelineParams,
        clock: this.clock,
        reduceMotion: this.reduceMotion,
      },
    );
    player.on("*", (cue) => this.onEvent?.(cue.emit, cue.value));
    player.onEnd(() => {
      this.actionPlayer = null;
      this.currentPose = basePose;
      this.renderer.render(this.currentPose, { timeSec: this.timeSec });
      onComplete?.();
    });
    this.actionPlayer = player;
    player.play();
  }

  /** Scrubs a state transition timeline at normalized progress `t` (0..1) for live preview. */
  showTransitionAt(fromState: string, toState: string, timelineName: string, t: number, targetName = "transition"): void {
    this.stop();
    const fromPose = evaluateScene3DState(this.scene, fromState);
    const clamped = Math.max(0, Math.min(1, t));
    if (!this.document.timelines[timelineName]) {
      this.currentPose = clamped >= 0.5 ? evaluateScene3DState(this.scene, toState) : fromPose;
      this.renderer.render(this.currentPose);
      return;
    }
    const prepared = prepareTimeline(this.document, timelineName, { params: this.timelineParams });
    const frame = sampleTimeline(prepared, clamped * prepared.duration);
    this.currentPose = evaluateScene3DTransitionFrame(this.scene, fromPose, toState, frame, targetName);
    this.renderer.render(this.currentPose);
  }

  /** Scrubs a 3D action timeline at normalized progress `t` (0..1) for live preview. */
  showActionAt(actionName: string, t: number): void {
    const action = this.scene.actions[actionName];
    if (!action) return;
    this.stop();
    const stateName = action.requireState ?? this.currentState;
    const basePose = evaluateScene3DState(this.scene, stateName);
    const prepared = prepareTimeline(this.document, action.timeline, { params: this.timelineParams });
    const frame = sampleTimeline(prepared, Math.max(0, Math.min(1, t)) * prepared.duration);
    this.currentPose = evaluateScene3DActionFrame(this.scene, basePose, action, frame);
    this.renderer.render(this.currentPose);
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
    this.currentPose = evaluateScene3DState(this.scene, this.currentState, {
      yaw: this.orbitYaw,
      pitch: this.orbitPitch,
    });
    this.renderer.render(this.currentPose);
  }

  handleTap(normalizedX: number): void {
    const rule = matchScene3DTap(this.scene, this.currentState, normalizedX);
    if (!rule) return;
    if (rule.transitionTo) this.transition(rule.transitionTo);
    if (rule.action) this.runAction(rule.action);
    if (rule.emit) this.onEvent?.(rule.emit);
  }

  stop(): void {
    this.transitionPlayer?.cancel();
    this.transitionPlayer = null;
    this.actionPlayer?.cancel();
    this.actionPlayer = null;
  }

  destroy(): void {
    this.stopIdleLoop();
    this.stop();
    for (const detach of this.detachListeners.splice(0)) detach();
  }
}
