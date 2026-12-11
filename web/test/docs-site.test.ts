import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { createRegistry } from "../../studio/core/index.js";
import { USAGE } from "../../tools/bba/cli-usage.js";
import { brokenLinks, buildDocsSite, highlight, parseUsage, renderPage, slugify } from "../../tools/bba/docs-site.js";
import { TOOLS } from "../../tools/bba/mcp-tools.js";

const ROOT = resolve(import.meta.dirname, "../../..");
const files = buildDocsSite(ROOT);

test("docs site: every page has an HTML page and a Markdown twin listed in llms.txt", () => {
  const html = [...files.keys()].filter((p) => p.endsWith(".html"));
  assert.ok(html.length >= 10, `expected at least 10 pages, got ${html.length}`);
  const llms = files.get("llms.txt")!;
  for (const page of html) {
    const md = page.replace(/\.html$/, ".md");
    assert.ok(files.has(md), `${page} has no Markdown twin`);
    assert.ok(llms.includes(`https://agimator.com/${md}`), `llms.txt does not list ${md}`);
  }
});

test("docs site: no internal link points at a missing page or anchor", () => {
  assert.deepEqual(brokenLinks(files), []);
});

test("docs site: every page carries the whole sidebar and one article, so pages can be joined while scrolling", () => {
  const html = [...files].filter(([p]) => p.endsWith(".html"));
  const sidebarLinks = (page: string) => [...page.matchAll(/data-page="([^"]*)" data-section="([^"]+)"/g)].map((m) => `${m[1]}#${m[2]}`);
  const expected = sidebarLinks(files.get("docs/index.html")!);
  assert.ok(expected.some((k) => k.startsWith("commands#")) && expected.some((k) => k.startsWith("scene3d#")), "sidebar lists other pages' sections");
  for (const [path, page] of html) {
    assert.equal(page.match(/<article class="doc-page"/g)?.length, 1, `${path} has one article`);
    assert.equal(page.match(/<h1>/g)?.length, 1, `${path} has its title`);
    assert.match(page, /<article class="doc-page" data-slug="[^"]*" data-url="\/docs[^"]*" data-title="[^"]+">/);
    assert.deepEqual(sidebarLinks(page), expected, `${path} has the same sidebar sections as the introduction`);
  }
});

test("docs site: every MCP tool and editor command has its own section", () => {
  const mcp = files.get("docs/mcp.html")!;
  for (const tool of TOOLS) assert.ok(mcp.includes(`id="${slugify(tool.name)}"`), `MCP tools page is missing ${tool.name}`);
  const commands = files.get("docs/commands.html")!;
  for (const command of createRegistry().list()) assert.ok(commands.includes(`id="${slugify(command.name)}"`), `Editor commands page is missing ${command.name}`);
});

test("docs site: the CLI page covers every command in the help text", () => {
  const { commands, flags } = parseUsage(USAGE);
  assert.ok(commands.length >= 10 && flags.length >= 1);
  const cli = files.get("docs/cli.md")!;
  for (const c of commands) assert.ok(cli.includes(c.signature), `CLI page is missing "${c.signature}"`);
});

test("docs site: field tables become field lists with permalinks; code moves to the right column", () => {
  const page = renderPage({
    slug: "x",
    title: "X",
    group: "G",
    description: "",
    markdown: [
      "## Material",
      "",
      "| Field | Type | Default | Meaning |",
      "|---|---|---|---|",
      "| `color` | color | `#fff` | Base color. |",
      "| `texture` | object | | A texture. |",
      "| `texture.repeat` | number | `1` | Tiling. |",
      "",
      "```ts Web",
      "const a = 1;",
      "```",
      "",
      "```swift Apple",
      "let a = 1",
      "```",
    ].join("\n"),
  });
  const section = page.sections.find((s) => s.id === "material")!;
  const html = section.html.join("");
  assert.match(html, /<li class="field" id="material-color">/);
  assert.match(html, /Show 1 child field/);
  assert.equal(section.code.length, 1, "consecutive fences form one tab group");
  assert.deepEqual(section.code[0]!.map((b) => b.label), ["Web", "Apple"]);
  assert.deepEqual(page.fields.map((f) => f.name), ["color", "texture", "texture.repeat"]);
});

test("docs site: highlighting escapes HTML and marks JSON keys", () => {
  const out = highlight('{"a": "<b>", "n": 2}', "json");
  assert.ok(!out.includes("<b>"));
  assert.match(out, /<span class="t-k">&quot;a&quot;<\/span>/);
  assert.match(out, /<span class="t-n">2<\/span>/);
});
