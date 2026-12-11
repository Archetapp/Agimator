/**
 * Right-to-left mirroring of a component's looks (spec components §4.1).
 *
 * Under `rtl` the layout mirrors every frame in its parent (`layoutComponent`), and a part's look is read
 * along the same flipped axis: `translateX` runs toward the left and `anchorX` counts from the right edge,
 * so a slide-in or a bar growing from its start comes from the right. Drawings stay as authored unless the
 * part sets `mirrorInRTL`: then its own art is reflected too (path data, gradient, corner radii, a solid's
 * trim window, and the sense of `rotate` and `tiltY`). Text is never reflected: `textAlign` start is its right
 * edge, and each paragraph's direction comes from its first strong character, else the layout direction.
 *
 * Runtimes mirror the look they are about to draw, after state, transition, timeline and binding looks are
 * combined, so every source of motion mirrors alike. Swift `BBAMirror`, Kotlin `ComponentMirror` and Flutter `component_direction.dart` port this file.
 */
import type { Look, PartInfo, PartType } from "./component.js";
import { parseSvgSubpaths, serializeSvgSubpaths } from "./component-path.js";

/** Part types that may set `mirrorInRTL`. Text and images never reflect. */
export const MIRRORABLE_TYPES: readonly PartType[] = ["group", "rect", "ellipse", "path"];

const negate = (value: number): number => (value === 0 ? 0 : -value);
const num = (look: Look, field: string, fallback: number): number => (typeof look[field] === "number" ? (look[field] as number) : fallback);

const mirroredPaths = new Map<string, string>();

/** SVG path data reflected across the vertical center line of `viewBox`, in the canonical cubic form of spec §3.9. */
export function mirrorPathData(d: string, viewBox: readonly number[]): string {
  if (d.trim() === "") return d;
  const axis = 2 * (viewBox[0] ?? 0) + (viewBox[2] ?? 0);
  const key = `${axis}|${d}`;
  const cached = mirroredPaths.get(key);
  if (cached !== undefined) return cached;
  const flip = (x: number) => axis - x;
  const mirrored = serializeSvgSubpaths(
    parseSvgSubpaths(d).map((sub) => ({
      startX: flip(sub.startX),
      startY: sub.startY,
      closed: sub.closed,
      segments: sub.segments.map((seg) => ({ x1: flip(seg.x1), y1: seg.y1, x2: flip(seg.x2), y2: seg.y2, x: flip(seg.x), y: seg.y })),
    })),
  );
  if (mirroredPaths.size >= 512) mirroredPaths.clear();
  mirroredPaths.set(key, mirrored);
  return mirrored;
}

/** One part's look as drawn under `rtl`: positions read from the right, and its art reflected when it sets `mirrorInRTL`. */
export function mirrorLook(look: Look, type: PartType): Look {
  const out: Look = { ...look };
  if (typeof look.translateX === "number") out.translateX = negate(look.translateX);
  if (typeof look.anchorX === "number") out.anchorX = 1 - look.anchorX;
  if (look.mirrorInRTL !== 1) return out;
  if (typeof look.rotate === "number") out.rotate = negate(look.rotate);
  if (typeof look.tiltY === "number") out.tiltY = negate(look.tiltY);
  const gradient = look.gradient;
  if (Array.isArray(gradient) && gradient.length >= 5) {
    out.gradient = [gradient[0]!, 1 - gradient[1]!, gradient[2]!, 1 - gradient[3]!, ...gradient.slice(4)];
  }
  const corners = look.cornerRadius;
  if (Array.isArray(corners) && corners.length === 4) out.cornerRadius = [corners[1]!, corners[0]!, corners[3]!, corners[2]!];
  if (type === "rect" || type === "ellipse") {
    // The outline is symmetric about its vertical axis, so the point `s` of the way round clockwise from
    // 12 o'clock reflects to `1 − s`: the window [start, end] becomes [1 − end, 1 − start], sliding the other way.
    const start = num(look, "trimStart", 0);
    const end = num(look, "trim", 1) + num(look, "trimEnd", 1) - 1;
    out.trimStart = 1 - end;
    out.trim = 1 - start;
    out.trimEnd = 1;
    out.trimOffset = negate(num(look, "trimOffset", 0));
  }
  if (type === "path" && typeof look.d === "string" && Array.isArray(look.viewBox)) {
    out.d = mirrorPathData(look.d, look.viewBox as number[]);
  }
  return out;
}

/** Every part's look as drawn under `rtl` (see `mirrorLook`). */
export function mirrorComponentLooks(looks: Record<string, Look>, parts: Map<string, PartInfo>): Record<string, Look> {
  const out: Record<string, Look> = {};
  for (const [name, look] of Object.entries(looks)) out[name] = mirrorLook(look, parts.get(name)?.type ?? "group");
  return out;
}

/** A normalized horizontal position `[0, 1]` (a pointer or tap) read along the layout direction: from the right edge under `rtl`. */
export function directionalUnit(x: number, rtl: boolean): number {
  return rtl ? 1 - x : x;
}
