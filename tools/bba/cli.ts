#!/usr/bin/env node
import { buildCharacterRigExpected } from "./scene3d-rig-fixture.js";
import { buildFaceRigExpected } from "./scene3d-face-fixture.js";
import { buildGltfSkinExpected, buildSampleCharacterGltf } from "./scene3d-gltf-fixture.js";
import { gltfIdentifier, importGltfToAgim } from "./gltf.js";
import {
  createDocumentSteps,
  exportWorkspaceDocument,
  importGltfFile,
  importSummary,
  readGltfAssetFile,
  retargetIntoDocument,
  retargetSummary,
} from "./gltf-workspace.js";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDocument, loadDocument, localizationWarnings } from "../../web/src/index.js";
import { documentPath, loadWorkspace, readAgimatorConfig, resolveWorkspaceRoot, saveDocuments } from "../../studio/core/files.js";
import { createRegistry } from "../../studio/core/index.js";
import { bundleText, readTheme, unknownTokens } from "./bundle-build.js";
import { initWorkspace } from "./init.js";
import { checkForUpdate, formatUpdateNotice, performSelfUpgrade, readInstalledVersion } from "./update-check.js";
import { kotlinComponentSource } from "./codegen-kotlin-component.js";
import { kotlinScene3DSource } from "./codegen-kotlin-scene3d.js";
import { typescriptComponentSource } from "./codegen-ts-component.js";
import { typescriptScene3DSource } from "./codegen-ts-scene3d.js";
import { reactWrapperSource } from "./codegen-react.js";
import { vueWrapperSource } from "./codegen-vue.js";
import { swiftUIWrapperSource } from "./codegen-swiftui.js";
import { reactNativeWrapperSource } from "./codegen-react-native.js";
import { flutterWrapperSource } from "./codegen-flutter.js";
import { swiftComponentSource } from "./codegen-swift-component.js";
import { swiftScene3DSource } from "./codegen-swift-scene3d.js";
import { swiftLibrarySource, swiftSource, typeName } from "./codegen-swift.js";
import { typescriptBundleSource, typescriptImagesSource, typescriptSource } from "./codegen-ts.js";
import { readImages, unknownImages } from "./images.js";
import { buildComponentExpected, type ComponentExpected } from "./component-fixtures.js";
import { KOTLIN_PACKAGE, kotlinLibrarySource, kotlinSource } from "./codegen-kotlin.js";
import { buildExpected, type ExpectedFile } from "./fixtures.js";
import { formatDocumentText, printJson } from "./format.js";
import { listCommands, runCommand } from "./commands-cli.js";
import { appComponentHeader } from "./app-component-fixtures.js";
import { roundedRectOutline, type CornerStyle } from "../../web/src/corners.js";
import { gooContours, type GooShape } from "../../web/src/component-goo.js";
import { pathTrimSegments, solidTrim } from "../../web/src/component-trim.js";
import { type ColorSpaceName, type HueMode, mixColor, oklabToOklch, srgbToLinear, srgbToOklab } from "../../web/src/color-space.js";
import { aces2Tonescale, ditherOffset, TONE_MAPPINGS, toneMap } from "../../web/src/tone-mapping.js";
import type { JsonObject } from "../../studio/core/index.js";
import { callMcpTool, startMcp } from "./mcp.js";
import { runMcpHttpCli } from "./mcp-http.js";
import { importSvgToAgim } from "./import-svg.js";
import { fetchFigmaNode, importFigmaToAgim, parseFigmaUrl } from "./import-figma.js";

function stripRootArg(argv: string[]): { rootArg?: string; args: string[] } {
  const out: string[] = [];
  let rootArg: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--root" && argv[i + 1]) {
      rootArg = argv[++i];
    } else {
      out.push(argv[i]!);
    }
  }
  return { rootArg, args: out };
}

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PARSED_ARGV = stripRootArg(process.argv.slice(2));
const ROOT = resolveWorkspaceRoot(PACKAGE_ROOT, PARSED_ARGV.rootArg);
const SOURCE_FOLDERS = ["animations", "fixtures", "components", "fixtures/components", "fixtures/scene3d"];

const isDocFile = (file: string) => file.endsWith(".agim") || file.endsWith(".bba.json");
const stripDocExt = (file: string) => file.replace(/\.(agim|bba\.json)$/, "");

function documentFiles(args: string[]): string[] {
  const paths = args.filter((arg) => !arg.startsWith("--"));
  const files = (folder: string) => readdirSync(folder).filter(isDocFile).sort().map((file) => join(folder, file));
  if (paths.length > 0) return paths.flatMap((path) => (statSync(resolve(path)).isDirectory() ? files(resolve(path)) : [resolve(path)]));
  return SOURCE_FOLDERS.flatMap((folder) => {
    const abs = join(ROOT, folder);
    if (!existsSync(abs)) return [];
    return readdirSync(abs)
      .filter(isDocFile)
      .sort()
      .map((file) => join(abs, file));
  });
}

function display(path: string): string {
  return relative(process.cwd(), path) || path;
}

function validate(args: string[]): number {
  let failures = 0;
  const theme = readTheme(ROOT);
  const { images, problems } = readImages(ROOT);
  for (const problem of problems) console.log(`✗ ${problem}`);
  failures += problems.length;
  const imageNames = new Set(images.keys());
  for (const file of documentFiles(args)) {
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      console.log(`✗ ${display(file)}\n    not valid JSON: ${(error as Error).message}`);
      failures += 1;
      continue;
    }
    const { issues } = checkDocument(json);
    const expectedName = stripDocExt(basename(file)).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    if (issues.length === 0 && (json as { name?: string }).name !== expectedName) {
      issues.push({ path: "name", message: `Must match the file name: "${expectedName}"` });
    }
    const isAppFile = ["animations", "components"].includes(basename(dirname(file))) && !file.includes("/fixtures/");
    if (issues.length === 0 && isAppFile) issues.push(...unknownTokens(readFileSync(file, "utf8"), theme), ...unknownImages(readFileSync(file, "utf8"), imageNames));
    if (issues.length === 0) {
      // Conformance fixtures may spell out text; an app's components and animations must not (spec components §2.1).
      const warnings = isAppFile ? localizationWarnings((json as { component?: unknown }).component) : [];
      console.log(`${warnings.length ? "⚠" : "✓"} ${display(file)}`);
      for (const warning of warnings) console.log(`    ${warning.path}: ${warning.message}`);
      continue;
    }
    failures += 1;
    console.log(`✗ ${display(file)}`);
    for (const issue of issues) console.log(`    ${issue.path || "(file)"}: ${issue.message}`);
  }
  return failures === 0 ? 0 : 1;
}

function format(args: string[]): number {
  const check = args.includes("--check");
  let unformatted = 0;
  for (const file of documentFiles(args)) {
    const text = readFileSync(file, "utf8");
    const formatted = formatDocumentText(text);
    if (formatted === text) continue;
    unformatted += 1;
    if (check) console.log(`needs formatting: ${display(file)}`);
    else {
      writeFileSync(file, formatted);
      console.log(`formatted ${display(file)}`);
    }
  }
  if (unformatted === 0) console.log("All files formatted.");
  return check && unformatted > 0 ? 1 : 0;
}

/**
 * Writes fixtures/app-components/<name>.expected.json for every component in
 * components/: generated cases (each prop combination and input) with the
 * reference's layout and looks, which the Swift and Kotlin tests also check.
 * Returns how many files were out of date.
 */
function appComponentFixtures(check: boolean): number {
  const folder = join(ROOT, "fixtures/app-components");
  mkdirSync(folder, { recursive: true });
  const theme = readTheme(ROOT);
  const wanted = new Map<string, string>();
  for (const file of readdirSync(join(ROOT, "components")).filter((name) => name.endsWith(".bba.json")).sort()) {
    const text = readFileSync(join(ROOT, "components", file), "utf8");
    const doc = loadDocument(text);
    wanted.set(file.replace(/\.bba\.json$/, ".expected.json"), printJson(buildComponentExpected(doc, appComponentHeader(doc, JSON.parse(text) as JsonObject, theme))));
  }
  return syncFolder(folder, wanted, check);
}

/** Rewrites fixtures/corners/corners.expected.json: each case's outline from the reference (spec components.md §3.7). Returns 1 when it was out of date. */
function cornerFixtures(check: boolean): number {
  const path = join(ROOT, "fixtures/corners/corners.expected.json");
  const file = JSON.parse(readFileSync(path, "utf8")) as { doc: string; cases: Array<{ style: CornerStyle; size: [number, number]; corners: number[] }> };
  const cases = file.cases.map(({ style, size, corners }) => ({
    style,
    size,
    corners,
    outline: roundedRectOutline(0, 0, size[0], size[1], corners, style).map(([op, ...values]) => [op, ...values.map((value) => +value.toFixed(6))]),
  }));
  const text = printJson({ doc: file.doc, cases });
  if (text === readFileSync(path, "utf8")) return 0;
  if (check) console.log(`out of date: ${display(path)}`);
  else {
    writeFileSync(path, text);
    console.log(`wrote ${display(path)}`);
  }
  return 1;
}

/** Rewrites fixtures/scene3d/characterRig.expected.json from the web rig reference (spec/scene3d.md §5.5, §6.3.1, §6.7). */
function characterRigFixture(check: boolean): number {
  const source = join(ROOT, "fixtures/scene3d/characterRig.bba.json");
  const path = join(ROOT, "fixtures/scene3d/characterRig.expected.json");
  const header = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { doc?: string }) : {};
  const doc = loadDocument(readFileSync(source, "utf8"));
  return syncFile(path, printJson(buildCharacterRigExpected(doc, header)), check);
}

function faceRigFixture(check: boolean): number {
  const source = join(ROOT, "fixtures/scene3d/faceRig.bba.json");
  const path = join(ROOT, "fixtures/scene3d/faceRig.expected.json");
  const header = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { doc?: string }) : {};
  const doc = loadDocument(readFileSync(source, "utf8"));
  return syncFile(path, printJson(buildFaceRigExpected(doc, header)), check);
}

/** Rewrites fixtures/scene3d/gltfSkin.bba.json (the synthetic character, imported) and its expected skinned vertices. */
function gltfSkinFixture(check: boolean): number {
  const source = join(ROOT, "fixtures/scene3d/gltfSkin.bba.json");
  const path = join(ROOT, "fixtures/scene3d/gltfSkin.expected.json");
  const header = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { doc?: string }) : {};
  const { raw } = importGltfToAgim(buildSampleCharacterGltf(), {
    name: "gltfSkin",
    doc: "Fixture: the synthetic Mixamo-style character from tools/bba/scene3d-gltf-fixture.ts, as `agimator gltf import` writes it: an armature over a centimetre skeleton, a skinned body with sparse weights and a morph target, a rigid hat on the head joint, a rest pose that differs from bind, and walk/hop clips (spec/scene3d.md §5.5, §5.7).",
  });
  raw.$schema = "../../spec/bba.schema.json";
  let stale = syncFile(source, formatDocumentText(JSON.stringify(raw)), check);
  stale += syncFile(path, printJson(buildGltfSkinExpected(loadDocument(JSON.stringify(raw)), header)), check);
  return stale;
}

/** `agimator gltf import|export|retarget` (spec/scene3d.md §5.7). */
function gltf(args: string[]): number {
  const [sub, ...rest] = args;
  const flag = (name: string): string | undefined => {
    const i = rest.indexOf(name);
    return i >= 0 && rest[i + 1] !== undefined ? rest[i + 1] : undefined;
  };
  const positional = rest.filter((a, i) => !a.startsWith("--") && !(i > 0 && rest[i - 1]!.startsWith("--") && !["--in-place", "--no-bake", "--no-state", "--stdout"].includes(rest[i - 1]!)));
  const num = (name: string): number | undefined => {
    const v = flag(name);
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
    return n;
  };
  const workspace = () => loadWorkspace(ROOT);
  try {
    if (sub === "import") {
      const file = positional[0];
      if (!file) throw new Error("Usage: agimator gltf import <model.glb|model.gltf> [--name <name>] [--fit-height <units>] [--fps <n>] [--play <clip>] [--out <path>|--stdout]");
      const name = flag("--name") ?? gltfIdentifier(basename(file).replace(/\.(glb|gltf)$/i, ""), "model");
      const fitHeight = num("--fit-height");
      const fps = num("--fps");
      const play = flag("--play");
      const result = importGltfFile(process.cwd(), file, { name, ...(fitHeight ? { fitHeight } : {}), ...(fps ? { fps } : {}), ...(play ? { play } : {}) });
      const text = formatDocumentText(JSON.stringify(result.raw));
      if (rest.includes("--stdout")) {
        process.stdout.write(text);
        console.error(importSummary(name, result));
        return 0;
      }
      const out = flag("--out") ? resolve(flag("--out")!) : documentPath(ROOT, { name, kind: "animation" });
      if (existsSync(out) && !rest.includes("--force")) throw new Error(`${display(out)} already exists; pass --force to replace it or --name to pick another name`);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, text);
      console.log(`${importSummary(name, result)}\nwrote ${display(out)}`);
      return 0;
    }
    if (sub === "export") {
      const target = positional[0];
      if (!target) throw new Error("Usage: agimator gltf export <doc name|file.agim> [--out <file.glb>] [--timelines a,b] [--state <name>] [--no-bake]");
      const ws = workspace();
      const raw = existsSync(target) ? (JSON.parse(readFileSync(resolve(target), "utf8")) as Record<string, unknown>) : ws.get(target)?.raw;
      if (!raw) throw new Error(`No document or file "${target}"`);
      const checked = checkDocument(raw);
      if (!checked.doc) throw new Error(`"${target}" doesn't validate:\n${checked.issues.slice(0, 10).map((i) => `  ${i.path}: ${i.message}`).join("\n")}`);
      const timelines = flag("--timelines")?.split(",").map((t) => t.trim()).filter(Boolean);
      const state = flag("--state");
      const out = resolve(flag("--out") ?? `${checked.doc.name}.glb`);
      const result = exportWorkspaceDocument(checked.doc, ws.theme, { ...(timelines ? { timelines } : {}), ...(state ? { state } : {}), bake: !rest.includes("--no-bake") });
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, result.glb);
      const s = result.stats;
      console.log(`wrote ${display(out)} (${s.bytes.toLocaleString()} B: ${s.nodes} nodes, ${s.meshes} meshes, ${s.skins} skins, ${s.animations} animations)`);
      for (const w of result.warnings) console.log(`  warning: ${w}`);
      return 0;
    }
    if (sub === "retarget") {
      const file = positional[0];
      const docName = flag("--doc");
      if (!file || !docName) throw new Error("Usage: agimator gltf retarget <source.glb> --doc <name> [--clip <name|index>] [--as <timeline>] [--map <map.json>] [--root-motion full|inPlace|none | --in-place] [--state <name>] [--no-state]");
      const ws = workspace();
      const document = ws.get(docName);
      if (!document) throw new Error(`No document named "${docName}"`);
      const clipFlag = flag("--clip");
      const clip = clipFlag !== undefined && /^\d+$/.test(clipFlag) ? Number(clipFlag) : clipFlag;
      const mapFile = flag("--map");
      const map = mapFile ? (JSON.parse(readFileSync(resolve(mapFile), "utf8")) as Record<string, string>) : undefined;
      const rootFlag = flag("--root-motion");
      const rootMotion = rest.includes("--in-place") ? "inPlace" : rootFlag === "full" || rootFlag === "inPlace" || rootFlag === "none" ? rootFlag : undefined;
      if (rootFlag && !rootMotion) throw new Error("--root-motion must be full, inPlace or none");
      const as = flag("--as");
      const state = flag("--state");
      const addState = !rest.includes("--no-state");
      const source = readGltfAssetFile(process.cwd(), file);
      const { result, steps } = retargetIntoDocument(docName, document.raw as Record<string, unknown>, source, {
        ...(clip !== undefined ? { clip } : {}), ...(as ? { name: as } : {}), ...(map ? { map } : {}), ...(rootMotion ? { rootMotion } : {}), ...(state ? { state } : {}), addState,
      });
      const outcome = createRegistry().runBatch(ws, null, steps);
      const paths = saveDocuments(ws, ROOT, outcome.changed);
      console.log(`${retargetSummary(docName, result, addState)}\nwrote ${paths.map(display).join(", ")}`);
      return 0;
    }
    throw new Error("Usage: agimator gltf import|export|retarget …  (see agimator --help)");
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}

/** Writes `text` to `path` unless it is already there; reports it. Returns 1 when it was out of date. */
function syncFile(path: string, text: string, check: boolean): number {
  if (existsSync(path) && text === readFileSync(path, "utf8")) return 0;
  if (check) console.log(`out of date: ${display(path)}`);
  else {
    writeFileSync(path, text);
    console.log(`wrote ${display(path)}`);
  }
  return 1;
}

/** Rewrites fixtures/goo/goo.expected.json: each case's traced loops from the reference (spec components.md §3.10). */
function gooFixtures(check: boolean): number {
  const path = join(ROOT, "fixtures/goo/goo.expected.json");
  const file = JSON.parse(readFileSync(path, "utf8")) as { doc: string; cases: Array<{ name: string; blendRadius: number; shapes: GooShape[] }> };
  const cases = file.cases.map(({ name, blendRadius, shapes }) => ({
    name,
    blendRadius,
    shapes,
    loops: gooContours(shapes, blendRadius).map((loop) => loop.map((value) => +value.toFixed(6))),
  }));
  return syncFile(path, printJson({ doc: file.doc, cases }), check);
}

/** Rewrites fixtures/trim/trim.expected.json: each look's solid window and path pieces (spec components.md §3.1). */
function trimFixtures(check: boolean): number {
  const path = join(ROOT, "fixtures/trim/trim.expected.json");
  const file = JSON.parse(readFileSync(path, "utf8")) as { doc: string; cases: Array<{ look: Record<string, number> }> };
  const round = (value: number) => +value.toFixed(9);
  const cases = file.cases.map(({ look }) => {
    const solid = solidTrim(look);
    return { look, solid: { start: round(solid.start), length: round(solid.length) }, path: pathTrimSegments(look).map(([a, b]) => [round(a), round(b)]) };
  });
  return syncFile(path, printJson({ doc: file.doc, cases }), check);
}

interface ColorFixture {
  doc: string;
  conversions: Array<{ srgb: [number, number, number] }>;
  mixes: Array<{ from: number[]; to: number[]; t: number; space: ColorSpaceName; hueMode?: HueMode }>;
  toneMapping: Array<{ rgb: [number, number, number]; headroom?: number }>;
  tonescale: Array<{ x: number; headroom?: number }>;
  dither: Array<{ x: number; y: number }>;
}

function colorFixtures(check: boolean): number {
  const path = join(ROOT, "fixtures/color/color.expected.json");
  const file = JSON.parse(readFileSync(path, "utf8")) as ColorFixture;
  const round = (value: number) => +value.toFixed(7);
  const all = (values: readonly number[]) => values.map(round);
  const result = {
    doc: file.doc,
    conversions: file.conversions.map(({ srgb }) => {
      const lab = srgbToOklab(srgb[0], srgb[1], srgb[2]);
      return { srgb, linear: all(srgb.map(srgbToLinear)), oklab: all(lab), oklch: all(oklabToOklch(lab[0], lab[1], lab[2])) };
    }),
    mixes: file.mixes.map(({ from, to, t, space, hueMode }) => ({
      from,
      to,
      t,
      space,
      ...(hueMode ? { hueMode } : {}),
      result: all(mixColor(from, to, t, space, hueMode)),
    })),
    toneMapping: file.toneMapping.map(({ rgb, headroom }) => ({
      rgb,
      ...(headroom !== undefined ? { headroom } : {}),
      ...Object.fromEntries(TONE_MAPPINGS.map((mapping) => [mapping, all(toneMap(mapping, rgb[0], rgb[1], rgb[2], headroom ?? 1))])),
    })),
    tonescale: file.tonescale.map(({ x, headroom }) => ({ x, ...(headroom !== undefined ? { headroom } : {}), value: round(aces2Tonescale(x, headroom ?? 1)) })),
    dither: file.dither.map(({ x, y }) => ({ x, y, value: +ditherOffset(x, y).toFixed(9) })),
  };
  return syncFile(path, printJson(result), check);
}

function fixtures(args: string[]): number {
  const check = args.includes("--check");
  const folder = join(ROOT, "fixtures");
  let stale = 0;
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".bba.json")).sort()) {
    const expectedPath = join(folder, file.replace(/\.bba\.json$/, ".expected.json"));
    const header: ExpectedFile = existsSync(expectedPath)
      ? (JSON.parse(readFileSync(expectedPath, "utf8")) as ExpectedFile)
      : { timelines: {} };
    const doc = loadDocument(readFileSync(join(folder, file), "utf8"));
    const text = printJson(buildExpected(doc, { params: header.params, tokens: header.tokens }));
    const current = existsSync(expectedPath) ? readFileSync(expectedPath, "utf8") : "";
    if (text === current) continue;
    stale += 1;
    if (check) console.log(`out of date: ${display(expectedPath)}`);
    else {
      writeFileSync(expectedPath, text);
      console.log(`wrote ${display(expectedPath)}`);
    }
  }
  const componentFolder = join(folder, "components");
  for (const file of readdirSync(componentFolder).filter((name) => name.endsWith(".bba.json")).sort()) {
    const expectedPath = join(componentFolder, file.replace(/\.bba\.json$/, ".expected.json"));
    const header = JSON.parse(readFileSync(expectedPath, "utf8")) as ComponentExpected;
    const doc = loadDocument(readFileSync(join(componentFolder, file), "utf8"));
    const text = printJson(buildComponentExpected(doc, header));
    if (text === readFileSync(expectedPath, "utf8")) continue;
    stale += 1;
    if (check) console.log(`out of date: ${display(expectedPath)}`);
    else {
      writeFileSync(expectedPath, text);
      console.log(`wrote ${display(expectedPath)}`);
    }
  }
  stale += appComponentFixtures(check);
  stale += cornerFixtures(check);
  stale += gooFixtures(check);
  stale += trimFixtures(check);
  stale += colorFixtures(check);
  stale += characterRigFixture(check);
  stale += faceRigFixture(check);
  stale += gltfSkinFixture(check);
  if (stale === 0) console.log("Expected values are up to date.");
  return check && stale > 0 ? 1 : 0;
}

const SWIFT_OUT = join(ROOT, "swift/Sources/AgimatorLibrary/Generated");
const TS_OUT = join(ROOT, "web/generated");
/** The Kotlin runtime (`agimator-compose`). It holds no generated files. */
const ANDROID_LIBRARY = join(ROOT, "android/library");
/** The generated sample library (`agimator-compose-library`): a typed wrapper per file, the bundle and its images. */
const ANDROID_SAMPLES = join(ROOT, "android/samples");
const KOTLIN_OUT = join(ANDROID_SAMPLES, "src/main/java", ...KOTLIN_PACKAGE.split("."));
const SWIFT_IMAGES = join(ROOT, "swift/Sources/AgimatorLibrary/Images");
/**
 * `codegen-file` output for one file of each kind, compiled in CI against each runtime alone (SwiftPM target
 * `AgimatorStandaloneCheck`, Gradle module `:standalone-check`, `fixtures/standalone/ts/tsconfig.json`), so a
 * wrapper that needs the sample library or a repo path fails the build.
 */
const STANDALONE_OUT = join(ROOT, "fixtures/standalone");
const STANDALONE_FILES = ["animations/launchPulse.bba.json", "components/tabSelection.bba.json", "animations/book.agim"];
const KOTLIN_IMAGES = join(ANDROID_SAMPLES, "src/main/resources/bba/images");

/** Brings `folder` in line with `wanted` (file name → contents), or lists what differs. Returns the number of files that differed. */
function syncFolder(folder: string, wanted: Map<string, string | Buffer>, check: boolean, keep: (file: string) => boolean = () => false): number {
  if (!check) mkdirSync(folder, { recursive: true });
  let stale = 0;
  if (existsSync(folder)) {
    for (const file of readdirSync(folder, { recursive: true }).map(String)) {
      const path = join(folder, file);
      if (wanted.has(file) || keep(file) || !statSync(path).isFile()) continue;
      stale += 1;
      if (check) console.log(`left over: ${display(path)}`);
      else {
        rmSync(path);
        console.log(`removed ${display(path)}`);
      }
    }
  }
  for (const [file, source] of wanted) {
    const path = join(folder, file);
    if (existsSync(path) && (typeof source === "string" ? readFileSync(path, "utf8") === source : readFileSync(path).equals(source))) continue;
    stale += 1;
    if (check) console.log(`out of date: ${display(path)}`);
    else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
      console.log(`wrote ${display(path)}`);
    }
  }
  return stale;
}

function animationFiles(): Array<{ file: string; text: string; doc: ReturnType<typeof loadDocument> }> {
  return readdirSync(join(ROOT, "animations"))
    .filter(isDocFile)
    .sort()
    .map((file) => {
      const text = readFileSync(join(ROOT, "animations", file), "utf8");
      return { file, text, doc: loadDocument(text) };
    });
}

function componentFiles(): Array<{ file: string; text: string; doc: ReturnType<typeof loadDocument> }> {
  return readdirSync(join(ROOT, "components"))
    .filter(isDocFile)
    .sort()
    .map((file) => {
      const text = readFileSync(join(ROOT, "components", file), "utf8");
      return { file, text, doc: loadDocument(text) };
    });
}

function codegen(args: string[]): number {
  const check = args.includes("--check");
  const swift = new Map<string, string>();
  const ts = new Map<string, string>();
  const kotlin = new Map<string, string>();
  for (const { file, text, doc } of animationFiles()) {
    if (doc.scene3d) {
      swift.set(`${typeName(doc.name)}.swift`, swiftScene3DSource(doc, `animations/${file}`));
      ts.set(`${doc.name}.ts`, typescriptScene3DSource(doc, `animations/${file}`));
      kotlin.set(`${typeName(doc.name)}.kt`, kotlinScene3DSource(doc, `animations/${file}`));
    } else {
      swift.set(`${typeName(doc.name)}.swift`, swiftSource(doc, `animations/${file}`, text));
      ts.set(`${doc.name}.ts`, typescriptSource(doc, `animations/${file}`, text));
      kotlin.set(`${typeName(doc.name)}.kt`, kotlinSource(doc, `animations/${file}`, text));
    }
  }
  const names = animationFiles().map(({ doc }) => doc.name).sort();
  const components = componentFiles();
  for (const { file, text, doc } of components) {
    swift.set(`${typeName(doc.name)}.swift`, swiftComponentSource(doc, `components/${file}`, text));
    kotlin.set(`${typeName(doc.name)}.kt`, kotlinComponentSource(doc, `components/${file}`, text));
    ts.set(`${doc.name}.ts`, typescriptComponentSource(doc, `components/${file}`, text));
  }
  const bundle = bundleText(ROOT);
  const { images } = readImages(ROOT);
  const hasImages = images.size > 0;
  ts.set("bundle.ts", typescriptBundleSource(bundle, hasImages));
  if (hasImages) ts.set("images.ts", typescriptImagesSource(images));
  swift.set("Library.swift", swiftLibrarySource(names, components.map(({ doc }) => doc.name).sort(), bundle, hasImages));
  kotlin.set("AnimatorLibrary.kt", kotlinLibrarySource(names, components.map(({ doc }) => doc.name).sort(), bundle, hasImages));
  const pngs = new Map([...images].map(([name, bytes]) => [`${name}.png`, bytes]));
  const stale =
    syncFolder(SWIFT_OUT, swift, check) + syncFolder(TS_OUT, ts, check) + syncFolder(KOTLIN_OUT, kotlin, check) +
    syncFolder(SWIFT_IMAGES, pngs, check) + syncFolder(KOTLIN_IMAGES, pngs, check) +
    syncFolder(STANDALONE_OUT, standaloneFixtures(), check, (file) => !/^(swift|kotlin|ts)\/[^/]+\.(swift|kt|ts)$/.test(file));
  if (stale === 0) console.log("Generated code is up to date.");
  return check && stale > 0 ? 1 : 0;
}

/** What `codegen-file` writes for each of [STANDALONE_FILES], by path under `fixtures/standalone/`. */
function standaloneFixtures(): Map<string, string> {
  const wanted = new Map<string, string>();
  const kotlin = { standalone: {} };
  const typescript = { standalone: {} };
  const swift = { standalone: true };
  for (const path of STANDALONE_FILES) {
    const text = readFileSync(join(ROOT, path), "utf8");
    const doc = loadDocument(text);
    const file = basename(path);
    const type = typeName(doc.name);
    wanted.set(`swift/${type}SwiftUI.swift`, swiftUIWrapperSource(doc, file, text));
    if (doc.scene3d) {
      wanted.set(`swift/${type}.swift`, swiftScene3DSource(doc, file, { ...swift, sourceText: text }));
      wanted.set(`kotlin/${type}.kt`, kotlinScene3DSource(doc, file, text, kotlin));
      wanted.set(`ts/${doc.name}.ts`, typescriptScene3DSource(doc, file, typescript));
    } else if (doc.component) {
      wanted.set(`swift/${type}.swift`, swiftComponentSource(doc, file, text, swift));
      wanted.set(`kotlin/${type}.kt`, kotlinComponentSource(doc, file, text, kotlin));
      wanted.set(`ts/${doc.name}.ts`, typescriptComponentSource(doc, file, text, typescript));
    } else {
      wanted.set(`swift/${type}.swift`, swiftSource(doc, file, text, swift));
      wanted.set(`kotlin/${type}.kt`, kotlinSource(doc, file, text, kotlin));
      wanted.set(`ts/${doc.name}.ts`, typescriptSource(doc, file, text, typescript));
    }
  }
  return wanted;
}

/** Drops `.js` from relative imports (side-effect ones too), for bundlers that resolve TypeScript sources directly. */
function withoutJsExtensions(source: string): string {
  return source.replace(/((?:from|import)\s+["'])(\.{1,2}\/[^"']+)\.js(["'])/g, "$1$2$3");
}

function sync(args: string[]): number {
  const check = args.includes("--check");
  const webIndex = args.indexOf("--web");
  const target = resolve(webIndex >= 0 && args[webIndex + 1] ? args[webIndex + 1]! : join(ROOT, "../Brainblast/Brainblast-Website/vendor/agimator"));
  const wanted = new Map<string, string>();
  for (const file of readdirSync(join(ROOT, "web/src")).filter((name) => name.endsWith(".ts")).sort()) {
    wanted.set(`src/${file}`, withoutJsExtensions(readFileSync(join(ROOT, "web/src", file), "utf8")));
  }
  const animations = animationFiles();
  for (const { doc } of animations) {
    wanted.set(`animations/${doc.name}.ts`, withoutJsExtensions(readFileSync(join(TS_OUT, `${doc.name}.ts`), "utf8")));
  }
  const components = componentFiles();
  for (const { doc } of components) {
    wanted.set(`components/${doc.name}.ts`, withoutJsExtensions(readFileSync(join(TS_OUT, `${doc.name}.ts`), "utf8")));
  }
  for (const [path, text] of wanted) if (/^(animations|components)\//.test(path)) wanted.set(path, text.replace('from "./bundle"', 'from "../bundle"'));
  wanted.set("bundle.ts", withoutJsExtensions(readFileSync(join(TS_OUT, "bundle.ts"), "utf8")).replace('from "../src/index"', 'from "./src/index"'));
  if (existsSync(join(TS_OUT, "images.ts"))) {
    wanted.set("images.ts", withoutJsExtensions(readFileSync(join(TS_OUT, "images.ts"), "utf8")).replace('from "../src/index"', 'from "./src/index"'));
  }
  wanted.set(
    "index.ts",
    [
      'export * from "./src";',
      'export { brainblastBundle } from "./bundle";',
      ...animations.map(({ doc }) => `export * from "./animations/${doc.name}";`),
      ...components.map(({ doc }) => `export * from "./components/${doc.name}";`),
      "",
    ].join("\n"),
  );
  wanted.set("README.md", VENDOR_README);
  const version = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { name: string; version: string };
  wanted.set("VERSION.json", `${JSON.stringify({ name: version.name, version: version.version }, null, 2)}\n`);
  let stale = syncFolder(target, wanted, check);
  if (stale === 0) console.log(`${display(target)} is up to date.`);
  const androidIndex = args.indexOf("--android");
  const androidTarget = resolve(androidIndex >= 0 && args[androidIndex + 1] ? args[androidIndex + 1]! : join(ROOT, "../Brainblast/Brainblast-Android/build-stubs/animator"));
  const androidStale = syncFolder(androidTarget, androidFiles(), check);
  if (androidStale === 0) console.log(`${display(androidTarget)} is up to date.`);
  stale += androidStale;
  return check && stale > 0 ? 1 : 0;
}

/**
 * The Android runtime's build file plus the sources of both the runtime (`android/library`) and the generated
 * sample library (`android/samples`), merged into one module for Brainblast-Android's fallback copy, which
 * uses both.
 */
function androidFiles(): Map<string, string | Buffer> {
  const wanted = new Map<string, string | Buffer>();
  wanted.set("build.gradle.kts", readFileSync(join(ANDROID_LIBRARY, "build.gradle.kts"), "utf8").replace(/\ntasks\.withType<Test>\(\)[\s\S]*?\n}\n/, ""));
  for (const module of [ANDROID_LIBRARY, ANDROID_SAMPLES]) {
    const sources = join(module, "src/main");
    for (const file of readdirSync(sources, { recursive: true }).map(String).sort()) {
      if (statSync(join(sources, file)).isFile()) wanted.set(`src/main/${file}`, file.endsWith(".png") ? readFileSync(join(sources, file)) : readFileSync(join(sources, file), "utf8"));
    }
  }
  wanted.set("README.md", ANDROID_README);
  return wanted;
}

const ANDROID_README = `# Vendored BrainblastAnimator (Android)

A copy of \`BrainblastAnimator/android/library\` (the Kotlin runtime) merged with \`BrainblastAnimator/android/samples\` (every generated animation and component), used only when the sibling \`BrainblastAnimator\` checkout is absent. Don't edit files here: change \`BrainblastAnimator\`, then run \`npm run bba -- codegen\` and \`npm run bba -- sync\` there.

\`\`\`kotlin
val player = PathCoinDropIn.rememberPlayer(PathCoinDropIn.TimelineName.Throw)
LaunchedEffect(Unit) { player.play() }
Box(Modifier.animatorTarget(player, PathCoinDropIn.TargetName.Coin))
\`\`\`
`;

const VENDOR_README = `# Vendored BrainblastAnimator

A copy of \`BrainblastAnimator/web/src\` (the TypeScript runtime) and the typed module for each animation in \`BrainblastAnimator/animations/\`, so Vercel can build this repo on its own. Don't edit files here: change \`BrainblastAnimator\`, then run \`npm run bba -- codegen\` and \`npm run bba -- sync\` there.

Import it as \`@brainblast/animator\`:

\`\`\`ts
import { pathCoinDropIn } from "@brainblast/animator";

const player = pathCoinDropIn.player("throw", { coin, spin, shadow }, { params: { fromX, fromY } });
player.on("landed", land);
player.play();
\`\`\`

Format and API: \`BrainblastAnimator/README.md\` and \`BrainblastAnimator/spec/format.md\`.
`;

function catalog(args: string[]): number {
  const outIndex = args.indexOf("--out");
  const entries = documentFiles([]).map((file) => {
    const doc = JSON.parse(readFileSync(file, "utf8")) as { name: string; doc?: string };
    return { name: doc.name, path: relative(ROOT, file), group: basename(dirname(file)), doc: doc.doc ?? "" };
  });
  const text = printJson(entries);
  if (outIndex >= 0 && args[outIndex + 1]) writeFileSync(resolve(args[outIndex + 1]!), text);
  else process.stdout.write(text);
  return 0;
}

const USAGE = `agimator <command> [options]

  init [dir] [--template web|react|vue|ios|swiftui|android|react-native|flutter|all] [--force] [--no-mcp]
                          Scaffold a new Agimator workspace with starter templates and .mcp.json
  studio [--port 4142]    Launch Agimator Studio locally for the current workspace
  validate [files]        Check .agim / .bba.json files against schema and theme tokens
  fmt [--check] [files]   Write files in canonical form, or list files that need formatting
  fixtures [--check]      Regenerate fixtures/*.expected.json from the reference evaluator
  codegen [--check]       Write typed Swift, TypeScript and Kotlin bindings
  codegen-file <file> --lang swift|swiftui|ts|react|vue|kotlin|react-native|flutter [--out <path>] [--package <kotlin.package>] [--runtime-import <module>]
                          Generate standalone typed bindings or framework wrappers for one .agim file.
                          The output embeds the file and needs only the published runtime (Swift
                          \`Agimator\`, Kotlin \`agimator-compose\`, npm \`agimator\`). Kotlin goes in --package
                          (default agimator.generated); TypeScript imports --runtime-import (default agimator).
  import <file.svg|figma.json|figma-url> [--name <name>] [--node <id>] [--out <path>] [--theme <file>]
                          Convert SVG vector artwork or Figma frames into theme-token-backed .agim components
  gltf import <model.glb|.gltf> [--name <name>] [--fit-height <units>] [--fps <n>] [--play <clip>] [--out <path>|--stdout] [--force]
                          Convert a glTF 2.0 scene (joints, skins, morph targets, materials, clips) into a scene3d .agim
  gltf export <doc|file.agim> [--out <file.glb>] [--timelines a,b] [--state <name>] [--no-bake]
                          Write a scene3d document as a .glb: meshes, skins, morph targets, materials, baked rig animation
  gltf retarget <source.glb> --doc <name> [--clip <name|index>] [--as <timeline>] [--map <map.json>]
                [--root-motion full|inPlace|none | --in-place] [--state <name>] [--no-state]
                          Retarget a humanoid clip (Mixamo-style bone names) onto a document's joints
  build [--check]         Write the workspace bundle (theme + components + animations)
  commands [--json] [area]
                          List the Studio/MCP commands and their arguments
  run <command> '<json>' [--dry-run]
                          Run one command on workspace files and save what changed
  mcp                     Start the Agimator MCP server over stdio for AI coding agents
  mcp --http [--port 4143] [--host 127.0.0.1] [--path /mcp] [--token <secret>]
                          Start the Streamable HTTP MCP server for remote/cloud coding agents
  mcp --list              List all MCP tools and their schemas
  mcp --call <tool> '<json>' [--out file.png]
                          Call one MCP tool directly from the shell
  update [--install]      Check npm for a newer Agimator release (pass --install to upgrade)
  upgrade [--check]       Upgrade Agimator to the latest release in place
  --version, -v           Print the installed Agimator version

Global flags:
  --root <dir>            Target a specific workspace directory (default: auto-detected from cwd)`;

/** Writes the workspace bundle (default `dist/agimator.bundle.json`, or `dist/brainblast.bba` in legacy workspaces). */
function build(args: string[]): number {
  const check = args.includes("--check");
  const config = readAgimatorConfig(ROOT);
  const relOut = config?.bundle ?? (existsSync(join(ROOT, "theme/brainblast.theme.json")) ? "dist/brainblast.bba" : "dist/agimator.bundle.json");
  const path = resolve(ROOT, relOut);
  const text = bundleText(ROOT);
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (text === current) {
    console.log(`${relOut} is up to date.`);
    return 0;
  }
  if (check) {
    console.log(`out of date: ${relOut}`);
    return 1;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  console.log(`wrote ${relOut} (${text.length.toLocaleString()} B)`);
  return 0;
}

/** Launches Agimator Studio pointed at the active workspace. */
function launchStudio(args: string[]): void {
  const portIdx = args.indexOf("--port");
  const port = portIdx >= 0 && args[portIdx + 1] ? args[portIdx + 1]! : (process.env.BBA_EDITOR_PORT ?? "4142");
  const watchMode = args.includes("--watch");
  const devEntry = join(PACKAGE_ROOT, "build/tools/bba/studio-dev.js");
  const serverEntry = watchMode && existsSync(devEntry) ? devEntry : join(PACKAGE_ROOT, "build/tools/bba/studio-server.js");
  if (!existsSync(serverEntry)) {
    console.error(`Studio server not built at ${serverEntry}. Run "npm run build" first.`);
    process.exit(1);
  }
  const child = spawn(process.execPath, [serverEntry], {
    stdio: "inherit",
    env: { ...process.env, AGIMATOR_ROOT: ROOT, BBA_EDITOR_PORT: port },
  });
  child.on("exit", (code) => process.exit(code ?? 0));
}

/** Generates standalone typed Swift, SwiftUI, TypeScript, React, Vue, or Kotlin bindings for a single `.agim` / `.bba.json` file. */
function codegenFile(args: string[]): number {
  const filePath = args.find((a) => !a.startsWith("--"));
  if (!filePath) {
    console.error("Usage: agimator codegen-file <file.agim> --lang swift|swiftui|ts|react|vue|kotlin|react-native|flutter [--out <path>] [--package <kotlin.package>] [--runtime-import <module>]");
    return 1;
  }
  const langIdx = args.indexOf("--lang");
  const lang = (langIdx >= 0 && args[langIdx + 1] ? args[langIdx + 1]! : "swift").toLowerCase();
  const outIdx = args.indexOf("--out");
  const outPath = outIdx >= 0 && args[outIdx + 1] ? resolve(args[outIdx + 1]!) : undefined;

  const absPath = resolve(filePath);
  const text = readFileSync(absPath, "utf8");
  const doc = loadDocument(text);
  // codegen-file output lives in someone else's project: it embeds its own file and imports only the published runtime.
  const packageIdx = args.indexOf("--package");
  const runtimeIdx = args.indexOf("--runtime-import");
  const kotlin = { standalone: { packageName: packageIdx >= 0 && args[packageIdx + 1] ? args[packageIdx + 1]! : undefined } };
  const typescript = { standalone: { runtimeImport: runtimeIdx >= 0 && args[runtimeIdx + 1] ? args[runtimeIdx + 1]! : undefined } };
  const swift = { standalone: true };
  let output: string;
  if (lang === "react" || lang === "tsx") {
    output = reactWrapperSource(doc, basename(absPath), text);
  } else if (lang === "vue") {
    output = vueWrapperSource(doc, basename(absPath), text);
  } else if (lang === "swiftui") {
    output = swiftUIWrapperSource(doc, basename(absPath), text);
  } else if (lang === "react-native" || lang === "rn") {
    output = reactNativeWrapperSource(doc, basename(absPath), text);
  } else if (lang === "flutter" || lang === "dart") {
    output = flutterWrapperSource(doc, basename(absPath), text);
  } else if (doc.scene3d) {
    if (lang === "ts" || lang === "typescript") output = typescriptScene3DSource(doc, basename(absPath), typescript);
    else if (lang === "kotlin") output = kotlinScene3DSource(doc, basename(absPath), text, kotlin);
    else output = swiftScene3DSource(doc, basename(absPath), { ...swift, sourceText: text });
  } else if (doc.component) {
    if (lang === "ts" || lang === "typescript") output = typescriptComponentSource(doc, basename(absPath), text, typescript);
    else if (lang === "kotlin") output = kotlinComponentSource(doc, basename(absPath), text, kotlin);
    else output = swiftComponentSource(doc, basename(absPath), text, swift);
  } else {
    if (lang === "ts" || lang === "typescript") output = typescriptSource(doc, basename(absPath), text, typescript);
    else if (lang === "kotlin") output = kotlinSource(doc, basename(absPath), text, kotlin);
    else output = swiftSource(doc, basename(absPath), text, swift);
  }

  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, output);
    console.log(`wrote ${outPath}`);
  } else {
    process.stdout.write(output);
  }
  return 0;
}

async function runImport(args: string[]): Promise<number> {
  const flag = (name: string): string | undefined => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : undefined;
  };
  const source = args.find((a) => !a.startsWith("--"));
  const figmaFileFlag = flag("--figma-file");
  if (!source && !figmaFileFlag) {
    console.error("Usage: agimator import <file.svg|figma.json|figma-url> [--name <name>] [--node <id>] [--out <path>] [--theme <theme.json>] [--token <figma-token>]");
    return 1;
  }
  const themePath = flag("--theme");
  let theme: Record<string, unknown> | null = null;
  if (themePath) {
    theme = JSON.parse(readFileSync(resolve(themePath), "utf8")) as Record<string, unknown>;
  } else {
    try {
      theme = (readTheme(ROOT) as unknown as Record<string, unknown>) ?? null;
    } catch {
      theme = null;
    }
  }
  const nameOpt = flag("--name");
  const nodeOpt = flag("--node");
  const outOpt = flag("--out");

  let result;
  const figmaUrl = source && /^https?:\/\//i.test(source) ? parseFigmaUrl(source) : null;
  if (figmaFileFlag || figmaUrl) {
    const token = flag("--token") ?? process.env.FIGMA_TOKEN;
    if (!token) {
      console.error("Importing from the Figma REST API requires --token <personal-access-token> or FIGMA_TOKEN env var.");
      return 1;
    }
    const fileKey = figmaFileFlag ?? figmaUrl!.fileKey;
    const nodeId = nodeOpt ?? figmaUrl?.nodeId;
    const payload = await fetchFigmaNode(fileKey, { ...(nodeId ? { nodeId } : {}), token });
    result = importFigmaToAgim(payload, { ...(nameOpt ? { name: nameOpt } : {}), ...(nodeId ? { nodeId } : {}), theme });
  } else {
    const abs = resolve(source!);
    const rawText = readFileSync(abs, "utf8");
    const inferredName = nameOpt ?? basename(abs).replace(/\.(svg|json)$/i, "");
    if (abs.toLowerCase().endsWith(".svg") || rawText.trimStart().startsWith("<svg") || rawText.trimStart().startsWith("<?xml")) {
      result = importSvgToAgim(rawText, { name: inferredName, theme });
    } else {
      const payload = JSON.parse(rawText) as unknown;
      result = importFigmaToAgim(payload, { name: inferredName, ...(nodeOpt ? { nodeId: nodeOpt } : {}), theme });
    }
  }

  if (result.issues.length > 0) {
    console.error(`Import produced ${result.issues.length} validation issue(s):`);
    for (const issue of result.issues) console.error(`  ${issue.path}: ${issue.message}`);
  }

  if (outOpt) {
    const dest = resolve(outOpt);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, result.formatted);
    console.log(`Imported "${result.name}" (${result.partCount} parts) -> ${display(dest)}`);
  } else {
    process.stdout.write(result.formatted);
  }

  const suggested = Object.entries(result.tokens.suggestedColors);
  if (suggested.length > 0 && outOpt) {
    console.log(`Suggested new theme colors (${suggested.length}):`);
    for (const [tokenName, pair] of suggested) {
      console.log(`  "${tokenName}": { "light": "${pair.light}", "dark": "${pair.dark}" }`);
    }
  }
  return result.issues.length === 0 ? 0 : 1;
}

const COMMANDS: Record<string, (args: string[]) => number> = {
  init: initWorkspace,
  validate, fmt: format, fixtures, codegen, "codegen-file": codegenFile, sync, catalog, build, gltf,
  commands: listCommands,
  run: (args) => runCommand(ROOT, args),
};

const [command, ...rest] = PARSED_ARGV.args;
if (command === "--version" || command === "-v" || command === "version") {
  console.log(`agimator v${readInstalledVersion(PACKAGE_ROOT)}`);
  process.exit(0);
} else if (command === "update" || command === "upgrade") {
  const checkOnly = command === "update" ? !rest.includes("--install") && !rest.includes("--yes") : rest.includes("--check");
  const force = rest.includes("--force");
  void checkForUpdate(PACKAGE_ROOT, { force: true, timeoutMs: 6000 }).then(async (info) => {
    if (!info) {
      console.error("Could not reach npm registry to check for updates.");
      process.exit(1);
    }
    if (!info.updateAvailable && !force) {
      console.log(`Agimator is up to date (v${info.current}).`);
      process.exit(0);
    }
    if (checkOnly) {
      console.log(formatUpdateNotice(info));
      process.exit(0);
    }
    if (info.installMode === "npx") {
      console.log(`Agimator is running from npx cache (v${info.current} → v${info.latest}).`);
      console.log(`Run: ${info.upgradeCommand}`);
      process.exit(0);
    }
    console.log(`Upgrading Agimator (${info.current} → ${info.latest}) via "${info.upgradeCommand}"...`);
    const result = await performSelfUpgrade(PACKAGE_ROOT);
    if (!result.ok) {
      console.error(`Upgrade failed:\n${result.error ?? "unknown error"}`);
      process.exit(1);
    }
    const nextVersion = readInstalledVersion(PACKAGE_ROOT);
    console.log(`Agimator updated to v${nextVersion}.`);
    process.exit(0);
  });
} else if (command === "mcp" && (rest[0] === "--call" || rest[0] === "--list")) {
  void callMcpTool(ROOT, rest[0] === "--list" ? ["--list"] : rest.slice(1)).then((code) => process.exit(code));
} else if (command === "mcp" && rest.includes("--http")) {
  void runMcpHttpCli(ROOT, rest).catch((error: unknown) => {
    console.error((error as Error).message);
    process.exit(1);
  });
} else if (command === "mcp") {
  startMcp(ROOT);
} else if (command === "studio" || command === "editor") {
  launchStudio(rest);
} else if (command === "import") {
  void runImport(rest).then((code) => process.exit(code)).catch((error: unknown) => {
    console.error((error as Error).message);
    process.exit(1);
  });
} else {
  const run = command ? COMMANDS[command] : undefined;
  if (!run) {
    console.log(USAGE);
    process.exit(command ? 1 : 0);
  }
  process.exit(run(rest));
}
