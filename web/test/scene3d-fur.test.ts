// Fur motion (spec/scene3d.md §4.1, Fur motion): the web simulation is the reference. BBA_UPDATE_FIXTURES=1
// rewrites fixtures/scene3d/furMotion.expected.json from it; the Swift and Kotlin ports replay the same inputs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildScene3DFurGroom,
  buildScene3DFurStrands,
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  loadDocument,
  prepareScene3D,
  scene3dFurColliders,
  Scene3DFurDynamics,
  scene3dFurHash,
  scene3dFurShellCount,
  scene3dNodeWorldMatrices,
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

/** The groom fixture's scene: a furry body and one of each collider shape cutting into it or near it. */
const GROOM_DOCUMENT = {
  bba: 0,
  name: "furGroom",
  fps: 60,
  params: {},
  timelines: {},
  scene3d: {
    camera: { fov: 30, position: [0, 0, 5], lookAt: [0, 0, 0] },
    lights: [],
    materials: { fur: { fur: 0.1, furComb: 0.6 }, plain: { color: "#888888" } },
    nodes: [
      {
        name: "rig",
        type: "group",
        rotation: [0, "20deg", 0],
        children: [
          { name: "body", type: "sphere", radius: 0.5, segments: 10, scale: [1, 1.2, 1], materials: ["fur"] },
          { name: "head", type: "sphere", radius: 0.35, position: [0, 0.72, 0.05], materials: ["fur"] },
          { name: "patch", type: "sphere", radius: 0.5, position: [0, -0.05, 0.38], scale: [0.6, 0.8, 0.25], materials: ["plain"] },
          { name: "block", type: "box", width: 0.3, height: 0.3, depth: 0.3, position: [0.55, 0, 0], rotation: [0, 0, "30deg"], materials: ["plain"] },
          { name: "post", type: "cylinder", radius: 0.1, height: 0.6, position: [-0.5, -0.3, 0], rotation: [0, 0, "40deg"], materials: ["plain"] },
          { name: "ring", type: "torus", radius: 0.3, tubeRadius: 0.07, position: [0, -0.62, 0], materials: ["plain"] },
          { name: "blob", type: "waveSphere", radiusXY: 0.2, radiusZ: 0.15, position: [0, 0.2, -0.55], materials: ["plain"] },
        ],
      },
    ],
  },
};

/** The groom, colliders and outline strands of `node` in `document`'s starting pose (the groom fixture). */
function groomCase(document: Record<string, unknown>, node: string, seam: number, strandDensity: number, comb: number) {
  const doc = loadDocument(JSON.stringify(document));
  const scene = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  const pose = evaluateScene3DState(scene, scene.initialState);
  const worlds = scene3dNodeWorldMatrices(scene, pose);
  const colliders = scene3dFurColliders(scene.nodes, worlds);
  const find = (nodes: typeof scene.nodes): (typeof scene.nodes)[number] | undefined => {
    for (const n of nodes) {
      if (n.name === node) return n;
      const hit = find(n.children);
      if (hit) return hit;
    }
    return undefined;
  };
  const target = find(scene.nodes)!;
  const mesh = evaluateScene3DNodeMeshes(scene, target, pose)[0]!;
  const groom = buildScene3DFurGroom(mesh.positions, mesh.normals, worlds.get(node)!, colliders, node, seam, comb);
  const strands = buildScene3DFurStrands(mesh.positions, mesh.normals, mesh.uvs, new Float32Array(0), mesh.indices, strandDensity, groom);
  return {
    colliders: colliders.map((c) => ({ node: c.node, kind: c.kind, scale: round([...c.scale]), size: round([...c.size]), inverse: round([...c.inverse]) })),
    groom: round([...groom]),
    strands: {
      count: strands.count,
      positions: round([...strands.positions]),
      normals: round([...strands.normals]),
      strand: round([...strands.strand]),
      groom: round([...strands.groom]),
      indices: [...strands.indices],
    },
  };
}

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
  groom: {
    /** A scene with one furry sphere ("body") and every collider shape around it. */
    document: Record<string, unknown>;
    node: string;
    seam: number;
    /** furComb for buildScene3DFurGroom: strands are walked along their combed direction. */
    comb: number;
    /** density for buildScene3DFurStrands over the body's mesh with its groom. */
    strandDensity: number;
    expected: {
      colliders: Array<{ node: string; kind: string; scale: number[]; size: number[]; inverse: number[] }>;
      groom: number[];
      strands: { count: number; positions: number[]; normals: number[]; strand: number[]; groom: number[]; indices: number[] };
    };
  };
  hashes: Array<{ a: number; b: number; value: number }>;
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
  const groom = groomCase(GROOM_DOCUMENT, "body", 0.12, 14, 0.6);
  return {
    description:
      "Fur motion reference (spec/scene3d.md §4.1, Fur motion): Scene3DFurDynamics.motion replayed over each case's frames (time, column-major world matrix) for node \"node\" with the material and wind given; Swift and Kotlin ports must match every frame's uniforms within 1e-4. Also the groom (scene3dNodeWorldMatrices in the starting pose, scene3dFurColliders, buildScene3DFurGroom for node \"body\" with the seam and comb given) and outline strands (buildScene3DFurStrands over body's mesh and groom) of groom.document within 1e-4, scene3dFurHash samples exactly, and scene3dFurShellCount samples. Regenerate with BBA_UPDATE_FIXTURES=1 npm test.",
    material: MATERIAL,
    wind: WIND,
    cases,
    groom: { document: GROOM_DOCUMENT, node: "body", seam: 0.12, comb: 0.6, strandDensity: 14, expected: groom },
    hashes: [[0, 0], [1, 0], [0, 1], [7, 3], [123456, 789], [2147483647, 5], [42, 4095]].map(([a, b]) => ({ a: a!, b: b!, value: scene3dFurHash(a!, b!) })),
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
  const g = groomCase(fx.groom.document, fx.groom.node, fx.groom.seam, fx.groom.strandDensity, fx.groom.comb);
  const near = (got: number[], want: number[], what: string) => {
    assert.equal(got.length, want.length, `${what} length`);
    got.forEach((v, i) => assert.ok(Math.abs(v - want[i]!) <= 1e-4, `${what}[${i}]: ${v} vs ${want[i]}`));
  };
  assert.deepEqual(g.colliders.map((c) => [c.node, c.kind]), fx.groom.expected.colliders.map((c) => [c.node, c.kind]));
  g.colliders.forEach((c, i) => {
    const want = fx.groom.expected.colliders[i]!;
    near(c.scale, want.scale, `colliders[${i}].scale`);
    near(c.size, want.size, `colliders[${i}].size`);
    near(c.inverse, want.inverse, `colliders[${i}].inverse`);
  });
  near(g.groom, fx.groom.expected.groom, "groom");
  assert.equal(g.strands.count, fx.groom.expected.strands.count);
  assert.deepEqual(g.strands.indices, fx.groom.expected.strands.indices);
  for (const key of ["positions", "normals", "strand", "groom"] as const) near(g.strands[key], fx.groom.expected.strands[key], `strands.${key}`);
  for (const h of fx.hashes) assert.equal(scene3dFurHash(h.a, h.b), h.value, `hash(${h.a}, ${h.b})`);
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
        materials: {
          m: { fur: 0.05, furStiffness: 0.2, furDamping: 0.6, furFlow: 0.5, furFlowRotation: 1, furClump: 0.8, furComb: 0.7, furSeam: 2, furCurl: 0.9, furStrands: 0 },
          d: { fur: 0.05 },
        },
        nodes: [{ name: "ball", type: "sphere", radius: 1, materials: ["m"] }],
      },
    }),
  );
  const scene = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  assert.deepEqual(scene.wind, { direction: [0, 0, 1], strength: 0.4, gust: 0.5 });
  const m = scene.materials.m!;
  assert.deepEqual([m.furStiffness, m.furDamping, m.furFlow, m.furFlowRotation, m.furClump], [0.2, 0.6, 0.5, 1, 0.8]);
  assert.deepEqual([m.furComb, m.furSeam, m.furCurl, m.furStrands], [0.7, 2, 0.9, 0]);
  const d = scene.materials.d!;
  assert.deepEqual([d.furComb, d.furSeam, d.furCurl, d.furStrands], [0, 1, 0.25, 0.5]);
  assert.throws(() =>
    loadDocument(JSON.stringify({ bba: 0, name: "bad", fps: 60, params: {}, timelines: {}, scene3d: { wind: { strength: -1 }, nodes: [] } })),
  );
});
