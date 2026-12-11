import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  WebScene3DController,
  analyzeScene3DPose,
  applyScene3DLayer,
  checkDocument,
  evaluateScene3DIdleFrame,
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  evaluateScene3DTransitionToPose,
  loadDocument,
  prepareScene3D,
  prepareTimeline,
  raycastScene3D,
  sampleTimeline,
  scene3DBindMatrices,
  scene3DLocalMatrix,
  scene3DNodeHead,
  scene3DPivotTranslation,
  scene3DSkinWeights,
  scene3DWorldMatrices,
  Scene3DRigState,
  solveScene3DRig,
  type Clock,
  type Document,
  type Scene3D,
  type Scene3DEvaluatedPose,
  type Vec3,
} from "../src/index.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");

function approx(actual: number, expected: number, label: string, eps = 1e-4): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${label}: expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`);
}

function approxVec(actual: ArrayLike<number>, expected: ArrayLike<number>, label: string, eps = 1e-4): void {
  for (let i = 0; i < expected.length; i++) approx(actual[i]!, expected[i]!, `${label}[${i}]`, eps);
}

function rigDoc(): Document {
  return loadDocument(fs.readFileSync(path.join(ROOT, "fixtures/scene3d/characterRig.bba.json"), "utf8"));
}

function rigScene(doc = rigDoc()): Scene3D {
  return prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
}

/** A minimal scene3d document around `scene3d` fields, for validation and math tests. */
function sceneDoc(scene3d: Record<string, unknown>, timelines: Record<string, unknown> = {}): Record<string, unknown> {
  return { bba: 0, name: "rigTest", fps: 60, params: {}, targets: { transition: {} }, timelines, scene3d };
}

function issuesOf(scene3d: Record<string, unknown>, timelines: Record<string, unknown> = {}): string[] {
  return checkDocument(sceneDoc(scene3d, timelines)).issues.map((i) => `${i.path}: ${i.message}`);
}

test("characterRig fixture is valid", () => {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/scene3d/characterRig.bba.json"), "utf8"));
  assert.deepEqual(checkDocument(raw).issues, []);
});

test("rig validation names the broken field", () => {
  const leg = {
    name: "thigh",
    type: "joint",
    children: [{ name: "shin", type: "joint", position: [0, -0.5, 0], children: [{ name: "ctrlInside", type: "group" }] }],
  };
  const issues = issuesOf({
    nodes: [
      leg,
      { name: "ctrl", type: "group" },
      { name: "slab", type: "box", skin: { joints: ["thigh"] } },
      { name: "skinMesh", type: "mesh", vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]], skin: { joints: ["thigh", "nope"], weights: [[1, 0]], influences: 7 } },
      { name: "bone", type: "joint", length: [1], materials: [] },
      { name: "ball", type: "sphere", length: 1 },
    ],
    constraints: [
      { type: "ik", chain: ["shin", "thigh"], target: "ctrl" },
      { type: "ik", chain: ["thigh", "shin"], target: "ctrlInside" },
      { type: "ik", chain: ["thigh"], target: "ctrl" },
      { type: "pin", node: "ctrl", axes: "xw" },
      { type: "springFollow", node: "ghost", mode: "wobble" },
    ],
    layers: [
      { name: "upper", mask: ["thigh", "missing"], timeline: "nope", mode: "blend" },
      { name: "upper", mask: [] },
    ],
  });
  const has = (fragment: string) => assert.ok(issues.some((i) => i.includes(fragment)), `expected an issue containing ${JSON.stringify(fragment)} in:\n${issues.join("\n")}`);
  has("nodes[2].skin: skin needs a surface that bends");
  has('No node named "nope"');
  has("skin.weights: Must have 3 rows");
  has("skin.influences: Must be a whole number from 1 to 4");
  has("nodes[4].length: Must be a number or expression");
  has("nodes[5].length: length is only for joint nodes");
  has('"thigh" must be a descendant of "shin"');
  has("can't sit inside the chain it moves");
  has("constraints[2].chain: Needs exactly two node names");
  has('constraints[3].axes: Must name world axes');
  has('constraints[4].node: No node named "ghost"');
  has('constraints[4].mode: Must be "rotate" or "translate"');
  has('layers[0].mask: No node named "missing"');
  has('layers[0].timeline: No timeline named "nope"');
  has('layers[0].mode: Must be "override" or "additive"');
  has('layers[1].name: Duplicate layer name "upper"');
  has("layers[1].mask: Needs a non-empty list of node names");
});

test("a joint can't skin the surface that contains it", () => {
  const issues = issuesOf({
    nodes: [{ name: "torso", type: "sphere", skin: { joints: ["spine"] }, children: [{ name: "spine", type: "joint" }] }],
  });
  assert.ok(issues.some((i) => i.includes(`"spine" can't drive the skin of "torso"`)), issues.join("\n"));
});

test("pivot: rotation and scale turn about the pivot, and renderers get the matching translation", () => {
  const doc = loadDocument(JSON.stringify(sceneDoc({
    nodes: [{ name: "head", type: "sphere", position: [1, 2, 3], pivot: [0, -0.5, 0], rotation: [0, 0, Math.PI / 2], scale: [2, 2, 2] }],
  })));
  const scene = prepareScene3D(doc.scene3d!, {});
  const node = scene.nodeMap.head!;
  const m = scene3DLocalMatrix(node, node.base);
  // The pivot point (local [0, -0.5, 0]) stays at position + pivot whatever the rotation and scale.
  const px = m[0]! * 0 + m[4]! * -0.5 + m[12]!;
  const py = m[1]! * 0 + m[5]! * -0.5 + m[13]!;
  approx(px, 1, "pivot.x");
  approx(py, 1.5, "pivot.y");
  // Rz(90°)·S(2) maps local +Y to world -X, so the origin (0.5 above the pivot) lands 1 unit toward -X of it.
  approxVec(scene3DPivotTranslation(node, node.base), [0, 1.5, 3], "pivotTranslation");
  // No pivot: the plain translation.
  const plain = prepareScene3D(loadDocument(JSON.stringify(sceneDoc({ nodes: [{ name: "b", type: "sphere", position: [1, 2, 3], rotation: [0.3, 0, 0] }] }))).scene3d!, {});
  approxVec(scene3DPivotTranslation(plain.nodeMap.b!, plain.nodeMap.b!.base), [1, 2, 3], "noPivot");
});

test("characterRig matches its expected bind heads, weights, solves, skins, layers and springs", () => {
  const doc = rigDoc();
  const scene = rigScene(doc);
  const expected = JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/scene3d/characterRig.expected.json"), "utf8"));

  const bind = scene3DBindMatrices(scene);
  for (const [name, head] of Object.entries<Vec3>(expected.bindHeads)) {
    approxVec(scene3DNodeHead(scene.nodeMap[name]!, bind.get(name)!), head, `bindHeads.${name}`);
  }

  for (const [name, exp] of Object.entries<any>(expected.autoWeights)) {
    const node = scene.nodeMap[name]!;
    const { skin: _skin, ...bare } = node;
    const rest = evaluateScene3DNodeMeshes(scene, bare, { nodes: {}, cameraPosition: [0, 0, 0], cameraLookAt: [0, 0, 0], cameraFov: 30 }, false)[0]!;
    assert.equal(rest.positions.length / 3, exp.vertices, `${name} vertex count`);
    const w = scene3DSkinWeights(scene, node, 0, rest.positions);
    for (const s of exp.samples) {
      const joints = Array.from(w.joints.slice(s.vertex * w.k, s.vertex * w.k + w.k), (j) => node.skin!.joints[j]);
      assert.deepEqual(joints, s.joints, `${name}[${s.vertex}] joints`);
      approxVec(w.weights.slice(s.vertex * w.k, s.vertex * w.k + w.k), s.weights, `${name}[${s.vertex}] weights`);
    }
  }

  const dance = prepareTimeline(doc, "dance");
  const talk = prepareTimeline(doc, "talk");
  const toCrouch = prepareTimeline(doc, "toCrouch");
  const upper = scene.layers[0]!;
  const standRest = evaluateScene3DState(scene, "stand");
  const crouchRest = evaluateScene3DState(scene, "crouch");
  const poseFor = (p: any): Scene3DEvaluatedPose => {
    if (p.label === "standRest") return standRest;
    if (p.label === "crouchRest") return crouchRest;
    if (p.transitionFrame !== undefined) return evaluateScene3DTransitionToPose(scene, standRest, crouchRest, sampleTimeline(toCrouch, p.transitionFrame));
    const base = evaluateScene3DIdleFrame(scene, standRest, sampleTimeline(dance, p.danceFrame));
    if (!p.layer) return base;
    const layer = p.mode ? { ...upper, mode: p.mode } : upper;
    return applyScene3DLayer(scene, standRest, base, layer, sampleTimeline(talk, p.talkFrame), p.weight ?? upper.weight);
  };
  for (const p of expected.poses) {
    const solved = solveScene3DRig(scene, poseFor(p));
    const worlds = scene3DWorldMatrices(scene, solved.nodes);
    for (const [name, exp] of Object.entries<any>(p.nodes)) {
      const t = solved.nodes[name]!;
      approxVec([t.translateX, t.translateY, t.translateZ], exp.translate, `${p.label}.${name}.translate`);
      approxVec([t.rotateX, t.rotateY, t.rotateZ], exp.rotate, `${p.label}.${name}.rotate`);
      approxVec(scene3DNodeHead(scene.nodeMap[name]!, worlds.get(name)!), exp.head, `${p.label}.${name}.head`);
      approxVec(worlds.get(name)!.subarray(12, 15), exp.origin, `${p.label}.${name}.origin`);
    }
    for (const [name, samples] of Object.entries<any[]>(p.skinned)) {
      const mesh = evaluateScene3DNodeMeshes(scene, scene.nodeMap[name]!, solved)[0]!;
      for (const s of samples) {
        approxVec(mesh.positions.slice(s.vertex * 3, s.vertex * 3 + 3), s.position, `${p.label}.${name}[${s.vertex}].position`);
        approxVec(mesh.normals.slice(s.vertex * 3, s.vertex * 3 + 3), s.normal, `${p.label}.${name}[${s.vertex}].normal`);
      }
    }
  }

  const state = new Scene3DRigState();
  for (const f of expected.spring.frames) {
    const pose = evaluateScene3DState(scene, "stand");
    pose.nodes.bodyCtrl!.translateX += f.bodyCtrlX;
    const solved = solveScene3DRig(scene, pose, { state, dt: f.frame === 0 ? 0 : expected.spring.dt });
    const ear = solved.nodes.earL!;
    approxVec([ear.rotateX, ear.rotateY, ear.rotateZ], f.earLRotate, `spring@${f.frame}`);
    assert.equal(state.settled, f.settled, `spring@${f.frame}.settled`);
  }
});

test("characterRig.expected.json is up to date with the reference", async () => {
  const { buildCharacterRigExpected } = await import("../../tools/bba/scene3d-rig-fixture.js");
  const file = path.join(ROOT, "fixtures/scene3d/characterRig.expected.json");
  const current = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(buildCharacterRigExpected(rigDoc(), { doc: current.doc }), current, "run `npm run bba -- fixtures` to rewrite it");
});

test("two-bone IK reaches a target in range and points straight at one out of range", () => {
  const scene = rigScene();
  const pose = evaluateScene3DState(scene, "crouch");
  pose.nodes.footLCtrl!.translateX = -0.4;
  pose.nodes.footLCtrl!.translateZ = 0.2;
  const solved = solveScene3DRig(scene, pose);
  const worlds = scene3DWorldMatrices(scene, solved.nodes);
  const foot = scene3DNodeHead(scene.nodeMap.footL!, worlds.get("footL")!);
  const target = scene3DNodeHead(scene.nodeMap.footLCtrl!, worlds.get("footLCtrl")!);
  approxVec(foot, target, "foot reaches target", 1e-4);
  // Bone lengths are preserved.
  const hip = scene3DNodeHead(scene.nodeMap.thighL!, worlds.get("thighL")!);
  const knee = scene3DNodeHead(scene.nodeMap.shinL!, worlds.get("shinL")!);
  approx(Math.hypot(knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]), 0.45, "thigh length");
  approx(Math.hypot(foot[0] - knee[0], foot[1] - knee[1], foot[2] - knee[2]), 0.45, "shin length");
  // The knee bends toward the pole (+Z).
  assert.ok(knee[2] > hip[2] && knee[2] > foot[2] - 0.2, `knee should bend toward +Z, got ${knee}`);

  // Out of reach: the leg straightens toward the target.
  const far = evaluateScene3DState(scene, "stand");
  far.nodes.footLCtrl!.translateY = -3;
  const farSolved = solveScene3DRig(scene, far);
  const fw = scene3DWorldMatrices(scene, farSolved.nodes);
  const fFoot = scene3DNodeHead(scene.nodeMap.footL!, fw.get("footL")!);
  const fHip = scene3DNodeHead(scene.nodeMap.thighL!, fw.get("thighL")!);
  approx(Math.hypot(fFoot[0] - fHip[0], fFoot[1] - fHip[1], fFoot[2] - fHip[2]), 0.9, "full reach", 1e-3);
  assert.ok(fFoot[1] < fHip[1] - 0.89, "leg points straight down at the far target");
});

test("pin keeps a node's world position while its parent moves, plus its own animated offset", () => {
  const scene = rigScene();
  const pose = evaluateScene3DState(scene, "stand");
  pose.nodes.bodyCtrl!.translateX = 0.4;
  pose.nodes.bodyCtrl!.translateY = -0.2;
  const solved = solveScene3DRig(scene, pose);
  const w = scene3DWorldMatrices(scene, solved.nodes);
  approxVec(scene3DNodeHead(scene.nodeMap.footRCtrl!, w.get("footRCtrl")!), [0.18, 0.05, 0], "pinned");

  const step = evaluateScene3DState(scene, "stand");
  step.nodes.bodyCtrl!.translateX = 0.4;
  step.nodes.footRCtrl!.translateY += 0.1;
  const stepped = solveScene3DRig(scene, step);
  const sw = scene3DWorldMatrices(scene, stepped.nodes);
  approxVec(scene3DNodeHead(scene.nodeMap.footRCtrl!, sw.get("footRCtrl")!), [0.18, 0.15, 0], "pinned + own lift");
  // A solved pose isn't solved twice.
  assert.equal(solveScene3DRig(scene, stepped), stepped);
});

test("skinning leaves the bind pose in place and bends with its joints", () => {
  const scene = rigScene();
  const leg = scene.nodeMap.legL!;
  const { skin: _skin, ...bare } = leg;
  const restPose = { nodes: {}, cameraPosition: [0, 0, 5] as Vec3, cameraLookAt: [0, 0, 0] as Vec3, cameraFov: 30 };
  const unskinned = evaluateScene3DNodeMeshes(scene, bare, restPose, false)[0]!;
  const atBind = evaluateScene3DNodeMeshes(scene, leg, restPose)[0]!;
  approxVec(atBind.positions, unskinned.positions, "bind positions", 1e-9);

  // Rotate the knee 90° about X: the lowest vertices swing forward (+Z), the hip ring stays.
  const pose = evaluateScene3DState(scene, "stand");
  pose.nodes.shinL!.rotateX = -Math.PI / 2;
  const bent = evaluateScene3DNodeMeshes(scene, leg, pose)[0]!;
  const n = bent.positions.length / 3;
  let lowest = 0;
  for (let i = 0; i < n; i++) if (unskinned.positions[i * 3 + 1]! < unskinned.positions[lowest * 3 + 1]!) lowest = i;
  approx(bent.positions[lowest * 3 + 1]!, 0.5, "foot end rises to knee height", 0.09);
  assert.ok(bent.positions[lowest * 3 + 2]! > 0.35, `foot end swings forward, got z=${bent.positions[lowest * 3 + 2]}`);
  let highest = 0;
  for (let i = 0; i < n; i++) if (unskinned.positions[i * 3 + 1]! > unskinned.positions[highest * 3 + 1]!) highest = i;
  approxVec(bent.positions.slice(highest * 3, highest * 3 + 3), unskinned.positions.slice(highest * 3, highest * 3 + 3), "hip ring stays", 1e-6);
  // Normals stay unit length.
  for (let i = 0; i < n; i += 7) approx(Math.hypot(bent.normals[i * 3]!, bent.normals[i * 3 + 1]!, bent.normals[i * 3 + 2]!), 1, `normal ${i}`, 1e-9);
});

test("a skinned surface ignores its own transform and follows its joints (glTF semantics)", () => {
  const scene = rigScene();
  const pose = evaluateScene3DState(scene, "stand");
  const before = evaluateScene3DNodeMeshes(scene, scene.nodeMap.legL!, solveScene3DRig(scene, pose))[0]!;
  const worldsBefore = scene3DWorldMatrices(scene, pose.nodes);
  const moved = evaluateScene3DState(scene, "stand");
  moved.nodes.legL!.translateX = 2;
  const solvedMoved = solveScene3DRig(scene, moved);
  const after = evaluateScene3DNodeMeshes(scene, scene.nodeMap.legL!, solvedMoved)[0]!;
  const worldsAfter = scene3DWorldMatrices(scene, solvedMoved.nodes);
  const toWorld = (m: Float64Array, p: ArrayLike<number>, i: number) => [
    m[0]! * p[i]! + m[4]! * p[i + 1]! + m[8]! * p[i + 2]! + m[12]!,
    m[1]! * p[i]! + m[5]! * p[i + 1]! + m[9]! * p[i + 2]! + m[13]!,
  ];
  for (let i = 0; i < before.positions.length; i += 30) {
    approxVec(toWorld(worldsAfter.get("legL")!, after.positions, i), toWorld(worldsBefore.get("legL")!, before.positions, i), `vertex ${i / 3}`, 1e-9);
  }
});

test("explicit mesh weights bind each vertex to the joints it lists", () => {
  const doc = loadDocument(JSON.stringify(sceneDoc({
    nodes: [
      { name: "a", type: "joint", children: [{ name: "b", type: "joint", position: [1, 0, 0] }] },
      {
        name: "strip",
        type: "mesh",
        vertices: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [0, 1, 0]],
        faces: [[0, 1, 4, 5], [1, 2, 3, 4]],
        skin: { joints: ["a", "b"], weights: [[1, 0], [0.5, 0.5], [0, 1], [0, 1], [0.5, 0.5], [1, 0]] },
      },
    ],
  })));
  const scene = prepareScene3D(doc.scene3d!, {});
  const pose = evaluateScene3DState(scene, scene.initialState);
  pose.nodes.b!.translateY = 1; // lift joint b by 1
  const mesh = evaluateScene3DNodeMeshes(scene, scene.nodeMap.strip!, pose)[0]!;
  // Flat shading splits vertices; every output vertex keeps its source vertex's weights.
  for (let i = 0; i < mesh.positions.length / 3; i++) {
    const x = mesh.positions[i * 3]!;
    const restY = mesh.positions[i * 3 + 1]! - (x >= 1.999 ? 1 : x >= 0.999 ? 0.5 : 0);
    assert.ok(Math.abs(restY) < 1e-9 || Math.abs(restY - 1) < 1e-9, `vertex ${i} at x=${x} lifted by its weights (rest y ${restY})`);
  }
});

test("springFollow lags behind parent motion, then settles on its goal", () => {
  const scene = rigScene();
  const state = new Scene3DRigState();
  const bind = evaluateScene3DState(scene, "stand");
  solveScene3DRig(scene, bind, { state, dt: 0 });
  let last = 0;
  for (let i = 0; i < 600; i++) {
    const pose = evaluateScene3DState(scene, "stand");
    pose.nodes.bodyCtrl!.translateX = 0.3;
    last = solveScene3DRig(scene, pose, { state, dt: 1 / 60 }).nodes.earL!.rotateZ;
    if (i === 2) assert.ok(last > 0.45, `ear lags opposite the motion early on, got ${last}`);
  }
  approx(last, scene.nodeMap.earL!.base.rotateZ, "settled back to rest rotation", 1e-3);
  assert.equal(state.settled, true);
  // Without state the spring rests on its goal.
  const still = evaluateScene3DState(scene, "stand");
  still.nodes.bodyCtrl!.translateX = 0.3;
  approx(solveScene3DRig(scene, still).nodes.earL!.rotateZ, scene.nodeMap.earL!.base.rotateZ, "stateless");
});

test("springFollow steps in fixed substeps, so frame rate doesn't change the motion", () => {
  const scene = rigScene();
  const run = (fps: number) => {
    const state = new Scene3DRigState();
    solveScene3DRig(scene, evaluateScene3DState(scene, "stand"), { state, dt: 0 });
    let r = 0;
    for (let i = 0; i < fps / 2; i++) {
      const pose = evaluateScene3DState(scene, "stand");
      pose.nodes.bodyCtrl!.translateX = 0.3;
      r = solveScene3DRig(scene, pose, { state, dt: 1 / fps }).nodes.earL!.rotateZ;
    }
    return r;
  };
  approx(run(60), run(120), "60 vs 120 fps after 0.5 s", 1e-9);
  approx(run(60), run(240), "60 vs 240 fps after 0.5 s", 1e-9);
});

test("layers drive only their mask: override replaces, additive adds", () => {
  const doc = rigDoc();
  const scene = rigScene(doc);
  const rest = evaluateScene3DState(scene, "stand");
  const base = evaluateScene3DIdleFrame(scene, rest, sampleTimeline(prepareTimeline(doc, "dance"), 15));
  const talkFrame = sampleTimeline(prepareTimeline(doc, "talk"), 10);
  const layer = scene.layers[0]!;

  const full = applyScene3DLayer(scene, rest, base, layer, talkFrame, 1);
  approx(full.nodes.neck!.rotateY, 0.3, "override neck yaw = talk");
  approx(full.nodes.neck!.rotateX, 0, "override drops the dance's neck nod");
  approx(full.nodes.bodyCtrl!.translateX, base.nodes.bodyCtrl!.translateX, "unmasked body keeps dancing");

  const half = applyScene3DLayer(scene, rest, base, { ...layer, mode: "additive" }, talkFrame, 0.5);
  approx(half.nodes.neck!.rotateY, 0.15, "additive half talk yaw");
  approx(half.nodes.neck!.rotateX, base.nodes.neck!.rotateX, "additive keeps the dance nod");

  assert.equal(applyScene3DLayer(scene, rest, base, layer, talkFrame, 0), base, "weight 0 is a no-op");
});

test("analysis and raycasts see the rig-solved, skinned character", () => {
  const scene = rigScene();
  const pose = evaluateScene3DState(scene, "crouch");
  const analysis = analyzeScene3DPose(scene, pose);
  assert.ok(analysis.nodes.legL!.worldBounds, "legL has bounds");
  // The crouched leg bends forward toward the pole, so its bounds reach in front of the hips.
  assert.ok(analysis.nodes.legL!.worldBounds!.max[2] > 0.25, `crouched knee should bend forward: ${JSON.stringify(analysis.nodes.legL!.worldBounds)}`);
  const hit = raycastScene3D(scene, pose, 0.5, 0.45, 1);
  assert.ok(hit, "a ray through the middle hits the character");
});

test("WebScene3DController plays, fades and stops layers", () => {
  const doc = rigDoc();
  let virtualNow = 1000;
  const rafQueue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const origNow = performance.now;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = nextId++;
    rafQueue.set(id, cb);
    return id;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) => { rafQueue.delete(id); }) as typeof cancelAnimationFrame;
  performance.now = () => virtualNow;
  const clock: Clock = {
    now: () => virtualNow,
    request: (fn) => globalThis.requestAnimationFrame(() => fn()),
    cancel: (id) => globalThis.cancelAnimationFrame(id as number),
  };
  const stepFrame = (dtMs = 1000 / 60) => {
    virtualNow += dtMs;
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb(virtualNow);
  };
  const fakeCanvas = {
    width: 200,
    height: 200,
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;
  try {
    const controller = new WebScene3DController(doc, fakeCanvas, { interactive: false, clock });
    assert.deepEqual(controller.playingLayers.map((l) => l.name), ["upper"], "a layer with a timeline starts playing");
    for (let i = 0; i < 10; i++) stepFrame();
    const shown = controller.presentedPose;
    assert.notEqual(shown.nodes.neck!.rotateY, controller.currentPose.nodes.neck!.rotateY, "the talk layer turns the neck");
    approx(shown.nodes.bodyCtrl!.translateX, controller.currentPose.nodes.bodyCtrl!.translateX, "the body stays on the dance");

    controller.stopLayer("upper", { blendMs: 200 });
    for (let i = 0; i < 6; i++) stepFrame();
    assert.equal(controller.playingLayers.length, 1, "still fading out");
    assert.ok(controller.playingLayers[0]!.weight < 0.75 && controller.playingLayers[0]!.weight > 0, "weight is fading");
    for (let i = 0; i < 12; i++) stepFrame();
    assert.equal(controller.playingLayers.length, 0, "stopped after the fade");
    approx(controller.presentedPose.nodes.neck!.rotateY, controller.currentPose.nodes.neck!.rotateY, "neck back on the base pose");

    assert.equal(controller.playLayer("upper", "dance", { blendMs: 100, weight: 0.5 }), true);
    assert.equal(controller.playLayer("nope"), false);
    controller.setLayerWeight("upper", 1, { blendMs: 0 });
    approx(controller.playingLayers[0]!.weight, 1, "weight set");
    controller.stop();
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancel;
    performance.now = origNow;
  }
});
