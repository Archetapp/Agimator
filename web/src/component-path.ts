/**
 * Canonical SVG path parser, cubic Bézier normalizer, and morph interpolator (spec §3.9).
 *
 * Every runtime (Web, Swift, Android/Kotlin, Flutter/Dart, React Native) runs this exact
 * algorithm so `path.d` state transitions, timeline crossfades, and timeline tracks produce
 * byte-for-byte identical morphed outlines everywhere.
 */

/** One absolute cubic Bézier segment from the previous point to `(x, y)`. */
export interface CubicSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x: number;
  y: number;
}

/** One normalized subpath consisting solely of cubic Bézier segments. */
export interface CubicSubpath {
  startX: number;
  startY: number;
  segments: CubicSegment[];
  closed: boolean;
}

const PATH_DATA_CHARS = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+\-eE]+$/;
const PATH_DATA_START = /^\s*[Mm]/;
const COMMAND_CHARS = "MmLlHhVvCcSsQqTtAaZz";

/** True when `raw` is a syntactically valid SVG path data string starting with `M`/`m`. */
export function isValidPathData(raw: unknown): raw is string {
  return typeof raw === "string" && PATH_DATA_CHARS.test(raw) && PATH_DATA_START.test(raw);
}

class PathReader {
  index = 0;

  constructor(private readonly text: string) {}

  peek(): string | undefined {
    return this.index < this.text.length ? this.text[this.index] : undefined;
  }

  skipSeparators(): void {
    while (this.index < this.text.length) {
      const ch = this.text[this.index]!;
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === ",") {
        this.index += 1;
      } else {
        break;
      }
    }
  }

  number(): number | null {
    this.skipSeparators();
    const begin = this.index;
    const sign = this.peek();
    if (sign === "+" || sign === "-") this.index += 1;
    let digits = false;
    let dot = false;
    while (this.index < this.text.length) {
      const ch = this.text[this.index]!;
      if (ch >= "0" && ch <= "9") {
        digits = true;
      } else if (ch === "." && !dot) {
        dot = true;
      } else {
        break;
      }
      this.index += 1;
    }
    if (digits && (this.peek() === "e" || this.peek() === "E")) {
      const mark = this.index;
      this.index += 1;
      if (this.peek() === "+" || this.peek() === "-") this.index += 1;
      let exponent = false;
      while (this.index < this.text.length && this.text[this.index]! >= "0" && this.text[this.index]! <= "9") {
        exponent = true;
        this.index += 1;
      }
      if (!exponent) this.index = mark;
    }
    if (!digits) {
      this.index = begin;
      return null;
    }
    const parsed = Number(this.text.slice(begin, this.index));
    return Number.isFinite(parsed) ? parsed : null;
  }

  numbers(count: number): number[] | null {
    const out: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const val = this.number();
      if (val === null) return null;
      out.push(val);
    }
    return out;
  }

  /** An arc's seven parameters; flags may be packed without separators (e.g. `a1 1 0 01 2 2`). */
  arc(): number[] | null {
    const head = this.numbers(3);
    if (!head) return null;
    for (let i = 0; i < 2; i += 1) {
      this.skipSeparators();
      const flag = this.peek();
      if (flag !== "0" && flag !== "1") return null;
      head.push(flag === "1" ? 1 : 0);
      this.index += 1;
    }
    const tail = this.numbers(2);
    if (!tail) return null;
    return [...head, ...tail];
  }
}

function lineToCubic(fromX: number, fromY: number, toX: number, toY: number): CubicSegment {
  return {
    x1: fromX + (toX - fromX) / 3,
    y1: fromY + (toY - fromY) / 3,
    x2: fromX + (2 * (toX - fromX)) / 3,
    y2: fromY + (2 * (toY - fromY)) / 3,
    x: toX,
    y: toY,
  };
}

/** Converts an SVG elliptical arc to exact cubic Bézier segments (SVG 1.1 Appendix F.6). */
function arcToCubics(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  radiusX: number,
  radiusY: number,
  rotation: number,
  large: boolean,
  sweep: boolean,
): CubicSegment[] {
  let rx = Math.abs(radiusX);
  let ry = Math.abs(radiusY);
  if (rx < 1e-9 || ry < 1e-9 || (fromX === toX && fromY === toY)) {
    return [lineToCubic(fromX, fromY, toX, toY)];
  }
  const phi = (rotation * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx = (fromX - toX) / 2;
  const dy = (fromY - toY) / 2;
  const x1 = cosPhi * dx + sinPhi * dy;
  const y1 = -sinPhi * dx + cosPhi * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }
  const numerator = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const denominator = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const root = Math.sqrt(Math.max(0, numerator) / denominator) * (large === sweep ? -1 : 1);
  const cx1 = (root * rx * y1) / ry;
  const cy1 = (-root * ry * x1) / rx;
  const cx = cosPhi * cx1 - sinPhi * cy1 + (fromX + toX) / 2;
  const cy = sinPhi * cx1 + cosPhi * cy1 + (fromY + toY) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const start = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const count = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2)));
  const step = delta / count;
  const handle = (4 / 3) * Math.tan(step / 4);
  const point = (theta: number): [number, number] => [
    cx + rx * Math.cos(theta) * cosPhi - ry * Math.sin(theta) * sinPhi,
    cy + rx * Math.cos(theta) * sinPhi + ry * Math.sin(theta) * cosPhi,
  ];
  const tangent = (theta: number): [number, number] => [
    -rx * Math.sin(theta) * cosPhi - ry * Math.cos(theta) * sinPhi,
    -rx * Math.sin(theta) * sinPhi + ry * Math.cos(theta) * cosPhi,
  ];
  const out: CubicSegment[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = start + i * step;
    const b = a + step;
    const p0 = point(a);
    const d0 = tangent(a);
    const p1 = point(b);
    const d1 = tangent(b);
    const end: [number, number] = i === count - 1 ? [toX, toY] : p1;
    out.push({
      x1: p0[0] + handle * d0[0],
      y1: p0[1] + handle * d0[1],
      x2: p1[0] - handle * d1[0],
      y2: p1[1] - handle * d1[1],
      x: end[0],
      y: end[1],
    });
  }
  return out;
}

/**
 * Parses an SVG path `d` string into normalized absolute cubic Bézier subpaths.
 * Every `L/H/V/Q/T/A/S` command is converted to exact absolute cubic segments,
 * and every subpath is guaranteed to have at least one segment.
 */
export function parseSvgSubpaths(source: string): CubicSubpath[] {
  const reader = new PathReader(source);
  const subpaths: CubicSubpath[] = [];
  let active: CubicSubpath | null = null;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastControl: [number, number] | null = null;
  let lastQuad: [number, number] | null = null;
  let command = "";

  const ensureSubpath = () => {
    if (!active) {
      active = { startX: cx, startY: cy, segments: [], closed: false };
      subpaths.push(active);
    }
    return active;
  };

  while (true) {
    reader.skipSeparators();
    const next = reader.peek();
    if (next === undefined) break;
    if (COMMAND_CHARS.includes(next)) {
      command = next;
      reader.index += 1;
    } else if (!command) {
      break;
    }
    const relative = command >= "a" && command <= "z";
    const baseX = relative ? cx : 0;
    const baseY = relative ? cy : 0;
    const upper = command.toUpperCase();
    let control: [number, number] | null = null;
    let quad: [number, number] | null = null;

    if (upper === "Z") {
      if (active) {
        if (Math.hypot(cx - sx, cy - sy) > 1e-6) {
          active.segments.push(lineToCubic(cx, cy, sx, sy));
        }
        active.closed = true;
      }
      cx = sx;
      cy = sy;
      command = "";
    } else if (upper === "M" || upper === "L") {
      const vals = reader.numbers(2);
      if (!vals) break;
      const nx = baseX + vals[0]!;
      const ny = baseY + vals[1]!;
      if (upper === "M") {
        active = { startX: nx, startY: ny, segments: [], closed: false };
        subpaths.push(active);
        sx = nx;
        sy = ny;
        cx = nx;
        cy = ny;
        command = relative ? "l" : "L";
      } else {
        ensureSubpath().segments.push(lineToCubic(cx, cy, nx, ny));
        cx = nx;
        cy = ny;
      }
    } else if (upper === "H") {
      const vals = reader.numbers(1);
      if (!vals) break;
      const nx = (relative ? cx : 0) + vals[0]!;
      ensureSubpath().segments.push(lineToCubic(cx, cy, nx, cy));
      cx = nx;
    } else if (upper === "V") {
      const vals = reader.numbers(1);
      if (!vals) break;
      const ny = (relative ? cy : 0) + vals[0]!;
      ensureSubpath().segments.push(lineToCubic(cx, cy, cx, ny));
      cy = ny;
    } else if (upper === "C" || upper === "S") {
      const smooth = upper === "S";
      const vals = reader.numbers(smooth ? 4 : 6);
      if (!vals) break;
      const x1 = smooth ? (lastControl ? 2 * cx - lastControl[0] : cx) : baseX + vals[0]!;
      const y1 = smooth ? (lastControl ? 2 * cy - lastControl[1] : cy) : baseY + vals[1]!;
      const offset = smooth ? 0 : 2;
      const x2 = baseX + vals[offset]!;
      const y2 = baseY + vals[offset + 1]!;
      const nx = baseX + vals[offset + 2]!;
      const ny = baseY + vals[offset + 3]!;
      ensureSubpath().segments.push({ x1, y1, x2, y2, x: nx, y: ny });
      control = [x2, y2];
      cx = nx;
      cy = ny;
    } else if (upper === "Q" || upper === "T") {
      const smooth = upper === "T";
      const vals = reader.numbers(smooth ? 2 : 4);
      if (!vals) break;
      const qx: number = smooth ? (lastQuad ? 2 * cx - lastQuad[0] : cx) : baseX + vals[0]!;
      const qy: number = smooth ? (lastQuad ? 2 * cy - lastQuad[1] : cy) : baseY + vals[1]!;
      const offset = smooth ? 0 : 2;
      const nx = baseX + vals[offset]!;
      const ny = baseY + vals[offset + 1]!;
      ensureSubpath().segments.push({
        x1: cx + (2 / 3) * (qx - cx),
        y1: cy + (2 / 3) * (qy - cy),
        x2: nx + (2 / 3) * (qx - nx),
        y2: ny + (2 / 3) * (qy - ny),
        x: nx,
        y: ny,
      });
      quad = [qx, qy];
      cx = nx;
      cy = ny;
    } else if (upper === "A") {
      const vals = reader.arc();
      if (!vals) break;
      const nx = baseX + vals[5]!;
      const ny = baseY + vals[6]!;
      ensureSubpath().segments.push(
        ...arcToCubics(cx, cy, nx, ny, vals[0]!, vals[1]!, vals[2]!, vals[3]! !== 0, vals[4]! !== 0),
      );
      cx = nx;
      cy = ny;
    } else {
      break;
    }

    lastControl = control;
    lastQuad = quad;
  }

  for (const sub of subpaths) {
    if (sub.segments.length === 0) {
      sub.segments.push({
        x1: sub.startX,
        y1: sub.startY,
        x2: sub.startX,
        y2: sub.startY,
        x: sub.startX,
        y: sub.startY,
      });
    }
  }
  return subpaths;
}

function segmentStart(sub: CubicSubpath, index: number): [number, number] {
  if (index === 0) return [sub.startX, sub.startY];
  const prev = sub.segments[index - 1]!;
  return [prev.x, prev.y];
}

function controlPolygonLength(x0: number, y0: number, seg: CubicSegment): number {
  return (
    Math.hypot(seg.x1 - x0, seg.y1 - y0) +
    Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1) +
    Math.hypot(seg.x - seg.x2, seg.y - seg.y2)
  );
}

/** Exact De Casteljau midpoint subdivision of a cubic Bézier segment at u = 0.5. */
function splitCubicHalf(x0: number, y0: number, seg: CubicSegment): [CubicSegment, CubicSegment] {
  const x01 = (x0 + seg.x1) * 0.5;
  const y01 = (y0 + seg.y1) * 0.5;
  const x12 = (seg.x1 + seg.x2) * 0.5;
  const y12 = (seg.y1 + seg.y2) * 0.5;
  const x23 = (seg.x2 + seg.x) * 0.5;
  const y23 = (seg.y2 + seg.y) * 0.5;
  const x012 = (x01 + x12) * 0.5;
  const y012 = (y01 + y12) * 0.5;
  const x123 = (x12 + x23) * 0.5;
  const y123 = (y12 + y23) * 0.5;
  const mx = (x012 + x123) * 0.5;
  const my = (y012 + y123) * 0.5;
  return [
    { x1: x01, y1: y01, x2: x012, y2: y012, x: mx, y: my },
    { x1: x123, y1: y123, x2: x23, y2: y23, x: seg.x, y: seg.y },
  ];
}

/** Raises `sub`'s segment count to `targetCount` via repeated midpoint subdivision of the longest segment. */
function subdivideSubpath(sub: CubicSubpath, targetCount: number): CubicSubpath {
  if (sub.segments.length >= targetCount) return sub;
  const segments = sub.segments.slice();
  while (segments.length < targetCount) {
    let bestIdx = 0;
    let bestLen = -1;
    let px = sub.startX;
    let py = sub.startY;
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const len = controlPolygonLength(px, py, seg);
      if (len > bestLen + 1e-9) {
        bestLen = len;
        bestIdx = i;
      }
      px = seg.x;
      py = seg.y;
    }
    const [sx, sy] = bestIdx === 0 ? [sub.startX, sub.startY] : [segments[bestIdx - 1]!.x, segments[bestIdx - 1]!.y];
    const [left, right] = splitCubicHalf(sx, sy, segments[bestIdx]!);
    segments.splice(bestIdx, 1, left, right);
  }
  return { startX: sub.startX, startY: sub.startY, segments, closed: sub.closed };
}

/** Reverses a closed cubic subpath in place (preserving the exact same geometry with opposite winding). */
function reverseClosedSubpath(sub: CubicSubpath): CubicSubpath {
  const n = sub.segments.length;
  const reversed: CubicSegment[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const srcIdx = n - 1 - i;
    const seg = sub.segments[srcIdx]!;
    const [prevX, prevY] = segmentStart(sub, srcIdx);
    reversed[i] = { x1: seg.x2, y1: seg.y2, x2: seg.x1, y2: seg.y1, x: prevX, y: prevY };
  }
  const last = sub.segments[n - 1]!;
  return { startX: last.x, startY: last.y, segments: reversed, closed: sub.closed };
}

/** Cyclically rotates a closed cubic subpath so segment `shift` becomes segment 0. */
function rotateClosedSubpath(sub: CubicSubpath, shift: number): CubicSubpath {
  const n = sub.segments.length;
  const r = ((shift % n) + n) % n;
  if (r === 0) return sub;
  const [sx, sy] = segmentStart(sub, r);
  const rotated: CubicSegment[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    rotated[i] = sub.segments[(r + i) % n]!;
  }
  return { startX: sx, startY: sy, segments: rotated, closed: sub.closed };
}

/** Squared control-point + anchor travel cost between two equal-length subpaths. */
function alignmentCost(a: CubicSubpath, b: CubicSubpath): number {
  let cost = 0;
  for (let i = 0; i < a.segments.length; i += 1) {
    const sa = a.segments[i]!;
    const sb = b.segments[i]!;
    const dx1 = sa.x1 - sb.x1;
    const dy1 = sa.y1 - sb.y1;
    const dx2 = sa.x2 - sb.x2;
    const dy2 = sa.y2 - sb.y2;
    const dx = sa.x - sb.x;
    const dy = sa.y - sb.y;
    cost += dx1 * dx1 + dy1 * dy1 + dx2 * dx2 + dy2 * dy2 + dx * dx + dy * dy;
  }
  return cost;
}

/** Aligns closed subpath `b` to `a` by testing every cyclic rotation in both forward and reversed winding. */
function alignClosedSubpath(a: CubicSubpath, b: CubicSubpath): CubicSubpath {
  const n = a.segments.length;
  let best = b;
  let bestCost = alignmentCost(a, b);
  for (let shift = 1; shift < n; shift += 1) {
    const candidate = rotateClosedSubpath(b, shift);
    const cost = alignmentCost(a, candidate);
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      best = candidate;
    }
  }
  const rev = reverseClosedSubpath(b);
  for (let shift = 0; shift < n; shift += 1) {
    const candidate = rotateClosedSubpath(rev, shift);
    const cost = alignmentCost(a, candidate);
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      best = candidate;
    }
  }
  return best;
}

function collapsedSubpathFor(reference: CubicSubpath): CubicSubpath {
  let minX = reference.startX;
  let maxX = reference.startX;
  let minY = reference.startY;
  let maxY = reference.startY;
  for (const seg of reference.segments) {
    if (seg.x < minX) minX = seg.x;
    if (seg.x > maxX) maxX = seg.x;
    if (seg.y < minY) minY = seg.y;
    if (seg.y > maxY) maxY = seg.y;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  return {
    startX: cx,
    startY: cy,
    segments: [{ x1: cx, y1: cy, x2: cx, y2: cy, x: cx, y: cy }],
    closed: reference.closed,
  };
}

function fmt(value: number): string {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/** Serializes normalized cubic subpaths back to a canonical SVG path `d` string. */
export function serializeSvgSubpaths(subpaths: CubicSubpath[]): string {
  const parts: string[] = [];
  for (const sub of subpaths) {
    let out = `M${fmt(sub.startX)} ${fmt(sub.startY)}`;
    for (const seg of sub.segments) {
      out += ` C${fmt(seg.x1)} ${fmt(seg.y1)} ${fmt(seg.x2)} ${fmt(seg.y2)} ${fmt(seg.x)} ${fmt(seg.y)}`;
    }
    if (sub.closed) out += " Z";
    parts.push(out);
  }
  return parts.join(" ");
}

interface MorphPair {
  from: CubicSubpath[];
  to: CubicSubpath[];
}

const pairCache = new Map<string, MorphPair | null>();

function prepareMorphPair(fromD: string, toD: string): MorphPair | null {
  const key = `${fromD}\u0000${toD}`;
  const cached = pairCache.get(key);
  if (cached !== undefined) return cached;

  const rawFrom = parseSvgSubpaths(fromD);
  const rawTo = parseSvgSubpaths(toD);
  if (rawFrom.length === 0 || rawTo.length === 0) {
    if (pairCache.size > 256) pairCache.clear();
    pairCache.set(key, null);
    return null;
  }

  const count = Math.max(rawFrom.length, rawTo.length);
  const alignedFrom: CubicSubpath[] = [];
  const alignedTo: CubicSubpath[] = [];
  for (let i = 0; i < count; i += 1) {
    const aRaw = rawFrom[i] ?? collapsedSubpathFor(rawTo[i]!);
    const bRaw = rawTo[i] ?? collapsedSubpathFor(rawFrom[i]!);
    const segCount = Math.max(aRaw.segments.length, bRaw.segments.length);
    const a = subdivideSubpath(aRaw, segCount);
    let b = subdivideSubpath(bRaw, segCount);
    if (a.closed && b.closed) {
      b = alignClosedSubpath(a, b);
    }
    alignedFrom.push(a);
    alignedTo.push(b);
  }

  const pair: MorphPair = { from: alignedFrom, to: alignedTo };
  if (pairCache.size > 256) pairCache.clear();
  pairCache.set(key, pair);
  return pair;
}

/**
 * Smoothly morphs between two SVG path `d` strings at normalized progress `progress`
 * (including spring overshoot below 0 or above 1). Identical endpoints or exact 0/1
 * return the original strings unchanged; unparseable paths fall back to a midpoint snap.
 */
export function interpolatePathData(fromD: string, toD: string, progress: number): string {
  if (fromD === toD) return toD;
  if (progress === 0) return fromD;
  if (progress === 1) return toD;
  if (!fromD || !toD) return progress < 0.5 ? fromD : toD;

  const pair = prepareMorphPair(fromD, toD);
  if (!pair) return progress < 0.5 ? fromD : toD;

  const out: CubicSubpath[] = new Array(pair.from.length);
  for (let i = 0; i < pair.from.length; i += 1) {
    const a = pair.from[i]!;
    const b = pair.to[i]!;
    const segments: CubicSegment[] = new Array(a.segments.length);
    for (let j = 0; j < a.segments.length; j += 1) {
      const sa = a.segments[j]!;
      const sb = b.segments[j]!;
      segments[j] = {
        x1: sa.x1 + (sb.x1 - sa.x1) * progress,
        y1: sa.y1 + (sb.y1 - sa.y1) * progress,
        x2: sa.x2 + (sb.x2 - sa.x2) * progress,
        y2: sa.y2 + (sb.y2 - sa.y2) * progress,
        x: sa.x + (sb.x - sa.x) * progress,
        y: sa.y + (sb.y - sa.y) * progress,
      };
    }
    out[i] = {
      startX: a.startX + (b.startX - a.startX) * progress,
      startY: a.startY + (b.startY - a.startY) * progress,
      segments,
      closed: a.closed || b.closed,
    };
  }
  return serializeSvgSubpaths(out);
}
