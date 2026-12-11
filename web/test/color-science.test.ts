import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  ACHROMATIC,
  gamutMapOklch,
  linearToSrgb,
  mixColor,
  mixHue,
  oklabToOklch,
  oklabToSrgb,
  srgbToLinear,
  srgbToOklab,
  type ColorSpaceName,
  type HueMode,
} from "../src/color-space.js";
import { aces2Tonescale, ditherOffset, pbrNeutral, TONE_MAPPINGS, toneMap, type ToneMapping } from "../src/tone-mapping.js";
import { blendLooks, componentLooks, componentTransition, resolveProps, sampleComponentTransition, type RawComponent } from "../src/component.js";
import { checkDocument, loadDocument, prepareTimeline, sampleTimeline } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const close = (a: readonly number[], b: readonly number[], tolerance: number, label = "") => {
  assert.equal(a.length, b.length, label);
  a.forEach((value, index) => assert.ok(Math.abs(value - b[index]!) <= tolerance, `${label} [${index}] ${value} vs ${b[index]} (±${tolerance})`));
};
const BLUE = [0.1, 0.25, 0.95, 1];
const YELLOW = [0.98, 0.85, 0.1, 1];
const lightness = (rgba: readonly number[]) => srgbToOklab(rgba[0]!, rgba[1]!, rgba[2]!)[0];
const chroma = (rgba: readonly number[]) => {
  const lab = srgbToOklab(rgba[0]!, rgba[1]!, rgba[2]!);
  return Math.hypot(lab[1], lab[2]);
};

interface ColorFixture {
  conversions: Array<{ srgb: [number, number, number]; linear: number[]; oklab: number[]; oklch: number[] }>;
  mixes: Array<{ from: number[]; to: number[]; t: number; space: ColorSpaceName; hueMode?: HueMode; result: number[] }>;
  toneMapping: Array<{ rgb: [number, number, number]; headroom?: number } & Record<ToneMapping, number[]>>;
  tonescale: Array<{ x: number; headroom?: number; value: number }>;
  dither: Array<{ x: number; y: number; value: number }>;
}

test("color fixture: conversions, mixes, tone mappers, tonescale and dither match fixtures/color (#21)", () => {
  const fixture = JSON.parse(readFileSync(join(ROOT, "fixtures/color/color.expected.json"), "utf8")) as ColorFixture;
  assert.ok(fixture.conversions.length >= 9 && fixture.mixes.length >= 13 && fixture.toneMapping.length >= 11);
  for (const item of fixture.conversions) {
    const lab = srgbToOklab(...item.srgb);
    close(item.srgb.map(srgbToLinear), item.linear, 1e-6, `linear ${item.srgb}`);
    close(lab, item.oklab, 1e-6, `oklab ${item.srgb}`);
    close(oklabToOklch(...lab), item.oklch, 1e-5, `oklch ${item.srgb}`);
  }
  for (const item of fixture.mixes) close(mixColor(item.from, item.to, item.t, item.space, item.hueMode), item.result, 1e-6, JSON.stringify(item));
  for (const item of fixture.toneMapping) {
    for (const mapping of TONE_MAPPINGS) close(toneMap(mapping, ...item.rgb, item.headroom ?? 1), item[mapping], 1e-6, `${mapping} ${item.rgb}`);
  }
  for (const item of fixture.tonescale) assert.ok(Math.abs(aces2Tonescale(item.x, item.headroom ?? 1) - item.value) < 1e-6);
  for (const item of fixture.dither) assert.ok(Math.abs(ditherOffset(item.x, item.y) - item.value) < 1e-9);
});

test("OKLab matches Ottosson/CSS Color 4 reference values and round-trips sRGB within 5e-6 (#21)", () => {
  // CSS Color 4 sample values: sRGB red, green, blue in OKLab.
  close(srgbToOklab(1, 0, 0), [0.627955, 0.224863, 0.125846], 1e-5, "red");
  close(srgbToOklab(0, 1, 0), [0.86644, -0.233888, 0.179498], 1e-5, "green");
  close(srgbToOklab(0, 0, 1), [0.452014, -0.032457, -0.311528], 1e-5, "blue");
  close(srgbToOklab(1, 1, 1), [1, 0, 0], 1e-6, "white");
  for (let r = 0; r <= 1; r += 0.25) {
    for (let g = 0; g <= 1; g += 0.25) {
      for (let b = 0; b <= 1; b += 0.25) close(oklabToSrgb(...srgbToOklab(r, g, b)), [r, g, b], 5e-6, `${r},${g},${b}`);
    }
  }
  for (const value of [-0.5, 0, 0.02, 0.04045, 0.5, 1, 1.3]) assert.ok(Math.abs(linearToSrgb(srgbToLinear(value)) - value) < 1e-7); // the sRGB curve's pieces meet only to ~3e-8
});

test("perceptual fades have no muddy midpoint: blue→yellow keeps lightness and chroma in oklab/oklch, unlike srgb (#21)", () => {
  const expectedL = (lightness(BLUE) + lightness(YELLOW)) / 2;
  const srgb = mixColor(BLUE, YELLOW, 0.5, "srgb");
  const oklab = mixColor(BLUE, YELLOW, 0.5, "oklab");
  const oklch = mixColor(BLUE, YELLOW, 0.5, "oklch");
  assert.ok(Math.abs(lightness(oklab) - expectedL) < 0.01, `oklab midpoint L ${lightness(oklab)} vs ${expectedL}`);
  assert.ok(Math.abs(lightness(oklch) - expectedL) < 0.02, `oklch midpoint L ${lightness(oklch)} vs ${expectedL}`);
  assert.ok(lightness(srgb) < expectedL - 0.03, "the plain sRGB mix dips darker than the endpoints' mean");
  // srgb's midpoint is a near-gray; oklch keeps a vivid color (gamut mapped, so somewhat under the endpoints' mean chroma).
  assert.ok(chroma(srgb) < 0.03, `srgb midpoint chroma ${chroma(srgb)}`);
  assert.ok(chroma(oklch) > 0.12, `oklch midpoint chroma ${chroma(oklch)}`);
  // Lightness moves evenly along the oklab fade.
  const steps = [0, 0.25, 0.5, 0.75, 1].map((t) => lightness(mixColor(BLUE, YELLOW, t, "oklab")));
  for (let index = 1; index < steps.length; index++) assert.ok(Math.abs(steps[index]! - steps[index - 1]! - (steps[4]! - steps[0]!) / 4) < 0.01);
});

test("oklch hue goes the shorter or longer way, a gray takes the other hue, and identical colors stay put (#21)", () => {
  assert.equal(mixHue(350, 10, 0.5, "shorter"), 0);
  assert.equal(mixHue(10, 350, 0.5, "shorter"), 0);
  assert.equal(mixHue(350, 10, 0.5, "longer"), 180);
  assert.equal(mixHue(90, 270, 0.25, "shorter"), 135);
  assert.equal(mixHue(40, 40, 0.5, "longer"), 220);
  const hueOf = (rgba: readonly number[]) => oklabToOklch(...srgbToOklab(rgba[0]!, rgba[1]!, rgba[2]!))[2];
  // Blue (264°) to yellow (~105°): the short way passes through green-cyan (~185°), the long way through red-magenta.
  const shorter = hueOf(mixColor(BLUE, YELLOW, 0.5, "oklch", "shorter"));
  const longer = hueOf(mixColor(BLUE, YELLOW, 0.5, "oklch", "longer"));
  assert.ok(shorter > 150 && shorter < 220, `shorter ${shorter}`);
  assert.ok(longer < 40 || longer > 320, `longer ${longer}`);
  // Gray → red keeps red's hue all the way (no detour through hue 0).
  const red = [0.95, 0.2, 0.25, 1];
  const redHue = hueOf(red);
  for (const t of [0.1, 0.5, 0.9]) assert.ok(Math.abs(hueOf(mixColor([0.5, 0.5, 0.5, 1], red, t, "oklch")) - redHue) < 1, `t ${t}`);
  assert.ok(Math.hypot(...srgbToOklab(0.5, 0.5, 0.5).slice(1)) < ACHROMATIC);
  const green = [0.2, 0.8, 0.4, 1];
  assert.deepEqual(mixColor(green, green, 0.5, "oklch", "longer"), green);
  assert.deepEqual(mixColor(BLUE, YELLOW, 0, "oklch"), BLUE);
  assert.deepEqual(mixColor(BLUE, YELLOW, 1, "oklch"), YELLOW);
});

test("perceptual mixes are premultiplied by alpha and gamut mapped; srgb stays the legacy per-channel mix (#21)", () => {
  // A fully transparent red contributes no color: the mix is the opaque color at half alpha.
  close(mixColor([0.95, 0.2, 0.25, 0], BLUE, 0.5, "oklab"), [...BLUE.slice(0, 3), 0.5], 1e-6);
  close(mixColor([0.95, 0.2, 0.25, 0], BLUE, 0.5, "linearSrgb"), [...BLUE.slice(0, 3), 0.5], 1e-6);
  // srgb is exactly the old formula, overshoot and all.
  assert.deepEqual(mixColor([0, 0.5, 1, 1], [1, 0.5, 0, 0], 1.5, "srgb"), [1.5, 0.5, -0.5, -0.5]);
  // oklch results always land in the sRGB gamut with the hue and lightness they asked for.
  for (const t of [0.2, 0.5, 0.8, 1.3, -0.3]) {
    for (const channel of mixColor(BLUE, YELLOW, t, "oklch").slice(0, 3)) assert.ok(channel >= 0 && channel <= 1, `t ${t}: ${channel}`);
  }
  const lch = oklabToOklch(...srgbToOklab(...([0.1, 0.9, 0.6] as [number, number, number])));
  const mapped = gamutMapOklch(lch[0], lch[1] * 1.6, lch[2]);
  const back = oklabToOklch(...srgbToOklab(...mapped));
  assert.ok(Math.abs(back[0] - lch[0]) < 1e-3 && Math.abs(back[2] - lch[2]) < 0.5, "gamut mapping keeps lightness and hue");
  assert.ok(back[1] < lch[1] * 1.6 && back[1] >= lch[1] - 1e-3, "and gives up only the chroma that doesn't fit");
});

test("animation tracks take colorSpace/hueMode, sample per fixtures/colorSpaces, and reject them where they don't apply (#21)", () => {
  const doc = loadDocument(readFileSync(join(ROOT, "fixtures/colorSpaces.bba.json"), "utf8"));
  const tokens: Record<string, number[]> = JSON.parse(readFileSync(join(ROOT, "fixtures/colorSpaces.expected.json"), "utf8")).tokens;
  const timeline = prepareTimeline(doc, "main", { resolveColor: (name) => tokens[name] as [number, number, number, number] });
  const middle = sampleTimeline(timeline, 10);
  close(middle.lab!.backgroundColor as number[], mixColor(BLUE, YELLOW, 0.5, "oklab"), 1e-9);
  close(middle.srgb!.backgroundColor as number[], mixColor(BLUE, YELLOW, 0.5, "srgb"), 1e-9);
  assert.ok(lightness(middle.lab!.backgroundColor as number[]) > lightness(middle.srgb!.backgroundColor as number[]) + 0.03);

  const base = (track: Record<string, unknown>) => ({
    bba: 0, name: "probe", fps: 60, targets: { box: {} },
    timelines: { main: { duration: 10, tracks: [{ target: "box", keys: [[0, "token:a.b"], [10, "token:a.c"]], ...track }] } },
  });
  const issues = (track: Record<string, unknown>) => {
    try {
      return checkDocument(base(track)).issues.map((issue) => `${issue.path}: ${issue.message}`);
    } catch (error) {
      return [String((error as Error).message ?? error)];
    }
  };
  assert.deepEqual(issues({ prop: "backgroundColor", colorSpace: "oklch", hueMode: "longer" }), []);
  assert.ok(issues({ prop: "backgroundColor", colorSpace: "hsl" }).some((line) => line.includes("colorSpace")));
  assert.ok(issues({ prop: "backgroundColor", colorSpace: "oklab", hueMode: "longer" }).some((line) => line.includes("hueMode")));
  assert.ok(issues({ prop: "backgroundColor", colorSpace: "oklch", hueMode: "sideways" }).some((line) => line.includes("hueMode")));
  const scalar = ({
    bba: 0, name: "probe", fps: 60, targets: { box: {} },
    timelines: { main: { duration: 10, tracks: [{ target: "box", prop: "opacity", colorSpace: "oklab", keys: [[0, 0], [10, 1]] }] } },
  });
  assert.ok(checkDocument(scalar).issues.some((issue) => issue.path.endsWith("colorSpace")));
});

const FADE_COMPONENT = (transition: Record<string, unknown>): RawComponent => ({
  props: { done: { type: "bool" } },
  width: 100,
  height: 40,
  parts: { card: { type: "rect", width: "fill", height: "fill", fill: "token:a.blue", stroke: "token:a.blue", strokeWidth: 2 } },
  states: { idle: {}, done: { "card.fill": "token:a.yellow" } },
  machine: [{ when: { done: true }, state: "done" }, { state: "idle" }],
  transitions: [{ duration: 20, ...transition }],
} as unknown as RawComponent);

test("component transitions mix fills and strokes in their colorSpace; leaving it out keeps the old sRGB blend (#21)", () => {
  const colors = (name: string) => (name === "a.blue" ? BLUE : YELLOW) as [number, number, number, number];
  const run = (transition: Record<string, unknown>) => {
    const component = FADE_COMPONENT(transition);
    const props = resolveProps(component, {});
    const from = componentLooks(component, props, "idle", colors);
    const to = componentLooks(component, props, "done", colors);
    const resolved = componentTransition(component, "idle", "done", 60)!;
    return { looks: sampleComponentTransition(resolved, from, to, 10, 60), resolved, from, to };
  };
  const legacy = run({});
  close(legacy.looks.card!.fill as number[], mixColor(BLUE, YELLOW, 0.5, "srgb"), 1e-9);
  const lch = run({ colorSpace: "oklch" });
  assert.equal(lch.resolved.colorSpace, "oklch");
  close(lch.looks.card!.fill as number[], mixColor(BLUE, YELLOW, 0.5, "oklch"), 1e-9);
  // An unchanged color (the stroke) stays exactly where it is.
  assert.deepEqual(lch.looks.card!.stroke, BLUE);
  // blendLooks without a mix is byte-for-byte the old behavior.
  assert.deepEqual(blendLooks(lch.from, lch.to, 0.5), legacy.looks);

  const doc = (transition: Record<string, unknown>) => ({ bba: 0, name: "fade", fps: 60, component: FADE_COMPONENT(transition) });
  assert.deepEqual(checkDocument(doc({ colorSpace: "oklch", hueMode: "longer" })).issues, []);
  assert.ok(checkDocument(doc({ colorSpace: "cmyk" })).issues.some((issue) => issue.path.endsWith("colorSpace")));
  assert.ok(checkDocument(doc({ colorSpace: "oklab", hueMode: "longer" })).issues.some((issue) => issue.path.endsWith("hueMode")));
});

test("tone mapping: PBR Neutral keeps base colors, every mapper is monotonic and bounded, EDR headroom lifts only highlights (#21)", () => {
  // Brand fidelity: under PBR Neutral a lit base color below the compression knee comes back unchanged except the
  // tiny black-level offset (≤ 0.04), so hue and saturation survive; AgX/ACES visibly shift it.
  const brand: [number, number, number] = [0.7, 0.18, 0.06];
  const neutral = pbrNeutral(...brand);
  const darkest = Math.min(...brand);
  const offset = darkest < 0.08 ? darkest - 6.25 * darkest * darkest : 0.04;
  assert.ok(offset <= 0.04);
  close(neutral, brand.map((value) => value - offset), 1e-9, "pbrNeutral below the knee");
  const hue = (rgb: readonly number[]) => oklabToOklch(...srgbToOklab(...(rgb.map(linearToSrgb) as [number, number, number])))[2];
  assert.ok(Math.abs(hue(neutral) - hue(brand)) < 3, `PBR Neutral hue ${hue(neutral)} vs ${hue(brand)}`);
  for (const mapping of TONE_MAPPINGS) {
    let previous = -1;
    for (let exposure = 0; exposure <= 64; exposure += 0.25) {
      const [r, g, b] = toneMap(mapping, exposure, exposure * 0.5, exposure * 0.2);
      for (const channel of [r, g, b]) assert.ok(channel >= 0 && channel <= 1 + 1e-9, `${mapping} @${exposure}: ${channel}`);
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      assert.ok(y >= previous - 1e-9, `${mapping} isn't monotonic at ${exposure}`);
      previous = y;
    }
  }
  // ACES 2.0 anchors: 18% gray → 10 nits, the SDR peak is reached at scene 128.
  assert.ok(Math.abs(aces2Tonescale(0.18) - 0.10013) < 1e-3);
  assert.ok(Math.abs(aces2Tonescale(128) - 1) < 1e-6);
  // EDR: midtones barely move, highlights may exceed 1.0 up to the headroom.
  for (const mapping of ["pbrNeutral", "aces2", "none"] as const) {
    const sdr = toneMap(mapping, 0.18, 0.18, 0.18, 1)[0];
    const edr = toneMap(mapping, 0.18, 0.18, 0.18, 3)[0];
    assert.ok(Math.abs(edr - sdr) < 0.05, `${mapping} midtone ${sdr} → ${edr}`);
    const glint = toneMap(mapping, 20, 20, 20, 3)[0];
    assert.ok(glint > 1.5 && glint <= 3 + 1e-9, `${mapping} glint ${glint}`);
  }
});

test("dither: triangular noise within ±1/255 with zero mean breaks an 8-bit dark gradient's bands (#21)", () => {
  let sum = 0;
  let count = 0;
  const histogram = new Map<number, number>();
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const value = ditherOffset(x + 0.5, y + 0.5);
      assert.ok(Math.abs(value) <= 1 / 255 + 1e-12);
      sum += value;
      count += 1;
      const bucket = Math.round(value * 255 * 4);
      histogram.set(bucket, (histogram.get(bucket) ?? 0) + 1);
    }
  }
  assert.ok(Math.abs(sum / count) < 0.05 / 255, `mean ${(sum / count) * 255} LSB`);
  // Triangular: the middle is denser than the ends.
  assert.ok((histogram.get(0) ?? 0) > (histogram.get(4) ?? 0) + (histogram.get(-4) ?? 0));
  // A dark gradient #0E1015 → #1A1E28 over 256 px quantized to 8 bits: undithered it is a staircase of ~21 px bands,
  // so a 9 px local average (roughly what the eye integrates) misses the true ramp; dithered, it tracks the ramp.
  const banding = (dither: boolean) => {
    const truth: number[] = [];
    const row: number[] = [];
    for (let x = 0; x < 256; x++) {
      const value = (0x0e + ((0x1a - 0x0e) * x) / 255) / 255;
      truth.push(value * 255);
      row.push(Math.round(Math.min(1, Math.max(0, value + (dither ? ditherOffset(x + 0.5, 7.5) : 0))) * 255));
    }
    let squares = 0;
    let samples = 0;
    for (let x = 4; x < 252; x++) {
      let sum = 0;
      for (let k = -4; k <= 4; k++) sum += row[x + k]!;
      squares += (sum / 9 - truth[x]!) ** 2;
      samples += 1;
    }
    return Math.sqrt(squares / samples);
  };
  assert.ok(banding(false) > 0.12, `undithered RMS ${banding(false)} LSB`);
  assert.ok(banding(true) < banding(false) * 0.6, `dithered RMS ${banding(true)} vs ${banding(false)} LSB`);
});
