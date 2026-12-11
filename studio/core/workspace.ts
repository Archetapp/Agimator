import { checkDocument, checkTheme, type Issue, type Theme } from "../../web/src/index.js";
import { clone, isObject, type JsonObject } from "./json.js";

/** What a document is: a component (has a `component` block) or an animation. */
export type DocumentKind = "component" | "animation";

/** One `.bba.json` source file, as JSON. */
export interface WorkspaceDocument {
  name: string;
  kind: DocumentKind;
  raw: JsonObject;
}

/** The kind a document's JSON says it is. */
export function documentKind(raw: JsonObject): DocumentKind {
  return isObject(raw.component) ? "component" : "animation";
}

/** Every `token:` path in a document. */
export function documentTokens(raw: JsonObject): string[] {
  return [...new Set([...JSON.stringify(raw).matchAll(/"token:([A-Za-z0-9.]+)[ "]/g)].map((match) => match[1]!))];
}

/**
 * Every component and animation, and the theme, held in memory. Commands
 * change it; the files layer reads it from and writes it to the source
 * folders. Nothing here touches the disk, so it also runs in the browser.
 */
export class Workspace {
  private readonly documents = new Map<string, WorkspaceDocument>();
  private checkedTheme: Theme | undefined;
  theme: JsonObject | null;

  constructor(documents: WorkspaceDocument[], theme: JsonObject | null = null) {
    this.theme = theme;
    for (const document of documents) this.documents.set(document.name, document);
    if (theme) this.checkedTheme = checkTheme(theme).theme;
  }

  /** Updates the in-memory theme after checking it. Returns validation issues if invalid. */
  setTheme(next: JsonObject): Issue[] {
    const { theme, issues } = checkTheme(next);
    if (issues.length > 0 || !theme) return issues;
    this.theme = clone(next);
    this.checkedTheme = theme;
    return [];
  }

  /** Document names, sorted, optionally of one kind. */
  names(kind?: DocumentKind): string[] {
    return [...this.documents.values()].filter((doc) => !kind || doc.kind === kind).map((doc) => doc.name).sort();
  }

  get(name: string): WorkspaceDocument | undefined {
    return this.documents.get(name);
  }

  /** Replaces or adds a document. */
  put(document: WorkspaceDocument): void {
    this.documents.set(document.name, document);
  }

  remove(name: string): void {
    this.documents.delete(name);
  }

  /** Copies of the named documents (undefined where missing), for undo. */
  snapshot(names: Iterable<string>): Map<string, WorkspaceDocument | undefined> {
    const copies = new Map<string, WorkspaceDocument | undefined>();
    for (const name of names) copies.set(name, clone(this.documents.get(name)));
    return copies;
  }

  /** Puts back documents from a snapshot; undefined entries are removed. */
  restore(snapshot: Map<string, WorkspaceDocument | undefined>): void {
    for (const [name, document] of snapshot) {
      if (document) this.documents.set(name, clone(document));
      else this.documents.delete(name);
    }
  }

  /** Problems with a document: the runtime's own checks, its name, and tokens the theme lacks. */
  check(document: WorkspaceDocument): Issue[] {
    const { issues } = checkDocument(document.raw);
    if (issues.length > 0) return issues;
    if (document.raw.name !== document.name) return [{ path: "name", message: `Must be "${document.name}"` }];
    if (documentKind(document.raw) !== document.kind) return [{ path: "component", message: `A ${document.kind} document must ${document.kind === "component" ? "have" : "not have"} a component block` }];
    if (!this.checkedTheme) return [];
    const theme = this.checkedTheme;
    const hasToken = (token: string) =>
      token in theme.colors ||
      token in theme.textStyles ||
      Boolean(theme.radii && token in theme.radii) ||
      Boolean(theme.spacing && token in theme.spacing) ||
      Boolean(theme.shadows && token in theme.shadows) ||
      Boolean(theme.motion && token in theme.motion) ||
      Boolean(theme.materials && token in theme.materials);
    return documentTokens(document.raw)
      .filter((token) => !hasToken(token))
      .map((token) => ({ path: `token:${token}`, message: "The theme has no color, text style, radius, spacing, shadow, motion preset, or material with this name" }));
  }
}
