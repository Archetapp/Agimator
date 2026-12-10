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
  layoutComponent,
  prepareComponentTimeline,
  resolveProps,
  sampleComponentTimeline,
  themeColorResolver,
} from "../src/index.js";
import { AGIMATOR_LOGO_DOC, AGIMATOR_LOGO_RAW, AGIMATOR_LOGO_THEME } from "../../studio/app/agimator-logo-doc.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

test("components/agimatorLogo.agim stays in sync with AGIMATOR_LOGO_RAW and validates against workspace theme", () => {
  const fileRaw = JSON.parse(readFileSync(join(ROOT, "components/agimatorLogo.agim"), "utf8"));
  assert.deepEqual(fileRaw, AGIMATOR_LOGO_RAW);

  const brainblastTheme = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/brainblast.theme.json"), "utf8"))).theme;
  assert.ok(brainblastTheme, "workspace theme should be valid");

  const checked = checkDocument(fileRaw);
  assert.equal(checked.issues.length, 0, `unexpected issues: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  assert.ok(checked.doc?.component);
  // Also ensure every token resolves cleanly against workspace brainblast theme
  const resolveWorkspace = themeColorResolver(brainblastTheme, "light");
  const props = resolveProps(checked.doc.component, { size: 28, variant: "gradient" });
  const looks = componentLooks(checked.doc.component, props, "idle", resolveWorkspace, brainblastTheme);
  assert.ok(looks.tile);
});

test("agimatorLogo lays out at arbitrary sizes and collapses slices flush on press", () => {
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
