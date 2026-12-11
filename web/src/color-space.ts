/**
 * Perceptual color interpolation (RFC-11, spec format §5.1). Colors are straight-alpha sRGB `[r, g, b, a]`
 * in 0…1. A fade between two of them happens in one of four spaces:
 *
 * - `srgb` (default): each component, alpha included, mixes linearly as stored — what every file did before.
 * - `linearSrgb`: the color components are decoded to linear light first (IEC 61966-2-1), mixed premultiplied by alpha.
 * - `oklab`: Björn Ottosson's perceptually uniform Lab, mixed premultiplied by alpha.
 * - `oklch`: OKLab's polar form; lightness and chroma mix premultiplied, hue goes the `shorter` (default) or
 *   `longer` way round. A color with chroma below `ACHROMATIC` has no hue and takes the other color's. Two
 *   identical colors don't move, even the `longer` way.
 *
 * `srgb` and `linearSrgb` results may pass 0…1 while a spring overshoots; renderers clip channels when they draw.
 * `oklab` and `oklch` results are mapped into the sRGB gamut (`gamutMapOklch`). Swift `BBAColorSpace`, Kotlin `ColorSpaces` and Dart `ColorSpaces` port this file;
 * `fixtures/color/color.expected.json` holds conversions and mixes every runtime must match within 1e-4.
 */

export type ColorSpaceName = "srgb" | "linearSrgb" | "oklab" | "oklch";
export type HueMode = "shorter" | "longer";

export const COLOR_SPACES: readonly ColorSpaceName[] = ["srgb", "linearSrgb", "oklab", "oklch"];
export const HUE_MODES: readonly HueMode[] = ["shorter", "longer"];

/** Chroma under which an OKLCH color has no meaningful hue. */
export const ACHROMATIC = 1e-4;

/** One sRGB-encoded component to linear light; extended to negatives by symmetry so out-of-gamut values round-trip. */
export function srgbToLinear(value: number): number {
  const magnitude = Math.abs(value);
  const linear = magnitude <= 0.04045 ? magnitude / 12.92 : Math.pow((magnitude + 0.055) / 1.055, 2.4);
  return value < 0 ? -linear : linear;
}

/** One linear-light component to sRGB encoding (the inverse of `srgbToLinear`). */
export function linearToSrgb(value: number): number {
  const magnitude = Math.abs(value);
  const encoded = magnitude <= 0.0031308 ? magnitude * 12.92 : 1.055 * Math.pow(magnitude, 1 / 2.4) - 0.055;
  return value < 0 ? -encoded : encoded;
}

/** Linear sRGB to OKLab `[L, a, b]` (Ottosson 2020, the matrices CSS Color 4 uses). */
export function linearSrgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab `[L, a, b]` to linear sRGB. */
export function oklabToLinearSrgb(L: number, a: number, b: number): [number, number, number] {
  const l = L + 0.3963377774 * a + 0.2158037573 * b;
  const m = L - 0.1055613458 * a - 0.0638541728 * b;
  const s = L - 0.0894841775 * a - 1.291485548 * b;
  const l3 = l * l * l;
  const m3 = m * m * m;
  const s3 = s * s * s;
  return [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
}

/** sRGB `[r, g, b]` to OKLab. */
export function srgbToOklab(r: number, g: number, b: number): [number, number, number] {
  return linearSrgbToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
}

/** OKLab to sRGB `[r, g, b]`. */
export function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
  const [r, g, bl] = oklabToLinearSrgb(L, a, b);
  return [linearToSrgb(r), linearToSrgb(g), linearToSrgb(bl)];
}

/** OKLab to OKLCH `[L, C, h]`, h in degrees 0…360 (0 when achromatic). */
export function oklabToOklch(L: number, a: number, b: number): [number, number, number] {
  const C = Math.sqrt(a * a + b * b);
  if (C < ACHROMATIC) return [L, C, 0];
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return [L, C, h];
}

/** OKLCH (h in degrees) to OKLab. */
export function oklchToOklab(L: number, C: number, h: number): [number, number, number] {
  const radians = (h * Math.PI) / 180;
  return [L, C * Math.cos(radians), C * Math.sin(radians)];
}

/** A hue mix from `h0` to `h1` at `t` the `shorter` or `longer` way round, in degrees 0…360. */
export function mixHue(h0: number, h1: number, t: number, mode: HueMode): number {
  let delta = h1 - h0;
  if (mode === "shorter") {
    if (delta > 180) delta -= 360;
    else if (delta < -180) delta += 360;
  } else if (delta > 0 && delta < 180) delta -= 360;
  else if (delta > -180 && delta <= 0) delta += 360;
  const h = h0 + delta * t;
  return ((h % 360) + 360) % 360;
}

/** How a fade mixes colors: a track's or transition's `colorSpace` and `hueMode`. */
export interface ColorMix {
  colorSpace?: ColorSpaceName;
  hueMode?: HueMode;
}

/** True when `mix` changes anything from the plain sRGB mix. */
export function isPerceptualMix(mix: ColorMix | undefined): mix is ColorMix & { colorSpace: Exclude<ColorSpaceName, "srgb"> } {
  return mix?.colorSpace !== undefined && mix.colorSpace !== "srgb";
}

/** True when `space` is a recognized color space name. */
export function isColorSpace(space: unknown): space is ColorSpaceName {
  return typeof space === "string" && (COLOR_SPACES as readonly string[]).includes(space);
}

/** True when `mode` is a recognized hue mode. */
export function isHueMode(mode: unknown): mode is HueMode {
  return typeof mode === "string" && (HUE_MODES as readonly string[]).includes(mode);
}

/**
 * Mixes two straight-alpha sRGB colors at `t` (which may run past 0…1) in `space`. `srgb` is the plain
 * per-component mix every file used before RFC-11, so leaving it out changes nothing.
 */
export function mixColor(from: readonly number[], to: readonly number[], t: number, space: ColorSpaceName = "srgb", hueMode: HueMode = "shorter"): number[] {
  const a0 = from[3] ?? 1;
  const a1 = to[3] ?? 1;
  // A color fading to itself stays put, even the `longer` way (CSS would turn its hue a full circle).
  if (space !== "srgb" && [0, 1, 2].every((index) => from[index] === to[index]) && a0 === a1) return [from[0] ?? 0, from[1] ?? 0, from[2] ?? 0, a0];
  // The ends are the keys themselves, not a round trip through another space.
  if (space !== "srgb" && t === 0) return [from[0] ?? 0, from[1] ?? 0, from[2] ?? 0, a0];
  if (space !== "srgb" && t === 1) return [to[0] ?? 0, to[1] ?? 0, to[2] ?? 0, a1];
  if (space === "srgb") return [0, 1, 2, 3].map((index) => (from[index] ?? (index === 3 ? 1 : 0)) + ((to[index] ?? (index === 3 ? 1 : 0)) - (from[index] ?? (index === 3 ? 1 : 0))) * t);
  const alpha = a0 + (a1 - a0) * t;
  const unpremultiply = (value: number) => (Math.abs(alpha) < 1e-9 ? value : value / alpha);
  if (space === "linearSrgb") {
    const out = [0, 1, 2].map((index) => {
      const p = srgbToLinear(from[index] ?? 0) * a0;
      const q = srgbToLinear(to[index] ?? 0) * a1;
      return linearToSrgb(unpremultiply(p + (q - p) * t));
    });
    return [...out, alpha];
  }
  const lab0 = srgbToOklab(from[0] ?? 0, from[1] ?? 0, from[2] ?? 0);
  const lab1 = srgbToOklab(to[0] ?? 0, to[1] ?? 0, to[2] ?? 0);
  if (space === "oklab") {
    const mixed = [0, 1, 2].map((index) => unpremultiply(lab0[index]! * a0 + (lab1[index]! * a1 - lab0[index]! * a0) * t));
    const lch = oklabToOklch(mixed[0]!, mixed[1]!, mixed[2]!);
    return [...gamutMapOklch(lch[0], lch[1], lch[2]), alpha];
  }
  const lch0 = oklabToOklch(lab0[0], lab0[1], lab0[2]);
  const lch1 = oklabToOklch(lab1[0], lab1[1], lab1[2]);
  let h0 = lch0[2];
  let h1 = lch1[2];
  if (lch0[1] < ACHROMATIC) h0 = h1;
  if (lch1[1] < ACHROMATIC) h1 = h0;
  const L = unpremultiply(lch0[0] * a0 + (lch1[0] * a1 - lch0[0] * a0) * t);
  const C = unpremultiply(lch0[1] * a0 + (lch1[1] * a1 - lch0[1] * a0) * t);
  const h = mixHue(h0, h1, t, hueMode);
  return [...gamutMapOklch(L, Math.max(0, C), h), alpha];
}

/** Steps `gamutMapOklch` halves the chroma interval in. */
export const GAMUT_STEPS = 20;
const GAMUT_EPSILON = 1e-6;

function inSrgbGamut(rgb: readonly number[]): boolean {
  return rgb.every((value) => value >= -GAMUT_EPSILON && value <= 1 + GAMUT_EPSILON);
}

/**
 * An OKLCH color as sRGB, brought into the sRGB gamut the CSS Color 4 way: keep lightness and hue, and find the
 * largest chroma that fits by halving `[0, C]` `GAMUT_STEPS` times; then clip what is left (lightness past 0…1).
 * A perceptual fade between two in-gamut colors can pass outside the gamut (blue to yellow the short way crosses
 * vivid cyan-greens sRGB can't show); plain clipping there would shift the hue.
 */
export function gamutMapOklch(L: number, C: number, h: number): [number, number, number] {
  const toSrgb = (chroma: number) => {
    const [l, a, b] = oklchToOklab(L, chroma, h);
    return oklabToSrgb(l, a, b);
  };
  let rgb = toSrgb(C);
  if (!inSrgbGamut(rgb)) {
    let low = 0;
    let high = C;
    for (let step = 0; step < GAMUT_STEPS; step++) {
      const middle = (low + high) / 2;
      if (inSrgbGamut(toSrgb(middle))) low = middle;
      else high = middle;
    }
    rgb = toSrgb(low);
  }
  return rgb.map((value) => Math.min(1, Math.max(0, value))) as [number, number, number];
}
