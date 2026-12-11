import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRegistry } from "../../studio/core/index.js";
import { USAGE } from "./cli-usage.js";
import { PROMPTS, TOOLS } from "./mcp-tools.js";

/**
 * Builds agimator.com/docs from the sources of truth: the guides in docs/, the specs in spec/, every MCP tool's input
 * schema, the editor command registry and the CLI's help text. Nothing in the reference is written twice.
 *
 * Every page is a list of sections. A section shows its prose on the left and its code on the right, in a sticky
 * column (consecutive code blocks become one tabbed group). Spec tables whose first column names fields become
 * field lists with permalinks. Every page is also written as Markdown (`<page>.md`) for agents, and `/llms.txt`
 * indexes them. `npm run site:build` writes the site; web/test/docs-site.test.ts checks every internal link.
 *
 * Like Stripe's API reference, the docs read as one continuous document: each page is complete HTML (one
 * `<article class="doc-page">` plus a sidebar listing every page's sections), and site/docs/docs.js fetches the next
 * or previous page's article as the reader scrolls toward it, then keeps the address bar and sidebar in step.
 */

const GITHUB = "https://github.com/Archetapp/Agimator";
const SITE = "https://agimator.com";

export interface DocsPage {
  slug: string;
  title: string;
  group: string;
  description: string;
  /** Repository path the page is written from (for "Edit on GitHub"); absent for generated pages. */
  source?: string;
  markdown: string;
}

interface CodeBlock {
  lang: string;
  label: string;
  code: string;
}

interface Section {
  id: string;
  level: number;
  title: string;
  html: string[];
  code: CodeBlock[][];
}

interface SearchEntry {
  title: string;
  page: string;
  url: string;
  kind: "page" | "section" | "field" | "tool" | "command";
}

// ---------------------------------------------------------------------------------------------------------------
// Sources

const SOURCE_SLUGS: Record<string, string> = {
  "docs/INTRODUCTION.md": "",
  "docs/ONBOARDING.md": "quickstart",
  "docs/CAPABILITIES.md": "capabilities",
  "docs/BENCHMARKS.md": "benchmarks",
  "spec/format.md": "format",
  "spec/components.md": "components",
  "spec/scene3d.md": "scene3d",
  "spec/bundle.md": "theme",
  "spec/CHANGELOG.md": "changelog",
};

const pageUrl = (slug: string) => (slug ? `/docs/${slug}` : "/docs");
const markdownUrl = (slug: string) => (slug ? `/docs/${slug}.md` : "/docs/index.md");

function sourcePage(root: string, source: string, title: string, group: string, description: string): DocsPage {
  const text = readFileSync(join(root, source), "utf8");
  const body = text.replace(/^# .*\n+/, "");
  return { slug: SOURCE_SLUGS[source]!, title, group, description, source, markdown: `# ${title}\n\n${body}` };
}

const escapeCell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();

// ---------------------------------------------------------------------------------------------------------------
// Generated pages: MCP tools, editor commands, CLI

const TOOL_GROUPS: Array<[string, string, string[]]> = [
  ["Discover", "Read the workspace, the spec and the theme before changing anything.", ["list_documents", "describe", "read_document", "list_commands", "get_spec", "list_theme", "staged_changes"]],
  ["Edit", "Change documents and theme tokens. Every edit is validated; while Studio is open it waits for a person to apply it.", ["run_command", "run_batch", "apply_patch", "set_theme_token", "edit_material"]],
  ["Verify", "Look at what a document renders, with the real web runtime.", ["render_frame", "preview_material", "inspect_scene3d", "perf"]],
  ["Check", "Validate documents and run the conformance suite.", ["validate", "workspace_health", "run_fixtures"]],
  ["Integrate", "Generate host code and plan a migration.", ["codegen_preview", "audit_components"]],
  ["Import and export", "Bring artwork and models in, and send scenes out.", ["import_svg", "import_figma", "import_gltf", "export_gltf", "retarget_animation"]],
  ["Live apps", "See and drive apps running on devices and simulators.", ["list_live_apps", "inspect_live_app", "play_on_device"]],
  ["Talk to the person", "Show interactive cards in Studio's dock and file feedback.", ["present_widget", "submit_feature_request"]],
];

const EXAMPLE_ARGS: Record<string, Record<string, unknown>> = {
  list_documents: { kind: "component" },
  describe: { doc: "depthButton" },
  read_document: { doc: "depthButton" },
  list_commands: { area: "scene3d" },
  get_spec: { topic: "scene3d", section: "6.3.1" },
  list_theme: { kind: "materials" },
  inspect_scene3d: { doc: "heroBook", state: "opened" },
  codegen_preview: { doc: "depthButton", target: "swiftui" },
  validate: { doc: "depthButton" },
  inspect_live_app: { doc: "depthButton" },
  audit_components: { path: "src" },
  run_command: { command: "component.addState", args: { doc: "depthButton", state: "loading", copyFrom: "idle" } },
  run_batch: {
    steps: [
      { command: "component.addState", args: { doc: "depthButton", state: "loading" } },
      { command: "component.setLook", args: { doc: "depthButton", state: "loading", part: "face", field: "opacity", value: 0.6 } },
    ],
  },
  apply_patch: { doc: "depthButton", patch: [{ op: "replace", path: "/component/parts/face/cornerRadius", value: 14 }] },
  perf: { doc: "teddyBear", state: "dancing", platform: "web" },
  render_frame: { doc: "depthButton", cases: [{ state: "idle" }, { state: "pressed" }] },
  play_on_device: { doc: "depthButton" },
  set_theme_token: { section: "colors", token: "shared.brand.accent", value: { light: "#2A6BFF", dark: "#5B8CFF" } },
  edit_material: { token: "material.glass.frosted", set: { roughness: 0.4, transmission: 1 }, use: "token:material.glass.clear" },
  preview_material: { token: "material.glass.frosted", shape: "blob" },
  present_widget: { type: "suggestions", title: "Next steps", items: [{ label: "Add a hover state" }] },
  submit_feature_request: { title: "Drag bindings", summary: "Bind a part's translateX to a drag gesture.", priority: "p1", dryRun: true },
  import_svg: { svg: "<svg viewBox=\"0 0 24 24\"><path d=\"M4 12h16\"/></svg>", name: "dashIcon" },
  import_figma: { figma: { document: {} }, name: "promoCard" },
  import_gltf: { path: "models/fox.glb", name: "fox", fitHeight: 1.2 },
  export_gltf: { doc: "fox", path: "out/fox.glb" },
  retarget_animation: { doc: "fox", source: "clips/walk.glb", as: "walk" },
};

type JsonSchema = {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
};

function schemaType(schema: JsonSchema): string {
  const base = Array.isArray(schema.type) ? schema.type.join(" or ") : schema.type ?? "any";
  if (base === "array" && schema.items) return `array of ${schemaType(schema.items)}s`;
  return base;
}

function schemaRows(properties: Record<string, JsonSchema>, required: string[], prefix = ""): string[] {
  const rows: string[] = [];
  for (const [name, schema] of Object.entries(properties)) {
    const enumText = schema.enum ? ` One of ${schema.enum.map((v) => `\`${String(v)}\``).join(", ")}.` : "";
    rows.push(`| \`${prefix}${name}\` | ${schemaType(schema)} | ${required.includes(name) ? "Required" : ""} | ${escapeCell(`${schema.description ?? ""}${enumText}`)} |`);
    const child = schema.properties ?? schema.items?.properties;
    if (child) rows.push(...schemaRows(child, schema.required ?? schema.items?.required ?? [], `${prefix}${name}.`));
  }
  return rows;
}

function mcpPage(): DocsPage {
  const byName = new Map(TOOLS.map((tool) => [tool.name, tool]));
  const grouped = new Set(TOOL_GROUPS.flatMap(([, , names]) => names));
  const groups = [...TOOL_GROUPS, ["Other", "", TOOLS.map((t) => t.name).filter((n) => !grouped.has(n))] as [string, string, string[]]];
  const out: string[] = [
    "# MCP tools",
    "",
    "Agimator's Model Context Protocol server gives an AI agent the same abilities a person has in Studio: read the spec and the workspace, change documents through editor commands, render what it made and check it. Every tool below is listed with the arguments its schema accepts.",
    "",
    "Run the server over stdio for a local agent (`npx agimator mcp`) or over Streamable HTTP for a remote one (`npx agimator mcp --http`, with an optional bearer token). When Studio is open and `BBA_EDITOR_URL` points at it, edits wait in Studio's review dock until a person applies them; otherwise they are validated and saved to disk. From a shell, `npx agimator mcp --call <tool> '<json>'` runs one tool.",
    "",
    "```bash Shell",
    "claude mcp add agimator -- npx agimator mcp",
    "npx agimator mcp --list",
    "```",
    "",
    "## Prompts",
    "",
    "The server also offers prompts, which an MCP client shows as ready-made tasks.",
    "",
    "| Prompt | Description |",
    "|---|---|",
    ...PROMPTS.map((p) => `| \`${p.name}\` | ${escapeCell(p.description)} |`),
    "",
  ];
  for (const [group, blurb, names] of groups) {
    const tools = names.map((n) => byName.get(n)).filter((t): t is (typeof TOOLS)[number] => Boolean(t));
    if (tools.length === 0) continue;
    out.push(`## ${group}`, "", blurb, "");
    for (const tool of tools) {
      const schema = tool.inputSchema as JsonSchema;
      const rows = schemaRows(schema.properties ?? {}, schema.required ?? []);
      const args = EXAMPLE_ARGS[tool.name] ?? Object.fromEntries((schema.required ?? []).map((n) => [n, sampleValue(n, schema.properties?.[n]?.type === "number" ? "number" : "string")]));
      out.push(`### \`${tool.name}\``, "", tool.description, "");
      if (rows.length > 0) out.push("| Parameter | Type | Required | Description |", "|---|---|---|---|", ...rows, "");
      else out.push("This tool takes no arguments.", "");
      out.push(
        "```json MCP request",
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool.name, arguments: args } }, null, 2),
        "```",
        "",
        "```bash Shell",
        `npx agimator mcp --call ${tool.name}${Object.keys(args).length ? ` '${JSON.stringify(args)}'` : ""}`,
        "```",
        "",
      );
    }
  }
  return { slug: "mcp", title: "MCP tools", group: "Agents and tools", description: "Every tool the Agimator MCP server gives an AI agent, with its arguments and an example call.", markdown: out.join("\n") };
}

const SAMPLE_STRINGS: Record<string, string> = {
  doc: "depthButton", as: "depthButtonCopy", name: "statusPill", kind: "component", about: "What it is", text: "Primary call to action",
  prop: "role", state: "loading", copyFrom: "idle", to: "loaded", part: "face", parent: "root", field: "translateY",
  timeline: "fall", option: "secondary", easing: "springResponse(0.3, 0.8)", emit: "landed", on: "tap", play: "fall",
  expr: "(pointerX - 0.5) * 8", label: "Add loading state", preset: "card", type: "box", from: "idle", target: "card",
  command: "component.addState", values: "primary,secondary", default: "primary", environment: "studio", toneMapping: "pbrNeutral",
  use: "token:material.glass.frosted", color: "token:shared.brand.primary", texture: "procedural:brushedMetal",
};

function sampleValue(name: string, type: string, values?: string[]): unknown {
  if (values?.length) return values[0];
  if (name in SAMPLE_STRINGS && type === "string") return SAMPLE_STRINGS[name];
  if (type === "number") return ["duration", "at"].includes(name) ? 12 : name === "index" || name === "track" || name === "key" || name === "cue" ? 0 : 1;
  if (type === "boolean") return true;
  if (type === "json") {
    if (name === "value") return 4;
    if (name === "keys") return [[0, 0, "easeOut"], [12, 1]];
    if (name === "position" || name === "rotation") return [0, 0, 0];
    if (name === "rules") return [{ when: { pressed: true }, state: "pressed" }, { state: "idle" }];
    if (name === "patch") return [{ op: "replace", path: "/doc", value: "A button" }];
    return {};
  }
  return SAMPLE_STRINGS[name] ?? name;
}

function commandsPage(): DocsPage {
  const commands = createRegistry().list();
  const areas: Array<[string, string, string]> = [
    ["document", "Documents", "Create, copy, delete and patch whole documents."],
    ["component", "Components", "Props, parts, states, looks, variants, the machine, transitions, timelines, triggers and bindings."],
    ["timeline", "Timelines", "Timelines, tracks, keys and cues in 2D animations and 3D scenes."],
    ["scene3d", "3D scenes", "Camera, lights, materials, nodes, states, actions, interaction and the look of a scene."],
  ];
  const out: string[] = [
    "# Editor commands",
    "",
    `Every change to a document goes through a command: Studio's menus, \`⌘K\` palette and undo, the CLI's \`agimator run\`, and an agent's \`run_command\` and \`run_batch\` all call the same ${commands.length} commands. A command is checked like any edit: if it would leave a document invalid it is refused and nothing changes.`,
    "",
    "An agent should prefer `run_batch`: it validates every step before committing and rolls back completely if any step fails.",
    "",
    "```json run_batch",
    JSON.stringify({ steps: [{ command: "component.addState", args: { doc: "depthButton", state: "loading", copyFrom: "idle" } }, { command: "component.setLook", args: { doc: "depthButton", state: "loading", part: "face", field: "opacity", value: 0.6 } }] }, null, 2),
    "```",
    "",
  ];
  for (const [area, title, blurb] of areas) {
    out.push(`## ${title}`, "", blurb, "");
    for (const command of commands.filter((c) => c.area === area)) {
      const entries = Object.entries(command.args);
      const args = Object.fromEntries(entries.filter(([, spec]) => !spec.optional).map(([name, spec]) => [name, sampleValue(name, spec.type, spec.values)]));
      out.push(`### \`${command.name}\``, "", command.doc, "");
      if (entries.length > 0) {
        out.push("| Parameter | Type | Required | Description |", "|---|---|---|---|");
        for (const [name, spec] of entries) {
          const values = spec.values ? ` One of ${spec.values.map((v) => `\`${v}\``).join(", ")}.` : "";
          out.push(`| \`${name}\` | ${spec.type} | ${spec.optional ? "" : "Required"} | ${escapeCell(`${spec.doc}${values}`)} |`);
        }
        out.push("");
      }
      out.push(
        "```json run_batch step",
        JSON.stringify({ command: command.name, args }, null, 2),
        "```",
        "",
        "```bash Shell",
        `npx agimator run ${command.name} '${JSON.stringify(args)}'`,
        "```",
        "",
      );
    }
  }
  return { slug: "commands", title: "Editor commands", group: "Agents and tools", description: "Every editor command, the typed actions behind Studio, the CLI and agents, with its arguments.", markdown: out.join("\n") };
}

interface CliEntry {
  signature: string;
  description: string;
}

/** Parses the CLI help text into commands (signature + description). */
export function parseUsage(usage: string): { commands: CliEntry[]; flags: CliEntry[] } {
  const commands: CliEntry[] = [];
  const flags: CliEntry[] = [];
  let target = commands;
  let current: CliEntry | null = null;
  for (const line of usage.split("\n").slice(1)) {
    if (/^Global flags:/.test(line)) {
      target = flags;
      current = null;
      continue;
    }
    if (/^ {2}\S/.test(line)) {
      const [signature, description = ""] = line.trim().split(/\s{2,}/);
      current = { signature: signature!, description };
      target.push(current);
    } else if (current && /^\s{3,}\S/.test(line)) {
      const text = line.trim();
      if (/^[[<-]/.test(text) && !current.description) current.signature += ` ${text}`;
      else current.description = `${current.description} ${text}`.trim();
    }
  }
  return { commands, flags };
}

const CLI_GROUPS: Array<[string, string[]]> = [
  ["Set up", ["init", "update", "upgrade", "--version,"]],
  ["Author", ["studio", "validate", "fmt", "import", "gltf"]],
  ["Build and generate", ["build", "codegen", "codegen-file", "fixtures"]],
  ["Automate", ["commands", "run", "mcp"]],
];

function cliPage(): DocsPage {
  const { commands, flags } = parseUsage(USAGE);
  const out: string[] = [
    "# CLI",
    "",
    "The `agimator` command line scaffolds workspaces, validates and formats documents, builds the bundle, generates typed bindings, imports artwork and models, and runs the MCP server. It ships in the `agimator` npm package; run it with `npx agimator`.",
    "",
    "```bash Shell",
    "npm install agimator",
    "npx agimator --help",
    "```",
    "",
    "See [Benchmarks](BENCHMARKS.md) for measured results and the setup for running `perf` from a source checkout.",
    "",
  ];
  const used = new Set<CliEntry>();
  for (const [group, firsts] of CLI_GROUPS) {
    const entries = commands.filter((c) => firsts.includes(c.signature.split(" ")[0]!));
    if (entries.length === 0) continue;
    out.push(`## ${group}`, "");
    for (const entry of entries) {
      used.add(entry);
      const name = entry.signature.split(/\s+(?=[[<])/)[0]!.replace(/,$/, "");
      out.push(`### \`agimator ${name}\``, "", `${entry.description.replace(/\.?$/, ".")}`, "", "```bash Shell", `npx agimator ${entry.signature}`, "```", "");
    }
  }
  const rest = commands.filter((c) => !used.has(c));
  if (rest.length > 0) {
    out.push("## Other commands", "");
    for (const entry of rest) out.push(`### \`agimator ${entry.signature.split(/\s+(?=[[<])/)[0]}\``, "", `${entry.description}.`, "", "```bash Shell", `npx agimator ${entry.signature}`, "```", "");
  }
  out.push("## Global flags", "", "| Flag | Description |", "|---|---|", ...flags.map((f) => `| \`${f.signature}\` | ${escapeCell(f.description)} |`), "", "Set `AGIMATOR_ROOT` instead of `--root` to target a workspace from any directory.", "");
  return { slug: "cli", title: "CLI", group: "Agents and tools", description: "Every agimator command-line command and flag.", markdown: out.join("\n") };
}

export function docsPages(root: string): DocsPage[] {
  return [
    sourcePage(root, "docs/INTRODUCTION.md", "Introduction", "Get started", "What Agimator is, how to install it, and how documents, tokens and runtimes fit together."),
    sourcePage(root, "docs/ONBOARDING.md", "Quickstart", "Get started", "Install Agimator, open Studio, connect an AI agent and use a component in your app."),
    sourcePage(root, "docs/CAPABILITIES.md", "Platform support", "Get started", "What each runtime supports, every agent capability, and what is shipped or planned."),
    sourcePage(root, "spec/format.md", "Documents and animations", "Format reference", "The document format: timelines, values, expressions, easing, cues, particles and sequences."),
    sourcePage(root, "spec/components.md", "Components", "Format reference", "Interactive components: props, parts, layout, variants, states, transitions, timelines, triggers and bindings."),
    sourcePage(root, "spec/scene3d.md", "3D scenes", "Format reference", "3D scenes: camera, lights, PBR materials, nodes, rigs, states, actions, interaction and flight."),
    sourcePage(root, "spec/bundle.md", "Theme and bundle", "Format reference", "Design tokens for colors, text, radii, spacing, shadows, motion and materials, and the app bundle."),
    mcpPage(),
    commandsPage(),
    cliPage(),
    sourcePage(root, "docs/BENCHMARKS.md", "Benchmarks", "Resources", "Scene3D frame timings and reproducible benchmarks for WebGL, SceneKit, and Android GLES."),
    sourcePage(root, "spec/CHANGELOG.md", "Changelog", "Resources", "Changes to the .agim format."),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Markdown

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** GitHub's heading anchor: lowercase, punctuation dropped, spaces to hyphens. */
export function slugify(text: string): string {
  return text
    .replace(/`/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

function resolveHref(href: string, source: string | undefined): string {
  if (/^(https?:|mailto:|#)/i.test(href) || href.startsWith("/")) return href;
  const [path = "", hash = ""] = href.split("#");
  const repoPath = posix.normalize(posix.join(posix.dirname(source ?? "docs/x.md"), path));
  const slug = SOURCE_SLUGS[repoPath];
  if (slug !== undefined) return `${pageUrl(slug)}${hash ? `#${hash}` : ""}`;
  return `${GITHUB}/blob/main/${repoPath}${hash ? `#${hash}` : ""}`;
}

function inline(text: string, source: string | undefined): string {
  const codes: string[] = [];
  let s = text.replace(/`([^`]+)`/g, (_, code: string) => {
    codes.push(`<code>${escapeHtml(code.replace(/\\\|/g, "|"))}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = escapeHtml(s.replace(/\\([|*_[\]`])/g, "$1"));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, href: string) => {
    const url = resolveHref(href.replace(/&amp;/g, "&"), source);
    const external = /^https?:/.test(url) && !url.startsWith(SITE);
    return `<a href="${escapeHtml(url)}"${external ? ' target="_blank" rel="noreferrer"' : ""}>${label}</a>`;
  });
  s = s
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:]|$)/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])_([^_\s][^_]*?)_(?=[\s).,;:]|$)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]!);
}

const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const indentOf = (line: string) => /^\s*/.exec(line)![0].length;

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

const LANG_LABELS: Record<string, string> = {
  ts: "TypeScript", typescript: "TypeScript", tsx: "TypeScript", js: "JavaScript", javascript: "JavaScript", jsx: "JavaScript",
  swift: "Swift", kotlin: "Kotlin", kt: "Kotlin", dart: "Dart", bash: "Shell", sh: "Shell", shell: "Shell", json: "JSON",
  jsonc: "JSON", yaml: "YAML", yml: "YAML", glsl: "GLSL", text: "Text", "": "Text",
};

/** Which platform a code tab belongs to, for the site-wide platform switcher. */
export function platformOf(label: string): string | null {
  const l = label.toLowerCase();
  if (l === "react native") return "react-native";
  if (["web", "typescript", "javascript", "npm"].includes(l)) return "web";
  if (["apple", "swift", "swiftui", "ios"].includes(l)) return "apple";
  if (["android", "kotlin", "compose"].includes(l)) return "android";
  if (["flutter", "dart"].includes(l)) return "flutter";
  return null;
}

interface FieldItem {
  name: string;
  html: string;
  children: FieldItem[];
}

const DESCRIPTION_HEADERS = new Set(["meaning", "behavior", "description", "draws", "true while", "writes", "what it does", "names"]);
const TYPE_HEADERS = new Set(["type", "kind", "value", "values", "written as"]);

function fieldList(headers: string[], rows: string[][], source: string | undefined, idPrefix: string, onField: (name: string, id: string) => void): string | null {
  const nameHeader = headers[0]!.toLowerCase();
  if (!["field", "property", "parameter", "type", "input", "policy", "flag", "prompt", "kind", "command", "part", "runtime"].includes(nameHeader)) return null;
  const named = rows.filter((r) => /^`[^`]+`/.test(r[0] ?? "")).length;
  if (named < Math.max(2, rows.length * 0.6)) return null;

  const items: FieldItem[] = [];
  const byName = new Map<string, FieldItem>();
  for (const row of rows) {
    const rawName = (row[0] ?? "").replace(/`/g, "").trim();
    const id = `${idPrefix}-${slugify(rawName.replace(/\./g, " ")) || "field"}`;
    let type = "";
    let required = false;
    let desc = "";
    const meta: string[] = [];
    headers.slice(1).forEach((header, i) => {
      const cell = row[i + 1] ?? "";
      const h = header.toLowerCase();
      if (!cell) return;
      if (DESCRIPTION_HEADERS.has(h)) desc = cell;
      else if (TYPE_HEADERS.has(h) && !type) type = cell;
      else if (h === "required") required = /^(yes|required|✓)/i.test(cell) || /required/i.test(cell);
      else if (h === "animatable") {
        if (/^yes/i.test(cell)) meta.push("Animatable");
      } else if (h === "default" || h.startsWith("default")) meta.push(`Default ${inline(cell, source)}`);
      else meta.push(`${escapeHtml(header)}: ${inline(cell, source)}`);
    });
    if (!desc && meta.length === 0 && type && headers.length === 2) {
      desc = type;
      type = "";
    }
    onField(rawName, id);
    const html =
      `<div class="field-head"><a class="field-name" href="#${id}">${inline(row[0]!, source)}</a>` +
      (type ? `<span class="field-type">${inline(type, source)}</span>` : "") +
      (required ? `<span class="field-badge">Required</span>` : "") +
      `</div>` +
      (meta.length ? `<div class="field-meta">${meta.join(" · ")}</div>` : "") +
      (desc ? `<div class="field-desc">${inline(desc, source)}</div>` : "");
    const item: FieldItem = { name: rawName, html: `<li class="field" id="${id}">${html}`, children: [] };
    const parentName = rawName.includes(".") ? rawName.slice(0, rawName.lastIndexOf(".")) : "";
    const parent = parentName ? byName.get(parentName) : undefined;
    (parent ? parent.children : items).push(item);
    byName.set(rawName, item);
  }
  const render = (list: FieldItem[], childLabel: string): string => {
    const one = (item: FieldItem): string =>
      item.html +
      (item.children.length
        ? `<details class="field-children"><summary>Show ${item.children.length} child ${childLabel}${item.children.length === 1 ? "" : "s"}</summary><ul class="fields">${item.children.map(one).join("")}</ul></details>`
        : "") +
      "</li>";
    if (list.length <= 14) return `<ul class="fields">${list.map(one).join("")}</ul>`;
    return `<ul class="fields">${list.slice(0, 10).map(one).join("")}</ul><details class="fields-more"><summary>Show ${list.length - 10} more</summary><ul class="fields">${list.slice(10).map(one).join("")}</ul></details>`;
  };
  return render(items, nameHeader === "parameter" ? "parameter" : "field");
}

interface RenderContext {
  source: string | undefined;
  sectionId: () => string;
  onField: (name: string, id: string) => void;
}

/** Renders markdown blocks to HTML, returning code fences separately (they go to the right-hand column). */
function renderBlocks(lines: string[], ctx: RenderContext, takeCode: ((block: CodeBlock, joinPrevious: boolean) => void) | null): string[] {
  const html: string[] = [];
  let lastWasCode = false;
  let i = 0;
  const emit = (h: string) => {
    html.push(h);
    lastWasCode = false;
  };
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const fence = /^(\s*)```\s*([\w+-]*)\s*(.*)$/.exec(line);
    if (fence) {
      const pad = fence[1]!.length;
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) body.push(lines[i++]!.slice(pad));
      i += 1;
      const lang = fence[2]!.toLowerCase();
      const block = { lang, label: fence[3]!.trim() || LANG_LABELS[lang] || lang.toUpperCase(), code: body.join("\n") };
      if (takeCode) {
        takeCode(block, lastWasCode);
        lastWasCode = true;
      } else emit(codeHtml([block]));
      continue;
    }
    const heading = /^(#{4,6})\s+(.*)$/.exec(line);
    if (heading) {
      emit(`<h${heading[1]!.length}>${inline(heading[2]!, ctx.source)}</h${heading[1]!.length}>`);
      i += 1;
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      i += 1;
    } else if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) quoted.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      emit(`<blockquote>${renderBlocks(quoted, ctx, null).join("")}</blockquote>`);
    } else if (line.trim().startsWith("|") && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? "")) {
      const headers = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) rows.push(splitRow(lines[i++]!));
      const fields = fieldList(headers, rows, ctx.source, ctx.sectionId(), ctx.onField);
      emit(
        fields ??
          `<div class="table-wrap"><table><thead><tr>${headers.map((c) => `<th>${inline(c, ctx.source)}</th>`).join("")}</tr></thead><tbody>${rows
            .map((r) => `<tr>${r.map((c) => `<td>${inline(c, ctx.source)}</td>`).join("")}</tr>`)
            .join("")}</tbody></table></div>`,
      );
    } else if (LIST_ITEM.test(line)) {
      const [listHtml, next] = renderList(lines, i, ctx);
      emit(listHtml);
      i = next;
    } else {
      const para = [lines[i++]!.trim()];
      while (i < lines.length && lines[i]!.trim() && !/^\s*(#|>|\||```|-{3,}\s*$)/.test(lines[i]!) && !LIST_ITEM.test(lines[i]!)) para.push(lines[i++]!.trim());
      emit(`<p>${inline(para.join(" "), ctx.source)}</p>`);
    }
  }
  return html;
}

function renderList(lines: string[], start: number, ctx: RenderContext): [string, number] {
  const first = LIST_ITEM.exec(lines[start]!)!;
  const base = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const startNum = ordered ? Number.parseInt(first[2]!, 10) : 1;
  const items: string[] = [];
  let i = start;
  while (i < lines.length) {
    const m = LIST_ITEM.exec(lines[i]!);
    if (!m || m[1]!.length !== base) break;
    const text = [m[3]!];
    i += 1;
    while (i < lines.length && lines[i]!.trim() && !LIST_ITEM.test(lines[i]!) && indentOf(lines[i]!) > base && !/^\s*```/.test(lines[i]!)) text.push(lines[i++]!.trim());
    const nested: string[] = [];
    while (i < lines.length) {
      const l = lines[i]!;
      if (!l.trim()) {
        const nextLine = lines.slice(i + 1).find((x) => x.trim());
        if (nextLine !== undefined && indentOf(nextLine) > base) {
          nested.push("");
          i += 1;
          continue;
        }
        break;
      }
      if (indentOf(l) <= base) break;
      nested.push(l);
      i += 1;
    }
    const minIndent = Math.min(...nested.filter((l) => l.trim()).map(indentOf));
    const inner = nested.length ? renderBlocks(nested.map((l) => l.slice(Number.isFinite(minIndent) ? minIndent : 0)), ctx, null).join("") : "";
    items.push(`<li>${inline(text.join(" "), ctx.source)}${inner}</li>`);
    while (i < lines.length && !lines[i]!.trim()) {
      const nextLine = lines.slice(i).find((x) => x.trim());
      const nm = nextLine ? LIST_ITEM.exec(nextLine) : null;
      if (nm && nm[1]!.length === base) i += 1;
      else break;
    }
  }
  const tag = ordered ? "ol" : "ul";
  return [`<${tag}${ordered && startNum !== 1 ? ` start="${startNum}"` : ""}>${items.join("")}</${tag}>`, i];
}

// ---------------------------------------------------------------------------------------------------------------
// Syntax highlighting (build time, a few token kinds)

const KEYWORDS: Record<string, string[]> = {
  ts: ["import", "from", "export", "const", "let", "var", "new", "function", "return", "if", "else", "await", "async", "type", "interface", "as", "of", "in", "for", "true", "false", "null", "undefined"],
  swift: ["import", "let", "var", "func", "return", "try", "if", "else", "guard", "struct", "class", "enum", "case", "in", "true", "false", "nil", "self", "await"],
  kotlin: ["import", "val", "var", "fun", "return", "if", "else", "when", "object", "class", "true", "false", "null", "it"],
  dart: ["import", "final", "var", "const", "return", "if", "else", "class", "true", "false", "null"],
  bash: ["npm", "npx", "cd", "export", "claude", "swift", "flutter"],
  json: ["true", "false", "null"],
  yaml: ["true", "false", "null"],
};

export function highlight(code: string, lang: string): string {
  const family = ["ts", "typescript", "tsx", "js", "javascript", "jsx"].includes(lang) ? "ts" : lang === "kt" ? "kotlin" : ["sh", "shell"].includes(lang) ? "bash" : lang === "yml" ? "yaml" : lang === "jsonc" ? "json" : lang;
  const keywords = KEYWORDS[family];
  if (!keywords) return escapeHtml(code);
  const hashComments = family === "bash" || family === "yaml";
  const re = new RegExp(
    [
      hashComments ? "(#[^\\n]*)" : "(\\/\\/[^\\n]*)",
      "(\"(?:[^\"\\\\\\n]|\\\\.)*\"|'(?:[^'\\\\\\n]|\\\\.)*'|`(?:[^`\\\\]|\\\\.)*`)",
      "(\\b-?\\d+(?:\\.\\d+)?\\b)",
      `(\\b(?:${keywords.join("|")})\\b)`,
    ].join("|"),
    "g",
  );
  let out = "";
  let last = 0;
  for (const m of code.matchAll(re)) {
    out += escapeHtml(code.slice(last, m.index));
    const [token, comment, str, num, kw] = m;
    const after = code.slice(m.index! + token.length);
    const cls = comment ? "c" : str ? (family === "json" && /^\s*:/.test(after) ? "k" : "s") : num ? "n" : kw ? "kw" : "";
    out += `<span class="t-${cls}">${escapeHtml(token)}</span>`;
    last = m.index! + token.length;
  }
  return out + escapeHtml(code.slice(last));
}

function codeHtml(group: CodeBlock[]): string {
  const tabs =
    group.length > 1
      ? `<div class="code-tabs" role="tablist">${group
          .map((b, i) => `<button type="button" role="tab" class="code-tab${i === 0 ? " is-active" : ""}" data-index="${i}"${platformOf(b.label) ? ` data-platform="${platformOf(b.label)}"` : ""}>${escapeHtml(b.label)}</button>`)
          .join("")}</div>`
      : `<div class="code-tabs"><span class="code-label">${escapeHtml(group[0]!.label)}</span></div>`;
  const panes = group
    .map((b, i) => `<pre class="code-pane${i === 0 ? " is-active" : ""}" data-index="${i}"${platformOf(b.label) ? ` data-platform="${platformOf(b.label)}"` : ""}><code>${highlight(b.code, b.lang)}</code></pre>`)
    .join("");
  return `<div class="code"><div class="code-head">${tabs}<button type="button" class="code-copy" aria-label="Copy code">Copy</button></div>${panes}</div>`;
}

/** Splits a page's markdown into sections (h1 intro, then every h2 and h3) and renders each. */
export function renderPage(page: DocsPage): { title: string; sections: Section[]; fields: Array<{ name: string; id: string; section: string }> } {
  const lines = page.markdown.replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const sections: Section[] = [];
  const fields: Array<{ name: string; id: string; section: string }> = [];
  const used = new Set<string>();
  const uniqueId = (base: string) => {
    let id = base || "section";
    for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
  let inFence = false;
  const chunks: Array<{ level: number; title: string; lines: string[] }> = [{ level: 1, title: page.title, lines: [] }];
  for (const line of lines) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const h = inFence ? null : /^(#{1,3})\s+(.*)$/.exec(line);
    if (h && h[1]!.length === 1) continue;
    if (h) chunks.push({ level: h[1]!.length, title: h[2]!.trim(), lines: [] });
    else chunks[chunks.length - 1]!.lines.push(line);
  }
  for (const chunk of chunks) {
    const id = chunk.level === 1 ? uniqueId("overview") : uniqueId(slugify(chunk.title));
    const section: Section = { id, level: chunk.level, title: chunk.title, html: [], code: [] };
    const ctx: RenderContext = { source: page.source, sectionId: () => id, onField: (name, fid) => fields.push({ name, id: fid, section: plainTitle(chunk.title) }) };
    section.html = renderBlocks(chunk.lines, ctx, (block, joinPrevious) => {
      if (joinPrevious && section.code.length) section.code[section.code.length - 1]!.push(block);
      else section.code.push([block]);
    });
    // The intro section always stays, even when empty: it carries the page's h1, which also marks where one page
    // ends and the next begins when docs.js joins them while scrolling.
    sections.push(section);
  }
  return { title: page.title, sections, fields };
}

// ---------------------------------------------------------------------------------------------------------------
// HTML

const plainTitle = (title: string) => title.replace(/`/g, "");

/**
 * The sidebar lists every page with all of its sections (CSS shows the current page's). docs.js loads neighboring
 * pages as the reader scrolls, so the whole reference reads as one document; the sidebar must already know every
 * page's sections to follow along. Links are full paths, so they work without JavaScript too.
 */
function navHtml(pages: DocsPage[], current: DocsPage, sectionsBySlug: Map<string, Section[]>): string {
  const groups = [...new Set(pages.map((p) => p.group))];
  return groups
    .map((group) => {
      const items = pages
        .filter((p) => p.group === group)
        .map((p) => {
          const active = p === current;
          const sections = sectionsBySlug.get(p.slug) ?? [];
          const href = (id: string) => `${pageUrl(p.slug)}#${id}`;
          const link = (s: Section) => `<a href="${href(s.id)}" data-page="${p.slug}" data-section="${s.id}">${inline(s.title, undefined)}</a>`;
          const tree = sections
            .filter((s) => s.level === 2)
            .map((s) => {
              const start = sections.indexOf(s);
              const end = sections.findIndex((x, i) => i > start && x.level <= 2);
              const kids = sections.slice(start + 1, end === -1 ? undefined : end).filter((x) => x.level === 3);
              const kidHtml = kids.length ? `<ul class="nav-sub-sub">${kids.map((k) => `<li>${link(k)}</li>`).join("")}</ul>` : "";
              return `<li>${link(s)}${kidHtml}</li>`;
            });
          const sub = tree.length ? `<ul class="nav-sub">${tree.join("")}</ul>` : "";
          return `<li class="${active ? "is-current" : ""}"><a class="nav-page" href="${pageUrl(p.slug)}" data-page="${p.slug}"${active ? ' aria-current="page"' : ""}>${escapeHtml(p.title)}</a>${sub}</li>`;
        })
        .join("");
      return `<div class="nav-group"><div class="nav-group-title">${escapeHtml(group)}</div><ul>${items}</ul></div>`;
    })
    .join("");
}

const PLATFORMS: Array<[string, string]> = [
  ["web", "Web"],
  ["apple", "Apple"],
  ["android", "Android"],
  ["flutter", "Flutter"],
  ["react-native", "React Native"],
];

function pageHtml(pages: DocsPage[], page: DocsPage, version: string, sectionsBySlug: Map<string, Section[]>): string {
  const sections = sectionsBySlug.get(page.slug) ?? [];
  const index = pages.indexOf(page);
  const prev = pages[index - 1];
  const next = pages[index + 1];
  const body = sections
    .map((s) => {
      const heading =
        s.level === 1
          ? `<h1>${inline(s.title, page.source)}</h1>`
          : `<h${s.level} class="section-title"><a class="anchor" href="#${s.id}" aria-label="Link to this section">#</a>${inline(s.title, page.source)}</h${s.level}>`;
      const code = s.code.length ? `<div class="section-code">${s.code.map(codeHtml).join("")}</div>` : "";
      return `<section class="section level-${s.level}${code ? "" : " no-code"}" id="${s.id}"><div class="section-prose">${heading}${s.html.join("")}</div>${code}</section>`;
    })
    .join("\n");
  const editUrl = page.source ? `${GITHUB}/edit/main/${page.source}` : `${GITHUB}/blob/main/tools/bba/docs-site.ts`;
  const url = `${SITE}${pageUrl(page.slug)}`;
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(page.title)} | Agimator Docs</title>
<meta name="description" content="${escapeHtml(page.description)}" />
<link rel="canonical" href="${url}" />
<link rel="alternate" type="text/markdown" href="${markdownUrl(page.slug)}" title="This page as Markdown" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<meta property="og:type" content="article" />
<meta property="og:site_name" content="Agimator Docs" />
<meta property="og:url" content="${url}" />
<meta property="og:title" content="${escapeHtml(page.title)} | Agimator Docs" />
<meta property="og:description" content="${escapeHtml(page.description)}" />
<meta property="og:image" content="https://www.agimator.com/api/og" />
<link rel="stylesheet" href="/docs/docs.css" />
<script>try{var t=localStorage.getItem("agimator-docs-theme");document.documentElement.dataset.theme=t||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.platform=localStorage.getItem("agimator-docs-platform")||"web"}catch(e){}</script>
</head>
<body>
<header class="topbar">
  <button type="button" class="menu-button" aria-label="Open navigation" aria-expanded="false">☰</button>
  <a class="brand" href="/docs"><img src="/favicon.svg" width="22" height="22" alt="" /><span>Agimator</span><span class="brand-docs">Docs</span></a>
  <button type="button" class="search-button" aria-label="Search the docs"><svg class="search-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="7" cy="7" r="4.75" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><span class="search-text">Search the docs</span><kbd>⌘K</kbd></button>
  <div class="topbar-right">
    <span class="version" title="Format version and package version">Format v0 · ${escapeHtml(version)}</span>
    <label class="platform-picker"><span class="visually-hidden">Platform for code examples</span><select aria-label="Platform for code examples">${PLATFORMS.map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
    <button type="button" class="theme-button" aria-label="Toggle dark mode">◐</button>
    <a class="topbar-link" href="${GITHUB}" target="_blank" rel="noreferrer">GitHub</a>
    <a class="studio-button" href="/studio/">Open Studio</a>
  </div>
</header>
<div class="layout">
  <nav class="sidebar" aria-label="Docs">${navHtml(pages, page, sectionsBySlug)}</nav>
  <main class="content">
  <article class="doc-page" data-slug="${page.slug}" data-url="${pageUrl(page.slug)}" data-title="${escapeHtml(page.title)} | Agimator Docs">
${body}
    <footer class="page-footer">
      <div class="page-links"><a href="${markdownUrl(page.slug)}">View as Markdown</a><a href="${editUrl}" target="_blank" rel="noreferrer">${page.source ? "Edit this page on GitHub" : "See how this page is generated"}</a></div>
      <div class="page-pager">${prev ? `<a class="pager prev" href="${pageUrl(prev.slug)}"><span>Previous</span>${escapeHtml(prev.title)}</a>` : "<span></span>"}${next ? `<a class="pager next" href="${pageUrl(next.slug)}"><span>Next</span>${escapeHtml(next.title)}</a>` : ""}</div>
    </footer>
  </article>
  </main>
</div>
<div class="search" hidden>
  <div class="search-panel" role="dialog" aria-modal="true" aria-label="Search the docs">
    <input class="search-input" type="search" placeholder="Search fields, tools, commands and pages" autocomplete="off" spellcheck="false" />
    <ul class="search-results" role="listbox"></ul>
    <div class="search-hint"><kbd>↑</kbd><kbd>↓</kbd> to move · <kbd>↵</kbd> to open · <kbd>esc</kbd> to close</div>
  </div>
</div>
<script src="/docs/docs.js" defer></script>
</body>
</html>
`;
}

function searchIndex(pages: DocsPage[]): SearchEntry[] {
  const entries: SearchEntry[] = [];
  for (const page of pages) {
    const { sections, fields } = renderPage(page);
    const base = pageUrl(page.slug);
    entries.push({ title: page.title, page: page.group, url: base, kind: "page" });
    for (const s of sections) {
      if (s.level === 1) continue;
      const kind = page.slug === "mcp" && s.level === 3 ? "tool" : page.slug === "commands" && s.level === 3 ? "command" : "section";
      entries.push({ title: plainTitle(s.title), page: page.title, url: `${base}#${s.id}`, kind });
    }
    for (const f of fields) entries.push({ title: f.name, page: f.section === page.title ? page.title : `${page.title} › ${f.section}`, url: `${base}#${f.id}`, kind: "field" });
  }
  return entries;
}

function llmsTxt(pages: DocsPage[]): string {
  return `# Agimator

> Agent-first declarative engine for interactive UI components, 2D animations and 3D scenes. One plain-JSON .agim file renders natively on the web (TypeScript), Apple platforms (Swift), Android (Kotlin), Flutter and React Native. Ships an MCP server (\`npx agimator mcp\`) for AI coding agents.

Every page of the docs is available as Markdown. Read Platform support before claiming a feature is missing.

${[...new Set(pages.map((p) => p.group))]
  .map((group) => `## ${group}\n\n${pages.filter((p) => p.group === group).map((p) => `- [${p.title}](${SITE}${markdownUrl(p.slug)}): ${p.description}`).join("\n")}`)
  .join("\n\n")}
`;
}

/** Every file of the docs site, keyed by its path under the site root. */
export function buildDocsSite(root: string): Map<string, string> {
  const pages = docsPages(root);
  const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;
  const files = new Map<string, string>();
  const sectionsBySlug = new Map(pages.map((page) => [page.slug, renderPage(page).sections]));
  for (const page of pages) {
    files.set(page.slug ? `docs/${page.slug}.html` : "docs/index.html", pageHtml(pages, page, version, sectionsBySlug));
    files.set(page.slug ? `docs/${page.slug}.md` : "docs/index.md", page.markdown.endsWith("\n") ? page.markdown : `${page.markdown}\n`);
  }
  files.set("docs/search.json", JSON.stringify(searchIndex(pages)));
  files.set("docs/docs.css", readFileSync(join(root, "site/docs/docs.css"), "utf8"));
  files.set("docs/docs.js", readFileSync(join(root, "site/docs/docs.js"), "utf8"));
  files.set("llms.txt", llmsTxt(pages));
  return files;
}

/** Internal links (/docs/...#anchor) that point at a page or anchor the site doesn't have. */
export function brokenLinks(files: Map<string, string>): string[] {
  const ids = new Map<string, Set<string>>();
  for (const [path, html] of files) {
    if (!path.endsWith(".html")) continue;
    const url = path === "docs/index.html" ? "/docs" : `/${path.replace(/\.html$/, "")}`;
    ids.set(url, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!)));
  }
  const broken: string[] = [];
  for (const [path, html] of files) {
    if (!path.endsWith(".html")) continue;
    const self = path === "docs/index.html" ? "/docs" : `/${path.replace(/\.html$/, "")}`;
    for (const m of html.matchAll(/href="([^"]+)"/g)) {
      const href = m[1]!.replace(/&amp;/g, "&");
      if (!href.startsWith("/docs") && !href.startsWith("#")) continue;
      if (href.endsWith(".md") || href.endsWith(".css") || href.endsWith(".js")) continue;
      const [target = "", hash] = href.startsWith("#") ? [self, href.slice(1)] : href.split("#");
      const page = ids.get(target);
      if (!page) broken.push(`${path}: ${href} (no page)`);
      else if (hash && !page.has(hash)) broken.push(`${path}: ${href} (no anchor)`);
    }
  }
  return [...new Set(broken)];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const out = resolve(root, process.argv[2] ?? "site/dist");
  const files = buildDocsSite(root);
  const broken = brokenLinks(files);
  if (broken.length) {
    console.error(`docs: ${broken.length} broken internal link(s):\n  ${broken.join("\n  ")}`);
    process.exit(1);
  }
  rmSync(join(out, "docs"), { recursive: true, force: true });
  for (const [path, content] of files) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), content);
  }
  // List every docs page in the sitemap the site build copied (it lists /docs once, as a placeholder).
  const sitemap = join(out, "sitemap.xml");
  if (existsSync(sitemap)) {
    const urls = docsPages(root)
      .map((p) => `  <url>\n    <loc>${SITE}${pageUrl(p.slug)}</loc>\n    <changefreq>weekly</changefreq>\n    <priority>${p.slug ? "0.7" : "0.8"}</priority>\n  </url>`)
      .join("\n");
    writeFileSync(sitemap, readFileSync(sitemap, "utf8").replace(/  <url>\s*<loc>https:\/\/agimator\.com\/docs<\/loc>[\s\S]*?<\/url>/, urls));
  }
  console.log(`docs: wrote ${[...files.keys()].filter((p) => p.endsWith(".html")).length} pages to ${join(out, "docs")}`);
}
