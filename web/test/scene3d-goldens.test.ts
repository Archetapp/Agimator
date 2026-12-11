import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { compileGlsl } from "../../tools/bba/glsl-eval.js";
import { readShaderSources, shaderConstants, withShaderConstants } from "../../tools/bba/gen-shaders.js";
import { GOLDEN_PLATFORMS, compareGoldens, loadGolden } from "../../tools/bba/scene3d-goldens-compare.js";
import { readGoldenList } from "../../tools/bba/scene3d-goldens.js";
import { sweepCombinations } from "../../tools/bba/scene3d-sweep.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");

// Cross-runtime render parity (spec/scene3d.md §4.2). The web render is the reference (spec/format.md); a
// native runtime must stay within these limits of it. Natives are compared with each other more loosely, since
// each carries its own small error relative to the web. ΔE 2.3 is about one just-noticeable difference.
const LIMITS = {
  vsWeb: { mean: 1.0, bad: 0.015 },
  native: { mean: 1.5, bad: 0.03 },
};

test("every Scene3D golden scene has a render for every runtime", () => {
  for (const scene of Object.keys(readGoldenList(ROOT).scenes)) {
    for (const platform of GOLDEN_PLATFORMS) {
      assert.ok(loadGolden(ROOT, scene, platform), `missing fixtures/scene3d/goldens/${scene}.${platform}.png`);
    }
  }
});

test("Scene3D runtime goldens match the web render (npm run scene3d:goldens:compare)", () => {
  const pairs = compareGoldens(ROOT);
  assert.ok(pairs.length > 0, "no golden pairs found");
  for (const { scene, a, b, diff } of pairs) {
    const limit = a === "web" || b === "web" ? LIMITS.vsWeb : LIMITS.native;
    const label = `${scene} ${a} vs ${b}`;
    assert.ok(diff.meanDeltaE <= limit.mean, `${label}: mean ΔE ${diff.meanDeltaE.toFixed(2)} > ${limit.mean}`);
    assert.ok(
      diff.badFraction <= limit.bad,
      `${label}: ${(diff.badFraction * 100).toFixed(2)}% of pixels over ΔE 10 (limit ${(limit.bad * 100).toFixed(1)}%)`,
    );
  }
});

test("glsl-eval runs portable GLSL with structs, constants, overrides and a trace", () => {
  const src = `
const float GAIN = 2.0;
struct Pair {
  vec3 a;
  float b;
};
vec3 scaled(Pair p) {
  vec3 acc = vec3(0.0);
  acc += p.a * GAIN;
  acc += vec3(p.b);
  return acc;
}
`;
  const lib = compileGlsl([src]);
  assert.deepEqual(lib.call("scaled", [{ a: [1, 2, 3], b: 0.5 }]).value, [2.5, 4.5, 6.5]);
  const traced = compileGlsl([src], {}, { GAIN: 3 }).call("scaled", [{ a: [1, 0, 0], b: 0 }], { trace: true });
  assert.deepEqual(traced.value, [3, 0, 0]);
  const acc = traced.trace?.entries.filter((e) => e.kind === "acc") ?? [];
  assert.equal(acc.length, 2);
  assert.deepEqual(acc[0]!.delta, [3, 0, 0]);
  assert.throws(() => compileGlsl([src], {}, { NOPE: 1 }), /no const named NOPE/);
});

test("glsl-eval evaluates the canonical shading library's color transforms", () => {
  const { library } = readShaderSources(ROOT);
  const lib = compileGlsl([library], { bbaTexLod: () => [0, 0, 0, 0] });
  const close = (got: unknown, want: number[], label: string) => {
    (got as number[]).forEach((v, i) => assert.ok(Math.abs(v - want[i]!) < 1e-5, `${label}[${i}]: ${v} vs ${want[i]}`));
  };
  close(lib.call("bbaSrgbToLinear", [[0, 0.5, 1]]).value, [0, 0.214041, 1], "srgbToLinear");
  close(lib.call("bbaLinearToSrgb", [lib.call("bbaSrgbToLinear", [[0.2, 0.6, 0.9]]).value]).value, [0.2, 0.6, 0.9], "roundtrip");
  close(lib.call("bbaToneMap", [[0, 0, 0]]).value, [0, 0, 0], "toneMap(0)");
  const bright = lib.call("bbaToneMap", [[40, 40, 40]]).value as number[];
  assert.ok(bright.every((v) => v <= 1 && v > 0.95), `toneMap(40) stays below 1: ${bright}`);
});

test("shader tunables can be swept: constants, overrides and their combinations", () => {
  const src = readShaderSources(ROOT);
  const names = shaderConstants(src.library).map((c) => c.name);
  for (const name of ["BBA_EXPOSURE", "BBA_TONE_MAP", "BBA_ENV_STRENGTH", "BBA_SPECULAR_GAIN"]) {
    assert.ok(names.includes(name), `scene3d-shading.glsl defines ${name}`);
  }
  const swapped = withShaderConstants(src, { BBA_EXPOSURE: 2.25 });
  assert.match(swapped.library, /^const float BBA_EXPOSURE = 2\.25;/m);
  assert.throws(() => withShaderConstants(src, { BBA_NOT_A_CONSTANT: 1 }));

  assert.deepEqual(sweepCombinations([]), [{}]);
  assert.deepEqual(
    sweepCombinations([
      { name: "A", values: [1, 2] },
      { name: "B", values: [0.5, 0.75, 1] },
    ]),
    [
      { A: 1, B: 0.5 },
      { A: 1, B: 0.75 },
      { A: 1, B: 1 },
      { A: 2, B: 0.5 },
      { A: 2, B: 0.75 },
      { A: 2, B: 1 },
    ],
  );
});
