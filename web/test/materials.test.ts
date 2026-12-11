import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkDocument, checkTheme, MATERIAL_FIELDS, prepareScene3D, themeColorResolver, themeMaterial, type Theme } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const workspaceTheme = (): Theme => {
  const { theme, issues } = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8")));
  assert.deepEqual(issues, []);
  return theme!;
};

const baseTheme = (materials: unknown): unknown => ({
  bbaTheme: 0,
  name: "t",
  appearances: ["light", "dark"],
  fonts: {},
  textStyles: {},
  colors: { "brand.ink": { light: "#112233", dark: "#445566" } },
  materials,
});

test("the workspace theme's material library checks and every preset flattens", () => {
  const theme = workspaceTheme();
  const names = Object.keys(theme.materials ?? {});
  assert.ok(names.length >= 25, `expected a preset library, got ${names.length}`);
  for (const name of names) {
    assert.match(name, /^material\./);
    assert.ok(theme.materials![name]!.doc, `${name} needs a doc`);
    const flat = themeMaterial(theme, name)!;
    assert.equal("use" in flat, false);
    assert.equal("doc" in flat, false);
  }
  assert.deepEqual(themeMaterial(theme, "material.glass.frosted"), {
    ...themeMaterial(theme, "material.glass.clear"),
    roughness: 0.42,
  });
});

test("theme materials are checked: fields, ranges, literal values, colors and use chains", () => {
  const { issues } = checkTheme(
    baseTheme({
      "material.a": { roughness: 1.4, metalness: "0.5", shine: 1, color: "token:brand.nope", texture: "procedural:nope", wrap: "mirror" },
      "material.b": { use: "token:material.c" },
      "material.c": { use: "token:material.b" },
      "material.d": { use: "material.a" },
      "material.e": { use: "token:material.missing" },
      bad: {},
    }),
  );
  const byPath = Object.fromEntries(issues.map((i) => [i.path, i.message]));
  assert.match(byPath["materials.material.a.roughness"]!, /at most 1/);
  assert.match(byPath["materials.material.a.metalness"]!, /literal/);
  assert.match(byPath["materials.material.a.shine"]!, /Unknown material field/);
  assert.match(byPath["materials.material.a.color"]!, /No color named/);
  assert.match(byPath["materials.material.a.texture"]!, /Unknown procedural texture/);
  assert.match(byPath["materials.material.a.wrap"]!, /clamp/);
  assert.match(byPath["materials.material.b.use"]!, /loops/);
  assert.match(byPath["materials.material.d.use"]!, /token:/);
  assert.match(byPath["materials.material.e.use"]!, /No material named/);
  assert.match(byPath["materials.bad"]!, /token path/);
});

test("a scene material starts from its theme material and overrides fields", () => {
  const { theme } = checkTheme(
    baseTheme({
      "material.glass.clear": { color: "#FFFFFF", roughness: 0.02, transmission: 1, ior: 1.5, wrap: "repeat", doubleSided: true, doc: "clear" },
      "material.glass.tinted": { use: "token:material.glass.clear", attenuationColor: "token:brand.ink", attenuationDistance: 0.5 },
    }),
  );
  assert.ok(theme);
  const { doc, issues } = checkDocument({
    bba: 0,
    name: "glassProbe",
    fps: 60,
    timelines: {},
    scene3d: {
      materials: {
        lens: { use: "token:material.glass.tinted", roughness: "0.1 * 3" },
        plain: { roughness: 0.7 },
      },
      nodes: [{ name: "ball", type: "sphere", radius: 1, materials: ["lens"] }],
    },
  });
  assert.deepEqual(issues, []);
  const scene = prepareScene3D(doc!.scene3d!, {}, { theme, resolveColor: themeColorResolver(theme, "dark") });
  const lens = scene.materials.lens!;
  assert.ok(Math.abs(lens.roughness - 0.3) < 1e-9, "scene field (an expression) wins over the theme's");
  assert.equal(lens.transmission, 1);
  assert.equal(lens.ior, 1.5);
  assert.equal(lens.wrap, "repeat");
  assert.equal(lens.doubleSided, true);
  assert.equal(lens.attenuationDistance, 0.5);
  assert.deepEqual(lens.attenuationColor, [0x44 / 255, 0x55 / 255, 0x66 / 255, 1], "token colors resolve for the appearance");
  assert.equal(scene.materials.plain!.transmission, 0);

  // Without the theme the scene's own fields stand alone.
  const bare = prepareScene3D(doc!.scene3d!, {}, {});
  assert.equal(bare.materials.lens!.transmission, 0);
});

test("use is checked on scene materials and refused in state and variant overrides", () => {
  const { issues } = checkDocument({
    bba: 0,
    name: "useProbe",
    fps: 60,
    timelines: {},
    scene3d: {
      materials: { body: { use: "glass" } },
      states: { idle: { materials: { body: { use: "token:material.glass.clear" } } } },
      nodes: [{ name: "ball", type: "sphere", radius: 1, materials: ["body"] }],
    },
  });
  const paths = issues.map((i) => i.path);
  assert.ok(paths.includes("scene3d.materials.body.use"), JSON.stringify(issues));
  assert.ok(paths.includes("scene3d.states.idle.materials.body.use"), JSON.stringify(issues));
});

test("material field metadata covers every resolved scalar", () => {
  const names = new Set(MATERIAL_FIELDS.map((f) => f.name));
  for (const field of ["color", "roughness", "metalness", "emissive", "emissiveIntensity", "opacity", "clearcoat", "iridescence", "sheen", "sheenColor", "sheenRoughness", "anisotropy", "anisotropyRotation", "transmission", "ior", "thickness", "dispersion", "attenuationColor", "attenuationDistance", "texture", "wrap", "doubleSided"]) {
    assert.ok(names.has(field), field);
  }
});

test("fixtures/scene3d/themeMaterials resolves to its expected materials", () => {
  const read = (file: string) => JSON.parse(readFileSync(join(ROOT, "fixtures/scene3d", file), "utf8"));
  const { theme, issues: themeIssues } = checkTheme(read("themeMaterials.theme.json"));
  assert.deepEqual(themeIssues, []);
  const { doc, issues } = checkDocument(read("themeMaterials.bba.json"));
  assert.deepEqual(issues, []);
  const expected = read("themeMaterials.expected.json") as { appearance: "light"; materials: Record<string, Record<string, unknown>> };
  const scene = prepareScene3D(doc!.scene3d!, {}, { theme, resolveColor: themeColorResolver(theme!, expected.appearance), defaultParams: doc!.params });
  const close = (a: unknown, b: unknown, where: string) => {
    if (typeof b === "number") assert.ok(Math.abs((a as number) - b) < 1e-5, `${where}: ${a} vs ${b}`);
    else if (Array.isArray(b)) b.forEach((v, i) => close((a as unknown[])[i], v, `${where}[${i}]`));
    else assert.equal(a ?? null, b, where);
  };
  assert.deepEqual(Object.keys(scene.materials).sort(), Object.keys(expected.materials).sort());
  for (const [name, fields] of Object.entries(expected.materials)) {
    const actual = scene.materials[name] as unknown as Record<string, unknown>;
    for (const [field, value] of Object.entries(fields)) close(actual[field], value, `${name}.${field}`);
  }
});
