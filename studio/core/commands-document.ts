import { CommandError, DOCUMENT_KINDS, requireName, type Command } from "./registry.js";
import { applyPatch } from "./patch.js";
import { clone, type JsonObject } from "./json.js";
import type { DocumentKind } from "./workspace.js";

function defaultFillForTheme(theme: JsonObject | null | undefined): string {
  const colors = theme && typeof theme.colors === "object" && theme.colors !== null && !Array.isArray(theme.colors)
    ? (theme.colors as Record<string, unknown>)
    : null;
  if (!colors) return "#3b82f6";
  if ("shared.button.primaryBackground" in colors) return "token:shared.button.primaryBackground";
  if ("accent.primary" in colors) return "token:accent.primary";
  const first = Object.keys(colors)[0];
  return first ? `token:${first}` : "#3b82f6";
}

/** A small valid component to start from: one rounded rect with an idle state. */
export function blankComponent(name: string, doc = "", fill = "token:shared.button.primaryBackground"): JsonObject {
  return {
    $schema: "../spec/bba.schema.json",
    agim: 0,
    name,
    doc,
    fps: 60,
    component: {
      props: {},
      width: "hug",
      height: "hug",
      parts: { box: { type: "rect", width: 120, height: 48, cornerRadius: 12, fill } },
      states: { idle: {} },
      machine: [{ state: "idle" }],
    },
  };
}

/** A small valid animation to start from: one shape that springs in. */
export function blankAnimation(name: string, doc = "", fill = "token:shared.button.primaryBackground"): JsonObject {
  return {
    $schema: "../spec/bba.schema.json",
    agim: 0,
    name,
    doc,
    fps: 60,
    params: { unit: { default: 1, doc: "Screen points per design point" } },
    nodes: { badge: { type: "ellipse", x: 0, y: 0, width: "60u", height: "60u", fill } },
    timelines: {
      main: { duration: 45, tracks: [{ target: "badge", prop: "scale", keys: [[0, 0, "spring(0.6)"], [30, 1]] }], cues: [{ at: 0, emit: "started" }] },
    },
    reduceMotion: "skipToEnd",
  };
}

const docArg = { type: "string", doc: "The document's name" } as const;

/** Commands that make, copy, describe, patch and delete whole documents. */
export const documentCommands: Command[] = [
  {
    name: "document.create",
    title: "New document",
    area: "document",
    doc: "Makes a new component or animation from a small valid starting point.",
    shortcut: "⌘N",
    args: {
      name: { type: "string", doc: "camelCase name; also the file name" },
      kind: { type: "string", doc: "component or animation", values: DOCUMENT_KINDS },
      about: { type: "string", doc: "What it is, for the file's doc line", optional: true },
    },
    run(context, args) {
      const name = requireName(args.name, "name");
      const kind = args.kind as DocumentKind;
      const fill = defaultFillForTheme(context.workspace.theme);
      const raw = kind === "component" ? blankComponent(name, String(args.about ?? ""), fill) : blankAnimation(name, String(args.about ?? ""), fill);
      context.create({ name, kind, raw });
    },
  },
  {
    name: "document.duplicate",
    title: "Duplicate document",
    area: "document",
    doc: "Copies a document under a new name.",
    args: { doc: docArg, as: { type: "string", doc: "The copy's camelCase name" } },
    run(context, args) {
      const source = context.workspace.get(String(args.doc));
      if (!source) throw new CommandError(`No document named "${String(args.doc)}"`);
      const name = requireName(args.as, "as");
      context.create({ name, kind: source.kind, raw: { ...clone(source.raw), name } });
    },
  },
  {
    name: "document.delete",
    title: "Delete document",
    area: "document",
    doc: "Removes a document. Undo brings it back.",
    args: { doc: docArg },
    run(context, args) {
      context.remove(String(args.doc));
    },
  },
  {
    name: "document.setDoc",
    title: "Edit description",
    area: "document",
    doc: "Sets the document's doc line.",
    args: { doc: docArg, text: { type: "string", doc: "The new description" } },
    run(context, args) {
      context.edit(String(args.doc), (raw) => {
        raw.doc = String(args.text);
      });
    },
  },
  {
    name: "patch.apply",
    title: "Apply patch",
    area: "document",
    doc: "Applies a JSON Patch (RFC 6902) to one document. The result is checked like any command; a bad patch changes nothing.",
    args: { doc: docArg, patch: { type: "json", doc: "A list of {op, path, value?, from?} operations" }, label: { type: "string", doc: "What the change was, shown by undo (e.g. Move face)", optional: true } },
    run(context, args) {
      context.edit(String(args.doc), (raw) => {
        applyPatch(raw, args.patch ?? null);
        if (raw.name !== args.doc) throw new CommandError("A patch can't rename the document; use document.duplicate");
      });
    },
  },
];
