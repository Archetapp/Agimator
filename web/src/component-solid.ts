import { isContinuous, roundedRectOutline, sampleOutline, type CornerStyle } from "./corners.js";

/** The viewer looks down on every component from 30° above (spec §3.4), so an extruded face's walls show below it. */
export const VIEW_ELEVATION = Math.PI / 6;

const CORNER_STEPS = 24;

/** A 2D affine map, `[a, b, c, d, tx, ty]`: x' = a·x + c·y + tx, y' = b·x + d·y + ty (CSS `matrix()` order). */
export type Affine = [number, number, number, number, number, number];

/** How a rect's solid lands on screen, in its own box with the origin at its anchor. */
export interface SolidGeometry {
  /** Maps the face as laid out to the face as seen, tilted and sunk. */
  face: Affine;
  /** Perspective: a face point lands at its mapped spot divided by `1 + px·x + py·y` ([0, 0] without perspective). */
  perspective: [number, number];
  /** The whole solid's outline (face plus walls), clockwise, for the walls and the shadow. */
  outline: Array<[number, number]>;
  /** False when the face is turned away from the viewer: the face and its children hide and the back of the slab shows. */
  facing: boolean;
  /** How the light falls on the face now against at rest (1 at rest; spec §3.5); multiplies its colors and its children's. */
  faceShade: number;
  /** The visible strips of the walls, each lit by its own direction; shade 1 is the wall color as designed. */
  walls: SolidSurface[];
  /** The back of the slab when it faces the viewer, in the face's fill, lit; otherwise null. */
  back: SolidSurface | null;
}

/** A visible surface of a solid: its outline on screen (anchor origin) and how lit it is against its rest look. */
export interface SolidSurface {
  points: Array<[number, number]>;
  shade: number;
}

/** The light every solid is shaded by (spec §3.5), in screen space (x right, y down, z toward the viewer): from above and in front. */
export const LIGHT: [number, number, number] = [0, -0.8, 0.6];
const AMBIENT = 0.6;
const DIFFUSE = 0.4;

/** Lambert shading for a unit normal in screen space. */
function lit(normal: [number, number, number]): number {
  return AMBIENT + DIFFUSE * Math.max(0, normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2]);
}

const OVAL_STEPS = 128;

/** An ellipse filling the box, sampled, relative to the anchor at `(ox, oy)`. */
function ovalOutline(width: number, height: number, ox: number, oy: number): Array<[number, number]> {
  return Array.from({ length: OVAL_STEPS }, (_, step) => {
    const angle = (step / OVAL_STEPS) * 2 * Math.PI;
    return [width / 2 + (width / 2) * Math.cos(angle) - ox, height / 2 + (height / 2) * Math.sin(angle) - oy] as [number, number];
  });
}

/** The rounded rect's outline, sampled, relative to the anchor at `(ox, oy)`. */
function roundedOutline(width: number, height: number, corners: number[], ox: number, oy: number, cornerStyle: CornerStyle): Array<[number, number]> {
  if (isContinuous(cornerStyle)) return sampleOutline(roundedRectOutline(0, 0, width, height, corners, cornerStyle)).map(([x, y]) => [x - ox, y - oy]);
  const limit = Math.min(width, height) / 2;
  const [tl = 0, tr = 0, br = 0, bl = 0] = corners.map((corner) => Math.min(limit, Math.max(0, corner)));
  const arcs: Array<[number, number, number, number]> = [
    [tl, tl, tl, Math.PI],
    [width - tr, tr, tr, 1.5 * Math.PI],
    [width - br, height - br, br, 0],
    [bl, height - bl, bl, 0.5 * Math.PI],
  ];
  const points: Array<[number, number]> = [];
  for (const [cx, cy, radius, start] of arcs) {
    for (let step = 0; step <= CORNER_STEPS; step += 1) {
      const angle = start + (step / CORNER_STEPS) * (Math.PI / 2);
      points.push([cx + radius * Math.cos(angle) - ox, cy + radius * Math.sin(angle) - oy]);
    }
  }
  return points;
}

/** The convex hull, clockwise on screen (y down), by Andrew's monotone chain. */
function hull(points: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (sorted.length < 3) return sorted;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (list: Array<[number, number]>) => {
    const out: Array<[number, number]> = [];
    for (const point of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, point) <= 1e-9) out.pop();
      out.push(point);
    }
    out.pop();
    return out;
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

/**
 * A rect or ellipse seen as a solid (spec §3.4): its face is a slab
 * `extrudeRest / sin(viewAngle)` deep, standing on the ground, laid out as it
 * looks from the viewer at rest (from `viewAngle` above, 30° by default).
 * `tiltY` turns it about its own upright axis, like a door (positive turns
 * its right side away, showing the left wall); then `tiltX` tips it about the
 * screen's horizontal axis (positive tips its top away, showing more of the
 * bottom wall; −30° faces the viewer head-on). Any angle works: past 90° the
 * face turns away and the back of the slab shows. Seen without perspective, the
 * face is an affine image of itself and the solid's outline is the face's
 * outline swept from the front face to the back face.
 */
export function solidGeometry(
  width: number,
  height: number,
  corners: number[],
  anchorX: number,
  anchorY: number,
  extrude: number,
  extrudeRest: number,
  tiltX: number,
  tiltY: number,
  viewAngle: number = VIEW_ELEVATION,
  oval = false,
  perspective = 0,
  lighting = true,
  cornerStyle: CornerStyle = "circular",
): SolidGeometry {
  const elevation = viewAngle + tiltX;
  const turn = tiltY;
  const sinE = Math.sin(elevation);
  const cosE = Math.cos(elevation);
  const sinT = Math.sin(turn);
  const cosT = Math.cos(turn);
  const stretch = 1 / Math.cos(viewAngle);
  const depthScale = 1 / Math.sin(viewAngle);
  const at = (depth: number): [number, number] => [-depth * depthScale * sinT, depth * depthScale * cosT * sinE];
  const linear = [cosT, sinT * sinE, 0, cosE * stretch] as const;
  const [frontX, frontY] = at(Math.max(0, extrudeRest - extrude));
  const [backX, backY] = at(Math.max(0, extrudeRest));
  const outline = oval ? ovalOutline(width, height, anchorX * width, anchorY * height) : roundedOutline(width, height, corners, anchorX * width, anchorY * height, cornerStyle);
  const [px, py] = perspective > 0 ? [(sinT * cosE) / perspective, (-sinE * stretch) / perspective] : [0, 0];
  const project = ([x, y]: [number, number], tx: number, ty: number): [number, number] => {
    const w = Math.max(1e-3, 1 + px * x + py * y);
    return [(linear[0] * x + linear[2] * y) / w + tx, (linear[1] * x + linear[3] * y) / w + ty];
  };
  const swept = [...outline.map((point) => project(point, frontX, frontY)), ...outline.map((point) => project(point, backX, backY))];
  const facing = cosT * cosE > 1e-9;
  const toScreen = ([u, v, z]: [number, number, number]): [number, number, number] => [
    cosT * u + sinT * z,
    sinT * sinE * u + cosE * v - cosT * sinE * z,
    -sinT * cosE * u + sinE * v + cosT * cosE * z,
  ];
  const frontRest = lit([0, -Math.sin(viewAngle), Math.cos(viewAngle)]);
  const wallRest = lit([0, Math.cos(viewAngle), Math.sin(viewAngle)]);
  const front = toScreen([0, 0, 1]);
  const walls: SolidSurface[] = [];
  if (Math.max(0, extrude) > 1e-9) {
    for (let index = 0; index < outline.length; index += 1) {
      const p = outline[index]!;
      const q = outline[(index + 1) % outline.length]!;
      const dx = q[0] - p[0];
      const dy = (q[1] - p[1]) * stretch;
      const length = Math.hypot(dx, dy);
      if (length < 1e-9) continue;
      const normal = toScreen([dy / length, -dx / length, 0]);
      if (normal[2] <= 1e-6) continue;
      walls.push({ points: [project(p, frontX, frontY), project(q, frontX, frontY), project(q, backX, backY), project(p, backX, backY)], shade: lit(normal) / wallRest });
    }
  }
  const back = facing ? null : { points: outline.map((point) => project(point, backX, backY)), shade: lit([-front[0], -front[1], -front[2]]) / frontRest };
  if (!lighting) return { face: [linear[0], linear[1], linear[2], linear[3], frontX, frontY], perspective: [px, py], outline: hull(swept), facing, faceShade: 1, walls: walls.map((wall) => ({ ...wall, shade: 1 })), back: back && { ...back, shade: 1 } };
  return { face: [linear[0], linear[1], linear[2], linear[3], frontX, frontY], perspective: [px, py], outline: hull(swept), facing, faceShade: lit(front) / frontRest, walls, back };
}
