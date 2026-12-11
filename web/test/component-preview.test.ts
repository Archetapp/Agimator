import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { JsonObject } from "../../studio/core/index.js";
import {
  autoComponentZoom,
  componentAxes,
  isCompactComponent,
  isComponentTimelineEngaged,
  isInteractiveComponent,
  propDrivesMachineState,
  resolveComponentPreviewProps,
  resolveGroupTileState,
  revealPartProps,
  shouldSuppressPartHandles,
} from "../../studio/app/component-preview.js";
import {
  activeDuration,
  setActivePlayable,
  stopPlayback,
  type Playable,
} from "../../studio/app/playback.js";
import {
  current,
  defaultComponentBottomTab,
  extractPersistedView,
  readPersistedView,
  resetComponentPreviewProps,
  select,
  setComponentPreviewProp,
  update,
  VIEW_STORAGE_KEY,
} from "../../studio/app/store.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function loadComponent(name: string): JsonObject {
  const raw = JSON.parse(readFileSync(join(ROOT, "components", `${name}.bba.json`), "utf8")) as JsonObject;
  return raw.component as JsonObject;
}

test("componentAxes discovers enum props first (richest first), then multi-states, then bools", () => {
  const tierLogo = loadComponent("tierLogo");
  const axes = componentAxes(tierLogo);
  assert.equal(axes[0]?.key, "prop:tier");
  assert.equal(axes[0]?.values.length, 7);
  assert.deepEqual(
    axes[0]?.values.map((v) => v.id),
    ["foundations", "algebra", "functions", "systems", "quadratics", "geometryTrig", "dataAnalysis"],
  );
  assert.equal(axes[1]?.key, "prop:muted");
  assert.equal(axes[1]?.values.length, 2);
  // Single state (`idle`) should not produce a state axis.
  assert.equal(axes.some((a) => a.kind === "state"), false);

  const depthButton = loadComponent("depthButton");
  const depthAxes = componentAxes(depthButton);
  assert.equal(depthAxes[0]?.key, "prop:size");
  assert.equal(depthAxes[1]?.key, "prop:role");
  assert.ok(depthAxes.some((a) => a.kind === "state" && a.values.length > 1));
});

test("revealPartProps auto-switches variant prop when selecting a hidden variant layer or its descendant", () => {
  const tierLogo = loadComponent("tierLogo");

  // Default tier is `foundations`, so `dataAnalysis` and its children have opacity 0.
  assert.deepEqual(revealPartProps(tierLogo, "dataAnalysis", {}), { tier: "dataAnalysis" });
  assert.deepEqual(revealPartProps(tierLogo, "aBar1", {}), { tier: "dataAnalysis" });
  assert.deepEqual(revealPartProps(tierLogo, "aLedge", {}), { tier: "dataAnalysis" });

  // Already visible under current preview props -> no change needed.
  assert.equal(revealPartProps(tierLogo, "dataAnalysis", { tier: "dataAnalysis" }), null);
  assert.equal(revealPartProps(tierLogo, "logo", {}), null);

  // Reverse direction: while previewing `dataAnalysis`, clicking `foundations` reveals `foundations`.
  assert.deepEqual(revealPartProps(tierLogo, "foundations", { tier: "dataAnalysis" }), { tier: "foundations" });
});

test("compact and auto-zoom heuristics distinguish tiny icons from full-width UI components", () => {
  const tierLogo = loadComponent("tierLogo");
  assert.equal(isCompactComponent(tierLogo), true);
  assert.equal(autoComponentZoom(tierLogo), 2);

  const depthButton = loadComponent("depthButton");
  assert.equal(isCompactComponent(depthButton), false);
  assert.equal(autoComponentZoom(depthButton), 1);
});

test("resolveComponentPreviewProps overlays timeline `with` defaults underneath user overrides", () => {
  const tabButton = loadComponent("tabButton");
  const forUnlock = resolveComponentPreviewProps(tabButton, {}, "unlock");
  assert.equal(forUnlock.locked, true);
  assert.equal(forUnlock.unlocking, true);

  // Explicit user override takes precedence over timeline `with`.
  const overridden = resolveComponentPreviewProps(tabButton, { locked: false }, "unlock");
  assert.equal(overridden.locked, false);
  assert.equal(overridden.unlocking, true);
});

test("persisted view cleanly round-trips Group view mode, appearance, and zoom", () => {
  const snapshot = extractPersistedView({
    appearance: "dark",
    area: "components",
    selection: { doc: "tierLogo", part: null, node: null, state: null, timeline: "pop", track: null, key: null, cue: null },
    themeSection: "colors",
    themeSelection: null,
    themeNamespace: null,
    rightTab: "design",
    previewWidth: null,
    showGuides: true,
    canvasZoom: 1,
    bottomHeight: 268,
    loop: true,
    playbackSpeed: 1,
    followAgent: true,
    scene3dStage: { mode: "pose", fromState: null, toState: null, action: null },
    componentViewMode: "group",
    componentGroupAppearance: "both",
    componentZoom: 3,
    dock: { open: false },
  });
  const stored = new Map<string, string>([[VIEW_STORAGE_KEY, JSON.stringify(snapshot)]]);
  const parsed = readPersistedView({ getItem: (k) => stored.get(k) ?? null });
  assert.equal(parsed.componentViewMode, "group");
  assert.equal(parsed.componentGroupAppearance, "both");
  assert.equal(parsed.componentZoom, 3);
});

test("defaultComponentBottomTab opens Timelines directly for single-state animated components like tierLogo", () => {
  const tierLogoRaw = JSON.parse(readFileSync(join(ROOT, "components", "tierLogo.bba.json"), "utf8")) as JsonObject;
  const depthRaw = JSON.parse(readFileSync(join(ROOT, "components", "depthButton.bba.json"), "utf8")) as JsonObject;

  assert.equal(
    defaultComponentBottomTab({ name: "tierLogo", kind: "component", raw: tierLogoRaw }),
    "timeline",
  );
  assert.equal(
    defaultComponentBottomTab({ name: "depthButton", kind: "component", raw: depthRaw }),
    "states",
  );
});

test("resolveGroupTileState lets machine-driven prop axes evaluate live while preserving orthogonal states on variant axes", () => {
  const mascot: JsonObject = {
    props: {
      mood: { type: "enum", values: ["idle", "happy", "thinking", "surprised"], default: "idle" },
      body: { type: "enum", values: ["dot", "blob", "star"], default: "dot" },
    },
    width: 120,
    height: 120,
    parts: {
      stage: {
        type: "group",
        children: {
          bodyDot: { type: "ellipse", present: 1 },
          bodyBlob: { type: "path", d: "M0 0", viewBox: [0, 0, 10, 10], present: 0 },
          bodyStar: { type: "path", d: "M0 0", viewBox: [0, 0, 10, 10], present: 0 },
        },
      },
    },
    variants: {
      body: {
        blob: { "bodyDot.present": 0, "bodyBlob.present": 1 },
        star: { "bodyDot.present": 0, "bodyStar.present": 1 },
      },
    },
    states: {
      idle: {},
      happy: {},
      thinking: {},
      surprised: {},
      pressed: {},
    },
    machine: [
      { when: { pressed: true }, state: "pressed" },
      { when: { mood: "happy" }, state: "happy" },
      { when: { mood: "thinking" }, state: "thinking" },
      { when: { mood: "surprised" }, state: "surprised" },
      { state: "idle" },
    ],
  };

  const axes = componentAxes(mascot);
  const moodAxis = axes.find((a) => a.key === "prop:mood")!;
  const bodyAxis = axes.find((a) => a.key === "prop:body")!;
  const stateAxis = axes.find((a) => a.key === "state")!;

  assert.equal(propDrivesMachineState(mascot, "mood"), true);
  assert.equal(propDrivesMachineState(mascot, "body"), false);

  // Even when `selection.state` is forced to `"idle"`, grouping by `mood` must NOT force `"idle"` on every tile.
  assert.equal(resolveGroupTileState(mascot, moodAxis, "happy", {}, "idle"), null);
  assert.equal(resolveGroupTileState(mascot, moodAxis, "thinking", {}, "surprised"), null);

  // Grouping by pure variant prop `body` keeps `selection.state` so all bodies can be viewed in `"surprised"`.
  assert.equal(resolveGroupTileState(mascot, bodyAxis, "blob", {}, "surprised"), "surprised");
  assert.equal(resolveGroupTileState(mascot, bodyAxis, "star", {}, null), null);

  // Grouping by `state` always forces each tile's own state.
  assert.equal(resolveGroupTileState(mascot, stateAxis, "happy", {}, "idle"), "happy");

  // Real library components: `sectionBanner.tint` and `tutorComposer.mode` drive the machine; `depthButton.size` is orthogonal at rest.
  const sectionBanner = loadComponent("sectionBanner");
  const tutorComposer = loadComponent("tutorComposer");
  const depthButton = loadComponent("depthButton");
  assert.equal(propDrivesMachineState(sectionBanner, "tint"), true);
  assert.equal(propDrivesMachineState(tutorComposer, "mode"), true);
  assert.equal(propDrivesMachineState(depthButton, "size"), false);
  assert.equal(propDrivesMachineState(depthButton, "enabled"), true);

  // `revealPartProps` also reveals variant parts hidden via `present: 0`.
  assert.deepEqual(revealPartProps(mascot, "bodyBlob", {}), { body: "blob" });
  assert.deepEqual(revealPartProps(mascot, "bodyStar", { body: "blob" }), { body: "star" });
  assert.equal(revealPartProps(mascot, "bodyBlob", { body: "blob" }), null);
});

test("setComponentPreviewProp releases a forced state only when changing a machine-driven prop", () => {
  const mascotDoc = {
    name: "orbiTest",
    kind: "component" as const,
    raw: {
      bba: 0,
      name: "orbiTest",
      fps: 60,
      component: {
        props: {
          mood: { type: "enum", values: ["idle", "happy", "surprised"], default: "idle" },
          body: { type: "enum", values: ["dot", "blob"], default: "dot" },
        },
        parts: { root: { type: "rect" } },
        variants: { body: { blob: { "root.cornerRadius": 20 } } },
        states: { idle: {}, happy: {}, surprised: {} },
        machine: [
          { when: { mood: "happy" }, state: "happy" },
          { when: { mood: "surprised" }, state: "surprised" },
          { state: "idle" },
        ],
      },
    } as JsonObject,
  };

  const prev = current();
  try {
    update({ documents: { ...prev.documents, orbiTest: mascotDoc } });
    select({ doc: "orbiTest", state: "surprised" });

    // Switching orthogonal variant prop `body` keeps `selection.state = "surprised"`.
    setComponentPreviewProp("orbiTest", "body", "blob");
    assert.equal(current().previewProps.orbiTest?.body, "blob");
    assert.equal(current().selection.state, "surprised");

    // Switching machine-driven prop `mood` hands state back to Live (`null`) so `happy` renders immediately.
    setComponentPreviewProp("orbiTest", "mood", "happy");
    assert.equal(current().previewProps.orbiTest?.mood, "happy");
    assert.equal(current().selection.state, null);

    resetComponentPreviewProps("orbiTest");
    assert.equal(current().previewProps.orbiTest, undefined);
  } finally {
    update({ documents: prev.documents, selection: prev.selection, previewProps: prev.previewProps });
  }
});

test("switching animations while playing preserves playback and resumes on the new playable", () => {
  const animComp = (name: string, timelines: JsonObject) => ({
    name,
    kind: "component" as const,
    raw: {
      bba: 0,
      name,
      fps: 60,
      component: {
        parts: { root: { type: "rect" } },
        states: { idle: {} },
        machine: [{ state: "idle" }],
        timelines,
      },
    } as JsonObject,
  });

  const docA = animComp("orbiA", {
    breathe: { duration: 180, loop: true, tracks: [] },
    orbit: { duration: 150, tracks: [] },
  });
  const docB = animComp("orbiB", {
    twist: { duration: 90, tracks: [] },
  });

  const prev = current();
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  let nextRafId = 1;
  globalThis.requestAnimationFrame = () => nextRafId++;
  globalThis.cancelAnimationFrame = () => {};

  const shownFrames: number[] = [];
  const makePlayable = (duration: number, loop = false): Playable => ({
    frame: 0,
    duration,
    fps: 60,
    loop,
    play() {},
    pause() {},
    show(f: number) {
      shownFrames.push(f);
    },
  });

  try {
    update({
      area: "animations",
      loop: true,
      playing: true,
      frame: 42,
      documents: { ...prev.documents, orbiA: docA, orbiB: docB },
      selection: { doc: "orbiA", part: null, node: null, state: null, timeline: "breathe", track: null, key: null, cue: null },
    });

    // Switching timeline on the same component keeps playing and resets frame to 0.
    select({ timeline: "orbit", track: null, key: null, cue: null });
    assert.equal(current().playing, true);
    assert.equal(current().frame, 0);
    assert.equal(current().selection.timeline, "orbit");

    // Registering the new playable immediately starts it from frame 0 and updates activeDuration.
    const orbitPlayable = makePlayable(150);
    setActivePlayable(orbitPlayable);
    assert.equal(current().playing, true);
    assert.equal(activeDuration()?.duration, 150);
    assert.equal(shownFrames.at(-1), 0);

    // Switching to a different animated document in Animations workspace also keeps playing.
    update({ frame: 25 });
    select({ doc: "orbiB", timeline: "twist" });
    assert.equal(current().playing, true);
    assert.equal(current().frame, 0);
    const twistPlayable = makePlayable(90);
    setActivePlayable(twistPlayable);
    assert.equal(current().playing, true);
    assert.equal(activeDuration()?.duration, 90);

    // When paused, switching timelines stays paused and updates duration cleanly.
    update({ playing: false, frame: 30 });
    select({ doc: "orbiA", timeline: "breathe" });
    assert.equal(current().playing, false);
    assert.equal(current().frame, 0);
    const breathePlayable = makePlayable(180, true);
    setActivePlayable(breathePlayable);
    assert.equal(current().playing, false);
    assert.equal(activeDuration()?.duration, 180);

    setActivePlayable(null);
  } finally {
    setActivePlayable(null);
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
    update({
      area: prev.area,
      loop: prev.loop,
      playing: prev.playing,
      frame: prev.frame,
      documents: prev.documents,
      selection: prev.selection,
    });
  }
});

test("Live mode suppresses PartHandles on interactive components and only engages timeline scrubbing explicitly (#16)", () => {
  const orbi = (JSON.parse(readFileSync(join(ROOT, "components", "orbi.agim"), "utf8")) as JsonObject).component as JsonObject;
  const depthButton = loadComponent("depthButton");
  const tierLogo = loadComponent("tierLogo");
  const bankCoin = loadComponent("bankCoin");

  assert.equal(isInteractiveComponent(orbi), true);
  assert.equal(isInteractiveComponent(depthButton), true);
  assert.equal(isInteractiveComponent(tierLogo), false);
  assert.equal(isInteractiveComponent(bankCoin), false);

  // In Live mode (state === null), PartHandles stay out of the way on interactive components so clicks reach DomComponent.
  assert.equal(shouldSuppressPartHandles({ component: orbi, state: null, playing: false }), true);
  assert.equal(shouldSuppressPartHandles({ component: depthButton, state: null, playing: false }), true);
  // Switching to an explicit state restores PartHandles for direct editing.
  assert.equal(shouldSuppressPartHandles({ component: orbi, state: "idle", playing: false }), false);
  assert.equal(shouldSuppressPartHandles({ component: depthButton, state: "pressed", playing: false }), false);
  // Non-interactive single-state components keep PartHandles active even when state === null.
  assert.equal(shouldSuppressPartHandles({ component: tierLogo, state: null, playing: false }), false);
  // Playing any timeline always suppresses PartHandles.
  assert.equal(shouldSuppressPartHandles({ component: tierLogo, state: "idle", playing: true }), true);

  // Timeline scrubbing only engages when explicitly previewing, playing, or at a non-zero frame.
  assert.equal(
    isComponentTimelineEngaged({ activeTimeline: "breathe", isPreviewForDoc: false, playing: false, frame: 0 }),
    false,
  );
  assert.equal(
    isComponentTimelineEngaged({ activeTimeline: "breathe", isPreviewForDoc: true, playing: false, frame: 0 }),
    true,
  );
  assert.equal(
    isComponentTimelineEngaged({ activeTimeline: "breathe", isPreviewForDoc: false, playing: true, frame: 0 }),
    true,
  );
  assert.equal(
    isComponentTimelineEngaged({ activeTimeline: "breathe", isPreviewForDoc: false, playing: false, frame: 12 }),
    true,
  );
  assert.equal(
    isComponentTimelineEngaged({ activeTimeline: null, isPreviewForDoc: true, playing: true, frame: 12 }),
    false,
  );
});

test("stopPlayback synchronously halts active playback without toggling it back on (#16)", () => {
  const prev = current();
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  let paused = 0;
  let cancelled = 0;
  globalThis.requestAnimationFrame = () => 77;
  globalThis.cancelAnimationFrame = () => {
    cancelled += 1;
  };
  const playable: Playable = {
    frame: 0,
    duration: 60,
    fps: 60,
    play() {},
    pause() {
      paused += 1;
    },
    show() {},
  };

  try {
    update({ playing: true, frame: 10 });
    setActivePlayable(playable);
    assert.equal(current().playing, true);
    stopPlayback();
    assert.equal(current().playing, false);
    assert.ok(paused >= 1);
    assert.ok(cancelled >= 1);
    // Calling stopPlayback again stays stopped (never toggles back on).
    stopPlayback();
    assert.equal(current().playing, false);
  } finally {
    setActivePlayable(null);
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
    update({ playing: prev.playing, frame: prev.frame });
  }
});
