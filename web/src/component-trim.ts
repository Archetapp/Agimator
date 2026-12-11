/**
 * Stroke trim windows (spec components §3.1). `trim` and `trimEnd` both end a stroke: the end is
 * `trim + trimEnd − 1` (either alone is the end; both default to 1). `trimStart` starts it, and
 * `trimOffset` slides the whole window along, wrapping past the outline's start.
 *
 * Swift `BBATrim`, Kotlin `ComponentTrim` and Dart `ComponentTrim` port this file.
 */

type LookLike = Record<string, unknown>;

const num = (look: LookLike, field: string, fallback: number): number => (typeof look[field] === "number" ? (look[field] as number) : fallback);

/** `value` wrapped into `[0, 1)`. */
export function wrapUnit(value: number): number {
  const wrapped = value - Math.floor(value);
  return wrapped >= 1 ? 0 : wrapped;
}

/** The stroke's end before any offset: `trim + (trimEnd − 1)`, so a file with only `trim` keeps its exact value. */
export function trimEndValue(look: LookLike): number {
  return num(look, "trim", 1) + (num(look, "trimEnd", 1) - 1);
}

/**
 * A solid's stroke window (rects and ellipses, measured clockwise from 12 o'clock): where it starts in `[0, 1)`
 * and how much of the way round it runs in `[0, 1]`. Start and end may run past 12 o'clock; `trimOffset` adds to both.
 */
export function solidTrim(look: LookLike): { start: number; length: number } {
  const from = num(look, "trimStart", 0);
  const length = Math.min(1, Math.max(0, trimEndValue(look) - from));
  return { start: wrapUnit(from + num(look, "trimOffset", 0)), length };
}

/**
 * A path's stroke pieces as `[start, end]` fractions of its length from its first point. `trimStart` and the end are
 * clamped to `[0, 1]` first (as `CAShapeLayer` clamps `strokeStart` and `strokeEnd`); then `trimOffset` slides the
 * window, and a window that runs past the end wraps round to the start as a second piece. Empty when nothing draws.
 */
export function pathTrimSegments(look: LookLike): Array<[number, number]> {
  const start = Math.max(0, Math.min(1, num(look, "trimStart", 0)));
  const end = Math.max(0, Math.min(1, trimEndValue(look)));
  if (end <= start) return [];
  const offset = num(look, "trimOffset", 0);
  if (offset === 0) return [[start, end]];
  const length = end - start;
  if (length >= 1) return [[0, 1]];
  const from = wrapUnit(start + offset);
  const to = from + length;
  if (to <= 1 + 1e-12) return [[from, Math.min(1, to)]];
  return [[from, 1], [0, to - 1]];
}
