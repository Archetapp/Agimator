import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { JsonObject } from "../../studio/core/index.js";
import { checkTheme, themeTextStyle } from "../src/index.js";
import {
  buildShareUrl,
  decodeSharePayload,
  encodeSharePayload,
  extractShareToken,
  HOSTED_STUDIO_URL,
  pruneThemeForDocument,
} from "../../studio/app/share-link.js";
import { BrowserSandbox } from "../../studio/app/browser-sandbox.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("shareable Studio links compress and round-trip components and 3D scenes cleanly", async () => {
  const buttonRaw = JSON.parse(readFileSync(join(ROOT, "components/depthButton.bba.json"), "utf8")) as JsonObject;
  const themeRaw = JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8")) as JsonObject;

  const token = await encodeSharePayload({
    v: 1,
    doc: { name: "depthButton", kind: "component", raw: buttonRaw },
    theme: themeRaw,
    appearance: "dark",
    state: "pressed",
  });
  assert.ok(token.startsWith("z."), "expected deflate-raw compressed token");
  const rawLen = JSON.stringify({ v: 1, doc: { name: "depthButton", kind: "component", raw: buttonRaw }, theme: themeRaw }).length;
  assert.ok(token.length < rawLen * 0.65, `expected strong compression: ${token.length} vs ${rawLen}`);

  const url = buildShareUrl(token);
  assert.ok(url.startsWith(`${HOSTED_STUDIO_URL}#share=z.`));

  const parsedUrl = new URL(url);
  const extracted = extractShareToken(parsedUrl);
  assert.equal(extracted, token);

  const decoded = await decodeSharePayload(extracted!);
  assert.equal(decoded.doc.name, "depthButton");
  assert.equal(decoded.doc.kind, "component");
  assert.equal(decoded.appearance, "dark");
  assert.equal(decoded.state, "pressed");
  assert.deepEqual(decoded.doc.raw, buttonRaw);

  // Also test a large 3D scene + full workspace theme (>32KB uncompressed) to guard against CompressionStream backpressure deadlocks
  const tvStandRaw = JSON.parse(readFileSync(join(ROOT, "animations/tvStand.agim"), "utf8")) as JsonObject;
  assert.equal(pruneThemeForDocument(tvStandRaw, themeRaw), null, "tvStand uses no theme tokens so theme is omitted");
  const prunedBtnTheme = pruneThemeForDocument(buttonRaw, themeRaw);
  assert.ok(prunedBtnTheme, "component using theme tokens keeps only referenced tokens");
  assert.ok(
    Object.keys((prunedBtnTheme!.colors as Record<string, unknown>) ?? {}).length <
      Object.keys((themeRaw.colors as Record<string, unknown>) ?? {}).length,
    "pruned theme should be strictly smaller than full workspace theme",
  );

  const tvToken = await encodeSharePayload({
    v: 1,
    doc: { name: "tvStand", kind: "animation", raw: tvStandRaw },
    theme: themeRaw,
    appearance: "light",
  });
  const decodedTv = await decodeSharePayload(tvToken);
  assert.equal(decodedTv.doc.name, "tvStand");
  assert.deepEqual(decodedTv.doc.raw, tvStandRaw);

  // Opening a shared link in BrowserSandbox should load ONLY the shared document (not starter demos)
  const sandbox = new BrowserSandbox();
  const snap = sandbox.loadSharedDocument(decodedTv.doc, null);
  assert.deepEqual(snap.documents.map((d) => d.name), ["tvStand"]);
});

test("shareable Studio links extract from ?share= query fallback and reject corrupt/invalid documents", async () => {
  const fromQuery = extractShareToken({ hash: "", search: "?share=u.abc123" });
  assert.equal(fromQuery, "u.abc123");

  await assert.rejects(() => decodeSharePayload("bad-prefix"), /Unrecognized share link encoding/);

  const badDocToken = await encodeSharePayload({
    v: 1,
    doc: { name: "broken", kind: "component", raw: { agim: 0, name: "broken", component: { parts: { Bad_Name: { type: "nope" } } } } },
  });
  await assert.rejects(() => decodeSharePayload(badDocToken), /failed validation/);
});

test("checkTheme normalizes legacy pruned share themes missing fonts and textStyles", () => {
  const legacyPrunedTheme = {
    name: "agimator",
    bbaTheme: 0,
    appearances: ["light", "dark"],
    colors: {
      "shared.text.navy": { light: "#17213a", dark: "#f7f7f7" },
    },
  };
  const checked = checkTheme(legacyPrunedTheme);
  assert.deepEqual(checked.issues, []);
  assert.ok(checked.theme);
  assert.deepEqual(checked.theme!.fonts, {});
  assert.deepEqual(checked.theme!.textStyles, {});
  assert.deepEqual(Object.keys(checked.theme!.textStyles), []);
  assert.equal(themeTextStyle(checked.theme!, "shared.body.regular", "web"), undefined);

  const orbiRaw = JSON.parse(readFileSync(join(ROOT, "components/orbi.agim"), "utf8")) as JsonObject;
  const themeRaw = JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8")) as JsonObject;
  const pruned = pruneThemeForDocument(orbiRaw, themeRaw);
  assert.ok(pruned);
  assert.deepEqual(pruned!.fonts, {});
  assert.deepEqual(pruned!.textStyles, {});
  const checkedPruned = checkTheme(pruned);
  assert.deepEqual(checkedPruned.issues, []);
  assert.deepEqual(checkedPruned.theme!.fonts, {});
  assert.deepEqual(checkedPruned.theme!.textStyles, {});
});
