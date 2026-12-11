import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import puppeteer, { type Browser } from "puppeteer-core";
import { CHROME } from "./render-frame.js";
import { decodePng, type RgbaImage } from "./png.js";

/**
 * Visual regression (fixtures/visual): each case renders one component alone, on a clear background, at a fixed
 * size and scale, with colors from the suite's palette instead of a theme. The web runtime's renders are the
 * goldens; Swift and Flutter render the same cases and compare against them (`compareImages` with `PARITY`).
 */
export interface VisualCase {
  name: string;
  /** The component file, relative to the repository root. */
  doc: string;
  props?: Record<string, string | number | boolean>;
  state?: string;
  timeline?: string;
  frame?: number;
  params?: Record<string, number>;
  /** Lays the component out right to left (spec components §4.1); left to right when unset. */
  direction?: "ltr" | "rtl";
}

export interface VisualSuite {
  doc: string;
  /** Pixels per point every runtime renders at. */
  scale: number;
  /** Token name to straight RGBA (0 to 1) for every color the cases use. */
  colors: Record<string, [number, number, number, number]>;
  cases: VisualCase[];
}

export const VISUAL_SUITE = "fixtures/visual/cases.json";

export function readVisualSuite(root: string): VisualSuite {
  return JSON.parse(readFileSync(join(root, VISUAL_SUITE), "utf8")) as VisualSuite;
}

let browser: Browser | null = null;
let bundle: string | null = null;

/** Renders one case with the web runtime in headless Chrome: a PNG of the component's own box, transparent around it. */
export async function renderVisualCase(root: string, suite: VisualSuite, item: VisualCase): Promise<Buffer> {
  if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}; set BBA_CHROME to its executable`);
  bundle ??= (await build({ entryPoints: [join(root, "web/src/index.ts")], bundle: true, write: false, format: "iife", globalName: "BBA", platform: "browser", logLevel: "silent" })).outputFiles[0]!.text;
  browser ??= await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--hide-scrollbars", "--disable-gpu", "--force-color-profile=srgb", "--font-render-hinting=none"] });
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 800, height: 600, deviceScaleFactor: suite.scale });
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:transparent"><div id="host" style="display:inline-block;position:relative"></div></body></html>');
    await page.addScriptTag({ content: bundle });
    const source = readFileSync(join(root, item.doc), "utf8");
    await page.evaluate(
      async (input) => {
        const BBA = (window as unknown as { BBA: Record<string, any> }).BBA;
        const palette = input.colors as Record<string, number[]>;
        const component = new BBA.DomComponent(BBA.loadDocument(input.source), {
          props: input.props ?? {},
          resolveColor: (token: string) => palette[token] ?? [1, 0, 1, 1],
          resolveTextStyle: () => ({ fontFamily: "system-ui, sans-serif", fontSize: 15, fontWeight: 600, lineHeight: 18 }),
          reduceMotion: true,
          layoutDirection: input.direction ?? "ltr",
        });
        component.mount(document.getElementById("host")!);
        if (input.state) component.showState(input.state);
        if (input.timeline) component.showTimelineFrame(input.timeline, input.frame ?? 0, input.params ?? {});
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      },
      { source, colors: suite.colors, props: item.props, state: item.state, timeline: item.timeline, frame: item.frame, params: item.params, direction: item.direction },
    );
    const host = await page.$("#host");
    if (!host) throw new Error("Nothing rendered");
    return Buffer.from(await host.screenshot({ type: "png", omitBackground: true }));
  } finally {
    await page.close();
  }
}

export async function closeVisualRenderer(): Promise<void> {
  await browser?.close();
  browser = null;
}

/** How two renders differ. Colors are compared premultiplied, so a clear pixel's color never counts. */
export interface ImageDiff {
  sameSize: boolean;
  /** Share of pixels whose largest premultiplied channel difference is above `threshold`. */
  differing: number;
  /** Mean of every pixel's largest premultiplied channel difference, 0 to 255. */
  mean: number;
  /** Largest channel difference anywhere, 0 to 255. */
  max: number;
  /** Intersection over union of the two coverage masks (alpha ≥ 50%). */
  coverage: number;
  /** A red-on-gray map of the differing pixels, for a failure report. */
  map: RgbaImage;
}

export function compareImages(a: RgbaImage, b: RgbaImage, threshold = 24): ImageDiff {
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const map: RgbaImage = { width, height, data: new Uint8Array(width * height * 4) };
  const sameSize = a.width === b.width && a.height === b.height;
  let differing = 0;
  let total = 0;
  let max = 0;
  let union = 0;
  let intersection = 0;
  const pixel = (image: RgbaImage, x: number, y: number): [number, number, number, number] => {
    if (x >= image.width || y >= image.height) return [0, 0, 0, 0];
    const o = (y * image.width + x) * 4;
    const alpha = image.data[o + 3]!;
    return [(image.data[o]! * alpha) / 255, (image.data[o + 1]! * alpha) / 255, (image.data[o + 2]! * alpha) / 255, alpha];
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = pixel(a, x, y);
      const q = pixel(b, x, y);
      const diff = Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2]), Math.abs(p[3] - q[3]));
      total += diff;
      max = Math.max(max, diff);
      const inA = p[3] >= 128;
      const inB = q[3] >= 128;
      if (inA || inB) union += 1;
      if (inA && inB) intersection += 1;
      const o = (y * width + x) * 4;
      if (diff > threshold) {
        differing += 1;
        map.data.set([255, 0, 0, 255], o);
      } else {
        const gray = Math.round(200 + (p[3] / 255) * 40);
        map.data.set([gray, gray, gray, 255], o);
      }
    }
  }
  const count = width * height || 1;
  return { sameSize, differing: differing / count, mean: total / count, max, coverage: union === 0 ? 1 : intersection / union, map };
}

/** Same-runtime regression: a render may differ from its golden only by rasterizer noise. */
export const REGRESSION = { differing: 0.002, coverage: 0.995 };
/** Cross-runtime parity: shapes cover the same pixels and colors match away from antialiased edges. */
export const PARITY = { differing: 0.03, coverage: 0.97, mean: 6 };

export function readPng(path: string): RgbaImage {
  return decodePng(readFileSync(path));
}
