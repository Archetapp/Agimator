// The file and workspace side of glTF interchange (spec/scene3d.md §5.7), shared by `agimator gltf` and the MCP
// tools: reads glTF files next to their external buffers, turns import and retarget results into workspace command
// steps, and exports a workspace document with its theme.

import { readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { blankAnimation } from "../../studio/core/commands-document.js";
import { checkDocument, checkTheme, themeColorResolver, type Document } from "../../web/src/index.js";
import {
  exportAgimToGltf,
  importGltfToAgim,
  loadGltfAsset,
  replaceDocumentPatch,
  retargetGltfClip,
  type GltfAsset,
  type GltfExportOptions,
  type GltfExportResult,
  type GltfImportOptions,
  type GltfImportResult,
  type RetargetOptions,
  type RetargetResult,
} from "./gltf.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

export interface CommandStep {
  command: string;
  args: Record<string, Json>;
}

/** Reads a `.glb` / `.gltf` (relative paths from `root`), resolving external buffers beside it. */
export function readGltfAssetFile(root: string, file: string): GltfAsset {
  const abs = isAbsolute(file) ? file : resolve(root, file);
  const bytes = new Uint8Array(readFileSync(abs));
  return loadGltfAsset(bytes, (uri) => {
    const target = resolve(dirname(abs), uri);
    const rel = relative(dirname(abs), target);
    if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`Refusing buffer "${uri}" outside the model's folder`);
    return new Uint8Array(readFileSync(target));
  });
}

/** Imports a glTF file as a scene3d document. */
export function importGltfFile(root: string, file: string, options: GltfImportOptions): GltfImportResult {
  return importGltfToAgim(readGltfAssetFile(root, file), options);
}

/** Commands that create `name` as a new animation document holding `raw` (create, then replace its blank body). */
export function createDocumentSteps(name: string, raw: Record<string, Json>): CommandStep[] {
  const blank = blankAnimation(name, String(raw.doc ?? ""));
  return [
    { command: "document.create", args: { name, kind: "animation", about: String(raw.doc ?? "") } },
    { command: "patch.apply", args: { doc: name, patch: replaceDocumentPatch(blank as Record<string, Json>, raw), label: "Import glTF" } },
  ];
}

export interface RetargetIntoOptions extends RetargetOptions {
  /** Also add a looping state that plays the new timeline over `state` (default true). */
  addState?: boolean;
}

/** Retargets a clip onto a workspace document and returns the patch steps that add its timeline (and state). */
export function retargetIntoDocument(
  docName: string,
  raw: Record<string, Json>,
  source: GltfAsset,
  options: RetargetIntoOptions = {},
): { result: RetargetResult; steps: CommandStep[] } {
  const checked = checkDocument(raw);
  if (!checked.doc) throw new Error(`"${docName}" doesn't validate: ${checked.issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  const result = retargetGltfClip(checked.doc, source, options);
  const ops: Json[] = [];
  if (!raw.timelines) ops.push({ op: "add", path: "/timelines", value: {} });
  ops.push({ op: "add", path: `/timelines/${result.name}`, value: result.timeline });
  if (options.addState !== false) {
    const scene = raw.scene3d as Json;
    const base = options.state ?? scene.initialState ?? Object.keys(scene.states ?? {})[0];
    const baseState = base ? scene.states?.[base] : undefined;
    if (!scene.states) ops.push({ op: "add", path: "/scene3d/states", value: {} });
    ops.push({
      op: "add",
      path: `/scene3d/states/${result.name}`,
      value: { ...(baseState?.nodes ? { nodes: baseState.nodes } : {}), ...(baseState?.materials ? { materials: baseState.materials } : {}), timeline: result.name },
    });
  }
  return { result, steps: [{ command: "patch.apply", args: { doc: docName, patch: ops, label: `Retarget ${result.name}` } }] };
}

/** Exports a workspace document (with the workspace theme's colors and materials) as a `.glb`. */
export function exportWorkspaceDocument(doc: Document, themeRaw: Record<string, Json> | null, options: Omit<GltfExportOptions, "resolveColor" | "theme"> = {}): GltfExportResult {
  const theme = themeRaw ? checkTheme(themeRaw).theme : null;
  return exportAgimToGltf(doc, {
    ...options,
    ...(theme ? { resolveColor: themeColorResolver(theme, "light"), theme } : {}),
  });
}

/** One-paragraph summaries for the CLI and MCP. */
export function importSummary(name: string, r: GltfImportResult): string {
  const s = r.stats;
  const clipList = Object.entries(r.clips).map(([from, to]) => (from === to ? to : `${to} (from "${from}")`));
  return [
    `Imported "${name}": ${s.joints} joints, ${s.meshes} meshes (${s.vertices.toLocaleString()} vertices, ${s.triangles.toLocaleString()} triangles), ${s.materials} materials, ${s.clips} clips.`,
    clipList.length > 0 ? `Clips → states: ${clipList.join(", ")}; initial state "${r.raw.scene3d.initialState}".` : `No clips; the document rests in state "rest".`,
    ...(r.warnings.length > 0 ? ["Warnings:", ...r.warnings.map((w) => `- ${w}`)] : []),
  ].join("\n");
}

export function retargetSummary(docName: string, r: RetargetResult, addedState: boolean): string {
  const pairs = Object.entries(r.mapped).map(([t, s]) => `${t} ← ${s}`);
  return [
    `Retargeted "${r.name}" onto "${docName}" (${r.timeline.duration} frames, ${r.timeline.tracks.length} tracks)${addedState ? ` and added state "${r.name}"` : ""}.`,
    `Mapped ${pairs.length}: ${pairs.join(", ")}.`,
    ...(r.unmappedTarget.length > 0 ? [`Joints left at their state pose: ${r.unmappedTarget.join(", ")} (map them with map: {"<source bone>": "<joint>"}).`] : []),
    ...(r.unmappedSource.length > 0 ? [`Unused source bones: ${r.unmappedSource.slice(0, 30).join(", ")}${r.unmappedSource.length > 30 ? ", …" : ""}.`] : []),
    ...(r.warnings.length > 0 ? ["Warnings:", ...r.warnings.map((w) => `- ${w}`)] : []),
  ].join("\n");
}
