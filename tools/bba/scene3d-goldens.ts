// Regenerates the Scene3D render-parity goldens (fixtures/scene3d/goldens/*.web.png) with the web renderer in
// headless Chrome on the GPU. swift/Tests/AgimatorTests/Scene3DRenderParityTests.swift renders the same scenes
// through SceneKit and compares. Run `npm run scene3d:goldens` after an intentional change to the canonical
// shading model (spec/scene3d.md §4.1); set BBA_CHROME to use another Chrome.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import type { Scene3DProbeResult } from "../../web/src/index.js";
import type { Scene3DFrameSample } from "../../web/src/scene3d-profiler.js";
import { CHROME } from "./render-frame.js";

/** Golden scene list shared by every runtime's golden renderer: fixtures/scene3d/goldens/scenes.json. */
export interface Scene3DGoldenList {
  width: number;
  height: number;
  /** Output name → document path (repo-relative). Rendered in the initial state. */
  scenes: Record<string, string>;
}

export function readGoldenList(root: string): Scene3DGoldenList {
  return JSON.parse(readFileSync(join(root, "fixtures/scene3d/goldens/scenes.json"), "utf8")) as Scene3DGoldenList;
}

/** A headless Chrome tab running the real WebGL2 renderer (tools/bba/scene3d-goldens-page.ts). */
export interface Scene3DPage {
  /** Renders a document's initial state; returns PNG bytes. `fragmentSource` replaces the canonical fragment shader. */
  render(doc: unknown, width: number, height: number, fragmentSource?: string): Promise<Buffer>;
  /** Scene3DWebRenderer.probe for some canvas pixels (x right, y down). */
  probe(doc: unknown, width: number, height: number, pixels: Array<[number, number]>, fragmentSource?: string): Promise<Scene3DProbeResult>;
  close(): Promise<void>;
}

async function openScene3DHarness(entry: string, runtimeRoot?: string) {
  if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}; set BBA_CHROME to its executable`);
  const bundle = await build({
    entryPoints: [entry],
    ...(runtimeRoot ? {
      plugins: [{
        name: "baseline-runtime",
        setup(builder) {
          builder.onResolve({ filter: /web\/src\/index\.js$/ }, () => ({ path: join(runtimeRoot, "web/src/index.ts") }));
        },
      }],
    } : {}),
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    logLevel: "silent",
  });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ["--enable-webgl", "--ignore-gpu-blocklist"],
  });
  try {
    const tab = await browser.newPage();
    // A shader that fails to compile still yields a (blank) canvas: surface the page's errors so it can't pass silently.
    const pageErrors: string[] = [];
    tab.on("console", (message) => {
      if (message.type() === "error" || (!runtimeRoot && message.type() === "warn")) pageErrors.push(message.text());
    });
    tab.on("pageerror", (error) => pageErrors.push(String(error)));
    await tab.setContent('<!doctype html><html><body style="margin:0"></body></html>');
    await tab.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const run = async <T>(fn: string, input: Record<string, unknown>): Promise<T> => {
      pageErrors.length = 0;
      const result = await tab.evaluate(
        (name, arg) => (window as unknown as Record<string, (i: unknown) => unknown>)[name]!(arg),
        fn,
        input as never,
      );
      if (pageErrors.length > 0) throw new Error(`The Scene3D page reported errors:\n${pageErrors.join("\n")}`);
      return result as T;
    };
    return { run, close: () => browser.close() };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function openScene3DPage(root: string): Promise<Scene3DPage> {
  const theme = JSON.parse(readFileSync(join(root, "theme/agimator.theme.json"), "utf8"));
  const { run, close } = await openScene3DHarness(join(root, "tools/bba/scene3d-goldens-page.ts"));
  return {
    async render(doc, width, height, fragmentSource) {
      const dataUrl = await run<string>("bbaRenderGolden", { theme, doc, width, height, fragmentSource });
      return Buffer.from(dataUrl.split(",")[1]!, "base64");
    },
    probe(doc, width, height, pixels, fragmentSource) {
      return run<Scene3DProbeResult>("bbaProbeGolden", { theme, doc, width, height, pixels, fragmentSource });
    },
    close,
  };
}

export async function openScene3DPerfPage(root: string, harnessRoot: string) {
  const { run, close } = await openScene3DHarness(join(harnessRoot, "tools/bba/scene3d-perf-page.ts"), root);
  return {
    perf: (input: Record<string, unknown>) => run<{
      samples: Scene3DFrameSample[]; waits: number[]; cpu: number[]; backend: string;
    }>("bbaScene3DPerf", input),
    close,
  };
}

async function main(): Promise<void> {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const page = await openScene3DPage(root);
  try {
    const outDir = join(root, "fixtures/scene3d/goldens");
    mkdirSync(outDir, { recursive: true });
    const list = readGoldenList(root);
    for (const [name, docPath] of Object.entries(list.scenes)) {
      const doc = JSON.parse(readFileSync(join(root, docPath), "utf8"));
      writeFileSync(join(outDir, `${name}.web.png`), await page.render(doc, list.width, list.height));
      console.log(`Wrote fixtures/scene3d/goldens/${name}.web.png`);
    }
  } finally {
    await page.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
