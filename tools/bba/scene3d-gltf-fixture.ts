// A synthetic Mixamo-style glTF character (built in code, so the fixture needs no binary checked in) and the
// fixtures/scene3d/gltfSkin.* pair it produces: the importer's output document, and the skinned vertices the web
// reference computes for it at sampled clip frames. The Swift and Kotlin conformance tests read the same pair, so
// sparse skin weights and imported clips deform identically everywhere (spec/scene3d.md §5.5, §5.7).
//
// The asset mirrors what Mixamo → Blender → glTF exports look like: an "Armature" node rotated -90° about X and
// scaled 0.01 over a Z-up centimetre skeleton, inverse bind matrices that include the armature, a skinned mesh in
// armature space on a node whose own transform glTF ignores, a rest pose that differs from bind, a morph target,
// a rigid prop parented to a joint, and LINEAR, STEP and CUBICSPLINE clips.

import {
  evaluateScene3DIdleFrame,
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  prepareScene3D,
  prepareTimeline,
  sampleTimeline,
  scene3DWorldMatrices,
  solveScene3DRig,
  type Document,
} from "../../web/src/index.js";

const r6 = (n: number) => Number(n.toFixed(6)) || 0;
const vec = (v: ArrayLike<number>) => Array.from(v, r6);

type V3 = [number, number, number];
type Q = [number, number, number, number];

const qAxis = (axis: V3, angle: number): Q => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};

/** Column-major TRS. */
function trs(t: V3, q: Q, s: V3): number[] {
  const [x, y, z, w] = q;
  const r = [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
  ];
  return [r[0]! * s[0], r[1]! * s[0], r[2]! * s[0], 0, r[3]! * s[1], r[4]! * s[1], r[5]! * s[1], 0, r[6]! * s[2], r[7]! * s[2], r[8]! * s[2], 0, t[0], t[1], t[2], 1];
}
function mul(a: number[], b: number[]): number[] {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
}
function invertAffine(m: number[]): number[] {
  // General 3×3 inverse plus translation.
  const [a, b, c, d, e, f, g, h, i] = [m[0]!, m[4]!, m[8]!, m[1]!, m[5]!, m[9]!, m[2]!, m[6]!, m[10]!];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const inv = [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ];
  const t = [m[12]!, m[13]!, m[14]!];
  const it = [-(inv[0]! * t[0]! + inv[1]! * t[1]! + inv[2]! * t[2]!), -(inv[3]! * t[0]! + inv[4]! * t[1]! + inv[5]! * t[2]!), -(inv[6]! * t[0]! + inv[7]! * t[1]! + inv[8]! * t[2]!)];
  return [inv[0]!, inv[3]!, inv[6]!, 0, inv[1]!, inv[4]!, inv[7]!, 0, inv[2]!, inv[5]!, inv[8]!, 0, it[0]!, it[1]!, it[2]!, 1];
}
export const xformPoint = (m: ArrayLike<number>, p: ArrayLike<number>): V3 => [
  m[0]! * p[0]! + m[4]! * p[1]! + m[8]! * p[2]! + m[12]!,
  m[1]! * p[0]! + m[5]! * p[1]! + m[9]! * p[2]! + m[13]!,
  m[2]! * p[0]! + m[6]! * p[1]! + m[10]! * p[2]! + m[14]!,
];

interface BoneSpec {
  name: string;
  parent: string | null;
  /** Bind-pose local offset from the parent, in armature centimetres (Z up). */
  offset: V3;
  /** Rest local rotation when it differs from bind (bind rotations are identity). */
  rest?: Q;
}

const BONES: BoneSpec[] = [
  { name: "mixamorig:Hips", parent: null, offset: [0, 0, 100] },
  { name: "mixamorig:Spine", parent: "mixamorig:Hips", offset: [0, 0, 15] },
  { name: "mixamorig:Head", parent: "mixamorig:Spine", offset: [0, 0, 35] },
  { name: "mixamorig:HeadTop_End", parent: "mixamorig:Head", offset: [0, 0, 22] },
  { name: "mixamorig:LeftArm", parent: "mixamorig:Spine", offset: [18, 0, 28] },
  { name: "mixamorig:LeftForeArm", parent: "mixamorig:LeftArm", offset: [26, 0, 0], rest: qAxis([0, 0, 1], 0.35) },
  { name: "mixamorig:LeftHand", parent: "mixamorig:LeftForeArm", offset: [24, 0, 0] },
  { name: "mixamorig:RightArm", parent: "mixamorig:Spine", offset: [-18, 0, 28] },
  { name: "mixamorig:RightForeArm", parent: "mixamorig:RightArm", offset: [-26, 0, 0] },
  { name: "mixamorig:RightHand", parent: "mixamorig:RightForeArm", offset: [-24, 0, 0] },
  { name: "mixamorig:LeftUpLeg", parent: "mixamorig:Hips", offset: [10, 0, -4] },
  { name: "mixamorig:LeftLeg", parent: "mixamorig:LeftUpLeg", offset: [0, 0, -46] },
  { name: "mixamorig:LeftFoot", parent: "mixamorig:LeftLeg", offset: [0, 0, -44] },
  { name: "mixamorig:RightUpLeg", parent: "mixamorig:Hips", offset: [-10, 0, -4] },
  { name: "mixamorig:RightLeg", parent: "mixamorig:RightUpLeg", offset: [0, 0, -46] },
  { name: "mixamorig:RightFoot", parent: "mixamorig:RightLeg", offset: [0, 0, -44] },
];

/** Segments that carry skin: bone → child bone (each gets a box sleeve weighted to it, blended into the next at the far end). */
const SLEEVES: Array<[string, string, number]> = [
  ["mixamorig:Hips", "mixamorig:Spine", 12],
  ["mixamorig:Spine", "mixamorig:Head", 11],
  ["mixamorig:Head", "mixamorig:HeadTop_End", 9],
  ["mixamorig:LeftArm", "mixamorig:LeftForeArm", 4.5],
  ["mixamorig:LeftForeArm", "mixamorig:LeftHand", 4],
  ["mixamorig:RightArm", "mixamorig:RightForeArm", 4.5],
  ["mixamorig:RightForeArm", "mixamorig:RightHand", 4],
  ["mixamorig:LeftUpLeg", "mixamorig:LeftLeg", 6],
  ["mixamorig:LeftLeg", "mixamorig:LeftFoot", 5],
  ["mixamorig:RightUpLeg", "mixamorig:RightLeg", 6],
  ["mixamorig:RightLeg", "mixamorig:RightFoot", 5],
];

const ARMATURE_Q = qAxis([1, 0, 0], -Math.PI / 2);
const ARMATURE_S = 0.01;

class Buffer {
  bytes: number[] = [];
  views: unknown[] = [];
  accessors: unknown[] = [];
  add(values: number[], type: string, componentType: 5126 | 5123 | 5125 | 5121, minmax = false): number {
    while (this.bytes.length % 4) this.bytes.push(0);
    const offset = this.bytes.length;
    const arr = componentType === 5126 ? new Float32Array(values) : componentType === 5123 ? new Uint16Array(values) : componentType === 5121 ? new Uint8Array(values) : new Uint32Array(values);
    this.bytes.push(...new Uint8Array(arr.buffer));
    this.views.push({ buffer: 0, byteOffset: offset, byteLength: arr.byteLength });
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]!;
    const acc: Record<string, unknown> = { bufferView: this.views.length - 1, componentType, count: values.length / size, type };
    if (minmax) {
      const f = Array.from(arr);
      acc.min = Array.from({ length: size }, (_, c) => Math.min(...f.filter((_, i) => i % size === c)));
      acc.max = Array.from({ length: size }, (_, c) => Math.max(...f.filter((_, i) => i % size === c)));
    }
    this.accessors.push(acc);
    return this.accessors.length - 1;
  }
}

/** The synthetic character as glTF JSON text with an embedded base64 buffer. */
export function buildSampleCharacterGltf(): string {
  const buf = new Buffer();
  const nodes: Array<Record<string, unknown>> = [];
  const index = new Map<string, number>();
  // 0: scene root holding the armature and the skinned body.
  nodes.push({ name: "Character", children: [] as number[] });
  nodes.push({ name: "Armature", rotation: ARMATURE_Q, scale: [ARMATURE_S, ARMATURE_S, ARMATURE_S], children: [] as number[] });
  (nodes[0]!.children as number[]).push(1);
  for (const b of BONES) {
    index.set(b.name, nodes.length);
    nodes.push({ name: b.name, translation: b.offset, ...(b.rest ? { rotation: b.rest } : {}), children: [] as number[] });
    const parent = b.parent ? index.get(b.parent)! : 1;
    (nodes[parent]!.children as number[]).push(nodes.length - 1);
  }
  for (const n of nodes) if ((n.children as number[]).length === 0) delete n.children;

  // Bind worlds (identity bone rotations), in glTF scene space.
  const armature = mul(trs([0, 0, 0], [0, 0, 0, 1], [1, 1, 1]), trs([0, 0, 0], ARMATURE_Q, [ARMATURE_S, ARMATURE_S, ARMATURE_S]));
  const bindLocal = new Map<string, V3>(); // armature-space bind head (cm)
  for (const b of BONES) {
    const p = b.parent ? bindLocal.get(b.parent)! : ([0, 0, 0] as V3);
    bindLocal.set(b.name, [p[0] + b.offset[0], p[1] + b.offset[1], p[2] + b.offset[2]]);
  }
  const jointNames = BONES.filter((b) => !b.name.endsWith("_End")).map((b) => b.name);
  // IBM_j = inverse(bind world of j) · armature world: mesh vertices live in armature space (Mixamo style).
  const ibm: number[] = [];
  for (const jn of jointNames) {
    const world = mul(armature, trs(bindLocal.get(jn)!, [0, 0, 0, 1], [1, 1, 1]));
    ibm.push(...mul(invertAffine(world), armature));
  }

  // Body: a box sleeve per segment, 4 rings × 4 corners, weighted to its bone and blended into the child at the far ring.
  const positions: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const indices: number[] = [];
  const smile: number[] = [];
  for (const [from, to, radius] of SLEEVES) {
    const a = bindLocal.get(from)!, b = bindLocal.get(to)!;
    const dir: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...dir);
    const d: V3 = [dir[0] / len, dir[1] / len, dir[2] / len];
    const up: V3 = Math.abs(d[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1];
    const u: V3 = [d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]];
    const ul = Math.hypot(...u);
    const uu: V3 = [u[0] / ul, u[1] / ul, u[2] / ul];
    const vv: V3 = [d[1] * uu[2] - d[2] * uu[1], d[2] * uu[0] - d[0] * uu[2], d[0] * uu[1] - d[1] * uu[0]];
    const ji = jointNames.indexOf(from), jc = jointNames.indexOf(to);
    const base = positions.length / 3;
    const rings = [0.08, 0.4, 0.7, 0.94];
    rings.forEach((t, ri) => {
      for (let c = 0; c < 4; c++) {
        const ang = (c / 4) * Math.PI * 2 + Math.PI / 4 + ri * 0.01;
        const off = [Math.cos(ang) * radius, Math.sin(ang) * radius];
        positions.push(...[0, 1, 2].map((k) => a[k]! + dir[k]! * t + uu[k]! * off[0]! + vv[k]! * off[1]!));
        const blend = jc >= 0 && t > 0.6 ? (t - 0.6) * 1.2 : 0;
        joints.push(ji, Math.max(0, jc), 0, 0);
        weights.push(1 - blend, blend, 0, 0);
        smile.push(0, from === "mixamorig:Head" && ri >= 1 ? 1.5 * ri : 0, 0);
      }
    });
    for (let ri = 0; ri < rings.length - 1; ri++) {
      for (let c = 0; c < 4; c++) {
        const i0 = base + ri * 4 + c, i1 = base + ri * 4 + ((c + 1) % 4), i2 = base + (ri + 1) * 4 + c, i3 = base + (ri + 1) * 4 + ((c + 1) % 4);
        indices.push(i0, i1, i3, i0, i3, i2);
      }
    }
    // Caps.
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    const top = base + 12;
    indices.push(top, top + 1, top + 2, top, top + 2, top + 3);
  }
  const posAcc = buf.add(positions, "VEC3", 5126, true);
  const jointAcc = buf.add(joints, "VEC4", 5121);
  const weightAcc = buf.add(weights, "VEC4", 5126);
  const idxAcc = buf.add(indices, "SCALAR", 5123);
  const smileAcc = buf.add(smile, "VEC3", 5126, true);
  const ibmAcc = buf.add(ibm, "MAT4", 5126);

  // Hat: a rigid prop on the head (unskinned), in head-local centimetres.
  const hatPos = [-8, 20, -8, 8, 20, -8, 8, 20, 8, -8, 20, 8, 0, 34, 0].map((v, i) => (i % 3 === 1 ? v : v));
  const hatPosAcc = buf.add([-8, -8, 22, 8, -8, 22, 8, 8, 22, -8, 8, 22, 0, 0, 36], "VEC3", 5126, true);
  void hatPos;
  const hatIdx = buf.add([0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4, 0, 2, 1, 0, 3, 2], "SCALAR", 5123);

  const bodyNode = nodes.length;
  nodes.push({ name: "Body", mesh: 0, skin: 0, translation: [5, 0, 0] }); // glTF ignores a skinned node's transform
  (nodes[0]!.children as number[]).push(bodyNode);
  const hatNode = nodes.length;
  nodes.push({ name: "Hat", mesh: 1 });
  const head = nodes[index.get("mixamorig:Head")!]!;
  head.children = [...((head.children as number[]) ?? []), hatNode];

  // Clips.
  const animations: unknown[] = [];
  const keyTimes = (n: number, dur: number) => Array.from({ length: n }, (_, i) => (dur * i) / (n - 1));
  {
    const times = keyTimes(9, 1);
    const tIn = buf.add(times, "SCALAR", 5126, true);
    const swing = (phase: number, amp: number, axis: V3, base: Q = [0, 0, 0, 1]) => times.flatMap((t) => {
      const q = qAxis(axis, Math.sin(t * Math.PI * 2 + phase) * amp);
      const [x, y, z, w] = q, [bx, by, bz, bw] = base;
      return [w * bx + x * bw + y * bz - z * by, w * by - x * bz + y * bw + z * bx, w * bz + x * by - y * bx + z * bw, w * bw - x * bx - y * by - z * bz];
    });
    const samplers = [
      { input: tIn, output: buf.add(times.flatMap((t) => [0, -t * 60, 100 + Math.abs(Math.sin(t * Math.PI * 2)) * 4]), "VEC3", 5126), interpolation: "LINEAR" },
      { input: tIn, output: buf.add(swing(0, 0.5, [1, 0, 0]), "VEC4", 5126), interpolation: "LINEAR" },
      { input: tIn, output: buf.add(swing(Math.PI, 0.5, [1, 0, 0]), "VEC4", 5126), interpolation: "LINEAR" },
      { input: tIn, output: buf.add(times.flatMap((t) => qAxis([1, 0, 0], -Math.max(0, Math.sin(t * Math.PI * 2)) * 0.8)), "VEC4", 5126), interpolation: "LINEAR" },
      { input: tIn, output: buf.add(swing(Math.PI, 0.4, [0, 1, 0], qAxis([0, 0, 1], 0.35)), "VEC4", 5126), interpolation: "LINEAR" },
      { input: tIn, output: buf.add(times.map((t) => (1 - Math.cos(t * Math.PI * 2)) / 2), "SCALAR", 5126), interpolation: "LINEAR" },
      { input: tIn, output: buf.add(swing(0, 1.1, [0, 0, 1]), "VEC4", 5126), interpolation: "LINEAR" },
    ];
    animations.push({
      name: "mixamo.com|Walk",
      samplers,
      channels: [
        { sampler: 0, target: { node: index.get("mixamorig:Hips"), path: "translation" } },
        { sampler: 1, target: { node: index.get("mixamorig:LeftUpLeg"), path: "rotation" } },
        { sampler: 2, target: { node: index.get("mixamorig:RightUpLeg"), path: "rotation" } },
        { sampler: 3, target: { node: index.get("mixamorig:LeftLeg"), path: "rotation" } },
        { sampler: 4, target: { node: index.get("mixamorig:LeftForeArm"), path: "rotation" } },
        { sampler: 5, target: { node: bodyNode, path: "weights" } },
        { sampler: 6, target: { node: index.get("mixamorig:Spine"), path: "rotation" } },
      ],
    });
  }
  {
    const times = [0, 0.25, 0.5];
    const tIn = buf.add(times, "SCALAR", 5126, true);
    // CUBICSPLINE: in-tangent, value, out-tangent per key.
    const head = [qAxis([0, 1, 0], 0), qAxis([0, 1, 0], 0.6), qAxis([0, 1, 0], 0)];
    const cubic = head.flatMap((q) => [0, 0, 0, 0, ...q, 0, 0, 0, 0]);
    animations.push({
      name: "Hop",
      samplers: [
        { input: tIn, output: buf.add([0, 0, 100, 0, 0, 125, 0, 0, 100], "VEC3", 5126), interpolation: "STEP" },
        { input: tIn, output: buf.add(cubic, "VEC4", 5126), interpolation: "CUBICSPLINE" },
      ],
      channels: [
        { sampler: 0, target: { node: index.get("mixamorig:Hips"), path: "translation" } },
        { sampler: 1, target: { node: index.get("mixamorig:Head"), path: "rotation" } },
      ],
    });
  }

  const json = {
    asset: { version: "2.0", generator: "Agimator synthetic Mixamo-style test character" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    meshes: [
      {
        name: "Body",
        primitives: [{ attributes: { POSITION: posAcc, JOINTS_0: jointAcc, WEIGHTS_0: weightAcc }, indices: idxAcc, material: 0, targets: [{ POSITION: smileAcc }] }],
        weights: [0],
        extras: { targetNames: ["Smile"] },
      },
      { name: "Hat", primitives: [{ attributes: { POSITION: hatPosAcc }, indices: hatIdx, material: 1 }] },
    ],
    materials: [
      { name: "Skin", pbrMetallicRoughness: { baseColorFactor: [0.8, 0.35, 0.22, 1], metallicFactor: 0, roughnessFactor: 0.55 } },
      { name: "Hat_Felt", pbrMetallicRoughness: { baseColorFactor: [0.05, 0.08, 0.3, 1], metallicFactor: 0, roughnessFactor: 0.9 }, emissiveFactor: [0.2, 0.05, 0], extensions: { KHR_materials_sheen: { sheenColorFactor: [0.5, 0.5, 1], sheenRoughnessFactor: 0.4 } } },
    ],
    skins: [{ name: "Armature", joints: jointNames.map((n) => index.get(n)!), inverseBindMatrices: ibmAcc }],
    animations,
    buffers: [{ byteLength: buf.bytes.length, uri: `data:application/octet-stream;base64,${globalThis.Buffer.from(Uint8Array.from(buf.bytes)).toString("base64")}` }],
    bufferViews: buf.views,
    accessors: buf.accessors,
    extensionsUsed: ["KHR_materials_sheen"],
  };
  return JSON.stringify(json);
}

const SKINNED = "body";
const STRIDE = 5;

/** Expected skinned vertices (model space) of the imported document at sampled frames of each state's clip. */
export function buildGltfSkinExpected(doc: Document, header: { doc?: string } = {}): Record<string, unknown> {
  const scene = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  const samples: Array<Record<string, unknown>> = [];
  for (const [stateName, frames] of [["rest", [0]], ["walk", [0, 15, 30, 45]], ["hop", [0, 10, 20]]] as const) {
    const state = scene.states[stateName];
    if (!state) throw new Error(`gltfSkin has no state "${stateName}"`);
    const statePose = evaluateScene3DState(scene, stateName);
    const tl = state.timeline ? prepareTimeline(doc, state.timeline) : undefined;
    for (const frame of frames) {
      const pose = solveScene3DRig(scene, tl ? evaluateScene3DIdleFrame(scene, statePose, sampleTimeline(tl, frame)) : statePose);
      const worlds = scene3DWorldMatrices(scene, pose.nodes);
      const mesh = evaluateScene3DNodeMeshes(scene, scene.nodeMap[SKINNED]!, pose)[0]!;
      const m = worlds.get(SKINNED)!;
      const count = mesh.positions.length / 3;
      const vertices: Array<Record<string, unknown>> = [];
      for (let i = 0; i < count; i += STRIDE) vertices.push({ vertex: i, position: vec(xformPoint(m, mesh.positions.slice(i * 3, i * 3 + 3))) });
      const hat = evaluateScene3DNodeMeshes(scene, scene.nodeMap.hat!, pose)[0]!;
      samples.push({
        state: stateName,
        frame,
        morphWeights: Object.fromEntries(Object.entries(pose.nodes[SKINNED]?.morphWeights ?? {}).map(([k, v]) => [k, r6(v)])),
        vertices,
        hatApex: vec(xformPoint(worlds.get("hat")!, hat.positions.slice(12, 15))),
      });
    }
  }
  return {
    doc:
      header.doc ??
      `Expected values for gltfSkin.bba.json (written by \`npm run bba -- fixtures\` from importing the synthetic character in tools/bba/scene3d-gltf-fixture.ts). Each sample is a state and clip frame, rig-solved: every ${STRIDE}th vertex of the skinned "${SKINNED}" mesh in model space (sparse skin weights), and the world apex of the rigid "hat" on the head joint.`,
    skinned: SKINNED,
    stride: STRIDE,
    samples,
  };
}
