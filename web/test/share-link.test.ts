import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { JsonObject } from "../../studio/core/index.js";
import {
  buildShareUrl,
  decodeSharePayload,
  encodeSharePayload,
  extractShareToken,
  HOSTED_STUDIO_URL,
} from "../../studio/app/share-link.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("shareable Studio links compress and round-trip components and 3D scenes cleanly", async () => {
  const buttonRaw = JSON.parse(readFileSync(join(ROOT, "components/depthButton.bba.json"), "utf8")) as JsonObject;
  const themeRaw = JSON.parse(readFileSync(join(ROOT, "theme/brainblast.theme.json"), "utf8")) as JsonObject;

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
  const tvToken = await encodeSharePayload({
    v: 1,
    doc: { name: "tvStand", kind: "animation", raw: tvStandRaw },
    theme: themeRaw,
    appearance: "light",
  });
  const decodedTv = await decodeSharePayload(tvToken);
  assert.equal(decodedTv.doc.name, "tvStand");
  assert.deepEqual(decodedTv.doc.raw, tvStandRaw);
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
