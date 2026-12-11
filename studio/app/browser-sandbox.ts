import { checkDocument, checkTheme } from "../../web/src/index.js";
import {
  CommandError,
  History,
  Workspace,
  createRegistry,
  type Json,
  type JsonObject,
  type StagedSummary,
  type WorkspaceDocument,
} from "../core/index.js";
import {
  CONFETTI_BURST_RAW,
  DEMO_THEME_RAW,
  HARDCOVER_BOOK_RAW,
  HERO_MEDALLION_RAW,
  TACTILE_BUTTON_RAW,
} from "../../site/demos.js";
import { AGIMATOR_LOGO_RAW } from "./agimator-logo-doc.js";
import { STUDIO_RAIL_TAB_RAW } from "./studio-rail-tab-doc.js";
import type { CommandSpec, Status } from "./store.js";

const SANDBOX_STORAGE_KEY = "agimator.studio.sandbox.v1";
const EMPTY_STAGED: StagedSummary = { count: 0, documents: [], changes: [], personEdited: [] };

function starterDocuments(): WorkspaceDocument[] {
  return [
    { name: "tactileButton", kind: "component", raw: JSON.parse(JSON.stringify(TACTILE_BUTTON_RAW)) as JsonObject },
    { name: "agimatorLogo", kind: "component", raw: JSON.parse(JSON.stringify(AGIMATOR_LOGO_RAW)) as JsonObject },
    { name: "studioRailTab", kind: "component", raw: JSON.parse(JSON.stringify(STUDIO_RAIL_TAB_RAW)) as JsonObject },
    { name: "agimatorFieldGuide", kind: "animation", raw: JSON.parse(JSON.stringify(HARDCOVER_BOOK_RAW)) as JsonObject },
    { name: "agimatorMedallion", kind: "animation", raw: JSON.parse(JSON.stringify(HERO_MEDALLION_RAW)) as JsonObject },
    { name: "releaseConfetti", kind: "animation", raw: JSON.parse(JSON.stringify(CONFETTI_BURST_RAW)) as JsonObject },
  ];
}

function starterTheme(): JsonObject {
  return JSON.parse(JSON.stringify(DEMO_THEME_RAW)) as JsonObject;
}

/**
 * Pure in-browser Agimator Studio engine backed by `studio/core` (`createRegistry`,
 * `Workspace`, `History`). Lets visitors open https://agimator.com/studio and build
 * immediately with zero local install, persisted in localStorage, while offering
 * 1-click connection to a local `npx agimator studio` bridge for real repo + MCP work.
 */
export class BrowserSandbox {
  private readonly registry = createRegistry();
  private workspace: Workspace;
  private history = new History();
  private savedDocs = new Map<string, string>();
  private savedTheme: string | null = null;
  private themeUndo: Array<{ label: string; before: JsonObject; after: JsonObject }> = [];
  private themeRedo: Array<{ label: string; before: JsonObject; after: JsonObject }> = [];

  constructor() {
    this.workspace = this.loadInitialWorkspace();
    this.markSaved();
  }

  private loadInitialWorkspace(): Workspace {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(SANDBOX_STORAGE_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw) as { documents?: WorkspaceDocument[]; theme?: JsonObject | null };
        if (Array.isArray(parsed.documents) && parsed.documents.length > 0) {
          return new Workspace(parsed.documents, parsed.theme ?? starterTheme());
        }
      }
    } catch {
      // Ignore corrupt localStorage and start fresh
    }
    return new Workspace(starterDocuments(), starterTheme());
  }

  private allDocuments(): WorkspaceDocument[] {
    return this.workspace.names().map((name) => this.workspace.get(name)!);
  }

  private persist(): void {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(
        SANDBOX_STORAGE_KEY,
        JSON.stringify({ documents: this.allDocuments(), theme: this.workspace.theme }),
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  private markSaved(): void {
    this.savedDocs = new Map(this.workspace.names().map((name) => [name, JSON.stringify(this.workspace.get(name)!.raw)]));
    this.savedTheme = this.workspace.theme ? JSON.stringify(this.workspace.theme) : null;
  }

  private dirty(): string[] {
    const names = new Set<string>();
    for (const name of this.workspace.names()) {
      if (JSON.stringify(this.workspace.get(name)!.raw) !== this.savedDocs.get(name)) names.add(name);
    }
    for (const name of this.savedDocs.keys()) {
      if (!this.workspace.get(name)) names.add(name);
    }
    if ((this.workspace.theme ? JSON.stringify(this.workspace.theme) : null) !== this.savedTheme) {
      names.add("theme");
    }
    return [...names].sort();
  }

  status(): Status {
    const lastThemeUndo = this.themeUndo[this.themeUndo.length - 1];
    return {
      canUndo: this.history.canUndo || this.themeUndo.length > 0,
      canRedo: this.history.canRedo || this.themeRedo.length > 0,
      undoLabel: this.history.undoLabel ?? lastThemeUndo?.label ?? null,
      dirty: this.dirty(),
      staged: EMPTY_STAGED,
    };
  }

  commands(): CommandSpec[] {
    return this.registry.list().map(({ name, title, doc, area, args, shortcut }) => ({
      name,
      title,
      doc,
      area,
      args,
      ...(shortcut ? { shortcut } : {}),
    }));
  }

  snapshot(): Status & { documents: WorkspaceDocument[]; theme: JsonObject | null; commands: CommandSpec[] } {
    return {
      ...this.status(),
      documents: this.allDocuments(),
      theme: this.workspace.theme,
      commands: this.commands(),
    };
  }

  getDocument(name: string): WorkspaceDocument | undefined {
    return this.workspace.get(name);
  }

  listDocuments(): WorkspaceDocument[] {
    return this.allDocuments();
  }

  theme(): JsonObject | null {
    return this.workspace.theme;
  }

  /** Replaces a document's raw JSON after validation, recording one undoable history step. */
  applyPatch(
    name: string,
    raw: JsonObject,
    label = `Update ${name}`,
  ): { ok: true; documents: Record<string, WorkspaceDocument | null>; status: Status } | { ok: false; error: string } {
    const cloned = JSON.parse(JSON.stringify(raw)) as JsonObject;
    cloned.name = name;
    const checked = checkDocument(cloned);
    if (checked.issues.length > 0) {
      return { ok: false, error: checked.issues.slice(0, 6).map((i) => `${i.path || "(doc)"}: ${i.message}`).join("; ") };
    }
    const kind: WorkspaceDocument["kind"] =
      typeof cloned.component === "object" && cloned.component !== null ? "component" : "animation";
    const before = this.workspace.snapshot([name]);
    this.workspace.put({ name, kind, raw: cloned });
    const after = this.workspace.snapshot([name]);
    this.history.record({ label, command: "document.patch", args: { doc: name }, before, after });
    this.persist();
    return { ok: true, documents: this.changedMap([name]), status: this.status() };
  }

  /** Runs an ordered batch of commands atomically (rolling back on failure). */
  runBatch(
    steps: Array<{ command: string; args?: Record<string, Json> }>,
  ): { ok: true; documents: Record<string, WorkspaceDocument | null>; results: Array<Json | undefined>; status: Status } | { ok: false; error: string } {
    const completed: number[] = [];
    const changed = new Set<string>();
    const results: Array<Json | undefined> = [];
    try {
      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i]!;
        const outcome = this.registry.run(this.workspace, this.history, step.command, step.args ?? {});
        completed.push(i);
        for (const name of outcome.changed) changed.add(name);
        results.push(outcome.result);
      }
      this.persist();
      return { ok: true, documents: this.changedMap([...changed]), results, status: this.status() };
    } catch (error) {
      // Roll back completed steps in reverse order
      for (let i = 0; i < completed.length; i += 1) {
        this.history.undo(this.workspace);
      }
      const msg = error instanceof CommandError ? error.message : (error as Error).message;
      return { ok: false, error: `Step ${completed.length} failed: ${msg}` };
    }
  }

  private changedMap(names: string[]): Record<string, WorkspaceDocument | null> {
    return Object.fromEntries(names.map((name) => [name, this.workspace.get(name) ?? null]));
  }

  run(command: string, args: Record<string, Json>): { ok: true; documents: Record<string, WorkspaceDocument | null>; result?: Json; status: Status } | { ok: false; error: string } {
    try {
      const outcome = this.registry.run(this.workspace, this.history, command, args);
      this.persist();
      return {
        ok: true,
        documents: this.changedMap(outcome.changed),
        ...(outcome.result !== undefined ? { result: outcome.result } : {}),
        status: this.status(),
      };
    } catch (error) {
      if (error instanceof CommandError) return { ok: false, error: error.message };
      return { ok: false, error: (error as Error).message };
    }
  }

  undo(): { documents: Record<string, WorkspaceDocument | null>; theme: JsonObject | null; status: Status } {
    if (this.themeUndo.length > 0 && !this.history.canUndo) {
      const step = this.themeUndo.pop()!;
      this.workspace.setTheme(step.before);
      this.themeRedo.push(step);
      this.persist();
      return { documents: {}, theme: this.workspace.theme, status: this.status() };
    }
    const names = this.history.undo(this.workspace);
    this.persist();
    return { documents: this.changedMap(names), theme: this.workspace.theme, status: this.status() };
  }

  redo(): { documents: Record<string, WorkspaceDocument | null>; theme: JsonObject | null; status: Status } {
    if (this.themeRedo.length > 0 && !this.history.canRedo) {
      const step = this.themeRedo.pop()!;
      this.workspace.setTheme(step.after);
      this.themeUndo.push(step);
      this.persist();
      return { documents: {}, theme: this.workspace.theme, status: this.status() };
    }
    const names = this.history.redo(this.workspace);
    this.persist();
    return { documents: this.changedMap(names), theme: this.workspace.theme, status: this.status() };
  }

  setTheme(nextTheme: JsonObject, label = "Edit theme"): { ok: true; theme: JsonObject | null; status: Status } | { ok: false; error: string } {
    const checked = checkTheme(nextTheme);
    if (checked.issues.length > 0 || !checked.theme) {
      const first = checked.issues[0];
      return { ok: false, error: first ? `${first.path || "theme"}: ${first.message}` : "Invalid theme" };
    }
    const before = this.workspace.theme ? (JSON.parse(JSON.stringify(this.workspace.theme)) as JsonObject) : null;
    const issues = this.workspace.setTheme(nextTheme);
    if (issues.length > 0) return { ok: false, error: issues[0]!.message };
    if (before && JSON.stringify(before) !== JSON.stringify(this.workspace.theme)) {
      this.themeUndo.push({ label, before, after: JSON.parse(JSON.stringify(this.workspace.theme)) as JsonObject });
      if (this.themeUndo.length > 100) this.themeUndo.shift();
      this.themeRedo.length = 0;
    }
    this.persist();
    return { ok: true, theme: this.workspace.theme, status: this.status() };
  }

  save(): { status: Status } {
    this.persist();
    this.markSaved();
    return { status: this.status() };
  }

  /** Loads ONLY the shared `.agim` document (and optional theme) from a `#share=` URL without mixing in starter demos. */
  loadSharedDocument(doc: WorkspaceDocument, theme?: JsonObject | null): Status & { documents: WorkspaceDocument[]; theme: JsonObject | null; commands: CommandSpec[] } {
    const clonedDoc = JSON.parse(JSON.stringify(doc)) as WorkspaceDocument;
    const nextTheme = theme ? (JSON.parse(JSON.stringify(theme)) as JsonObject) : starterTheme();
    this.workspace = new Workspace([clonedDoc], nextTheme);
    this.history = new History();
    this.themeUndo = [];
    this.themeRedo = [];
    this.markSaved();
    return this.snapshot();
  }

  /**
   * Imports a shared or Explore `.agim` document into the current sandbox workspace without
   * discarding existing documents. Merges any missing theme tokens and picks a non-colliding
   * camelCase name if a different document already uses the same name.
   */
  importSharedDocument(
    doc: WorkspaceDocument,
    theme?: JsonObject | null,
    opts?: { asCopy?: boolean },
  ): { docName: string; reused: boolean; snapshot: Status & { documents: WorkspaceDocument[]; theme: JsonObject | null; commands: CommandSpec[] } } {
    if (theme && this.workspace.theme) {
      const merged = JSON.parse(JSON.stringify(this.workspace.theme)) as JsonObject;
      for (const section of ["colors", "fonts", "textStyles", "radii", "spacing", "shadows", "motion"] as const) {
        const incoming = theme[section];
        if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) continue;
        const target = (merged[section] && typeof merged[section] === "object" && !Array.isArray(merged[section])
          ? merged[section]
          : {}) as JsonObject;
        let changed = false;
        for (const [k, v] of Object.entries(incoming as JsonObject)) {
          if (!(k in target)) {
            target[k] = JSON.parse(JSON.stringify(v));
            changed = true;
          }
        }
        if (changed) merged[section] = target;
      }
      this.workspace.setTheme(merged);
    }

    const baseName = doc.name.replace(/[^a-zA-Z0-9_]/g, "") || "importedCreation";
    const incomingRawJson = JSON.stringify(doc.raw);
    let targetName = baseName;
    const existing = this.workspace.get(targetName);
    let reused = false;
    if (existing && !opts?.asCopy && JSON.stringify(existing.raw) === incomingRawJson) {
      reused = true;
    } else if (existing) {
      let suffix = 2;
      while (this.workspace.get(`${baseName}${suffix}`)) suffix += 1;
      targetName = `${baseName}${suffix}`;
    }

    if (!reused) {
      const clonedRaw = JSON.parse(JSON.stringify(doc.raw)) as JsonObject;
      clonedRaw.name = targetName;
      const before = this.workspace.snapshot([targetName]);
      this.workspace.put({ name: targetName, kind: doc.kind, raw: clonedRaw });
      const after = this.workspace.snapshot([targetName]);
      this.history.record({
        label: `Import ${targetName} from Explore`,
        command: "explore.import",
        args: { name: targetName },
        before,
        after,
      });
      this.persist();
    }
    return { docName: targetName, reused, snapshot: this.snapshot() };
  }

  reset(): Status & { documents: WorkspaceDocument[]; theme: JsonObject | null; commands: CommandSpec[] } {
    try {
      if (typeof localStorage !== "undefined") localStorage.removeItem(SANDBOX_STORAGE_KEY);
    } catch {
      // ignore
    }
    this.workspace = new Workspace(starterDocuments(), starterTheme());
    this.history = new History();
    this.themeUndo = [];
    this.themeRedo = [];
    this.markSaved();
    return this.snapshot();
  }
}
