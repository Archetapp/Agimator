// Renders shader variants and scores them against a reference look, in one browser session:
//
//   npm run scene3d:sweep -- --set BBA_EXPOSURE=0.8,1,1.2 [--set NAME=a,b ...] [--scenes orbi,prismGlass]
//                            [--against v1-srgb|current] [--out <dir>] [--list]
//
// Each --set names a `const float` look tunable in spec/shaders/scene3d-shading.glsl (--list prints them); every
// combination of the given values is rendered with the real WebGL2 renderer and compared (CIELAB ΔE, the same metric
// as the cross-platform goldens) with the reference: by default the pre-linear v1-srgb web goldens, or the current
// web goldens. Rows are sorted best first; the unmodified library is always included as "(as is)". --out writes a
// reference | variant sheet per scene and variant.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildShaders, readShaderSources, shaderConstants, withShaderConstants } from "./gen-shaders.js";
import { decodePng, diffImages, encodePng, sideBySide, type RGBAImage } from "./image-diff.js";
import { openScene3DPage, readGoldenList } from "./scene3d-goldens.js";

interface Args {
  set: Array<{ name: string; values: number[] }>;
  scenes: string[] | null;
  against: "v1-srgb" | "current";
  out: string | null;
  list: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { set: [], scenes: null, against: "v1-srgb", out: null, list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--set") {
      const [name, values] = next().split("=");
      const nums = (values ?? "").split(",").map(Number);
      if (!name || nums.some(Number.isNaN)) throw new Error(`--set needs NAME=a,b,c, got ${argv[i]}`);
      args.set.push({ name, values: nums });
    } else if (a === "--scenes") {
      args.scenes = next().split(",");
    } else if (a === "--against") {
      const v = next();
      if (v !== "v1-srgb" && v !== "current") throw new Error("--against is v1-srgb or current");
      args.against = v;
    } else if (a === "--out") {
      args.out = next();
    } else if (a === "--list") {
      args.list = true;
    } else {
      throw new Error(`Unexpected argument ${a}`);
    }
  }
  return args;
}

/** Every combination of the swept values (the cartesian product), as name → value maps. */
export function sweepCombinations(set: Args["set"]): Array<Record<string, number>> {
  return set.reduce<Array<Record<string, number>>>(
    (combos, { name, values }) => combos.flatMap((c) => values.map((v) => ({ ...c, [name]: v }))),
    [{}],
  );
}

async function main(): Promise<void> {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const args = parseArgs(process.argv.slice(2));
  const sources = readShaderSources(root);
  if (args.list || args.set.length === 0) {
    console.log("Look tunables in spec/shaders/scene3d-shading.glsl (sweep with --set NAME=a,b,c):");
    for (const c of shaderConstants(sources.library)) console.log(`  ${c.name.padEnd(24)} ${c.value}`);
    if (args.set.length === 0) return;
  }
  const list = readGoldenList(root);
  const scenes = args.scenes ?? Object.keys(list.scenes);
  const refDir = args.against === "v1-srgb" ? "fixtures/scene3d/goldens/v1-srgb" : "fixtures/scene3d/goldens";
  const refs = new Map<string, RGBAImage>();
  const docs = new Map<string, unknown>();
  for (const scene of scenes) {
    const docPath = list.scenes[scene];
    if (!docPath) throw new Error(`Unknown scene ${scene}; scenes.json has ${Object.keys(list.scenes).join(", ")}`);
    docs.set(scene, JSON.parse(readFileSync(join(root, docPath), "utf8")));
    refs.set(scene, decodePng(readFileSync(join(root, refDir, `${scene}.web.png`))));
  }

  const variants = [{}, ...sweepCombinations(args.set)];
  const label = (v: Record<string, number>) => (Object.keys(v).length === 0 ? "(as is)" : Object.entries(v).map(([k, x]) => `${k}=${x}`).join(" "));
  const rows: Array<{ label: string; perScene: Array<{ mean: number; p99: number; bad: number }>; score: number }> = [];
  const page = await openScene3DPage(root);
  try {
    for (const [i, variant] of variants.entries()) {
      const frag = buildShaders(withShaderConstants(sources, variant)).frag;
      const perScene = [];
      for (const scene of scenes) {
        const png = await page.render(docs.get(scene), list.width, list.height, frag);
        const img = decodePng(png);
        const d = diffImages(refs.get(scene)!, img);
        perScene.push({ mean: d.meanDeltaE, p99: d.p99DeltaE, bad: d.badFraction });
        if (args.out) {
          const dir = join(args.out, i === 0 ? "as-is" : label(variant).replace(/[^\w=.,-]+/g, "_"));
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, `${scene}.png`), encodePng(sideBySide([refs.get(scene)!, img], [242, 242, 245])));
        }
      }
      rows.push({ label: label(variant), perScene, score: perScene.reduce((s, p) => s + p.mean, 0) / perScene.length });
      process.stderr.write(`\r${i + 1}/${variants.length} variants rendered`);
    }
  } finally {
    await page.close();
    process.stderr.write("\n");
  }

  rows.sort((a, b) => a.score - b.score);
  const width = Math.max(...rows.map((r) => r.label.length), 8);
  console.log(`ΔE against ${args.against === "v1-srgb" ? "the pre-linear v1-srgb goldens" : "the current web goldens"} (mean / p99 / % of pixels over ΔE 10)`);
  console.log(`${"variant".padEnd(width)}  ${"avg mean".padStart(8)}  ${scenes.map((s) => s.padStart(22)).join("")}`);
  for (const r of rows) {
    const cells = r.perScene.map((p) => `${p.mean.toFixed(2)} / ${p.p99.toFixed(1).padStart(4)} / ${(p.bad * 100).toFixed(1).padStart(4)}%`.padStart(22));
    console.log(`${r.label.padEnd(width)}  ${r.score.toFixed(2).padStart(8)}  ${cells.join("")}`);
  }
  if (args.out) console.log(`Sheets (reference | variant) in ${args.out}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
