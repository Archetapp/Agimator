import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatDocumentText } from "../../tools/bba/format.js";
import type { JsonObject } from "./json.js";
import { Workspace, type DocumentKind, type WorkspaceDocument } from "./workspace.js";

/** Where each kind of document lives in the Agimator workspace. */
export const FOLDERS: Record<DocumentKind, string> = { component: "components", animation: "animations" };

const DOC_EXTENSIONS = [".agim", ".bba.json"] as const;

export function isAgimatorDocumentFile(filename: string): boolean {
  return DOC_EXTENSIONS.some((ext) => filename.endsWith(ext));
}

export function stripDocumentExtension(filename: string): string {
  for (const ext of DOC_EXTENSIONS) {
    if (filename.endsWith(ext)) return filename.slice(0, -ext.length);
  }
  return filename;
}

/** Reads `components/`, `animations/` (both `.agim` and legacy `.bba.json`) and the theme into a workspace. */
export function loadWorkspace(root: string): Workspace {
  const documents: WorkspaceDocument[] = [];
  for (const [kind, folder] of Object.entries(FOLDERS) as Array<[DocumentKind, string]>) {
    for (const file of readdirSync(join(root, folder)).filter(isAgimatorDocumentFile).sort()) {
      const raw = JSON.parse(readFileSync(join(root, folder, file), "utf8")) as JsonObject;
      documents.push({ name: stripDocumentExtension(file), kind, raw });
    }
  }
  const themeFile = join(root, "theme/brainblast.theme.json");
  const theme = existsSync(themeFile) ? (JSON.parse(readFileSync(themeFile, "utf8")) as JsonObject) : null;
  return new Workspace(documents, theme);
}

/** The path a document is saved at (preserves existing `.bba.json` if present; new documents default to `.agim`). */
export function documentPath(root: string, document: Pick<WorkspaceDocument, "name" | "kind">): string {
  const folder = join(root, FOLDERS[document.kind]);
  const legacy = join(folder, `${document.name}.bba.json`);
  if (existsSync(legacy)) return legacy;
  return join(folder, `${document.name}.agim`);
}

/**
 * Writes the named documents, formatted, and deletes the files of any that
 * no longer exist. Returns the paths written or deleted.
 */
export function saveDocuments(workspace: Workspace, root: string, names: string[]): string[] {
  const touched: string[] = [];
  for (const name of names) {
    const document = workspace.get(name);
    if (document) {
      const path = documentPath(root, document);
      writeFileSync(path, formatDocumentText(JSON.stringify(document.raw)));
      touched.push(path);
      continue;
    }
    for (const folder of Object.values(FOLDERS)) {
      for (const ext of DOC_EXTENSIONS) {
        const path = join(root, folder, `${name}${ext}`);
        if (existsSync(path)) {
          rmSync(path);
          touched.push(path);
        }
      }
    }
  }
  return touched;
}

/** Writes the workspace theme back to `theme/brainblast.theme.json`, formatted. */
export function saveTheme(workspace: Workspace, root: string): string | null {
  if (!workspace.theme) return null;
  const path = join(root, "theme/brainblast.theme.json");
  writeFileSync(path, `${JSON.stringify(workspace.theme, null, 2)}\n`);
  return path;
}
