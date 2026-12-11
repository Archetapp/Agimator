import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePerfArgs } from "../../tools/bba/scene3d-perf.js";
import { Scene3DFrameProfiler } from "../src/scene3d-profiler.js";

test("perf arguments default to a 60-frame benchmark on all platforms", () => {
  assert.deepEqual(parsePerfArgs(["bear.agim"]), {
    doc: "bear.agim", frames: 60, width: 1200, height: 1000, platform: "all",
  });
});

test("perf accepts state, dimensions, frame count, platform and baseline", () => {
  assert.deepEqual(parsePerfArgs([
    "bear.agim", "--state", "dancing", "--size", "800x600", "--frames", "12",
    "--platform", "ios", "--against", "origin/main",
  ]), {
    doc: "bear.agim", state: "dancing", frames: 12, width: 800, height: 600,
    platform: "ios", against: "origin/main",
  });
});

test("perf rejects invalid and ambiguous arguments", () => {
  const invalid = [
    [], ["--frames", "10"], ["bear.agim", "--frames", "0"], ["bear.agim", "--frames", "1.5"],
    ["bear.agim", "--size", "12x0"], ["bear.agim", "--size", "99999x100"],
    ["bear.agim", "--platform", "linux"], ["bear.agim", "--state", "--frames"],
    ["bear.agim", "--unknown", "a"], ["bear.agim", "--state", "a", "--state", "b"],
  ];
  for (const args of invalid) assert.throws(() => parsePerfArgs(args), JSON.stringify(args));
});

test("inactive profiler skips clock reads and frame allocation", () => {
  const profiler = new Scene3DFrameProfiler(2, () => { throw new Error("Clock read while inactive"); });
  profiler.begin("rig solve");
  profiler.count("meshes rebuilt");
  profiler.end();
  profiler.endFrame();
  assert.deepEqual(profiler.samples(), []);
});

test("profiler keeps exclusive times and copies the most recent frames in order", () => {
  let now = 0;
  const profiler = new Scene3DFrameProfiler(2, () => now);
  for (let frame = 1; frame <= 3; frame++) {
    profiler.beginFrame();
    profiler.begin("dynamic meshes");
    now += frame;
    profiler.begin("skinning");
    now += 10;
    profiler.end();
    now += 1;
    profiler.end();
    profiler.count("meshes rebuilt", frame);
    profiler.endFrame();
  }
  const samples = profiler.samples();
  assert.deepEqual(samples, [
    { phases: { "dynamic meshes": 3, skinning: 10, total: 13 }, counters: { "meshes rebuilt": 2 } },
    { phases: { "dynamic meshes": 4, skinning: 10, total: 14 }, counters: { "meshes rebuilt": 3 } },
  ]);
  samples[0]!.counters["meshes rebuilt"] = 0;
  assert.equal(profiler.samples()[0]!.counters["meshes rebuilt"], 2);
});
