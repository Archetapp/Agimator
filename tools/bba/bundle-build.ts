import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findThemePath } from "../../studio/core/files.js";
import { checkBundle, checkTheme, type Issue } from "../../web/src/index.js";

/** Every `token:` path a file uses. */
export function fileTokens(text: string): string[] {
  return [...new Set([...text.matchAll(/"token:([A-Za-z0-9.]+)"/g)].map((match) => match[1]!))];
}

/** The theme file's parsed content (or null if the workspace has no theme file yet). */
export function readTheme(root: string): unknown {
  const themePath = findThemePath(root);
  if (!themePath) return null;
  return JSON.parse(readFileSync(themePath, "utf8"));
}

/** Tokens in `text` that the theme has no color, text style, radius, spacing, shadow, or motion preset for. */
export function unknownTokens(text: string, theme: unknown): Issue[] {
  if (!theme) return [];
  const { theme: checked } = checkTheme(theme);
  if (!checked) return [{ path: "theme", message: "Workspace theme file is not a valid Agimator theme" }];
  const hasToken = (token: string) =>
    token in checked.colors ||
    token in checked.textStyles ||
    Boolean(checked.radii && token in checked.radii) ||
    Boolean(checked.spacing && token in checked.spacing) ||
    Boolean(checked.shadows && token in checked.shadows) ||
    Boolean(checked.motion && token in checked.motion) ||
    Boolean(checked.materials && token in checked.materials);
  return fileTokens(text)
    .filter((token) => !hasToken(token))
    .map((token) => ({ path: `token:${token}`, message: "The theme has no color, text style, radius, spacing, shadow, motion preset, or material with this name" }));
}

/** The bundle text: the theme plus every file in `animations/` and `components/`, checked. */
export function bundleText(root: string): string {
  const pkgPath = join(root, "package.json");
  const version = existsSync(pkgPath)
    ? String((JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string }).version ?? "0.1.0")
    : "0.1.0";
  const documents: Record<string, unknown> = {};
  for (const folder of ["animations", "components"]) {
    const absFolder = join(root, folder);
    if (!existsSync(absFolder)) continue;
    for (const file of readdirSync(absFolder).filter((name) => name.endsWith(".agim") || name.endsWith(".bba.json")).sort()) {
      const { $schema: _schema, ...json } = JSON.parse(readFileSync(join(absFolder, file), "utf8")) as Record<string, unknown>;
      documents[json.name as string] = json;
    }
  }
  const theme = readTheme(root);
  if (!theme) throw new Error("No workspace theme file found (expected theme/agimator.theme.json)");
  const bundle = { bbaBundle: 0, version, theme, documents };
  checkBundle(bundle);
  return `${JSON.stringify(bundle)}\n`;
}
