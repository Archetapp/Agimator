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
  resolveComponentPreviewProps,
  revealPartProps,
} from "../../studio/app/component-preview.js";
import { defaultComponentBottomTab, extractPersistedView, readPersistedView, VIEW_STORAGE_KEY } from "../../studio/app/store.js";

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
