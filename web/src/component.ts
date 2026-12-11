import { type ColorMix, type ColorSpaceName, type HueMode, isPerceptualMix, mixColor } from "./color-space.js";
import { resolveColorRef, resolveGradient } from "./component-color.js";
import type { RawComponentBinding } from "./component-bindings.js";
import { interpolatePathData } from "./component-path.js";
import { WAVE_ANIMATABLE_FIELDS, WAVE_STATIC_FIELDS, defaultWaveSamples, waveDefaultViewBox, type RawWave } from "./component-wave.js";
import { parseEasing } from "./easing.js";
import { ExpressionError, evaluateExpression } from "./expr.js";
import { parseHexColor, themeMotion, themeScalar, themeShadow, type Theme } from "./theme.js";
import type { ColorResolver, Easing } from "./types.js";

/** A prop value the host passes. */
export type PropValue = string | number | boolean | string[];

/** A prop as written. */
export interface RawProp {
  type: "text" | "number" | "bool" | "enum" | "list";
  default?: PropValue;
  values?: string[];
  doc?: string;
}

/** Repeats a part subtree `count` times (starting at `from`, default 1), binding `as` (default `"i"`). */
export interface PartRepeat {
  count: number;
  from?: number;
  as?: string;
}

/** A part as written: its type, its fields, and for containers its children. */
export interface RawPart {
  type: "group" | "rect" | "ellipse" | "path" | "text" | "image";
  repeat?: PartRepeat;
  wave?: RawWave;
  children?: Record<string, RawPart>;
  [field: string]: unknown;
}

/** A machine entry: the state shown when every `when` value matches. */
export interface MachineEntry {
  when?: Record<string, PropValue>;
  state: string;
}

/** Transition blend mode: standard curve interpolation or O(1) critically-damped inertial offset decay (RFC-01). */
export type TransitionBlendMode = "standard" | "inertial";

/** A transition between states. Duration is in frames at the file's fps, or resolved from a theme `motion` token. */
export interface RawTransition {
  from?: string;
  to?: string;
  duration?: number | string;
  easing?: string;
  motion?: string;
  blendMode?: TransitionBlendMode;
  /** Optional O(1) inertial decay duration in milliseconds (defaults to `duration` / `motion` or 180 ms). */
  inertialDuration?: number;
  /** How colors (fills, strokes, gradient stops…) mix during the transition (RFC-11); `srgb` when left out. */
  colorSpace?: ColorSpaceName;
  /** Which way `oklch` colors turn their hue; `shorter` when left out. */
  hueMode?: HueMode;
}

/** Resolved state transition returned by `componentTransition`. */
export interface ResolvedComponentTransition extends ColorMix {
  frames: number;
  easing: Easing;
  blendMode?: TransitionBlendMode;
  inertialDurationSec?: number;
}

/** A key on a component timeline track: `[frame, value, easing?]`; frames and values may be expressions. */
export type RawComponentKey = [number | string, number | string, string?];

/** Repeats a timeline track across integer values of `as` (default `"i"`), from `from` (default 1) through `to` (inclusive) or `count` steps. */
export interface TrackRepeat {
  from?: number | string;
  to?: number | string;
  count?: number | string;
  as?: string;
}

/** A track on a component timeline. `part` may interpolate `{expr}` over the timeline scope. */
export interface RawComponentTrack {
  part: string;
  field: string;
  keys: RawComponentKey[];
  repeat?: TrackRepeat;
  doc?: string;
}

/** A component timeline as written (spec §7.1): tracks on its own parts' fields, with cues. */
export interface RawComponentTimeline {
  doc?: string;
  duration: number | string;
  loop?: boolean;
  hold?: boolean;
  /** Crossfade duration in ms or theme motion token (`"token:motion.*"`) when entering this timeline (spec §7.1). */
  blendIn?: number | string;
  /** Crossfade duration in ms or theme motion token (`"token:motion.*"`) when leaving this timeline (spec §7.1). */
  blendOut?: number | string;
  /** The state the host shows while it plays; only previews read it. */
  state?: string;
  with?: Record<string, PropValue>;
  params?: Record<string, { default: number; doc?: string }>;
  tracks: RawComponentTrack[];
  cues?: Array<{ at: number | string; emit: string; value?: number; doc?: string }>;
}

/** A declarative event-to-timeline trigger (spec §7.2): plays a component timeline when an event fires. */
export interface RawComponentTrigger {
  /** Event name (`"tap"` or an event declared in `component.events`). */
  on: string;
  /** Timeline name in `component.timelines` to play. */
  play: string;
  /** Optional prop / state filter (`"state"` matches the component's current state). */
  when?: Record<string, PropValue>;
  /** Coordinate space for `tapX` / `tapY`: `"component"` (default) or `"part"` (tapped part bounds). */
  space?: "component" | "part";
  /** Optional static numbers or expressions evaluated with props, `fps`, `width`, `height`, `tapX`, `tapY`, `partTapX`, `partTapY`. */
  params?: Record<string, number | string>;
  /** Crossfade duration in ms or `"token:motion.*"` when entering the triggered timeline. */
  blendIn?: number | string;
  /** Crossfade duration in ms or `"token:motion.*"` when leaving the triggered timeline. */
  blendOut?: number | string;
  /** What to do when a non-looping, non-holding triggered timeline completes: `"resumeStateTimeline"` (default) or `"stop"`. */
  then?: "resumeStateTimeline" | "stop";
  doc?: string;
}

/** Resolved state-bound looping timeline metadata from `states.<name>` (spec §5). */
export interface StateTimelineBinding {
  timeline: string;
  blendIn?: number | string;
  blendOut?: number | string;
}

/** A `component` block as written. See `spec/components.md`. */
export interface RawComponent {
  width?: number | string;
  height?: number | string;
  props?: Record<string, RawProp>;
  parts: Record<string, RawPart>;
  variants?: Record<string, Record<string, Record<string, unknown>>>;
  states: Record<string, Record<string, unknown>>;
  machine: MachineEntry[];
  transitions?: RawTransition[];
  timelines?: Record<string, RawComponentTimeline>;
  triggers?: RawComponentTrigger[];
  bindings?: RawComponentBinding[];
  events?: Record<string, { doc?: string }>;
  accessibility?: {
    role?: string;
    label?: string;
    disabledWhen?: Record<string, PropValue>;
    focusRing?: { part: string; color: string; width: number; offset: number };
  };
  doc?: string;
}

/** Inputs the runtime tracks. */
export const COMPONENT_INPUTS = ["pressed", "hovered", "focused"] as const;

/** A resolved part look: numbers, RGBA colors, four corner radii, and text strings. */
export type Look = Record<string, number | number[] | string>;

/** A laid-out frame, `[x, y, width, height]`, relative to the parent part. */
export type LayoutFrame = [number, number, number, number];

/** The platform's text engine: the size of `text` in `style`, wrapped to `maxWidth`. */
/**
 * Measures `text` in a text style wrapped to `maxWidth`: its width and height. A string wider
 * than `maxWidth` wraps and is `maxWidth` wide, unless `hugLines` is true: then its width is its
 * widest laid-out line (spec §3.1 `hugLines`).
 */
/**
 * Which way the component's horizontal axis runs (spec §4.1): `ltr` from its left edge, `rtl` from its right edge,
 * as Arabic and Hebrew lay out. The host passes it, defaulting to the platform's own.
 */
export type LayoutDirection = "ltr" | "rtl";

export type TextMeasurer = (text: string, style: string, maxWidth: number, hugLines?: boolean) => [number, number];

export type PartType = RawPart["type"];

const NUMBER_FIELDS = new Set([
  "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity",
  "strokeWidth", "shadowOpacity", "shadowRadius", "shadowOffsetX", "shadowOffsetY", "anchorX", "anchorY", "extrude", "tiltX", "tiltY", "viewAngle", "perspective", "trim", "trimStart", "trimEnd", "trimOffset", "blendRadius",
  ...WAVE_ANIMATABLE_FIELDS, ...WAVE_STATIC_FIELDS,
]);
const COLOR_FIELDS = new Set(["fill", "stroke", "shadowColor", "color", "extrudeFill", "backFill"]);
const LAYOUT_FIELDS = new Set(["width", "height", "minWidth", "minHeight", "maxWidth", "alignX", "alignY", "padding", "stack", "gap", "present"]);
export const STATIC_FIELDS = new Set([...LAYOUT_FIELDS, "anchorX", "anchorY", "text", "style", "clip", "lit", "viewAngle", "perspective", "viewBox", "wave", ...WAVE_STATIC_FIELDS, "gradient", "src", "fit", "outset", "textAlign", "maxLines", "strokeAlign", "cornerStyle", "hugLines", "minScale", "mirrorInRTL", "localizable"]);

/** A stroke's trim window (spec §3.1): `trim` and `trimEnd` both end it; `trimOffset` slides it. */
const TRIM_FIELDS = ["trim", "trimStart", "trimEnd", "trimOffset"];
const MOTION_FIELDS = ["translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity", "anchorX", "anchorY"];
const SOLID_FIELDS = [
  "fill", "stroke", "strokeWidth", "shadow", "shadowColor", "shadowOpacity", "shadowRadius", "shadowOffsetX", "shadowOffsetY",
  "extrude", "extrudeFill", "tiltX", "tiltY", "clip", "lit", "viewAngle", "perspective", "backFill", "gradient", "strokeAlign",
];

/** Rects and ellipses are solids: filled, stroked, shadowed, extruded and tilted (spec §3.3, §3.4). */
export function isSolid(type: string): type is "rect" | "ellipse" {
  return type === "rect" || type === "ellipse";
}

export const FIELDS: Record<PartType, Set<string>> = {
  group: new Set([...LAYOUT_FIELDS, "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity", "anchorX", "anchorY", "blendRadius", "mirrorInRTL"]),
  rect: new Set([...LAYOUT_FIELDS, ...MOTION_FIELDS, ...SOLID_FIELDS, "cornerRadius", "cornerStyle", ...TRIM_FIELDS, "outset", "blendRadius", "mirrorInRTL"]),
  ellipse: new Set([...LAYOUT_FIELDS, ...MOTION_FIELDS, ...SOLID_FIELDS, ...TRIM_FIELDS, "outset", "mirrorInRTL"]),
  path: new Set(["width", "height", "minWidth", "minHeight", "maxWidth", "alignX", "alignY", "present", ...MOTION_FIELDS, "fill", "gradient", "d", "viewBox", "wave", ...WAVE_ANIMATABLE_FIELDS, ...WAVE_STATIC_FIELDS, "stroke", "strokeWidth", ...TRIM_FIELDS, "mirrorInRTL"]),
  text: new Set(["width", "height", "minWidth", "minHeight", "maxWidth", "alignX", "alignY", "present", "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity", "anchorX", "anchorY", "text", "style", "color", "textAlign", "maxLines", "hugLines", "minScale", "localizable"]),
  image: new Set(["width", "height", "minWidth", "minHeight", "maxWidth", "alignX", "alignY", "present", ...MOTION_FIELDS, "src", "fit"]),
};

const BASE_DEFAULTS: Look = { translateX: 0, translateY: 0, scale: 1, scaleX: 1, scaleY: 1, rotate: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 };
const CLEAR: number[] = [0, 0, 0, 0];
const RECT_DEFAULTS: Look = {
  fill: CLEAR, stroke: CLEAR, strokeWidth: 0, cornerRadius: [0, 0, 0, 0],
  shadowColor: CLEAR, shadowOpacity: 0, shadowRadius: 0, shadowOffsetX: 0, shadowOffsetY: 0,
  extrude: 0, extrudeFill: CLEAR, extrudeRest: 0, tiltX: 0, tiltY: 0, viewAngle: Math.PI / 6, clip: 0, trim: 1, trimStart: 0, trimEnd: 1, trimOffset: 0, gradient: [],
};
const PATH_DEFAULTS: Look = { fill: CLEAR, d: "", viewBox: [0, 0, 0, 0], stroke: CLEAR, strokeWidth: 0, trim: 1, trimStart: 0, trimEnd: 1, trimOffset: 0 };
/** Containers that can merge their solid children into liquid goo (spec §3.10). */
const CONTAINER_DEFAULTS: Look = { blendRadius: 0 };
const IMAGE_DEFAULTS: Look = { src: "", fit: "contain" };

/** A rect's resting depth (spec §3.2): its `extrude` with variants but no state. Layout keeps this much room under the face. */
function restingDepth(fields: Record<string, unknown> | undefined, scope: Record<string, number>, name: string, theme?: Theme): number {
  return fields?.extrude === undefined ? 0 : Math.max(0, number(fields.extrude, scope, `${name}.extrude`, theme));
}

export const IDENTIFIER = /^[a-z][A-Za-z0-9]*$/;
export const TOKEN = /^token:[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;

/** A part with its place in the tree. */
export interface PartInfo {
  name: string;
  type: PartType;
  parent: string | null;
  raw: RawPart;
  children: string[];
}

const EXPR_FIELDS = new Set([
  ...NUMBER_FIELDS,
  "width", "height", "minWidth", "minHeight", "maxWidth", "padding", "gap", "present", "cornerRadius", "outset", "maxLines", "minScale",
]);

function substituteIndexExpr(expr: string, variable: string, value: number): string {
  if (expr === "fill" || expr === "hug" || expr.startsWith("token:")) return expr;
  const textVal = String(value);
  const replacedBraces = expr.split(`{${variable}}`).join(textVal);
  return replacedBraces.replace(new RegExp(`(?<![A-Za-z0-9_])${variable}(?![A-Za-z0-9_])`, "g"), textVal);
}

function substitutePartTemplate(part: RawPart, bindings: Record<string, number>): RawPart {
  const out: RawPart = { type: part.type };
  for (const [field, value] of Object.entries(part)) {
    if (field === "repeat" || field === "children") continue;
    if (EXPR_FIELDS.has(field)) {
      if (typeof value === "string") {
        let next = value;
        for (const [variable, num] of Object.entries(bindings)) next = substituteIndexExpr(next, variable, num);
        out[field] = next;
      } else if (Array.isArray(value)) {
        out[field] = value.map((item) => {
          if (typeof item !== "string") return item;
          let next = item;
          for (const [variable, num] of Object.entries(bindings)) next = substituteIndexExpr(next, variable, num);
          return next;
        });
      } else {
        out[field] = value;
      }
    } else if ((field === "text" || field === "src") && typeof value === "string") {
      let next = value;
      for (const [variable, num] of Object.entries(bindings)) next = next.split(`{${variable}}`).join(String(num));
      out[field] = next;
    } else {
      out[field] = value;
    }
  }
  if (part.children) out.children = expandParts(part.children, bindings);
  return out;
}

function interpolateName(template: string, bindings: Record<string, number>): string {
  let name = template;
  for (const [variable, num] of Object.entries(bindings)) name = name.split(`{${variable}}`).join(String(num));
  return name;
}

/** Expands any `repeat` entries in a part tree into concrete parts in drawing order. */
export function expandParts(children: Record<string, RawPart>, bindings: Record<string, number> = {}): Record<string, RawPart> {
  const expanded: Record<string, RawPart> = {};
  for (const [rawName, part] of Object.entries(children)) {
    const repeat = part.repeat;
    if (repeat && typeof repeat.count === "number" && Number.isInteger(repeat.count) && repeat.count > 0) {
      const from = typeof repeat.from === "number" && Number.isInteger(repeat.from) ? repeat.from : 1;
      const variable = typeof repeat.as === "string" && repeat.as.length > 0 ? repeat.as : "i";
      for (let k = 0; k < repeat.count; k++) {
        const nextBindings = { ...bindings, [variable]: from + k };
        const name = interpolateName(rawName, nextBindings);
        expanded[name] = substitutePartTemplate(part, nextBindings);
      }
    } else {
      const name = interpolateName(rawName, bindings);
      expanded[name] = Object.keys(bindings).length > 0 ? substitutePartTemplate(part, bindings) : (part.children ? { ...part, children: expandParts(part.children, bindings) } : part);
    }
  }
  return expanded;
}

/** Every part in drawing order (parents before children), by name (with `repeat` expanded). */
export function componentParts(component: RawComponent): Map<string, PartInfo> {
  const parts = new Map<string, PartInfo>();
  const visit = (children: Record<string, RawPart>, parent: string | null) => {
    for (const [name, raw] of Object.entries(children)) {
      parts.set(name, { name, type: raw.type, parent, raw, children: Object.keys(raw.children ?? {}) });
      if (raw.children) visit(raw.children, name);
    }
  };
  visit(expandParts(component.parts), null);
  return parts;
}

/** Every prop with the host's values over the file's defaults. Throws on a wrong type or unknown name. */
export function resolveProps(component: RawComponent, given: Record<string, PropValue> = {}): Record<string, PropValue> {
  const props: Record<string, PropValue> = {};
  for (const [name, prop] of Object.entries(component.props ?? {})) {
    if (prop.type === "list") {
      props[name] = Array.isArray(prop.default) ? [...prop.default] : [];
    } else {
      props[name] = prop.default ?? (prop.type === "text" ? "" : prop.type === "number" ? 0 : prop.type === "bool" ? false : prop.values![0]!);
    }
  }
  for (const [name, value] of Object.entries(given)) {
    const prop = component.props?.[name];
    if (!prop) throw new Error(`No prop named "${name}"`);
    const ok =
      (prop.type === "text" && typeof value === "string") ||
      (prop.type === "number" && typeof value === "number" && Number.isFinite(value)) ||
      (prop.type === "bool" && typeof value === "boolean") ||
      (prop.type === "enum" && typeof value === "string" && prop.values!.includes(value)) ||
      (prop.type === "list" && Array.isArray(value) && value.every((item) => typeof item === "string" && prop.values!.includes(item)));
    if (!ok) throw new Error(`"${name}" can't be ${JSON.stringify(value)}`);
    props[name] = Array.isArray(value) ? [...value] : value;
  }
  return props;
}

/** Number and bool props as an expression scope (bools are 1 and 0), plus `unit` = 1. */
export function propScope(props: Record<string, PropValue>): Record<string, number> {
  const scope: Record<string, number> = { unit: 1 };
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === "number") scope[name] = value;
    else if (typeof value === "boolean") scope[name] = value ? 1 : 0;
  }
  return scope;
}

function propValuesEqual(a: PropValue | undefined, b: PropValue | undefined): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, index) => v === b[index]);
  return false;
}

function matches(when: Record<string, PropValue> | undefined, props: Record<string, PropValue>, inputs: Record<string, boolean>): boolean {
  if (!when) return true;
  return Object.entries(when).every(([name, value]) => propValuesEqual(name in props ? props[name] : (inputs[name] ?? false), value));
}

/** The state the machine picks for these props and inputs. */
export function componentState(component: RawComponent, props: Record<string, PropValue>, inputs: Record<string, boolean> = {}): string {
  const entry = component.machine.find((candidate) => matches(candidate.when, props, inputs));
  return entry?.state ?? Object.keys(component.states)[0]!;
}

/** True when `accessibility.disabledWhen` matches: no presses, no `tap`. */
export function componentDisabled(component: RawComponent, props: Record<string, PropValue>): boolean {
  const when = component.accessibility?.disabledWhen;
  return when ? matches(when, props, {}) : false;
}

function applyOverrides(fields: Map<string, Record<string, unknown>>, overrides: Record<string, unknown> | undefined, index?: number): void {
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (key === "states") continue;
    const dot = key.indexOf(".");
    if (dot < 0) continue;
    const rawPart = key.slice(0, dot);
    const partName = index !== undefined ? rawPart.split("{i}").join(String(index)) : rawPart;
    const target = fields.get(partName);
    if (!target) continue;
    target[key.slice(dot + 1)] = value;
  }
}

interface VariantMatch {
  entry: Record<string, unknown>;
  index?: number;
}

function variantEntries(component: RawComponent, props: Record<string, PropValue>): VariantMatch[] {
  const entries: VariantMatch[] = [];
  for (const [name, prop] of Object.entries(component.props ?? {})) {
    const table = component.variants?.[name];
    if (!table) continue;
    const value = props[name];
    if (prop.type === "list" && Array.isArray(value)) {
      value.forEach((item, idx) => {
        const entry = table[item];
        if (entry) entries.push({ entry, index: idx + 1 });
      });
    } else {
      const entry = table[String(value)];
      if (entry) entries.push({ entry });
    }
  }
  return entries;
}

/** The root's `width` and `height` after variants (spec §5): a variant's own `width` or `height` replaces the component's. */
export function componentRootSize(component: RawComponent, props: Record<string, PropValue>): { width: unknown; height: unknown } {
  let width: unknown = component.width;
  let height: unknown = component.height;
  for (const { entry } of variantEntries(component, props)) {
    if (entry.width !== undefined) width = entry.width;
    if (entry.height !== undefined) height = entry.height;
  }
  return { width, height };
}

/** Resolves any state-bound timeline metadata (`timeline`, `blendIn`, `blendOut`) from `states[state]` and variant overrides (spec §5). */
export function componentStateTimeline(
  component: RawComponent,
  props: Record<string, PropValue>,
  state: string,
): StateTimelineBinding | null {
  const apply = (
    entry: Record<string, unknown> | undefined,
    acc: { timeline: string | null; blendIn?: number | string; blendOut?: number | string },
  ) => {
    if (!entry) return;
    if ("timeline" in entry) {
      acc.timeline = typeof entry.timeline === "string" ? entry.timeline : null;
    }
    if (entry.blendIn !== undefined && (typeof entry.blendIn === "number" || typeof entry.blendIn === "string")) {
      acc.blendIn = entry.blendIn;
    }
    if (entry.blendOut !== undefined && (typeof entry.blendOut === "number" || typeof entry.blendOut === "string")) {
      acc.blendOut = entry.blendOut;
    }
  };
  const acc: { timeline: string | null; blendIn?: number | string; blendOut?: number | string } = { timeline: null };
  apply(component.states[state], acc);
  for (const { entry } of variantEntries(component, props)) {
    const stateMap = entry.states as Record<string, Record<string, unknown>> | undefined;
    apply(stateMap?.[state], acc);
  }
  if (!acc.timeline || !component.timelines?.[acc.timeline]) return null;
  return {
    timeline: acc.timeline,
    ...(acc.blendIn !== undefined ? { blendIn: acc.blendIn } : {}),
    ...(acc.blendOut !== undefined ? { blendOut: acc.blendOut } : {}),
  };
}

/** Every part's raw fields after the override layers (spec §5). With `state` null, only base and variants apply. */
export function componentFields(component: RawComponent, props: Record<string, PropValue>, state: string | null): Map<string, Record<string, unknown>> {
  const fields = new Map<string, Record<string, unknown>>();
  for (const [name, info] of componentParts(component)) {
    const { children: _children, ...own } = info.raw;
    fields.set(name, { ...own });
  }
  const variants = variantEntries(component, props);
  for (const { entry, index } of variants) applyOverrides(fields, entry, index);
  if (state !== null) {
    applyOverrides(fields, component.states[state]);
    for (const { entry, index } of variants) applyOverrides(fields, (entry.states as Record<string, Record<string, unknown>> | undefined)?.[state], index);
  }
  return fields;
}

function number(raw: unknown, scope: Record<string, number>, where: string, theme?: Theme): number {
  if (typeof raw === "number") return raw;
  if (typeof raw === "string") {
    if (raw.startsWith("token:")) return themeScalar(theme, raw.slice("token:".length)) ?? 0;
    return evaluateExpression(raw, scope);
  }
  throw new ExpressionError(`${where} needs a number`, 0);
}

function color(raw: unknown, resolveColor: ColorResolver, where: string): number[] {
  return resolveColorRef(raw, resolveColor, where);
}

/** A path's `viewBox` as `[x, y, width, height]`; `[0, 0, 0, 0]` when missing. */
function viewBox(raw: unknown): number[] {
  return Array.isArray(raw) && raw.length === 4 && raw.every((value) => typeof value === "number") ? (raw as number[]) : [0, 0, 0, 0];
}

/** Resolves a path's resting `wave` object into its default `viewBox` when `viewBox` is omitted (spec §3.8). */
function resolvePathViewBox(fields: Record<string, unknown> | undefined, scope: Record<string, number>, name: string, theme?: Theme): number[] {
  if (fields?.viewBox !== undefined) return viewBox(fields.viewBox);
  const rawWave = fields?.wave;
  if (typeof rawWave === "object" && rawWave !== null && !Array.isArray(rawWave)) {
    const w = rawWave as Record<string, unknown>;
    const baseRadius = w.baseRadius !== undefined ? number(w.baseRadius, scope, `${name}.wave.baseRadius`, theme) : 0;
    const amplitude = w.amplitude !== undefined ? number(w.amplitude, scope, `${name}.wave.amplitude`, theme) : 0;
    const secondaryAmplitude = w.secondaryAmplitude !== undefined ? number(w.secondaryAmplitude, scope, `${name}.wave.secondaryAmplitude`, theme) : 0;
    const centerX = w.centerX !== undefined ? number(w.centerX, scope, `${name}.wave.centerX`, theme) : undefined;
    const centerY = w.centerY !== undefined ? number(w.centerY, scope, `${name}.wave.centerY`, theme) : undefined;
    return waveDefaultViewBox(baseRadius, amplitude, secondaryAmplitude, centerX, centerY);
  }
  return [0, 0, 0, 0];
}

function text(raw: unknown, props: Record<string, PropValue>): string {
  if (typeof raw !== "string") return "";
  if (raw.startsWith("=")) return String(props[raw.slice(1)] ?? "");
  return raw;
}

/** Every part's animatable look for a state (spec §3.1), with defaults filled in. */
export function componentLooks(
  component: RawComponent,
  props: Record<string, PropValue>,
  state: string,
  resolveColor: ColorResolver,
  theme?: Theme,
): Record<string, Look> {
  const scope = propScope(props);
  const parts = componentParts(component);
  const looks: Record<string, Look> = {};
  const resting = componentFields(component, props, null);
  for (const [name, fields] of componentFields(component, props, state)) {
    const type = parts.get(name)!.type;
    const look: Look = {
      ...BASE_DEFAULTS,
      ...(isSolid(type) ? { ...RECT_DEFAULTS, extrudeRest: restingDepth(resting.get(name), scope, name, theme) } : {}),
      ...(type === "path" ? PATH_DEFAULTS : {}),
      ...(type === "group" || type === "rect" ? CONTAINER_DEFAULTS : {}),
      ...(type === "image" ? IMAGE_DEFAULTS : {}),
    };
    const shadowRaw = fields.shadow;
    if (typeof shadowRaw === "string" && shadowRaw.startsWith("token:")) {
      const preset = themeShadow(theme, shadowRaw.slice("token:".length));
      if (preset) {
        look.shadowColor = preset.color.startsWith("#")
          ? parseHexColor(preset.color)
          : color(preset.color, resolveColor, `${name}.shadow`);
        look.shadowOpacity = preset.opacity;
        look.shadowRadius = preset.radius;
        look.shadowOffsetX = preset.offsetX;
        look.shadowOffsetY = preset.offsetY;
      }
    }
    const rawWave = fields.wave;
    if (type === "path" && typeof rawWave === "object" && rawWave !== null && !Array.isArray(rawWave)) {
      const w = rawWave as Record<string, unknown>;
      const lobes = w.lobes !== undefined ? number(w.lobes, scope, `${name}.wave.lobes`, theme) : 6;
      const secondaryLobes = w.secondaryLobes !== undefined ? number(w.secondaryLobes, scope, `${name}.wave.secondaryLobes`, theme) : 0;
      look["wave.lobes"] = lobes;
      look["wave.baseRadius"] = w.baseRadius !== undefined ? number(w.baseRadius, scope, `${name}.wave.baseRadius`, theme) : 0;
      look["wave.amplitude"] = w.amplitude !== undefined ? number(w.amplitude, scope, `${name}.wave.amplitude`, theme) : 0;
      look["wave.phase"] = w.phase !== undefined ? number(w.phase, scope, `${name}.wave.phase`, theme) : 0;
      look["wave.secondaryLobes"] = secondaryLobes;
      look["wave.secondaryAmplitude"] = w.secondaryAmplitude !== undefined ? number(w.secondaryAmplitude, scope, `${name}.wave.secondaryAmplitude`, theme) : 0;
      look["wave.secondaryPhase"] = w.secondaryPhase !== undefined ? number(w.secondaryPhase, scope, `${name}.wave.secondaryPhase`, theme) : 0;
      if (w.centerX !== undefined) look["wave.centerX"] = number(w.centerX, scope, `${name}.wave.centerX`, theme);
      if (w.centerY !== undefined) look["wave.centerY"] = number(w.centerY, scope, `${name}.wave.centerY`, theme);
      look["wave.samples"] = w.samples !== undefined ? number(w.samples, scope, `${name}.wave.samples`, theme) : defaultWaveSamples(lobes, secondaryLobes);
      if (fields.viewBox === undefined) {
        look.viewBox = resolvePathViewBox(resting.get(name), scope, name, theme);
      }
    }
    for (const [field, raw] of Object.entries(fields)) {
      if (field === "shadow" || field === "wave") continue;
      const where = `${name}.${field}`;
      if (NUMBER_FIELDS.has(field)) look[field] = number(raw, scope, where, theme);
      else if (COLOR_FIELDS.has(field)) look[field] = color(raw, resolveColor, where);
      else if (field === "cornerRadius") {
        look.cornerRadius = Array.isArray(raw) ? raw.map((corner, index) => number(corner, scope, `${where}[${index}]`, theme)) : Array(4).fill(number(raw, scope, where, theme));
      } else if (field === "text") look.text = text(raw, props);
      else if (field === "style") look.style = String(raw).slice("token:".length);
      else if (field === "clip") look.clip = raw === true ? 1 : 0;
      else if (field === "lit") look.lit = raw === false ? 0 : 1;
      else if (field === "d") look.d = String(raw);
      else if (field === "viewBox") look.viewBox = viewBox(raw);
      else if (field === "gradient") look.gradient = resolveGradient(raw, resolveColor, where);
      else if (field === "src") look.src = text(raw, props);
      else if (field === "fit") look.fit = String(raw);
      else if (field === "textAlign") look.textAlign = String(raw);
      else if (field === "maxLines") look.maxLines = number(raw, scope, `${where}.maxLines`, theme);
      else if (field === "strokeAlign") look.strokeAlign = String(raw);
      else if (field === "cornerStyle") look.cornerStyle = String(raw);
      else if (field === "hugLines") look.hugLines = raw === true ? 1 : 0;
      else if (field === "minScale") look.minScale = number(raw, scope, `${where}.minScale`, theme);
      else if (field === "mirrorInRTL") look.mirrorInRTL = raw === true ? 1 : 0;
    }
    if (fields.present !== undefined && number(fields.present, scope, `${name}.present`, theme) <= 0) {
      look.opacity = 0;
    }
    looks[name] = look;
  }
  return looks;
}

type Sizing = number | "fill" | "hug";

interface LayoutNode {
  name: string;
  type: PartType | "root";
  width: Sizing;
  height: Sizing;
  minWidth: number;
  minHeight: number;
  /** The most width the part takes: points, or "fill" for the width it is offered; null for no limit. */
  maxWidth: Sizing | null;
  alignX: string;
  alignY: string;
  padding: [number, number, number, number];
  stack: string;
  gap: number;
  extrude: number;
  /** Points a childless rect or ellipse draws past its laid-out frame on every side. */
  outset: number;
  /** A path's viewBox size, its hug size. */
  box: [number, number];
  text: string;
  style: string;
  /** A text's most lines before it ends in an ellipsis; 0 for no limit. */
  maxLines: number;
  /** A wrapped text is as wide as its widest line rather than the width it is offered. */
  hugLines: boolean;
  /** Below 1, the text stays on one line and its font shrinks to fit, to this share of its size at most. */
  minScale: number;
  /** False when `present <= 0`: excluded from layout, takes 0 space and adds no gap. */
  present: boolean;
  children: LayoutNode[];
}

function sizing(raw: unknown, fallback: Sizing, scope: Record<string, number>, where: string, theme?: Theme): Sizing {
  if (raw === undefined) return fallback;
  if (raw === "fill" || raw === "hug") return raw;
  return number(raw, scope, where, theme);
}

function padding(raw: unknown, scope: Record<string, number>, where: string, theme?: Theme): [number, number, number, number] {
  if (raw === undefined) return [0, 0, 0, 0];
  if (Array.isArray(raw)) return raw.map((side, index) => number(side, scope, `${where}[${index}]`, theme)) as [number, number, number, number];
  const all = number(raw, scope, where, theme);
  return [all, all, all, all];
}

function layoutTree(component: RawComponent, props: Record<string, PropValue>, theme?: Theme): LayoutNode {
  const scope = propScope(props);
  const fields = componentFields(component, props, null);
  const parts = componentParts(component);
  const build = (name: string): LayoutNode => {
    const info = parts.get(name)!;
    const own = fields.get(name)!;
    const fallback: Sizing = info.type === "text" || info.type === "path" ? "hug" : "fill";
    return {
      name,
      type: info.type,
      width: sizing(own.width, fallback, scope, `${name}.width`, theme),
      height: sizing(own.height, fallback, scope, `${name}.height`, theme),
      minWidth: own.minWidth === undefined ? 0 : number(own.minWidth, scope, `${name}.minWidth`, theme),
      minHeight: own.minHeight === undefined ? 0 : number(own.minHeight, scope, `${name}.minHeight`, theme),
      maxWidth: own.maxWidth === undefined ? null : sizing(own.maxWidth, "fill", scope, `${name}.maxWidth`, theme),
      alignX: (own.alignX as string | undefined) ?? "center",
      alignY: (own.alignY as string | undefined) ?? "center",
      padding: padding(own.padding, scope, `${name}.padding`, theme),
      stack: (own.stack as string | undefined) ?? "overlay",
      gap: own.gap === undefined ? 0 : number(own.gap, scope, `${name}.gap`, theme),
      extrude: isSolid(info.type) ? restingDepth(own, scope, name, theme) : 0,
      outset: isSolid(info.type) && own.outset !== undefined ? number(own.outset, scope, `${name}.outset`, theme) : 0,
      box: info.type === "path" ? (resolvePathViewBox(own, scope, name, theme).slice(2) as [number, number]) : [0, 0],
      text: text(own.text, props),
      style: typeof own.style === "string" ? own.style.slice("token:".length) : "",
      maxLines: own.maxLines === undefined ? 0 : number(own.maxLines, scope, `${name}.maxLines`, theme),
      hugLines: own.hugLines === true,
      minScale: own.minScale === undefined ? 1 : number(own.minScale, scope, `${name}.minScale`, theme),
      present: own.present === undefined ? true : number(own.present, scope, `${name}.present`, theme) > 0,
      children: info.children.map(build),
    };
  };
  const root = componentRootSize(component, props);
  const rootParts = expandParts(component.parts);
  return {
    name: "",
    type: "root",
    width: sizing(root.width, "fill", scope, "component.width", theme),
    height: sizing(root.height, "hug", scope, "component.height", theme),
    minWidth: 0,
    minHeight: 0,
    maxWidth: null,
    alignX: "center",
    alignY: "center",
    padding: [0, 0, 0, 0],
    stack: "overlay",
    gap: 0,
    extrude: 0,
    outset: 0,
    box: [0, 0],
    text: "",
    style: "",
    maxLines: 0,
    hugLines: false,
    minScale: 1,
    present: true,
    children: Object.keys(rootParts).map(build),
  };
}

function align(mode: string, space: number, size: number): number {
  if (mode === "start") return 0;
  if (mode === "end") return space - size;
  return (space - size) / 2;
}

class Layout {
  readonly frames: Record<string, LayoutFrame> = {};

  constructor(
    private readonly measureText: TextMeasurer,
    /** Mirrors every frame in its parent (spec §4.1): rows run right to left, start is the right edge, padding's left is the trailing side. */
    private readonly rtl = false,
  ) {}

  /** A part's size when offered `offerW` × `offerH`, raised to its minimums, plus the room its extrusion stands on. */
  size(node: LayoutNode, offerW: number, offerH: number): [number, number] {
    if (!node.present) return [0, 0];
    const [width, height] = this.naturalSize(node, offerW, Math.max(0, offerH - node.extrude));
    const limit = node.maxWidth === null ? Infinity : node.maxWidth === "fill" ? offerW : node.maxWidth === "hug" ? Infinity : node.maxWidth;
    return [Math.max(Math.min(width, limit), node.minWidth), Math.max(height, node.minHeight) + node.extrude];
  }

  private zeroTree(node: LayoutNode): void {
    this.frames[node.name] = [0, 0, 0, 0];
    for (const child of node.children) this.zeroTree(child);
  }

  private activeChildren(node: LayoutNode): LayoutNode[] {
    return node.children.filter((child) => child.present);
  }

  private naturalSize(node: LayoutNode, offerW: number, offerH: number): [number, number] {
    const fixedW = typeof node.width === "number" ? node.width : node.width === "fill" ? offerW : null;
    const fixedH = typeof node.height === "number" ? node.height : node.height === "fill" ? offerH : null;
    if (fixedW !== null && fixedH !== null) return [fixedW, fixedH];
    const [top, right, bottom, left] = node.padding;
    const [contentW, contentH] = this.content(node, Math.max(0, (fixedW ?? offerW) - left - right), Math.max(0, (fixedH ?? offerH) - top - bottom));
    return [fixedW ?? contentW + left + right, fixedH ?? contentH + top + bottom];
  }

  private content(node: LayoutNode, innerW: number, innerH: number): [number, number] {
    if (node.type === "text") {
      if (node.minScale < 1) {
        const [w, h] = this.measureText(node.text, node.style, 100_000);
        return [Math.min(w, innerW), h];
      }
      const [w, h] = this.measureText(node.text, node.style, innerW, node.hugLines);
      if (node.maxLines <= 0) return [w, h];
      const line = this.measureText(node.text, node.style, 100_000)[1];
      return [w, Math.min(h, node.maxLines * line)];
    }
    if (node.type === "path") return node.box;
    const active = this.activeChildren(node);
    if (active.length === 0) return [0, 0];
    const gaps = node.gap * (active.length - 1);
    const sizes = this.stackSizes(node, active, innerW, innerH, gaps);
    const sum = (axis: 0 | 1, key: "width" | "height") =>
      sizes.reduce((total, size, index) => total + (active[index]![key] === "fill" ? 0 : size[axis]), 0);
    const most = (axis: 0 | 1, key: "width" | "height") =>
      sizes.reduce((largest, size, index) => (active[index]![key] === "fill" ? largest : Math.max(largest, size[axis])), 0);
    if (node.stack === "row") return [sum(0, "width") + gaps, most(1, "height")];
    if (node.stack === "column") return [most(0, "width"), sum(1, "height") + gaps];
    return [most(0, "width"), most(1, "height")];
  }

  /** Children's sizes as a stack measures them: in a row or column, a child that fills the main axis is measured at its share of what the others leave, as it is placed. */
  private stackSizes(node: LayoutNode, active: LayoutNode[], innerW: number, innerH: number, gaps: number): Array<[number, number]> {
    const row = node.stack === "row";
    const fills = (child: LayoutNode) => (node.stack === "row" || node.stack === "column") && (row ? child.width : child.height) === "fill";
    const fixed = this.nonFillSizes(node, active, innerW, innerH, fills);
    const count = active.filter(fills).length;
    if (count === 0) return fixed as Array<[number, number]>;
    const used = fixed.reduce((total, size) => total + (size ? size[row ? 0 : 1] : 0), 0);
    const share = Math.max(0, (row ? innerW : innerH) - used - gaps) / count;
    return active.map((child, index) => fixed[index] ?? (row ? this.size(child, share, innerH) : this.size(child, innerW, share)));
  }

  /** The sizes of the children that don't fill the main axis (null for those that do). In a row each is offered the width the earlier ones and the gaps before it leave, as UIKit lays a caption and then its value; elsewhere the whole content box. */
  private nonFillSizes(node: LayoutNode, active: LayoutNode[], innerW: number, innerH: number, fills: (child: LayoutNode) => boolean): Array<[number, number] | null> {
    const row = node.stack === "row";
    let used = 0;
    return active.map((child, index) => {
      if (fills(child)) return null;
      const offer = row ? Math.max(0, innerW - used - node.gap * index) : innerW;
      const size = this.size(child, offer, innerH);
      used += size[0];
      return size;
    });
  }

  /** Places `node`'s children inside its `width` × `height` frame. */
  place(node: LayoutNode, width: number, height: number): void {
    for (const child of node.children) if (!child.present) this.zeroTree(child);
    const active = this.activeChildren(node);
    const [top, right, bottom, left] = node.padding;
    const innerW = Math.max(0, width - left - right);
    const innerH = Math.max(0, height - top - bottom);
    const put = (child: LayoutNode, ltrX: number, y: number, size: [number, number]) => {
      const faceHeight = Math.max(0, size[1] - child.extrude);
      const o = child.outset;
      const x = this.rtl ? width - ltrX - size[0] : ltrX;
      this.frames[child.name] = [x - o, y - o, size[0] + 2 * o, faceHeight + 2 * o];
      this.place(child, size[0], faceHeight);
    };
    if (node.stack === "row" || node.stack === "column") {
      const row = node.stack === "row";
      const main = row ? innerW : innerH;
      const key = row ? "width" : "height";
      const gaps = node.gap * Math.max(0, active.length - 1);
      const sizes = this.nonFillSizes(node, active, innerW, innerH, (child) => child[key] === "fill");
      const fixed = sizes.reduce((total, size) => total + (size ? size[row ? 0 : 1] : 0), 0);
      const fills = active.filter((child) => child[key] === "fill").length;
      const share = fills > 0 ? Math.max(0, main - fixed - gaps) / fills : 0;
      let cursor = 0;
      for (const [index, child] of active.entries()) {
        const size = sizes[index] ?? (row ? this.size(child, share, innerH) : this.size(child, innerW, share));
        if (row) put(child, left + cursor, top + align(child.alignY, innerH, size[1]), size);
        else put(child, left + align(child.alignX, innerW, size[0]), top + cursor, size);
        cursor += (row ? size[0] : size[1]) + node.gap;
      }
      return;
    }
    for (const child of active) {
      const size = this.size(child, innerW, innerH);
      put(child, left + align(child.alignX, innerW, size[0]), top + align(child.alignY, innerH, size[1]), size);
    }
  }
}

/**
 * Lays the component out in a proposed size (spec §4): its own size and every part's parent-relative frame.
 * Under `rtl` every frame is mirrored in its parent (spec §4.1); sizes don't change.
 */
export function layoutComponent(
  component: RawComponent,
  props: Record<string, PropValue>,
  proposed: [number, number],
  measureText: TextMeasurer,
  theme?: Theme,
  direction: LayoutDirection = "ltr",
): { size: [number, number]; frames: Record<string, LayoutFrame> } {
  const root = layoutTree(component, props, theme);
  const layout = new Layout(measureText, direction === "rtl");
  const size = layout.size(root, proposed[0], proposed[1]);
  layout.place(root, size[0], size[1]);
  return { size, frames: layout.frames };
}

/** The transition for a state change, or null when the change is instant. */
export function componentTransition(component: RawComponent, from: string, to: string, fps: number, theme?: Theme): ResolvedComponentTransition | null {
  if (from === to) return null;
  const entry = (component.transitions ?? []).find(
    (candidate) => [from, "*"].includes(candidate.from ?? "*") && [to, "*"].includes(candidate.to ?? "*"),
  );
  if (!entry) return null;
  const preset = typeof entry.motion === "string" && entry.motion.startsWith("token:")
    ? themeMotion(theme, entry.motion.slice("token:".length))
    : undefined;
  const rawFrames = entry.duration !== undefined
    ? number(entry.duration, { unit: 1, fps }, "transition duration", theme)
    : preset
      ? preset.duration * fps
      : 0;
  if (entry.blendMode === "inertial") {
    const durationSec = entry.inertialDuration !== undefined && entry.inertialDuration > 0
      ? entry.inertialDuration / 1000
      : rawFrames > 0
        ? rawFrames / fps
        : 0.18;
    const frames = rawFrames > 0 ? rawFrames : durationSec * fps;
    return {
      frames,
      easing: parseEasing(entry.easing ?? preset?.easing),
      blendMode: "inertial",
      inertialDurationSec: durationSec,
      ...colorMixOf(entry),
    };
  }
  return rawFrames > 0 ? { frames: rawFrames, easing: parseEasing(entry.easing ?? preset?.easing), ...colorMixOf(entry) } : null;
}

function colorMixOf(entry: RawTransition): ColorMix {
  return {
    ...(entry.colorSpace !== undefined ? { colorSpace: entry.colorSpace } : {}),
    ...(entry.hueMode !== undefined ? { hueMode: entry.hueMode } : {}),
  };
}

/**
 * Looks part way through a transition: numbers, colors, and SVG paths (`d`) eased from `from` to `to`; everything
 * else takes `to`. Colors and gradient stops mix in `colors.colorSpace` (plain sRGB when left out).
 */
export function blendLooks(from: Record<string, Look>, to: Record<string, Look>, progress: number, colors?: ColorMix): Record<string, Look> {
  const perceptual = isPerceptualMix(colors);
  const blended: Record<string, Look> = {};
  for (const [name, target] of Object.entries(to)) {
    const start = from[name] ?? target;
    const look: Look = {};
    for (const [field, value] of Object.entries(target)) {
      const was = start[field];
      if (typeof value === "number" && typeof was === "number") look[field] = was + (value - was) * progress;
      else if (perceptual && COLOR_FIELDS.has(field) && Array.isArray(value) && Array.isArray(was) && was.length === 4 && value.length === 4) {
        look[field] = mixColor(was as number[], value as number[], progress, colors.colorSpace, colors.hueMode);
      } else if (perceptual && field === "gradient" && Array.isArray(value) && Array.isArray(was) && was.length === value.length && value.length > 5) {
        look[field] = blendGradient(was as number[], value as number[], progress, colors);
      }
      else if (Array.isArray(value) && Array.isArray(was) && was.length === value.length) look[field] = value.map((part, index) => was[index]! + (part - was[index]!) * progress);
      else if (field === "d" && typeof value === "string" && typeof was === "string") look[field] = interpolatePathData(was, value, progress);
      else look[field] = value;
    }
    blended[name] = look;
  }
  return blended;
}

/** A resolved gradient (`[radial, sx, sy, ex, ey, (location, r, g, b, a)…]`) part way to another with as many stops. */
function blendGradient(from: number[], to: number[], progress: number, colors: ColorMix): number[] {
  const out = from.map((value, index) => value + (to[index]! - value) * progress);
  for (let stop = 5; stop + 4 < to.length; stop += 5) {
    const mixed = mixColor(from.slice(stop + 1, stop + 5), to.slice(stop + 1, stop + 5), progress, colors.colorSpace, colors.hueMode);
    for (let channel = 0; channel < 4; channel++) out[stop + 1 + channel] = mixed[channel]!;
  }
  return out;
}

/** Looks `frame` frames into the transition from `from` looks to `state`'s looks. */
export function sampleComponentTransition(
  transition: { frames: number; easing: Easing } & ColorMix,
  from: Record<string, Look>,
  to: Record<string, Look>,
  frame: number,
  fps: number,
): Record<string, Look> {
  const linearProgress = Math.min(Math.max(frame / transition.frames, 0), 1);
  return blendLooks(from, to, transition.easing.progress(linearProgress, transition.frames / fps), transition);
}
