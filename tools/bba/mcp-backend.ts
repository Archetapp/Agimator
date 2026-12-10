import { checkTheme } from "../../web/src/index.js";
import { CommandError, Workspace, createRegistry, validateWidget, type AgentWidget, type Json, type JsonObject, type StagedSummary, type WorkspaceDocument } from "../../studio/core/index.js";
import { loadWorkspace, saveDocuments, saveTheme } from "../../studio/core/files.js";
import {
  captureLiveApp,
  discoverHostDevices,
  type LiveAppsStatus,
  type LiveCaptureOptions,
  type LiveCaptureResult,
} from "./live-app.js";

/** Where the editor server listens; agents' changes go there while it runs. */
export const EDITOR_URL = process.env.BBA_EDITOR_URL ?? "http://127.0.0.1:4142";

/** The outcome of an agent's command, as text for the agent. */
export interface AgentRun {
  ok: boolean;
  text: string;
  result?: Json;
}

async function editorRunning(): Promise<boolean> {
  try {
    const response = await fetch(`${EDITOR_URL}/api/live/status`, { signal: AbortSignal.timeout(400) });
    return response.ok;
  } catch {
    return false;
  }
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; json: Record<string, unknown> }> {
  const response = await fetch(`${EDITOR_URL}${path}`, { method: "POST", body: JSON.stringify(body) });
  return { ok: response.ok, json: (await response.json()) as Record<string, unknown> };
}

function issuesText(issues: Array<{ path: string; message: string }> | undefined): string {
  return (issues ?? []).map((issue) => `- ${issue.path || "(file)"}: ${issue.message}`).join("\n");
}

/**
 * Where an agent's reads and writes go. While the editor is running, reads
 * see what it shows (staged changes included) and commands are staged there
 * for a person to apply. Otherwise reads come from the files and commands
 * are saved to them at once.
 */
export class AgentBackend {
  constructor(private readonly root: string) {}

  /** Where changes go: staged in the open editor, or saved to the files. `BBA_MCP_MODE=files` forces the files even while the editor is open (for a new document, or an editor that is out of date). */
  async mode(): Promise<"editor" | "files"> {
    if (process.env.BBA_MCP_MODE === "files") return "files";
    return (await editorRunning()) ? "editor" : "files";
  }

  async workspace(): Promise<Workspace> {
    if ((await this.mode()) === "files") return loadWorkspace(this.root);
    const snapshot = (await (await fetch(`${EDITOR_URL}/api/workspace`)).json()) as { documents: WorkspaceDocument[]; theme: JsonObject | null };
    return new Workspace(snapshot.documents, snapshot.theme);
  }

  async run(command: string, args: Record<string, Json>): Promise<AgentRun> {
    if ((await this.mode()) === "editor") {
      const { ok, json } = await post("/api/agent/run", { command, args });
      if (!ok) return { ok: false, text: `Refused, nothing changed. ${String(json.error ?? "")}\n${issuesText(json.issues as Array<{ path: string; message: string }>)}`.trim() };
      const staged = json.staged as StagedSummary;
      const changed = (json.changed as string[]).join(", ") || "nothing";
      return {
        ok: true,
        result: json.result as Json | undefined,
        text: `Staged in the editor (changed ${changed}). ${staged.count} change${staged.count === 1 ? " is" : "s are"} waiting for a person to Apply or Discard.${json.result !== undefined ? ` Result: ${JSON.stringify(json.result)}` : ""}`,
      };
    }
    const workspace = loadWorkspace(this.root);
    try {
      const outcome = createRegistry().run(workspace, null, command, args);
      const paths = saveDocuments(workspace, this.root, outcome.changed).map((path) => path.slice(this.root.length + 1));
      return {
        ok: true,
        result: outcome.result,
        text: `Saved to the files (${process.env.BBA_MCP_MODE === "files" ? "BBA_MCP_MODE=files" : "the editor is not running"}): ${paths.join(", ") || "nothing changed"}.${outcome.result !== undefined ? ` Result: ${JSON.stringify(outcome.result)}` : ""}`,
      };
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
      return { ok: false, text: `Refused, nothing changed. ${error.message}` };
    }
  }

  async runBatch(steps: Array<{ command: string; args?: Record<string, Json> }>): Promise<AgentRun> {
    if (steps.length === 0) return { ok: true, text: "No steps to run." };
    const mode = await this.mode();
    const base = await this.workspace();
    const sandbox = new Workspace(
      base.names().map((name) => structuredClone(base.get(name)!)),
      structuredClone(base.theme),
    );
    const registry = createRegistry();
    const changedSet = new Set<string>();
    const results: Json[] = [];
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i]!;
      try {
        const outcome = registry.run(sandbox, null, step.command, step.args ?? {});
        for (const name of outcome.changed) changedSet.add(name);
        results.push(outcome.result ?? null);
      } catch (error) {
        const msg = error instanceof CommandError ? error.message : (error as Error).message;
        return { ok: false, text: `Batch aborted at step ${i} (${step.command}), nothing changed. ${msg}` };
      }
    }
    if (mode === "editor") {
      let lastStaged: StagedSummary | null = null;
      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i]!;
        const { ok, json } = await post("/api/agent/run", { command: step.command, args: step.args ?? {} });
        if (!ok) return { ok: false, text: `Step ${i} (${step.command}) refused by editor: ${String(json.error ?? "")}` };
        lastStaged = json.staged as StagedSummary;
      }
      return {
        ok: true,
        result: results,
        text: `Staged batch of ${steps.length} command(s) in the editor (changed ${[...changedSet].join(", ") || "nothing"}). ${lastStaged?.count ?? steps.length} change(s) waiting for Apply or Discard.`,
      };
    }
    const paths = saveDocuments(sandbox, this.root, [...changedSet]).map((path) => path.slice(this.root.length + 1));
    return {
      ok: true,
      result: results,
      text: `Saved batch of ${steps.length} command(s) to files: ${paths.join(", ") || "nothing changed"}.`,
    };
  }

  async staged(): Promise<string> {
    if ((await this.mode()) === "files") return "Nothing is staged: commands save to the files directly (the editor is not running, or BBA_MCP_MODE=files).";
    const summary = (await (await fetch(`${EDITOR_URL}/api/agent/staged`)).json()) as StagedSummary;
    if (summary.count === 0) return "Nothing is staged.";
    return [`${summary.count} staged change(s) on ${summary.documents.join(", ")}, waiting for Apply or Discard in the editor:`, ...summary.changes.map((change) => `- ${change.label} (${change.command} ${JSON.stringify(change.args)})`)].join("\n");
  }

  async sendToDevices(doc: string): Promise<string> {
    if ((await this.mode()) === "files") return "The editor is not running; start it with `npm run editor` so devices have something to listen to.";
    const { ok, json } = await post("/api/devices/send", { doc });
    if (!ok) return String(json.error ?? "Couldn't send");
    const listeners = Number(json.listeners);
    return listeners === 0 ? "Sent, but no device is listening. Open the AnimatorPlayground or a Brainblast DEBUG build with the live link." : `Sent ${doc} to ${listeners} listening device(s); they use it on their next play.`;
  }

  async liveApps(): Promise<LiveAppsStatus> {
    if ((await this.mode()) === "editor") {
      try {
        const response = await fetch(`${EDITOR_URL}/api/live/apps`, { signal: AbortSignal.timeout(6000) });
        if (response.ok) return (await response.json()) as LiveAppsStatus;
      } catch {
        // Fall through to local host discovery
      }
    }
    const { simulators, android } = await discoverHostDevices();
    return { listeners: 0, clients: [], simulators, android };
  }

  async captureLiveApp(options: LiveCaptureOptions = {}): Promise<LiveCaptureResult> {
    if ((await this.mode()) === "editor") {
      try {
        const response = await fetch(`${EDITOR_URL}/api/live/capture`, {
          method: "POST",
          body: JSON.stringify(options),
          signal: AbortSignal.timeout(15_000),
        });
        const json = (await response.json()) as LiveCaptureResult;
        if (json && typeof json.summary === "string") return json;
      } catch {
        // Fall through to direct local host simulator/emulator capture
      }
    }
    return captureLiveApp(null, options);
  }

  async presentWidget(raw: unknown): Promise<AgentRun> {
    const { widget, error } = validateWidget(raw);
    if (!widget) return { ok: false, text: `Invalid widget: ${error}` };
    if ((await this.mode()) === "files") {
      return { ok: true, result: widget as unknown as Json, text: `Validated ${widget.type} widget (Agimator Studio is not open, so it wasn't displayed live; open Studio with \`npm run studio\` to stream interactive widgets into the Agent Dock).` };
    }
    const { ok, json } = await post("/api/agent/widget", { widget });
    if (!ok) return { ok: false, text: String(json.error ?? "Couldn't present widget in Studio") };
    return { ok: true, result: { id: String(json.id ?? ""), type: widget.type }, text: `Presented interactive "${widget.type}" widget in the Studio Agent Dock.` };
  }

  async updateTheme(theme: JsonObject, label = "Agent update theme"): Promise<AgentRun> {
    const checked = checkTheme(theme);
    if (checked.issues.length > 0 || !checked.theme) {
      return { ok: false, text: `Refused invalid theme:\n${issuesText(checked.issues)}` };
    }
    if ((await this.mode()) === "editor") {
      const { ok, json } = await post("/api/theme", { theme, label });
      if (!ok) return { ok: false, text: `Refused theme update: ${String(json.error ?? "")}\n${issuesText(json.issues as Array<{ path: string; message: string }>)}`.trim() };
      return { ok: true, text: `Updated workspace theme live in Studio (${label}). Save in Studio (⌘S) to persist to theme/brainblast.theme.json.` };
    }
    const workspace = loadWorkspace(this.root);
    const issues = workspace.setTheme(theme);
    if (issues.length > 0) return { ok: false, text: `Refused theme update:\n${issuesText(issues)}` };
    const savedPath = saveTheme(workspace, this.root);
    return { ok: true, text: `Updated theme (${label}) and saved to ${savedPath ? savedPath.slice(this.root.length + 1) : "theme/brainblast.theme.json"}.` };
  }
}
