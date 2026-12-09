import type { Value } from "./types.js";

/** A stroke-encoding string that could not be read. */
export class StrokesError extends Error {}

/**
 * Reads the stroke encoding: `x,y,width` triples in thousandths of the
 * node's box (width as a share of the box's width), separated by spaces,
 * with `|` between strokes. An empty string draws nothing. Returns each
 * stroke as a flat `[x, y, width, x, y, width, …]` list in box fractions.
 */
export function parseStrokes(text: string): number[][] {
  if (text.trim() === "") return [];
  return text.split("|").map((strokeText, strokeIndex) => {
    const triples = strokeText.trim().split(/\s+/).filter(Boolean);
    if (triples.length === 0) throw new StrokesError(`Stroke ${strokeIndex} has no points`);
    return triples.flatMap((triple) => {
      const parts = triple.split(",").map(Number);
      if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) {
        throw new StrokesError(`"${triple}" is not an x,y,width triple`);
      }
      return parts.map((part) => part / 1000);
    });
  });
}

function fixed(value: number): string {
  return Number(value.toFixed(2)).toString();
}

/**
 * The filled outline of a strokes value in a `width` × `height` box, as SVG
 * path data: a disc at every point joined by a tapered band along every
 * segment, every piece wound the same way so a nonzero fill unions them
 * into one round-capped bolt. Matches iOS `LightningBolt.PathBuilder`.
 */
export function strokesPath(value: Value | undefined, width: number, height: number, widthScale = 1): string {
  if (!Array.isArray(value) || value.length === 0 || !Array.isArray(value[0])) return "";
  const parts: string[] = [];
  for (const stroke of value as number[][]) {
    const discs: Array<{ x: number; y: number; r: number }> = [];
    for (let index = 0; index + 2 < stroke.length; index += 3) {
      discs.push({ x: stroke[index]! * width, y: stroke[index + 1]! * height, r: Math.max(0.25, (stroke[index + 2]! * width * widthScale) / 2) });
    }
    for (const disc of discs) {
      parts.push(
        `M${fixed(disc.x + disc.r)},${fixed(disc.y)}A${fixed(disc.r)},${fixed(disc.r)} 0 1 1 ${fixed(disc.x - disc.r)},${fixed(disc.y)}A${fixed(disc.r)},${fixed(disc.r)} 0 1 1 ${fixed(disc.x + disc.r)},${fixed(disc.y)}Z`,
      );
    }
    for (let index = 1; index < discs.length; index += 1) {
      const start = discs[index - 1]!;
      const end = discs[index]!;
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.hypot(dx, dy);
      if (length <= 0) continue;
      const nx = -dy / length;
      const ny = dx / length;
      let corners = [
        [start.x + nx * start.r, start.y + ny * start.r],
        [end.x + nx * end.r, end.y + ny * end.r],
        [end.x - nx * end.r, end.y - ny * end.r],
        [start.x - nx * start.r, start.y - ny * start.r],
      ] as Array<[number, number]>;
      const area = corners.reduce((sum, [x, y], at) => {
        const [nextX, nextY] = corners[(at + 1) % corners.length]!;
        return sum + (x * nextY - nextX * y);
      }, 0);
      if (area < 0) corners = corners.reverse();
      parts.push(`M${corners.map(([x, y]) => `${fixed(x)},${fixed(y)}`).join("L")}Z`);
    }
  }
  return parts.join("");
}

/** Points the `<path>` inside a strokes node's `<svg>` at `value`, if it changed. */
export function drawStrokes(element: Element, value: Value | undefined): void {
  const path = element.querySelector("path");
  if (!path || !(element instanceof SVGElement)) return;
  const width = Number(element.dataset.bbaWidth);
  const height = Number(element.dataset.bbaHeight);
  const widthScale = Number(element.dataset.bbaWidthScale ?? 1);
  const d = strokesPath(value, width, height, widthScale);
  if (path.getAttribute("d") !== d) path.setAttribute("d", d);
}

/**
 * The `index`-th pick (0-based) of a random sequence over `count`
 * timelines: `floor(random(seed, index) · count)`, moved on by one when it
 * would repeat the previous pick.
 */
export function sequencePick(random: (seed: number, index: number) => number, seed: number, index: number, count: number, previous: number | null): number {
  let pick = Math.min(Math.floor(random(seed, index) * count), count - 1);
  if (count > 1 && pick === previous) pick = (pick + 1) % count;
  return pick;
}
