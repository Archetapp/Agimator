import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { roundedRectOutline, type CornerStyle, type OutlineSegment } from "../src/corners.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

interface CornerCase {
  style: CornerStyle;
  size: [number, number];
  corners: number[];
  outline: Array<[string, ...number[]]>;
}

const fixture = JSON.parse(readFileSync(join(ROOT, "fixtures/corners/corners.expected.json"), "utf8")) as { cases: CornerCase[] };

test("roundedRectOutline matches fixtures/corners", () => {
  for (const item of fixture.cases) {
    const outline = roundedRectOutline(0, 0, item.size[0], item.size[1], item.corners, item.style);
    assert.equal(outline.length, item.outline.length, `${item.style} ${item.size}`);
    outline.forEach((segment, index) => {
      const expected = item.outline[index]!;
      assert.equal(segment[0], expected[0]);
      segment.slice(1).forEach((value, at) => assert.ok(Math.abs((value as number) - (expected[at + 1] as number)) < 1e-4, `${item.style} ${item.size} segment ${index}`));
    });
  }
});

type Cubic = Array<[number, number]>;

/** The outline's curved cubics with their start points, leaving out straight ones (UIKit spells some straight runs as cubics). */
function curves(outline: Array<[string, ...number[]]>): Cubic[] {
  const out: Cubic[] = [];
  let current: [number, number] = [0, 0];
  for (const [op, ...values] of outline) {
    if (op === "M" || op === "L") current = [values[0]!, values[1]!];
    if (op !== "C") continue;
    const points: Cubic = [current, [values[0]!, values[1]!], [values[2]!, values[3]!], [values[4]!, values[5]!]];
    const a = points[0]!;
    const d = points[3]!;
    const straight = points.every(([x, y]) => Math.abs((d[0] - a[0]) * (y - a[1]) - (d[1] - a[1]) * (x - a[0])) < 1e-6);
    if (!straight) out.push(points);
    current = points[3]!;
  }
  return out;
}

function farthest(a: Cubic[], b: Cubic[]): number {
  let worst = 0;
  for (const cubic of a) {
    const best = Math.min(...b.map((other) => Math.max(...cubic.map(([x, y], index) => Math.hypot(x - other[index]![0], y - other[index]![1])))));
    worst = Math.max(worst, best);
  }
  return worst;
}

test("continuousPath draws UIKit's UIBezierPath(roundedRect:cornerRadius:) curves", () => {
  const reference = JSON.parse(readFileSync(join(ROOT, "fixtures/corners/uikit-reference.json"), "utf8")) as {
    cases: Array<{ size: [number, number]; radius: number; outline: Array<[string, ...number[]]> }>;
  };
  assert.ok(reference.cases.length >= 10);
  for (const item of reference.cases) {
    const ours = roundedRectOutline(0, 0, item.size[0], item.size[1], [item.radius, item.radius, item.radius, item.radius], "continuousPath") as OutlineSegment[];
    const a = curves(ours as Array<[string, ...number[]]>);
    const b = curves(item.outline);
    assert.equal(a.length, b.length, `${item.size} r${item.radius}: curve count`);
    assert.ok(Math.max(farthest(a, b), farthest(b, a)) < 1e-5, `${item.size} r${item.radius}`);
  }
});

test("both continuous styles are Apple's corner when every half side is at least 1.528665 radii", () => {
  const sample = (style: CornerStyle) => roundedRectOutline(0, 0, 100, 64, [12, 12, 12, 12], style).flatMap((segment) => segment.slice(1) as number[]);
  const layer = sample("continuous");
  const path = sample("continuousPath");
  assert.equal(layer.length, path.length);
  layer.forEach((value, index) => assert.ok(Math.abs(value - path[index]!) < 1e-9));
});
