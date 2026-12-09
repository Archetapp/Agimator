/**
 * Rounded-rect outlines for every `cornerStyle` (spec components.md §3.7).
 *
 * This file is the reference for the curve; Swift `BBACorners` and Kotlin
 * `Corners` port it number for number, and `fixtures/corners.expected.json`
 * holds the outlines all three must produce.
 *
 * - `circular`: quarter-circle corners (cubic approximation, `KAPPA`).
 * - `continuous`: what Core Animation draws for `cornerCurve = .continuous`.
 * - `continuousPath`: what `UIBezierPath(roundedRect:cornerRadius:)` returns.
 *
 * Both continuous styles are Apple's corner while the rect is roomy (each half
 * side at least `REACH` radii). They differ when a side is shorter than that,
 * as on a one-line chat bubble or a 36pt chip.
 */

export type CornerStyle = "circular" | "continuous" | "continuousPath";

export const CORNER_STYLES: readonly CornerStyle[] = ["circular", "continuous", "continuousPath"];

/** One outline command in points: `M x y`, `L x y`, `C x1 y1 x2 y2 x y`, or `Z`. */
export type OutlineSegment = ["M", number, number] | ["L", number, number] | ["C", number, number, number, number, number, number] | ["Z"];

type Point = [number, number];

/** A quarter circle's cubic handle as a fraction of the radius. */
export const KAPPA = 0.5522847498;

/** How far Apple's continuous corner reaches along each edge, in radii. */
export const REACH = 1.528665;

/**
 * Apple's continuous corner, in radii from the corner: the edge's tangent point,
 * two handles, the end of the first curve, and the handle the middle curve leaves
 * it by. The other half mirrors it across the diagonal. Read from
 * `UIBezierPath(roundedRect:cornerRadius:)` (iOS 17 to 27, identical).
 */
const APPLE_SIDE: Point[] = [[REACH, 0], [1.08849296, 0], [0.86840694, 0], [0.63149379, 0.07491139]];
const APPLE_MIDDLE: Point = [0.37282383, 0.16905956];

/**
 * `UIBezierPath`'s corner when one half side `H` is under `REACH` radii, in units of `H`
 * (it no longer depends on the radius): from the long edge round to the middle of the short side.
 */
const PILL_LONG: Point[] = [[1.06974281, 0], [0.84965679, 0], [0.61274364, 0.07491139]];
const PILL_MIDDLE: Point[] = [[0.2448578, 0.2088109], [0, 0.5585041], [0, 0.95]];
/** Where the pill corner meets the long edge when the path leaves the corner along it. */
const PILL_END = 1.50991483;

/**
 * Core Animation's middle-curve handle for a side by how far each side's
 * transition has shrunk (`t` 1: Apple's, 0: none, the corner is a circular arc
 * there). Keyed `[this side's t][the other side's t]`; between, bilinear.
 */
const LAYER_MIDDLE: Record<"00" | "01" | "10" | "11", Point> = {
  "11": APPLE_MIDDLE,
  "10": [0.25273972, 0.22578691],
  "01": [0.59057, 0],
  "00": [1 - KAPPA, 0],
};

/** One corner in its own frame: `u` runs back along the edge the outline arrives by, `v` along the edge it leaves by. Starts on the arriving edge, then whole cubics. */
type LocalCorner = Point[];

function lerp(a: Point, b: Point, t: number): Point {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function scaled(points: Point[], k: number): Point[] {
  return points.map(([u, v]) => [u * k, v * k]);
}

function swap([u, v]: Point): Point {
  return [v, u];
}

/** A quarter circle of radius `r`. */
function circularCorner(r: number): LocalCorner {
  return [[r, 0], [r * (1 - KAPPA), 0], [0, r * (1 - KAPPA)], [0, r]];
}

/** Apple's continuous corner of radius `r`. */
function appleCorner(r: number): LocalCorner {
  const side = [...APPLE_SIDE, APPLE_MIDDLE];
  const back = side.map(swap).reverse();
  return scaled([...side, ...back], r);
}

/** How much of a side's transition Core Animation keeps when that half side is `q` radii long. */
function layerTransition(q: number): number {
  return Math.max(0, Math.min(1, (q - 1) / (REACH - 1)));
}

/** One side of a Core Animation corner: tangent point, two handles, curve end, middle handle. */
function layerSide(t: number, other: number): Point[] {
  const flat: Point = [1, 0];
  const side = APPLE_SIDE.map((point) => lerp(flat, point, t));
  const middle = lerp(lerp(LAYER_MIDDLE["00"], LAYER_MIDDLE["10"], t), lerp(LAYER_MIDDLE["01"], LAYER_MIDDLE["11"], t), other);
  return [...side, middle];
}

/** Core Animation's `cornerCurve = .continuous` corner of radius `r` with half sides `arriving` and `leaving` long. */
function layerCorner(r: number, arriving: number, leaving: number): LocalCorner {
  if (r <= 0) return circularCorner(0);
  const tIn = layerTransition(arriving / r);
  const tOut = layerTransition(leaving / r);
  const first = layerSide(tIn, tOut);
  const second = layerSide(tOut, tIn).map(swap).reverse();
  return scaled([...first, ...second], r);
}

/**
 * `UIBezierPath(roundedRect:cornerRadius:)`'s corner of radius `r` with half sides
 * `arriving` and `leaving` long, the outline running clockwise. With one half side
 * short, the corner is the pill profile scaled to that half side; UIKit starts it
 * `REACH` radii along the long edge when the outline arrives by that edge, and ends
 * it at `PILL_END` when it leaves by it. With both short, the rect is a stadium.
 */
function pathCorner(r: number, arriving: number, leaving: number): LocalCorner {
  if (r <= 0) return circularCorner(0);
  const reach = REACH * r;
  const shortIn = arriving < reach;
  const shortOut = leaving < reach;
  if (!shortIn && !shortOut) return appleCorner(r);
  if (shortIn && shortOut) return circularCorner(Math.min(arriving, leaving));
  const h = Math.min(arriving, leaving);
  const middleEnd: Point = [0, 0.95 * h];
  const longFirst: LocalCorner = [[reach, 0], ...scaled([...PILL_LONG, ...PILL_MIDDLE], h), middleEnd, [0, h], [0, h]];
  if (!shortIn) return longFirst;
  const mirrored = longFirst.map(swap).reverse();
  mirrored[mirrored.length - 1] = [0, PILL_END * h];
  return mirrored;
}

/**
 * The outline of a `width` × `height` rect at `(x, y)` with `corners`
 * `[topLeft, topRight, bottomRight, bottomLeft]`, each clamped to half the
 * shorter side. It starts at 12 o'clock and runs clockwise (y down), so a
 * trimmed stroke can follow it, and ends closed.
 */
export function roundedRectOutline(x: number, y: number, width: number, height: number, corners: number[], style: CornerStyle): OutlineSegment[] {
  const w = Math.max(0, width);
  const h = Math.max(0, height);
  const limit = Math.min(w, h) / 2;
  const radius = (index: number) => Math.max(0, Math.min(limit, corners[index] ?? 0));
  const halfW = w / 2;
  const halfH = h / 2;
  const frames: Array<{ origin: Point; u: Point; v: Point; r: number; arriving: number; leaving: number }> = [
    { origin: [x + w, y], u: [-1, 0], v: [0, 1], r: radius(1), arriving: halfW, leaving: halfH },
    { origin: [x + w, y + h], u: [0, -1], v: [-1, 0], r: radius(2), arriving: halfH, leaving: halfW },
    { origin: [x, y + h], u: [1, 0], v: [0, -1], r: radius(3), arriving: halfW, leaving: halfH },
    { origin: [x, y], u: [0, 1], v: [1, 0], r: radius(0), arriving: halfH, leaving: halfW },
  ];
  const out: OutlineSegment[] = [["M", x + halfW, y]];
  for (const frame of frames) {
    const local =
      style === "continuous" ? layerCorner(frame.r, frame.arriving, frame.leaving)
      : style === "continuousPath" ? pathCorner(frame.r, frame.arriving, frame.leaving)
      : circularCorner(frame.r);
    const at = ([u, v]: Point): Point => [frame.origin[0] + frame.u[0] * u + frame.v[0] * v, frame.origin[1] + frame.u[1] * u + frame.v[1] * v];
    const points = local.map(at);
    out.push(["L", points[0]![0], points[0]![1]]);
    for (let index = 1; index + 2 < points.length; index += 3) {
      const [a, b, c] = [points[index]!, points[index + 1]!, points[index + 2]!];
      out.push(["C", a[0], a[1], b[0], b[1], c[0], c[1]]);
    }
  }
  out.push(["L", x + halfW, y], ["Z"]);
  return out;
}

/** The outline as SVG path data. */
export function outlineSvg(outline: OutlineSegment[], digits = 4): string {
  return outline.map(([op, ...values]) => op + values.map((value) => +value.toFixed(digits)).join(" ")).join(" ");
}

/** The outline sampled into points (each cubic at `steps` points), for solids' walls and shadows. */
export function sampleOutline(outline: OutlineSegment[], steps = 6): Point[] {
  const points: Point[] = [];
  let current: Point = [0, 0];
  for (const segment of outline) {
    if (segment[0] === "M" || segment[0] === "L") {
      current = [segment[1], segment[2]];
      points.push(current);
    } else if (segment[0] === "C") {
      const [, x1, y1, x2, y2, x, y] = segment;
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        const s = 1 - t;
        points.push([
          s * s * s * current[0] + 3 * s * s * t * x1 + 3 * s * t * t * x2 + t * t * t * x,
          s * s * s * current[1] + 3 * s * s * t * y1 + 3 * s * t * t * y2 + t * t * t * y,
        ]);
      }
      current = [x, y];
    }
  }
  return points;
}

/** True when a look's `cornerStyle` is drawn as an outline rather than the platform's circular rounding. */
export function isContinuous(style: unknown): style is "continuous" | "continuousPath" {
  return style === "continuous" || style === "continuousPath";
}
