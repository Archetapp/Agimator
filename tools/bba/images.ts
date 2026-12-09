import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** An issue in the same shape `checkDocument` reports. */
interface Issue {
  path: string;
  message: string;
}

/**
 * The bundle's images (spec components §3.6): `images/<name>.png`, each
 * listed in `images/images.json`, by name. Problems name a file that is
 * missing, unlisted or not a PNG.
 */
export function readImages(root: string): { images: Map<string, Buffer>; problems: string[] } {
  const folder = join(root, "images");
  const images = new Map<string, Buffer>();
  const problems: string[] = [];
  if (!existsSync(folder)) return { images, problems };
  const manifest = JSON.parse(readFileSync(join(folder, "images.json"), "utf8")) as { images?: Record<string, unknown> };
  const listed = Object.keys(manifest.images ?? {}).sort();
  const files = readdirSync(folder).filter((file) => file !== "images.json" && !file.startsWith("."));
  for (const file of files) {
    const name = file.replace(/\.png$/, "");
    if (!file.endsWith(".png")) problems.push(`images/${file}: only PNG images are bundled`);
    else if (!listed.includes(name)) problems.push(`images/${file}: not listed in images/images.json`);
  }
  for (const name of listed) {
    const path = join(folder, `${name}.png`);
    if (!/^[a-z][A-Za-z0-9]*$/.test(name)) problems.push(`images/images.json: "${name}" must be camelCase`);
    if (!existsSync(path)) {
      problems.push(`images/images.json: "${name}" has no images/${name}.png`);
      continue;
    }
    const bytes = readFileSync(path);
    if (!bytes.subarray(0, 8).equals(PNG)) problems.push(`images/${name}.png: not a PNG file`);
    else images.set(name, bytes);
  }
  return { images, problems };
}

/** Every image name a document's parts or variants draw (`src` values that are not `=prop`), with where. */
function imageReferences(value: unknown, path: string, found: Array<{ path: string; name: string }>): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => imageReferences(item, `${path}[${index}]`, found));
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, child] of Object.entries(value)) {
    const where = path ? `${path}.${key}` : key;
    if ((key === "src" || key.endsWith(".src")) && typeof child === "string" && !child.startsWith("=")) found.push({ path: where, name: child });
    else imageReferences(child, where, found);
  }
}

/** Issues for image names the document draws that `images/` doesn't have. */
export function unknownImages(text: string, names: Set<string>): Issue[] {
  const found: Array<{ path: string; name: string }> = [];
  imageReferences((JSON.parse(text) as { component?: unknown }).component, "component", found);
  return found.filter(({ name }) => !names.has(name)).map(({ path, name }) => ({ path, message: `No image named "${name}" in images/` }));
}
