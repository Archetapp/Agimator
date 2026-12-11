import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, watch, type FSWatcher } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDocument, checkTheme } from "../../web/src/index.js";
import { AgentSession, CommandError, History, createRegistry, validateWidget, type Json, type JsonObject, type StagedSummary, type WorkspaceDocument } from "../../studio/core/index.js";
import { documentPath, loadWorkspace, resolveWorkspaceRoot, saveDocuments, saveTheme } from "../../studio/core/files.js";
import { agentBriefForDocument, agentBriefForWorkspace } from "./agent-export.js";
import { kotlinComponentSource } from "./codegen-kotlin-component.js";
import { kotlinScene3DSource } from "./codegen-kotlin-scene3d.js";
import { kotlinSource } from "./codegen-kotlin.js";
import { swiftComponentSource } from "./codegen-swift-component.js";
import { swiftScene3DSource } from "./codegen-swift-scene3d.js";
import { swiftSource } from "./codegen-swift.js";
import { typescriptComponentSource } from "./codegen-ts-component.js";
import { typescriptScene3DSource } from "./codegen-ts-scene3d.js";
import { typescriptSource } from "./codegen-ts.js";
import { reactWrapperSource } from "./codegen-react.js";
import { vueWrapperSource } from "./codegen-vue.js";
import { swiftUIWrapperSource } from "./codegen-swiftui.js";
import { formatDocumentText } from "./format.js";
import { AgentChat, sanitizeAttachments, type ChatAttachment } from "./agent-chat.js";
import { captureLiveApp, discoverHostDevices, LiveClientRegistry, type LiveCaptureReport } from "./live-app.js";
import { isProviderId, type AuthMethod } from "./provider-auth.js";
import {
  checkForUpdate,
  detectInstallMode,
  formatUpdateNotice,
  performSelfUpgrade,
  readInstalledVersion,
  respawnSpecFor,
  type UpdateInfo,
} from "./update-check.js";
import { createMcpHttpController } from "./mcp-http.js";
import { submitFeedbackReport } from "./mcp-tools.js";

/**
 * The editor's local server. It owns the workspace and its history: the
 * editor (and, from step 3, agents) change documents only by running
 * commands here. It serves the React editor, streams workspace changes to
 * open editors at `/api/events`, and keeps the Phase 4 live link: DEBUG app
 * builds subscribe to `/live` and hot-swap every changed document.
 * Listens on 127.0.0.1 only.
 */

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const ROOT = resolveWorkspaceRoot(PACKAGE_ROOT);
const CLI = join(PACKAGE_ROOT, "build/tools/bba/cli.js");
const PORT = Number(process.env.BBA_EDITOR_PORT ?? 4142);
const SERVER_BOOT_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const PACKAGE_VERSION = readInstalledVersion(PACKAGE_ROOT);
const INSTALL_MODE = detectInstallMode(PACKAGE_ROOT);
const DEV_RELOAD = process.env.AGIMATOR_DEV_RELOAD === "1";
let upgrading = false;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

const registry = createRegistry();
const workspace = loadWorkspace(ROOT);
const history = new History();
const agent = new AgentSession();
const saved = new Map<string, string>(workspace.names().map((name) => [name, JSON.stringify(workspace.get(name)!.raw)]));
let savedTheme = workspace.theme ? JSON.stringify(workspace.theme) : null;
const themeUndo: Array<{ label: string; before: JsonObject; after: JsonObject }> = [];
const themeRedo: Array<{ label: string; before: JsonObject; after: JsonObject }> = [];
const editors = new Set<ServerResponse>();
const liveClients = new LiveClientRegistry((clients) => {
  event(editors, "live", { listeners: clients.length, clients });
});
let latestUpdate: UpdateInfo | null = null;
const chat = new AgentChat(
  ROOT,
  (payload) => event(editors, "chat", payload),
  `http://127.0.0.1:${PORT}`,
  (providers) => event(editors, "providers", { ...chat.availability(), providers }),
  {
    ...(process.env.BBA_THREADS_STORE ? { storePath: process.env.BBA_THREADS_STORE } : {}),
    onThreadsChange: (threads) => event(editors, "threads", threads),
  },
);

const mcpHttp = createMcpHttpController({
  root: ROOT,
  path: "/mcp",
  ...(process.env.AGIMATOR_MCP_TOKEN ? { token: process.env.AGIMATOR_MCP_TOKEN } : {}),
  ...(process.env.AGIMATOR_MCP_CORS_ORIGIN ? { corsOrigin: process.env.AGIMATOR_MCP_CORS_ORIGIN } : {}),
});

function allowedCorsOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  if (origin === "https://agimator.com" || origin === "https://www.agimator.com") return origin;
  if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) return origin;
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return origin;
  return null;
}

function applyCorsHeaders(request: IncomingMessage, response: ServerResponse): void {
  const origin = allowedCorsOrigin(request.headers.origin);
  if (!origin) return;
  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Vary", "Origin");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Allow-Private-Network", "true");
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": TYPES[".json"]!, "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function event(targets: Set<ServerResponse>, name: string, payload: unknown): void {
  const message = `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const target of targets) target.write(message);
}

/** Names whose current content differs from the files on disk. */
function dirty(): string[] {
  const names = new Set([...saved.keys(), ...workspace.names()]);
  const list = [...names].filter((name) => {
    const current = workspace.get(name);
    return !current || saved.get(name) !== JSON.stringify(current.raw);
  }).sort();
  if (workspace.theme && savedTheme !== JSON.stringify(workspace.theme)) list.push("theme");
  return list;
}

function status(): { canUndo: boolean; canRedo: boolean; undoLabel: string | null; dirty: string[]; staged: StagedSummary } {
  const canUndo = history.canUndo || themeUndo.length > 0;
  const canRedo = history.canRedo || themeRedo.length > 0;
  const undoLabel = themeUndo.at(-1)?.label ?? history.undoLabel ?? null;
  return { canUndo, canRedo, undoLabel, dirty: dirty(), staged: agent.summary() };
}

/** Tells every open editor what changed, and sends changed documents to listening devices. */
function changed(names: string[], source: string): Record<string, WorkspaceDocument | null> {
  const documents: Record<string, WorkspaceDocument | null> = {};
  for (const name of names) documents[name] = workspace.get(name) ?? null;
  event(editors, "workspace", { source, documents, ...status() });
  for (const document of Object.values(documents)) {
    if (document) liveClients.broadcast("document", { name: document.name, text: formatDocumentText(JSON.stringify(document.raw)), saved: false });
  }
  return documents;
}

function snapshot(): unknown {
  return {
    version: PACKAGE_VERSION,
    bootId: SERVER_BOOT_ID,
    installMode: INSTALL_MODE,
    devReload: DEV_RELOAD,
    documents: workspace.names().map((name) => workspace.get(name)),
    theme: workspace.theme,
    commands: registry.list().map(({ run: _run, ...spec }) => spec),
    ...(latestUpdate?.updateAvailable ? { update: latestUpdate } : {}),
    ...status(),
  };
}

/** Runs a command for the editor (undoable at once) or for an agent (staged until someone applies it). */
function run(body: string, source: "editor" | "agent"): { status: number; body: unknown } {
  let request: { command?: string; args?: Record<string, Json> };
  try {
    request = JSON.parse(body) as typeof request;
  } catch {
    return { status: 400, body: { error: "Not JSON" } };
  }
  try {
    const command = String(request.command);
    const args = request.args ?? {};
    const outcome = source === "agent" ? agent.run(registry, workspace, command, args) : registry.run(workspace, history, command, args);
    if (source === "editor" && outcome.changed.length > 0 && history.last) agent.notePerson(command, args, outcome.changed, history.last.before);
    const documents = changed(outcome.changed, source);
    return { status: 200, body: { ...outcome, documents, ...status() } };
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return { status: 422, body: { error: error.message, issues: error.issues } };
  }
}

function runBatchEndpoint(body: string): { status: number; body: unknown } {
  let request: { steps?: Array<{ command: string; args?: Record<string, Json> }> };
  try {
    request = JSON.parse(body) as typeof request;
  } catch {
    return { status: 400, body: { error: "Not JSON" } };
  }
  if (!Array.isArray(request.steps)) return { status: 400, body: { error: "steps must be an array" } };
  try {
    const outcome = agent.runBatch(registry, workspace, request.steps);
    const documents = changed(outcome.changed, "agent");
    return { status: 200, body: { ...outcome, documents, ...status() } };
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return { status: 422, body: { error: error.message, issues: error.issues } };
  }
}

function save(): { status: number; body: unknown } {
  const allDirty = dirty();
  const docNames = allDirty.filter((n) => n !== "theme");
  const paths = saveDocuments(workspace, ROOT, docNames);
  if (allDirty.includes("theme")) {
    const themePath = saveTheme(workspace, ROOT);
    if (themePath) {
      paths.push(themePath);
      savedTheme = workspace.theme ? JSON.stringify(workspace.theme) : null;
    }
  }
  for (const name of docNames) {
    const document = workspace.get(name);
    if (document) saved.set(name, JSON.stringify(document.raw));
    else saved.delete(name);
  }
  const output: string[] = [];
  for (const step of ["codegen", "build"]) {
    try {
      output.push(execFileSync(process.execPath, [CLI, step], { cwd: ROOT, encoding: "utf8" }).trim().split("\n").pop() ?? "");
    } catch (error) {
      output.push(`${step} failed: ${(error as Error).message}`);
    }
  }
  for (const name of docNames) {
    const document = workspace.get(name);
    if (document) liveClients.broadcast("document", { name, text: formatDocumentText(JSON.stringify(document.raw)), saved: true });
  }
  event(editors, "workspace", { source: "save", documents: {}, theme: workspace.theme, ...status() });
  return { status: 200, body: { saved: paths.map((path) => path.slice(ROOT.length + 1)), output, theme: workspace.theme, ...status() } };
}

function stream(request: IncomingMessage, response: ServerResponse, targets: Set<ServerResponse>, hello: unknown): void {
  response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
  response.write(`event: hello\ndata: ${JSON.stringify(hello)}\n\n`);
  targets.add(response);
  request.on("close", () => targets.delete(response));
}

function serveStatic(path: string, response: ServerResponse): void {
  const relative = path === "/" ? "studio/app/index.html" : path.slice(1);
  const file = normalize(join(PACKAGE_ROOT, relative));
  const allowed = ["studio/app", "preview/stages"].some((folder) => file.startsWith(join(PACKAGE_ROOT, folder)));
  if (!allowed || !existsSync(file)) {
    response.writeHead(404).end("Not found");
    return;
  }
  response.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
  response.end(readFileSync(file));
}

function exportContent(url: URL): { status: number; filename?: string; contentType: string; body: string } {
  const format = (url.searchParams.get("format") ?? "agim").toLowerCase();
  const docName = url.searchParams.get("doc");
  const pkgVersion = (() => {
    try {
      return String((JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")) as { version?: string }).version ?? "0.1.0");
    } catch {
      return "0.1.0";
    }
  })();

  if (format === "agent") {
    if (docName) {
      const document = workspace.get(docName);
      if (!document) return { status: 404, contentType: TYPES[".json"]!, body: JSON.stringify({ error: `No document named "${docName}"` }) };
      const sourceText = formatDocumentText(JSON.stringify(document.raw));
      const sourcePath = documentPath(ROOT, document).slice(ROOT.length + 1);
      return {
        status: 200,
        filename: `${document.name}.agent.md`,
        contentType: "text/markdown; charset=utf-8",
        body: agentBriefForDocument(document, { sourceText, sourcePath, theme: workspace.theme }),
      };
    }
    return {
      status: 200,
      filename: "agimator.agent.md",
      contentType: "text/markdown; charset=utf-8",
      body: agentBriefForWorkspace(workspace, { version: pkgVersion }),
    };
  }

  if (format === "bundle") {
    if (docName) {
      const document = workspace.get(docName);
      if (!document) return { status: 404, contentType: TYPES[".json"]!, body: JSON.stringify({ error: `No document named "${docName}"` }) };
      const bundle = { bbaBundle: 0, version: pkgVersion, theme: workspace.theme, documents: { [document.name]: document.raw } };
      return {
        status: 200,
        filename: `${document.name}.agim.bundle`,
        contentType: "application/vnd.agimator+json; charset=utf-8",
        body: `${JSON.stringify(bundle, null, 2)}\n`,
      };
    }
    const documents = Object.fromEntries(workspace.names().map((name) => [name, workspace.get(name)!.raw]));
    const bundle = { bbaBundle: 0, version: pkgVersion, theme: workspace.theme, documents };
    return {
      status: 200,
      filename: "agimator.agim.bundle",
      contentType: "application/vnd.agimator+json; charset=utf-8",
      body: `${JSON.stringify(bundle)}\n`,
    };
  }

  if (!docName) return { status: 400, contentType: TYPES[".json"]!, body: JSON.stringify({ error: 'Query param "doc" is required' }) };
  const document = workspace.get(docName);
  if (!document) return { status: 404, contentType: TYPES[".json"]!, body: JSON.stringify({ error: `No document named "${docName}"` }) };
  const sourceText = formatDocumentText(JSON.stringify(document.raw));

  if (format === "agim" || format === "json") {
    return {
      status: 200,
      filename: `${document.name}.agim`,
      contentType: "application/vnd.agimator+json; charset=utf-8",
      body: sourceText,
    };
  }

  if (format === "swift" || format === "swiftui" || format === "typescript" || format === "react" || format === "vue" || format === "kotlin") {
    const checked = checkDocument(document.raw);
    if (!checked.doc) {
      return { status: 422, contentType: TYPES[".json"]!, body: JSON.stringify({ error: `Document "${document.name}" has validation issues` }) };
    }
    const doc = checked.doc;
    const src = `${document.kind === "component" ? "components" : "animations"}/${document.name}.agim`;
    const pascal = document.name.replace(/(^|[-_])([a-zA-Z0-9])/g, (_, __, ch: string) => ch.toUpperCase());
    if (format === "react") {
      return { status: 200, filename: `${pascal}.tsx`, contentType: "text/plain; charset=utf-8", body: reactWrapperSource(doc, src, sourceText) };
    }
    if (format === "vue") {
      return { status: 200, filename: `${pascal}.vue`, contentType: "text/plain; charset=utf-8", body: vueWrapperSource(doc, src, sourceText) };
    }
    if (format === "swiftui") {
      return { status: 200, filename: `${pascal}View.swift`, contentType: "text/plain; charset=utf-8", body: swiftUIWrapperSource(doc, src, sourceText) };
    }
    if (format === "swift") {
      const code = doc.scene3d ? swiftScene3DSource(doc, src, { standalone: true }) : doc.component ? swiftComponentSource(doc, src, sourceText) : swiftSource(doc, src, sourceText);
      return { status: 200, filename: `${pascal}.swift`, contentType: "text/plain; charset=utf-8", body: code };
    }
    if (format === "typescript") {
      const code = doc.scene3d ? typescriptScene3DSource(doc, src) : doc.component ? typescriptComponentSource(doc, src, sourceText) : typescriptSource(doc, src, sourceText);
      return { status: 200, filename: `${document.name}.ts`, contentType: "text/plain; charset=utf-8", body: code };
    }
    const code = doc.scene3d ? kotlinScene3DSource(doc, src) : doc.component ? kotlinComponentSource(doc, src, sourceText) : kotlinSource(doc, src, sourceText);
    return { status: 200, filename: `${pascal}.kt`, contentType: "text/plain; charset=utf-8", body: code };
  }

  return { status: 400, contentType: TYPES[".json"]!, body: JSON.stringify({ error: `Unknown export format "${format}". Use agim, agent, bundle, swift, swiftui, typescript, react, vue, or kotlin.` }) };
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? "/", "http://localhost");
  const path = url.pathname;
  if (path === "/mcp") {
    await mcpHttp.handle(request, response);
    return;
  }
  applyCorsHeaders(request, response);
  const method = request.method ?? "GET";
  if (method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }
  if (path === "/live" && method === "GET") {
    liveClients.add(request, response, { animations: workspace.names() });
    return;
  }
  if (path === "/api/events" && method === "GET") {
    return stream(request, response, editors, {
      ...status(),
      version: PACKAGE_VERSION,
      bootId: SERVER_BOOT_ID,
      installMode: INSTALL_MODE,
      devReload: DEV_RELOAD,
    });
  }
  if (path === "/api/update/check" && method === "POST") {
    const info = await checkForUpdate(PACKAGE_ROOT, { force: true, timeoutMs: 6000 });
    if (info) {
      latestUpdate = info;
      if (info.updateAvailable) event(editors, "update", info);
    }
    return send(response, 200, { version: PACKAGE_VERSION, installMode: INSTALL_MODE, update: info });
  }
  if (path === "/api/update/apply" && method === "POST") {
    let body: { force?: boolean } = {};
    try {
      const raw = await readBody(request);
      if (raw.trim()) body = JSON.parse(raw) as typeof body;
    } catch {
      return send(response, 400, { error: "Not JSON" });
    }
    const unsaved = dirty();
    if (unsaved.length > 0 && !body.force) {
      return send(response, 409, {
        ok: false,
        error: "Save unsaved changes before updating the bridge",
        dirty: unsaved,
      });
    }
    if (upgrading) {
      return send(response, 409, { ok: false, error: "An update is already in progress" });
    }
    upgrading = true;
    const result = await performSelfUpgrade(PACKAGE_ROOT);
    if (!result.ok) {
      upgrading = false;
      return send(response, 500, {
        ok: false,
        mode: result.mode,
        command: result.command,
        error: result.error ?? "Update failed",
      });
    }
    if (DEV_RELOAD && result.mode === "repo") {
      upgrading = false;
      event(editors, "reload", { file: "main.js", cssOnly: false, ts: Date.now() });
      return send(response, 200, {
        ok: true,
        restarting: false,
        rebuilt: true,
        mode: result.mode,
        command: result.command,
        from: PACKAGE_VERSION,
        to: readInstalledVersion(PACKAGE_ROOT),
      });
    }
    const spec = respawnSpecFor(result.mode, PACKAGE_ROOT, ROOT, PORT);
    const nextVersion = latestUpdate?.latest ?? readInstalledVersion(PACKAGE_ROOT);
    send(response, 200, {
      ok: true,
      restarting: true,
      mode: result.mode,
      command: result.command,
      from: PACKAGE_VERSION,
      to: nextVersion,
    });
    setTimeout(() => {
      for (const client of editors) {
        try {
          client.end();
        } catch {
          // ignore closed SSE clients
        }
      }
      server.close(() => {
        const child = spawn(spec.command, spec.args, {
          cwd: spec.cwd,
          detached: true,
          stdio: "inherit",
          env: { ...process.env, AGIMATOR_ROOT: ROOT, BBA_EDITOR_PORT: String(PORT) },
        });
        child.unref();
        process.exit(0);
      });
      // Safety exit in case keep-alive sockets linger
      setTimeout(() => process.exit(0), 2000).unref();
    }, 120);
    return;
  }
  if (path === "/api/live/status" && method === "GET") {
    const clients = liveClients.list();
    if (url.searchParams.get("discover") === "1") {
      const { simulators, android } = await discoverHostDevices();
      return send(response, 200, { listeners: clients.length, clients, simulators, android });
    }
    return send(response, 200, { listeners: clients.length, clients });
  }
  if (path === "/api/live/apps" && method === "GET") {
    const clients = liveClients.list();
    const { simulators, android } = await discoverHostDevices();
    return send(response, 200, { listeners: clients.length, clients, simulators, android });
  }
  if (path === "/api/live/report" && method === "POST") {
    let report: LiveCaptureReport;
    try {
      report = JSON.parse(await readBody(request)) as LiveCaptureReport;
    } catch {
      return send(response, 400, { error: "Not JSON" });
    }
    if (!report || typeof report.requestId !== "string" || !report.requestId) {
      return send(response, 400, { error: "requestId is required" });
    }
    const matched = liveClients.resolveReport(report);
    return send(response, matched ? 200 : 404, { ok: matched });
  }
  if (path === "/api/live/capture" && method === "POST") {
    let body: { target?: string; doc?: string; maxWidth?: number; includeHierarchy?: boolean; timeoutMs?: number } = {};
    try {
      const raw = await readBody(request);
      if (raw.trim()) body = JSON.parse(raw) as typeof body;
    } catch {
      return send(response, 400, { error: "Not JSON" });
    }
    const result = await captureLiveApp(liveClients, {
      ...(typeof body.target === "string" && body.target.trim() ? { target: body.target.trim() } : {}),
      ...(typeof body.doc === "string" && body.doc.trim() ? { doc: body.doc.trim() } : {}),
      ...(typeof body.maxWidth === "number" ? { maxWidth: body.maxWidth } : {}),
      ...(typeof body.includeHierarchy === "boolean" ? { includeHierarchy: body.includeHierarchy } : {}),
      ...(typeof body.timeoutMs === "number" ? { timeoutMs: body.timeoutMs } : {}),
    });
    return send(response, result.ok ? 200 : 404, result);
  }
  if (path === "/api/workspace" && method === "GET") return send(response, 200, snapshot());
  if (path === "/api/export" && method === "GET") {
    const exported = exportContent(url);
    const headers: Record<string, string> = { "Content-Type": exported.contentType, "Cache-Control": "no-store" };
    if (exported.filename) headers["Content-Disposition"] = `attachment; filename="${exported.filename}"`;
    response.writeHead(exported.status, headers);
    response.end(exported.body);
    return;
  }
  if (path === "/api/run" && method === "POST") {
    const result = run(await readBody(request), "editor");
    return send(response, result.status, result.body);
  }
  if (path === "/api/agent/run" && method === "POST") {
    const result = run(await readBody(request), "agent");
    return send(response, result.status, result.body);
  }
  if (path === "/api/agent/run-batch" && method === "POST") {
    const result = runBatchEndpoint(await readBody(request));
    return send(response, result.status, result.body);
  }
  if (path === "/api/agent/staged" && method === "GET") return send(response, 200, agent.summary());
  if (path === "/api/agent/chat" && method === "GET") {
    const { availability, providers } = await chat.refreshAvailability(false);
    const { activeThreadId, threads } = chat.listThreads();
    return send(response, 200, {
      ...availability,
      providers,
      busy: chat.busy,
      transcript: chat.transcript,
      activeThreadId,
      scope: chat.activeScope,
      threads,
    });
  }
  if (path === "/api/agent/threads" && method === "GET") {
    return send(response, 200, chat.listThreads());
  }
  if (path === "/api/agent/threads" && method === "POST") {
    const body = JSON.parse((await readBody(request)) || "{}") as { title?: string; scope?: "selection" | "workspace" };
    const created = chat.createThread({
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(body.scope === "workspace" || body.scope === "selection" ? { scope: body.scope } : {}),
    });
    return send(response, 200, {
      activeThreadId: created.activeThreadId,
      scope: created.scope,
      transcript: created.transcript,
      threads: created.threads.threads,
      busy: chat.busy,
    });
  }
  if (path === "/api/agent/threads/select" && method === "POST") {
    const body = JSON.parse((await readBody(request)) || "{}") as { id?: string };
    if (!body.id) return send(response, 400, { error: "Thread id is required" });
    const selected = chat.selectThread(body.id);
    if (!selected) return send(response, 404, { error: "Thread not found" });
    return send(response, 200, {
      activeThreadId: selected.activeThreadId,
      scope: selected.scope,
      transcript: selected.transcript,
      threads: selected.threads.threads,
      busy: chat.busy,
    });
  }
  if (path === "/api/agent/threads/delete" && method === "POST") {
    const body = JSON.parse((await readBody(request)) || "{}") as { id?: string };
    if (!body.id) return send(response, 400, { error: "Thread id is required" });
    const next = chat.deleteThread(body.id);
    return send(response, 200, {
      activeThreadId: next.activeThreadId,
      scope: next.scope,
      transcript: next.transcript,
      threads: next.threads.threads,
      busy: chat.busy,
    });
  }
  if (path === "/api/agent/providers" && method === "GET") {
    const force = new URL(request.url ?? "/", "http://localhost").searchParams.get("refresh") === "1";
    const { availability, providers } = await chat.refreshAvailability(force);
    return send(response, 200, { ...availability, providers });
  }
  if (path === "/api/agent/providers/select" && method === "POST") {
    const body = JSON.parse(await readBody(request)) as {
      provider?: unknown;
      model?: string;
      preferredMethod?: AuthMethod;
      googleCloudProject?: string;
    };
    if (!isProviderId(body.provider)) return send(response, 400, { error: "Unknown provider" });
    const providers = await chat.auth.selectProvider(body.provider, {
      ...(body.model !== undefined ? { model: body.model } : {}),
      ...(body.preferredMethod !== undefined ? { preferredMethod: body.preferredMethod } : {}),
      ...(body.googleCloudProject !== undefined ? { googleCloudProject: body.googleCloudProject } : {}),
    });
    return send(response, 200, { ...chat.availability(), providers });
  }
  if (path === "/api/agent/providers/key" && method === "POST") {
    const body = JSON.parse(await readBody(request)) as { provider?: unknown; apiKey?: string; model?: string };
    if (!isProviderId(body.provider)) return send(response, 400, { error: "Unknown provider" });
    if (!body.apiKey?.trim()) return send(response, 400, { error: "Paste an API key to connect" });
    const providers = await chat.auth.saveApiKey(body.provider, body.apiKey, body.model);
    return send(response, 200, { ...chat.availability(), providers });
  }
  if (path === "/api/agent/providers/key/remove" && method === "POST") {
    const body = JSON.parse(await readBody(request)) as { provider?: unknown };
    if (!isProviderId(body.provider)) return send(response, 400, { error: "Unknown provider" });
    const providers = await chat.auth.removeApiKey(body.provider);
    return send(response, 200, { ...chat.availability(), providers });
  }
  if (path === "/api/agent/providers/login" && method === "POST") {
    const body = JSON.parse(await readBody(request)) as { provider?: unknown; forceSwitch?: boolean };
    if (!isProviderId(body.provider)) return send(response, 400, { error: "Unknown provider" });
    const providers = await chat.auth.startAccountLogin(body.provider, { forceSwitch: Boolean(body.forceSwitch) });
    return send(response, 200, { ...chat.availability(), providers });
  }
  if (path === "/api/agent/providers/login/cancel" && method === "POST") {
    const providers = chat.auth.cancelLogin();
    return send(response, 200, { ...chat.availability(), providers });
  }
  if (path === "/api/agent/providers/logout" && method === "POST") {
    const body = JSON.parse(await readBody(request)) as { provider?: unknown };
    if (!isProviderId(body.provider)) return send(response, 400, { error: "Unknown provider" });
    const providers = await chat.auth.logoutAccount(body.provider);
    return send(response, 200, { ...chat.availability(), providers });
  }
  if (path === "/api/agent/chat" && method === "POST") {
    const body = JSON.parse(await readBody(request)) as {
      text?: string;
      context?: string;
      clientId?: string;
      attachments?: ChatAttachment[];
    };
    const attachments = sanitizeAttachments(body.attachments);
    const trimmed = body.text?.trim() ?? "";
    if (!trimmed && attachments.length === 0) return send(response, 400, { error: "Say something or attach a reference image" });
    const messageText = trimmed || "Use the attached reference image(s) to guide your design.";
    const clientId = typeof body.clientId === "string" && body.clientId.trim() ? body.clientId.trim() : undefined;
    if (chat.busy) {
      const outcome = chat.steer(messageText, body.context ?? "nothing selected", attachments, clientId);
      return send(response, 202, { steered: true, attachmentsCount: attachments.length, ...outcome });
    }
    let availability = chat.availability();
    if (!availability.available) {
      ({ availability } = await chat.refreshAvailability(false));
    }
    if (!availability.available) return send(response, 503, { error: availability.reason });
    void chat.send(messageText, body.context ?? "nothing selected", attachments, clientId);
    return send(response, 202, { started: true, attachmentsCount: attachments.length });
  }
  if (path === "/api/agent/widget" && method === "POST") {
    const parsed = JSON.parse(await readBody(request)) as { widget?: unknown };
    const { widget, error } = validateWidget(parsed.widget ?? parsed);
    if (!widget) return send(response, 400, { error: error ?? "Invalid widget" });
    const id = chat.pushWidget(widget);
    return send(response, 200, { ok: true, id, widget });
  }
  if (path === "/api/agent/widget/remove" && method === "POST") {
    let body: { id?: string };
    try {
      body = JSON.parse((await readBody(request)) || "{}") as typeof body;
    } catch {
      return send(response, 400, { error: "Not JSON" });
    }
    if (typeof body.id !== "string" || !body.id.trim()) {
      return send(response, 400, { error: "Missing widget id" });
    }
    const removed = chat.removeWidget(body.id.trim());
    return send(response, 200, { ok: true, removed });
  }
  if (path === "/api/feedback" && method === "POST") {
    let body: {
      title?: string;
      summary?: string;
      area?: string;
      example?: string;
      labels?: string[];
      dryRun?: boolean;
      pushWidget?: boolean;
      widgetId?: string;
    };
    try {
      body = JSON.parse((await readBody(request)) || "{}") as typeof body;
    } catch {
      return send(response, 400, { error: "Not JSON" });
    }
    const outcome = await submitFeedbackReport({
      title: String(body.title ?? ""),
      summary: String(body.summary ?? ""),
      area: typeof body.area === "string" ? body.area : undefined,
      example: typeof body.example === "string" ? body.example : undefined,
      labels: Array.isArray(body.labels) ? body.labels.map((l) => String(l)) : undefined,
      dryRun: body.dryRun === true,
    });
    if (!outcome.ok) return send(response, 400, { ok: false, error: outcome.text });
    let id: string | undefined;
    if (typeof body.widgetId === "string" && body.widgetId.trim()) {
      chat.updateWidget(body.widgetId.trim(), outcome.widget);
      id = body.widgetId.trim();
    } else if (body.pushWidget) {
      id = chat.pushWidget(outcome.widget);
    }
    return send(response, 200, { ok: true, ...(id ? { id } : {}), widget: outcome.widget, text: outcome.text });
  }
  if ((path === "/api/agent/chat/stop" || path === "/api/agent/chat/reset") && method === "POST") {
    if (path.endsWith("stop")) chat.stop();
    else chat.reset();
    return send(response, 200, { ok: true });
  }
  if ((path === "/api/agent/apply" || path === "/api/agent/discard" || path === "/api/agent/settle") && method === "POST") {
    try {
      let names: string[];
      if (path.endsWith("apply")) names = agent.apply(registry, workspace, history);
      else if (path.endsWith("discard")) names = agent.discard(registry, workspace, history);
      else names = agent.settle(registry, workspace, history, ((JSON.parse(await readBody(request)) as { keep?: number[] }).keep ?? []));
      return send(response, 200, { documents: changed(names, path.slice(11)), ...status() });
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
      return send(response, 422, { error: error.message, issues: error.issues });
    }
  }
  if (path === "/api/devices/send" && method === "POST") {
    const { doc } = JSON.parse(await readBody(request)) as { doc?: string };
    const document = doc ? workspace.get(doc) : undefined;
    if (!document) return send(response, 404, { error: `No document named "${String(doc)}"` });
    liveClients.broadcast("document", { name: document.name, text: formatDocumentText(JSON.stringify(document.raw)), saved: false });
    return send(response, 200, { listeners: liveClients.size });
  }
  if (path === "/api/import" && method === "POST") {
    let body: { doc?: WorkspaceDocument; theme?: JsonObject | null; asCopy?: boolean };
    try {
      body = JSON.parse(await readBody(request)) as typeof body;
    } catch {
      return send(response, 400, { error: "Not JSON" });
    }
    if (!body.doc || typeof body.doc.name !== "string" || !body.doc.raw || typeof body.doc.raw !== "object") {
      return send(response, 400, { error: "Missing valid document" });
    }
    const docCheck = checkDocument(body.doc.raw);
    if (docCheck.issues.length > 0) {
      return send(response, 422, { error: docCheck.issues[0]!.message, issues: docCheck.issues });
    }
    if (body.theme && workspace.theme) {
      const merged = JSON.parse(JSON.stringify(workspace.theme)) as JsonObject;
      for (const section of ["colors", "fonts", "textStyles", "radii", "spacing", "shadows", "motion", "materials"] as const) {
        const incoming = body.theme[section];
        if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) continue;
        const target = (merged[section] && typeof merged[section] === "object" && !Array.isArray(merged[section])
          ? merged[section]
          : {}) as JsonObject;
        let changedTokens = false;
        for (const [k, v] of Object.entries(incoming as JsonObject)) {
          if (!(k in target)) {
            target[k] = JSON.parse(JSON.stringify(v));
            changedTokens = true;
          }
        }
        if (changedTokens) merged[section] = target;
      }
      const themeIssues = workspace.setTheme(merged);
      if (themeIssues.length === 0) {
        event(editors, "theme", { theme: workspace.theme, ...status() });
      }
    }
    const baseName = body.doc.name.replace(/[^a-zA-Z0-9_]/g, "") || "importedCreation";
    const incomingJson = JSON.stringify(body.doc.raw);
    let targetName = baseName;
    const existing = workspace.get(targetName);
    let reusedExisting = false;
    if (existing && !body.asCopy && JSON.stringify(existing.raw) === incomingJson) {
      reusedExisting = true;
    } else if (existing) {
      let suffix = 2;
      while (workspace.get(`${baseName}${suffix}`)) suffix += 1;
      targetName = `${baseName}${suffix}`;
    }
    const clonedRaw = JSON.parse(JSON.stringify(body.doc.raw)) as JsonObject;
    clonedRaw.name = targetName;
    const kind = body.doc.kind === "component" || body.doc.kind === "animation" ? body.doc.kind : (typeof clonedRaw.component === "object" && clonedRaw.component !== null ? "component" : "animation");
    const nextDoc: WorkspaceDocument = { name: targetName, kind, raw: clonedRaw };
    if (!reusedExisting) {
      const before = workspace.snapshot([targetName]);
      workspace.put(nextDoc);
      const after = workspace.snapshot([targetName]);
      history.record({
        label: `Import ${targetName} from Explore`,
        command: "explore.import",
        args: { name: targetName },
        before,
        after,
      });
    }
    const docsPatch = reusedExisting ? { [targetName]: existing! } : changed([targetName], "import");
    return send(response, 200, { name: targetName, reused: reusedExisting, documents: docsPatch, theme: workspace.theme, ...status() });
  }
  if (path === "/api/theme" && method === "POST") {
    let body: { theme?: JsonObject; label?: string };
    try {
      body = JSON.parse(await readBody(request)) as typeof body;
    } catch {
      return send(response, 400, { error: "Not JSON" });
    }
    if (!body.theme || typeof body.theme !== "object") return send(response, 400, { error: "Missing theme object" });
    const checked = checkTheme(body.theme);
    if (checked.issues.length > 0 || !checked.theme) {
      const first = checked.issues[0];
      return send(response, 422, { error: first ? `${first.path || "(theme)"}: ${first.message}` : "Invalid theme", issues: checked.issues });
    }
    const before = workspace.theme ? (JSON.parse(JSON.stringify(workspace.theme)) as JsonObject) : null;
    const issues = workspace.setTheme(body.theme);
    if (issues.length > 0) return send(response, 422, { error: issues[0]!.message, issues });
    if (before && JSON.stringify(before) !== JSON.stringify(workspace.theme)) {
      themeUndo.push({ label: body.label ?? "Edit theme", before, after: JSON.parse(JSON.stringify(workspace.theme)) as JsonObject });
      if (themeUndo.length > 100) themeUndo.shift();
      themeRedo.length = 0;
    }
    event(editors, "theme", { theme: workspace.theme, ...status() });
    return send(response, 200, { theme: workspace.theme, ...status() });
  }
  if ((path === "/api/undo" || path === "/api/redo") && method === "POST") {
    if (path === "/api/undo" && themeUndo.length > 0 && !history.canUndo) {
      const step = themeUndo.pop()!;
      workspace.setTheme(step.before);
      themeRedo.push(step);
      event(editors, "theme", { theme: workspace.theme, ...status() });
      return send(response, 200, { documents: {}, theme: workspace.theme, ...status() });
    }
    if (path === "/api/redo" && themeRedo.length > 0 && !history.canRedo) {
      const step = themeRedo.pop()!;
      workspace.setTheme(step.after);
      themeUndo.push(step);
      event(editors, "theme", { theme: workspace.theme, ...status() });
      return send(response, 200, { documents: {}, theme: workspace.theme, ...status() });
    }
    const names = path === "/api/undo" ? history.undo(workspace) : history.redo(workspace);
    return send(response, 200, { documents: changed(names, path.slice(5)), theme: workspace.theme, ...status() });
  }
  if (path === "/api/save" && method === "POST") {
    const result = save();
    return send(response, result.status, result.body);
  }
  if (method === "GET") return serveStatic(path, response);
  send(response, 405, { error: "Method not allowed" });
}

setInterval(() => {
  for (const target of editors) target.write(": keep-alive\n\n");
  liveClients.keepAlive();
}, 15000);

const server = createServer((request, response) => {
  handle(request, response).catch((error: unknown) => send(response, 500, { error: String(error) }));
});

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port 127.0.0.1:${PORT} is already in use (another Agimator Studio server is likely running).`);
    console.error(`  Connect to it:  https://agimator.com/studio?bridge=http://127.0.0.1:${PORT}`);
    console.error(`  Or pick a port: npx agimator studio --port ${PORT + 1}`);
    console.error(`  Or stop it:     lsof -tiTCP:${PORT} -sTCP:LISTEN | xargs kill`);
    process.exit(1);
  }
  console.error(error);
  process.exit(1);
});

const assetWatchers: FSWatcher[] = [];
if (DEV_RELOAD) {
  const debounce = new Map<string, NodeJS.Timeout>();
  const watchTarget = (dir: string, files: Set<string>) => {
    if (!existsSync(dir)) return;
    try {
      const watcher = watch(dir, (_eventType, filename) => {
        if (!filename || !files.has(String(filename))) return;
        const name = String(filename);
        const existing = debounce.get(name);
        if (existing) clearTimeout(existing);
        debounce.set(
          name,
          setTimeout(() => {
            debounce.delete(name);
            event(editors, "reload", { file: name, cssOnly: name.endsWith(".css"), ts: Date.now() });
          }, 80),
        );
      });
      assetWatchers.push(watcher);
    } catch {
      // ignore unsupported fs.watch platforms
    }
  };
  watchTarget(join(PACKAGE_ROOT, "studio/app/build"), new Set(["main.js"]));
  watchTarget(join(PACKAGE_ROOT, "studio/app"), new Set(["style.css", "dock.css", "index.html"]));
}

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Agimator Studio bridge v${PACKAGE_VERSION} ready on http://127.0.0.1:${PORT}/${DEV_RELOAD ? " (live reload on)" : ""}`);
  console.log(`  Open hosted: https://agimator.com/studio?bridge=http://127.0.0.1:${PORT}`);
  console.log(`  Open local:  http://127.0.0.1:${PORT}/  (devices listen at /live, HTTP MCP at /mcp)`);
  void checkForUpdate(PACKAGE_ROOT).then((info) => {
    if (!info) return;
    latestUpdate = info;
    if (info.updateAvailable) {
      console.log(`\n${formatUpdateNotice(info)}\n`);
      event(editors, "update", info);
    }
  });
});

