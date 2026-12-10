import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { formatDocumentText } from "../../tools/bba/format.js";
import type { JsonObject } from "./json.js";
import { Workspace, type DocumentKind, type WorkspaceDocument } from "./workspace.js";

/** Where each kind of document lives in the Agimator workspace. */
export const FOLDERS: Record<DocumentKind, string> = { component: "components", animation: "animations" };

const DOC_EXTENSIONS = [".agim", ".bba.json"] as const;

export interface AgimatorConfig {
  name?: string;
  theme?: string;
  bundle?: string;
  codegen?: {
    ts?: string;
    swift?: string;
    kotlin?: string;
  };
}

export function readAgimatorConfig(root: string): AgimatorConfig | null {
  const path = join(root, "agimator.config.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as AgimatorConfig;
  } catch {
    return null;
  }
}

/**
 * Resolves the active Agimator workspace root:
 * 1. Explicit `--root` argument or `AGIMATOR_ROOT` env var
 * 2. Nearest ancestor of `process.cwd()` containing `agimator.config.json`
 * 3. `process.cwd()` if it directly contains `components/`, `animations/`, or `theme/`
 * 4. Fallback to `packageRoot` (when running inside the Agimator repo itself)
 */
export function resolveWorkspaceRoot(packageRoot: string, explicitRoot?: string): string {
  if (explicitRoot) return resolve(explicitRoot);
  if (process.env.AGIMATOR_ROOT) return resolve(process.env.AGIMATOR_ROOT);

  let current = resolve(process.cwd());
  while (true) {
    if (existsSync(join(current, "agimator.config.json"))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  const cwd = resolve(process.cwd());
  if (["components", "animations", "theme"].some((dir) => existsSync(join(cwd, dir)))) {
    return cwd;
  }
  return packageRoot;
}

/** Finds the workspace's theme file, supporting `agimator.config.json`, `agimator.theme.json`, legacy `brainblast.theme.json`, or any `theme/*.theme.json`. */
export function findThemePath(root: string): string | null {
  const config = readAgimatorConfig(root);
  if (config?.theme) {
    const configured = resolve(root, config.theme);
    if (existsSync(configured)) return configured;
  }
  for (const candidate of ["theme/agimator.theme.json", "theme/brainblast.theme.json"]) {
    const full = join(root, candidate);
    if (existsSync(full)) return full;
  }
  const themeDir = join(root, "theme");
  if (existsSync(themeDir)) {
    const found = readdirSync(themeDir).filter((file) => file.endsWith(".theme.json")).sort()[0];
    if (found) return join(themeDir, found);
  }
  return null;
}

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
    const absFolder = join(root, folder);
    if (!existsSync(absFolder)) continue;
    for (const file of readdirSync(absFolder).filter(isAgimatorDocumentFile).sort()) {
      const raw = JSON.parse(readFileSync(join(absFolder, file), "utf8")) as JsonObject;
      documents.push({ name: stripDocumentExtension(file), kind, raw });
    }
  }
  const themeFile = findThemePath(root);
  const theme = themeFile ? (JSON.parse(readFileSync(themeFile, "utf8")) as JsonObject) : null;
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
      mkdirSync(dirname(path), { recursive: true });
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

/** Writes the workspace theme back to its theme file (defaulting to `theme/agimator.theme.json`), formatted. */
export function saveTheme(workspace: Workspace, root: string): string | null {
  if (!workspace.theme) return null;
  const path = findThemePath(root) ?? join(root, "theme/agimator.theme.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(workspace.theme, null, 2)}\n`);
  return path;
}
