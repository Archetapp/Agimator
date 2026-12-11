import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  analyzeScene3DMotion,
  checkDocument,
  evaluateMorphedTubeMesh,
  evaluateScene3DIdleFrame,
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  evaluateTubeMesh,
  loadDocument,
  morphScene3DTubePath,
  prepareScene3D,
  prepareTimeline,
  sampleTimeline,
  scene3DWorldMatrices,
  type Document,
  type Scene3D,
  type Scene3DMotionSample,
  type Vec3,
} from "../src/index.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const FIXTURE = path.join(ROOT, "fixtures/scene3d/faceRig.bba.json");

const rawFixture = () => JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as Record<string, any>;
const docOf = (raw: Record<string, unknown>): Document => loadDocument(JSON.stringify(raw));
const sceneOf = (doc: Document): Scene3D => prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });

function issuesOf(mutate: (raw: Record<string, any>) => void): string[] {
  const raw = rawFixture();
  mutate(raw);
  return checkDocument(raw).issues.map((i) => `${i.path}: ${i.message}`);
}

/** Finds a node in the fixture's raw node tree by name. */
function rawNode(raw: Record<string, any>, name: string): Record<string, any> {
  const walk = (list: Record<string, any>[]): Record<string, any> | undefined => {
    for (const n of list) {
      if (n.name === name) return n;
      const hit = walk(n.children ?? []);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(raw.scene3d.nodes)!;
}

/** Rest pose of `state`, then 13 frames across the `talk` timeline, the way `inspect_scene3d` samples a clip. */
function talkSamples(doc: Document, scene: Scene3D, state = "closed"): Scene3DMotionSample[] {
  const rest = evaluateScene3DState(scene, state);
  const clip = prepareTimeline(doc, "talk");
  const samples: Scene3DMotionSample[] = [{ label: state, pose: rest }];
  for (let i = 0; i <= 12; i++) {
    const frame = (i * clip.duration) / 12;
    samples.push({ label: `talk@${frame}`, sequence: "talk", pose: evaluateScene3DIdleFrame(scene, rest, sampleTimeline(clip, frame)) });
  }
  return samples;
}

test("faceRig fixture is valid", () => {
  assert.deepEqual(checkDocument(rawFixture()).issues, []);
});

test("tube morphTargets need one [x, y, z] per path point", () => {
  assert.ok(
    issuesOf((raw) => { rawNode(raw, "lipLine").morphTargets.open.pop(); }).some((m) => m.includes("morphTargets.open: Must have 6 [x, y, z] points matching path")),
  );
  assert.ok(
    issuesOf((raw) => { rawNode(raw, "stitch").morphTargets.pucker = [[0, 1], [0, 2], [0, 3]]; }).some((m) => m.includes("Must have 3 [x, y, z] points")),
  );
  assert.ok(issuesOf((raw) => { rawNode(raw, "stitch").morphTargets = { Bad: [[0, 0, 0], [0, 0, 0], [0, 0, 0]] }; }).some((m) => m.includes("must be camelCase")));
});

test("attachTo must name another node outside the part", () => {
  assert.ok(issuesOf((raw) => { rawNode(raw, "mouthHole").attachTo = "nope"; }).some((m) => m.endsWith('attachTo: No node named "nope"')));
  assert.ok(issuesOf((raw) => { rawNode(raw, "mouthHole").attachTo = "mouthHole"; }).some((m) => m.includes("can't attach to")));
  assert.ok(issuesOf((raw) => { rawNode(raw, "head").attachTo = "lipLine"; }).some((m) => m.includes('"head" can\'t attach to "lipLine", which it contains')));
  // Its own parent is fine: the target is the parent's other geometry.
  assert.deepEqual(issuesOf((raw) => { rawNode(raw, "lipLine").attachTo = "head"; }), []);
  assert.ok(issuesOf((raw) => { rawNode(raw, "lipLine").attachTo = 3; }).some((m) => m.endsWith("attachTo: Must be a node name")));
});

test("a tube morph moves its control points, then rebuilds the spline", () => {
  const path: Vec3[] = [[0, 0, 0], [1, 0, 0], [2, 0, 0]];
  const targets = { up: [[0, 1, 0], [1, 1, 0], [2, 1, 0]] as Vec3[], bend: [[0, 0, 0], [1, 2, 0], [2, 0, 0]] as Vec3[] };
  assert.deepEqual(morphScene3DTubePath(path, targets, { up: 0.5, bend: 0.25 }), [[0, 0.5, 0], [1, 1, 0], [2, 0.5, 0]]);
  assert.deepEqual(morphScene3DTubePath(path, targets, {}), path);
  assert.deepEqual(morphScene3DTubePath(path, undefined, { up: 1 }), path);
  // A target of the wrong length is ignored, as on mesh and lathe.
  assert.deepEqual(morphScene3DTubePath(path, { up: [[0, 1, 0]] }, { up: 1 }), path);

  const morphed = evaluateMorphedTubeMesh(path, targets, { up: 1 }, 0.1, 12, 6);
  const moved = evaluateTubeMesh([[0, 1, 0], [1, 1, 0], [2, 1, 0]], 0.1, 12, 6);
  assert.deepEqual(morphed.positions, moved.positions);
  assert.deepEqual(morphed.indices, moved.indices);
});

test("states drive tube morph weights and the evaluated mesh follows", () => {
  const scene = sceneOf(docOf(rawFixture()));
  const lip = scene.nodeMap.lipLine!;
  const closed = evaluateScene3DState(scene, "closed");
  const open = evaluateScene3DState(scene, "open");
  assert.deepEqual(closed.nodes.lipLine!.morphWeights, { open: 0, smile: 0 });
  assert.deepEqual(open.nodes.lipLine!.morphWeights, { open: 1, smile: 0.25 });
  // morphWeights on the node are the resting weights.
  assert.deepEqual(closed.nodes.stitch!.morphWeights, { pucker: 0.25 });

  const height = (pose: typeof closed) => {
    const m = evaluateScene3DNodeMeshes(scene, lip, pose, false)[0]!;
    let lo = Infinity, hi = -Infinity;
    for (let i = 1; i < m.positions.length; i += 3) {
      lo = Math.min(lo, m.positions[i]!);
      hi = Math.max(hi, m.positions[i]!);
    }
    return hi - lo;
  };
  assert.ok(height(open) > height(closed) + 0.08, "the open mouth is taller than the closed one");
});

test("a conformed tube stays on the muzzle at every weight", () => {
  const scene = sceneOf(docOf(rawFixture()));
  const lip = scene.nodeMap.lipLine!;
  for (const state of ["closed", "half", "open"]) {
    const pose = evaluateScene3DState(scene, state);
    const world = scene3DWorldMatrices(scene, pose.nodes).get("lipLine")!;
    const center: Vec3 = [0, 1, 0];
    const m = evaluateScene3DNodeMeshes(scene, lip, pose)[0]!;
    for (let i = 0; i < m.positions.length; i += 3) {
      const x = m.positions[i]!, y = m.positions[i + 1]!, z = m.positions[i + 2]!;
      const wx = world[0]! * x + world[4]! * y + world[8]! * z + world[12]! - center[0];
      const wy = world[1]! * x + world[5]! * y + world[9]! * z + world[13]! - center[1];
      const wz = world[2]! * x + world[6]! * y + world[10]! * z + world[14]! - center[2];
      const r = Math.hypot(wx, wy, wz);
      // Path z = tubeRadius (0.012) plus conformOffset (0.004): every ring vertex lifts 0.004..0.028 off the r = 0.35 surface.
      assert.ok(r > 0.35 + 0.002 && r < 0.35 + 0.03, `${state}: vertex ${i / 3} sits ${r - 0.35} off the surface`);
    }
  }
});

test("faceRig.expected.json matches the web reference", async () => {
  const current = JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/scene3d/faceRig.expected.json"), "utf8"));
  const { buildFaceRigExpected } = await import("../../tools/bba/scene3d-face-fixture.js");
  assert.deepEqual(buildFaceRigExpected(docOf(rawFixture()), { doc: current.doc }), current, "run `npm run bba -- fixtures` to rewrite it");
});

const detached = (diagnostics: { code: string; node?: string; message: string }[]) => diagnostics.filter((d) => d.code === "detached_feature");

test("an opening that grows from its lip line is attached", () => {
  const doc = docOf(rawFixture());
  const scene = sceneOf(doc);
  const diagnostics = analyzeScene3DMotion(scene, talkSamples(doc, scene));
  assert.deepEqual(detached(diagnostics), []);
  // attachTo parts aren't double-reported as floating.
  assert.deepEqual(diagnostics.filter((d) => d.code === "floating_feature" && (d.node === "mouthHole" || d.node === "lipLine")), []);
});

test("an opening below its lip line is reported detached, with the worst sample", () => {
  // The #36 teddy: the opening sits under the smile instead of growing from it.
  const raw = rawFixture();
  rawNode(raw, "mouthHole").position = [0, -0.2, 0];
  const doc = docOf(raw);
  const scene = sceneOf(doc);
  const found = detached(analyzeScene3DMotion(scene, talkSamples(doc, scene)));
  assert.equal(found.length, 1);
  assert.equal(found[0]!.node, "mouthHole");
  assert.match(found[0]!.message, /"mouthHole" should stay on "lipLine" \(`attachTo`\) but comes [\d.]+ units off it \(in (closed|talk@\d+)\)/);
  assert.match(found[0]!.message, /morphTargets/);
});

test("a part that only drifts off during a clip is caught in that frame", () => {
  const raw = rawFixture();
  // The opening slides down while it opens; it starts on the lip line.
  raw.timelines.talk.tracks.push({ target: "mouthHole", prop: "translateY", keys: [[0, 0, "easeInOut"], [12, -0.2, "easeInOut"], [24, 0]] });
  const doc = docOf(raw);
  const scene = sceneOf(doc);
  const found = detached(analyzeScene3DMotion(scene, talkSamples(doc, scene)));
  assert.equal(found.length, 1);
  assert.match(found[0]!.message, /\(in talk@1[0-4]\)/);
});

test("hidden or collapsed parts aren't measured", () => {
  const raw = rawFixture();
  rawNode(raw, "mouthHole").position = [0, -0.2, 0];
  rawNode(raw, "mouthHole").scale = [0, 0, 0];
  const doc = docOf(raw);
  const scene = sceneOf(doc);
  assert.deepEqual(detached(analyzeScene3DMotion(scene, talkSamples(doc, scene))), []);
});
