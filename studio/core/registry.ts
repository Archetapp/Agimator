import type { Issue } from "../../web/src/index.js";
import { clone, isObject, same, type Json, type JsonObject } from "./json.js";
import { Workspace, type DocumentKind, type WorkspaceDocument } from "./workspace.js";

/** The kinds of argument a command takes. `json` is any JSON value. */
export type ArgType = "string" | "number" | "boolean" | "json";

/** One argument: its type, what it is for, and whether it can be left out. */
export interface ArgSpec {
  type: ArgType;
  doc: string;
  optional?: boolean;
  values?: string[];
}

/** What a command's `run` can do to the workspace. */
export interface CommandContext {
  readonly workspace: Workspace;
  /** Changes a document; the change is applied to a copy, checked, and committed with the rest. */
  edit(name: string, change: (raw: JsonObject) => void): void;
  /** Adds a new document. */
  create(document: WorkspaceDocument): void;
  /** Removes a document. */
  remove(name: string): void;
}

/** A named, typed action. The editor, `bba run`, `bba mcp` and the agent dock all call commands. */
export interface Command {
  name: string;
  title: string;
  doc: string;
  area: "document" | "component" | "timeline" | "scene3d";
  args: Record<string, ArgSpec>;
  shortcut?: string;
  run(context: CommandContext, args: Record<string, Json>): Json | void;
}

/** A command that was refused: bad arguments, or a change that would leave a document invalid. Nothing changed. */
export class CommandError extends Error {
  constructor(message: string, readonly issues: Issue[] = []) {
    super(issues.length > 0 ? `${message}: ${issues.map((issue) => `${issue.path || "(file)"}: ${issue.message}`).join("; ")}` : message);
  }
}

/** What a successful command did. */
export interface RunResult {
  command: string;
  changed: string[];
  result?: Json;
}

/** One undoable step: the documents it touched, before and after. */
export interface HistoryEntry {
  label: string;
  command: string;
  args: Record<string, Json>;
  before: Map<string, WorkspaceDocument | undefined>;
  after: Map<string, WorkspaceDocument | undefined>;
}

const HISTORY_LIMIT = 200;

/** Undo and redo over commands. One command, or one drag, is one step. */
export class History {
  private done: HistoryEntry[] = [];
  private undone: HistoryEntry[] = [];

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** The label of the step `undo` would undo. */
  get undoLabel(): string | undefined {
    return this.done.at(-1)?.label;
  }

  /** The step `undo` would undo. */
  get last(): HistoryEntry | undefined {
    return this.done.at(-1);
  }

  record(entry: HistoryEntry): void {
    this.done.push(entry);
    if (this.done.length > HISTORY_LIMIT) this.done.shift();
    this.undone = [];
  }

  /** Undoes the last step; returns the names it touched. */
  undo(workspace: Workspace): string[] {
    const entry = this.done.pop();
    if (!entry) return [];
    workspace.restore(entry.before);
    this.undone.push(entry);
    return [...entry.before.keys()];
  }

  redo(workspace: Workspace): string[] {
    const entry = this.undone.pop();
    if (!entry) return [];
    workspace.restore(entry.after);
    this.done.push(entry);
    return [...entry.after.keys()];
  }
}

function argIssues(command: Command, args: Record<string, Json>): Issue[] {
  const issues: Issue[] = [];
  for (const key of Object.keys(args)) if (!(key in command.args)) issues.push({ path: key, message: `${command.name} has no argument "${key}"` });
  for (const [key, spec] of Object.entries(command.args)) {
    const value = args[key];
    if (value === undefined) {
      if (!spec.optional) issues.push({ path: key, message: "Required" });
      continue;
    }
    if (spec.type !== "json" && typeof value !== spec.type) issues.push({ path: key, message: `Must be a ${spec.type}` });
    else if (spec.values && !spec.values.includes(String(value))) issues.push({ path: key, message: `Must be one of ${spec.values.join(", ")}` });
  }
  return issues;
}

/** Every command by name. `run` is the only way documents change. */
export class Registry {
  private readonly commands = new Map<string, Command>();

  constructor(commands: Command[]) {
    for (const command of commands) this.commands.set(command.name, command);
  }

  list(): Command[] {
    return [...this.commands.values()];
  }

  get(name: string): Command | undefined {
    return this.commands.get(name);
  }

  /**
   * Runs a command on copies of the documents it touches, checks every
   * touched document, then commits and records one history step. Throws
   * `CommandError` (and changes nothing) when the arguments or the result
   * are invalid.
   */
  run(workspace: Workspace, history: History | null, name: string, args: Record<string, Json> = {}): RunResult {
    const command = this.commands.get(name);
    if (!command) throw new CommandError(`No command named "${name}"`);
    if (!isObject(args)) throw new CommandError(`${name} takes an object of arguments`);
    const bad = argIssues(command, args);
    if (bad.length > 0) throw new CommandError(`${name}: bad arguments`, bad);
    const drafts = new Map<string, WorkspaceDocument | undefined>();
    const draft = (docName: string): WorkspaceDocument | undefined => {
      if (!drafts.has(docName)) drafts.set(docName, clone(workspace.get(docName)));
      return drafts.get(docName);
    };
    const context: CommandContext = {
      workspace,
      edit(docName, change) {
        const document = draft(docName);
        if (!document) throw new CommandError(`No document named "${docName}"`);
        change(document.raw);
      },
      create(document) {
        if (draft(document.name)) throw new CommandError(`A document named "${document.name}" already exists`);
        drafts.set(document.name, clone(document));
      },
      remove(docName) {
        if (!draft(docName)) throw new CommandError(`No document named "${docName}"`);
        drafts.set(docName, undefined);
      },
    };
    const result = command.run(context, clone(args));
    return this.commit(workspace, history, command, args, drafts, result ?? undefined);
  }

  /**
   * Runs an ordered batch of commands atomically on shared document drafts,
   * validating every touched document once after all steps complete. This allows
   * dependent edits (e.g. replacing a node referenced by a timeline, or adding a
   * node and then referencing it in variants/states/bindings) in one atomic step.
   */
  runBatch(
    workspace: Workspace,
    history: History | null,
    steps: Array<{ command: string; args?: Record<string, Json> }>,
    label?: string,
  ): { changed: string[]; results: Array<Json | undefined> } {
    if (steps.length === 0) return { changed: [], results: [] };
    const drafts = new Map<string, WorkspaceDocument | undefined>();
    const draft = (docName: string): WorkspaceDocument | undefined => {
      if (!drafts.has(docName)) drafts.set(docName, clone(workspace.get(docName)));
      return drafts.get(docName);
    };
    const batchWorkspace = {
      get: (docName: string) => draft(docName),
      names: () => {
        const set = new Set(workspace.names());
        for (const [k, v] of drafts) {
          if (v) set.add(k);
          else set.delete(k);
        }
        return [...set].sort();
      },
      theme: workspace.theme,
      check: (doc: WorkspaceDocument) => workspace.check(doc),
    } as unknown as Workspace;
    const context: CommandContext = {
      workspace: batchWorkspace,
      edit(docName, change) {
        const document = draft(docName);
        if (!document) throw new CommandError(`No document named "${docName}"`);
        change(document.raw);
      },
      create(document) {
        if (draft(document.name)) throw new CommandError(`A document named "${document.name}" already exists`);
        drafts.set(document.name, clone(document));
      },
      remove(docName) {
        if (!draft(docName)) throw new CommandError(`No document named "${docName}"`);
        drafts.set(docName, undefined);
      },
    };
    const results: Array<Json | undefined> = [];
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i]!;
      const command = this.commands.get(step.command);
      if (!command) throw new CommandError(`Step ${i} (${step.command}): No command named "${step.command}"`);
      const args = step.args ?? {};
      if (!isObject(args)) throw new CommandError(`Step ${i} (${step.command}): takes an object of arguments`);
      const bad = argIssues(command, args);
      if (bad.length > 0) throw new CommandError(`Step ${i} (${step.command}): bad arguments`, bad);
      try {
        const res = command.run(context, clone(args));
        results.push(res ?? undefined);
      } catch (error) {
        if (error instanceof CommandError) {
          throw new CommandError(`Step ${i} (${step.command}): ${error.message}`, error.issues);
        }
        throw error;
      }
    }
    const changed = [...drafts.keys()].filter((docName) => !same(drafts.get(docName), workspace.get(docName)));
    const issues: Issue[] = [];
    for (const docName of changed) {
      const document = drafts.get(docName);
      if (document) {
        for (const issue of workspace.check(document)) {
          issues.push({ path: `${docName}: ${issue.path}`, message: issue.message });
        }
      }
    }
    if (issues.length > 0) throw new CommandError(`Batch would leave a document invalid`, issues);
    if (changed.length > 0) {
      const before = workspace.snapshot(changed);
      for (const docName of changed) {
        const document = drafts.get(docName);
        if (document) workspace.put(document);
        else workspace.remove(docName);
      }
      history?.record({
        label: label ?? `Batch (${steps.length} steps)`,
        command: "batch.run",
        args: { steps: clone(steps as unknown as Json) },
        before,
        after: workspace.snapshot(changed),
      });
    }
    return { changed, results };
  }

  private commit(
    workspace: Workspace,
    history: History | null,
    command: Command,
    args: Record<string, Json>,
    drafts: Map<string, WorkspaceDocument | undefined>,
    result: Json | undefined,
  ): RunResult {
    const changed = [...drafts.keys()].filter((docName) => !same(drafts.get(docName), workspace.get(docName)));
    const issues: Issue[] = [];
    for (const docName of changed) {
      const document = drafts.get(docName);
      if (document) for (const issue of workspace.check(document)) issues.push({ path: `${docName}: ${issue.path}`, message: issue.message });
    }
    if (issues.length > 0) throw new CommandError(`${command.name} would leave a document invalid`, issues);
    if (changed.length > 0) {
      const before = workspace.snapshot(changed);
      for (const docName of changed) {
        const document = drafts.get(docName);
        if (document) workspace.put(document);
        else workspace.remove(docName);
      }
      const label = typeof args.label === "string" && "label" in command.args ? args.label : command.title;
      history?.record({ label, command: command.name, args: clone(args), before, after: workspace.snapshot(changed) });
    }
    return { command: command.name, changed, ...(result !== undefined ? { result } : {}) };
  }
}

/** A short name check shared by commands that create things. */
export function requireName(value: Json | undefined, what: string): string {
  if (typeof value !== "string" || !/^[a-z][A-Za-z0-9]*$/.test(value)) throw new CommandError(`${what} must be a camelCase name`);
  return value;
}

/** The kinds documents can be, for argument lists. */
export const DOCUMENT_KINDS: DocumentKind[] = ["component", "animation"];
