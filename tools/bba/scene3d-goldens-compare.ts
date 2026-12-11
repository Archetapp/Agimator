// Compares the committed Scene3D render goldens across runtimes (fixtures/scene3d/goldens/<name>.<platform>.png)
// and prints ΔE statistics for every pair; with --out <dir> it also writes side-by-side sheets and diff heatmaps.
// `npm run scene3d:goldens:compare -- --out /tmp/parity`. The same pairs are asserted by
// web/test/scene3d-goldens.test.ts.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng, diffImages, encodePng, heatmap, type ImageDiff, type RGBAImage, sideBySide } from "./image-diff.js";
import { readGoldenList } from "./scene3d-goldens.js";

export const GOLDEN_PLATFORMS = ["web", "android", "ios"] as const;
export type GoldenPlatform = (typeof GOLDEN_PLATFORMS)[number];

export interface GoldenPairDiff {
  scene: string;
  a: GoldenPlatform;
  b: GoldenPlatform;
  diff: ImageDiff;
}

export function loadGolden(root: string, scene: string, platform: GoldenPlatform): RGBAImage | null {
  const path = join(root, "fixtures/scene3d/goldens", `${scene}.${platform}.png`);
  return existsSync(path) ? decodePng(readFileSync(path)) : null;
}

export function compareGoldens(root: string): GoldenPairDiff[] {
  const out: GoldenPairDiff[] = [];
  for (const scene of Object.keys(readGoldenList(root).scenes)) {
    for (let i = 0; i < GOLDEN_PLATFORMS.length; i++) {
      for (let j = i + 1; j < GOLDEN_PLATFORMS.length; j++) {
        const a = GOLDEN_PLATFORMS[i]!, b = GOLDEN_PLATFORMS[j]!;
        const ia = loadGolden(root, scene, a), ib = loadGolden(root, scene, b);
        if (ia && ib) out.push({ scene, a, b, diff: diffImages(ia, ib) });
      }
    }
  }
  return out;
}

function main(): void {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const outIdx = process.argv.indexOf("--out");
  const outDir = outIdx > 0 ? process.argv[outIdx + 1] : undefined;
  if (outDir) mkdirSync(outDir, { recursive: true });
  for (const { scene, a, b, diff } of compareGoldens(root)) {
    console.log(
      `${scene.padEnd(14)} ${`${a} vs ${b}`.padEnd(16)} mean ΔE ${diff.meanDeltaE.toFixed(2).padStart(5)}  p99 ${diff.p99DeltaE.toFixed(1).padStart(5)}  >10: ${(diff.badFraction * 100).toFixed(2).padStart(5)}%`,
    );
    if (outDir) {
      const ia = loadGolden(root, scene, a)!;
      writeFileSync(join(outDir, `${scene}.${a}-${b}.diff.png`), encodePng(heatmap(diff, ia.width, ia.height)));
    }
  }
  if (outDir) {
    for (const scene of Object.keys(readGoldenList(root).scenes)) {
      const imgs = GOLDEN_PLATFORMS.map((p) => loadGolden(root, scene, p)).filter((i): i is RGBAImage => !!i);
      writeFileSync(join(outDir, `${scene}.sheet.png`), encodePng(sideBySide(imgs)));
    }
    console.log(`Sheets (${GOLDEN_PLATFORMS.join(" | ")}) and heatmaps in ${outDir}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
