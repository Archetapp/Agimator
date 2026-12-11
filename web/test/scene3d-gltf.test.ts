import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  checkDocument,
  evaluateScene3DIdleFrame,
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  loadDocument,
  prepareScene3D,
  prepareTimeline,
  sampleTimeline,
  scene3DNodeHead,
  scene3DNodeTail,
  scene3DWorldMatrices,
  solveScene3DRig,
  type Document,
  type Scene3D,
  type Scene3DEvaluatedPose,
} from "../src/index.js";
import {
  exportAgimToGltf,
  gltfIdentifier,
  humanoidBoneKey,
  importGltfToAgim,
  loadGltfAsset,
  readAccessor,
  readGltf,
  retargetGltfClip,
  sampleChannel,
  writeGlb,
  type GltfAsset,
} from "../../tools/bba/gltf.js";
import { buildSampleCharacterGltf, xformPoint } from "../../tools/bba/scene3d-gltf-fixture.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");

type V3 = [number, number, number];
type M = number[];

// MARK: - Independent glTF reference (spec 2.0 §3.7: node TRS, skinning, morph targets)

function trs(t: ArrayLike<number>, q: ArrayLike<number>, s: ArrayLike<number>): M {
  const [x, y, z, w] = [q[0]!, q[1]!, q[2]!, q[3]!];
  return [
    (1 - 2 * (y * y + z * z)) * s[0]!, (2 * (x * y + z * w)) * s[0]!, (2 * (x * z - y * w)) * s[0]!, 0,
    (2 * (x * y - z * w)) * s[1]!, (1 - 2 * (x * x + z * z)) * s[1]!, (2 * (y * z + x * w)) * s[1]!, 0,
    (2 * (x * z + y * w)) * s[2]!, (2 * (y * z - x * w)) * s[2]!, (1 - 2 * (x * x + y * y)) * s[2]!, 0,
    t[0]!, t[1]!, t[2]!, 1,
  ];
}
function mul(a: ArrayLike<number>, b: ArrayLike<number>): M {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
}

/** glTF node worlds at `time` of `clip` (rest TRS where a channel doesn't animate the node). */
function gltfWorlds(asset: GltfAsset, clipName: string | null, time: number): { worlds: M[]; weights: Map<number, number[]> } {
  const clip = clipName ? asset.clips.find((c) => c.name === clipName)! : undefined;
  const t = asset.nodes.map((n) => [...n.t]), r = asset.nodes.map((n) => [...n.r]), s = asset.nodes.map((n) => [...n.s]);
  const weights = new Map<number, number[]>();
  for (const ch of clip?.channels ?? []) {
    const v = sampleChannel(ch, time);
    if (ch.path === "translation") t[ch.node] = v;
    else if (ch.path === "rotation") r[ch.node] = v;
    else if (ch.path === "scale") s[ch.node] = v;
    else weights.set(ch.node, v);
  }
  const worlds: M[] = [];
  const visit = (i: number, parent: M | null) => {
    const local = trs(t[i]!, r[i]!, s[i]!);
    worlds[i] = parent ? mul(parent, local) : local;
    for (const c of asset.nodes[i]!.children) visit(c, worlds[i]!);
  };
  for (const root of asset.roots) visit(root, null);
  return { worlds, weights };
}

/** Skinned, morphed scene-space positions of a glTF mesh node's first primitive. */
function gltfSkinnedPositions(asset: GltfAsset, nodeIndex: number, clipName: string | null, time: number): V3[] {
  const j = asset.file.json;
  const node = asset.nodes[nodeIndex]!;
  const prim = j.meshes[node.mesh!].primitives[0];
  const { worlds, weights } = gltfWorlds(asset, clipName, time);
  const pos = readAccessor(asset.file, prim.attributes.POSITION).data;
  const targets = (prim.targets ?? []).map((tg: { POSITION: number }) => readAccessor(asset.file, tg.POSITION).data);
  const w = weights.get(nodeIndex) ?? node.weights ?? j.meshes[node.mesh!].weights ?? [];
  const out: V3[] = [];
  const skin = node.skin !== undefined ? j.skins[node.skin] : undefined;
  const joints = skin ? readAccessor(asset.file, prim.attributes.JOINTS_0).data : undefined;
  const jw = skin ? readAccessor(asset.file, prim.attributes.WEIGHTS_0).data : undefined;
  const ibm = skin ? readAccessor(asset.file, skin.inverseBindMatrices).data : undefined;
  for (let v = 0; v < pos.length / 3; v++) {
    const p: V3 = [pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!];
    targets.forEach((d: Float64Array, k: number) => { for (let c = 0; c < 3; c++) p[c] = p[c]! + (w[k] ?? 0) * d[v * 3 + c]!; });
    if (!skin) { out.push(xformPoint(worlds[nodeIndex]!, p)); continue; }
    const acc: V3 = [0, 0, 0];
    for (let s = 0; s < 4; s++) {
      const wt = jw![v * 4 + s]!;
      if (wt === 0) continue;
      const k = joints![v * 4 + s]!;
      const m = mul(worlds[skin.joints[k]]!, Array.from(ibm!.subarray(k * 16, k * 16 + 16)));
      const q = xformPoint(m, p);
      for (let c = 0; c < 3; c++) acc[c]! += wt * q[c]!;
    }
    out.push(acc);
  }
  return out;
}

// MARK: - Helpers

const sample = () => loadGltfAsset(buildSampleCharacterGltf());
const imported = () => importGltfToAgim(buildSampleCharacterGltf(), { name: "gltfSkin" });
const docOf = (raw: Record<string, unknown>): Document => loadDocument(JSON.stringify(raw));
const sceneOf = (doc: Document): Scene3D => prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });

function solvedPose(doc: Document, scene: Scene3D, stateName: string, frame: number | null): Scene3DEvaluatedPose {
  const statePose = evaluateScene3DState(scene, stateName);
  const tlName = scene.states[stateName]?.timeline;
  if (!tlName || frame === null) return solveScene3DRig(scene, statePose);
  return solveScene3DRig(scene, evaluateScene3DIdleFrame(scene, statePose, sampleTimeline(prepareTimeline(doc, tlName), frame)));
}

/** Model-space positions of a node's first evaluated mesh. */
function worldPositions(scene: Scene3D, pose: Scene3DEvaluatedPose, name: string): V3[] {
  const worlds = scene3DWorldMatrices(scene, pose.nodes);
  const mesh = evaluateScene3DNodeMeshes(scene, scene.nodeMap[name]!, pose)[0]!;
  const out: V3[] = [];
  for (let i = 0; i < mesh.positions.length / 3; i++) out.push(xformPoint(worlds.get(name)!, mesh.positions.slice(i * 3, i * 3 + 3)));
  return out;
}

function maxDist(a: V3[], b: V3[]): number {
  assert.equal(a.length, b.length, "vertex counts differ");
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.hypot(a[i]![0] - b[i]![0], a[i]![1] - b[i]![1], a[i]![2] - b[i]![2]));
  return worst;
}

/** The imported model root's offset and uniform scale, mapping glTF scene space into the document. */
function modelRoot(raw: Record<string, any>): (p: V3) => V3 {
  const root = raw.scene3d.nodes[0];
  const s = root.scale?.[0] ?? 1;
  const t = root.position ?? [0, 0, 0];
  return (p) => [p[0] * s + t[0], p[1] * s + t[1], p[2] * s + t[2]];
}

// MARK: - Container

test("glTF: GLB and embedded .gltf read the same nodes, accessors and clips", () => {
  const text = buildSampleCharacterGltf();
  const file = readGltf(text);
  const json = { ...file.json, buffers: [{ byteLength: file.buffers[0]!.length }] };
  const glb = writeGlb(json, file.buffers[0]!);
  assert.equal(new DataView(glb.buffer).getUint32(0, true), 0x46546c67);
  assert.equal(glb.length % 4, 0);
  const a = loadGltfAsset(text), b = loadGltfAsset(glb);
  assert.deepEqual(b.nodes.map((n) => n.name), a.nodes.map((n) => n.name));
  assert.deepEqual(Array.from(readAccessor(b.file, 0).data), Array.from(readAccessor(a.file, 0).data));
  const walk = b.clips.find((c) => c.name === "mixamo.com|Walk")!;
  assert.ok(Math.abs(walk.duration - 1) < 1e-6);
  // STEP holds the earlier key; CUBICSPLINE with zero tangents eases through the middle key.
  const hop = b.clips.find((c) => c.name === "Hop")!;
  assert.deepEqual(sampleChannel(hop.channels[0]!, 0.2), [0, 0, 100]);
  assert.ok(Math.abs(sampleChannel(hop.channels[0]!, 0.3)[2]! - 125) < 1e-6);
  const mid = sampleChannel(hop.channels[1]!, 0.125);
  assert.ok(Math.abs(Math.hypot(...mid) - 1) < 1e-9, "cubic rotations come back normalized");
  assert.throws(() => readGltf(JSON.stringify({ asset: { version: "1.0" } })), /glTF 2\.0/);
  assert.throws(() => readGltf(JSON.stringify({ asset: { version: "2.0" }, extensionsRequired: ["KHR_draco_mesh_compression"] })), /draco/);
});

test("glTF: names become camelCase identifiers and humanoid keys match across conventions", () => {
  assert.equal(gltfIdentifier("mixamorig:LeftUpLeg", "x"), "leftUpLeg");
  assert.equal(gltfIdentifier("Armature.001", "x"), "armature001");
  assert.equal(gltfIdentifier("HEAD", "x"), "head");
  assert.equal(gltfIdentifier("3rd bone", "x"), "n3rdBone");
  assert.equal(gltfIdentifier("···", "fallback"), "fallback");
  for (const name of ["mixamorig:LeftForeArm", "forearm_l", "lowerArmL", "LeftLowerArm", "Bip01 L Forearm", "elbow.L"]) {
    assert.equal(humanoidBoneKey(name), "L:lowerArm", name);
  }
  for (const name of ["mixamorig:RightUpLeg", "thighR", "upperleg_r", "RightUpperLeg"]) assert.equal(humanoidBoneKey(name), "R:upperLeg", name);
  assert.equal(humanoidBoneKey("mixamorig:Hips"), "hips");
  assert.equal(humanoidBoneKey("pelvis"), "hips");
  assert.equal(humanoidBoneKey("mixamorig:Spine1"), "chest");
  assert.equal(humanoidBoneKey("shinL"), "L:lowerLeg");
  assert.equal(humanoidBoneKey("mixamorig:LeftHandIndex1"), "L:#handindex1");
});

// MARK: - Import

test("glTF import: a valid document with joints, the armature, a rest state and both clips", () => {
  const { raw, warnings, stats, clips } = imported();
  assert.deepEqual(checkDocument(raw).issues, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(stats, { joints: 15, meshes: 2, vertices: 181, triangles: 314, materials: 2, clips: 2 });
  assert.deepEqual(clips, { "mixamo.com|Walk": "walk", Hop: "hop" });
  const scene = sceneOf(docOf(raw));
  assert.equal(scene.nodeMap.armature!.type, "group");
  assert.equal(scene.nodeMap.hips!.type, "joint");
  assert.equal(scene.nodeMap.headTopEnd!.type, "joint", "bone ends become joints so the head has a tail");
  assert.equal(scene.nodeMap.hat!.type, "mesh");
  assert.equal(scene.nodeMap.body!.type, "mesh", "the skinned surface replaces its empty holder node and keeps its name");
  assert.equal(raw.scene3d.nodes[0].children.at(-1).name, "body", "skinned surfaces sit at the model root");
  const body = scene.nodeMap.body!;
  assert.equal(body.skin!.joints.length, 15);
  assert.ok(Array.isArray(body.skin!.weights![0]) && body.skin!.weights![0]!.length === 15, "sparse rows expand to dense when prepared");
  // Rest differs from bind only at the forearm: the states carry its rest rotation.
  assert.deepEqual(Object.keys(raw.scene3d.states.rest.nodes), ["leftForeArm"]);
  assert.ok(Math.abs(raw.scene3d.states.walk.nodes.leftForeArm.rotateZ - 0.35) < 1e-6);
  assert.equal(raw.scene3d.initialState, "walk");
  // Materials: linear factors become sRGB hex; sheen and emissive carry over.
  assert.equal(raw.scene3d.materials.skin.color, "#e7a081");
  assert.equal(raw.scene3d.materials.hatFelt.sheenRoughness, 0.4);
  assert.ok(raw.scene3d.materials.hatFelt.emissive);
  // Feet on the floor, centered.
  const scene0 = solvedPose(docOf(raw), scene, "rest", null);
  const ys = worldPositions(scene, scene0, "body").map((p) => p[1]);
  assert.ok(Math.abs(Math.min(...ys)) < 1e-6);
});

test("glTF import: skinned vertices match glTF skinning (with morphs) at clip frames, rest ≠ bind included", () => {
  const asset = sample();
  const { raw } = imported();
  const doc = docOf(raw);
  const scene = sceneOf(doc);
  const toModel = modelRoot(raw);
  const bodyIndex = asset.nodes.findIndex((n) => n.name === "Body");
  const hatIndex = asset.nodes.findIndex((n) => n.name === "Hat");
  const cases: Array<[string, string | null, number | null]> = [
    ["rest", null, null],
    ["walk", "mixamo.com|Walk", 0], ["walk", "mixamo.com|Walk", 13], ["walk", "mixamo.com|Walk", 30], ["walk", "mixamo.com|Walk", 47],
    ["hop", "Hop", 5], ["hop", "Hop", 16], ["hop", "Hop", 25],
  ];
  for (const [state, clip, frame] of cases) {
    const pose = solvedPose(doc, scene, state, frame);
    const time = (frame ?? 0) / doc.fps;
    const want = gltfSkinnedPositions(asset, bodyIndex, clip, time).map(toModel);
    const got = worldPositions(scene, pose, "body");
    assert.ok(maxDist(got, want) < 5e-4, `${state}@${frame}: skinned body off by ${maxDist(got, want)}`);
    const hatWant = gltfSkinnedPositions(asset, hatIndex, clip, time).map(toModel);
    assert.ok(maxDist(worldPositions(scene, pose, "hat"), hatWant) < 5e-4, `${state}@${frame}: hat off`);
  }
});

test("glTF import: fitHeight scales the model and the camera frames it", () => {
  const { raw } = importGltfToAgim(buildSampleCharacterGltf(), { name: "tall", fitHeight: 3 });
  const doc = docOf(raw);
  const scene = sceneOf(doc);
  const pose = solvedPose(doc, scene, "rest", null);
  const ys = [...worldPositions(scene, pose, "body"), ...worldPositions(scene, pose, "hat")].map((p) => p[1]);
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 3) < 0.01, `height ${Math.max(...ys) - Math.min(...ys)}`);
  assert.ok(Math.abs(raw.scene3d.camera.lookAt[1] - 1.5) < 0.01);
});

// MARK: - Sparse weights

test("skin weights: sparse rows skin exactly like the equivalent dense rows", () => {
  const { raw } = imported();
  const dense = structuredClone(raw);
  const body = dense.scene3d.nodes[0].children.find((n: { name: string }) => n.name === "body");
  const jCount = body.skin.joints.length;
  body.skin.weights = body.skin.weights.map((row: Array<[number, number]>) => {
    const out = new Array(jCount).fill(0);
    for (const [j, w] of row) out[j] = w;
    return out;
  });
  assert.deepEqual(checkDocument(dense).issues, []);
  const a = docOf(raw), b = docOf(dense);
  const sa = sceneOf(a), sb = sceneOf(b);
  for (const frame of [0, 20, 40]) {
    const pa = worldPositions(sa, solvedPose(a, sa, "walk", frame), "body");
    const pb = worldPositions(sb, solvedPose(b, sb, "walk", frame), "body");
    assert.ok(maxDist(pa, pb) < 1e-12);
  }
});

test("skin weights: bad sparse rows are rejected", () => {
  const issues = (row: unknown) => {
    const { raw } = imported();
    const body = raw.scene3d.nodes[0].children.find((n: { name: string }) => n.name === "body");
    body.skin.weights[0] = row;
    return checkDocument(raw).issues.filter((i) => i.path.endsWith(".skin.weights")).length;
  };
  assert.equal(issues([[0, 0.5], [1, 0.5]]), 0);
  assert.equal(issues([]), 0, "an empty row is allowed (all weight on the first joint)");
  assert.equal(issues([[0, 0.5], [0, 0.5]]), 1, "duplicate joint index");
  assert.equal(issues([[15, 1]]), 1, "joint index out of range");
  assert.equal(issues([[0.5, 1]]), 1, "fractional index");
  assert.equal(issues([[0, -1]]), 1, "negative weight");
  assert.equal(issues([[0, 1, 2]]), 1, "not a pair");
  assert.equal(issues([1, [0, 1]]), 1, "mixed dense and sparse");
});

// MARK: - Export

test("glTF export: the imported character round-trips through a .glb", () => {
  const { raw } = imported();
  const doc = docOf(raw);
  const out = exportAgimToGltf(doc);
  assert.equal(out.stats.skins, 1);
  assert.equal(out.stats.animations, 2);
  assert.ok(out.json.extensionsUsed.includes("KHR_materials_sheen"));
  const again = importGltfToAgim(out.glb, { name: "roundTrip" });
  assert.deepEqual(checkDocument(again.raw).issues, []);
  const doc2 = docOf(again.raw);
  const s1 = sceneOf(doc), s2 = sceneOf(doc2);
  const toModel2 = modelRoot(again.raw);
  const asset2 = loadGltfAsset(out.glb);
  const body2 = asset2.nodes.findIndex((n) => n.name === "body");
  for (const frame of [0, 15, 33, 52]) {
    const want = worldPositions(s1, solvedPose(doc, s1, "walk", frame), "body");
    // The exported glb itself, skinned by the glTF rules, lands where the document's runtime put the vertices.
    const viaGltf = gltfSkinnedPositions(asset2, body2, "walk", frame / doc.fps);
    assert.ok(maxDist(viaGltf, want) < 5e-4, `glb walk@${frame} off by ${maxDist(viaGltf, want)}`);
    // And re-importing gives the same surface (up to the new model root's offset).
    const got = worldPositions(s2, solvedPose(doc2, s2, "walk", frame), "body");
    assert.ok(maxDist(got, want.map(toModel2)) < 5e-4, `re-import walk@${frame} off by ${maxDist(got, want.map(toModel2))}`);
  }
});

test("glTF export: characterRig's baked IK and auto-weights match the runtime under glTF skinning", () => {
  const doc = loadDocument(fs.readFileSync(path.join(ROOT, "fixtures/scene3d/characterRig.bba.json"), "utf8"));
  const out = exportAgimToGltf(doc, { timelines: ["dance"], state: "stand" });
  assert.ok(out.warnings.some((w) => /ik|tube|wave/i.test(w)) || out.warnings.length > 0);
  const asset = loadGltfAsset(out.glb);
  const scene = sceneOf(doc);
  const dance = prepareTimeline(doc, "dance");
  for (const frame of [0, 15, 30]) {
    const pose = solveScene3DRig(scene, evaluateScene3DIdleFrame(scene, evaluateScene3DState(scene, "stand"), sampleTimeline(dance, frame)));
    for (const name of ["legL", "legR"]) {
      const idx = asset.nodes.findIndex((n) => n.name === name);
      const want = worldPositions(scene, pose, name);
      const got = gltfSkinnedPositions(asset, idx, "dance", frame / doc.fps);
      assert.ok(maxDist(got, want) < 1e-3, `${name}@${frame} off by ${maxDist(got, want)}`);
    }
  }
});

// MARK: - Retargeting

test("retarget: a clip onto its own skeleton reproduces the clip", () => {
  const asset = sample();
  const { raw } = imported();
  const doc = docOf(raw);
  const r = retargetGltfClip(doc, asset, { clip: "mixamo.com|Walk", state: "rest" });
  assert.equal(r.name, "walk");
  assert.equal(Object.keys(r.mapped).length, 16, "15 skin joints and the head's bone end");
  assert.equal(r.mapped.leftUpLeg, "mixamorig:LeftUpLeg");
  const withClip = structuredClone(raw);
  // Retargeting moves joints only: compare against the clip without its morph track.
  withClip.timelines.walk.tracks = withClip.timelines.walk.tracks.filter((t: { prop: string }) => !t.prop.startsWith("morph."));
  withClip.timelines.retargeted = r.timeline;
  withClip.scene3d.states.retargeted = { ...withClip.scene3d.states.rest, timeline: "retargeted" };
  const doc2 = docOf(withClip);
  const scene = sceneOf(doc2);
  for (const frame of [0, 20, 40]) {
    const a = worldPositions(scene, solvedPose(doc2, scene, "walk", frame), "body");
    const b = worldPositions(scene, solvedPose(doc2, scene, "retargeted", frame), "body");
    assert.ok(maxDist(a, b) < 2e-3, `frame ${frame} off by ${maxDist(a, b)}`);
  }
});

test("retarget: a T-pose clip drives an A-pose rig so bones point where the source's do", () => {
  const asset = sample();
  const { raw } = imported();
  // Target: same skeleton, but its arms rest 0.6 rad lower (an A-pose state) and joints named another way.
  const target = structuredClone(raw);
  const rename: Record<string, string> = { leftArm: "upperArmL", leftForeArm: "lowerArmL", leftHand: "handL", leftUpLeg: "thighL", leftLeg: "shinL" };
  const walk = (list: Array<Record<string, any>>) => {
    for (const n of list) {
      if (rename[n.name]) n.name = rename[n.name];
      if (n.skin) n.skin.joints = n.skin.joints.map((j: string) => rename[j] ?? j);
      walk(n.children ?? []);
    }
  };
  walk(target.scene3d.nodes);
  target.scene3d.states = { aPose: { nodes: { upperArmL: { rotateY: 0.6 } } } };
  target.scene3d.initialState = "aPose";
  target.timelines = { toState: target.timelines.toState };
  assert.deepEqual(checkDocument(target).issues, []);
  const doc = docOf(target);
  const r = retargetGltfClip(doc, asset, { clip: 0, rootMotion: "inPlace" });
  assert.equal(r.mapped.upperArmL, "mixamorig:LeftArm");
  assert.equal(r.mapped.thighL, "mixamorig:LeftUpLeg");
  assert.deepEqual(r.unmappedTarget, []);
  target.timelines.walk = r.timeline;
  target.scene3d.states.walk = { ...target.scene3d.states.aPose, timeline: "walk" };
  const doc2 = docOf(target);
  const scene = sceneOf(doc2);
  const pairs: Array<[string, string, string]> = [
    ["lowerArmL", "mixamorig:LeftForeArm", "mixamorig:LeftHand"],
    ["upperArmL", "mixamorig:LeftArm", "mixamorig:LeftForeArm"],
    ["thighL", "mixamorig:LeftUpLeg", "mixamorig:LeftLeg"],
    ["shinL", "mixamorig:LeftLeg", "mixamorig:LeftFoot"],
  ];
  const idx = (name: string) => asset.nodes.findIndex((n) => n.name === name);
  for (const frame of [0, 12, 30]) {
    const pose = solvedPose(doc2, scene, "walk", frame);
    const worlds = scene3DWorldMatrices(scene, pose.nodes);
    const { worlds: sw } = gltfWorlds(asset, "mixamo.com|Walk", frame / doc.fps);
    for (const [tName, sHead, sTail] of pairs) {
      const node = scene.nodeMap[tName]!;
      const h = scene3DNodeHead(node, worlds.get(tName)!), t = scene3DNodeTail(scene, node, worlds);
      const td = [t[0] - h[0], t[1] - h[1], t[2] - h[2]];
      const a = sw[idx(sHead)]!, b = sw[idx(sTail)]!;
      const sd = [b[12]! - a[12]!, b[13]! - a[13]!, b[14]! - a[14]!];
      const cos = (td[0]! * sd[0]! + td[1]! * sd[1]! + td[2]! * sd[2]!) / (Math.hypot(...td) * Math.hypot(...sd));
      assert.ok(cos > 0.9999, `${tName}@${frame}: target bone is ${Math.acos(Math.min(1, cos))} rad off the source`);
    }
    // inPlace keeps the hips over the origin in X and Z.
    const hips = worlds.get("hips")!;
    const rest = scene3DWorldMatrices(scene, evaluateScene3DState(scene, "aPose").nodes).get("hips")!;
    assert.ok(Math.abs(hips[12]! - rest[12]!) < 1e-6 && Math.abs(hips[14]! - rest[14]!) < 1e-6);
  }
});

test("retarget: maps Mixamo bones onto characterRig and warns about IK chains", () => {
  const doc = loadDocument(fs.readFileSync(path.join(ROOT, "fixtures/scene3d/characterRig.bba.json"), "utf8"));
  const r = retargetGltfClip(doc, sample(), { clip: "mixamo.com|Walk" });
  assert.equal(r.mapped.thighL, "mixamorig:LeftUpLeg");
  assert.equal(r.mapped.shinR, "mixamorig:RightLeg");
  assert.equal(r.mapped.hips, "mixamorig:Hips");
  assert.ok(r.warnings.some((w) => w.includes("thighL")), r.warnings.join("\n"));
  assert.ok(r.timeline.tracks.length > 0);
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/scene3d/characterRig.bba.json"), "utf8"));
  raw.timelines.walk = r.timeline;
  assert.deepEqual(checkDocument(raw).issues, []);
  assert.throws(() => retargetGltfClip(doc, sample(), { clip: "nope" }), /No clip "nope"/);
  const bad = retargetGltfClip(doc, sample(), { map: { "mixamorig:Hips": "head", "NoSuchBone": "hips" } });
  assert.ok(bad.warnings.some((w) => w.includes('"head" isn\'t a joint')));
  assert.ok(bad.warnings.some((w) => w.includes('no bone "NoSuchBone"')));
});
