import { checkDocument } from "./load.js";
import { checkTheme, type Theme } from "./theme.js";
import type { Document, Issue } from "./types.js";

/** The app's one animator file: its theme and every component and animation. See `spec/bundle.md`. */
export interface Bundle {
  version: string;
  theme: Theme;
  documents: Record<string, Document>;
}

/** A bundle that failed to load, with every problem found. */
export class BundleError extends Error {
  constructor(readonly issues: Issue[]) {
    super(issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"));
  }
}

/** Checks a parsed bundle and gives every document the bundle's theme. Throws `BundleError`. */
export function checkBundle(json: unknown): Bundle {
  const issues: Issue[] = [];
  if (typeof json !== "object" || json === null || Array.isArray(json)) throw new BundleError([{ path: "", message: "A bundle must be a JSON object" }]);
  const raw = json as Record<string, unknown>;
  if (raw.bbaBundle !== 0) issues.push({ path: "bbaBundle", message: "This runtime reads bundle version 0" });
  const { theme, issues: themeIssues } = checkTheme(raw.theme);
  issues.push(...themeIssues.map((issue) => ({ path: `theme.${issue.path}`, message: issue.message })));
  const documents: Record<string, Document> = {};
  const rawDocuments = typeof raw.documents === "object" && raw.documents !== null ? (raw.documents as Record<string, unknown>) : {};
  for (const [name, value] of Object.entries(rawDocuments)) {
    const { doc, issues: docIssues } = checkDocument(value);
    issues.push(...docIssues.map((issue) => ({ path: `documents.${name}.${issue.path}`, message: issue.message })));
    if (doc && theme) documents[name] = { ...doc, theme };
  }
  if (issues.length > 0 || !theme) throw new BundleError(issues);
  return { version: typeof raw.version === "string" ? raw.version : "", theme, documents };
}

/** Parses and checks an `agimator.bundle.json` (or legacy `.bba`) file's text. */
export function loadBundle(text: string): Bundle {
  return checkBundle(JSON.parse(text));
}
