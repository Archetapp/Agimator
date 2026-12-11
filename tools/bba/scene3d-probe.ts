// Explains Scene3D pixels: `npm run scene3d:probe -- <scene> <x,y> [<x,y> ...] [--set NAME=value] [--trace] [--json]`.
//
// For each pixel (x right, y down, in the golden's 768×512 frame) it renders the scene with the real WebGL2
// renderer, reads back the shader inputs at that pixel (Scene3DWebRenderer.probe), then re-evaluates the shading
// library on the CPU (glsl-eval.ts) and prints every term that added light, next to the same breakdown under the
// frozen pre-linear model (spec/shaders/reference/scene3d-shading-v1.glsl) and the v1-srgb golden. The CPU result
// must reproduce the GPU pixel; when it doesn't, the probe says so (MSAA edges and blended layers are the usual
// reasons, a real mismatch is a bug in a runtime or in this tool).
//
// <scene> is a name from fixtures/scene3d/goldens/scenes.json or a document path. --set overrides a look tunable
// (a `const float` in spec/shaders/scene3d-shading.glsl) for both the GPU render and the CPU evaluation.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Scene3DProbeDraw, Scene3DProbePoint, Scene3DProbeResult } from "../../web/src/index.js";
import { buildShaders, readShaderSources, SHADER_SOURCES, withShaderConstants } from "./gen-shaders.js";
import { compileGlsl, type GlslLibrary, type GlslTraceFrame } from "./glsl-eval.js";
import { decodePng } from "./image-diff.js";
import { openScene3DPage, readGoldenList } from "./scene3d-goldens.js";

type Vec = number[];

// MARK: - Backdrop sampling (GL LINEAR_MIPMAP_LINEAR, clamp to edge)

interface MipLevel {
  w: number;
  h: number;
  data: Float32Array;
}

function buildMips(width: number, height: number, data: number[]): MipLevel[] {
  const levels: MipLevel[] = [{ w: width, h: height, data: Float32Array.from(data) }];
  while (levels[levels.length - 1]!.w > 1 || levels[levels.length - 1]!.h > 1) {
    const src = levels[levels.length - 1]!;
    const w = Math.max(1, src.w >> 1);
    const h = Math.max(1, src.h >> 1);
    const out = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < 4; c++) {
          let sum = 0;
          for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
            const sx = Math.min(src.w - 1, x * 2 + dx);
            const sy = Math.min(src.h - 1, y * 2 + dy);
            sum += src.data[(sy * src.w + sx) * 4 + c]!;
          }
          out[(y * w + x) * 4 + c] = sum / 4;
        }
      }
    }
    levels.push({ w, h, data: out });
  }
  return levels;
}

function bilinear(level: MipLevel, u: number, v: number): Vec {
  const x = Math.min(Math.max(u * level.w - 0.5, 0), level.w - 1);
  const y = Math.min(Math.max(v * level.h - 0.5, 0), level.h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, level.w - 1), y1 = Math.min(y0 + 1, level.h - 1);
  const fx = x - x0, fy = y - y0;
  const at = (xx: number, yy: number, c: number) => level.data[(yy * level.w + xx) * 4 + c]!;
  return [0, 1, 2, 3].map((c) => (at(x0, y0, c) * (1 - fx) + at(x1, y0, c) * fx) * (1 - fy) + (at(x0, y1, c) * (1 - fx) + at(x1, y1, c) * fx) * fy);
}

function sampleLod(mips: MipLevel[], uv: Vec, lod: number): Vec {
  const l = Math.min(Math.max(lod, 0), mips.length - 1);
  const l0 = Math.floor(l);
  const l1 = Math.min(l0 + 1, mips.length - 1);
  const a = bilinear(mips[l0]!, uv[0]!, uv[1]!);
  const b = bilinear(mips[l1]!, uv[0]!, uv[1]!);
  const t = l - l0;
  return a.map((v, i) => v * (1 - t) + b[i]! * t);
}

// MARK: - Inputs, as the entry points build them

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linearToSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(c, 0), 1 / 2.4) - 0.055);

function surfaceInputs(probe: Scene3DProbeResult, point: Scene3DProbePoint) {
  const s = point.surface!;
  const V = s.worldPos.map((p, i) => probe.camPos[i]! - p);
  const vl = Math.hypot(...V);
  const fragCoord = [point.x + 0.5, probe.height - 1 - point.y + 0.5];
  const lights = {
    ambient: probe.lights.ambient,
    dir0: probe.lights.dirs.slice(0, 3), col0: probe.lights.colors.slice(0, 3),
    dir1: probe.lights.dirs.slice(3, 6), col1: probe.lights.colors.slice(3, 6),
    dir2: probe.lights.dirs.slice(6, 9), col2: probe.lights.colors.slice(6, 9),
    dir3: probe.lights.dirs.slice(9, 12), col3: probe.lights.colors.slice(9, 12),
    envMode: probe.envMode,
  };
  const bd = {
    viewProj: { mat: probe.viewProj },
    screenUv: [fragCoord[0]! / probe.width, fragCoord[1]! / probe.height],
    invResolution: [1 / probe.width, 1 / probe.height],
    clipFlipY: 1,
    available: probe.backdrop ? 1 : 0,
  };
  return { surf: { N: s.N, V: V.map((v) => v / vl), worldPos: s.worldPos, dNdx: s.dNdx, dNdy: s.dNdy }, lights, bd, fragCoord };
}

/** BbaMaterial exactly as scene3d.frag.glsl fills it (linear uniforms; base = texture × color). */
function linearMaterial(draw: Scene3DProbeDraw, base: Vec) {
  const u = draw.uniforms;
  return {
    base, emissive: u.uEmissive, roughness: u.uRoughness, metalness: u.uMetalness, opacity: u.uOpacity,
    clearcoat: u.uClearcoat, iridescence: u.uIridescence, transmission: u.uTransmission, ior: u.uIor,
    thickness: u.uThickness, dispersion: u.uDispersion, attenuationColor: u.uAttenuationColor,
    attenuationDistance: u.uAttenuationDistance,
  };
}

/** The same material as the pre-linear renderers uploaded it: every color sRGB-encoded. */
function v1Material(draw: Scene3DProbeDraw, base: Vec) {
  const m = draw.material;
  const em = m?.emissive ?? [0, 0, 0, 1];
  const emInt = m?.emissiveIntensity ?? 0;
  const atten = m?.attenuationColor ?? [1, 1, 1, 1];
  return {
    ...linearMaterial(draw, base),
    base: [...base.slice(0, 3).map(linearToSrgb), base[3]!],
    emissive: [em[0] * emInt, em[1] * emInt, em[2] * emInt],
    attenuationColor: [atten[0], atten[1], atten[2]],
  };
}

// MARK: - Output

const num = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 0.01 || v === 0 ? v.toFixed(4) : v.toExponential(2));
const fmt = (v: unknown): string => {
  if (typeof v === "number") return num(v);
  if (Array.isArray(v)) return `(${v.map((x) => num(x as number)).join(" ")})`;
  if (typeof v === "boolean") return String(v);
  return JSON.stringify(v);
};
const rgb8 = (v: Vec) => v.map((c) => String(Math.round(c)).padStart(3)).join(" ");

/** The `+=` contributions to one variable of a frame, with their source text. */
function contributions(frame: GlslTraceFrame, variable: string): Array<{ label: string; delta: Vec }> {
  return frame.entries
    .filter((e) => e.kind === "acc" && e.name === variable)
    .map((e) => ({ label: (e.source ?? "").replace(/^\w+ \+= /, "").replace(/;$/, ""), delta: e.delta as Vec }));
}

function printFrame(frame: GlslTraceFrame, depth: number, maxDepth: number): void {
  const pad = "  ".repeat(depth + 1);
  console.log(`${pad}${frame.fn}()`);
  for (const i of frame.order) {
    if (i >= 0) {
      const e = frame.entries[i]!;
      if (e.kind === "param" && depth > 0) continue;
      const tag = e.kind === "acc" ? `+= ${fmt(e.delta)} →` : e.kind === "param" ? "(in)" : "=";
      console.log(`${pad}  ${e.name.padEnd(18)} ${tag} ${fmt(e.value)}`);
    } else if (depth + 1 < maxDepth) {
      printFrame(frame.calls[-1 - i]!, depth + 1, maxDepth);
    } else {
      const call = frame.calls[-1 - i]!;
      const ret = call.entries.filter((e) => e.kind === "return").pop();
      console.log(`${pad}  ${call.fn}() → ${fmt(ret?.value)}`);
    }
  }
}

// MARK: - Main

interface Args {
  scene: string;
  pixels: Array<[number, number]>;
  set: Record<string, number>;
  trace: number;
  json: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { scene: "", pixels: [], set: {}, trace: 0, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--set") {
      const [name, value] = (argv[++i] ?? "").split("=");
      if (!name || value === undefined || Number.isNaN(Number(value))) throw new Error(`--set needs NAME=number, got ${argv[i]}`);
      args.set[name] = Number(value);
    } else if (a === "--trace") {
      args.trace = /^\d+$/.test(argv[i + 1] ?? "") ? Number(argv[++i]) : 2;
    } else if (a === "--json") {
      args.json = true;
    } else if (/^\d+,\d+$/.test(a)) {
      const [x, y] = a.split(",").map(Number) as [number, number];
      args.pixels.push([x, y]);
    } else if (!args.scene) {
      args.scene = a;
    } else {
      throw new Error(`Unexpected argument ${a}`);
    }
  }
  if (!args.scene || args.pixels.length === 0) {
    throw new Error("Usage: npm run scene3d:probe -- <scene> <x,y> [<x,y> ...] [--set NAME=value] [--trace [depth]] [--json]");
  }
  return args;
}

async function main(): Promise<void> {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const args = parseArgs(process.argv.slice(2));
  const list = readGoldenList(root);
  const docPath = list.scenes[args.scene] ?? args.scene;
  const doc = JSON.parse(readFileSync(join(root, docPath), "utf8"));
  const sources = withShaderConstants(readShaderSources(root), args.set);
  const fragmentSource = Object.keys(args.set).length > 0 ? buildShaders(sources).frag : undefined;

  const page = await openScene3DPage(root);
  let probe: Scene3DProbeResult;
  try {
    probe = await page.probe(doc, list.width, list.height, args.pixels, fragmentSource);
  } finally {
    await page.close();
  }

  const mips = probe.backdrop ? buildMips(probe.backdrop.width, probe.backdrop.height, probe.backdrop.data) : null;
  const texLod = (_tex: unknown, uv: Vec, lod: number) => (mips ? sampleLod(mips, uv, lod) : [0, 0, 0, 0]);
  // The pre-linear model sampled a straight-alpha sRGB backdrop; convert the current one to match.
  const texLodV1 = (tex: unknown, uv: Vec, lod: number) => {
    const [r, g, b, a] = texLod(tex, uv, lod) as [number, number, number, number];
    return a > 1e-5 ? [linearToSrgb(r / a), linearToSrgb(g / a), linearToSrgb(b / a), a] : [0, 0, 0, 0];
  };
  const v1Source = readFileSync(join(root, SHADER_SOURCES.referenceV1), "utf8");
  const current: GlslLibrary = compileGlsl([sources.library], { bbaTexLod: texLod }, args.set);
  const legacy: GlslLibrary = compileGlsl([sources.library, v1Source], { bbaTexLod: texLodV1 }, args.set);

  const goldenPath = join(root, "fixtures/scene3d/goldens/v1-srgb", `${args.scene}.web.png`);
  const golden = existsSync(goldenPath) ? decodePng(readFileSync(goldenPath)) : null;

  const report: unknown[] = [];
  for (const point of probe.points) {
    const header = `${args.scene} (${point.x},${point.y})`;
    const goldenPx = golden ? Array.from(golden.data.slice((point.y * golden.width + point.x) * 4, (point.y * golden.width + point.x) * 4 + 4)) : null;
    if (!point.surface) {
      if (args.json) report.push({ point, golden: goldenPx });
      else console.log(`\n${header}: background (no lit surface)  GPU ${rgb8(point.pixel)}${goldenPx ? `  v1 golden ${rgb8(goldenPx)}` : ""}`);
      continue;
    }
    const draw = probe.draws[point.surface.draw]!;
    const { surf, lights, bd, fragCoord } = surfaceInputs(probe, point);

    const shaded = current.call("bbaShade", [linearMaterial(draw, point.surface.base), surf, lights, bd, null], { trace: true });
    const color = shaded.value as { color: Vec; alpha: number };
    const toneMapped = current.call("bbaToneMap", [color.color, probe.toneMap]).value as Vec;
    const dither = probe.dither ? (current.call("bbaDither8", [fragCoord]).value as number) : 0;
    const encoded = (current.call("bbaLinearToSrgb", [toneMapped]).value as Vec).map((c) => Math.min(Math.max(c + dither, 0), 1));
    const cpu = [...encoded.map((c) => c * color.alpha * 255), color.alpha * 255];

    const v1 = legacy.call("bbaShadeV1", [v1Material(draw, point.surface.base), surf, lights, bd, null], { trace: true });
    const v1Color = v1.value as { color: Vec; alpha: number };
    const v1Px = [...v1Color.color.map((c) => c * 255), v1Color.alpha * 255];

    const worst = Math.max(...cpu.map((c, i) => Math.abs(Math.round(c) - point.pixel[i]!)));
    if (args.json) {
      report.push({ point, draw, cpu, v1: v1Px, golden: goldenPx, trace: shaded.trace, v1Trace: v1.trace });
      continue;
    }
    const m = draw.material;
    const hex = (c: number[]) => `#${c.slice(0, 3).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
    console.log(`\n${header} → node "${draw.node}", material "${draw.materialName ?? "(default)"}"`);
    console.log(
      `  base ${hex(draw.color)}  rough ${num(draw.uniforms.uRoughness)}  metal ${num(draw.uniforms.uMetalness)}` +
        (m?.clearcoat ? `  coat ${num(m.clearcoat)}` : "") + (m?.iridescence ? `  irid ${num(m.iridescence)}` : "") +
        (m?.transmission ? `  trans ${num(m.transmission)}` : "") + (draw.uniforms.uOpacity < 1 ? `  opacity ${num(draw.uniforms.uOpacity)}` : "") +
        `  N ${fmt(surf.N)}`,
    );
    console.log(`  GPU pixel            ${rgb8(point.pixel)}`);
    console.log(`  CPU, current model   ${rgb8(cpu)}   ${worst <= 2 ? "✓ reproduces the GPU" : `✗ differs from the GPU by up to ${worst} (edge, blended layers, or a bug)`}`);
    console.log(`  CPU, v1 model        ${rgb8(v1Px)}${goldenPx ? `   v1 golden ${rgb8(goldenPx)}` : ""}`);
    console.log(`  tone mapping         ${fmt(color.color)} → ${fmt(toneMapped)}  (HDR in, display-linear out)`);

    console.log("\n  Current model, linear light added to the pixel (≈ sRGB value each term alone would show):");
    const rows = [...contributions(shaded.trace!, "lit"), ...contributions(shaded.trace!, "irradiance").map((c) => ({ ...c, label: `[irradiance] ${c.label}` }))];
    for (const c of rows) {
      console.log(`    ${fmt(c.delta).padEnd(28)} ≈${rgb8(c.delta.map((v) => linearToSrgb(Math.max(0, v)) * 255))}  ${c.label.slice(0, 90)}`);
    }
    console.log("\n  v1 model, encoded value added to the pixel (before the highlight shoulder):");
    for (const c of contributions(v1.trace!, "lit")) {
      console.log(`    ${fmt(c.delta).padEnd(28)} ≈${rgb8(c.delta.map((v) => v * 255))}  ${c.label.slice(0, 90)}`);
    }
    if (args.trace > 0) {
      console.log("\n  Full trace, current model:");
      printFrame(shaded.trace!, 0, args.trace);
      console.log("\n  Full trace, v1 model:");
      printFrame(v1.trace!, 0, args.trace);
    }
  }
  if (args.json) console.log(JSON.stringify({ scene: args.scene, set: args.set, points: report }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export { buildMips, sampleLod, srgbToLinear };
