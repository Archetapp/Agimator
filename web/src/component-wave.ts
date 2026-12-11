import type { Look } from "./component.js";

/** Procedural harmonic radial wave contour on a `path` part (spec §3.8). */
export interface RawWave {
  lobes?: number | string;
  baseRadius: number | string;
  amplitude?: number | string;
  phase?: number | string;
  secondaryLobes?: number | string;
  secondaryAmplitude?: number | string;
  secondaryPhase?: number | string;
  centerX?: number | string;
  centerY?: number | string;
  samples?: number;
}

/** Resolved numeric parameters for a procedural wave contour (spec §3.8). */
export interface WaveContour {
  lobes: number;
  baseRadius: number;
  amplitude: number;
  phase: number;
  secondaryLobes: number;
  secondaryAmplitude: number;
  secondaryPhase: number;
  centerX: number;
  centerY: number;
  samples: number;
}

/** Animatable scalar sub-fields of `path.wave` (spec §3.8). */
export const WAVE_ANIMATABLE_FIELDS = [
  "wave.lobes",
  "wave.baseRadius",
  "wave.amplitude",
  "wave.phase",
  "wave.secondaryLobes",
  "wave.secondaryAmplitude",
  "wave.secondaryPhase",
] as const;

/** Static scalar sub-fields of `path.wave`. */
export const WAVE_STATIC_FIELDS = [
  "wave.centerX",
  "wave.centerY",
  "wave.samples",
] as const;

export const WAVE_ALL_KEYS = [
  "lobes",
  "baseRadius",
  "amplitude",
  "phase",
  "secondaryLobes",
  "secondaryAmplitude",
  "secondaryPhase",
  "centerX",
  "centerY",
  "samples",
] as const;

/** Default `[x, y, width, height]` viewBox for a wave contour when `viewBox` is omitted. */
export function waveDefaultViewBox(
  baseRadius: number,
  amplitude = 0,
  secondaryAmplitude = 0,
  centerX?: number,
  centerY?: number,
): [number, number, number, number] {
  const extent = Math.max(0.001, Math.abs(baseRadius) + Math.abs(amplitude) + Math.abs(secondaryAmplitude));
  const cx = centerX ?? extent;
  const cy = centerY ?? extent;
  return [cx - extent, cy - extent, extent * 2, extent * 2];
}

/** Default closed-contour segment count for a wave's lobe frequencies. */
export function defaultWaveSamples(lobes: number, secondaryLobes: number): number {
  const maxLobes = Math.max(Math.abs(lobes), Math.abs(secondaryLobes), 3);
  return Math.max(24, Math.min(128, Math.round(maxLobes * 8)));
}

function fmt(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * Generates a smooth, closed C1-continuous Hermite cubic Bézier SVG path
 * for a two-harmonic polar wave contour (spec §3.8):
 *   r(θ) = max(0.001, baseRadius + amplitude * cos(lobes * θ + phase) + secondaryAmplitude * cos(secondaryLobes * θ + secondaryPhase))
 */
export function wavePathData(wave: WaveContour): string {
  const n = Math.max(8, Math.min(256, Math.round(wave.samples || defaultWaveSamples(wave.lobes, wave.secondaryLobes))));
  const dt = (2 * Math.PI) / n;
  const scale = dt / 3;
  const k1 = wave.lobes;
  const a1 = wave.amplitude;
  const p1 = wave.phase;
  const k2 = wave.secondaryLobes;
  const a2 = wave.secondaryAmplitude;
  const p2 = wave.secondaryPhase;
  const cx = wave.centerX;
  const cy = wave.centerY;
  const r0 = wave.baseRadius;

  const evalPoint = (theta: number): [number, number, number, number] => {
    const rawR = r0 + a1 * Math.cos(k1 * theta + p1) + a2 * Math.cos(k2 * theta + p2);
    const r = Math.max(0.001, rawR);
    const dr = rawR > 0.001
      ? -a1 * k1 * Math.sin(k1 * theta + p1) - a2 * k2 * Math.sin(k2 * theta + p2)
      : 0;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const x = cx + r * c;
    const y = cy + r * s;
    const dx = dr * c - r * s;
    const dy = dr * s + r * c;
    return [x, y, dx, dy];
  };

  const pts: Array<[number, number, number, number]> = new Array(n);
  for (let i = 0; i < n; i++) pts[i] = evalPoint(i * dt);

  const first = pts[0]!;
  let out = `M${fmt(first[0])} ${fmt(first[1])}`;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const c1x = a[0] + a[2] * scale;
    const c1y = a[1] + a[3] * scale;
    const c2x = b[0] - b[2] * scale;
    const c2y = b[1] - b[3] * scale;
    out += ` C${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(b[0])} ${fmt(b[1])}`;
  }
  return `${out} Z`;
}

/** True when `look` describes a procedural wave contour rather than static SVG `d`. */
export function isWaveLook(look: Look): boolean {
  return typeof look["wave.baseRadius"] === "number" && (look["wave.baseRadius"] as number) > 0;
}

/** Resolves the SVG path `d` string for a `path` part look: synthesizes the wave contour when `wave` is active, else returns static `look.d`. */
export function resolvedPathData(look: Look): string {
  if (!isWaveLook(look)) return String(look.d ?? "");
  const viewBox = Array.isArray(look.viewBox) && look.viewBox.length === 4 ? (look.viewBox as number[]) : [0, 0, 0, 0];
  const baseRadius = look["wave.baseRadius"] as number;
  const lobes = typeof look["wave.lobes"] === "number" ? (look["wave.lobes"] as number) : 6;
  const amplitude = typeof look["wave.amplitude"] === "number" ? (look["wave.amplitude"] as number) : 0;
  const phase = typeof look["wave.phase"] === "number" ? (look["wave.phase"] as number) : 0;
  const secondaryLobes = typeof look["wave.secondaryLobes"] === "number" ? (look["wave.secondaryLobes"] as number) : 0;
  const secondaryAmplitude = typeof look["wave.secondaryAmplitude"] === "number" ? (look["wave.secondaryAmplitude"] as number) : 0;
  const secondaryPhase = typeof look["wave.secondaryPhase"] === "number" ? (look["wave.secondaryPhase"] as number) : 0;
  const centerX = typeof look["wave.centerX"] === "number" ? (look["wave.centerX"] as number) : viewBox[0]! + viewBox[2]! / 2;
  const centerY = typeof look["wave.centerY"] === "number" ? (look["wave.centerY"] as number) : viewBox[1]! + viewBox[3]! / 2;
  const samples = typeof look["wave.samples"] === "number"
    ? (look["wave.samples"] as number)
    : defaultWaveSamples(lobes, secondaryLobes);
  return wavePathData({
    lobes,
    baseRadius,
    amplitude,
    phase,
    secondaryLobes,
    secondaryAmplitude,
    secondaryPhase,
    centerX,
    centerY,
    samples,
  });
}
