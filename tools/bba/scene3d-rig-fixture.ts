// Builds fixtures/scene3d/characterRig.expected.json from the web reference (spec/scene3d.md §5.5, §6.3.1, §6.7).
// The Swift and Kotlin conformance tests read the same file, so this is the cross-platform contract for rigging:
// bind heads, auto-weights, IK/pin solves, skinned vertices, layer blends and a fixed-step spring sequence.

import {
  applyScene3DLayer,
  evaluateScene3DIdleFrame,
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  evaluateScene3DTransitionToPose,
  prepareScene3D,
  prepareTimeline,
  sampleTimeline,
  scene3DBindMatrices,
  scene3DNodeHead,
  scene3DSkinWeights,
  scene3DWorldMatrices,
  Scene3DRigState,
  solveScene3DRig,
  type Document,
  type Scene3D,
  type Scene3DEvaluatedPose,
  type Vec3,
} from "../../web/src/index.js";

const r6 = (n: number) => Number(n.toFixed(6)) || 0;
const vec = (v: ArrayLike<number>) => Array.from(v, r6);

/** Every `stride`-th vertex index of a mesh, so the fixture samples the whole surface without listing all of it. */
function sampleIndices(count: number, stride: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i += stride) out.push(i);
  if (out[out.length - 1] !== count - 1) out.push(count - 1);
  return out;
}

const SKINNED = ["body", "legL", "legR"] as const;
const TRACKED = ["bodyCtrl", "hips", "spine", "neck", "earL", "thighL", "shinL", "footL", "thighR", "shinR", "footR", "footRCtrl", "head"];

function poseRecord(scene: Scene3D, label: string, pose: Scene3DEvaluatedPose): Record<string, unknown> {
  const solved = solveScene3DRig(scene, pose);
  const worlds = scene3DWorldMatrices(scene, solved.nodes);
  const nodes: Record<string, unknown> = {};
  for (const name of TRACKED) {
    const t = solved.nodes[name]!;
    const node = scene.nodeMap[name]!;
    nodes[name] = {
      translate: vec([t.translateX, t.translateY, t.translateZ]),
      rotate: vec([t.rotateX, t.rotateY, t.rotateZ]),
      head: vec(scene3DNodeHead(node, worlds.get(name)!)),
      origin: vec(worlds.get(name)!.subarray(12, 15)),
    };
  }
  const skinned: Record<string, unknown> = {};
  for (const name of SKINNED) {
    const mesh = evaluateScene3DNodeMeshes(scene, scene.nodeMap[name]!, solved)[0]!;
    const count = mesh.positions.length / 3;
    skinned[name] = sampleIndices(count, name === "body" ? 23 : 17).map((i) => ({
      vertex: i,
      position: vec(mesh.positions.slice(i * 3, i * 3 + 3)),
      normal: vec(mesh.normals.slice(i * 3, i * 3 + 3)),
    }));
  }
  return { label, nodes, skinned };
}

export function buildCharacterRigExpected(doc: Document, header: { doc?: string } = {}): Record<string, unknown> {
  const scene = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  const bind = scene3DBindMatrices(scene);

  const bindHeads: Record<string, Vec3> = {};
  for (const node of Object.values(scene.nodeMap)) {
    if (node.type === "joint") bindHeads[node.name] = vec(scene3DNodeHead(node, bind.get(node.name)!)) as Vec3;
  }

  const autoWeights: Record<string, unknown> = {};
  for (const name of SKINNED) {
    const node = scene.nodeMap[name]!;
    const restMesh = evaluateScene3DNodeMeshes(scene, { ...node, skin: undefined } as typeof node, { nodes: {}, cameraPosition: [0, 0, 0], cameraLookAt: [0, 0, 0], cameraFov: 30 }, false)[0]!;
    const w = scene3DSkinWeights(scene, node, 0, restMesh.positions);
    const count = restMesh.positions.length / 3;
    autoWeights[name] = {
      vertices: count,
      samples: sampleIndices(count, name === "body" ? 23 : 17).map((i) => ({
        vertex: i,
        joints: Array.from(w.joints.slice(i * w.k, i * w.k + w.k), (j) => node.skin!.joints[j]),
        weights: vec(w.weights.slice(i * w.k, i * w.k + w.k)),
      })),
    };
  }

  const dance = prepareTimeline(doc, "dance");
  const talk = prepareTimeline(doc, "talk");
  const toCrouch = prepareTimeline(doc, "toCrouch");
  const upper = scene.layers.find((l) => l.name === "upper")!;
  const standRest = evaluateScene3DState(scene, "stand");
  const crouchRest = evaluateScene3DState(scene, "crouch");

  const poses: Array<Record<string, unknown>> = [];
  poses.push(poseRecord(scene, "standRest", standRest));
  for (const [danceFrame, talkFrame] of [[15, 0], [30, 10], [45, 22]] as const) {
    const base = evaluateScene3DIdleFrame(scene, standRest, sampleTimeline(dance, danceFrame));
    poses.push({ ...poseRecord(scene, `dance${danceFrame}`, base), danceFrame });
    const layered = applyScene3DLayer(scene, standRest, base, upper, sampleTimeline(talk, talkFrame), upper.weight);
    poses.push({ ...poseRecord(scene, `dance${danceFrame}Talk${talkFrame}`, layered), danceFrame, talkFrame, layer: "upper" });
  }
  const additive = applyScene3DLayer(
    scene,
    standRest,
    evaluateScene3DIdleFrame(scene, standRest, sampleTimeline(dance, 15)),
    { ...upper, mode: "additive" },
    sampleTimeline(talk, 10),
    0.5,
  );
  poses.push({ ...poseRecord(scene, "dance15Talk10Additive", additive), danceFrame: 15, talkFrame: 10, layer: "upper", mode: "additive", weight: 0.5 });
  poses.push(poseRecord(scene, "crouchRest", crouchRest));
  const mid = evaluateScene3DTransitionToPose(scene, standRest, crouchRest, sampleTimeline(toCrouch, 10));
  poses.push({ ...poseRecord(scene, "toCrouch10", mid), transitionFrame: 10 });

  // Spring: hold still 5 frames, jump the body control 0.3 right, then watch the ear lag and settle.
  const spring: Array<Record<string, unknown>> = [];
  const state = new Scene3DRigState();
  const dt = 1 / 60;
  for (let frame = 0; frame < 45; frame++) {
    const x = frame < 5 ? 0 : 0.3;
    const pose = evaluateScene3DState(scene, "stand");
    pose.nodes.bodyCtrl!.translateX += x;
    const solved = solveScene3DRig(scene, pose, { state, dt: frame === 0 ? 0 : dt });
    const ear = solved.nodes.earL!;
    spring.push({ frame, bodyCtrlX: x, earLRotate: vec([ear.rotateX, ear.rotateY, ear.rotateZ]), settled: state.settled });
  }

  return {
    doc:
      header.doc ??
      "Expected rig values for characterRig.bba.json, written by `npm run bba -- fixtures` from the web reference (spec/scene3d.md §5.5, §6.3.1, §6.7). Poses are rig-solved without spring state; `spring` steps one Scene3DRigState at dt = 1/60 s.",
    bindHeads,
    autoWeights,
    poses,
    spring: { dt: r6(dt), frames: spring },
  };
}
