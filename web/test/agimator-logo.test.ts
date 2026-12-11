import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkDocument,
  checkTheme,
  componentLooks,
  componentState,
  componentStateTimeline,
  componentTransition,
  layoutComponent,
  prepareComponentTimeline,
  resolveComponentTrigger,
  resolveProps,
  sampleComponentTimeline,
  themeColorResolver,
} from "../src/index.js";
import { AGIMATOR_LOGO_DOC, AGIMATOR_LOGO_RAW, AGIMATOR_LOGO_THEME } from "../../studio/app/agimator-logo-doc.js";
import { STUDIO_RAIL_TAB_DOC, STUDIO_RAIL_TAB_RAW, STUDIO_RAIL_THEME } from "../../studio/app/studio-rail-tab-doc.js";
import {
  STUDIO_KEYS_TAB_DOC,
  STUDIO_KEYS_TAB_RAW,
  STUDIO_ROADMAP_TAB_DOC,
  STUDIO_ROADMAP_TAB_RAW,
  STUDIO_SUPPORT_TAB_DOC,
  STUDIO_SUPPORT_TAB_RAW,
  STUDIO_DOCS_TAB_DOC,
  STUDIO_DOCS_TAB_RAW,
} from "../../studio/app/studio-utility-tabs-doc.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

test("components/agimatorLogo.agim stays in sync with AGIMATOR_LOGO_RAW and validates against workspace theme", () => {
  const fileRaw = JSON.parse(readFileSync(join(ROOT, "components/agimatorLogo.agim"), "utf8"));
  assert.deepEqual(fileRaw, AGIMATOR_LOGO_RAW);

  const workspaceTheme = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8"))).theme;
  assert.ok(workspaceTheme, "workspace theme should be valid");

  const checked = checkDocument(fileRaw);
  assert.equal(checked.issues.length, 0, `unexpected issues: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  assert.ok(checked.doc?.component);
  const resolveWorkspace = themeColorResolver(workspaceTheme, "light");
  const props = resolveProps(checked.doc.component, { size: 28, variant: "gradient" });
  const looks = componentLooks(checked.doc.component, props, "idle", resolveWorkspace, workspaceTheme);
  assert.ok(looks.tile);
});

test("agimatorLogo lays out at arbitrary sizes, collapses slices flush on press, and uses real multi-frame transitions", () => {
  const component = AGIMATOR_LOGO_DOC.component!;
  const resolveColor = themeColorResolver(AGIMATOR_LOGO_THEME, "light");
  const measure = () => [0, 0] as [number, number];

  for (const size of [22, 28, 64]) {
    const props = resolveProps(component, { size, variant: "gradient" });
    const laid = layoutComponent(component, props, [size, size], measure, AGIMATOR_LOGO_THEME);
    assert.deepEqual(laid.size, [size, size]);

    assert.equal(componentState(component, props, { pressed: false, hovered: false }), "idle");
    assert.equal(componentState(component, props, { pressed: false, hovered: true }), "hovered");
    assert.equal(componentState(component, props, { pressed: true, hovered: true }), "pressed");

    const pressed = componentLooks(component, props, "pressed", resolveColor, AGIMATOR_LOGO_THEME);
    assert.ok(Math.abs(Number(pressed.echo1!.translateX) - size * 0.2125) < 1e-4);
    assert.ok(Math.abs(Number(pressed.echo2!.translateX) - size * 0.10625) < 1e-4);
    assert.equal(pressed.echo1!.opacity, 0);
    assert.equal(pressed.echo2!.opacity, 0);
  }

  for (const [from, to, minFrames] of [
    ["idle", "hovered", 12],
    ["idle", "pressed", 5],
    ["pressed", "idle", 24],
  ] as const) {
    const tr = componentTransition(component, from, to, AGIMATOR_LOGO_DOC.fps, AGIMATOR_LOGO_THEME);
    assert.ok(tr && tr.frames >= minFrames, `agimatorLogo ${from}->${to} expected >= ${minFrames} frames, got ${tr?.frames}`);
  }
});

test("agimatorLogo samples all 5 named timelines cleanly", () => {
  const component = AGIMATOR_LOGO_DOC.component!;
  const props = resolveProps(component, { size: 28, variant: "gradient" });
  const expectedTimelines = ["intro", "snap", "thinking", "playhead", "flow"] as const;

  for (const name of expectedTimelines) {
    const tl = prepareComponentTimeline(component, props, name, AGIMATOR_LOGO_DOC.fps, {}, [28, 28]);
    assert.ok(tl.duration > 0, `${name} should have positive duration`);
    for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
      const sample = sampleComponentTimeline(tl, tl.duration * frac);
      for (const [part, fields] of Object.entries(sample)) {
        for (const [field, val] of Object.entries(fields)) {
          assert.ok(Number.isFinite(val), `${name} @ ${frac} ${part}.${field} must be finite`);
        }
      }
    }
  }
});

test("components/studioRailTab.agim stays in sync, validates, and drives all 4 icons with real multi-frame transitions", () => {
  const fileRaw = JSON.parse(readFileSync(join(ROOT, "components/studioRailTab.agim"), "utf8"));
  assert.deepEqual(fileRaw, STUDIO_RAIL_TAB_RAW);

  const workspaceTheme = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8"))).theme!;
  const checked = checkDocument(fileRaw);
  assert.equal(checked.issues.length, 0, `unexpected issues: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);

  const component = STUDIO_RAIL_TAB_DOC.component!;
  const measure = () => [48, 11] as [number, number];

  for (const appearance of ["light", "dark"] as const) {
    const resolveStudio = themeColorResolver(STUDIO_RAIL_THEME, appearance);
    const resolveWorkspace = themeColorResolver(workspaceTheme, appearance);

    for (const icon of ["components", "animations", "theme", "explore"] as const) {
      const props = resolveProps(component, { icon, label: icon, selected: true });
      const laid = layoutComponent(component, props, [64, 80], measure, STUDIO_RAIL_THEME);
      assert.equal(laid.size[0], 64);
      assert.ok(laid.size[1] > 30 && laid.size[1] < 60, `unexpected height ${laid.size[1]}`);

      const expectedPresent =
        icon === "components"
          ? "compGroup"
          : icon === "animations"
            ? "animGroup"
            : icon === "theme"
              ? "themeGroup"
              : "exploreGroup";
      for (const group of ["compGroup", "animGroup", "themeGroup", "exploreGroup"] as const) {
        const [, , w, h] = laid.frames[group]!;
        if (group === expectedPresent) {
          assert.equal(w, 18);
          assert.equal(h, 18);
        } else {
          assert.equal(w, 0);
          assert.equal(h, 0);
        }
      }

      assert.equal(componentState(component, props, { pressed: false, hovered: false }), "selected");
      assert.equal(componentState(component, props, { pressed: false, hovered: true }), "selectedHovered");
      assert.equal(componentState(component, props, { pressed: true, hovered: true }), "selectedPressed");

      assert.ok(componentLooks(component, props, "selected", resolveStudio, STUDIO_RAIL_THEME).surface);
      assert.ok(componentLooks(component, props, "hovered", resolveWorkspace, workspaceTheme).surface);
    }
  }

  // Verify every state transition uses real frame counts (>= 5 frames on press, >= 28 frames on hover/select)
  for (const [from, to, minFrames] of [
    ["idle", "hovered", 28],
    ["idle", "selected", 28],
    ["idle", "pressed", 5],
    ["pressed", "selectedHovered", 28],
    ["selected", "idle", 28],
  ] as const) {
    const tr = componentTransition(component, from, to, STUDIO_RAIL_TAB_DOC.fps, STUDIO_RAIL_THEME);
    assert.ok(tr && tr.frames >= minFrames, `studioRailTab ${from}->${to} expected >= ${minFrames} frames, got ${tr?.frames}`);
  }

  const baseProps = resolveProps(component, { icon: "animations", label: "Animations", selected: true });
  const tl = prepareComponentTimeline(component, baseProps, "playing", STUDIO_RAIL_TAB_DOC.fps, {}, [64, 49]);
  assert.ok(tl.duration > 0);
  for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
    const sample = sampleComponentTimeline(tl, tl.duration * frac);
    for (const [part, fields] of Object.entries(sample)) {
      for (const [field, val] of Object.entries(fields)) {
        assert.ok(Number.isFinite(val), `playing @ ${frac} ${part}.${field} must be finite`);
      }
    }
  }
});

test("bottom-rail utility components (studioDocsTab, studioKeysTab, studioRoadmapTab, studioSupportTab) stay in sync, validate, and animate cleanly", () => {
  const workspaceTheme = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8"))).theme!;
  const measure = () => [44, 11] as [number, number];

  const specs = [
    {
      file: "components/studioKeysTab.agim",
      raw: STUDIO_KEYS_TAB_RAW,
      doc: STUDIO_KEYS_TAB_DOC,
      label: "Keys",
      hoverTimeline: "typing",
      tapTimeline: "typeClick",
    },
    {
      file: "components/studioRoadmapTab.agim",
      raw: STUDIO_ROADMAP_TAB_RAW,
      doc: STUDIO_ROADMAP_TAB_DOC,
      label: "Roadmap",
      hoverTimeline: "journey",
      tapTimeline: "trace",
    },
    {
      file: "components/studioSupportTab.agim",
      raw: STUDIO_SUPPORT_TAB_RAW,
      doc: STUDIO_SUPPORT_TAB_DOC,
      label: "Support",
      hoverTimeline: "float",
      tapTimeline: "rescueSpin",
    },
    {
      file: "components/studioDocsTab.agim",
      raw: STUDIO_DOCS_TAB_RAW,
      doc: STUDIO_DOCS_TAB_DOC,
      label: "Docs",
      hoverTimeline: "reading",
      tapTimeline: "pageTurn",
    },
  ] as const;

  for (const spec of specs) {
    const fileRaw = JSON.parse(readFileSync(join(ROOT, spec.file), "utf8"));
    assert.deepEqual(fileRaw, spec.raw, `${spec.file} should match TS source 1:1`);

    const checked = checkDocument(fileRaw);
    assert.equal(checked.issues.length, 0, `${spec.file} issues: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);

    const component = spec.doc.component!;
    const props = resolveProps(component, { label: spec.label, selected: false });
    const selectedProps = resolveProps(component, { label: spec.label, selected: true });

    for (const appearance of ["light", "dark"] as const) {
      const resolveStudio = themeColorResolver(STUDIO_RAIL_THEME, appearance);
      const resolveWorkspace = themeColorResolver(workspaceTheme, appearance);

      const laid = layoutComponent(component, props, [64, 80], measure, STUDIO_RAIL_THEME);
      assert.equal(laid.size[0], 64);
      assert.ok(laid.size[1] > 30 && laid.size[1] < 60, `${spec.file} unexpected height ${laid.size[1]}`);
      assert.equal(laid.frames.iconBox?.[2], 18);
      assert.equal(laid.frames.iconBox?.[3], 18);

      for (const state of ["idle", "hovered", "pressed", "selected", "selectedHovered", "selectedPressed"] as const) {
        assert.ok(componentLooks(component, props, state, resolveStudio, STUDIO_RAIL_THEME).surface);
        assert.ok(componentLooks(component, props, state, resolveWorkspace, workspaceTheme).surface);
      }
    }

    assert.equal(componentState(component, props, { pressed: false, hovered: false }), "idle");
    assert.equal(componentState(component, props, { pressed: false, hovered: true }), "hovered");
    assert.equal(componentState(component, props, { pressed: true, hovered: true }), "pressed");
    assert.equal(componentState(component, selectedProps, { pressed: false, hovered: false }), "selected");
    assert.equal(componentState(component, selectedProps, { pressed: false, hovered: true }), "selectedHovered");
    assert.equal(componentState(component, selectedProps, { pressed: true, hovered: true }), "selectedPressed");

    const hoverBinding = componentStateTimeline(component, props, "hovered");
    assert.equal(hoverBinding?.timeline, spec.hoverTimeline);

    const tapTrigger = resolveComponentTrigger(component, "tap", props, "hovered", spec.doc.fps, [64, 49]);
    assert.equal(tapTrigger?.timeline, spec.tapTimeline);

    for (const [from, to, minFrames] of [
      ["idle", "hovered", 28],
      ["idle", "selected", 28],
      ["idle", "pressed", 5],
      ["pressed", "hovered", 28],
    ] as const) {
      const tr = componentTransition(component, from, to, spec.doc.fps, STUDIO_RAIL_THEME);
      assert.ok(tr && tr.frames >= minFrames, `${spec.file} ${from}->${to} expected >= ${minFrames} frames, got ${tr?.frames}`);
    }

    for (const tlName of [spec.hoverTimeline, spec.tapTimeline]) {
      const tl = prepareComponentTimeline(component, props, tlName, spec.doc.fps, {}, [64, 49]);
      assert.ok(tl.duration > 0, `${spec.file}.${tlName} should have positive duration`);
      for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
        const sample = sampleComponentTimeline(tl, tl.duration * frac);
        for (const [part, fields] of Object.entries(sample)) {
          for (const [field, val] of Object.entries(fields)) {
            assert.ok(Number.isFinite(val), `${spec.file}.${tlName} @ ${frac} ${part}.${field} must be finite`);
          }
        }
      }
    }
  }
});
