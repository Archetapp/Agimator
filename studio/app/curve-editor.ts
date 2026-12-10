import { parseEasing } from "../../web/src/easing.js";

export type CurveMode = "cubic" | "spring" | "springResponse" | "hold";

export interface ParsedCurve {
  mode: CurveMode;
  /** Cubic Bézier control points `[x1, y1, x2, y2]` (valid when mode is `"cubic"`). */
  cubic: [number, number, number, number];
  /** UIKit-style spring `[damping, velocity]` (valid when mode is `"spring"`). */
  spring: { damping: number; velocity: number };
  /** SwiftUI-style springResponse `[response, dampingFraction]` (valid when mode is `"springResponse"`). */
  springResponse: { response: number; dampingFraction: number };
  /** Canonical serialized string for Agimator JSON. */
  canonical: string;
}

export interface CurveMetrics {
  /** Sampled points `(t, y)` over `t ∈ [0, 1]`. */
  points: Array<{ t: number; y: number }>;
  /** Maximum value reached (e.g. `1.16` means 16% overshoot). */
  maxY: number;
  /** Minimum value reached (e.g. `-0.08` means 8% anticipation undershoot). */
  minY: number;
  /** Overshoot percentage above 1 (0 if none). */
  overshootPercent: number;
  /** Normalized time `t ∈ [0, 1]` after which curve stays within 1% of 1 (for springs). */
  settleProgress: number;
  /** Estimated settling time in seconds given `segmentSeconds`. */
  settleSeconds: number;
}

const NAMED_TO_CUBIC: Record<string, [number, number, number, number]> = {
  "": [0, 0, 1, 1],
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
  quadIn: [0.333, 0, 0.667, 0.333],
  quadOut: [0.333, 0.667, 0.667, 1],
};

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function clampHandleX(x: number): number {
  return round3(Math.max(0, Math.min(1, x)));
}

export function clampHandleY(y: number): number {
  return round3(Math.max(-0.65, Math.min(1.65, y)));
}

/** Formats cubic control points into an Agimator easing string (collapsing exact named curves). */
export function formatCubicEasing(x1: number, y1: number, x2: number, y2: number): string {
  const cx1 = clampHandleX(x1);
  const cy1 = clampHandleY(y1);
  const cx2 = clampHandleX(x2);
  const cy2 = clampHandleY(y2);
  for (const [name, pts] of Object.entries(NAMED_TO_CUBIC)) {
    if (name === "") continue;
    if (
      Math.abs(pts[0] - cx1) < 0.002 &&
      Math.abs(pts[1] - cy1) < 0.002 &&
      Math.abs(pts[2] - cx2) < 0.002 &&
      Math.abs(pts[3] - cy2) < 0.002
    ) {
      return name === "linear" ? "" : name;
    }
  }
  return `cubic(${round2(cx1)}, ${round2(cy1)}, ${round2(cx2)}, ${round2(cy2)})`;
}

/** Formats a UIKit-style spring easing string. */
export function formatSpringEasing(damping: number, velocity = 0): string {
  const d = round2(Math.max(0.05, Math.min(0.99, damping)));
  const v = round2(Math.max(-10, Math.min(10, velocity)));
  return Math.abs(v) < 0.01 ? `spring(${d})` : `spring(${d}, ${v})`;
}

/** Formats a SwiftUI-style springResponse easing string. */
export function formatSpringResponseEasing(response: number, dampingFraction: number): string {
  const r = round2(Math.max(0.05, Math.min(2.5, response)));
  const z = round2(Math.max(0.05, Math.min(1.5, dampingFraction)));
  return `springResponse(${r}, ${z})`;
}

/** Parses any Agimator easing spec into structured editable curve parameters. */
export function parseCurveSpec(rawSpec: string | undefined): ParsedCurve {
  const s = (rawSpec ?? "").trim();
  const baseCubic: [number, number, number, number] = [0.25, 0.1, 0.25, 1];
  const baseSpring = { damping: 0.68, velocity: 0 };
  const baseSpringResponse = { response: 0.35, dampingFraction: 0.72 };

  if (s === "hold") {
    return { mode: "hold", cubic: baseCubic, spring: baseSpring, springResponse: baseSpringResponse, canonical: "hold" };
  }

  if (s in NAMED_TO_CUBIC) {
    const pts = [...NAMED_TO_CUBIC[s]!] as [number, number, number, number];
    return {
      mode: "cubic",
      cubic: pts,
      spring: baseSpring,
      springResponse: baseSpringResponse,
      canonical: s === "linear" ? "" : s,
    };
  }

  const compact = s.replace(/\s+/g, "");
  const cubicMatch = /^cubic\(([^)]+)\)$/.exec(compact);
  if (cubicMatch) {
    const nums = cubicMatch[1]!.split(",").map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite)) {
      const pts: [number, number, number, number] = [
        clampHandleX(nums[0]!),
        clampHandleY(nums[1]!),
        clampHandleX(nums[2]!),
        clampHandleY(nums[3]!),
      ];
      return {
        mode: "cubic",
        cubic: pts,
        spring: baseSpring,
        springResponse: baseSpringResponse,
        canonical: formatCubicEasing(...pts),
      };
    }
  }

  const springMatch = /^spring\(([^)]+)\)$/.exec(compact);
  if (springMatch) {
    const nums = springMatch[1]!.split(",").map(Number);
    if ((nums.length === 1 || nums.length === 2) && nums.every(Number.isFinite) && nums[0]! > 0) {
      const damping = Math.max(0.05, Math.min(0.99, nums[0]!));
      const velocity = nums[1] ?? 0;
      return {
        mode: "spring",
        cubic: baseCubic,
        spring: { damping, velocity },
        springResponse: baseSpringResponse,
        canonical: formatSpringEasing(damping, velocity),
      };
    }
  }

  const respMatch = /^springResponse\(([^)]+)\)$/.exec(compact);
  if (respMatch) {
    const nums = respMatch[1]!.split(",").map(Number);
    if (nums.length === 2 && nums.every(Number.isFinite) && nums[0]! > 0 && nums[1]! > 0) {
      const response = Math.max(0.05, Math.min(2.5, nums[0]!));
      const dampingFraction = Math.max(0.05, Math.min(1.5, nums[1]!));
      return {
        mode: "springResponse",
        cubic: baseCubic,
        spring: baseSpring,
        springResponse: { response, dampingFraction },
        canonical: formatSpringResponseEasing(response, dampingFraction),
      };
    }
  }

  return { mode: "cubic", cubic: [0, 0, 1, 1], spring: baseSpring, springResponse: baseSpringResponse, canonical: "" };
}

/**
 * Evaluates an easing curve using the exact runtime `parseEasing()` evaluator
 * and returns sampled points plus overshoot & settling diagnostics.
 */
export function evaluateCurveMetrics(spec: string | undefined, segmentSeconds = 0.5, steps = 96): CurveMetrics {
  const safeSeconds = Math.max(0.05, segmentSeconds);
  let easing;
  try {
    easing = parseEasing(spec?.trim() ? spec.trim() : undefined);
  } catch {
    easing = parseEasing(undefined);
  }

  const points: Array<{ t: number; y: number }> = [];
  let maxY = 0;
  let minY = 1;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const y = easing.isHold ? (t >= 1 ? 1 : 0) : easing.progress(t, safeSeconds);
    points.push({ t, y });
    if (y > maxY) maxY = y;
    if (y < minY) minY = y;
  }

  // Find last index outside 1% band around 1.0
  let settleIdx = steps;
  for (let i = steps; i >= 0; i -= 1) {
    if (Math.abs(points[i]!.y - 1) > 0.015) {
      settleIdx = Math.min(steps, i + 1);
      break;
    }
    if (i === 0) settleIdx = 0;
  }

  const settleProgress = settleIdx / steps;
  return {
    points,
    maxY,
    minY,
    overshootPercent: maxY > 1.001 ? Math.round((maxY - 1) * 100) : 0,
    settleProgress,
    settleSeconds: round3(settleProgress * safeSeconds),
  };
}
