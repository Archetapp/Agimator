import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkBundle, checkTheme, type Issue } from "../../web/src/index.js";

/** Every `token:` path a file uses. */
export function fileTokens(text: string): string[] {
  return [...new Set([...text.matchAll(/"token:([A-Za-z0-9.]+)"/g)].map((match) => match[1]!))];
}

/** The theme file's parsed content. */
export function readTheme(root: string): unknown {
  return JSON.parse(readFileSync(join(root, "theme/brainblast.theme.json"), "utf8"));
}

/** Tokens in `text` that the theme has no color, text style, radius, spacing, shadow, or motion preset for. */
export function unknownTokens(text: string, theme: unknown): Issue[] {
  const { theme: checked } = checkTheme(theme);
  if (!checked) return [{ path: "theme", message: "theme/brainblast.theme.json is not a valid theme" }];
  const hasToken = (token: string) =>
    token in checked.colors ||
    token in checked.textStyles ||
    Boolean(checked.radii && token in checked.radii) ||
    Boolean(checked.spacing && token in checked.spacing) ||
    Boolean(checked.shadows && token in checked.shadows) ||
    Boolean(checked.motion && token in checked.motion);
  return fileTokens(text)
    .filter((token) => !hasToken(token))
    .map((token) => ({ path: `token:${token}`, message: "The theme has no color, text style, radius, spacing, shadow, or motion preset with this name" }));
}

/** The `brainblast.bba` text: the theme plus every file in `animations/` and `components/`, checked. */
export function bundleText(root: string): string {
  const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;
  const documents: Record<string, unknown> = {};
  for (const folder of ["animations", "components"]) {
    for (const file of readdirSync(join(root, folder)).filter((name) => name.endsWith(".agim") || name.endsWith(".bba.json")).sort()) {
      const { $schema: _schema, ...json } = JSON.parse(readFileSync(join(root, folder, file), "utf8")) as Record<string, unknown>;
      documents[json.name as string] = json;
    }
  }
  const bundle = { bbaBundle: 0, version, theme: readTheme(root), documents };
  checkBundle(bundle);
  return `${JSON.stringify(bundle)}\n`;
}
