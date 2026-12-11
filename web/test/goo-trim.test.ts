import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { gooArea, gooContours, gooField, gooPathData, gooShape, smoothMin, type GooShape } from "../src/component-goo.js";
import { pathTrimSegments, solidTrim, trimEndValue, wrapUnit } from "../src/component-trim.js";
import { componentLooks, resolveProps, type RawComponent } from "../src/component.js";
import { applyComponentTimeline, prepareComponentTimeline, sampleComponentTimeline } from "../src/component-timeline.js";
import { checkDocument, loadDocument } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const circle = (cx: number, cy: number, r: number, extra: Partial<GooShape> = {}): GooShape => ({
  oval: true, frame: [cx - r, cy - r, 2 * r, 2 * r], cornerRadius: 0, translateX: 0, translateY: 0, rotate: 0,
  scaleX: 1, scaleY: 1, anchorX: 0.5, anchorY: 0.5, ...extra,
});

test("trim fixtures: solid windows and path pieces match fixtures/trim (#20)", () => {
  const fixture = JSON.parse(readFileSync(join(ROOT, "fixtures/trim/trim.expected.json"), "utf8")) as {
    cases: Array<{ look: Record<string, number>; solid: { start: number; length: number }; path: Array<[number, number]> }>;
  };
  assert.ok(fixture.cases.length >= 12);
  for (const item of fixture.cases) {
    const solid = solidTrim(item.look);
    assert.ok(Math.abs(solid.start - item.solid.start) < 1e-9, JSON.stringify(item.look));
    assert.ok(Math.abs(solid.length - item.solid.length) < 1e-9, JSON.stringify(item.look));
    const pieces = pathTrimSegments(item.look);
    assert.equal(pieces.length, item.path.length, JSON.stringify(item.look));
    pieces.forEach(([a, b], index) => {
      assert.ok(Math.abs(a - item.path[index]![0]) < 1e-9 && Math.abs(b - item.path[index]![1]) < 1e-9, JSON.stringify(item.look));
    });
  }
});

test("trimEnd is the same end as trim, trimOffset slides and wraps the window, and old files draw as before (#20)", () => {
  assert.equal(trimEndValue({ trimEnd: 0.4 }), trimEndValue({ trim: 0.4 }));
  assert.equal(trimEndValue({}), 1);
  assert.deepEqual(pathTrimSegments({ trimStart: 0.2, trimEnd: 0.7 }), [[0.2, 0.7]]);
  const wrapped = pathTrimSegments({ trimStart: 0.2, trimEnd: 0.7, trimOffset: 0.5 });
  assert.equal(wrapped.length, 2);
  assert.ok(Math.abs(wrapped[0]![0] - 0.7) < 1e-12 && wrapped[0]![1] === 1);
  assert.ok(wrapped[1]![0] === 0 && Math.abs(wrapped[1]![1] - 0.2) < 1e-12);
  const total = wrapped.reduce((sum, [a, b]) => sum + (b - a), 0);
  assert.ok(Math.abs(total - 0.5) < 1e-12, "a wrapped window keeps its length");
  // Pre-#20 files: a negative trimStart on a path clamps (no wrap) when there is no offset.
  assert.deepEqual(pathTrimSegments({ trimStart: -0.25, trim: 0.5 }), [[0, 0.5]]);
  // Pre-#20 solid behaviour: a window running past 12 o'clock stays one stroke.
  assert.deepEqual(solidTrim({ trimStart: 0.9, trim: 1.15 }), { start: 0.9, length: 1.15 - 0.9 });
  const slid = solidTrim({ trimStart: 0.1, trimEnd: 0.4, trimOffset: 0.95 });
  assert.ok(Math.abs(slid.start - 0.05) < 1e-12 && Math.abs(slid.length - 0.3) < 1e-12);
  assert.equal(wrapUnit(-0.25), 0.75);
  assert.equal(wrapUnit(3), 0);
  assert.deepEqual(pathTrimSegments({ trimStart: 0.6, trimEnd: 0.5 }), []);
});

test("goo fixtures: traced loops match fixtures/goo point for point (#20)", () => {
  const fixture = JSON.parse(readFileSync(join(ROOT, "fixtures/goo/goo.expected.json"), "utf8")) as {
    cases: Array<{ name: string; blendRadius: number; shapes: GooShape[]; loops: number[][] }>;
  };
  assert.ok(fixture.cases.length >= 10);
  for (const item of fixture.cases) {
    const loops = gooContours(item.shapes, item.blendRadius);
    assert.equal(loops.length, item.loops.length, `${item.name}: loop count`);
    loops.forEach((loop, index) => {
      const want = item.loops[index]!;
      assert.equal(loop.length, want.length, `${item.name}[${index}]: point count`);
      loop.forEach((value, at) => assert.ok(Math.abs(value - want[at]!) < 1e-4, `${item.name}[${index}][${at}]`));
    });
  }
});

test("goo geometry: exact areas, smooth-min bridging grows monotonically and merges two drops into one (#20)", () => {
  const disk = gooContours([circle(50, 50, 20)], 0);
  assert.equal(disk.length, 1);
  assert.ok(Math.abs(gooArea(disk) - Math.PI * 400) / (Math.PI * 400) < 2e-3, `disk area ${gooArea(disk)}`);
  const rounded = gooContours([gooShape("rect", [10, 10, 80, 40], { cornerRadius: [10, 10, 10, 10] })], 0);
  const exact = 80 * 40 - (4 - Math.PI) * 100;
  assert.ok(Math.abs(gooArea(rounded) - exact) / exact < 2e-3, `rounded rect area ${gooArea(rounded)}`);

  const pair = [circle(40, 50, 15), circle(75, 50, 15)];
  let previous = 0;
  const counts: number[] = [];
  for (const k of [0, 6, 12, 20, 32]) {
    const loops = gooContours(pair, k);
    const area = gooArea(loops);
    assert.ok(area >= previous - 1e-6, `area grows with blendRadius (k=${k})`);
    previous = area;
    counts.push(loops.length);
  }
  assert.equal(counts[0], 2, "apart with no blending");
  assert.equal(counts.at(-1), 1, "one drop once the bridge forms");
  // smooth-min never exceeds min and equals it far apart.
  assert.equal(smoothMin(3, 9, 4), 3);
  assert.ok(smoothMin(2, 2, 4) < 2);
  assert.equal(smoothMin(-1, 5, 0), -1);
});

test("goo geometry: translate, rotate and scale move the field like the part's transform; a zero-scale shape vanishes (#20)", () => {
  const base = circle(20, 20, 10);
  assert.ok(gooField([base], 0, 20, 20) < 0);
  const moved = { ...base, translateX: 30 };
  assert.ok(Math.abs(gooField([moved], 0, 50, 20) - -10) < 1e-9);
  assert.ok(gooField([moved], 0, 20, 20) > 0);
  const scaled = { ...base, scaleX: 2, scaleY: 2 };
  assert.ok(Math.abs(gooArea(gooContours([scaled], 0)) - Math.PI * 400) / (Math.PI * 400) < 2e-3);
  const bar = gooShape("rect", [0, 0, 40, 4], { rotate: Math.PI / 2 });
  assert.ok(gooField([bar], 0, 20, 2 + 15) < 0, "a rect turned a quarter stands upright about its anchor");
  assert.ok(gooField([bar], 0, 35, 2) > 0);
  const gone = { ...base, scaleX: 0, scaleY: 0 };
  assert.equal(gooContours([gone], 8).length, 0);
  assert.equal(gooContours([], 8).length, 0);
  assert.match(gooPathData(gooContours([base], 0)), /^M[-\d.]+ [-\d.]+(L[-\d.]+ [-\d.]+)+Z$/);
});

const GOO_DOC = {
  bba: 0, name: "gooProbe", fps: 60,
  component: {
    width: 120, height: 40,
    parts: {
      track: {
        type: "group", blendRadius: 12,
        children: {
          drop: { type: "ellipse", width: 24, height: 24, alignX: "start", fill: "token:shared.accent" },
          pill: { type: "rect", width: 50, height: 20, alignX: "end", cornerRadius: 10, fill: "token:shared.accent" },
        },
      },
      line: { type: "path", d: "M0 0 L100 0", viewBox: [0, 0, 100, 1], stroke: "token:shared.accent", strokeWidth: 2, trimStart: 0.1, trimEnd: 0.6, trimOffset: 0.2 },
    },
    states: { default: {}, merged: { "track.blendRadius": 30, "pill.translateX": -40, "line.trimOffset": 0.7 } },
    machine: [{ state: "default" }],
    timelines: {
      squish: { duration: 30, tracks: [{ part: "track", field: "blendRadius", keys: [[0, 12], [30, 40]] }, { part: "line", field: "trimEnd", keys: [[0, 0.2], [30, 1]] }, { part: "line", field: "trimOffset", keys: [[0, 0], [30, 1]] }] },
    },
  },
};

test("blendRadius, trimEnd and trimOffset validate where they apply, animate in states and timelines, and fill defaults (#20)", () => {
  assert.deepEqual(checkDocument(structuredClone(GOO_DOC)).issues, []);
  const bad = structuredClone(GOO_DOC) as unknown as { component: { parts: Record<string, Record<string, unknown>> } };
  bad.component.parts.line!.blendRadius = 4;
  const { issues } = checkDocument(bad);
  assert.ok(issues.some((issue) => issue.path.includes("line") && issue.message.includes("blendRadius")), JSON.stringify(issues));

  const doc = loadDocument(JSON.stringify(GOO_DOC));
  const component = doc.component as RawComponent;
  const props = resolveProps(component, {});
  const color = (): [number, number, number, number] => [0.2, 0.4, 0.9, 1];
  const rest = componentLooks(component, props, "default", color);
  assert.equal(rest.track!.blendRadius, 12);
  assert.equal(rest.pill!.trimEnd, 1);
  assert.equal(rest.pill!.trimOffset, 0);
  assert.equal(rest.pill!.blendRadius, 0);
  assert.equal(rest.drop!.blendRadius, undefined, "ellipses don't blend children");
  assert.equal(rest.line!.trimEnd, 0.6);
  const merged = componentLooks(component, props, "merged", color);
  assert.equal(merged.track!.blendRadius, 30);
  assert.equal(merged.line!.trimOffset, 0.7);

  const timeline = prepareComponentTimeline(component, props, "squish", 60, {}, [120, 40]);
  const mid = applyComponentTimeline(rest, sampleComponentTimeline(timeline, 15));
  assert.ok(Math.abs((mid.track!.blendRadius as number) - 26) < 1e-9);
  assert.ok(Math.abs((mid.line!.trimEnd as number) - 0.6) < 1e-9);
  assert.ok(Math.abs((mid.line!.trimOffset as number) - 0.5) < 1e-9);
});
