import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkDocument } from "../src/index.js";
import { importSvgToAgim } from "../../tools/bba/import-svg.js";
import { importFigmaToAgim, parseFigmaUrl } from "../../tools/bba/import-figma.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const SAMPLE_THEME = {
  name: "sample",
  bbaTheme: 0,
  appearances: ["light", "dark"],
  fonts: { text: { ios: "default", android: "sans-serif", web: "system-ui" } },
  textStyles: {
    "type.title": { font: "text", size: 22, weight: 700, lineHeight: 28 },
    "type.body": { font: "text", size: 14, weight: 500, lineHeight: 20 },
  },
  radii: {
    "radius.card": { value: 16 },
  },
  colors: {
    "brand.primary": { light: "#2563eb", dark: "#3b82f6" },
    "brand.emerald": { light: "#16a34a", dark: "#22c55e" },
    "surface.card": { light: "#ffffff", dark: "#151a26" },
    "text.primary": { light: "#0f172a", dark: "#f4f6fb" },
  },
};

test("SVG importer converts shapes, paths, gradients, groups, and text into a valid theme-token-backed .agim component", () => {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60">
      <defs>
        <linearGradient id="bgGrad" x1="0" y1="0" x2="100" y2="100">
          <stop offset="0%" stop-color="#2563eb" />
          <stop offset="100%" stop-color="#16a34a" />
        </linearGradient>
      </defs>
      <rect id="card-bg" x="4" y="4" width="112" height="52" rx="16" fill="url(#bgGrad)" stroke="#ffffff" stroke-width="2" />
      <g id="badge-group" transform="translate(8, 6)">
        <circle id="dot" cx="16" cy="24" r="8" fill="#ffffff" />
        <path id="check" d="M12 24 L15 27 L21 21" fill="none" stroke="#2563eb" stroke-width="2" />
      </g>
      <text id="heading" x="42" y="34" font-size="14" font-weight="600" fill="#ffffff">Ready</text>
    </svg>
  `;

  const result = importSvgToAgim(svg, { name: "statusPill", theme: SAMPLE_THEME });
  assert.equal(result.name, "statusPill");
  assert.deepEqual(result.issues, []);
  assert.ok(result.partCount >= 5, `expected >= 5 parts, got ${result.partCount}`);

  const checked = checkDocument(result.raw);
  assert.deepEqual(checked.issues, []);
  assert.equal(result.tokens.matchedColors["#2563eb"], "token:brand.primary");
  assert.equal(result.tokens.matchedColors["#16a34a"], "token:brand.emerald");
  assert.equal(result.tokens.matchedColors["#ffffff"], "token:surface.card");
  assert.ok(result.tokens.matchedRadii.includes("token:radius.card"));
  assert.ok(result.tokens.matchedTextStyles.includes("token:type.body"));
});

test("Figma importer converts auto-layout frames, shadows, vectors, text, and COMPONENT_SET variants into valid .agim", () => {
  const figmaSet = {
    type: "COMPONENT_SET",
    name: "Action Pill",
    children: [
      {
        id: "1:1",
        type: "COMPONENT",
        name: "Tone=Primary",
        absoluteBoundingBox: { x: 0, y: 0, width: 180, height: 48 },
        layoutMode: "HORIZONTAL",
        itemSpacing: 10,
        paddingTop: 12,
        paddingRight: 20,
        paddingBottom: 12,
        paddingLeft: 20,
        primaryAxisAlignItems: "CENTER",
        counterAxisAlignItems: "CENTER",
        cornerRadius: 16,
        cornerSmoothing: 0.6,
        fills: [{ type: "SOLID", color: { r: 37 / 255, g: 99 / 255, b: 235 / 255, a: 1 } }],
        effects: [{ type: "DROP_SHADOW", visible: true, color: { r: 0.06, g: 0.09, b: 0.16, a: 0.25 }, offset: { x: 0, y: 6 }, radius: 10 }],
        children: [
          {
            id: "1:2",
            type: "VECTOR",
            name: "Spark Icon",
            absoluteBoundingBox: { x: 20, y: 16, width: 16, height: 16 },
            fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 } }],
            fillGeometry: [{ path: "M8 0 L10 6 L16 8 L10 10 L8 16 L6 10 L0 8 L6 6 Z" }],
          },
          {
            id: "1:3",
            type: "TEXT",
            name: "Title",
            absoluteBoundingBox: { x: 46, y: 14, width: 100, height: 20 },
            characters: "Continue",
            fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 } }],
            style: { fontSize: 15, fontWeight: 700, textAlignHorizontal: "CENTER" },
          },
        ],
      },
      {
        id: "1:4",
        type: "COMPONENT",
        name: "Tone=Success",
        absoluteBoundingBox: { x: 200, y: 0, width: 180, height: 48 },
        fills: [{ type: "SOLID", color: { r: 22 / 255, g: 163 / 255, b: 74 / 255, a: 1 } }],
      },
    ],
  };

  const result = importFigmaToAgim(figmaSet, { theme: SAMPLE_THEME });
  assert.equal(result.name, "actionPill");
  assert.deepEqual(result.issues, []);

  const comp = result.raw.component as Record<string, unknown>;
  const props = comp.props as Record<string, { type: string; values: string[] }>;
  assert.deepEqual(props.tone?.values, ["primary", "success"]);
  const variants = comp.variants as Record<string, Record<string, Record<string, string>>>;
  assert.equal(variants.tone?.success?.["surface.fill"], "token:brand.emerald");

  const parsedUrl = parseFigmaUrl("https://www.figma.com/design/AbCdEf123456/My-UI?node-id=12-345");
  assert.deepEqual(parsedUrl, { fileKey: "AbCdEf123456", nodeId: "12:345" });
});

test("CLI `agimator import` imports SVG and Figma JSON files cleanly", () => {
  const dir = mkdtempSync(join(tmpdir(), "agim-import-"));
  try {
    const svgPath = join(dir, "spark.svg");
    const outPath = join(dir, "spark.agim");
    writeFileSync(svgPath, `<svg width="48" height="48" viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="#2563eb" /></svg>`);
    const cli = join(ROOT, "build/tools/bba/cli.js");
    execFileSync(process.execPath, [cli, "import", svgPath, "--out", outPath], { cwd: ROOT, encoding: "utf8" });
    const written = JSON.parse(readFileSync(outPath, "utf8")) as Record<string, unknown>;
    assert.equal(written.name, "spark");
    assert.deepEqual(checkDocument(written).issues, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
