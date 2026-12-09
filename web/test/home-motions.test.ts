import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadDocument, prepareTimeline, sampleTimeline } from "../src/index.js";

for (const name of ["launchPulse", "videoLevelGrow"]) {
  test(`${name} starts contracted and settles at the live content's size`, () => {
    const doc = loadDocument(readFileSync(`animations/${name}.bba.json`, "utf8"));
    const timeline = prepareTimeline(doc, "show");
    const initial = sampleTimeline(timeline, 0).content!;
    const final = sampleTimeline(timeline, timeline.duration).content!;
    assert.ok(Number(initial.scale) > 0 && Number(initial.scale) < 1);
    assert.equal(final.scale, 1);
    if (name === "launchPulse") {
      assert.equal(initial.opacity, 0);
      assert.equal(final.opacity, 1);
    }
    for (let frame = 0; frame <= timeline.duration; frame++) {
      const values = sampleTimeline(timeline, frame).content!;
      assert.ok(Number.isFinite(values.scale));
    }
  });
}

test("video dismissal finishes transparent after 320 ms", () => {
  const doc = loadDocument(readFileSync("animations/videoLevelGrow.bba.json", "utf8"));
  const timeline = prepareTimeline(doc, "hide", { params: { toOpacity: 0 } });
  assert.equal(timeline.duration / timeline.fps, 0.32);
  assert.equal(sampleTimeline(timeline, 0).content!.opacity, 1);
  assert.equal(sampleTimeline(timeline, timeline.duration).content!.opacity, 0);
});

test("video morph preserves a supplied source frame and can reverse an interrupted entrance", () => {
  const doc = loadDocument(readFileSync("animations/videoLevelGrow.bba.json", "utf8"));
  const source = { fromScale: 0.215, fromX: 44, fromY: -120, fromRadius: 195, fromOpacity: 1,
    toScale: 1, toX: 0, toY: 0, toRadius: 488, toOpacity: 1 };
  const show = prepareTimeline(doc, "show", { params: source });
  assert.equal(show.duration / show.fps, 0.42);
  const first = sampleTimeline(show, 0).content!;
  assert.equal(first.translateX, 44);
  assert.equal(first.translateY, -120);
  assert.equal(first["x-maskRadius"], 195);
  const mid = sampleTimeline(show, show.duration / 3).content!;
  const hide = prepareTimeline(doc, "hide", { params: {
    fromScale: Number(mid.scale), fromX: Number(mid.translateX), fromY: Number(mid.translateY),
    fromRadius: Number(mid["x-maskRadius"]), fromOpacity: Number(mid.opacity),
    toScale: source.fromScale, toX: source.fromX, toY: source.fromY, toRadius: source.fromRadius, toOpacity: 0,
  } });
  assert.deepEqual(sampleTimeline(hide, 0).content, mid);
  const last = sampleTimeline(hide, hide.duration).content!;
  assert.equal(last.scale, source.fromScale);
  assert.equal(last.translateX, source.fromX);
  assert.equal(last.translateY, source.fromY);
  assert.equal(last["x-maskRadius"], source.fromRadius);
  assert.equal(last.opacity, 0);
});
