import type { ColorResolver } from "./types.js";

/** HSB adjustments a color reference can carry after its token (spec §3.1). */
export interface ColorAdjust {
  brightness: number;
  saturation: number;
  alpha: number;
}

const ADJUST = /^(brightness|saturation|alpha)\((-?\d+(?:\.\d+)?)\)$/;
const PATH = /^token:([a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)+)$/;

/**
 * Splits a color reference into its token path and adjustments, or returns
 * null when it isn't one. `"token:shared.progress.fill brightness(-0.18)"`
 * is the progress blue made 0.18 darker in HSB brightness, like iOS's
 * `LevelPalette.tonal`; `saturation(x)` adds to saturation, and `alpha(x)`
 * multiplies the alpha, up to 1.
 */
export function parseColorRef(raw: unknown): { token: string; adjust: ColorAdjust } | null {
  if (typeof raw !== "string") return null;
  const [head, ...rest] = raw.trim().split(/\s+/);
  const match = PATH.exec(head ?? "");
  if (!match) return null;
  const adjust: ColorAdjust = { brightness: 0, saturation: 0, alpha: 1 };
  for (const word of rest) {
    const parts = ADJUST.exec(word);
    if (!parts) return null;
    const amount = Number(parts[2]);
    if (parts[1] === "alpha") adjust.alpha *= amount;
    else adjust[parts[1] as "brightness" | "saturation"] += amount;
  }
  return { token: match[1]!, adjust };
}

/** RGB (0–1) to hue, saturation and brightness (0–1), as `UIColor.getHue` does. */
export function rgbToHsb(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let hue = 0;
  if (delta > 0) {
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue /= 6;
    if (hue < 0) hue += 1;
  }
  return [hue, max === 0 ? 0 : delta / max, max];
}

/** Hue, saturation and brightness (0–1) back to RGB (0–1). */
export function hsbToRgb(h: number, s: number, v: number): [number, number, number] {
  const sector = (h * 6) % 6;
  const chroma = v * s;
  const x = chroma * (1 - Math.abs((sector % 2) - 1));
  const m = v - chroma;
  const [r, g, b] =
    sector < 1 ? [chroma, x, 0] : sector < 2 ? [x, chroma, 0] : sector < 3 ? [0, chroma, x] : sector < 4 ? [0, x, chroma] : sector < 5 ? [x, 0, chroma] : [chroma, 0, x];
  return [r + m, g + m, b + m];
}

/** Resolves a color reference to RGBA (0–1); throws when it isn't one. */
export function resolveColorRef(raw: unknown, resolveColor: ColorResolver, where: string): number[] {
  const ref = parseColorRef(raw);
  if (!ref) throw new Error(`${where} needs a color token, like "token:shared.text.primary" or "token:shared.progress.fill brightness(-0.18)"`);
  const [r, g, b, a] = resolveColor(ref.token);
  const { brightness, saturation, alpha } = ref.adjust;
  if (brightness === 0 && saturation === 0) return [r, g, b, Math.min(1, a * alpha)];
  const [h, s, v] = rgbToHsb(r, g, b);
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return [...hsbToRgb(h, clamp(s + saturation), clamp(v + brightness)), Math.min(1, a * alpha)];
}

/**
 * A gradient's problem, or null when `raw` is a gradient (spec §3.1):
 * `{ colors, locations?, start?, end?, radial? }`, two or more colors, and
 * as many locations (0 to 1) when given.
 */
export function gradientProblem(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "Needs { colors, locations?, start?, end?, radial? }";
  const gradient = raw as Record<string, unknown>;
  for (const key of Object.keys(gradient)) {
    if (!["colors", "locations", "start", "end", "radial"].includes(key)) return `A gradient has no "${key}"`;
  }
  const colors = gradient.colors;
  if (!Array.isArray(colors) || colors.length < 2 || !colors.every((color) => parseColorRef(color))) return "Needs two or more colors, each a color token";
  const locations = gradient.locations;
  if (locations !== undefined && (!Array.isArray(locations) || locations.length !== colors.length || !locations.every((at) => typeof at === "number" && at >= 0 && at <= 1))) {
    return "Needs one location (0 to 1) per color";
  }
  for (const key of ["start", "end"]) {
    const point = gradient[key];
    if (point !== undefined && (!Array.isArray(point) || point.length !== 2 || !point.every((value) => typeof value === "number"))) return `"${key}" needs [x, y], fractions of the part's box`;
  }
  if (gradient.radial !== undefined && typeof gradient.radial !== "boolean") return '"radial" must be true or false';
  return null;
}

/**
 * Resolves a gradient to the flat look value every runtime shares:
 * `[radial, startX, startY, endX, endY]` then `location, r, g, b, a` per color.
 */
export function resolveGradient(raw: unknown, resolveColor: ColorResolver, where: string): number[] {
  const problem = gradientProblem(raw);
  if (problem) throw new Error(`${where}: ${problem}`);
  const gradient = raw as { colors: unknown[]; locations?: number[]; start?: number[]; end?: number[]; radial?: boolean };
  const count = gradient.colors.length;
  const start = gradient.start ?? [0.5, 0];
  const end = gradient.end ?? [0.5, 1];
  const stops = gradient.colors.flatMap((color, index) => [gradient.locations?.[index] ?? index / (count - 1), ...resolveColorRef(color, resolveColor, `${where}.colors[${index}]`)]);
  return [gradient.radial ? 1 : 0, start[0]!, start[1]!, end[0]!, end[1]!, ...stops];
}
