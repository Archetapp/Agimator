import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  evaluateCustomMesh,
  evaluateExtrudeShapes,
  evaluateLatheMesh,
  evaluateSubdividedPlaneMesh,
  evaluateTorusMesh,
  evaluateTubeMesh,
  evaluateWaveSphereMesh,
  loadDocument,
  prepareScene3D,
  scene3dLightUniforms,
} from "../src/index.js";
import {
  buildBoxSubMeshes,
  buildCylinderSubMeshes,
  buildPlaneSubMeshes,
  buildRoundedBoardSubMeshes,
  buildSphereSubMeshes,
} from "../src/scene3d-web.js";
import {
  SHADER_OUTPUTS,
  buildShaders,
  readShaderSources,
  renderKotlinShaders,
  renderSwiftShaders,
  renderTsShaders,
} from "../../tools/bba/gen-shaders.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");

test("generated Scene3D shader copies match spec/shaders (run `npm run shaders`)", () => {
  const built = buildShaders(readShaderSources(ROOT));
  const outputs: Array<[string, string]> = [
    [SHADER_OUTPUTS.ts, renderTsShaders(built)],
    [SHADER_OUTPUTS.kotlin, renderKotlinShaders(built)],
    [SHADER_OUTPUTS.swift, renderSwiftShaders(built)],
  ];
  for (const [file, want] of outputs) {
    assert.equal(fs.readFileSync(path.join(ROOT, file), "utf8"), want, file);
  }
});

interface PackedLights {
  ambient: number[];
  directions: number[];
  colors: number[];
}

function assertPacked(actual: ReturnType<typeof scene3dLightUniforms>, expected: PackedLights, label: string): void {
  const pairs: Array<[string, Float32Array, number[]]> = [
    ["ambient", actual.ambient, expected.ambient],
    ["directions", actual.dirs, expected.directions],
    ["colors", actual.colors, expected.colors],
  ];
  for (const [name, got, want] of pairs) {
    assert.equal(got.length, want.length, `${label}.${name} length`);
    want.forEach((w, i) => {
      assert.ok(Math.abs(got[i]! - w) <= 1e-4, `${label}.${name}[${i}]: expected ${w}, got ${got[i]}`);
    });
  }
}

const LIGHT_PACKING_FILE = path.join(ROOT, "fixtures/scene3d/lightPacking.expected.json");

function fixtureLights(name: string): ReturnType<typeof scene3dLightUniforms> {
  const doc = loadDocument(fs.readFileSync(path.join(ROOT, `fixtures/scene3d/${name}.bba.json`), "utf8"));
  const scene = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  return scene3dLightUniforms(scene.lights);
}

function packedJson(p: ReturnType<typeof scene3dLightUniforms>): PackedLights {
  const round = (a: Float32Array): number[] => Array.from(a, (v) => Number(v.toFixed(6)));
  return { ambient: round(p.ambient), directions: round(p.dirs), colors: round(p.colors) };
}

// The web packer is the reference (spec/format.md: web is the gold standard). BBA_UPDATE_FIXTURES=1 rewrites the
// fixture from it; Swift and Kotlin then check the same file.
test("scene3d light packing matches fixtures/scene3d/lightPacking.expected.json", () => {
  const expected = JSON.parse(fs.readFileSync(LIGHT_PACKING_FILE, "utf8")) as {
    description: string;
    fixtures: Record<string, PackedLights>;
    noLights: PackedLights;
  };
  if (process.env.BBA_UPDATE_FIXTURES === "1") {
    for (const name of Object.keys(expected.fixtures)) expected.fixtures[name] = packedJson(fixtureLights(name));
    expected.noLights = packedJson(scene3dLightUniforms([]));
    fs.writeFileSync(LIGHT_PACKING_FILE, `${JSON.stringify(expected, null, 2)}\n`);
  }
  for (const [name, want] of Object.entries(expected.fixtures)) {
    assertPacked(fixtureLights(name), want, name);
  }
  assertPacked(scene3dLightUniforms([]), expected.noLights, "noLights");
});

interface WindingMesh {
  positions: ArrayLike<number>;
  normals: ArrayLike<number>;
  indices: ArrayLike<number>;
}

/** Triangles whose geometric normal points against their vertex normals (clockwise around the outward side). */
function clockwiseTriangles(m: WindingMesh): number {
  const P = m.positions, N = m.normals, I = m.indices;
  let bad = 0;
  for (let k = 0; k + 2 < I.length; k += 3) {
    const a = I[k]! * 3, b = I[k + 1]! * 3, c = I[k + 2]! * 3;
    const e1 = [P[b]! - P[a]!, P[b + 1]! - P[a + 1]!, P[b + 2]! - P[a + 2]!];
    const e2 = [P[c]! - P[a]!, P[c + 1]! - P[a + 1]!, P[c + 2]! - P[a + 2]!];
    const g = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    if (Math.hypot(g[0]!, g[1]!, g[2]!) < 1e-12) continue;
    let d = 0;
    for (let i = 0; i < 3; i++) d += g[i]! * (N[a + i]! + N[b + i]! + N[c + i]!);
    if (d <= 0) bad++;
  }
  return bad;
}

// The shader flips N on back faces (gl_FrontFacing) and glass culls back faces, so a clockwise primitive
// renders with inverted normals: Fresnel pegs at 1 and the surface washes out to the environment color.
test("every scene3d mesh builder winds triangles counter-clockwise around outward normals", () => {
  const wave = { lobes: 6, amplitude: 0.05, phase: 0.3, secondaryLobes: 3, secondaryAmplitude: 0.02, secondaryPhase: 0 };
  const square = [{ outer: [[0, 0], [1, 0], [1, 1], [0, 1]] as Array<[number, number]>, holes: [] }];
  const meshes: Array<[string, WindingMesh[]]> = [
    ["box", buildBoxSubMeshes(1, 0.8, 0.6)],
    ["box chamfered", buildBoxSubMeshes(1, 0.8, 0.6, 0.08)],
    ["roundedBoard", buildRoundedBoardSubMeshes(1, 1.4, 0.1, 0.05, 0.08, 0.01)],
    ["plane", buildPlaneSubMeshes(1, 1)],
    ["cylinder", buildCylinderSubMeshes(0.5, 1, 24)],
    ["cylinder chamfered", buildCylinderSubMeshes(0.5, 1, 24, 0.05)],
    ["cylinder flat", buildCylinderSubMeshes(0.5, 1, 24, 0, true)],
    ["sphere", buildSphereSubMeshes(1, 24)],
    ["sphere flat", buildSphereSubMeshes(1, 24, true)],
    ["waveSphere", [evaluateWaveSphereMesh(1, 0.9, wave, 32, 16)]],
    ["waveSphere flat", [evaluateWaveSphereMesh(1, 0.9, wave, 32, 16, true)]],
    ["torus", [evaluateTorusMesh(1, 0.3, 24, 12)]],
    ["lathe", [evaluateLatheMesh([[0, -0.5], [0.4, -0.4], [0.5, 0], [0.3, 0.5], [0, 0.6]], 24)]],
    ["extrude", evaluateExtrudeShapes(square, 0.3, 0.03)],
    ["extrude flipY", evaluateExtrudeShapes(square, 0.3, 0.03, false, undefined, false, true)],
    ["tube", [evaluateTubeMesh([[0, 0, 0], [1, 0.5, 0], [2, 0, 0.5]], 0.1, 16, 8)]],
    ["tube closed", [evaluateTubeMesh([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], 0.1, 16, 8, true)]],
    ["subdividedPlane", [evaluateSubdividedPlaneMesh(1, 1, 4, 4)]],
    ["mesh", [evaluateCustomMesh([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], false)]],
  ];
  for (const [label, subs] of meshes) {
    subs.forEach((m, i) => {
      assert.ok(m.indices.length > 0, `${label}[${i}] is empty`);
      assert.equal(clockwiseTriangles(m), 0, `${label}[${i}] has clockwise triangles`);
    });
  }
});
