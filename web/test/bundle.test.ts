import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bundleText } from "../../tools/bba/bundle-build.js";
import { checkTheme, componentLooks, componentTransition, layoutComponent, loadBundle, prepareTimeline, resolveProps, setAppearance, themeColor, themeColorResolver, themeTextStyle } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("dist/agimator.bundle.json is current and loads with every document", () => {
  const text = readFileSync(join(ROOT, "dist/agimator.bundle.json"), "utf8");
  assert.equal(text, bundleText(ROOT), "run `npm run bba -- build`");
  const bundle = loadBundle(text);
  for (const name of ["depthButton", "pathCoinDropIn", "cardConfetti", "coinLightning", "levelUpBurst"]) {
    assert.ok(bundle.documents[name], `missing ${name}`);
    assert.equal(bundle.documents[name]!.theme, bundle.theme);
  }
});

test("theme colors resolve per appearance", () => {
  const { theme } = loadBundle(readFileSync(join(ROOT, "dist/agimator.bundle.json"), "utf8"));
  assert.deepEqual(themeColor(theme, "shared.button.primaryBackground", "light"), [42 / 255, 107 / 255, 1, 1]);
  assert.deepEqual(themeColor(theme, "shared.surfaces.page", "dark"), [23 / 255, 23 / 255, 26 / 255, 1]);
  assert.equal(themeColor(theme, "shared.border.default", "dark")![3], 0x2e / 255);
  assert.equal(themeColor(theme, "shared.nothing.here", "light"), undefined);
  assert.deepEqual(themeTextStyle(theme, "type.button", "web"), {
    family: 'ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif',
    size: 17,
    weight: 700,
    lineHeight: 22,
    scalesWith: "headline",
  });
  assert.equal(themeTextStyle(theme, "type.stamp", "web")!.tracking, 2);
  assert.equal(themeTextStyle(theme, "type.button", "web")!.tracking, undefined);
});

test("bundled timelines take their colors from the theme in the current appearance", () => {
  const { documents } = loadBundle(readFileSync(join(ROOT, "dist/agimator.bundle.json"), "utf8"));
  const lightning = (appearance: "light" | "dark") => {
    setAppearance(appearance);
    return prepareTimeline(documents.coinLightning!, "strike0").nodes[0]!.shape.fill;
  };
  assert.deepEqual(lightning("light"), [0x6d / 255, 0xfc / 255, 0xf5 / 255, 1]);
  assert.deepEqual(lightning("dark"), [0x6d / 255, 0xfc / 255, 0xf5 / 255, 1]);
  setAppearance("system");
});

test("themes report bad colors with paths", () => {
  const { issues } = checkTheme({ bbaTheme: 0, name: "x", appearances: ["light", "dark"], fonts: {}, textStyles: {}, colors: { "shared.a.b": { light: "#fff" } } });
  assert.deepEqual(issues.map((issue) => issue.path).sort(), ["colors.shared.a.b.dark", "colors.shared.a.b.light"]);
});

test("theme radii, spacing, shadows, and motion tokens drive components live", () => {
  const { theme, documents } = loadBundle(readFileSync(join(ROOT, "dist/agimator.bundle.json"), "utf8"));
  const button = documents.depthButton!.component!;
  const props = resolveProps(button, { title: "PLAY" });
  const colors = themeColorResolver(theme, "light");

  const mutated = structuredClone(theme);
  mutated.radii!["radius.button"]!.value = 22;
  mutated.spacing!["space.button"]!.value = 30;
  mutated.shadows!["shadow.depthButton"]!.radius = 16;
  mutated.shadows!["shadow.depthButton"]!.offsetY = 9;
  mutated.motion!["motion.press"]!.duration = 0.25;

  const looks = componentLooks(button, props, "idle", colors, mutated);
  assert.deepEqual(looks.face!.cornerRadius, [22, 22, 22, 22]);
  assert.equal(looks.face!.shadowRadius, 16);
  assert.equal(looks.face!.shadowOffsetY, 9);
  const pressed = componentLooks(button, props, "pressed", colors, mutated);
  assert.equal(pressed.face!.shadowOpacity, 0, "state overrides still win over shadow presets");
  assert.equal(componentTransition(button, "idle", "pressed", 60, mutated)!.frames, 15);

  const chip = documents.heartsChip!.component!;
  const chipProps = resolveProps(chip, { value: "5" });
  const before = layoutComponent(chip, chipProps, [320, 100], () => [10, 20], theme).size[0];
  mutated.spacing!["space.sm"]!.value = 24;
  const after = layoutComponent(chip, chipProps, [320, 100], () => [10, 20], mutated).size[0];
  assert.equal(after - before, 24, "updating space.sm grows horizontal chip padding by 12pt per side");
});
