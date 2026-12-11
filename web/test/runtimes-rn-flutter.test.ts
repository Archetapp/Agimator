import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkTheme, loadDocument, type RGBA } from "../src/index.js";
import { evaluateRnComponent, interpolatePathData, prepareComponentTimeline, RnTimelineSession, sampleComponentTimeline } from "../../react-native/src/index.js";
import { reactNativeWrapperSource } from "../../tools/bba/codegen-react-native.js";
import { flutterWrapperSource } from "../../tools/bba/codegen-flutter.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURES = join(ROOT, "fixtures");
const TOLERANCE = 1e-4;

function close(actual: unknown, expected: unknown, where: string): void {
  if (typeof expected === "number") {
    assert.equal(typeof actual, "number", `${where}: expected number`);
    assert.ok(Math.abs((actual as number) - expected) <= TOLERANCE, `${where}: got ${actual}, expected ${expected}`);
    return;
  }
  const parts = expected as unknown[];
  assert.ok(Array.isArray(actual) && actual.length === parts.length, `${where}: expected ${parts.length} parts`);
  parts.forEach((p, idx) => close((actual as unknown[])[idx], p, `${where}[${idx}]`));
}

test("React Native runtime passes every Agimator timeline conformance fixture within 1e-4", () => {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".bba.json")).sort();
  assert.ok(files.length > 0);
  for (const file of files) {
    const doc = loadDocument(readFileSync(join(FIXTURES, file), "utf8"));
    const expected = JSON.parse(readFileSync(join(FIXTURES, file.replace(".bba.json", ".expected.json")), "utf8")) as {
      params?: Record<string, number>;
      tokens?: Record<string, RGBA>;
      timelines: Record<string, { samples: Array<{ frame: number; values: Record<string, number | number[]> }>; cues: Array<[number, string, number?]> }>;
    };
    for (const [tlName, want] of Object.entries(expected.timelines)) {
      const session = new RnTimelineSession(doc, tlName, {
        params: expected.params,
        resolveColor: (token) => expected.tokens?.[token] ?? [0, 0, 0, 1],
      });
      for (const sample of want.samples) {
        const frame = session.sample(sample.frame);
        for (const [key, val] of Object.entries(sample.values)) {
          const dot = key.indexOf(".");
          const target = key.slice(0, dot);
          const prop = key.slice(dot + 1);
          close(frame.values[target]?.[prop], val, `${file} ${tlName}@${sample.frame} ${key}`);
        }
      }
      session.reset();
      const allCues: string[] = [];
      for (let f = 0; f <= session.timeline.duration; f += 1) {
        allCues.push(...session.sample(f).cues.map((c) => c.emit));
      }
      assert.deepEqual(allCues, want.cues.map((c) => c[1]), `${file} ${tlName}: cue order`);
    }
  }
});

test("React Native component evaluator resolves 2.5D extrusion, press states, theme colors, and accessibility", () => {
  const doc = loadDocument(readFileSync(join(ROOT, "components/depthButton.bba.json"), "utf8"));
  const theme = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8"))).theme!;

  const idle = evaluateRnComponent(doc, { props: { title: "CONTINUE" }, input: { pressed: false }, theme, appearance: "light" });
  const pressed = evaluateRnComponent(doc, { props: { title: "CONTINUE" }, input: { pressed: true }, theme, appearance: "light" });

  assert.equal(idle.state, "idle");
  assert.equal(pressed.state, "pressed");
  assert.equal(idle.accessibilityRole, "button");
  assert.equal(idle.accessibilityLabel, "CONTINUE");
  assert.ok(idle.width > 0 && idle.height > 0);

  const idleFace = idle.nodes.find((n) => n.name === "face");
  const pressedFace = pressed.nodes.find((n) => n.name === "face");
  assert.ok(idleFace?.extrudePlate, "idle button has 2.5D extrude plate");
  assert.equal(pressedFace?.extrudePlate, undefined, "pressed button compresses 2.5D extrude plate");
});

test("CLI `agimator codegen-file` emits typed React Native (.tsx) and Flutter (.dart) wrappers", () => {
  const buttonPath = join(ROOT, "components/depthButton.bba.json");
  const buttonText = readFileSync(buttonPath, "utf8");
  const buttonDoc = loadDocument(buttonText);

  const rn = reactNativeWrapperSource(buttonDoc, "components/depthButton.bba.json", buttonText);
  assert.match(rn, /from "react-native"/);
  assert.match(rn, /evaluateRnComponent/);
  assert.match(rn, /onTap\?: \(\) => void;/);

  const dart = flutterWrapperSource(buttonDoc, "components/depthButton.bba.json", buttonText);
  assert.match(dart, /package:agimator_flutter\/agimator\.dart/);
  assert.match(dart, /class DepthButtonWidget extends StatelessWidget/);
  assert.match(dart, /AgimatorComponentWidget/);

  const cli = join(ROOT, "build/tools/bba/cli.js");
  assert.match(execFileSync(process.execPath, [cli, "codegen-file", buttonPath, "--lang", "react-native"], { encoding: "utf8" }), /export function DepthButton/);
  assert.match(execFileSync(process.execPath, [cli, "codegen-file", buttonPath, "--lang", "flutter"], { encoding: "utf8" }), /class DepthButtonWidget/);
});

test("React Native runtime evaluates wave contours (#13), hover pointer bindings (#14), and state-bound timelines (#15)", () => {
  const orbiDoc = loadDocument(JSON.stringify({
    bba: 0,
    name: "orbiRn",
    fps: 60,
    component: {
      width: 160,
      height: 160,
      parts: {
        bodyCloud: {
          type: "path",
          wave: { lobes: 7, baseRadius: 50, amplitude: 6, phase: 0 },
          fill: "token:shared.button.primaryBackground",
        },
        eyeGaze: {
          type: "ellipse",
          width: 24,
          height: 24,
          fill: "token:shared.text.primary",
        },
      },
      states: { idle: { timeline: "breathe", blendIn: 120 } },
      machine: [{ state: "idle" }],
      timelines: {
        breathe: {
          duration: 60,
          loop: true,
          tracks: [{ part: "bodyCloud", field: "wave.phase", keys: [[0, 0], [60, 6.2832]] }],
        },
      },
      bindings: [
        { part: "eyeGaze", field: "translateX", expr: "(pointerX - 0.5) * 30", when: { hovered: true } },
      ],
    },
  }));

  const evalRes = evaluateRnComponent(orbiDoc, {
    input: { hovered: true },
    pointer: { x: 1, y: 0.5 },
  });
  assert.deepEqual(evalRes.stateTimeline, { timeline: "breathe", blendIn: 120 });
  const cloud = evalRes.nodes.find((n) => n.name === "bodyCloud")!;
  assert.ok(cloud.pathD?.startsWith("M") && cloud.pathD.includes(" C") && cloud.pathD.endsWith(" Z"));
  assert.deepEqual(cloud.pathViewBox, [0, 0, 112, 112]);
  const eye = evalRes.nodes.find((n) => n.name === "eyeGaze")!;
  assert.deepEqual(eye.style.transform, [{ translateX: 15 }]);
});

test("React Native runtime supports animatable SVG path.d morphing in states and timelines (#17)", () => {
  const pill = "M 14 2 C 18 2 21 6 21 14 C 21 22 18 26 14 26 C 10 26 7 22 7 14 C 7 6 10 2 14 2 Z";
  const happy = "M 4 17 C 7 8 21 8 24 17 C 20 13 8 13 4 17 Z";
  const sleepy = "M 4 11 C 7 20 21 20 24 11 C 20 15 8 15 4 11 Z";

  const doc = loadDocument(JSON.stringify({
    bba: 0,
    name: "morphEyeRn",
    fps: 60,
    component: {
      width: 28,
      height: 28,
      props: { mood: { type: "enum", values: ["idle", "happy", "sleepy"], default: "idle" } },
      parts: {
        leftEye: { type: "path", viewBox: [0, 0, 28, 28], d: pill, fill: "token:shared.text.primary" },
      },
      states: {
        idle: {},
        happy: { "leftEye.d": happy },
        sleepy: { "leftEye.d": sleepy },
      },
      machine: [
        { when: { mood: "happy" }, state: "happy" },
        { when: { mood: "sleepy" }, state: "sleepy" },
        { state: "idle" },
      ],
      timelines: {
        wink: {
          duration: 24,
          tracks: [{ part: "leftEye", field: "d", keys: [[0, pill, "linear"], [12, happy, "linear"], [24, sleepy]] }],
        },
      },
    },
  }));

  const happyEval = evaluateRnComponent(doc, { props: { mood: "happy" } });
  assert.equal(happyEval.nodes.find((n) => n.name === "leftEye")?.pathD, happy);

  const tl = prepareComponentTimeline(doc.component!, { mood: "idle" }, "wink", 60, {}, [28, 28]);
  const midEval = evaluateRnComponent(doc, { timelineFrame: sampleComponentTimeline(tl, 6) });
  assert.equal(
    midEval.nodes.find((n) => n.name === "leftEye")?.pathD,
    "M14 6.125 C18.125 6.125 21.75 9.25 22.5 15.5 C21.5 18.5 18 20 14 20 C10 20 6.5 18.5 5.5 15.5 C6.25 9.25 9.875 6.125 14 6.125 Z",
  );
  assert.equal(
    interpolatePathData(happy, sleepy, 0.5),
    "M4 14 C7.5 11.5 20.5 11.5 24 14 C20.5 16.5 7.5 16.5 4 14 Z",
  );
});
