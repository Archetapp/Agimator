import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  CONFETTI_BURST_RAW,
  DEMO_THEME_RAW,
  HERO_MEDALLION_RAW,
  TACTILE_BUTTON_RAW,
} from "../../site/demos.js";
import {
  assertValidSharePayload,
  buildShareUrl,
  decodeSharePayload,
  encodeSharePayload,
  extractShareId,
  extractShareToken,
  MAX_QUERY_SHARE_TOKEN,
  pruneThemeForDocument,
  type SharePayload,
} from "../../studio/app/share-link.js";
import {
  extractShareMetadata,
  OG_RENDER_VERSION,
  renderDefaultOgSvg,
  renderShareOgSvg,
  withOgRenderVersion,
} from "../../tools/bba/og-render.js";
import type { JsonObject } from "../../studio/core/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("buildShareUrl uses ?share= for normal tokens and #share= for oversized tokens", () => {
  const shortToken = "z.abc123";
  const shortUrl = buildShareUrl(shortToken);
  assert.equal(shortUrl, "https://www.agimator.com/studio?share=z.abc123");
  assert.equal(extractShareToken(new URL(shortUrl)), shortToken);

  const hugeToken = `z.${"a".repeat(MAX_QUERY_SHARE_TOKEN + 50)}`;
  const hugeUrl = buildShareUrl(hugeToken);
  assert.ok(hugeUrl.includes("#share="));
  assert.equal(extractShareToken(new URL(hugeUrl)), hugeToken);
});

test("renderShareOgSvg renders component, 3D scene, and animation share payloads", async () => {
  const cases: Array<{ kind: "component" | "animation"; raw: JsonObject; expectKind: string }> = [
    { kind: "component", raw: TACTILE_BUTTON_RAW as unknown as JsonObject, expectKind: "COMPONENT" },
    { kind: "animation", raw: HERO_MEDALLION_RAW as unknown as JsonObject, expectKind: "3D SCENE" },
    { kind: "animation", raw: CONFETTI_BURST_RAW as unknown as JsonObject, expectKind: "ANIMATION" },
  ];

  for (const c of cases) {
    const theme = pruneThemeForDocument(c.raw, DEMO_THEME_RAW as unknown as JsonObject);
    const payload: SharePayload = {
      v: 1,
      doc: { name: String(c.raw.name), kind: c.kind, raw: c.raw },
      ...(theme ? { theme } : {}),
      appearance: "light",
    };
    const token = await encodeSharePayload(payload);
    const decoded = await decodeSharePayload(token);
    const meta = extractShareMetadata(decoded);
    assert.equal(meta.title, String(c.raw.name));
    assert.equal(meta.kindLabel, c.expectKind);
    assert.match(meta.sizeLabel, /\.agim$/);

    const svg = renderShareOgSvg(decoded, { deflate: deflateSync });
    assert.ok(svg.startsWith("<svg "));
    assert.ok(svg.includes('width="1200" height="630"'));
    assert.ok(svg.includes(meta.title));
    assert.ok(svg.includes(meta.sizeLabel));
    if (c.expectKind === "3D SCENE") {
      assert.ok(svg.includes("data:image/png;base64,"));
    }
    if (c.expectKind === "ANIMATION") {
      assert.ok(svg.includes("<rect ") && svg.includes("rotate("));
    }
  }
});

test("extractShareId parses /s/<id> and ?id=<id> short links", () => {
  assert.equal(extractShareId(new URL("https://agimator.com/s/k8x2m9p4Qa")), "k8x2m9p4Qa");
  assert.equal(extractShareId(new URL("https://agimator.com/s/k8x2m9p4Qa/")), "k8x2m9p4Qa");
  assert.equal(extractShareId(new URL("https://agimator.com/studio?id=abc_123-XY")), "abc_123-XY");
  assert.equal(extractShareId(new URL("https://agimator.com/studio")), null);
  assert.equal(extractShareId(new URL("https://agimator.com/s/bad")), null);

  const valid = assertValidSharePayload({
    v: 1,
    doc: { name: "tactileButton", kind: "component", raw: TACTILE_BUTTON_RAW as unknown as JsonObject },
  });
  assert.equal(valid.doc.name, "tactileButton");
});

test("renderDefaultOgSvg produces a valid 1200x630 branded SVG", () => {
  const svg = renderDefaultOgSvg();
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes('width="1200" height="630"'));
  assert.ok(svg.includes("Agimator"));
  assert.ok(svg.includes("agimator.com"));
  assert.ok(!svg.includes('font-family="Inter"'), "SVG text should include generic sans-serif fallback");
  assert.ok(!svg.includes('font-family="JetBrains Mono"'), "SVG mono text should include generic monospace fallback");
});

test("renderShareOgSvg applies theme web font stack with sans-serif fallback on component text", () => {
  const theme = pruneThemeForDocument(
    TACTILE_BUTTON_RAW as unknown as JsonObject,
    DEMO_THEME_RAW as unknown as JsonObject,
  );
  const svg = renderShareOgSvg(
    {
      v: 1,
      doc: { name: "tactileButton", kind: "component", raw: TACTILE_BUTTON_RAW as unknown as JsonObject },
      ...(theme ? { theme } : {}),
      appearance: "light",
    },
    { stageOnly: true },
  );
  assert.ok(svg.includes("SHIP TO 3 PLATFORMS"));
  assert.ok(!svg.includes('font-family="Inter"'), "component SVG text must not emit bare Inter without fallback");
  assert.ok(svg.includes("-apple-system") && svg.includes("sans-serif"));
});

test("renderShareOgSvg snapshots 3D waveSphere + conformTo + state SVG path morphing (orbi3d)", () => {
  const orbi3dRaw = JSON.parse(readFileSync(join(ROOT, "animations/orbi3d.agim"), "utf8")) as JsonObject;
  const themeRaw = JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8")) as JsonObject;
  const theme = pruneThemeForDocument(orbi3dRaw, themeRaw);

  const idleSvg = renderShareOgSvg(
    {
      v: 1,
      doc: { name: "orbi3d", kind: "animation", raw: orbi3dRaw },
      ...(theme ? { theme } : {}),
      appearance: "light",
      state: "idle",
    },
    { deflate: deflateSync, rasterScale: 0.5 },
  );
  const happySvg = renderShareOgSvg(
    {
      v: 1,
      doc: { name: "orbi3d", kind: "animation", raw: orbi3dRaw },
      ...(theme ? { theme } : {}),
      appearance: "light",
      state: "happy",
    },
    { deflate: deflateSync, rasterScale: 0.5 },
  );

  // Embedded raster image should span the full waveSphere liquid body (~300px wide), not just the tiny eyes (~60px)
  const idleMatch = idleSvg.match(/<image [^>]*width="([\d.]+)" height="([\d.]+)" href="data:image\/png;base64,([^"]+)"/);
  assert.ok(idleMatch, "expected rasterized 3D PNG layer for orbi3d");
  const widthPx = Number(idleMatch[1]);
  const heightPx = Number(idleMatch[2]);
  assert.ok(widthPx > 220 && heightPx > 220, `expected waveSphere body bounds >220px, got ${widthPx}x${heightPx}`);

  // Dynamic state override (happy crescent eyes) should change the rendered snapshot
  const happyMatch = happySvg.match(/href="data:image\/png;base64,([^"]+)"/);
  assert.ok(happyMatch, "expected rasterized 3D PNG layer for orbi3d happy state");
  assert.notEqual(idleMatch[3], happyMatch[1], "expected happy state eye morph to produce a distinct 3D render");
});

test("renderShareOgSvg snapshots 2D procedural wave path components (orbi)", () => {
  const orbiRaw = JSON.parse(readFileSync(join(ROOT, "components/orbi.agim"), "utf8")) as JsonObject;
  const themeRaw = JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8")) as JsonObject;
  const theme = pruneThemeForDocument(orbiRaw, themeRaw);

  const stageSvg = renderShareOgSvg(
    {
      v: 1,
      doc: { name: "orbi", kind: "component", raw: orbiRaw },
      ...(theme ? { theme } : {}),
      appearance: "dark",
    },
    { stageOnly: true },
  );

  // Procedural wave contour for bodyCloud synthesizes a multi-cubic Bézier <path> (not just the two eye <path>s)
  const paths = [...stageSvg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]!);
  assert.ok(
    paths.some((d) => (d.match(/C/g)?.length ?? 0) >= 24),
    `expected synthesized procedural wave contour path in orbi SVG, found ${paths.length} paths`,
  );
});

test("withOgRenderVersion appends cache-busting revision once", () => {
  const base = "https://www.agimator.com/api/og?id=abc1234567&view=stage";
  const versioned = withOgRenderVersion(base);
  assert.equal(versioned, `${base}&v=${OG_RENDER_VERSION}`);
  assert.equal(withOgRenderVersion(versioned), versioned);
});
