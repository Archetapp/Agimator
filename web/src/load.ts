import { COLOR_SPACES, isColorSpace, isHueMode } from "./color-space.js";
import { checkComponent } from "./component-check.js";
import type { RawComponent } from "./component.js";
import { RESERVED_NAMES } from "./expr.js";
import { tryPrepareTimeline } from "./prepare.js";
import { checkScene3D, type RawScene3D } from "./scene3d.js";
import type { Document, Issue, RawParam, RawTimeline, ReduceMotionPolicy } from "./types.js";

/** A document that failed to load, with every problem found. */
export class LoadError extends Error {
  constructor(readonly issues: Issue[]) {
    super(issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"));
  }
}

const IDENTIFIER = /^[a-z][A-Za-z0-9]*$/;
const CUE_NAME = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$/;
const TOP_LEVEL = new Set(["$schema", "agim", "bba", "name", "doc", "fps", "params", "targets", "nodes", "timelines", "sequences", "reduceMotion", "component", "scene3d"]);
const SHAPE_FIELDS = ["type", "width", "height", "cornerRadius", "fill"];

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumberOrString(value: unknown): value is number | string {
  return typeof value === "number" || typeof value === "string";
}

class Checker {
  readonly issues: Issue[] = [];

  fail(path: string, message: string): void {
    this.issues.push({ path, message });
  }

  allowOnly(object: Json, allowed: string[], path: string): void {
    for (const key of Object.keys(object)) {
      if (!allowed.includes(key)) this.fail(path ? `${path}.${key}` : key, `Unknown field "${key}"`);
    }
  }

  docField(object: Json, path: string): void {
    if (object.doc !== undefined && typeof object.doc !== "string") this.fail(`${path}.doc`, "Must be text");
  }

  params(raw: unknown): Record<string, RawParam> {
    if (raw === undefined) return {};
    if (!isObject(raw)) {
      this.fail("params", "Must be an object");
      return {};
    }
    for (const [name, param] of Object.entries(raw)) {
      const path = `params.${name}`;
      if (!IDENTIFIER.test(name) || RESERVED_NAMES.has(name)) this.fail(path, `"${name}" can't be a param name`);
      if (!isObject(param) || typeof param.default !== "number") {
        this.fail(path, "Needs a numeric \"default\"");
        continue;
      }
      this.allowOnly(param, ["default", "min", "max", "doc"], path);
      this.docField(param, path);
      for (const bound of ["min", "max"] as const) {
        if (param[bound] !== undefined && typeof param[bound] !== "number") this.fail(`${path}.${bound}`, "Must be a number");
      }
    }
    return raw as Record<string, RawParam>;
  }

  targets(raw: unknown, nodes: unknown): void {
    const hasNodes = isObject(nodes) && Object.keys(nodes).length > 0;
    if (raw === undefined && hasNodes) return;
    if (!isObject(raw) || (Object.keys(raw).length === 0 && !hasNodes)) {
      this.fail("targets", "Needs at least one target or node");
      return;
    }
    for (const [name, target] of Object.entries(raw)) {
      const path = `targets.${name}`;
      if (!IDENTIFIER.test(name)) this.fail(path, `"${name}" must be camelCase`);
      if (!isObject(target)) this.fail(path, "Must be an object");
      else {
        this.allowOnly(target, ["doc"], path);
        this.docField(target, path);
      }
    }
  }

  shape(raw: unknown, path: string, allowFillList: boolean, extra: string[]): void {
    if (!isObject(raw)) {
      this.fail(path, "Must be an object");
      return;
    }
    this.allowOnly(raw, [...SHAPE_FIELDS, ...extra], path);
    if (raw.type !== "rect" && raw.type !== "ellipse") this.fail(`${path}.type`, "Must be \"rect\" or \"ellipse\"");
    for (const field of ["width", "height"]) if (!isNumberOrString(raw[field])) this.fail(`${path}.${field}`, "Needs a number or expression");
    for (const field of ["cornerRadius", "x", "y"]) {
      if (raw[field] !== undefined && !isNumberOrString(raw[field])) this.fail(`${path}.${field}`, "Must be a number or expression");
    }
    const fillOk =
      typeof raw.fill === "string" || (allowFillList && Array.isArray(raw.fill) && raw.fill.length > 0 && raw.fill.every((fill) => typeof fill === "string"));
    if (!fillOk) this.fail(`${path}.fill`, allowFillList ? "Needs a token or a list of tokens" : "Needs a token");
  }

  nodes(raw: unknown, targets: unknown): void {
    if (raw === undefined) return;
    if (!isObject(raw)) {
      this.fail("nodes", "Must be an object");
      return;
    }
    for (const [name, node] of Object.entries(raw)) {
      const path = `nodes.${name}`;
      if (!IDENTIFIER.test(name)) this.fail(path, `"${name}" must be camelCase`);
      if (isObject(targets) && name in targets) this.fail(path, `"${name}" is already a target`);
      if (!isObject(node)) {
        this.fail(path, "Must be an object");
        continue;
      }
      if (node.type === "strokes") {
        this.allowOnly(node, ["type", "x", "y", "width", "height", "fill", "widthScale", "doc"], path);
        for (const field of ["width", "height"]) if (!isNumberOrString(node[field])) this.fail(`${path}.${field}`, "Needs a number or expression");
        for (const field of ["x", "y", "widthScale"]) {
          if (node[field] !== undefined && !isNumberOrString(node[field])) this.fail(`${path}.${field}`, "Must be a number or expression");
        }
        if (typeof node.fill !== "string") this.fail(`${path}.fill`, "Needs a token");
        continue;
      }
      if (node.type !== "emitter") {
        this.shape(node, path, false, ["x", "y", "doc"]);
        continue;
      }
      this.allowOnly(node, ["type", "count", "seed", "start", "life", "let", "shape", "props", "doc"], path);
      for (const field of ["count", "seed", "life"]) if (!isNumberOrString(node[field])) this.fail(`${path}.${field}`, "Needs a number or expression");
      if (node.start !== undefined && !isNumberOrString(node.start)) this.fail(`${path}.start`, "Must be a number or expression");
      if (node.let !== undefined) {
        if (!isObject(node.let)) this.fail(`${path}.let`, "Must be an object");
        else {
          for (const [letName, value] of Object.entries(node.let)) {
            if (!IDENTIFIER.test(letName) || RESERVED_NAMES.has(letName)) this.fail(`${path}.let.${letName}`, `"${letName}" can't be a let name`);
            if (!isNumberOrString(value)) this.fail(`${path}.let.${letName}`, "Must be a number or expression");
          }
        }
      }
      this.shape(node.shape, `${path}.shape`, true, []);
      if (!isObject(node.props) || Object.keys(node.props).length === 0) this.fail(`${path}.props`, "Needs at least one prop");
      else for (const [prop, value] of Object.entries(node.props)) if (!isNumberOrString(value)) this.fail(`${path}.props.${prop}`, "Must be a number or expression");
    }
  }

  timeline(raw: unknown, path: string): void {
    if (!isObject(raw)) {
      this.fail(path, "Must be an object");
      return;
    }
    this.allowOnly(raw, ["duration", "tracks", "cues", "params", "doc"], path);
    this.docField(raw, path);
    if (!isNumberOrString(raw.duration)) this.fail(`${path}.duration`, "Needs a duration in frames");
    if (raw.params !== undefined) {
      if (!isObject(raw.params)) this.fail(`${path}.params`, "Must be an object");
      else {
        for (const [name, param] of Object.entries(raw.params)) {
          const pPath = `${path}.params.${name}`;
          if (!IDENTIFIER.test(name) || RESERVED_NAMES.has(name)) this.fail(pPath, `"${name}" can't be a param name`);
          if (!isObject(param) || typeof param.default !== "number") {
            this.fail(pPath, 'Needs a numeric "default"');
            continue;
          }
          this.allowOnly(param, ["default", "min", "max", "doc"], pPath);
          this.docField(param, pPath);
          for (const bound of ["min", "max"] as const) {
            if (param[bound] !== undefined && typeof param[bound] !== "number") this.fail(`${pPath}.${bound}`, "Must be a number");
          }
        }
      }
    }
    if (raw.tracks !== undefined && !Array.isArray(raw.tracks)) this.fail(`${path}.tracks`, "Must be a list");
    if (raw.cues !== undefined && !Array.isArray(raw.cues)) this.fail(`${path}.cues`, "Must be a list");
    (Array.isArray(raw.tracks) ? raw.tracks : []).forEach((track: unknown, index: number) => this.track(track, `${path}.tracks[${index}]`));
    (Array.isArray(raw.cues) ? raw.cues : []).forEach((cue: unknown, index: number) => this.cue(cue, `${path}.cues[${index}]`));
  }

  track(raw: unknown, path: string): void {
    if (!isObject(raw)) {
      this.fail(path, "Must be an object");
      return;
    }
    this.allowOnly(raw, ["target", "prop", "keys", "colorSpace", "hueMode", "doc"], path);
    if (raw.colorSpace !== undefined && !isColorSpace(raw.colorSpace)) {
      this.fail(`${path}.colorSpace`, `Must be one of ${COLOR_SPACES.map((name) => `"${name}"`).join(", ")}`);
    }
    if (raw.hueMode !== undefined && !isHueMode(raw.hueMode)) this.fail(`${path}.hueMode`, 'Must be "shorter" or "longer"');
    this.docField(raw, path);
    if (typeof raw.target !== "string") this.fail(`${path}.target`, "Needs a target name");
    if (typeof raw.prop !== "string") this.fail(`${path}.prop`, "Needs a property name");
    if (!Array.isArray(raw.keys) || raw.keys.length === 0) {
      this.fail(`${path}.keys`, "Needs at least one key");
      return;
    }
    raw.keys.forEach((key: unknown, index: number) => {
      const keyPath = `${path}.keys[${index}]`;
      if (!Array.isArray(key) || key.length < 2 || key.length > 3) {
        this.fail(keyPath, "A key is [time, value] or [time, value, easing]");
        return;
      }
      if (!isNumberOrString(key[0])) this.fail(`${keyPath}[0]`, "Time must be a number or expression");
      const value = key[1];
      const valueOk = isNumberOrString(value) || (Array.isArray(value) && value.every(isNumberOrString));
      if (!valueOk) this.fail(`${keyPath}[1]`, "Value must be a number, expression, token or list");
      if (key.length === 3 && typeof key[2] !== "string") this.fail(`${keyPath}[2]`, "Easing must be text");
    });
  }

  cue(raw: unknown, path: string): void {
    if (!isObject(raw)) {
      this.fail(path, "Must be an object");
      return;
    }
    this.allowOnly(raw, ["at", "emit", "value", "doc"], path);
    this.docField(raw, path);
    if (!isNumberOrString(raw.at)) this.fail(`${path}.at`, "Needs a frame");
    if (typeof raw.emit !== "string" || !CUE_NAME.test(raw.emit)) this.fail(`${path}.emit`, "Needs a name like \"landed\" or \"haptic.tick\"");
    if (raw.value !== undefined && !isNumberOrString(raw.value)) this.fail(`${path}.value`, "Must be a number or expression");
  }

  sequences(raw: unknown, timelines: Json): void {
    if (raw === undefined) return;
    if (!isObject(raw)) {
      this.fail("sequences", "Must be an object");
      return;
    }
    for (const [name, sequence] of Object.entries(raw)) {
      const path = `sequences.${name}`;
      if (!IDENTIFIER.test(name)) this.fail(path, `"${name}" must be camelCase`);
      if (!isObject(sequence)) {
        this.fail(path, "Must be an object");
        continue;
      }
      this.allowOnly(sequence, ["random", "seed", "doc"], path);
      if (!isNumberOrString(sequence.seed)) this.fail(`${path}.seed`, "Needs a number or expression");
      if (!Array.isArray(sequence.random) || sequence.random.length === 0) {
        this.fail(`${path}.random`, "Needs a list of timeline names");
        continue;
      }
      sequence.random.forEach((timeline: unknown, index: number) => {
        if (typeof timeline !== "string" || !(timeline in timelines)) this.fail(`${path}.random[${index}]`, `No timeline named ${JSON.stringify(timeline)}`);
      });
    }
  }

  reduceMotion(raw: unknown, timelines: Json): ReduceMotionPolicy {
    if (raw === undefined) return "skipToEnd";
    if (raw === "skip" || raw === "skipToEnd") return raw;
    if (isObject(raw) && typeof raw.timeline === "string") {
      if (!(raw.timeline in timelines)) this.fail("reduceMotion.timeline", `No timeline named "${raw.timeline}"`);
      return { timeline: raw.timeline };
    }
    this.fail("reduceMotion", "Must be \"skip\", \"skipToEnd\" or { \"timeline\": name }");
    return "skipToEnd";
  }
}

/** Checks a parsed JSON value and returns the document plus every problem found. */
export function checkDocument(json: unknown): { doc?: Document; issues: Issue[] } {
  const checker = new Checker();
  if (!isObject(json)) return { issues: [{ path: "", message: "A file must be a JSON object" }] };
  for (const key of Object.keys(json)) if (!TOP_LEVEL.has(key)) checker.fail(key, `Unknown field "${key}"`);
  const formatVersion = json.agim !== undefined ? json.agim : json.bba;
  if (formatVersion !== 0) checker.fail(json.agim !== undefined ? "agim" : "bba", "This runtime reads format version 0");
  if (typeof json.name !== "string" || !IDENTIFIER.test(json.name)) checker.fail("name", "Needs a camelCase name");
  if (json.doc !== undefined && typeof json.doc !== "string") checker.fail("doc", "Must be text");
  if (typeof json.fps !== "number" || json.fps <= 0) checker.fail("fps", "Needs a frame rate above 0");
  const params = checker.params(json.params);
  const isComponent = json.component !== undefined;
  const isScene3D = json.scene3d !== undefined;
  if (isComponent) checkComponent(json.component, checker.issues);
  if ((!isComponent && !isScene3D) || json.targets !== undefined) checker.targets(json.targets, json.nodes);
  checker.nodes(json.nodes, json.targets);
  const timelines = isObject(json.timelines) ? json.timelines : {};
  if (Object.keys(timelines).length === 0 && !isComponent && !isScene3D) checker.fail("timelines", "Needs at least one timeline");
  for (const [name, timeline] of Object.entries(timelines)) {
    if (!IDENTIFIER.test(name)) checker.fail(`timelines.${name}`, `"${name}" must be camelCase`);
    checker.timeline(timeline, `timelines.${name}`);
  }
  if (isScene3D) checkScene3D(json.scene3d, timelines, checker.issues);
  checker.sequences(json.sequences, timelines);
  const reduceMotion = checker.reduceMotion(json.reduceMotion, timelines);
  if (checker.issues.length > 0) return { issues: checker.issues };

  const doc: Document = {
    ...(typeof json.$schema === "string" ? { $schema: json.$schema } : {}),
    bba: 0,
    name: json.name as string,
    ...(typeof json.doc === "string" ? { doc: json.doc } : {}),
    fps: json.fps as number,
    params,
    targets: (isObject(json.targets) ? json.targets : {}) as Document["targets"],
    nodes: (isObject(json.nodes) ? json.nodes : {}) as Document["nodes"],
    timelines: timelines as Record<string, RawTimeline>,
    sequences: (isObject(json.sequences) ? json.sequences : {}) as Document["sequences"],
    reduceMotion,
    ...(isComponent ? { component: json.component as RawComponent } : {}),
    ...(isScene3D ? { scene3d: json.scene3d as RawScene3D } : {}),
  };
  for (const name of Object.keys(doc.timelines)) {
    const extraParams: Record<string, number> = {};
    if (doc.scene3d) {
      for (const act of Object.values(doc.scene3d.actions ?? {})) {
        if (act.timeline === name && act.params) {
          for (const [pk, pv] of Object.entries(act.params)) {
            if (typeof pv === "number") extraParams[pk] = pv;
            else extraParams[pk] = 0;
          }
        }
      }
      for (const tap of doc.scene3d.interaction?.tap ?? []) {
        if (tap.action && doc.scene3d.actions?.[tap.action]?.timeline === name && tap.params) {
          for (const [pk, pv] of Object.entries(tap.params)) {
            if (!(pk in extraParams)) extraParams[pk] = typeof pv === "number" ? pv : 0;
          }
        }
      }
    }
    checker.issues.push(...tryPrepareTimeline(doc, name, Object.keys(extraParams).length > 0 ? { params: extraParams } : {}).issues);
  }
  return checker.issues.length > 0 ? { issues: checker.issues } : { doc, issues: [] };
}

/** Parses and checks a `.bba.json` file's text. Throws `LoadError` listing every problem. */
export function loadDocument(text: string): Document {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new LoadError([{ path: "", message: `Not valid JSON: ${(error as Error).message}` }]);
  }
  const { doc, issues } = checkDocument(json);
  if (!doc) throw new LoadError(issues);
  return doc;
}
