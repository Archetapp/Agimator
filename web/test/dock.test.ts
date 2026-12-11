import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { validateWidget, type AgentWidget, type JsonObject, type WorkspaceDocument } from "../../studio/core/index.js";
import {
  agentFollowUpdate,
  buildCreatePrompt,
  chatItems,
  formatChatContext,
  readPersistedView,
  resolveRestoredView,
  VIEW_STORAGE_KEY,
  type ChatItem,
  type Status,
} from "../../studio/app/store.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isProseCodeLang, MarkdownView, parseMarkdownBlocks } from "../../studio/app/markdown.js";
import { BrowserAgentSession, BrowserAuthStore, executeBrowserTool, maskApiKey } from "../../studio/app/browser-agent.js";
import { BrowserSandbox } from "../../studio/app/browser-sandbox.js";
import { agentBriefForDocument } from "../../tools/bba/agent-export.js";
import { AgentChat, formatDesignSystemSnapshot, formatUserTurnPrompt, sanitizeAttachments } from "../../tools/bba/agent-chat.js";
import { checkTheme } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("the dock folds streamed chat events and interactive widgets into rows", () => {
  const widget: AgentWidget = {
    type: "preview",
    doc: "depthButton",
    title: "Updated depthButton",
    highlights: ["Added loading state", "Tuned press spring"],
  };
  const events: Array<{ type: string } & Record<string, unknown>> = [
    { type: "user", text: "Add a loading state", context: "component depthButton" },
    { type: "text", delta: "I'll copy " },
    { type: "text", delta: "disabled." },
    { type: "tool", id: "t1", name: "run_command", input: { command: "component.addState", args: { doc: "depthButton", state: "loading" } } },
    { type: "tool", id: "t2", name: "render_frame", input: { doc: "depthButton", state: "loading" } },
    { type: "result", id: "t2", ok: true, text: "rendered", image: "AAAA" },
    { type: "result", id: "t1", ok: false, text: "Refused" },
    { type: "widget", id: "w1", widget },
    { type: "widget", id: "w1", widget }, // duplicate id ignored
    { type: "text", delta: "Done." },
    { type: "error", message: "429 rate limited" },
  ];
  const rows = events.reduce<ChatItem[]>((list, event) => chatItems(list, event), []);
  assert.deepEqual(rows.map((row) => row.kind), ["user", "assistant", "tool", "tool", "widget", "assistant", "error"]);
  assert.equal((rows[1] as { text: string }).text, "I'll copy disabled.");
  assert.equal((rows[2] as { status: string }).status, "error");
  assert.equal((rows[3] as { image?: string }).image, "AAAA");
  assert.equal((rows[4] as { kind: "widget"; widget: AgentWidget }).widget.type, "preview");
});

test("chatItems reconciles optimistic pending user messages without duplicating or reordering", () => {
  const initial: ChatItem[] = [
    { kind: "assistant", text: "Working on " },
    { kind: "user", text: "Steer now", context: "component orbi", steer: true, clientId: "c_1", pending: true },
  ];
  // An in-flight delta from the previous turn folds before the pending steer bubble
  const afterDelta = chatItems(initial, { type: "text", delta: "orbi." });
  assert.deepEqual(afterDelta.map((r) => r.kind), ["assistant", "user"]);
  assert.equal((afterDelta[0] as { text: string }).text, "Working on orbi.");

  // Server echo with matching clientId confirms in place without duplicating
  const afterConfirm = chatItems(afterDelta, {
    type: "user",
    text: "Steer now",
    context: "component orbi",
    steer: true,
    clientId: "c_1",
  });
  assert.equal(afterConfirm.length, 2);
  assert.equal((afterConfirm[1] as Extract<ChatItem, { kind: "user" }>).pending, undefined);

  // Subsequent delta starts a new assistant message after the confirmed user bubble
  const afterReply = chatItems(afterConfirm, { type: "text", delta: "Got it." });
  assert.deepEqual(afterReply.map((r) => r.kind), ["assistant", "user", "assistant"]);
  assert.equal((afterReply[2] as { text: string }).text, "Got it.");

  // Fallback reconciliation when an older server doesn't echo clientId
  const pendingNoId: ChatItem[] = [
    { kind: "user", text: "Try again", context: "component orbi", clientId: "c_2", pending: true },
  ];
  const reconciled = chatItems(pendingNoId, { type: "user", text: "Try again", context: "component orbi" });
  assert.equal(reconciled.length, 1);
  assert.equal((reconciled[0] as Extract<ChatItem, { kind: "user" }>).pending, undefined);
});

test("validateWidget accepts all 6 interactive widget types and rejects malformed payloads", () => {
  assert.equal(validateWidget({ type: "preview", doc: "depthButton", autoplay: true, highlights: ["Springy press"] }).widget?.type, "preview");
  assert.equal(
    validateWidget({
      type: "suggestions",
      title: "Next moves",
      items: [{ label: "Add pulse", command: "component.addState", args: { doc: "depthButton", state: "loading" } }],
    }).widget?.type,
    "suggestions",
  );
  assert.equal(
    validateWidget({
      type: "tweak",
      doc: "answerConfettiRed",
      controls: [
        { id: "c1", label: "Speed", kind: "slider", value: 1, min: 0.5, max: 2, param: "speed" },
        { id: "c2", label: "Feel", kind: "easing", value: "spring(0.82, 0.42)" },
      ],
    }).widget?.type,
    "tweak",
  );
  assert.equal(
    validateWidget({
      type: "compare",
      doc: "depthButton",
      variants: [
        { label: "Light", appearance: "light" },
        { label: "Dark", appearance: "dark" },
      ],
    }).widget?.type,
    "compare",
  );
  assert.equal(
    validateWidget({ type: "palette", tokens: ["shared.button.primaryBackground", "shared.accents.purple.base"] }).widget?.type,
    "palette",
  );
  assert.equal(
    validateWidget({
      type: "summary",
      title: "Built bounce card",
      changes: [{ kind: "added", label: "Created bounceCard" }],
      nextSteps: [{ label: "Check Dark", prompt: "Check in Dark" }],
    }).widget?.type,
    "summary",
  );
  const submittedFeedback = validateWidget({
    type: "feedback",
    title: "Add backdrop blur filter",
    summary: "Support frosted glass blur on 2.5D cards.",
    repo: "Archetapp/Agimator",
    area: "components",
    labels: ["roadmap", "components"],
    url: "https://github.com/Archetapp/Agimator/issues/42",
    via: "gh CLI",
  }).widget;
  assert.equal(submittedFeedback?.type, "feedback");
  if (submittedFeedback?.type === "feedback") {
    assert.equal(submittedFeedback.status, "submitted");
    assert.equal(submittedFeedback.issueNumber, 42);
    assert.equal(submittedFeedback.via, "gh CLI");
  }
  const blankDraftFeedback = validateWidget({ type: "feedback", status: "draft", area: "studio" }).widget;
  assert.equal(blankDraftFeedback?.type, "feedback");
  if (blankDraftFeedback?.type === "feedback") {
    assert.equal(blankDraftFeedback.status, "draft");
    assert.equal(blankDraftFeedback.title, "");
  }

  assert.ok(validateWidget({ type: "feedback", status: "submitted" }).error);
  assert.ok(validateWidget({ type: "feedback", title: "Bad url", url: "javascript:alert(1)" }).error);
  assert.ok(validateWidget({ type: "preview" }).error);
  assert.ok(validateWidget({ type: "suggestions", items: [] }).error);
  assert.ok(validateWidget({ type: "compare", doc: "depthButton", variants: [{ label: "Only one" }] }).error);
  assert.ok(validateWidget({ type: "unknown" }).error);
});

test("bba mcp exposes present_widget and validates interactive widget calls", async () => {
  const child = spawn(process.execPath, ["build/tools/bba/cli.js", "mcp"], {
    cwd: ROOT,
    env: { ...process.env, BBA_EDITOR_URL: "http://127.0.0.1:9", BBA_MCP_MODE: "files" },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const pending = new Map<number, (message: { result?: Record<string, unknown>; error?: unknown }) => void>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line) as { id: number; result?: Record<string, unknown>; error?: unknown };
    pending.get(message.id)?.(message);
  });
  let id = 0;
  const call = (method: string, params: unknown) =>
    new Promise<{ result?: Record<string, unknown>; error?: unknown }>((resolveCall) => {
      pending.set(++id, resolveCall);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  try {
    const tools = (await call("tools/list", {})).result!.tools as Array<{ name: string }>;
    assert.ok(tools.some((t) => t.name === "present_widget"));

    const okRes = (
      await call("tools/call", {
        name: "present_widget",
        arguments: {
          type: "suggestions",
          title: "Polish depthButton",
          items: [{ label: "Heavier press", prompt: "Make press heavier" }],
        },
      })
    ).result!;
    assert.notEqual(okRes.isError, true);
    assert.match((okRes.content as Array<{ text: string }>)[0]!.text, /Validated suggestions widget/);

    const badRes = (
      await call("tools/call", {
        name: "present_widget",
        arguments: { type: "preview" },
      })
    ).result!;
    assert.equal(badRes.isError, true);
    assert.match((badRes.content as Array<{ text: string }>)[0]!.text, /Invalid widget/);
  } finally {
    child.stdin.end();
    child.kill();
  }
});

test("studio server /api/export exports .agim, portable .agim.bundle, and Swift/TS/Kotlin code", async () => {
  const port = 4197;
  const server = spawn(process.execPath, ["build/tools/bba/studio-server.js"], {
    cwd: ROOT,
    env: { ...process.env, BBA_EDITOR_PORT: String(port) },
    stdio: ["ignore", "pipe", "ignore"],
  });
  await new Promise<void>((resolveReady) => {
    server.stdout.on("data", (chunk: Buffer) => {
      if (chunk.toString("utf8").includes("Agimator Studio")) resolveReady();
    });
  });
  try {
    const agimRes = await fetch(`http://127.0.0.1:${port}/api/export?format=agim&doc=depthButton`);
    assert.equal(agimRes.status, 200);
    assert.match(agimRes.headers.get("content-disposition") ?? "", /filename="depthButton\.agim"/);
    const agimJson = JSON.parse(await agimRes.text()) as { name?: string; component?: unknown };
    assert.equal(agimJson.name, "depthButton");
    assert.ok(agimJson.component);

    const bundleRes = await fetch(`http://127.0.0.1:${port}/api/export?format=bundle&doc=depthButton`);
    assert.equal(bundleRes.status, 200);
    assert.match(bundleRes.headers.get("content-disposition") ?? "", /filename="depthButton\.agim\.bundle"/);
    const bundle = JSON.parse(await bundleRes.text()) as { bbaBundle?: number; theme?: unknown; documents?: Record<string, unknown> };
    assert.equal(bundle.bbaBundle, 0);
    assert.ok(bundle.theme);
    assert.ok(bundle.documents?.depthButton);

    const swiftRes = await fetch(`http://127.0.0.1:${port}/api/export?format=swift&doc=depthButton`);
    assert.equal(swiftRes.status, 200);
    assert.match(swiftRes.headers.get("content-disposition") ?? "", /filename="DepthButton\.swift"/);
    assert.match(await swiftRes.text(), /DepthButton/);

    const agentAnimRes = await fetch(`http://127.0.0.1:${port}/api/export?format=agent&doc=cardConfetti`);
    assert.equal(agentAnimRes.status, 200);
    assert.match(agentAnimRes.headers.get("content-disposition") ?? "", /filename="cardConfetti\.agent\.md"/);
    const agentAnimMd = await agentAnimRes.text();
    assert.match(agentAnimMd, /# Agimator Agent Handoff: `cardConfetti`/);
    assert.match(agentAnimMd, /## Resolved Theme Tokens/);
    assert.match(agentAnimMd, /`token:brand\.rainbow\.red`/);
    assert.match(agentAnimMd, /CardConfetti\.player\(/);
    assert.match(agentAnimMd, /cardConfetti\.player\("burst"/);
    assert.match(agentAnimMd, /AnimatorScene\(player\)/);
    assert.match(agentAnimMd, /## Canonical `\.agim` Source/);

    const agentCompRes = await fetch(`http://127.0.0.1:${port}/api/export?format=agent&doc=depthButton`);
    assert.equal(agentCompRes.status, 200);
    assert.match(agentCompRes.headers.get("content-disposition") ?? "", /filename="depthButton\.agent\.md"/);
    const agentCompMd = await agentCompRes.text();
    assert.match(agentCompMd, /Interactive Component/);
    assert.match(agentCompMd, /## Interface & Overview/);
    assert.doesNotMatch(agentCompMd, /, doc: `/);
    assert.match(agentCompMd, /DepthButton\.makeView\(/);
    assert.match(agentCompMd, /depthButton\.create\(/);
    assert.match(agentCompMd, /DepthButton\.Content\(/);

    const agentWsRes = await fetch(`http://127.0.0.1:${port}/api/export?format=agent`);
    assert.equal(agentWsRes.status, 200);
    assert.match(agentWsRes.headers.get("content-disposition") ?? "", /filename="agimator\.agent\.md"/);
    const agentWsMd = await agentWsRes.text();
    assert.match(agentWsMd, /# Agimator Workspace Agent Handoff/);
    assert.match(agentWsMd, /`depthButton`/);
    assert.match(agentWsMd, /## Theme Tokens/);

    const missingRes = await fetch(`http://127.0.0.1:${port}/api/export?format=agim&doc=nopeDoesNotExist`);
    assert.equal(missingRes.status, 404);
    const missingAgentRes = await fetch(`http://127.0.0.1:${port}/api/export?format=agent&doc=nopeDoesNotExist`);
    assert.equal(missingAgentRes.status, 404);
  } finally {
    server.kill();
  }
});

test("agentBriefForDocument generates 3D scene handoff with Swift, Web, and Kotlin snippets", () => {
  const sourceText = readFileSync(join(ROOT, "fixtures/scene3d/hardcoverBook.bba.json"), "utf8");
  const raw = JSON.parse(sourceText) as JsonObject;
  const brief = agentBriefForDocument(
    { name: "hardcoverBook", kind: "animation", raw },
    { sourceText, sourcePath: "animations/hardcoverBook.agim", theme: null },
  );
  assert.match(brief, /# Agimator Agent Handoff: `hardcoverBook`/);
  assert.match(brief, /3D Scene \(scene3d\)/);
  assert.match(brief, /HardcoverBook\.makeController\(/);
  assert.match(brief, /hardcoverBookScene3D\.create\(/);
  assert.match(brief, /HardcoverBook\.Params\(/);
  assert.match(brief, /## Canonical `\.agim` Source/);
});

test("studio view persistence restores appearance, workspace area, selection, and falls back when a doc was removed", () => {
  const store = new Map<string, string>();
  store.set(
    VIEW_STORAGE_KEY,
    JSON.stringify({
      appearance: "dark",
      area: "animations",
      selection: { doc: "cardConfetti", part: null, node: "leaflets", state: null, timeline: "burst", track: null, key: null, cue: 0 },
      themeSection: "textStyles",
      dockOpen: true,
      rightTab: "agent",
      previewWidth: 390,
      loop: true,
    }),
  );
  const parsed = readPersistedView({ getItem: (k) => store.get(k) ?? null });
  assert.equal(parsed.appearance, "dark");
  // Legacy "animations" / "components" persisted views migrate cleanly to "library"
  assert.equal(parsed.area, "library");
  assert.equal(parsed.selection?.doc, "cardConfetti");
  assert.equal(parsed.selection?.node, "leaflets");
  assert.equal(parsed.themeSection, "textStyles");
  assert.equal(parsed.dockOpen, true);
  assert.equal(parsed.rightTab, "agent");
  assert.equal(parsed.previewWidth, 390);
  assert.equal(parsed.loop, true);

  const docs: Record<string, WorkspaceDocument> = {
    depthButton: { name: "depthButton", kind: "component", raw: { bba: 0, name: "depthButton", component: { parts: { face: { type: "rect" } }, states: { idle: {} } } } },
    cardConfetti: {
      name: "cardConfetti",
      kind: "animation",
      raw: { bba: 0, name: "cardConfetti", nodes: { leaflets: { type: "emitter" } }, timelines: { burst: { duration: 60, cues: [{ at: 0, emit: "popped" }] } } },
    },
  };

  const restored = resolveRestoredView(
    { area: "library", selection: parsed.selection!, scene3dStage: { mode: "pose", fromState: null, toState: null, action: null } },
    docs,
  );
  assert.equal(restored.area, "library");
  assert.equal(restored.selection.doc, "cardConfetti");
  assert.equal(restored.selection.node, "leaflets");
  assert.equal(restored.selection.timeline, "burst");
  assert.equal(restored.selection.cue, 0);

  // Deleted document falls back to the first doc in the library instead of crashing
  const fallback = resolveRestoredView(
    {
      area: "library",
      selection: { doc: "deletedAnim", part: null, node: null, state: null, timeline: null, track: null, key: null, cue: null },
      scene3dStage: { mode: "pose", fromState: null, toState: null, action: null },
    },
    docs,
  );
  assert.equal(fallback.area, "library");
  assert.equal(fallback.selection.doc, "cardConfetti");

  // Theme area stays on theme with empty selection
  const themeRestored = resolveRestoredView(
    {
      area: "theme",
      selection: { doc: null, part: null, node: null, state: null, timeline: null, track: null, key: null, cue: null },
      scene3dStage: { mode: "pose", fromState: null, toState: null, action: null },
    },
    docs,
  );
  assert.equal(themeRestored.area, "theme");
  assert.equal(themeRestored.selection.doc, null);
});

test("agentFollowUpdate focuses newly created components, component timelines, and animation keyframes live", () => {
  const docs: Record<string, WorkspaceDocument> = {
    starBadge: {
      name: "starBadge",
      kind: "component",
      raw: {
        bba: 0,
        name: "starBadge",
        component: {
          parts: { card: { type: "rect" } },
          states: { pressed: {} },
          timelines: { bounce: { duration: 30, tracks: [{ part: "card", field: "scale", keys: [[0, 1], [15, 1.15]] }] } },
        },
      },
    },
    coinDrop: {
      name: "coinDrop",
      kind: "animation",
      raw: {
        bba: 0,
        name: "coinDrop",
        timelines: { main: { duration: 40, tracks: [{ target: "coin", prop: "y", keys: [[0, 0], [22, 120]] }] } },
      },
    },
  };
  const emptySel = { doc: null, part: null, node: null, state: null, timeline: null, track: null, key: null, cue: null };
  const makeStatus = (command: string, args: Record<string, unknown>, label: string): Status => ({
    canUndo: false,
    canRedo: false,
    undoLabel: null,
    dirty: [],
    staged: { count: 1, documents: [String(args.doc ?? args.name ?? "")], changes: [{ id: 1, label, command, args: args as never, changed: [String(args.doc ?? args.name ?? "")] }], personEdited: [] },
  });

  // 1. Agent edits a component look on state "pressed"
  const compUpdate = agentFollowUpdate(
    { area: "theme", selection: emptySel, frame: 0, followAgent: true },
    docs,
    makeStatus("component.setLook", { doc: "starBadge", part: "card", state: "pressed", field: "opacity", value: 0.8 }, "Set card opacity"),
    ["starBadge"],
  );
  assert.equal(compUpdate.area, "library");
  assert.equal(compUpdate.selection?.doc, "starBadge");
  assert.equal(compUpdate.selection?.part, "card");
  assert.equal(compUpdate.selection?.state, "pressed");

  // 2. Agent edits a component timeline track -> focuses Library + inline timeline tab + key frame
  const compTlUpdate = agentFollowUpdate(
    { area: "library", selection: { ...emptySel, doc: "starBadge" }, frame: 0, followAgent: true },
    docs,
    makeStatus("component.setTrack", { doc: "starBadge", timeline: "bounce", track: 0, keys: [[0, 1], [15, 1.15]] }, "Edit bounce track"),
    ["starBadge"],
  );
  assert.equal(compTlUpdate.area, "library");
  assert.equal(compTlUpdate.componentBottomTab, "timeline");
  assert.equal(compTlUpdate.selection?.doc, "starBadge");
  assert.equal(compTlUpdate.selection?.timeline, "bounce");
  assert.equal(compTlUpdate.frame, 15);

  // 3. Agent moves a 2D animation keyframe -> focuses animation + scrubs to frame
  const animUpdate = agentFollowUpdate(
    { area: "library", selection: { ...emptySel, doc: "starBadge" }, frame: 0, followAgent: true },
    docs,
    makeStatus("key.move", { doc: "coinDrop", timeline: "main", track: 0, key: 1, at: 22 }, "Move key"),
    ["coinDrop"],
  );
  assert.equal(animUpdate.area, "library");
  assert.equal(animUpdate.selection?.doc, "coinDrop");
  assert.equal(animUpdate.frame, 22);

  // 4. When followAgent is false, still reports agentActivity without changing selection
  const unfollowed = agentFollowUpdate(
    { area: "library", selection: { ...emptySel, doc: "starBadge" }, frame: 5, followAgent: false },
    docs,
    makeStatus("key.move", { doc: "coinDrop", timeline: "main", track: 0, key: 1, at: 22 }, "Move key"),
    ["coinDrop"],
  );
  assert.equal(unfollowed.selection, undefined);
  assert.equal(unfollowed.agentActivity?.doc, "coinDrop");
});

test("chatItems preserves steer flag on live-steered user messages", () => {
  const rows = [
    { type: "user", text: "Make a book", context: "nothing selected" },
    { type: "user", text: "Also round the corners", context: "scene3d storyBook", steer: true },
  ].reduce<ChatItem[]>((list, event) => chatItems(list, event), []);
  assert.equal(rows.length, 2);
  assert.equal((rows[0] as Extract<ChatItem, { kind: "user" }>).steer, undefined);
  assert.equal((rows[1] as Extract<ChatItem, { kind: "user" }>).steer, true);
});

test("parseMarkdownBlocks parses GFM tables, fenced code, lists, task lists, blockquotes, headings, and rules", () => {
  const md = [
    "## Shadow Tuning",
    "",
    "| Setting | Before | After |",
    "|:---|:---:|---:|",
    "| Opacity | 0.30 | **0.50** |",
    "| Escaped | a\\|b | `1.45` |",
    "",
    "> Tip: add a lift moment.",
    "",
    "---",
    "",
    "1. First step",
    "2. Second step",
    "",
    "- [x] Curved pages",
    "- [ ] Cover art",
    "",
    "```json",
    '{"arch": 0.12}',
    "```",
  ].join("\n");
  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0]?.type, "heading");
  assert.equal(blocks[1]?.type, "table");
  if (blocks[1]?.type === "table") {
    assert.deepEqual(blocks[1].headers, ["Setting", "Before", "After"]);
    assert.deepEqual(blocks[1].aligns, ["left", "center", "right"]);
    assert.equal(blocks[1].rows.length, 2);
    assert.equal(blocks[1].rows[1]?.[1], "a|b");
  }
  assert.equal(blocks[2]?.type, "blockquote");
  assert.equal(blocks[3]?.type, "hr");
  assert.equal(blocks[4]?.type, "list");
  if (blocks[4]?.type === "list") assert.equal(blocks[4].ordered, true);
  assert.equal(blocks[5]?.type, "list");
  if (blocks[5]?.type === "list") {
    assert.equal(blocks[5].items[0]?.checked, true);
    assert.equal(blocks[5].items[1]?.checked, false);
  }
  assert.equal(blocks[6]?.type, "code");
  if (blocks[6]?.type === "code") {
    assert.equal(blocks[6].lang, "json");
    assert.equal(blocks[6].code, '{"arch": 0.12}');
  }
});

test("MarkdownView renders Copy buttons on fenced code blocks and wraps prose text fences", () => {
  assert.equal(isProseCodeLang("text"), true);
  assert.equal(isProseCodeLang("TEXT"), true);
  assert.equal(isProseCodeLang("markdown"), true);
  assert.equal(isProseCodeLang("json"), false);
  assert.equal(isProseCodeLang(""), false);

  const md = [
    "```text",
    "Upgrade component `orbi` with viscous edges.",
    "```",
    "",
    "```json",
    '{"arch": 0.12}',
    "```",
    "",
    "```",
    "plain unlabeled block",
    "```",
  ].join("\n");

  const html = renderToStaticMarkup(createElement(MarkdownView, { text: md, docNames: new Set<string>() }));
  assert.equal((html.match(/dock-md-copy-btn/g) ?? []).length, 3);
  assert.equal((html.match(/>Copy</g) ?? []).length, 3);
  assert.match(html, /class="dock-md-codeblock wrap"/);
  assert.match(html, /class="dock-md-codeblock"/);
  assert.match(html, /<span class="dock-md-codelang">text<\/span>/);
  assert.match(html, /<span class="dock-md-codelang">json<\/span>/);
});

test("validateWidget preserves explicit targetLabel on tweak controls", () => {
  const res = validateWidget({
    type: "tweak",
    doc: "answerField",
    controls: [
      {
        id: "tr_active",
        label: "Active lift spring",
        targetLabel: "transitions[0].easing · face.scale → 1.02",
        kind: "easing",
        value: "spring(0.85)",
        command: "component.setTransition",
        args: { index: 0 },
        valueArg: "easing",
      },
    ],
  });
  assert.equal(res.error, undefined);
  assert.equal(res.widget?.type, "tweak");
  if (res.widget?.type === "tweak") {
    assert.equal(res.widget.controls[0]?.targetLabel, "transitions[0].easing · face.scale → 1.02");
  }
});

test("detached workspace chat scope omits the open document and formats workspace-level prompts", () => {
  const docs: Record<string, WorkspaceDocument> = {
    trialReminder: {
      name: "trialReminder",
      kind: "component",
      raw: { agim: 0, name: "trialReminder", component: { parts: { card: { type: "rect" } }, states: { idle: {} } } },
    },
  };
  const baseState = {
    area: "library" as const,
    selection: { doc: "trialReminder", part: "card", node: null, state: "idle", timeline: null, track: null, key: null, cue: null },
    appearance: "light" as const,
    frame: 0,
    documents: docs,
    scene3dStage: { mode: "pose" as const, fromState: null, toState: null, action: null },
  };

  const attachedCtx = formatChatContext({ ...baseState, dock: { scope: "selection" } });
  assert.match(attachedCtx, /component trialReminder/);
  assert.match(attachedCtx, /part card/);
  assert.match(attachedCtx, /light appearance/);

  const detachedCtx = formatChatContext({ ...baseState, dock: { scope: "workspace" } });
  assert.doesNotMatch(detachedCtx, /trialReminder/);
  assert.match(detachedCtx, /new \/ workspace \(no document attached\)/);
  assert.match(detachedCtx, /light appearance/);

  const attachedTurn = formatUserTurnPrompt("Make it bounce", attachedCtx);
  assert.match(attachedTurn, /^\[Editor selection: component trialReminder/);

  const detachedTurn = formatUserTurnPrompt("Create a toast pill", detachedCtx);
  assert.match(detachedTurn, /^\[Workspace context: new \/ workspace \(no document attached\), light appearance — not tied to any open document\]/);

  const detachedSteer = formatUserTurnPrompt("Use green tokens", detachedCtx, true);
  assert.match(detachedSteer, /^\[Live user steering — incorporate this right away · Workspace context:/);
});

test("buildCreatePrompt formats clean creation prompts for components, 2D animations, and 3D scenes", () => {
  assert.equal(
    buildCreatePrompt({ kind: "component", description: "A springy toggle switch" }),
    "Create a new component: A springy toggle switch",
  );
  assert.equal(
    buildCreatePrompt({ kind: "component", name: "togglePill", description: "A springy toggle switch" }),
    'Create a new component named "togglePill": A springy toggle switch',
  );
  assert.equal(
    buildCreatePrompt({ kind: "animation", description: "Confetti burst with haptics" }),
    "Create a new 2D animation: Confetti burst with haptics",
  );
  assert.equal(
    buildCreatePrompt({ kind: "scene3d", name: "rewardCoin", description: "Spinning gold coin" }),
    'Create a new 3D scene named "rewardCoin": Spinning gold coin',
  );
});

test("palette widget validates prefilled presets, scales, and custom palette mode", () => {
  const res = validateWidget({
    type: "palette",
    title: "Pick a vibe",
    presets: [
      {
        label: "Brainblast Blue",
        description: "Crisp blue primary CTA",
        colors: [
          { role: "Primary", token: "token:shared.button.primaryBackground" },
          { role: "Surface", token: "shared.surfaces.card" },
          { role: "Custom Glow", light: "#ff6b6b", dark: "#ff8787" },
        ],
        radius: "token:radius.button",
        shadow: "token:shadow.depthButton",
        motion: "token:motion.press",
      },
    ],
    scales: {
      radii: ["token:radius.button", "radius.card"],
      motion: ["motion.press", "motion.chipPress"],
    },
    allowCustom: true,
    applyPrompt: "Style rewardBanner using",
  });
  assert.equal(res.error, undefined);
  assert.equal(res.widget?.type, "palette");
  if (res.widget?.type === "palette") {
    assert.equal(res.widget.presets?.length, 1);
    assert.equal(res.widget.presets?.[0]?.colors[0]?.token, "shared.button.primaryBackground");
    assert.equal(res.widget.presets?.[0]?.radius, "radius.button");
    assert.equal(res.widget.presets?.[0]?.shadow, "shadow.depthButton");
    assert.equal(res.widget.presets?.[0]?.motion, "motion.press");
    assert.deepEqual(res.widget.scales?.radii, ["radius.button", "radius.card"]);
    assert.equal(res.widget.allowCustom, true);
  }
  assert.equal(validateWidget({ type: "palette", allowCustom: true }).widget?.type, "palette");
  assert.ok(validateWidget({ type: "palette" }).error);
});

test("formatDesignSystemSnapshot exposes all 6 Brainblast design-system scales to the agent", () => {
  const theme = checkTheme(JSON.parse(readFileSync(join(ROOT, "theme/agimator.theme.json"), "utf8"))).theme!;
  const snap = formatDesignSystemSnapshot(theme);
  assert.match(snap, /Corner Radii \(12\):.*radius\.button=14pt/);
  assert.match(snap, /Spacing \(12\):.*space\.card=14pt/);
  assert.match(snap, /Shadows \(13\):.*shadow\.depthButton/);
  assert.match(snap, /Motion \(18\):.*motion\.press/);
  assert.match(snap, /token:shared\.button\.primaryBackground/);
});

test("chatItems folds user image attachments and sanitizeAttachments validates payloads", () => {
  const sampleDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const clean = sanitizeAttachments([
    { id: "att-1", name: "coin-ref.png", mimeType: "image/png", dataUrl: sampleDataUrl },
    { id: "bad", name: "evil.svg", mimeType: "image/svg+xml", dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" },
  ]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0]!.name, "coin-ref.png");

  const rows = chatItems([], {
    type: "user",
    text: "Match this coin style",
    context: "new / workspace (no document attached), light appearance",
    attachments: clean,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.kind, "user");
  if (rows[0]!.kind === "user") {
    assert.equal(rows[0]!.attachments?.length, 1);
    assert.equal(rows[0]!.attachments?.[0]?.name, "coin-ref.png");
  }
});

test("AgentChat persists multi-chat threads to disk across instances and supports create/select/delete", () => {
  const dir = mkdtempSync(join(tmpdir(), "agimator-threads-test-"));
  const storePath = join(dir, "threads.json");
  try {
    const chat1 = new AgentChat(ROOT, () => {}, "http://127.0.0.1:0", undefined, { storePath });
    const firstId = chat1.activeThreadId;
    assert.ok(firstId);
    // Record a widget on thread 1 so it becomes non-empty
    chat1.pushWidget({ type: "preview", doc: "depthButton", title: "Preview 1" });
    assert.equal(chat1.transcript.length, 1);

    // Create a second freeform workspace thread without wiping thread 1
    const created = chat1.createThread({ title: "Gold Coin Exploration", scope: "workspace" });
    const secondId = created.activeThreadId;
    assert.notEqual(secondId, firstId);
    assert.equal(created.scope, "workspace");
    assert.equal(created.transcript.length, 0);
    assert.equal(created.threads.threads.length, 2);

    // Reload from disk in a fresh AgentChat instance
    const chat2 = new AgentChat(ROOT, () => {}, "http://127.0.0.1:0", undefined, { storePath });
    assert.equal(chat2.activeThreadId, secondId);
    assert.equal(chat2.listThreads().threads.length, 2);

    // Switch back to thread 1 and verify transcript is intact
    const switched = chat2.selectThread(firstId);
    assert.ok(switched);
    assert.equal(switched.activeThreadId, firstId);
    assert.equal(switched.transcript.length, 1);

    // Delete thread 1 and verify it cleanly switches to thread 2
    const afterDelete = chat2.deleteThread(firstId);
    assert.equal(afterDelete.activeThreadId, secondId);
    assert.equal(afterDelete.threads.threads.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AgentChat.updateWidget updates a draft feedback widget in place and persists it", () => {
  const dir = mkdtempSync(join(tmpdir(), "agimator-feedback-widget-"));
  const storePath = join(dir, "threads.json");
  try {
    const chat = new AgentChat(ROOT, () => {}, "http://127.0.0.1:0", undefined, { storePath });
    const widgetId = chat.pushWidget({
      type: "feedback",
      status: "draft",
      title: "",
      area: "components",
    });
    const updated = chat.updateWidget(widgetId, {
      type: "feedback",
      status: "submitted",
      title: "Support blur filter",
      summary: "Need blur on cards.",
      area: "components",
      issueNumber: 99,
      url: "https://github.com/Archetapp/Agimator/issues/99",
      via: "gh CLI",
    });
    assert.equal(updated, true);

    const reloaded = new AgentChat(ROOT, () => {}, "http://127.0.0.1:0", undefined, { storePath });
    const entry = reloaded.transcript.find((ev) => ev.type === "widget" && ev.id === widgetId);
    assert.ok(entry && entry.type === "widget" && entry.widget.type === "feedback");
    assert.equal(entry.widget.status, "submitted");
    assert.equal(entry.widget.issueNumber, 99);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AgentChat.removeWidget dismisses a widget, emits widget-removed, and persists removal", () => {
  const dir = mkdtempSync(join(tmpdir(), "agimator-remove-widget-"));
  const storePath = join(dir, "threads.json");
  const emitted: Array<{ type: string; id?: string }> = [];
  try {
    const chat = new AgentChat(
      ROOT,
      (ev) => emitted.push(ev as { type: string; id?: string }),
      "http://127.0.0.1:0",
      undefined,
      { storePath },
    );
    const widgetId = chat.pushWidget({
      type: "feedback",
      status: "draft",
      title: "",
      area: "components",
    });
    assert.equal(chat.transcript.some((ev) => ev.type === "widget" && ev.id === widgetId), true);

    const removed = chat.removeWidget(widgetId);
    assert.equal(removed, true);
    assert.equal(chat.removeWidget(widgetId), false);
    assert.equal(chat.transcript.some((ev) => ev.type === "widget" && ev.id === widgetId), false);
    assert.ok(emitted.some((ev) => ev.type === "widget-removed" && ev.id === widgetId));

    const itemsAfterAdd = chatItems([], {
      type: "widget",
      id: widgetId,
      widget: { type: "feedback", status: "draft", title: "", area: "components" },
    });
    assert.equal(itemsAfterAdd.length, 1);
    const itemsAfterRemove = chatItems(itemsAfterAdd, { type: "widget-removed", id: widgetId });
    assert.equal(itemsAfterRemove.length, 0);

    const reloaded = new AgentChat(ROOT, () => {}, "http://127.0.0.1:0", undefined, { storePath });
    assert.equal(reloaded.transcript.some((ev) => ev.type === "widget" && ev.id === widgetId), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("submit_feature_request auto-presents a feedback widget to Studio and /api/feedback supports dryRun", async () => {
  const port = 4198;
  const dir = mkdtempSync(join(tmpdir(), "agimator-studio-feedback-"));
  const storePath = join(dir, "threads.json");
  const server = spawn(process.execPath, ["build/tools/bba/studio-server.js"], {
    cwd: ROOT,
    env: { ...process.env, BBA_EDITOR_PORT: String(port), BBA_THREADS_STORE: storePath },
    stdio: ["ignore", "pipe", "ignore"],
  });
  await new Promise<void>((resolveReady) => {
    server.stdout.on("data", (chunk: Buffer) => {
      if (chunk.toString("utf8").includes("Agimator Studio")) resolveReady();
    });
  });

  const mcp = spawn(process.execPath, ["build/tools/bba/cli.js", "mcp"], {
    cwd: ROOT,
    env: { ...process.env, BBA_EDITOR_URL: `http://127.0.0.1:${port}` },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const pending = new Map<number, (message: { result?: Record<string, unknown>; error?: unknown }) => void>();
  createInterface({ input: mcp.stdout }).on("line", (line) => {
    const message = JSON.parse(line) as { id: number; result?: Record<string, unknown>; error?: unknown };
    pending.get(message.id)?.(message);
  });
  let reqId = 0;
  const callMcp = (method: string, params: unknown) =>
    new Promise<{ result?: Record<string, unknown>; error?: unknown }>((resolveCall) => {
      pending.set(++reqId, resolveCall);
      mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: reqId, method, params })}\n`);
    });

  try {
    // 1. Call submit_feature_request (dryRun) over MCP while Studio is open -> pushes feedback widget into dock transcript
    const toolRes = (
      await callMcp("tools/call", {
        name: "submit_feature_request",
        arguments: {
          title: "Support blur filter",
          summary: "Add frosted backdrop blur to component rects.",
          area: "components",
          dryRun: true,
        },
      })
    ).result!;
    assert.notEqual(toolRes.isError, true);

    const chatSnap = (await (await fetch(`http://127.0.0.1:${port}/api/agent/chat`)).json()) as {
      transcript: Array<{ type: string; id?: string; widget?: { type: string; status?: string; title?: string; area?: string } }>;
    };
    const feedbackEvents = chatSnap.transcript.filter((e) => e.type === "widget" && e.widget?.type === "feedback");
    assert.ok(feedbackEvents.length >= 1, "expected feedback widget in Studio chat transcript");
    const lastFeedback = feedbackEvents.at(-1)!;
    assert.equal(lastFeedback.widget?.title, "Support blur filter");
    assert.equal(lastFeedback.widget?.status, "draft");
    assert.equal(lastFeedback.widget?.area, "components");

    // 1b. Dismiss the feedback widget via POST /api/agent/widget/remove
    const removeRes = await fetch(`http://127.0.0.1:${port}/api/agent/widget/remove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: lastFeedback.id }),
    });
    assert.equal(removeRes.status, 200);
    const removeJson = (await removeRes.json()) as { ok: boolean; removed: boolean };
    assert.equal(removeJson.ok, true);
    assert.equal(removeJson.removed, true);
    const afterRemoveSnap = (await (await fetch(`http://127.0.0.1:${port}/api/agent/chat`)).json()) as {
      transcript: Array<{ type: string; id?: string }>;
    };
    assert.equal(afterRemoveSnap.transcript.some((e) => e.type === "widget" && e.id === lastFeedback.id), false);

    // 2. Call POST /api/feedback directly with dryRun
    const apiRes = await fetch(`http://127.0.0.1:${port}/api/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Add SVG mask clipping",
        summary: "Clip component children against an arbitrary vector path.",
        area: "web",
        dryRun: true,
      }),
    });
    assert.equal(apiRes.status, 200);
    const apiJson = (await apiRes.json()) as { ok: boolean; widget: { type: string; status: string; title: string; url?: string } };
    assert.equal(apiJson.ok, true);
    assert.equal(apiJson.widget.type, "feedback");
    assert.equal(apiJson.widget.status, "draft");
    assert.equal(apiJson.widget.title, "Add SVG mask clipping");
    assert.match(apiJson.widget.url ?? "", /^https:\/\/github\.com\//);
  } finally {
    mcp.stdin.end();
    mcp.kill();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

function createMemoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

test("BrowserAuthStore persists BYOK keys, masks them, switches models, and falls back on removal", () => {
  const storage = createMemoryStorage();
  const auth = new BrowserAuthStore(storage);

  // Initially disconnected
  const empty = auth.snapshot();
  assert.equal(empty.available, false);
  assert.equal(empty.provider, null);
  assert.equal(empty.providers.providers.length, 3);
  assert.equal(maskApiKey("sk-ant-api03-1234567890abcd"), "sk-ant-…abcd");
  assert.equal(maskApiKey("short"), "••••••");

  // Save Claude key
  const afterClaude = auth.saveKey("claude", "sk-ant-api03-secret-key-9999");
  assert.equal(afterClaude.available, true);
  assert.equal(afterClaude.provider, "claude");
  assert.equal(afterClaude.method, "api_key");
  assert.equal(afterClaude.model, "claude-sonnet-4-6");
  const claudeStatus = afterClaude.providers.providers.find((p) => p.id === "claude")!;
  assert.equal(claudeStatus.connected, true);
  assert.equal(claudeStatus.apiKey.masked, "sk-ant-…9999");

  // Save Gemini key and switch model
  const afterGoogle = auth.saveKey("google", "AIzaSyExampleKey1234567890", "gemini-2.5-pro");
  assert.equal(afterGoogle.provider, "google");
  assert.equal(afterGoogle.model, "gemini-2.5-pro");

  // Reloading from the same storage restores both keys & active provider
  const reloaded = new BrowserAuthStore(storage);
  assert.equal(reloaded.activeCredentials()?.provider, "google");
  assert.equal(reloaded.activeCredentials()?.model, "gemini-2.5-pro");
  assert.equal(reloaded.activeCredentials()?.apiKey, "AIzaSyExampleKey1234567890");

  // Switching back to Claude works and persists
  const switched = reloaded.select("claude", { model: "claude-opus-4-6" });
  assert.equal(switched.provider, "claude");
  assert.equal(switched.model, "claude-opus-4-6");

  // Removing Claude falls back cleanly to Google (still configured)
  const afterRemoveClaude = reloaded.removeKey("claude");
  assert.equal(afterRemoveClaude.available, true);
  assert.equal(afterRemoveClaude.provider, "google");

  // Removing Google leaves no active provider
  const afterRemoveAll = reloaded.removeKey("google");
  assert.equal(afterRemoveAll.available, false);
  assert.equal(afterRemoveAll.provider, null);
});

test("BrowserSandbox applyPatch and runBatch validate, record undo history, and roll back atomically", () => {
  const sandbox = new BrowserSandbox();
  const initialDocs = sandbox.listDocuments();
  assert.ok(initialDocs.length > 0);
  const firstDoc = initialDocs[0]!;

  // Valid atomic batch updates doc and can be undone cleanly
  const batchOk = sandbox.runBatch([
    { command: "document.create", args: { name: "byokDemo", kind: "component", about: "Created in batch" } },
    { command: "component.addState", args: { doc: "byokDemo", state: "hovered" } },
  ]);
  assert.equal(batchOk.ok, true);
  if (batchOk.ok) {
    assert.ok(batchOk.documents.byokDemo);
    assert.equal(batchOk.status.canUndo, true);
  }
  assert.ok(sandbox.getDocument("byokDemo"));

  // Failing batch rolls back every earlier step in the batch
  const batchFail = sandbox.runBatch([
    { command: "document.create", args: { name: "shouldRollBack", kind: "component" } },
    { command: "nonexistent.command", args: {} },
  ]);
  assert.equal(batchFail.ok, false);
  assert.equal(sandbox.getDocument("shouldRollBack"), undefined);

  // applyPatch validates and updates document with undo support
  const patchedRaw = JSON.parse(JSON.stringify(firstDoc.raw)) as JsonObject;
  patchedRaw.doc = "Updated via BYOK patch";
  const patchRes = sandbox.applyPatch(firstDoc.name, patchedRaw, "BYOK patch");
  assert.equal(patchRes.ok, true);
  assert.equal(sandbox.getDocument(firstDoc.name)?.raw.doc, "Updated via BYOK patch");

  // Invalid patch is rejected without corrupting workspace
  const badPatch = sandbox.applyPatch(firstDoc.name, { bba: 999 } as JsonObject);
  assert.equal(badPatch.ok, false);
  assert.equal(sandbox.getDocument(firstDoc.name)?.raw.doc, "Updated via BYOK patch");
});

test("executeBrowserTool runs workspace inspection, editing, theme, and widget tools against BrowserSandbox", () => {
  const sandbox = new BrowserSandbox();
  let workspaceChanges = 0;
  let themeChanges = 0;
  const presentedWidgets: AgentWidget[] = [];
  const hooks = {
    onWorkspaceChange: () => {
      workspaceChanges += 1;
    },
    onThemeChange: () => {
      themeChanges += 1;
    },
    onWidget: (_id: string, widget: AgentWidget) => {
      presentedWidgets.push(widget);
    },
  };

  const listed = executeBrowserTool("list_documents", {}, sandbox, hooks);
  assert.equal(listed.ok, true);
  assert.ok(listed.text.length > 0);

  const firstDoc = sandbox.listDocuments()[0]!;
  const described = executeBrowserTool("describe", { doc: firstDoc.name }, sandbox, hooks);
  assert.equal(described.ok, true);
  assert.match(described.text, new RegExp(firstDoc.name));

  const validated = executeBrowserTool("validate", { doc: firstDoc.name }, sandbox, hooks);
  assert.equal(validated.ok, true);

  const created = executeBrowserTool(
    "run_command",
    { command: "document.create", args: { name: "browserCard", kind: "component" } },
    sandbox,
    hooks,
  );
  assert.equal(created.ok, true);
  assert.equal(workspaceChanges, 1);

  const themeRes = executeBrowserTool(
    "set_theme_token",
    { section: "radii", token: "radius.byokPill", value: { value: 24 } },
    sandbox,
    hooks,
  );
  assert.equal(themeRes.ok, true);
  assert.equal(themeChanges, 1);

  const widgetRes = executeBrowserTool(
    "present_widget",
    {
      widget: {
        type: "suggestions",
        title: "Polish browserCard",
        items: [{ label: "Add hover state", prompt: "Add a hover state" }],
      },
    },
    sandbox,
    hooks,
  );
  assert.equal(widgetRes.ok, true);
  assert.equal(presentedWidgets.length, 1);
  assert.equal(presentedWidgets[0]?.type, "suggestions");
});

test("BrowserAgentSession manages persisted threads and requires an API key before sending", async () => {
  const storage = createMemoryStorage();
  const session = new BrowserAgentSession(storage);
  const sandbox = new BrowserSandbox();

  // Sending without a key fails gracefully
  const noKeyRes = await session.send(
    { text: "Make it bounce", context: "component depthButton", clientId: "c1" },
    sandbox,
    { onWorkspaceChange: () => {}, onThemeChange: () => {}, onWidget: () => {} },
    () => {},
  );
  assert.equal(noKeyRes.ok, false);

  // Create, select, reset, and delete threads
  const firstId = session.snapshot().activeThreadId;
  const second = session.createThread({ title: "Button polish", scope: "workspace" });
  assert.equal(second.threads.length, 2);
  assert.equal(second.scope, "workspace");
  assert.notEqual(second.activeThreadId, firstId);

  const backToFirst = session.selectThread(firstId);
  assert.equal(backToFirst.activeThreadId, firstId);

  const afterDelete = session.deleteThread(second.activeThreadId);
  assert.equal(afterDelete.threads.length, 1);

  // Reloading from storage restores the active thread
  const reloaded = new BrowserAgentSession(storage);
  assert.equal(reloaded.snapshot().activeThreadId, firstId);
});
