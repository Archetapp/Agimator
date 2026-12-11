import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildComponentExpected, fixtureTheme, splitSettings, stubMeasurer, type ComponentExpected } from "../../tools/bba/component-fixtures.js";
import {
  checkDocument,
  checkTheme,
  componentDisabled,
  componentLooks,
  componentParts,
  componentState,
  componentTransition,
  layoutComponent,
  loadDocument,
  localizationWarnings,
  mirrorComponentLooks,
  resolveProps,
  sampleComponentTransition,
  solidGeometry,
  type Look,
  type RGBA,
} from "../src/index.js";

/**
 * The component contract every runtime ports: lay each case out with the
 * stub text engine and match its state, frames and looks within 1e-4,
 * then sample each transition.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURES = join(ROOT, "fixtures/components");
const TOLERANCE = 1e-4;

function close(actual: unknown, expected: unknown, where: string): void {
  if (typeof expected === "string") return assert.equal(actual, expected, where);
  if (typeof expected === "number") {
    assert.equal(typeof actual, "number", `${where}: expected a number`);
    assert.ok(Math.abs((actual as number) - expected) <= TOLERANCE, `${where}: got ${actual}, expected ${expected}`);
    return;
  }
  const parts = expected as unknown[];
  assert.ok(Array.isArray(actual) && actual.length === parts.length, `${where}: expected ${parts.length} parts`);
  parts.forEach((part, index) => close((actual as unknown[])[index], part, `${where}[${index}]`));
}

function closeLooks(actual: Record<string, Look>, expected: Record<string, Look>, where: string): void {
  for (const [part, look] of Object.entries(expected)) {
    for (const [field, value] of Object.entries(look)) close(actual[part]?.[field], value, `${where} ${part}.${field}`);
  }
}

const APP_FIXTURES = join(ROOT, "fixtures/app-components");
const APP_THEME = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8"))).theme!;

test("mobile trial banners contain every visible call to action and clip inactive variants", () => {
  const component = loadDocument(readFileSync(join(ROOT, "components/trialBanner.bba.json"), "utf8")).component!;
  const parts = componentParts(component);
  const measure = stubMeasurer({ perChar: 10, lineHeight: 20 });
  const buttons = {
    freeLevels: ["ctaText"],
    daysLeft: ["ctaButton", "ctaLabel"],
    ended: ["ctaButton", "ctaLabel"],
    announcement: ["ctaButton", "ctaLabel"],
    levelsUsed: ["stackedButton", "stackedLabel"],
    countdown: ["stackedButton", "stackedLabel"],
  };
  for (const [kind, buttonParts] of Object.entries(buttons)) {
    const cta = buttonParts.includes("stackedButton") ? "START FREE TRIAL" : "UNLOCK NOW";
    const props = resolveProps(component, { kind, cta });
    const looks = componentLooks(component, props, "idle", () => [1, 1, 1, 1], APP_THEME);
    assert.equal(looks.card!.clip, 1, "inactive controls must not extend the document's scroll area");
    for (const viewport of [320, 390]) {
      const { size, frames } = layoutComponent(component, props, [viewport - 32, 200], measure, APP_THEME);
      for (const part of buttonParts) {
        const [, , width, height] = frames[part]!;
        let x = 0, y = 0;
        for (let name: string | null = part; name; name = parts.get(name)!.parent) {
          assert.ok(Number(looks[name]!.opacity) > 0, `${kind}: ${name} is visible`);
          x += frames[name]![0];
          y += frames[name]![1] + Number(looks[name]!.translateY);
        }
        assert.ok(width > 0 && height > 0 && x >= 0 && y >= 0 && x + width <= size[0] && y + height <= size[1],
          `${kind}: ${part} fits a ${viewport}px viewport`);
      }
    }
  }
});

const PAIRS = [
  ...readdirSync(FIXTURES).filter((name) => name.endsWith(".bba.json")).sort().map((file) => ({ file, doc: join(FIXTURES, file), expected: join(FIXTURES, file.replace(".bba.json", ".expected.json")) })),
  ...readdirSync(APP_FIXTURES).filter((name) => name.endsWith(".expected.json")).sort().map((file) => ({ file: `app ${file}`, doc: join(ROOT, "components", file.replace(".expected.json", ".bba.json")), expected: join(APP_FIXTURES, file) })),
];

for (const { file, doc: docPath, expected: expectedPath } of PAIRS) {
  test(`component fixture ${file}`, () => {
    const doc = loadDocument(readFileSync(docPath, "utf8"));
    const component = doc.component!;
    const expected = JSON.parse(readFileSync(expectedPath, "utf8")) as ComponentExpected;
    const resolveColor = (token: string): RGBA => expected.tokens?.[token] ?? assert.fail(`no token ${token}`);
    const theme = fixtureTheme(expected);
    const measure = stubMeasurer(expected.measure);
    expected.cases.forEach((entry, index) => {
      const where = `${file} case ${index}`;
      const props = resolveProps(component, entry.props ?? {});
      const state = componentState(component, props, entry.inputs ?? {});
      assert.equal(state, entry.state, `${where}: state`);
      const { size, frames } = layoutComponent(component, props, entry.size, measure, theme, entry.direction);
      close(size, entry.measured, `${where}: size`);
      for (const [part, frame] of Object.entries(entry.frames ?? {})) close(frames[part], frame, `${where}: ${part} frame`);
      const looks = componentLooks(component, props, state, resolveColor, theme);
      closeLooks(entry.direction === "rtl" ? mirrorComponentLooks(looks, componentParts(component)) : looks, entry.looks ?? {}, where);
    });
    (expected.transitions ?? []).forEach((entry, index) => {
      const where = `${file} transition ${index}`;
      const before = splitSettings({ ...(entry.props ?? {}), ...entry.from });
      const after = splitSettings({ ...(entry.props ?? {}), ...entry.to });
      const fromProps = resolveProps(component, before.props);
      const toProps = resolveProps(component, after.props);
      const fromState = componentState(component, fromProps, before.inputs);
      const toState = componentState(component, toProps, after.inputs);
      assert.deepEqual([fromState, toState], entry.states, `${where}: states`);
      const transition = componentTransition(component, fromState, toState, doc.fps, theme);
      close(transition?.frames ?? 0, entry.frames, `${where}: frames`);
      const fromLooks = componentLooks(component, fromProps, fromState, resolveColor, theme);
      const toLooks = componentLooks(component, toProps, toState, resolveColor, theme);
      for (const sample of entry.samples) {
        const looks = transition ? sampleComponentTransition(transition, fromLooks, toLooks, sample.frame, doc.fps) : toLooks;
        closeLooks(looks, sample.looks ?? {}, `${where} @${sample.frame}`);
      }
    });
  });
}

test("every app component has expected values on all runtimes", () => {
  const components = readdirSync(join(ROOT, "components")).filter((name) => name.endsWith(".bba.json")).map((name) => name.replace(".bba.json", ""));
  const expected = readdirSync(APP_FIXTURES).filter((name) => name.endsWith(".expected.json")).map((name) => name.replace(".expected.json", ""));
  assert.deepEqual(expected.sort(), components.sort(), "run `npm run bba -- fixtures`");
});

test("component expected files are current", () => {
  for (const file of readdirSync(FIXTURES).filter((name) => name.endsWith(".bba.json"))) {
    const expectedPath = join(FIXTURES, file.replace(".bba.json", ".expected.json"));
    const current = JSON.parse(readFileSync(expectedPath, "utf8")) as ComponentExpected;
    const rebuilt = buildComponentExpected(loadDocument(readFileSync(join(FIXTURES, file), "utf8")), current);
    assert.deepEqual(JSON.parse(JSON.stringify(rebuilt)), current, `${file}: run \`npm run bba -- fixtures\``);
  }
});

test("the depth button matches the iOS geometry and press", () => {
  const doc = loadDocument(readFileSync(join(ROOT, "components/depthButton.bba.json"), "utf8"));
  const component = doc.component!;
  const props = resolveProps(component, { title: "UNLOCK NOW" });
  const { size, frames } = layoutComponent(component, props, [343, 800], (text) => [text.length * 10, 22], APP_THEME);
  assert.deepEqual(size, [343, 54], "the 48pt minimum face over its 6pt extrusion, as iOS's totalHeight");
  assert.deepEqual(frames.face, [0, 0, 343, 48], "the face's frame is the face, with the extrusion's room below it");
  assert.deepEqual(frames.title, [0, 13, 343, 22], "the title row centered in the face");
  assert.deepEqual(frames.label, [121.5, 0, 100, 22], "the label centered in the title row, 18pt in from each side");
  assert.deepEqual(layoutComponent(component, props, [343, 800], (text) => [text.length * 10, 60], APP_THEME).size, [343, 66], "large text grows past the minimum");
  const grey = (): RGBA => [0.5, 0.5, 0.5, 1];
  const idle = componentLooks(component, props, "idle", grey, APP_THEME);
  const pressed = componentLooks(component, props, componentState(component, props, { pressed: true }), grey, APP_THEME);
  assert.equal(idle.face!.extrude, 6);
  assert.equal(idle.face!.extrudeRest, 6);
  assert.deepEqual(idle.face!.cornerRadius, [14, 14, 14, 14]);
  assert.equal(pressed.face!.extrude, 0, "pressing flattens the extrusion, which sinks the face 6pt");
  assert.equal(pressed.face!.extrudeRest, 6);
  assert.equal(pressed.face!.translateY, 0);
  assert.equal(pressed.body!.scale, 1, "a press only sinks the face; the button keeps its size");
  assert.equal(pressed.face!.shadowOpacity, 0);
  assert.equal(componentTransition(component, "idle", "pressed", 60, APP_THEME)!.frames, 6);
  assert.ok(Math.abs(componentTransition(component, "pressed", "idle", 60, APP_THEME)!.frames - 10.8) < 1e-9);
  assert.equal(componentTransition(component, "idle", "disabled", 60, APP_THEME), null);
  const disabled = resolveProps(component, { title: "GO", enabled: false });
  assert.equal(componentState(component, disabled, { pressed: true }), "disabled");
  assert.ok(componentDisabled(component, disabled));
  assert.ok(!componentDisabled(component, props));
  assert.throws(() => resolveProps(component, { role: "tertiary" }), /can't be/);
});

test("component files report problems with paths", () => {
  const base = {
    bba: 0,
    name: "broken",
    fps: 60,
    component: {
      parts: { box: { type: "rect", children: { label: { type: "text", style: "token:type.body", color: "token:shared.text.primary", fill: "token:x.y" } } } },
      states: { idle: { "box.width": 10, "ghost.opacity": 0 } },
      machine: [{ when: { flying: true }, state: "idle" }, { state: "nowhere" }],
    },
  };
  const paths = checkDocument(base).issues.map((issue) => issue.path).sort();
  assert.deepEqual(paths, [
    "component.machine[0].when.flying",
    "component.machine[1]",
    "component.parts.box.children.label.fill",
    "component.states.idle.box.width",
    "component.states.idle.ghost.opacity",
  ]);
});

test("an extruded rect is a solid seen from 30° above, which tilts", () => {
  const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} is not ${expected}`);
  const bounds = (points: Array<[number, number]>): [number, number, number, number] => [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
  const rest = solidGeometry(343, 48, [14, 14, 14, 14], 0.5, 0.5, 6, 6, 0, 0);
  rest.face.forEach((value, index) => near(value, [1, 0, 0, 1, 0, 0][index]!, `rest face[${index}]`));
  bounds(rest.outline).forEach((value, index) => near(value, [-171.5, -24, 171.5, 30][index]!, `rest outline bound ${index}`));
  const pressed = solidGeometry(343, 48, [14, 14, 14, 14], 0.5, 0.5, 0, 6, 0, 0);
  near(pressed.face[5], 6, "a flattened face sinks onto the ground");
  near(bounds(pressed.outline)[3], 30, "the ground stays put");
  const headOn = solidGeometry(343, 48, [14, 14, 14, 14], 0.5, 0.5, 6, 6, -Math.PI / 6, 0);
  near(headOn.face[3], 1 / Math.cos(Math.PI / 6), "seen head-on the face is its full height");
  near(bounds(headOn.outline)[3], 24 / Math.cos(Math.PI / 6), "and no wall shows");
  const turned = solidGeometry(343, 48, [14, 14, 14, 14], 0.5, 0.5, 6, 6, 0, Math.PI / 6);
  near(turned.face[0], Math.cos(Math.PI / 6), "turning narrows the face");
  assert.ok(bounds(turned.outline)[0] < -171.5 * Math.cos(Math.PI / 6) - 1, "and shows its left wall");
  assert.ok(rest.facing && turned.facing, "the face shows while it faces the viewer");
  assert.ok(!solidGeometry(343, 48, [14, 14, 14, 14], 0.5, 0.5, 6, 6, 0, Math.PI).facing, "turned half way round it shows its back");
  const spun = solidGeometry(343, 48, [14, 14, 14, 14], 0.5, 0.5, 6, 6, 0, 2 * Math.PI);
  spun.face.forEach((value, index) => near(value, rest.face[index]!, `a full turn is rest, face[${index}]`));
});

test("no app component or animation bakes in display text (spec §2.1)", () => {
  const warnings: string[] = [];
  for (const folder of ["components", "animations"]) {
    for (const name of readdirSync(join(ROOT, folder)).filter((file) => file.endsWith(".bba.json") || file.endsWith(".agim"))) {
      const json = JSON.parse(readFileSync(join(ROOT, folder, name), "utf8")) as { component?: unknown };
      for (const warning of localizationWarnings(json.component)) warnings.push(`${folder}/${name} ${warning.path}: ${warning.message}`);
    }
  }
  assert.deepEqual(warnings, [], "move each string to a text prop (run `npm run bba -- validate`)");
});

test("the localization lint flags letters in any script, and not digits, symbols or opted-out parts", () => {
  const component = {
    props: { title: { type: "text", default: "Go" } },
    parts: {
      a: { type: "text", text: "=title" },
      b: { type: "text", text: "+5" },
      c: { type: "text", text: "0" },
      d: { type: "text", text: "مرحبا" },
      e: { type: "text", text: "A", localizable: false },
      f: { type: "text", text: "Done" },
    },
    variants: { size: { big: { "f.text": "Finished", "c.text": "9", states: { idle: { "b.text": "×" } } } } },
    accessibility: { label: "Close" },
  };
  assert.deepEqual(localizationWarnings(component).map((warning) => warning.path), [
    "component.parts.d.text",
    "component.parts.f.text",
    "component.variants.size.big.f.text",
    "component.accessibility.label",
  ]);
});
