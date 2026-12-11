// Fur motion (spec/scene3d.md §4.1, Fur motion): the web simulation is the reference. BBA_UPDATE_FIXTURES=1
// rewrites fixtures/scene3d/furMotion.expected.json from it; the Swift and Kotlin ports replay the same inputs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildScene3DFurFins,
  loadDocument,
  prepareScene3D,
  Scene3DFurDynamics,
  scene3dFurShellCount,
  type Scene3DFurMotionMaterial,
  type Scene3DWind,
} from "../src/index.js";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const FIXTURE = path.join(ROOT, "fixtures/scene3d/furMotion.expected.json");

/** Column-major TRS (rotation order Y then X, like a turntable with a tilt). */
function trs(tx: number, ty: number, tz: number, rx: number, ry: number, s: number): number[] {
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry);
  // R = Ry · Rx
  const r = [
    [cy, sy * sx, sy * cx],
    [0, cx, -sx],
    [-sy, cy * sx, cy * cx],
  ];
  return [
    r[0]![0]! * s, r[1]![0]! * s, r[2]![0]! * s, 0,
    r[0]![1]! * s, r[1]![1]! * s, r[2]![1]! * s, 0,
    r[0]![2]! * s, r[1]![2]! * s, r[2]![2]! * s, 0,
    tx, ty, tz, 1,
  ];
}

/** A scripted node path: a dash right, a stop, a spin, a stop, then a pause longer than maxGap. */
function scriptedFrames(hz: number, gapAt = -1): Array<{ time: number; world: number[] }> {
  const frames: Array<{ time: number; world: number[] }> = [];
  const n = Math.round(1.6 * hz);
  for (let i = 0; i <= n; i++) {
    let time = i / hz;
    if (gapAt >= 0 && time > gapAt) time += 0.5;
    const t = i / hz;
    const dash = Math.min(1, t / 0.3);
    const x = -1 + 2 * dash * dash * (3 - 2 * dash);
    const spinT = Math.min(Math.max(t - 0.6, 0), 0.4);
    const ry = 7 * spinT;
    frames.push({ time, world: trs(x, 0.1 * Math.sin(3 * t), 0, 0.3, ry, 1.2) });
  }
  return frames;
}

const MATERIAL: Scene3DFurMotionMaterial = { furStiffness: 0.3, furDamping: 0.25, furFlow: 0.2, furFlowRotation: 0.5 };
const WIND: Scene3DWind = { direction: [1, 0, 0.5], strength: 0.6, gust: 0.5 };

function run(frames: Array<{ time: number; world: number[] }>, wind?: Scene3DWind, reduceMotion = false) {
  const dyn = new Scene3DFurDynamics();
  return frames.map((f) => {
    const u = dyn.motion("node", f.world, MATERIAL, wind, f.time, reduceMotion);
    return { bend: [...u.bend], swirl: [...u.swirl], wind: [...u.wind], active: dyn.active };
  });
}

const round = (v: number[]) => v.map((x) => Number(x.toFixed(7)));

interface FurFixture {
  description: string;
  material: Scene3DFurMotionMaterial;
  wind: Scene3DWind;
  cases: Array<{
    name: string;
    wind: boolean;
    reduceMotion: boolean;
    frames: Array<{ time: number; world: number[] }>;
    expected: Array<{ bend: number[]; swirl: number[]; wind: number[]; active: boolean }>;
  }>;
  fins: {
    positions: number[];
    normals: number[];
    uvs: number[];
    tangents: number[];
    indices: number[];
    expected: { positions: number[]; normals: number[]; fin: number[]; indices: number[] };
  };
  shellCounts: Array<{ pileLength: number; distance: number; fovDeg: number; viewportHeight: number; shells: number }>;
}

function buildFixture(): FurFixture {
  const cases: FurFixture["cases"] = [];
  const add = (name: string, frames: Array<{ time: number; world: number[] }>, wind: boolean, reduceMotion = false) => {
    const roundedFrames = frames.map((f) => ({ time: Number(f.time.toFixed(9)), world: round(f.world) }));
    const expected = run(roundedFrames, wind ? WIND : undefined, reduceMotion).map((e) => ({
      bend: round(e.bend), swirl: round(e.swirl), wind: round(e.wind), active: e.active,
    }));
    cases.push({ name, wind, reduceMotion, frames: roundedFrames, expected });
  };
  add("dashSpin120", scriptedFrames(120), false);
  add("dashSpinWind60", scriptedFrames(60), true);
  add("gapRestart", scriptedFrames(60, 0.4), true);
  add("reduceMotion", scriptedFrames(60).slice(0, 30), true, true);
  // Two triangles sharing an edge: 5 fins.
  const positions = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
  const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  const uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  const tangents = [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0];
  const indices = [0, 1, 2, 0, 2, 3];
  const f = buildScene3DFurFins(positions, normals, uvs, tangents, indices);
  return {
    description:
      "Fur motion reference (spec/scene3d.md §4.1, Fur motion): Scene3DFurDynamics.motion replayed over each case's frames (time, column-major world matrix) for node \"node\" with the material and wind given; Swift and Kotlin ports must match every frame's uniforms within 1e-4. Also buildScene3DFurFins on a two-triangle quad and scene3dFurShellCount samples. Regenerate with BBA_UPDATE_FIXTURES=1 npm test.",
    material: MATERIAL,
    wind: WIND,
    cases,
    fins: {
      positions, normals, uvs, tangents, indices,
      expected: { positions: round([...f.positions]), normals: round([...f.normals]), fin: round([...f.fin]), indices: [...f.indices] },
    },
    shellCounts: [
      [0.06, 4.2, 30, 300],
      [0.07, 5.2, 30, 540],
      [0.16, 3, 30, 500],
      [0.3, 1.5, 40, 1200],
      [0.012, 5.2, 30, 540],
    ].map(([pileLength, distance, fovDeg, viewportHeight]) => ({
      pileLength: pileLength!, distance: distance!, fovDeg: fovDeg!, viewportHeight: viewportHeight!,
      shells: scene3dFurShellCount(pileLength!, distance!, fovDeg!, viewportHeight!),
    })),
  };
}

test("fur motion matches fixtures/scene3d/furMotion.expected.json", () => {
  if (process.env.BBA_UPDATE_FIXTURES === "1" || !fs.existsSync(FIXTURE)) {
    fs.writeFileSync(FIXTURE, `${JSON.stringify(buildFixture(), null, 1)}\n`);
  }
  const fx = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as FurFixture;
  for (const c of fx.cases) {
    const got = run(c.frames, c.wind ? fx.wind : undefined, c.reduceMotion);
    got.forEach((g, i) => {
      const want = c.expected[i]!;
      for (const key of ["bend", "swirl", "wind"] as const) {
        g[key].forEach((v, k) => assert.ok(Math.abs(v - want[key][k]!) <= 1e-4, `${c.name}[${i}].${key}[${k}]: ${v} vs ${want[key][k]}`));
      }
      assert.equal(g.active, want.active, `${c.name}[${i}].active`);
    });
  }
  const f = buildScene3DFurFins(fx.fins.positions, fx.fins.normals, fx.fins.uvs, fx.fins.tangents, fx.fins.indices);
  assert.deepEqual([...f.indices], fx.fins.expected.indices);
  assert.deepEqual(round([...f.fin]), fx.fins.expected.fin);
  assert.deepEqual(round([...f.positions]), fx.fins.expected.positions);
  for (const s of fx.shellCounts) assert.equal(scene3dFurShellCount(s.pileLength, s.distance, s.fovDeg, s.viewportHeight), s.shells);
});

test("fur motion is the same at any frame rate", () => {
  const sample = (hz: number) => {
    const frames = scriptedFrames(hz);
    const out = run(frames);
    // The state at t = 0.4 s (just after the dash stops) and t = 0.9 s (mid spin).
    const at = (sec: number) => out[Math.round(sec * hz)]!;
    return [at(0.4), at(0.9)];
  };
  const ref = sample(240);
  for (const hz of [60, 120, 144]) {
    sample(hz).forEach((s, i) => {
      for (const key of ["bend", "swirl"] as const) {
        s[key].slice(0, 3).forEach((v, k) => {
          assert.ok(Math.abs(v - ref[i]![key][k]!) < 0.06, `${hz} Hz ${key}[${k}] at sample ${i}: ${v} vs ${ref[i]![key][k]}`);
        });
      }
    });
  }
});

test("fur swings on after the node stops, then settles", () => {
  const frames = scriptedFrames(60).slice(0, 25); // the dash ends at 0.3 s
  for (let i = 1; i <= 240; i++) frames.push({ time: 0.4 + i / 60, world: frames[frames.length - 1]!.world });
  const out = run(frames);
  const stop = out[19]!;
  const rest = out[out.length - 1]!;
  // Moving right, the coat trails left (−x in the node's frame, which is turned 0 around Y at the dash).
  assert.ok(out[10]!.bend[0]! < -0.3, `trails while moving: ${out[10]!.bend[0]}`);
  assert.notDeepEqual(stop.bend, rest.bend);
  assert.equal(rest.active, false);
  // At rest only gravity remains: straight down in world space, scaled by (1 − stiffness)².
  const g = 0.9 * 0.7 * 0.7;
  const down = Math.hypot(rest.bend[0]!, rest.bend[1]!, rest.bend[2]!);
  assert.ok(Math.abs(down - g) < 1e-3, `rest bend ${down} vs gravity ${g}`);
});

test("scene3d.wind and the fur material fields parse and validate", () => {
  const doc = loadDocument(
    JSON.stringify({
      bba: 0,
      name: "furWind",
      fps: 60,
      params: {},
      timelines: {},
      scene3d: {
        wind: { direction: [0, 0, 1], strength: 0.4 },
        camera: { fov: 30, position: [0, 0, 5], lookAt: [0, 0, 0] },
        lights: [],
        materials: { m: { fur: 0.05, furStiffness: 0.2, furDamping: 0.6, furFlow: 0.5, furFlowRotation: 1, furClump: 0.8 } },
        nodes: [{ name: "ball", type: "sphere", radius: 1, materials: ["m"] }],
      },
    }),
  );
  const scene = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  assert.deepEqual(scene.wind, { direction: [0, 0, 1], strength: 0.4, gust: 0.5 });
  const m = scene.materials.m!;
  assert.deepEqual([m.furStiffness, m.furDamping, m.furFlow, m.furFlowRotation, m.furClump], [0.2, 0.6, 0.5, 1, 0.8]);
  assert.throws(() =>
    loadDocument(JSON.stringify({ bba: 0, name: "bad", fps: 60, params: {}, timelines: {}, scene3d: { wind: { strength: -1 }, nodes: [] } })),
  );
});
