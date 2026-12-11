import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildExploreEntry,
  mergeExploreEntries,
  sanitizeExploreMetadata,
} from "../../api/_explore-store.js";
import type { JsonObject } from "../../studio/core/index.js";
import { BrowserSandbox } from "../../studio/app/browser-sandbox.js";
import { getFeaturedExploreItems, parseExploreAuthor } from "../../studio/app/explore-client.js";
import { handleStudioKeyDown } from "../../studio/app/keyboard.js";
import { current, switchArea, update } from "../../studio/app/store.js";
import { renderShareOgSvg } from "../../tools/bba/og-render.js";
import { checkTheme } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("Explore store builds, sanitizes, deduplicates, and caps community entries", () => {
  const buttonRaw = JSON.parse(readFileSync(join(ROOT, "components/depthButton.bba.json"), "utf8")) as JsonObject;
  const themeRaw = JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8")) as JsonObject;

  const clean = sanitizeExploreMetadata({
    title: "  My\n\tCool   Button  ",
    description: "  A bouncy button\nwith springs  ",
    author: "  @jared  ",
  });
  assert.equal(clean.title, "My Cool Button");
  assert.equal(clean.description, "A bouncy button with springs");
  assert.equal(clean.author, "@jared");

  const entry1 = buildExploreEntry(
    "abc1234567",
    {
      v: 1,
      doc: { name: "depthButton", kind: "component", raw: buttonRaw },
      theme: themeRaw,
      appearance: "dark",
    },
    { title: "Depth Button", description: "Tactile depth button", author: "@jared", now: 1_700_000_000_000 },
  );
  assert.equal(entry1.id, "abc1234567");
  assert.equal(entry1.kind, "component");
  assert.equal(entry1.kindLabel, "COMPONENT");
  assert.equal(entry1.appearance, "dark");
  assert.equal(entry1.url, "https://www.agimator.com/s/abc1234567");
  assert.equal(entry1.previewUrl, "https://www.agimator.com/api/og?id=abc1234567&view=stage");

  const entry2 = { ...entry1, id: "xyz9876543", title: "Second Creation", publishedAt: 1_700_000_001_000 };
  const entry1Updated = { ...entry1, title: "Depth Button v2", publishedAt: 1_700_000_002_000 };

  const merged1 = mergeExploreEntries([entry1], entry2);
  assert.deepEqual(merged1.map((e) => e.id), ["xyz9876543", "abc1234567"]);

  // Re-publishing the same ID moves it to the top without duplicating
  const merged2 = mergeExploreEntries(merged1, entry1Updated);
  assert.deepEqual(merged2.map((e) => e.id), ["abc1234567", "xyz9876543"]);
  assert.equal(merged2[0]!.title, "Depth Button v2");
});

test("renderShareOgSvg stageOnly omits footer bar for crisp Explore card previews", () => {
  const buttonRaw = JSON.parse(readFileSync(join(ROOT, "components/depthButton.bba.json"), "utf8")) as JsonObject;
  const themeRaw = JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8")) as JsonObject;
  const payload = {
    v: 1 as const,
    doc: { name: "depthButton", kind: "component" as const, raw: buttonRaw },
    theme: themeRaw,
    appearance: "light" as const,
  };

  const fullSvg = renderShareOgSvg(payload);
  const stageSvg = renderShareOgSvg(payload, { stageOnly: true });

  assert.ok(fullSvg.includes('height="630"'));
  assert.ok(fullSvg.includes("agimator.com"));
  assert.ok(stageSvg.includes('height="532"'));
  assert.ok(!stageSvg.includes("agimator.com"));
});

test("BrowserSandbox.importSharedDocument brings Explore creations into library with token merge, dedupe, copy, and undo", () => {
  const sandbox = new BrowserSandbox();
  const initialCount = sandbox.snapshot().documents.length;
  const buttonRaw = JSON.parse(readFileSync(join(ROOT, "components/depthButton.bba.json"), "utf8")) as JsonObject;
  const customTheme: JsonObject = {
    name: "custom",
    bbaTheme: 0,
    appearances: ["light", "dark"],
    colors: { "explore.custom.accent": { light: "#ff00aa", dark: "#ff66cc" } },
  };

  // First import adds to library without dropping starter docs and merges missing theme tokens
  const res1 = sandbox.importSharedDocument({ name: "depthButton", kind: "component", raw: buttonRaw }, customTheme);
  assert.equal(res1.docName, "depthButton");
  assert.equal(res1.reused, false);
  assert.equal(res1.snapshot.documents.length, initialCount + 1);
  assert.ok(
    "explore.custom.accent" in ((res1.snapshot.theme?.colors as Record<string, unknown>) ?? {}),
    "expected missing theme token to be merged into workspace theme",
  );
  assert.equal(res1.snapshot.canUndo, true);

  // Re-importing identical doc reuses existing entry in library
  const res2 = sandbox.importSharedDocument({ name: "depthButton", kind: "component", raw: buttonRaw }, customTheme);
  assert.equal(res2.docName, "depthButton");
  assert.equal(res2.reused, true);
  assert.equal(res2.snapshot.documents.length, initialCount + 1);

  // Importing with asCopy: true creates a fresh remix copy (depthButton2)
  const res3 = sandbox.importSharedDocument(
    { name: "depthButton", kind: "component", raw: buttonRaw },
    customTheme,
    { asCopy: true },
  );
  assert.equal(res3.docName, "depthButton2");
  assert.equal(res3.reused, false);
  assert.equal(res3.snapshot.documents.length, initialCount + 2);

  // Undo cleanly removes the remix copy
  const undone = sandbox.undo();
  assert.equal(undone.documents.depthButton2, null);
  assert.equal(sandbox.snapshot().documents.length, initialCount + 1);
});

test("Explore area navigation works via switchArea and keyboard shortcut 4", () => {
  update({ area: "components" });
  assert.equal(current().area, "components");

  let prevented = false;
  handleStudioKeyDown({
    key: "4",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    isComposing: false,
    target: null,
    preventDefault() {
      prevented = true;
    },
  } as unknown as KeyboardEvent);

  assert.equal(prevented, true);
  assert.equal(current().area, "explore");

  switchArea("components");
  assert.equal(current().area, "components");
});

test("Every featured Explore showcase resolves all referenced theme tokens cleanly", () => {
  const items = getFeaturedExploreItems();
  assert.ok(items.length >= 6);
  for (const item of items) {
    assert.ok(item.payload, `${item.id} must carry an inline payload`);
    const tokens = [...new Set([...JSON.stringify(item.payload.doc.raw).matchAll(/token:([a-zA-Z0-9._-]+)/g)].map((m) => m[1]!))];
    if (tokens.length === 0) continue;
    assert.ok(item.payload.theme, `${item.id} references theme tokens (${tokens.join(", ")}) and must include a theme`);
    const { theme, issues } = checkTheme(item.payload.theme);
    assert.equal(issues.length, 0, `${item.id} theme issues: ${issues.map((i) => i.message).join("; ")}`);
    assert.ok(theme);
    for (const token of tokens) {
      const exists =
        token in theme.colors ||
        token in theme.textStyles ||
        Boolean(theme.radii && token in theme.radii) ||
        Boolean(theme.spacing && token in theme.spacing) ||
        Boolean(theme.shadows && token in theme.shadows) ||
        Boolean(theme.motion && token in theme.motion);
      assert.ok(exists, `${item.id} missing theme token "${token}"`);
    }
  }
});

test("parseExploreAuthor turns social handles & profile URLs into safe clickable links", () => {
  assert.deepEqual(parseExploreAuthor("@archetapp"), { label: "@archetapp", href: "https://x.com/archetapp" });
  assert.deepEqual(parseExploreAuthor("github.com/Archetapp"), { label: "@Archetapp", href: "https://github.com/Archetapp" });
  assert.deepEqual(parseExploreAuthor("https://x.com/jared/"), { label: "@jared", href: "https://x.com/jared" });
  assert.deepEqual(parseExploreAuthor("Agimator Team"), { label: "Agimator Team", href: null });
  assert.deepEqual(parseExploreAuthor("javascript:alert(1)"), { label: "javascript:alert(1)", href: null });
});
