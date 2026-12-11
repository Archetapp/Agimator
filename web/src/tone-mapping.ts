/**
 * Scene3D view transforms (RFC-11, spec scene3d §toneMapping). Shaders light in linear sRGB, then map scene-referred
 * radiance to display-referred values with one of these before sRGB encoding:
 *
 * - `pbrNeutral`: Khronos PBR Neutral (2024). Base colors up to ~0.8 pass through unchanged (hue and saturation kept),
 *   so a 3D object shows the same brand token as the 2D UI around it; only highlights compress toward white.
 * - `agx`: Troy Sobotka's AgX with the Blender "base" look (as three.js ships it), desaturating bright primaries
 *   toward white like film.
 * - `aces2`: the ACES 2.0 tonescale on luminance, hue-preserving, with chroma traded for lightness above the peak.
 * - `none`: linear values clipped to 0…1.
 *
 * `headroom` (≥ 1) is how far above SDR white the display can go (Apple EDR); 1 on SDR displays. PBR Neutral, `aces2`
 * and `none` raise their white point to it (AgX stays SDR), so specular glints may exceed 1.0 on EDR displays while midtones stay put.
 *
 * The GLSL (web/src/scene3d-web.ts), Kotlin GLSL and Metal shaders implement the same functions; this file is
 * their reference and `fixtures/color/color.expected.json` checks it.
 */

export type ToneMapping = "pbrNeutral" | "agx" | "aces2" | "none";
export const TONE_MAPPINGS: readonly ToneMapping[] = ["pbrNeutral", "agx", "aces2", "none"];

export function isToneMapping(value: unknown): value is ToneMapping {
  return typeof value === "string" && (TONE_MAPPINGS as readonly string[]).includes(value);
}

/** Khronos PBR Neutral, with its white point at `headroom`. */
export function pbrNeutral(r: number, g: number, b: number, headroom = 1): [number, number, number] {
  const startCompression = 0.8 - 0.04;
  const desaturation = 0.15;
  const x = Math.min(r, g, b);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  let cr = r - offset;
  let cg = g - offset;
  let cb = b - offset;
  const peak = Math.max(cr, cg, cb);
  const white = Math.max(1, headroom);
  const start = startCompression * white;
  if (peak < start) return [cr, cg, cb];
  const d = white - start;
  const newPeak = white - (d * d) / (peak + d - start);
  const scale = newPeak / peak;
  cr *= scale;
  cg *= scale;
  cb *= scale;
  const blend = 1 - 1 / (desaturation * (peak - newPeak) + 1);
  return [cr * (1 - blend) + newPeak * blend, cg * (1 - blend) + newPeak * blend, cb * (1 - blend) + newPeak * blend];
}

// three.js r162+ AgX (Blender 4 "base" look): linear sRGB → Rec.2020, inset, log2 encode, 6th-order sigmoid fit,
// outset, gamma 2.2 decode, Rec.2020 → linear sRGB. Matrices are GLSL `mat3(col0, col1, col2)` columns.
const SRGB_TO_REC2020 = [[0.6274, 0.0691, 0.0164], [0.3293, 0.9195, 0.088], [0.0433, 0.0113, 0.8956]];
const REC2020_TO_SRGB = [[1.6605, -0.1246, -0.0182], [-0.5876, 1.1329, -0.1006], [-0.0728, -0.0083, 1.1187]];
const AGX_INSET = [
  [0.856627153315983, 0.137318972929847, 0.11189821299995],
  [0.0951212405381588, 0.761241990602591, 0.0767994186031903],
  [0.0482516061458583, 0.101439036467562, 0.811302368396859],
];
const AGX_OUTSET = [
  [1.1271005818144368, -0.1413297634984383, -0.14132976349843826],
  [-0.11060664309660323, 1.157823702216272, -0.11060664309660294],
  [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405],
];
const AGX_MIN_EV = -12.47393;
const AGX_MAX_EV = 4.026069;

/** Column-major mat3 × vec3, as GLSL multiplies a `mat3(…)` built from these columns. */
function mulColumns(m: number[][], r: number, g: number, b: number): [number, number, number] {
  return [
    m[0]![0]! * r + m[1]![0]! * g + m[2]![0]! * b,
    m[0]![1]! * r + m[1]![1]! * g + m[2]![1]! * b,
    m[0]![2]! * r + m[1]![2]! * g + m[2]![2]! * b,
  ];
}

function agxContrast(x: number): number {
  const x2 = x * x;
  const x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

/** AgX base look; returns display-referred linear sRGB in 0…1. */
export function agx(r: number, g: number, b: number): [number, number, number] {
  const wide = mulColumns(SRGB_TO_REC2020, r, g, b);
  const inset = mulColumns(AGX_INSET, wide[0], wide[1], wide[2]);
  const curved = inset.map((value) => {
    const ev = Math.log2(Math.max(value, 1e-10));
    return agxContrast(Math.min(1, Math.max(0, (ev - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV))));
  }) as [number, number, number];
  const outset = mulColumns(AGX_OUTSET, curved[0], curved[1], curved[2]).map((value) => Math.pow(Math.max(0, value), 2.2));
  return mulColumns(REC2020_TO_SRGB, outset[0]!, outset[1]!, outset[2]!).map((value) => Math.min(1, Math.max(0, value))) as [
    number,
    number,
    number,
  ];
}

/**
 * The ACES 2.0 tonescale (Siragusano's Daniele curve) for a display whose peak is `headroom` × SDR white (100 nits):
 * scene 0.18 maps to 10 nits at SDR and rises with the peak as ACES 2.0 specifies. Returns display light where 1.0
 * is SDR white.
 */
export function aces2Tonescale(x: number, headroom = 1): number {
  const peak = 100 * Math.max(1, headroom);
  const nr = 100;
  const g = 1.15;
  const c = 0.18;
  const cd = 10.013;
  const wg = 0.14;
  const t1 = 0.04;
  const rHit = 128 + (896 - 128) * (Math.log(peak / nr) / Math.log(10000 / 100));
  const m0 = peak / nr;
  const m1 = 0.5 * (m0 + Math.sqrt(m0 * (m0 + 4 * t1)));
  const u = Math.pow(rHit / m1 / (rHit / m1 + 1), g);
  const m = m1 / u;
  const wi = Math.log2(peak / 100);
  const ct = (cd / nr) * (1 + wi * wg);
  const gip = 0.5 * (ct + Math.sqrt(ct * (ct + 4 * t1)));
  const ratio = Math.pow(gip / m, 1 / g);
  const gipp2 = -(m1 * ratio) / (ratio - 1);
  const w2 = c / gipp2;
  const s2 = w2 * m1;
  const u2 = Math.pow(rHit / m1 / (rHit / m1 + w2), g);
  const m2 = m1 / u2;
  const xs = Math.max(0, x);
  const f = m2 * Math.pow(xs / (xs + s2), g);
  return Math.max(0, (f * f) / (f + t1));
}

/**
 * `aces2`: the ACES 2.0 tonescale applied to luminance with hue kept, then colors brighter than the display's peak
 * lose chroma toward their own gray (keeping that luminance) until they fit. This follows ACES 2.0's intent
 * (no hue skews, lightness kept over chroma) without its full JMh appearance model and gamut-cusp tables.
 */
export function aces2(r: number, g: number, b: number, headroom = 1): [number, number, number] {
  const peak = Math.max(1, headroom);
  const cr = Math.max(0, r);
  const cg = Math.max(0, g);
  const cb = Math.max(0, b);
  const y = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  if (y <= 0) return [0, 0, 0];
  const yt = Math.min(peak, aces2Tonescale(y, headroom));
  const scale = yt / y;
  let out: [number, number, number] = [cr * scale, cg * scale, cb * scale];
  const top = Math.max(out[0], out[1], out[2]);
  if (top > peak && top > yt) {
    const t = (top - peak) / (top - yt);
    out = out.map((value) => value + (yt - value) * t) as [number, number, number];
  }
  return out.map((value) => Math.min(peak, Math.max(0, value))) as [number, number, number];
}

/** Applies `mapping` to linear radiance; the result is linear display light in 0…headroom. */
export function toneMap(mapping: ToneMapping, r: number, g: number, b: number, headroom = 1): [number, number, number] {
  const white = Math.max(1, headroom);
  if (mapping === "pbrNeutral") return pbrNeutral(Math.max(0, r), Math.max(0, g), Math.max(0, b), white).map((value) => Math.min(white, Math.max(0, value))) as [number, number, number];
  if (mapping === "agx") return agx(r, g, b);
  if (mapping === "aces2") return aces2(r, g, b, white);
  return [r, g, b].map((value) => Math.min(white, Math.max(0, value))) as [number, number, number];
}

/**
 * Triangular-PDF dither for one 8-bit channel at pixel `(x, y)`: the sum of two interleaved-gradient-noise samples
 * minus 1, times 1/255, so a dark gradient's 8-bit steps break into noise instead of bands. Shaders add it to the
 * sRGB-encoded color right before output.
 */
export function ditherOffset(x: number, y: number): number {
  const ign = (px: number, py: number) => {
    const v = 52.9829189 * ((0.06711056 * px + 0.00583715 * py) % 1);
    return v - Math.floor(v);
  };
  return (ign(x, y) + ign(x + 5.588238, y + 5.588238) - 1) / 255;
}
