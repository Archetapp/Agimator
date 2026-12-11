const LINE_WIDTH = 120;

const KEY_ORDER: Record<string, string[]> = {
  document: ["$schema", "agim", "bba", "name", "doc", "fps", "params", "targets", "nodes", "component", "scene3d", "timelines", "sequences", "reduceMotion"],
  node: ["type", "doc", "x", "y", "width", "height", "cornerRadius", "fill", "widthScale", "count", "seed", "start", "life", "let", "shape", "props"],
  param: ["default", "min", "max", "doc"],
  timeline: ["doc", "duration", "tracks", "cues"],
  track: ["target", "prop", "colorSpace", "hueMode", "keys", "doc"],
  cue: ["at", "emit", "value", "doc"],
};

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function ordered(object: { [key: string]: Json }, order: string[] | undefined): { [key: string]: Json } {
  if (!order) return object;
  const keys = Object.keys(object).sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib);
  });
  return Object.fromEntries(keys.map((key) => [key, object[key]!]));
}

function mapValues(object: Json, transform: (value: Json) => Json): Json {
  if (!object || typeof object !== "object" || Array.isArray(object)) return object;
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, transform(value)]));
}

function isPlainObject(value: Json): value is { [key: string]: Json } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Puts a document's fields in the canonical order, so diffs only show real changes. */
export function canonicalizeDocument(json: Json): Json {
  if (!isPlainObject(json)) return json;
  const doc = { ...json };
  doc.params = mapValues(doc.params ?? null, (param) => (isPlainObject(param) ? ordered(param, KEY_ORDER.param) : param));
  if (doc.params === null) delete doc.params;
  if (isPlainObject(doc.nodes ?? null)) doc.nodes = mapValues(doc.nodes!, (node) => (isPlainObject(node) ? ordered(node, KEY_ORDER.node) : node));
  if (doc.timelines !== undefined) doc.timelines = mapValues(doc.timelines, (timeline) => {
    if (!isPlainObject(timeline)) return timeline;
    const result = ordered(timeline, KEY_ORDER.timeline);
    if (Array.isArray(result.tracks)) result.tracks = result.tracks.map((track) => (isPlainObject(track) ? ordered(track, KEY_ORDER.track) : track));
    if (Array.isArray(result.cues)) result.cues = result.cues.map((cue) => (isPlainObject(cue) ? ordered(cue, KEY_ORDER.cue) : cue));
    return result;
  });
  return ordered(doc, KEY_ORDER.document);
}

function inline(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(", ")}]`;
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    return `{ ${entries.map(([key, item]) => `${JSON.stringify(key)}: ${inline(item)}`).join(", ")} }`;
  }
  return JSON.stringify(value);
}

function print(value: Json, indent: string, prefixLength: number): string {
  const flat = inline(value);
  const isContainer = Array.isArray(value) || isPlainObject(value);
  if (!isContainer || indent.length + prefixLength + flat.length <= LINE_WIDTH) return flat;
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    return `[\n${value.map((item) => inner + print(item, inner, 0)).join(",\n")}\n${indent}]`;
  }
  const lines = Object.entries(value as { [key: string]: Json }).map(([key, item]) => {
    const prefix = `${JSON.stringify(key)}: `;
    return inner + prefix + print(item, inner, prefix.length);
  });
  return `{\n${lines.join(",\n")}\n${indent}}`;
}

/**
 * Prints JSON the one way every tool writes it: a container stays on one
 * line when it fits in 120 columns, otherwise each child goes on its own line.
 */
export function printJson(value: unknown): string {
  return `${print(value as Json, "", 0)}\n`;
}

/** Formats a `.bba.json` file's text. */
export function formatDocumentText(text: string): string {
  return printJson(canonicalizeDocument(JSON.parse(text) as Json));
}
