import assert from "node:assert/strict";
import { test } from "node:test";
import { DomComponent, loadDocument } from "../src/index.js";

test("one-shot completion follows final cues and belongs only to its run", t => {
  let now = 0;
  let nextFrame = 0;
  const frames = new Map<number, () => void>();
  const advance = () => {
    now += 1000;
    const pending = [...frames.values()];
    frames.clear();
    for (const frame of pending) frame();
  };

  // Cues and the clock are all this zero-part component needs from the browser.
  const browser = {
    document: { createElement: () => ({ style: {}, dataset: {}, addEventListener() {}, removeAttribute() {}, remove() {} }) },
    ResizeObserver: class { disconnect() {} },
    requestAnimationFrame: (draw: () => void) => { frames.set(++nextFrame, draw); return nextFrame; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  };
  for (const [key, value] of Object.entries(browser)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  t.mock.method(performance, "now", () => now);

  const cues = [{ at: 3, emit: "first" }, { at: 6, emit: "last" }];
  const doc = loadDocument(JSON.stringify({
    bba: 0, name: "playback", fps: 60,
    component: {
      width: "hug", height: "hug", parts: {}, states: { idle: {} }, machine: [{ state: "idle" }],
      timelines: {
        once: { duration: 6, tracks: [], cues },
        held: { duration: 6, hold: true, tracks: [], cues },
        loop: { duration: 6, loop: true, tracks: [] },
      },
    },
  }));
  for (const reduceMotion of [false, true]) {
    const host = new DomComponent(doc, { reduceMotion });
    const events: string[] = [];
    let onFirst: (() => void) | undefined;
    host.on("first", () => { events.push("first"); onFirst?.(); });
    host.on("last", () => events.push("last"));
    const complete = () => events.push("complete");

    for (const name of ["once", "held"]) {
      host.play(name, {}, complete);
      if (!reduceMotion) assert.deepEqual(events, []);
      advance();
      advance();
      assert.deepEqual(events.splice(0), ["first", "last", "complete"]);
    }

    host.play("loop", {}, complete);
    advance();
    assert.deepEqual(events, []);
    host.stop();

    for (const cancel of [() => host.stop(), () => host.play("loop"), () => host.destroy()]) {
      onFirst = cancel;
      host.play("once", {}, complete);
      advance();
      assert.deepEqual(events.splice(0), ["first"]);
    }
  }
});
