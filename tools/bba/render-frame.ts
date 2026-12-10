import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import puppeteer, { type Browser } from "puppeteer-core";
import type { RenderInput } from "../../studio/render/render.js";

/** The Chrome `render_frame` drives; set BBA_CHROME to use another. */
export const CHROME = process.env.BBA_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

let browser: Browser | null = null;
let page: { script: string; css: string } | null = null;

async function assets(root: string): Promise<{ script: string; css: string }> {
  if (page) return page;
  const result = await build({ entryPoints: [join(root, "studio/render/render.ts")], bundle: true, write: false, format: "iife", platform: "browser", logLevel: "silent" });
  const css = ["studio/app/style.css", "preview/stages/stages.css"].map((file) => readFileSync(join(root, file), "utf8")).join("\n");
  page = { script: result.outputFiles[0]!.text, css };
  return page;
}

/**
 * Renders a component state or an animation frame with the real web
 * runtime in headless Chrome, and returns a PNG at 2x. The browser stays
 * open between calls; `closeRenderer` shuts it.
 */
export async function renderFrame(root: string, input: RenderInput): Promise<Buffer> {
  if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}; set BBA_CHROME to its executable`);
  const { script, css } = await assets(root);
  browser ??= await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ["--hide-scrollbars", "--enable-webgl", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const tab = await browser.newPage();
  try {
    const scale = Math.min(8, Math.max(1, input.scale ?? 2));
    await tab.setViewport({ width: 1600, height: 1200, deviceScaleFactor: scale });
    await tab.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:transparent"><div id="root"></div></body></html>');
    await tab.addStyleTag({ content: css });
    await tab.addScriptTag({ content: script });
    const size = await tab.evaluate((value) => (window as unknown as { bbaRender: (input: unknown) => Promise<{ width: number; height: number }> }).bbaRender(value), input as unknown as Record<string, unknown>);
    if (size && (size.width > 1600 || size.height > 1200)) {
      await tab.setViewport({ width: Math.max(1600, Math.ceil(size.width)), height: Math.max(1200, Math.ceil(size.height)), deviceScaleFactor: scale });
    }
    const element = await tab.$("#root");
    if (!element) throw new Error("Nothing rendered");
    return Buffer.from(await element.screenshot({ type: "png", omitBackground: true }));
  } finally {
    await tab.close();
  }
}

export async function closeRenderer(): Promise<void> {
  await browser?.close();
  browser = null;
}
