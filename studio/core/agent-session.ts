import { clone, type Json } from "./json.js";
import { CommandError, History, type Registry, type RunResult } from "./registry.js";
import type { Workspace, WorkspaceDocument } from "./workspace.js";

/** One change an agent made and is waiting for a person to keep or drop. */
export interface StagedChange {
  id: number;
  label: string;
  command: string;
  args: Record<string, Json>;
  changed: string[];
}

/** What the editor shows about an agent's pending work. */
export interface StagedSummary {
  count: number;
  documents: string[];
  changes: StagedChange[];
  /** Documents the person also edited while the changes were staged; settling keeps those edits. */
  personEdited: string[];
}

interface LogEntry {
  by: "agent" | "person";
  id: number;
  command: string;
  args: Record<string, Json>;
  batchSteps?: Array<{ command: string; args?: Record<string, Json> }>;
  changed: string[];
}

/**
 * An agent's changes, applied to the workspace so the agent (and the editor)
 * can see and render them, but kept out of the person's undo history until
 * someone settles them. Settling rebuilds the documents the agent touched
 * from how they were before its first change, replaying, in their original
 * order, the person's own edits to them and the agent changes being kept.
 * Keeping some or all is one undo step; dropping all keeps the person's edits.
 */
export class AgentSession {
  private before = new Map<string, WorkspaceDocument | undefined>();
  private log: LogEntry[] = [];
  private readonly labels = new Map<number, string>();
  private nextId = 1;

  get pending(): boolean {
    return this.log.some((entry) => entry.by === "agent");
  }

  summary(): StagedSummary {
    const changes = this.log.filter((entry) => entry.by === "agent").map(({ id, command, args, changed }) => ({ id, command, args: clone(args), changed, label: this.labels.get(id) ?? command }));
    const personEdited = [...new Set(this.log.filter((entry) => entry.by === "person").flatMap((entry) => entry.changed))].sort();
    return { count: changes.length, documents: [...this.before.keys()].sort(), changes, personEdited };
  }

  /** Runs a command as the agent. Throws `CommandError` like any command. */
  run(registry: Registry, workspace: Workspace, command: string, args: Record<string, Json>): RunResult {
    const scratch = new History();
    const outcome = registry.run(workspace, scratch, command, args);
    const entry = scratch.last;
    if (entry) {
      for (const [name, document] of entry.before) if (!this.before.has(name)) this.before.set(name, document);
      const id = this.nextId++;
      this.labels.set(id, entry.label);
      this.log.push({ by: "agent", id, command, args: clone(args), changed: outcome.changed });
    }
    return outcome;
  }

  /** Runs a batch of commands atomically as the agent (validated once at the end). */
  runBatch(
    registry: Registry,
    workspace: Workspace,
    steps: Array<{ command: string; args?: Record<string, Json> }>,
  ): { changed: string[]; results: Array<Json | undefined> } {
    const scratch = new History();
    const outcome = registry.runBatch(workspace, scratch, steps);
    const entry = scratch.last;
    if (entry) {
      for (const [name, document] of entry.before) if (!this.before.has(name)) this.before.set(name, document);
      const id = this.nextId++;
      this.labels.set(id, entry.label);
      this.log.push({
        by: "agent",
        id,
        command: "batch.run",
        args: { count: steps.length },
        batchSteps: clone(steps as unknown as Json) as unknown as Array<{ command: string; args?: Record<string, Json> }>,
        changed: outcome.changed,
      });
    }
    return outcome;
  }

  /**
   * Notes a person's command while changes are staged, if it touched a
   * document the agent changed, so settling can replay it. `before` is the
   * command's own undo snapshot, for documents it touched that the agent didn't.
   */
  notePerson(command: string, args: Record<string, Json>, changed: string[], before: Map<string, WorkspaceDocument | undefined>): void {
    if (!this.pending || !changed.some((name) => this.before.has(name))) return;
    for (const name of changed) if (!this.before.has(name)) this.before.set(name, clone(before.get(name)));
    this.log.push({ by: "person", id: this.nextId++, command, args: clone(args), changed });
  }

  /**
   * Keeps the agent changes whose ids are in `keep` and drops the rest. Returns
   * the documents rebuilt. If a kept change can't be replayed without one that
   * was dropped (for example, a look on a state that was not kept), nothing
   * changes and a `CommandError` names it.
   */
  settle(registry: Registry, workspace: Workspace, history: History, keep: number[]): string[] {
    const names = [...this.before.keys()];
    const current = workspace.snapshot(names);
    workspace.restore(this.before);
    const kept = this.log.filter((entry) => entry.by === "person" || keep.includes(entry.id));
    for (const entry of kept) {
      try {
        if (entry.batchSteps) registry.runBatch(workspace, null, entry.batchSteps);
        else registry.run(workspace, null, entry.command, entry.args);
      } catch (error) {
        workspace.restore(current);
        const what = entry.by === "agent" ? `"${this.labels.get(entry.id) ?? entry.command}"` : `your edit (${entry.command})`;
        throw new CommandError(`${what} needs a change you left out; tick it too, or leave this one out`, error instanceof CommandError ? error.issues : []);
      }
    }
    const keptAgent = kept.filter((entry) => entry.by === "agent").length;
    if (keptAgent > 0) {
      const total = this.log.filter((entry) => entry.by === "agent").length;
      history.record({ label: keptAgent === total ? `Agent: ${total} change${total === 1 ? "" : "s"}` : `Agent: ${keptAgent} of ${total} changes`, command: "agent.apply", args: { keep }, before: this.before, after: workspace.snapshot(names) });
    }
    this.before = new Map();
    this.log = [];
    this.labels.clear();
    return names;
  }

  /** Keeps every staged change as one undo step. */
  apply(registry: Registry, workspace: Workspace, history: History): string[] {
    return this.settle(registry, workspace, history, this.log.filter((entry) => entry.by === "agent").map((entry) => entry.id));
  }

  /** Drops every staged change, keeping the person's own edits. */
  discard(registry: Registry, workspace: Workspace, history: History): string[] {
    return this.settle(registry, workspace, history, []);
  }
}
