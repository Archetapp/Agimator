import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { CHROME } from "../../tools/bba/render-frame.js";
import { decodePng, encodePng, type RgbaImage } from "../../tools/bba/png.js";
import { REGRESSION, compareImages, readPng } from "../../tools/bba/visual.js";
import { closeScene3DRenderer, readScene3DVisualSuite, renderScene3DCase, runToneMappingProbes, type ToneProbe } from "../../tools/bba/visual-scene3d.js";
import { linearToSrgb, oklabToOklch, srgbToLinear, srgbToOklab } from "../src/color-space.js";
import { ditherOffset, TONE_MAPPINGS, toneMap } from "../src/tone-mapping.js";
import { toneMapCode } from "../src/scene3d-web.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const UPDATE = process.env.UPDATE_VISUAL === "1";
const skip = !existsSync(CHROME) && "Chrome not found";
const suite = readScene3DVisualSuite(ROOT);
const renders = new Map<string, RgbaImage>();

after(closeScene3DRenderer);

async function rendered(name: string): Promise<RgbaImage> {
  const cached = renders.get(name);
  if (cached) return cached;
  const item = suite.cases.find((entry) => entry.name === name);
  assert.ok(item, `no scene3d case ${name}`);
  const image = decodePng(await renderScene3DCase(ROOT, suite, item));
  renders.set(name, image);
  return image;
}

const pixel = (image: RgbaImage, x: number, y: number) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));

/** Mean straight sRGB (0…1) of the opaque pixels in a box. */
function meanColor(image: RgbaImage, [x0, y0, x1, y1]: [number, number, number, number]): [number, number, number] {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = pixel(image, x, y);
      if (p[3]! < 250) continue;
      for (let c = 0; c < 3; c++) sum[c]! += p[c]! / 255;
      n++;
    }
  }
  assert.ok(n > 0, "box has opaque pixels");
  return sum.map((value) => value / n) as [number, number, number];
}

const lch = (rgb: readonly number[]) => oklabToOklch(...srgbToOklab(rgb[0]!, rgb[1]!, rgb[2]!));
const hueGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

for (const item of suite.cases) {
  test(`scene3d visual golden: ${item.name} matches fixtures/visual/web (#21)`, { skip }, async () => {
    const image = await rendered(item.name);
    const golden = join(ROOT, "fixtures/visual/web", `scene3d-${item.name}.png`);
    if (UPDATE || !existsSync(golden)) {
      assert.ok(UPDATE, `missing golden ${golden}; run UPDATE_VISUAL=1 npm test`);
      writeFileSync(golden, encodePng(image));
      return;
    }
    const diff = compareImages(image, readPng(golden));
    const ok = diff.sameSize && diff.differing <= REGRESSION.differing && diff.coverage >= REGRESSION.coverage;
    if (!ok) {
      const out = join(ROOT, "build/visual-diff");
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, `scene3d-${item.name}.actual.png`), encodePng(image));
      writeFileSync(join(out, `scene3d-${item.name}.diff.png`), encodePng(diff.map));
    }
    assert.ok(ok, `${item.name}: ${JSON.stringify({ ...diff, map: undefined })}; see build/visual-diff`);
  });
}

test("GLSL tone mappers, sRGB decode and dither on the GPU match the TypeScript reference within 1 LSB (#21)", { skip }, async () => {
  const inputs: Array<[number, number, number]> = [
    [0, 0, 0], [0.18, 0.18, 0.18], [0.5, 0.3, 0.1], [0.9, 0.2, 0.05], [0.75, 0.75, 0.75], [2, 2, 2], [4, 0.1, 0.1],
    [0.2, 0.4, 8], [16, 16, 16], [0.02, 0.6, 0.3], [1.2, 0.9, 0.3], [0.004, 0.002, 0.001],
  ];
  const probes: ToneProbe[] = [];
  for (const mapping of TONE_MAPPINGS) {
    for (const rgb of inputs) probes.push({ mode: toneMapCode(mapping), rgb, headroom: 1 });
    if (mapping !== "agx") for (const rgb of [[3, 3, 3], [0.5, 0.3, 0.1], [12, 4, 1]] as Array<[number, number, number]>) probes.push({ mode: toneMapCode(mapping), rgb, headroom: 2.5 });
  }
  const ramp = Array.from({ length: 64 }, (_, index) => index / 63);
  const ditherPixels: Array<[number, number]> = Array.from({ length: 40 }, (_, index) => [index * 6 + 1, 2 + (index % 2)]);
  const gpu = await runToneMappingProbes(ROOT, probes, ramp, ditherPixels);
  probes.forEach((probe, index) => {
    const mapping = TONE_MAPPINGS.find((name) => toneMapCode(name) === probe.mode)!;
    const white = Math.max(1, probe.headroom);
    const expected = toneMap(mapping, ...probe.rgb, probe.headroom).map((value) => linearToSrgb(value / white) * 255);
    gpu.tone[index]!.forEach((channel, c) => {
      assert.ok(Math.abs(channel - expected[c]!) <= 1.01, `${mapping} ${probe.rgb} h${probe.headroom} [${c}]: GPU ${channel} vs ${expected[c]!.toFixed(2)}`);
    });
  });
  ramp.forEach((value, index) => assert.ok(Math.abs(gpu.linear[index]! - srgbToLinear(value) * 255) <= 1.01, `srgbToLinear3(${value})`));
  ditherPixels.forEach(([x, y], index) => {
    const expected = (0.5 + ditherOffset(x + 0.5, y + 0.5) * 64) * 255;
    assert.ok(Math.abs(gpu.dither[index]! - expected) <= 1.51, `dither at ${x},${y}: GPU ${gpu.dither[index]} vs ${expected.toFixed(2)}`);
  });
});

// The toneLab ball (brand orange #FA6B36) and cube (navy #1A2D6B), in 480×300 pixels.
const BALL: [number, number, number, number] = [118, 125, 162, 165];
const CUBE: [number, number, number, number] = [330, 135, 360, 165];
const BRAND = [0xfa / 255, 0x6b / 255, 0x36 / 255];
const NAVY = [0x1a / 255, 0x2d / 255, 0x6b / 255];

test("brand fidelity: PBR Neutral keeps the brand hue on the lit ball and cube; the legacy shading and AgX drift (#21)", { skip }, async () => {
  const neutral = await rendered("pbrNeutral");
  const legacy = await rendered("legacy");
  const agx = await rendered("agx");
  const ballNeutral = lch(meanColor(neutral, BALL));
  const ballLegacy = lch(meanColor(legacy, BALL));
  const ballAgx = lch(meanColor(agx, BALL));
  const brand = lch(BRAND);
  assert.ok(hueGap(ballNeutral[2], brand[2]) < 4, `PBR Neutral ball hue ${ballNeutral[2].toFixed(1)}° vs brand ${brand[2].toFixed(1)}°`);
  assert.ok(ballNeutral[1] > brand[1] * 0.85, `PBR Neutral keeps chroma: ${ballNeutral[1].toFixed(3)} vs ${brand[1].toFixed(3)}`);
  assert.ok(hueGap(ballLegacy[2], brand[2]) > 10, `the legacy gamma-space shading shifts the ball's hue (${ballLegacy[2].toFixed(1)}°)`);
  assert.ok(ballAgx[1] < ballNeutral[1] * 0.75, `AgX desaturates the bright ball (${ballAgx[1].toFixed(3)} vs ${ballNeutral[1].toFixed(3)})`);
  const cubeNeutral = lch(meanColor(neutral, CUBE));
  const navy = lch(NAVY);
  assert.ok(hueGap(cubeNeutral[2], navy[2]) < 4, `PBR Neutral cube hue ${cubeNeutral[2].toFixed(1)}° vs navy ${navy[2].toFixed(1)}°`);
  assert.ok(Math.abs(cubeNeutral[0] - navy[0]) < 0.08, `and about its lightness (${cubeNeutral[0].toFixed(3)} vs ${navy[0].toFixed(3)})`);
});

test("every toneMapping draws the whole scene; none clips, and aces2 is darker in the midtones than PBR Neutral (#21)", { skip }, async () => {
  const coverage = (image: RgbaImage) => {
    let n = 0;
    for (let i = 3; i < image.data.length; i += 4) if (image.data[i]! > 128) n++;
    return n / (image.width * image.height);
  };
  const reference = coverage(await rendered("legacy"));
  assert.ok(reference > 0.1);
  for (const name of ["pbrNeutral", "agx", "aces2", "none"]) assert.ok(Math.abs(coverage(await rendered(name)) - reference) < 0.002, name);
  const luminance = (rgb: readonly number[]) => 0.2126 * srgbToLinear(rgb[0]!) + 0.7152 * srgbToLinear(rgb[1]!) + 0.0722 * srgbToLinear(rgb[2]!);
  const cubeNeutral = luminance(meanColor(await rendered("pbrNeutral"), CUBE));
  const cubeAces = luminance(meanColor(await rendered("aces2"), CUBE));
  assert.ok(cubeAces < cubeNeutral, `aces2 midtones ${cubeAces.toFixed(4)} vs pbrNeutral ${cubeNeutral.toFixed(4)}`);
  // `none` clips the lit ball's red channel; PBR Neutral rolls it off below white.
  const ballNone = meanColor(await rendered("none"), BALL);
  assert.ok(ballNone[0] > 0.995, `none clips red (${ballNone[0]})`);
});

test("dither: the dithered render differs from the plain one by at most 1 LSB per channel, across most pixels (#21)", { skip }, async () => {
  const plain = await rendered("pbrNeutral");
  const dithered = await rendered("pbrNeutralDither");
  let changed = 0;
  let opaque = 0;
  let overOne = 0;
  let worst = 0;
  for (let i = 0; i < plain.data.length; i += 4) {
    if (plain.data[i + 3]! < 255 || dithered.data[i + 3]! < 255) continue;
    opaque++;
    let largest = 0;
    for (let c = 0; c < 3; c++) largest = Math.max(largest, Math.abs(plain.data[i + c]! - dithered.data[i + c]!));
    worst = Math.max(worst, largest);
    if (largest > 0) changed++;
    if (largest > 1) overOne++;
  }
  // ±1 LSB per sample; only multisampled edges, which average two faces' samples, may land 2 away.
  assert.ok(worst <= 2, `largest change ${worst} LSB`);
  assert.ok(overOne / opaque < 0.001, `${overOne} pixels moved more than 1 LSB`);
  assert.ok(changed / opaque > 0.25, `dither touches ${((changed / opaque) * 100).toFixed(1)}% of pixels`);
});
