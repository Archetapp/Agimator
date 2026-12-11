import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  analyzeScene3DMotion,
  evaluateScene3DIdleFrame,
  evaluateScene3DState,
  loadDocument,
  prepareScene3D,
  prepareTimeline,
  sampleTimeline,
  type Document,
  type Scene3D,
  type Scene3DMotionSample,
} from "../src/index.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");

function sceneDoc(scene3d: Record<string, unknown>, timelines: Record<string, unknown> = {}): Document {
  return loadDocument(JSON.stringify({ bba: 0, name: "rigDiagnostics", fps: 60, params: {}, targets: { transition: {} }, timelines, scene3d }));
}

function sceneOf(doc: Document): Scene3D {
  return prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
}

/** The state's rest pose, then 25 frames across its looping timeline, the way `inspect_scene3d` samples a state. */
function stateSamples(doc: Document, scene: Scene3D, state: string, timeline: string): Scene3DMotionSample[] {
  const rest = evaluateScene3DState(scene, state);
  const clip = prepareTimeline(doc, timeline);
  const samples: Scene3DMotionSample[] = [{ label: state, pose: rest }];
  for (let i = 0; i <= 24; i++) {
    const frame = (i * clip.duration) / 24;
    samples.push({ label: `${timeline}@${frame}`, sequence: timeline, pose: evaluateScene3DIdleFrame(scene, rest, sampleTimeline(clip, frame)) });
  }
  return samples;
}

const codes = (diagnostics: { code: string; node?: string }[], code: string) =>
  diagnostics.filter((d) => d.code === code).map((d) => d.node).sort();

/** A puppet with no rig: feet and head are plain children of a body that sways and whose head turns. */
function puppet(opts: { headPivot?: number[]; eye?: number[] } = {}): Document {
  const head: Record<string, unknown> = {
    name: "head",
    type: "sphere",
    radius: 0.3,
    position: [0, 0.8, 0],
    children: [{ name: "eye", type: "sphere", radius: 0.05, position: opts.eye ?? [0.1, 0.05, 0.27] }],
  };
  if (opts.headPivot) {
    // Keep the sphere where it was: move the origin down to the pivot and the pivot back up.
    head.position = [0, 0.8 + opts.headPivot[1]!, 0];
    head.pivot = opts.headPivot;
    (head.children as Record<string, unknown>[])[0]!.position = [0.1, 0.05 - opts.headPivot[1]!, 0.27];
  }
  return sceneDoc(
    {
      initialState: "stand",
      states: { stand: { timeline: "sway" } },
      nodes: [
        {
          name: "body",
          type: "box",
          width: 0.6,
          height: 1,
          depth: 0.4,
          position: [0, 1, 0],
          children: [
            { name: "footL", type: "box", width: 0.2, height: 0.1, depth: 0.3, position: [-0.15, -0.55, 0] },
            { name: "footR", type: "box", width: 0.2, height: 0.1, depth: 0.3, position: [0.15, -0.55, 0] },
            head,
          ],
        },
      ],
    },
    {
      sway: {
        duration: 60,
        tracks: [
          { target: "body", prop: "translateX", keys: [[0, 0, "easeInOut"], [15, 0.15, "easeInOut"], [45, -0.15, "easeInOut"], [60, 0]] },
          { target: "head", prop: "rotateY", keys: [[0, 0, "easeInOut"], [30, 0.5, "easeInOut"], [60, 0]] },
        ],
      },
    },
  );
}

test("feet carried by a swaying body slide; a turning head pivots about its center", () => {
  const doc = puppet();
  const scene = sceneOf(doc);
  const diagnostics = analyzeScene3DMotion(scene, stateSamples(doc, scene, "stand", "sway"));
  assert.deepEqual(codes(diagnostics, "foot_sliding"), ["footL", "footR"]);
  const slide = diagnostics.find((d) => d.code === "foot_sliding")!;
  assert.equal(slide.severity, "warning");
  assert.match(slide.message, /slides 0\.15 units/);
  assert.deepEqual(codes(diagnostics, "pivot_at_center"), ["head"]);
  assert.match(diagnostics.find((d) => d.code === "pivot_at_center")!.message, /pivot/);
  assert.deepEqual(codes(diagnostics, "floating_feature"), []);
});

test("a head pivot at the neck clears pivot_at_center", () => {
  const doc = puppet({ headPivot: [0, -0.3, 0] });
  const scene = sceneOf(doc);
  const diagnostics = analyzeScene3DMotion(scene, stateSamples(doc, scene, "stand", "sway"));
  assert.deepEqual(codes(diagnostics, "pivot_at_center"), []);
  assert.deepEqual(codes(diagnostics, "floating_feature"), []);
});

test("an eye far off the head is a floating_feature", () => {
  const doc = puppet({ eye: [0, 0, 1.5] });
  const scene = sceneOf(doc);
  const diagnostics = analyzeScene3DMotion(scene, [{ label: "stand", pose: evaluateScene3DState(scene, "stand") }]);
  assert.deepEqual(codes(diagnostics, "floating_feature"), ["eye"]);
});

test("a single rest pose never reports foot_sliding", () => {
  const doc = puppet();
  const scene = sceneOf(doc);
  const diagnostics = analyzeScene3DMotion(scene, [{ label: "stand", pose: evaluateScene3DState(scene, "stand") }]);
  assert.deepEqual(codes(diagnostics, "foot_sliding"), []);
  assert.deepEqual(analyzeScene3DMotion(scene, []), []);
});

test("characterRig's planted feet (pin + two-bone ik) don't slide through the dance; without the rig they do", () => {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/scene3d/characterRig.bba.json"), "utf8"));
  const doc = loadDocument(JSON.stringify(raw));
  const scene = sceneOf(doc);
  assert.deepEqual(analyzeScene3DMotion(scene, stateSamples(doc, scene, "stand", "dance")), []);

  // Same character with the legs' ik and pin removed: the skinned legs follow the swaying hips.
  raw.scene3d.constraints = raw.scene3d.constraints.filter((c: { type: string }) => c.type === "springFollow");
  const loose = loadDocument(JSON.stringify(raw));
  const looseScene = sceneOf(loose);
  assert.deepEqual(codes(analyzeScene3DMotion(looseScene, stateSamples(loose, looseScene, "stand", "dance")), "foot_sliding"), ["legL", "legR"]);
});
