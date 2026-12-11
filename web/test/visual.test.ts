import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { CHROME } from "../../tools/bba/render-frame.js";
import { decodePng, encodePng, type RgbaImage } from "../../tools/bba/png.js";
import { REGRESSION, closeVisualRenderer, compareImages, readPng, readVisualSuite, renderVisualCase } from "../../tools/bba/visual.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const UPDATE = process.env.UPDATE_VISUAL === "1";
const skip = !existsSync(CHROME) && "Chrome not found";
const suite = readVisualSuite(ROOT);
const renders = new Map<string, RgbaImage>();

after(closeVisualRenderer);

async function rendered(name: string): Promise<RgbaImage> {
  const cached = renders.get(name);
  if (cached) return cached;
  const item = suite.cases.find((entry) => entry.name === name);
  assert.ok(item, `no visual case ${name}`);
  const image = decodePng(await renderVisualCase(ROOT, suite, item));
  renders.set(name, image);
  return image;
}

/** Pixels within `tolerance` of `color` (straight RGB, 0 to 1) and at least half covered. */
function mask(image: RgbaImage, color: number[], tolerance = 40, region?: [number, number, number, number]): Uint8Array {
  const out = new Uint8Array(image.width * image.height);
  const [x0, y0, x1, y1] = region ?? [0, 0, image.width, image.height];
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const o = (y * image.width + x) * 4;
      if (image.data[o + 3]! < 128) continue;
      const close = [0, 1, 2].every((c) => Math.abs(image.data[o + c]! - color[c]! * 255) <= tolerance);
      if (close) out[y * image.width + x] = 1;
    }
  }
  return out;
}

/** Connected blobs (4-neighbour) in a mask, ignoring specks under `minimum` pixels. */
function blobs(image: RgbaImage, bits: Uint8Array, minimum = 40): number[] {
  const seen = new Uint8Array(bits.length);
  const sizes: number[] = [];
  for (let start = 0; start < bits.length; start += 1) {
    if (!bits[start] || seen[start]) continue;
    let size = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const at = stack.pop()!;
      size += 1;
      const x = at % image.width;
      for (const next of [at - 1, at + 1, at - image.width, at + image.width]) {
        if (next < 0 || next >= bits.length || seen[next] || !bits[next]) continue;
        if ((next === at - 1 && x === 0) || (next === at + 1 && x === image.width - 1)) continue;
        seen[next] = 1;
        stack.push(next);
      }
    }
    if (size >= minimum) sizes.push(size);
  }
  return sizes;
}

const count = (bits: Uint8Array) => bits.reduce((sum, bit) => sum + bit, 0);

for (const item of suite.cases) {
  test(`visual golden: ${item.name} matches fixtures/visual/web`, { skip }, async () => {
    const image = await rendered(item.name);
    const golden = join(ROOT, "fixtures/visual/web", `${item.name}.png`);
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
      writeFileSync(join(out, `${item.name}.actual.png`), encodePng(image));
      writeFileSync(join(out, `${item.name}.diff.png`), encodePng(diff.map));
    }
    assert.ok(ok, `${item.name}: ${JSON.stringify({ ...diff, map: undefined })}; see build/visual-diff`);
  });
}

const ink = suite.colors["visual.ink"]!;
const accent = suite.colors["visual.accent"]!;
const scale = suite.scale;
// The island group's band of the gooLab render (its left 220pt of 300; the accent blob sits in the last 72pt).
const islandRegion = (image: RgbaImage): [number, number, number, number] => [0, 0, Math.round(220 * scale), image.height];

test("goo pixels: two drops stay apart, a bridge joins them as one, and blendRadius 0 is a hard union (#20)", { skip }, async () => {
  const apart = await rendered("goo-apart");
  const bridging = await rendered("goo-bridging");
  const merged = await rendered("goo-merged");
  const hard = await rendered("goo-hard-union");
  assert.equal(apart.width, 300 * scale);
  assert.equal(apart.height, 96 * scale);
  assert.equal(blobs(apart, mask(apart, ink, 40, islandRegion(apart))).length, 2, "apart: pill and drop are separate");
  assert.equal(blobs(bridging, mask(bridging, ink, 40, islandRegion(bridging))).length, 1, "bridging: one liquid silhouette");
  assert.equal(blobs(merged, mask(merged, ink, 40, islandRegion(merged))).length, 1);
  const mergedArea = count(mask(merged, ink, 40, islandRegion(merged)));
  const hardArea = count(mask(hard, ink, 40, islandRegion(hard)));
  assert.ok(mergedArea > hardArea * 1.02, `smooth-min fills the neck: merged ${mergedArea} vs hard ${hardArea}`);
  // The accent blob (three shapes, one rotated) is one silhouette.
  assert.equal(blobs(apart, mask(apart, accent)).length, 1, "accent blob merges");
});

test("trim pixels: the ring draws 35% of its circumference, and sliding the offset moves it without changing its length (#20)", { skip }, async () => {
  const rest = await rendered("trim-rest");
  const slid = await rendered("trim-slid");
  // Ring: 64pt ellipse at x 12…76, stroke 8 centered → covers an annulus of radius 28…36.
  const ringRegion: [number, number, number, number] = [0, 0, Math.round(84 * scale), rest.height];
  const restRing = count(mask(rest, accent, 40, ringRegion));
  const slidRing = count(mask(slid, accent, 40, ringRegion));
  const annulus = Math.PI * (36 * 36 - 28 * 28) * scale * scale;
  const capArea = Math.PI * 4 * 4 * scale * scale;
  const expected = annulus * 0.35 + capArea;
  assert.ok(Math.abs(restRing - expected) / expected < 0.08, `ring covers ${restRing}px, expected ≈${expected.toFixed(0)}`);
  assert.ok(Math.abs(slidRing - restRing) / restRing < 0.03, "sliding keeps the stroke's length");
  // The ring at rest starts at 0.9 of the way round (trimStart 0.1 + offset 0.8): it must cross 12 o'clock.
  const top = (Math.round((12 + 32) * scale)) + Math.round((12 + 32 - 32) * scale) * rest.width;
  assert.ok(mask(rest, accent)[top + Math.round(1 * scale) * rest.width] === 1, "rest ring covers 12 o'clock");
  const squiggleRegion: [number, number, number, number] = [Math.round(90 * scale), 0, Math.round(165 * scale), rest.height];
  assert.equal(blobs(rest, mask(rest, ink, 40, squiggleRegion)).length, 2, "an offset window on an open path wraps into two pieces");
});
