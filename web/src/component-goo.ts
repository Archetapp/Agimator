/**
 * Liquid goo (spec components §3.10): a container with `blendRadius` > 0 draws its childless rect and
 * ellipse children as one silhouette, their signed distance fields merged with a polynomial smooth
 * minimum of radius `blendRadius`. Every runtime traces the merged field's zero contour with the same
 * marching-squares grid, so the outline is identical everywhere and drawn as an ordinary filled path.
 *
 * Swift `BBAGoo`, Kotlin `ComponentGoo` and Dart `ComponentGoo` port this file;
 * `fixtures/components/goo.expected.json` holds the contours they must all trace.
 */

/** One blended shape: its laid-out frame in the container, its corner radius and its look's transform. */
export interface GooShape {
  oval: boolean;
  /** `[x, y, width, height]` in the container's coordinates. */
  frame: [number, number, number, number];
  /** The largest corner radius (rects); ignored for ovals. */
  cornerRadius: number;
  translateX: number;
  translateY: number;
  rotate: number;
  /** `scale × scaleX`. */
  scaleX: number;
  /** `scale × scaleY`. */
  scaleY: number;
  anchorX: number;
  anchorY: number;
}

/** A closed contour loop: `[x0, y0, x1, y1, …]` in the container's coordinates. */
export type GooLoop = number[];

/** The finest grid cell, in points. */
export const GOO_MIN_CELL = 1;
/** The most cells along the grid's longer side. */
export const GOO_MAX_CELLS = 128;

const FAR = 1e9;

/** `sqrt(x² + y²)`, not `hypot`: correctly rounded in every language, so fields agree bit for bit across runtimes. */
function length(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

/** A goo shape from a part's type, laid-out frame and look. */
export function gooShape(type: string, frame: [number, number, number, number], look: Record<string, unknown>): GooShape {
  const n = (field: string, fallback: number) => (typeof look[field] === "number" ? (look[field] as number) : fallback);
  const corners = Array.isArray(look.cornerRadius) ? (look.cornerRadius as number[]) : [0, 0, 0, 0];
  const scale = n("scale", 1);
  return {
    oval: type === "ellipse",
    frame,
    cornerRadius: type === "ellipse" ? 0 : Math.max(0, ...corners),
    translateX: n("translateX", 0),
    translateY: n("translateY", 0),
    rotate: n("rotate", 0),
    scaleX: scale * n("scaleX", 1),
    scaleY: scale * n("scaleY", 1),
    anchorX: n("anchorX", 0.5),
    anchorY: n("anchorY", 0.5),
  };
}

/** Polynomial smooth minimum (Quilez): `min(a, b)` rounded off within `k` of where they meet. */
export function smoothMin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Signed distance from `(x, y)` (container coordinates) to one shape: negative inside. */
export function gooShapeDistance(shape: GooShape, x: number, y: number): number {
  const [fx, fy, fw, fh] = shape.frame;
  if (fw <= 0 || fh <= 0) return FAR;
  const sx = shape.scaleX;
  const sy = shape.scaleY;
  if (Math.abs(sx) < 1e-6 || Math.abs(sy) < 1e-6) return FAR;
  const ox = fx + shape.anchorX * fw;
  const oy = fy + shape.anchorY * fh;
  const qx = x - ox - shape.translateX;
  const qy = y - oy - shape.translateY;
  const cos = Math.cos(shape.rotate);
  const sin = Math.sin(shape.rotate);
  const rx = (cos * qx + sin * qy) / sx;
  const ry = (-sin * qx + cos * qy) / sy;
  const px = rx + ox - (fx + fw / 2);
  const py = ry + oy - (fy + fh / 2);
  const hx = fw / 2;
  const hy = fh / 2;
  let d: number;
  if (shape.oval) {
    if (Math.abs(hx - hy) < 1e-9) {
      d = length(px, py) - hx;
    } else {
      const k0 = length(px / hx, py / hy);
      const k1 = length(px / (hx * hx), py / (hy * hy));
      d = k1 > 1e-12 ? (k0 * (k0 - 1)) / k1 : -Math.min(hx, hy);
    }
  } else {
    const r = Math.min(shape.cornerRadius, hx, hy);
    const ax = Math.abs(px) - hx + r;
    const ay = Math.abs(py) - hy + r;
    d = length(Math.max(ax, 0), Math.max(ay, 0)) + Math.min(Math.max(ax, ay), 0) - r;
  }
  return d * Math.min(Math.abs(sx), Math.abs(sy));
}

/** The merged field at `(x, y)`: every shape's distance, folded left to right with `smoothMin`. */
export function gooField(shapes: GooShape[], blendRadius: number, x: number, y: number): number {
  let value = FAR;
  for (let index = 0; index < shapes.length; index += 1) {
    const d = gooShapeDistance(shapes[index]!, x, y);
    value = index === 0 ? d : smoothMin(value, d, blendRadius);
  }
  return value;
}

/** The box every shape's transformed frame fits in, or null when no shape shows. */
function shapesBounds(shapes: GooShape[]): [number, number, number, number] | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of shapes) {
    const [fx, fy, fw, fh] = shape.frame;
    if (fw <= 0 || fh <= 0 || Math.abs(shape.scaleX) < 1e-6 || Math.abs(shape.scaleY) < 1e-6) continue;
    const ox = fx + shape.anchorX * fw;
    const oy = fy + shape.anchorY * fh;
    const cos = Math.cos(shape.rotate);
    const sin = Math.sin(shape.rotate);
    for (const [cx, cy] of [[fx, fy], [fx + fw, fy], [fx + fw, fy + fh], [fx, fy + fh]] as const) {
      const lx = (cx - ox) * shape.scaleX;
      const ly = (cy - oy) * shape.scaleY;
      const wx = ox + shape.translateX + cos * lx - sin * ly;
      const wy = oy + shape.translateY + sin * lx + cos * ly;
      minX = Math.min(minX, wx);
      minY = Math.min(minY, wy);
      maxX = Math.max(maxX, wx);
      maxY = Math.max(maxY, wy);
    }
  }
  return minX <= maxX && minY <= maxY ? [minX, minY, maxX, maxY] : null;
}

// Marching-squares edges of a cell: 0 top, 1 right, 2 bottom, 3 left. Corners: a top-left (8), b top-right (4),
// c bottom-right (2), d bottom-left (1); a corner is inside when its field is below 0.
const SEGMENTS: Record<number, Array<[number, number]>> = {
  1: [[2, 3]], 2: [[1, 2]], 3: [[1, 3]], 4: [[0, 1]], 6: [[0, 2]], 7: [[0, 3]], 8: [[0, 3]],
  9: [[0, 2]], 11: [[0, 1]], 12: [[1, 3]], 13: [[1, 2]], 14: [[2, 3]],
};

/**
 * The merged silhouette's outline: closed loops traced on a grid of square cells `max(1, longer side / 128)`
 * points wide, covering every shape's transformed frame padded by `blendRadius / 4` plus two cells. Grid
 * nodes start at the padded box's top-left; a contour crosses a cell edge where the field, linear between the
 * edge's two nodes, is 0. Saddle cells join their inside corners when the mean of the four corners is inside.
 * Loops are traced from the first unvisited segment in row-major cell order, in the direction each segment is listed.
 */
export function gooContours(shapes: GooShape[], blendRadius: number): GooLoop[] {
  const bounds = shapesBounds(shapes);
  if (!bounds) return [];
  const k = Math.max(0, blendRadius);
  const longer = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
  const cell = Math.max(GOO_MIN_CELL, longer / GOO_MAX_CELLS);
  const pad = k / 4 + cell * 2;
  const x0 = bounds[0] - pad;
  const y0 = bounds[1] - pad;
  const nx = Math.ceil((bounds[2] + pad - x0) / cell) + 1;
  const ny = Math.ceil((bounds[3] + pad - y0) / cell) + 1;
  const field = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) field[j * nx + i] = gooField(shapes, k, x0 + i * cell, y0 + j * cell);
  }
  const value = (i: number, j: number) => field[j * nx + i]!;
  // Edge ids: horizontal edge from node (i, j) to (i + 1, j) is 2(j·nx + i); vertical from (i, j) to (i, j + 1) is 2(j·nx + i) + 1.
  const edgeId = (i: number, j: number, edge: number): number => {
    if (edge === 0) return 2 * (j * nx + i);
    if (edge === 2) return 2 * ((j + 1) * nx + i);
    if (edge === 3) return 2 * (j * nx + i) + 1;
    return 2 * (j * nx + i + 1) + 1;
  };
  const points = new Map<number, [number, number]>();
  const point = (id: number): [number, number] => {
    const cached = points.get(id);
    if (cached) return cached;
    const node = id >> 1;
    const i = node % nx;
    const j = (node - i) / nx;
    const vertical = (id & 1) === 1;
    const v0 = value(i, j);
    const v1 = vertical ? value(i, j + 1) : value(i + 1, j);
    const t = v0 === v1 ? 0.5 : v0 / (v0 - v1);
    const p: [number, number] = vertical ? [x0 + i * cell, y0 + (j + t) * cell] : [x0 + (i + t) * cell, y0 + j * cell];
    points.set(id, p);
    return p;
  };
  const segments: Array<[number, number]> = [];
  for (let j = 0; j < ny - 1; j += 1) {
    for (let i = 0; i < nx - 1; i += 1) {
      const a = value(i, j);
      const b = value(i + 1, j);
      const c = value(i + 1, j + 1);
      const d = value(i, j + 1);
      const index = (a < 0 ? 8 : 0) | (b < 0 ? 4 : 0) | (c < 0 ? 2 : 0) | (d < 0 ? 1 : 0);
      let pairs: Array<[number, number]>;
      if (index === 5 || index === 10) {
        const centerInside = (a + b + c + d) / 4 < 0;
        const joinsAC = index === 10 ? centerInside : !centerInside;
        pairs = joinsAC ? [[0, 1], [2, 3]] : [[0, 3], [1, 2]];
      } else {
        pairs = SEGMENTS[index] ?? [];
      }
      for (const [e0, e1] of pairs) segments.push([edgeId(i, j, e0), edgeId(i, j, e1)]);
    }
  }
  const byEdge = new Map<number, number[]>();
  segments.forEach(([e0, e1], index) => {
    for (const edge of [e0, e1]) {
      const list = byEdge.get(edge);
      if (list) list.push(index);
      else byEdge.set(edge, [index]);
    }
  });
  const visited = new Uint8Array(segments.length);
  const loops: GooLoop[] = [];
  for (let start = 0; start < segments.length; start += 1) {
    if (visited[start]) continue;
    const loop: number[] = [];
    const first = segments[start]![0];
    let current = start;
    let edge = segments[start]![1];
    const [fx, fy] = point(first);
    loop.push(fx, fy);
    visited[current] = 1;
    while (edge !== first) {
      const [px, py] = point(edge);
      loop.push(px, py);
      const next = (byEdge.get(edge) ?? []).find((candidate) => candidate !== current && !visited[candidate]);
      if (next === undefined) break;
      visited[next] = 1;
      const [n0, n1] = segments[next]!;
      edge = n0 === edge ? n1 : n0;
      current = next;
    }
    if (loop.length >= 6) loops.push(loop);
  }
  return loops;
}

/** SVG path data for traced loops, each closed, with 3-decimal coordinates; fill it with `evenodd`. */
export function gooPathData(loops: GooLoop[]): string {
  return loops
    .map((loop) => {
      let d = "";
      for (let index = 0; index < loop.length; index += 2) {
        d += `${index === 0 ? "M" : "L"}${loop[index]!.toFixed(3)} ${loop[index + 1]!.toFixed(3)}`;
      }
      return `${d}Z`;
    })
    .join("");
}

/** The area a set of loops encloses under even-odd filling (shoelace), for tests and conformance. */
export function gooArea(loops: GooLoop[]): number {
  const inside = (loop: GooLoop, x: number, y: number): boolean => {
    let hit = false;
    for (let index = 0, prev = loop.length - 2; index < loop.length; prev = index, index += 2) {
      const xi = loop[index]!;
      const yi = loop[index + 1]!;
      const xj = loop[prev]!;
      const yj = loop[prev + 1]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };
  let total = 0;
  loops.forEach((loop, index) => {
    let sum = 0;
    for (let at = 0; at < loop.length; at += 2) {
      const next = (at + 2) % loop.length;
      sum += loop[at]! * loop[next + 1]! - loop[next]! * loop[at + 1]!;
    }
    const depth = loops.filter((other, otherIndex) => otherIndex !== index && inside(other, loop[0]!, loop[1]!)).length;
    total += (depth % 2 === 0 ? 1 : -1) * Math.abs(sum / 2);
  });
  return total;
}
