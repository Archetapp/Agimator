import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { CHROME } from "./render-frame.js";

/**
 * WebGL checks for scene3d (RFC-11): renders scenes and shader probes in headless Chrome on SwiftShader, so they run
 * without a GPU and give the same pixels on every run of the same Chrome. `fixtures/visual/scene3d.json` lists the
 * scene cases; their goldens live in `fixtures/visual/web/scene3d-<name>.png`.
 */
export interface Scene3DVisualCase {
  name: string;
  /** The scene file, relative to the repository root. */
  doc: string;
  /** Overrides written into the file's `scene3d` before preparing it (toneMapping, dither, edrHeadroomMax…). */
  scene?: Record<string, unknown>;
}

export interface Scene3DVisualSuite {
  doc: string;
  width: number;
  height: number;
  cases: Scene3DVisualCase[];
}

export const SCENE3D_VISUAL_SUITE = "fixtures/visual/scene3d.json";

export function readScene3DVisualSuite(root: string): Scene3DVisualSuite {
  return JSON.parse(readFileSync(join(root, SCENE3D_VISUAL_SUITE), "utf8")) as Scene3DVisualSuite;
}

let browser: Browser | null = null;
let bundle: string | null = null;

async function webglPage(root: string): Promise<Page> {
  bundle ??= (await build({ entryPoints: [join(root, "web/src/index.ts")], bundle: true, write: false, format: "iife", globalName: "BBA", platform: "browser", logLevel: "silent" })).outputFiles[0]!.text;
  browser ??= await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--force-color-profile=srgb", "--hide-scrollbars"],
  });
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:transparent"></body></html>');
  await page.addScriptTag({ content: bundle });
  return page;
}

/** Renders one scene case with `Scene3DWebRenderer` at the suite's pixel size; a PNG with a clear background. */
export async function renderScene3DCase(root: string, suite: Scene3DVisualSuite, item: Scene3DVisualCase): Promise<Buffer> {
  const page = await webglPage(root);
  try {
    const source = JSON.parse(readFileSync(join(root, item.doc), "utf8")) as { scene3d: Record<string, unknown> };
    const raw = { ...source.scene3d, ...(item.scene ?? {}) };
    const dataUrl = await page.evaluate(
      (input) => {
        const BBA = (window as unknown as { BBA: Record<string, any> }).BBA;
        const canvas = document.createElement("canvas");
        canvas.width = input.width;
        canvas.height = input.height;
        document.body.appendChild(canvas);
        const scene = BBA.prepareScene3D(input.raw, {});
        const renderer = new BBA.Scene3DWebRenderer(canvas, scene);
        renderer.render(BBA.evaluateScene3DState(scene, scene.initialState));
        // Read back in the same task, before the browser may discard the drawing buffer.
        return canvas.toDataURL("image/png");
      },
      { raw, width: suite.width, height: suite.height },
    );
    return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  } finally {
    await page.close();
  }
}

export interface ToneProbe {
  /** `uToneMap` code: 0 none, 1 pbrNeutral, 2 agx, 3 aces2 (see `toneMapCode`). */
  mode: number;
  rgb: [number, number, number];
}

/**
 * Runs the shared shading library (spec/shaders/scene3d-shading.glsl) on the GPU in WebGL2: for each probe,
 * `bbaLinearToSrgb(bbaToneMap(rgb, mode))` as 8-bit RGB, plus `bbaSrgbToLinear` of a gray ramp and
 * `0.5 + bbaDither8 · 64` at a few pixels. Callers compare these with the TypeScript reference.
 */
export async function runToneMappingProbes(
  root: string,
  probes: ToneProbe[],
  ramp: number[],
  ditherPixels: Array<[number, number]>,
): Promise<{ tone: number[][]; linear: number[]; dither: number[] }> {
  const page = await webglPage(root);
  try {
    const library = readFileSync(join(root, "spec/shaders/scene3d-shading.glsl"), "utf8");
    return await page.evaluate(
      (input) => {
        const canvas = document.createElement("canvas");
        canvas.width = 256;
        canvas.height = 4;
        const gl = canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true })!;
        const compile = (type: number, text: string) => {
          const shader = gl.createShader(type)!;
          gl.shaderSource(shader, text);
          gl.compileShader(shader);
          if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "compile failed");
          return shader;
        };
        const program = gl.createProgram()!;
        gl.attachShader(program, compile(gl.VERTEX_SHADER, "#version 300 es\nin vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }"));
        gl.attachShader(
          program,
          compile(
            gl.FRAGMENT_SHADER,
            `#version 300 es
precision highp float;
uniform float uWhat;
uniform vec3 uIn;
uniform float uMode;
out vec4 fragColor;
vec4 bbaTexLod(sampler2D tex, vec2 uv, float lod) {
  return textureLod(tex, uv, lod);
}
${input.library}
void main() {
  if (uWhat < 0.5) {
    fragColor = vec4(bbaLinearToSrgb(bbaToneMap(uIn, uMode)), 1.0);
  } else if (uWhat < 1.5) {
    fragColor = vec4(bbaSrgbToLinear(uIn), 1.0);
  } else {
    fragColor = vec4(vec3(0.5 + bbaDither8(gl_FragCoord.xy) * 64.0), 1.0);
  }
}`,
          ),
        );
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link failed");
        gl.useProgram(program);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(program, "aPos");
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        gl.enable(gl.SCISSOR_TEST);
        const at = (name: string) => gl.getUniformLocation(program, name);
        const draw = (x: number, y: number) => {
          gl.viewport(0, 0, 256, 4);
          gl.scissor(x, y, 1, 1);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        const read = (x: number, y: number) => {
          const pixel = new Uint8Array(4);
          gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          return Array.from(pixel);
        };
        input.probes.forEach((probe, index) => {
          gl.uniform1f(at("uWhat"), 0);
          gl.uniform3fv(at("uIn"), probe.rgb);
          gl.uniform1f(at("uMode"), probe.mode);
          draw(index, 0);
        });
        input.ramp.forEach((value, index) => {
          gl.uniform1f(at("uWhat"), 1);
          gl.uniform3fv(at("uIn"), [value, value, value]);
          draw(index, 1);
        });
        gl.uniform1f(at("uWhat"), 2);
        for (const [x, y] of input.ditherPixels) draw(x, y);
        return {
          tone: input.probes.map((_, index) => read(index, 0).slice(0, 3)),
          linear: input.ramp.map((_, index) => read(index, 1)[0]!),
          dither: input.ditherPixels.map(([x, y]) => read(x, y)[0]!),
        };
      },
      { probes, ramp, ditherPixels, library },
    );
  } finally {
    await page.close();
  }
}

export async function closeScene3DRenderer(): Promise<void> {
  await browser?.close();
  browser = null;
}
