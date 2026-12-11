import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  checkTheme,
  componentLooks,
  componentState,
  componentTransition,
  layoutComponent,
  prepareComponentTimeline,
  resolveProps,
  sampleComponentTimeline,
  type PropValue,
  type RawComponent,
} from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const APP_THEME = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8"))).theme!;
const component = (name: string): RawComponent => (JSON.parse(readFileSync(join(ROOT, "components", `${name}.bba.json`), "utf8")) as { component: RawComponent }).component;
const measure = (text: string, style: string, maxWidth: number): [number, number] => {
  const lineHeight = { "type.chatChip": 18, "type.widgetSlot": 20.29, "type.widgetPill": 14.32, "type.chatBody": 20.29, "type.chatRowCaption": 13.13, "type.chatRowValue": 17.9 }[style] ?? 20;
  const width = text.length * 8;
  if (width <= maxWidth) return [width, lineHeight];
  return [maxWidth, Math.ceil(width / maxWidth) * lineHeight];
};
const looks = (raw: RawComponent, props: Record<string, PropValue>, state: string) =>
  componentLooks(raw, resolveProps(raw, props), state, () => [0, 0, 0, 1], APP_THEME);
const layout = (raw: RawComponent, props: Record<string, PropValue>, size: [number, number]) =>
  layoutComponent(raw, props, size, measure, APP_THEME);
const transition = (raw: RawComponent, from: string, to: string, fps: number) =>
  componentTransition(raw, from, to, fps, APP_THEME);

test("the depth button's chip hugs its label on a 3pt ledge and presses on its own spring (iOS ChipControl)", () => {
  const raw = component("depthButton");
  const props = resolveProps(raw, { size: "chip", title: "Explain it more simply" });
  const { size, frames } = layout(raw, props, [343, 1000]);
  assert.deepEqual(size, [22 * 8 + 28, 39]);
  assert.deepEqual(frames.face, [0, 0, 22 * 8 + 28, 36]);
  assert.deepEqual(frames.label, [14, 9, 22 * 8, 18]);
  assert.equal(layout(raw, props, [120, 1000]).size[0], 120);
  assert.equal(componentState(raw, props, { pressed: true }), "chipPressed");
  assert.equal(componentState(raw, props, { hovered: true }), "idle");
  const press = transition(raw, "idle", "chipPressed", 60)!;
  const release = transition(raw, "chipPressed", "idle", 60)!;
  assert.equal(press.frames, 30);
  assert.equal(release.frames, 30);
  assert.ok(press.easing.progress(0.5, 0.5) > 1, "the 0.3 bounce overshoots");
  assert.equal(transition(raw, "idle", "pressed", 60)!.frames, 6, "the other presets keep their press");
  assert.equal(looks(raw, { size: "chip", title: "Because", chipTone: "dimmed" }, "idle").body!.opacity, 0.45);
});

test("the chip's widgetShake and the slot's shake run 0, -8, 7, -5, 3, 0 over 0.32s, linear (iOS WidgetBodyView.shake)", () => {
  for (const [name, timeline, part, props] of [
    ["depthButton", "widgetShake", "body", { size: "chip", title: "Therefore" }],
    ["widgetSlot", "shake", "body", { status: "wrong", word: "to" }],
  ] as const) {
    const raw = component(name);
    const resolved = resolveProps(raw, props);
    const prepared = prepareComponentTimeline(raw, resolved, timeline, 60, {}, layout(raw, resolved, [343, 1000]).size);
    assert.equal(prepared.duration, 19.2);
    const at = (frame: number) => Number(sampleComponentTimeline(prepared, frame)[part]!.translateX!);
    [0, -8, 7, -5, 3, 0].forEach((value, index) => assert.ok(Math.abs(at(index * 3.84) - value) < 1e-9, `${name} key ${index}`));
    assert.ok(Math.abs(at(1.92) - -4) < 1e-9, `${name} is linear between keys`);
  }
});

test("the widget slot is a 64 x 36 dashed blank, then the word plus 12 a side (iOS WidgetSlotView)", () => {
  const raw = component("widgetSlot");
  const at = (props: Record<string, string>) => layout(raw, resolveProps(raw, props), [343, 1000]).size;
  assert.deepEqual(at({ status: "empty", word: "Blank" }), [64, 36]);
  assert.deepEqual(at({ status: "filled", word: "a" }), [64, 36]);
  assert.deepEqual(at({ status: "right", word: "However" }), [7 * 8 + 24, 36]);
  assert.equal(looks(raw, { status: "empty" }, "idle").dash!.opacity, 1);
  assert.equal(looks(raw, { status: "wrong", word: "to" }, "idle").dash!.opacity, 0);
  assert.equal(looks(raw, { status: "wrong", word: "to" }, "idle").slot!.strokeWidth, 2);
});

test("the widget card's skeleton is 68 tall and its bars pulse 0.4 to 1 and back over 1.5s, linear (iOS ChatShimmerBar)", () => {
  const raw = component("widgetCard");
  const size = (props: Record<string, string | number | boolean>) => layout(raw, resolveProps(raw, props), [343, 1000]);
  assert.deepEqual(size({ loading: true }).size, [343, 68]);
  assert.deepEqual(size({ loading: true }).frames.topBar, [0, 0, 200, 14]);
  assert.deepEqual(size({ loading: true, practice: true }).frames.topBar, [0, 0, 220, 14]);
  assert.deepEqual(size({ tagTone: "red", bodyHeight: 60 }).frames.body, [16, 16 + 20.32 + 10, 311, 60]);
  const resolved = resolveProps(raw, { loading: true });
  const prepared = prepareComponentTimeline(raw, resolved, "pulse", 60, {}, [343, 68]);
  const opacity = (frame: number) => Number(sampleComponentTimeline(prepared, frame).topBar!.opacity!);
  assert.ok(Math.abs(opacity(0) - 0.4) < 1e-9 && Math.abs(opacity(45) - 1) < 1e-9 && Math.abs(opacity(22.5) - 0.7) < 1e-9);
  assert.equal(looks(raw, { loading: true }, "idle").topBar!.opacity, 1, "Reduce Motion rests at 1");
});

test("the composer is 48 tall with its line centered, grows to four lines, and makes room for the waveform while listening (iOS ComposerUIKitView)", () => {
  const raw = component("tutorComposer");
  const at = (props: Record<string, string | boolean>) => layout(raw, resolveProps(raw, props), [291, 1000]);
  const idle = at({});
  assert.deepEqual(idle.size, [291, 48]);
  assert.deepEqual(idle.frames.line, [16, (48 - 20.29) / 2, 259, 20.29]);
  assert.deepEqual(idle.frames.textClip, [0, 0, 259, 20.29]);
  const long = "x".repeat(259 * 10 / 8);
  assert.ok(Math.abs(at({ text: long, hasText: true }).size[1] - (4 * 20.29 + 20)) < 1e-9, "four lines, then iOS scrolls");
  assert.ok(Math.abs(at({ text: "x".repeat(40), hasText: true }).size[1] - (2 * 20.29 + 20)) < 1e-9);
  const listening = at({ mode: "listening" });
  assert.deepEqual(listening.frames.textClip, [29.5, 0, 229.5, 20.29], "the text starts 16 + 19.5 + 10 in");
  assert.deepEqual(listening.frames.waveform, [0, (20.29 - 20) / 2, 19.5, 20]);
  const states = ["idle", "focused", "listening", "inert"].map((mode) => componentState(raw, resolveProps(raw, { mode }), {}));
  assert.deepEqual(states, ["idle", "focused", "listening", "idle"]);
  assert.equal(componentState(raw, resolveProps(raw, { mode: "inert" }), { pressed: true }), "idle", "the inert field takes taps without a pressed look");
  const rim = transition(raw, "idle", "focused", 60)!;
  assert.equal(rim.frames, 15, "the rim's implicit Core Animation action: 0.25s");
  assert.ok(Math.abs(rim.easing.progress(0.5, 0.25) - 0.8024033877399112) < 1e-6, "CA's default timing, cubic(.25,.1,.25,1)");
  assert.equal(looks(raw, { mode: "listening" }, "listening").placeholderText!.text, "Listening…");
  assert.equal(looks(raw, { hasText: true }, "idle").placeholderText!.opacity, 0);
});

test("the composer's waveform dims to 0.3 in 0.35s, then lights bar by bar every 0.1236s on a 1.66s loop (SF Symbols variableColor.iterative)", () => {
  const raw = component("tutorComposer");
  const props = resolveProps(raw, { mode: "listening" });
  const start = prepareComponentTimeline(raw, props, "listenStart", 60, {}, [291, 48]);
  assert.equal(start.duration, 21);
  assert.equal(sampleComponentTimeline(start, 21).bar4!.opacity, 0.3);
  const listen = prepareComponentTimeline(raw, props, "listen", 60, {}, [291, 48]);
  assert.equal(listen.duration, 99.6);
  const opacity = (bar: number, frame: number) => Number(sampleComponentTimeline(listen, frame)[`bar${bar}`]!.opacity!);
  for (let bar = 1; bar <= 6; bar += 1) {
    const lit = 7.416 * (bar - 1) + 9.3;
    assert.ok(Math.abs(opacity(bar, lit) - 1) < 1e-9, `bar ${bar} peaks`);
    assert.ok(Math.abs(opacity(bar, lit + 34.2) - 0.3) < 1e-9, `bar ${bar} rests`);
  }
  assert.equal(opacity(6, 0), 0.3);
  assert.ok(Math.abs(opacity(1, 99.6) - 0.3) < 1e-9, "every bar is back at 0.3 when the loop restarts");
});

test("the action button is a flat 44pt square: mic, arrow or stop, a red fill while listening, and a darkened glyph while held (iOS UIButton .custom)", () => {
  const raw = component("tutorActionButton");
  const { size, frames } = layout(raw, resolveProps(raw, {}), [343, 1000]);
  assert.deepEqual(size, [44, 44]);
  assert.deepEqual(frames.micGlyph, [12, 10.25, 20, 23.5]);
  assert.deepEqual(frames.arrowGlyph, [12.75, 12, 18.5, 20]);
  assert.deepEqual(frames.stopGlyph, [2, 1.5, 15.5, 15.5]);
  const shown = (mode: string) => {
    const look = looks(raw, { mode }, "idle");
    return [look.micGlyph!.opacity, look.arrowGlyph!.opacity, look.stopBox!.opacity];
  };
  assert.deepEqual(shown("mic"), [1, 0, 0]);
  assert.deepEqual(shown("send"), [0, 1, 0]);
  assert.deepEqual(shown("stop"), [0, 0, 1]);
  assert.equal(componentState(raw, resolveProps(raw, {}), { pressed: true }), "pressed");
  assert.equal(transition(raw, "idle", "pressed", 60), null, "UIKit swaps the highlight at once");
});

test("the answer row hugs its caption and answer, and the answer wraps in what the caption leaves (iOS AnswerRowView)", () => {
  const raw = component("answerRow");
  const short = layout(raw, resolveProps(raw, { caption: "YOU", value: "Therefore," }), [323, 1000]);
  assert.deepEqual(short.size, [8 + 24 + 6 + 80 + 8, 17.9 + 6]);
  assert.deepEqual(short.frames.captionText, [8, (23.9 - 13.13) / 2, 24, 13.13]);
  const long = layout(raw, resolveProps(raw, { value: "x".repeat(60) }), [200, 1000]);
  assert.equal(long.size[0], 200);
  assert.deepEqual(long.frames.value, [38, 3, 200 - 16 - 24 - 6, 4 * 17.9]);
  assert.deepEqual(long.frames.valueText, [0, 0, 200 - 16 - 24 - 6, 4 * 17.9]);
  assert.equal(looks(raw, { tone: "wrong" }, "idle").row!.strokeWidth, 1.5);
});

test("the answer row hugs the host's rendered answer instead of its text when hostValue (iOS MeasuredMarkdownView)", () => {
  const raw = component("answerRow");
  const hosted = layout(raw, resolveProps(raw, { caption: "YOU", value: "(3, 0)", hostValue: true, valueWidth: 52, valueHeight: 22 }), [323, 1000]);
  assert.deepEqual(hosted.size, [8 + 24 + 6 + 52 + 8, 22 + 6]);
  assert.deepEqual(hosted.frames.valueContent, [0, 0, 52, 22]);
  assert.deepEqual(hosted.frames.valueText?.slice(2), [0, 0]);
});

test("a chat bubble can hold the host's rich content: it hugs contentWidth x contentHeight plus its padding, in place of the label (iOS MeasuredMarkdownView)", () => {
  const raw = component("chatBubble");
  const at = (props: Record<string, string | number | boolean>) => layout(raw, resolveProps(raw, props), [343, 1000]);
  const sent = at({ hostContent: true, contentWidth: 180, contentHeight: 46 });
  assert.deepEqual(sent.size, [5 + 14 + 180 + 14, 10 + 46 + 10]);
  assert.deepEqual(sent.frames.content, [14, 10, 180, 46]);
  assert.deepEqual(sent.frames.label, [14, 33, 0, 0]);
  const received = at({ role: "received", tail: "leading", hostContent: true, contentWidth: 180, contentHeight: 46, trailingSlack: 6 });
  assert.deepEqual(received.frames.bubble, [5, 0, 14 + 180 + 14 + 6, 66]);
  assert.equal(looks(raw, { hostContent: true }, "idle").label!.opacity, 0);
  assert.deepEqual(at({}).frames.content, [14, 10, 0, 0], "plain text stays the fallback");
});
