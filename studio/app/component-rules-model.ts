import {
  COMPONENT_INPUTS,
  FIELDS,
  WAVE_ANIMATABLE_FIELDS,
  bindingScope,
  componentParts,
  evaluateExpression,
  propScope,
  resolveProps,
  type PartType,
  type PropValue,
  type RawComponent,
} from "../../web/src/index.js";
import { isObject, type Json, type JsonObject } from "../core/index.js";

/** Animatable scalar fields valid for reactive bindings (mirrors spec/components.md §7.3). */
const BINDING_SCALAR_FIELD_ORDER: readonly string[] = [
  "translateX",
  "translateY",
  "rotate",
  "scale",
  "scaleX",
  "scaleY",
  "opacity",
  "tiltX",
  "tiltY",
  "extrude",
  "strokeWidth",
  "trim",
  "trimStart",
  "trimEnd",
  "trimOffset",
  "blendRadius",
  "shadowOpacity",
  "shadowRadius",
  "shadowOffsetX",
  "shadowOffsetY",
  ...WAVE_ANIMATABLE_FIELDS,
];

const DEFAULT_ADDITIVE_FIELDS = new Set(["translateX", "translateY", "rotate", "tiltX", "tiltY"]);
const DEFAULT_MULTIPLICATIVE_FIELDS = new Set(["scale", "scaleX", "scaleY"]);

export type ConditionScope = "machine" | "trigger" | "binding";

export interface ConditionKeySpec {
  key: string;
  label: string;
  category: "input" | "partPress" | "prop" | "state";
  kind: "bool" | "enum" | "number" | "text" | "state";
  values?: string[];
  defaultValue: PropValue;
}

export interface ConditionEntry {
  key: string;
  value: PropValue;
}

export interface PartFieldOption {
  part: string;
  type: PartType;
  hasWave: boolean;
  fields: string[];
}

export interface BindingExprCheck {
  ok: boolean;
  error?: string;
  /** Formatted sample output(s) for quick feedback while editing. */
  preview?: string;
}

export interface BindingPreset {
  label: string;
  expr: string;
}

export interface SpringDraft {
  mode: "none" | "token" | "spring" | "custom";
  token: string;
  response: string;
  damping: string;
  custom: string;
}

export interface BlendDraft {
  mode: "none" | "ms" | "token";
  ms: string;
  token: string;
}

/** Formats a numeric sample compactly for inline inspector readouts. */
export function formatSampleNumber(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/** Returns the default combination mode for a reactive binding field when `additive` is omitted. */
export function defaultBindingCombineMode(field: string): "add" | "multiply" | "replace" {
  if (DEFAULT_ADDITIVE_FIELDS.has(field)) return "add";
  if (DEFAULT_MULTIPLICATIVE_FIELDS.has(field)) return "multiply";
  return "replace";
}

/** Collects every valid condition key for machine rules, triggers, or reactive bindings. */
export function collectConditionKeys(component: JsonObject, scope: ConditionScope): ConditionKeySpec[] {
  const out: ConditionKeySpec[] = [];
  const props = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const states = isObject(component.states) ? Object.keys(component.states) : [];
  const events = isObject(component.events) ? Object.keys(component.events) : [];

  if (scope === "machine" || scope === "binding") {
    for (const input of COMPONENT_INPUTS) {
      out.push({
        key: input,
        label: input,
        category: "input",
        kind: "bool",
        defaultValue: true,
      });
    }
    for (const eventName of events) {
      const pressKey = `${eventName}Pressed`;
      out.push({
        key: pressKey,
        label: pressKey,
        category: "partPress",
        kind: "bool",
        defaultValue: true,
      });
    }
  }

  if ((scope === "trigger" || scope === "binding") && states.length > 0) {
    out.push({
      key: "state",
      label: "state",
      category: "state",
      kind: "state",
      values: states,
      defaultValue: states[0] ?? "idle",
    });
  }

  for (const [name, spec] of Object.entries(props)) {
    if (!isObject(spec)) continue;
    const type = String(spec.type ?? "text");
    if (type === "bool") {
      out.push({
        key: name,
        label: name,
        category: "prop",
        kind: "bool",
        defaultValue: typeof spec.default === "boolean" ? !spec.default : true,
      });
    } else if (type === "enum") {
      const values = Array.isArray(spec.values) ? spec.values.map(String) : [];
      const firstNonDefault = values.find((v) => v !== spec.default) ?? values[0] ?? "";
      out.push({
        key: name,
        label: name,
        category: "prop",
        kind: "enum",
        values,
        defaultValue: firstNonDefault,
      });
    } else if (type === "number") {
      out.push({
        key: name,
        label: name,
        category: "prop",
        kind: "number",
        defaultValue: typeof spec.default === "number" ? spec.default : 0,
      });
    } else if (type === "text") {
      out.push({
        key: name,
        label: name,
        category: "prop",
        kind: "text",
        defaultValue: typeof spec.default === "string" ? spec.default : "",
      });
    }
  }

  return out;
}

/** Collects all parts in a component along with the scalar fields valid for reactive bindings on each part. */
export function collectPartFields(component: JsonObject): PartFieldOption[] {
  if (!isObject(component.parts)) return [];
  const parts = componentParts(component as unknown as RawComponent);
  const out: PartFieldOption[] = [];
  for (const [name, info] of parts.entries()) {
    const allowed = FIELDS[info.type];
    const hasWave = info.type === "path" && info.raw.wave !== undefined;
    const waveSet = new Set<string>(WAVE_ANIMATABLE_FIELDS);
    const fields = BINDING_SCALAR_FIELD_ORDER.filter((field) => {
      if (!allowed.has(field)) return false;
      if (waveSet.has(field) && !hasWave) return false;
      return true;
    });
    if (fields.length > 0) {
      out.push({ part: name, type: info.type, hasWave, fields });
    }
  }
  return out;
}

/** Collects event names valid for `trigger.on`: `"tap"` plus declared `component.events`. */
export function collectTriggerEvents(component: JsonObject): Array<{ name: string; doc?: string }> {
  const out: Array<{ name: string; doc?: string }> = [{ name: "tap", doc: "Component root tap event" }];
  if (isObject(component.events)) {
    for (const [name, spec] of Object.entries(component.events)) {
      if (name === "tap") continue;
      out.push({
        name,
        doc: isObject(spec) && typeof spec.doc === "string" ? spec.doc : undefined,
      });
    }
  }
  return out;
}

/** Collects clickable variable names usable inside reactive binding expressions. */
export function collectBindingVariables(component: JsonObject): string[] {
  const vars = ["pointerX", "pointerY", "width", "height", "hovered", "pressed", "focused"];
  if (isObject(component.props)) {
    for (const [name, spec] of Object.entries(component.props)) {
      if (isObject(spec) && (spec.type === "number" || spec.type === "bool")) {
        vars.push(name);
      }
    }
  }
  return vars;
}

/** Returns quick-start formula presets tailored to a binding target field. */
export function bindingPresetsForField(field: string): BindingPreset[] {
  switch (field) {
    case "translateX":
      return [
        { label: "Follow X ±16", expr: "(pointerX - 0.5) * 32" },
        { label: "Subtle X ±8", expr: "(pointerX - 0.5) * 16" },
        { label: "Parallax X", expr: "(pointerX - 0.5) * -20" },
      ];
    case "translateY":
      return [
        { label: "Follow Y ±14", expr: "(pointerY - 0.5) * 28" },
        { label: "Subtle Y ±7", expr: "(pointerY - 0.5) * 14" },
        { label: "Parallax Y", expr: "(pointerY - 0.5) * -18" },
      ];
    case "rotate":
      return [
        { label: "Tilt X ±0.24", expr: "(pointerX - 0.5) * 0.24" },
        { label: "Tilt X ±0.12", expr: "(pointerX - 0.5) * 0.12" },
      ];
    case "tiltX":
      return [
        { label: "3D Pitch Y", expr: "(0.5 - pointerY) * 0.35" },
        { label: "Subtle Pitch", expr: "(0.5 - pointerY) * 0.18" },
      ];
    case "tiltY":
      return [
        { label: "3D Yaw X", expr: "(pointerX - 0.5) * 0.35" },
        { label: "Subtle Yaw", expr: "(pointerX - 0.5) * 0.18" },
      ];
    case "scale":
    case "scaleX":
    case "scaleY":
      return [
        { label: "Hover +5%", expr: "1.05" },
        { label: "Edge stretch", expr: "1 + abs(pointerX - 0.5) * 0.12" },
      ];
    case "opacity":
      return [
        { label: "Pointer X", expr: "0.4 + pointerX * 0.6" },
        { label: "Full on hover", expr: "1" },
      ];
    case "wave.phase":
    case "wave.secondaryPhase":
      return [
        { label: "Tug X ±0.45", expr: "(pointerX - 0.5) * 0.9" },
        { label: "Tug Y ±0.4", expr: "(pointerY - 0.5) * 0.8" },
      ];
    case "wave.amplitude":
    case "wave.secondaryAmplitude":
      return [
        { label: "Boost +2", expr: "2" },
        { label: "Edge swell", expr: "abs(pointerX - 0.5) * 6" },
      ];
    default:
      return [
        { label: "Pointer X", expr: "(pointerX - 0.5) * 16" },
        { label: "Pointer Y", expr: "(pointerY - 0.5) * 16" },
      ];
  }
}

function safeResolveProps(component: JsonObject, previewProps: Record<string, Json> = {}): Record<string, PropValue> {
  const rawComp = component as unknown as RawComponent;
  let resolved: Record<string, PropValue> = {};
  try {
    resolved = resolveProps(rawComp);
  } catch {
    resolved = {};
  }
  const declared = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  for (const [key, val] of Object.entries(previewProps)) {
    if (key in declared && val !== null && val !== undefined) {
      resolved[key] = val as PropValue;
    }
  }
  return resolved;
}

/** Validates a reactive binding expression and computes live sample values across pointer range. */
export function validateBindingExpr(
  rawExpr: string,
  component: JsonObject,
  previewProps: Record<string, Json> = {},
  fps = 60,
): BindingExprCheck {
  const trimmed = rawExpr.trim();
  if (!trimmed) return { ok: false, error: "Enter a number or formula expression" };

  const props = safeResolveProps(component, previewProps);
  const events = isObject(component.events) ? Object.keys(component.events) : [];
  const inputs: Record<string, boolean> = { hovered: true, pressed: false, focused: false };
  for (const ev of events) inputs[`${ev}Pressed`] = false;

  const width = typeof component.width === "number" ? component.width : 100;
  const height = typeof component.height === "number" ? component.height : 100;

  const evalAt = (px: number, py: number): number => {
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    const scope = bindingScope(props, inputs, fps, [width, height], { x: px, y: py });
    return evaluateExpression(trimmed, scope);
  };

  try {
    const mid = evalAt(0.5, 0.5);
    if (!Number.isFinite(mid)) return { ok: false, error: "Evaluates to a non-finite number" };
    const usesX = /\bpointerX\b/.test(trimmed);
    const usesY = /\bpointerY\b/.test(trimmed);
    if (usesX || usesY) {
      const low = evalAt(usesX ? 0 : 0.5, usesY ? 0 : 0.5);
      const high = evalAt(usesX ? 1 : 0.5, usesY ? 1 : 0.5);
      if (!Number.isFinite(low) || !Number.isFinite(high)) return { ok: false, error: "Evaluates to a non-finite number" };
      return {
        ok: true,
        preview: `${formatSampleNumber(low)} → ${formatSampleNumber(mid)} → ${formatSampleNumber(high)}`,
      };
    }
    return { ok: true, preview: `= ${formatSampleNumber(mid)}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Validates a trigger param expression (or numeric value) against the trigger scope. */
export function validateTriggerParamExpr(
  rawExpr: string,
  component: JsonObject,
  previewProps: Record<string, Json> = {},
  fps = 60,
): BindingExprCheck {
  const trimmed = rawExpr.trim();
  if (!trimmed) return { ok: true, preview: "uses default" };
  const props = safeResolveProps(component, previewProps);
  const width = typeof component.width === "number" ? component.width : 100;
  const height = typeof component.height === "number" ? component.height : 100;
  const scope: Record<string, number> = {
    ...propScope(props),
    fps,
    width,
    height,
    tapX: 0.5,
    tapY: 0.5,
    partTapX: 0.5,
    partTapY: 0.5,
  };
  try {
    const val = /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : evaluateExpression(trimmed, scope);
    if (!Number.isFinite(val)) return { ok: false, error: "Evaluates to a non-finite number" };
    return { ok: true, preview: `= ${formatSampleNumber(val)}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Evaluates a trigger's params map at center tap (0.5, 0.5) so Studio can test-fire it live on the canvas. */
export function evalTriggerParamsForTest(
  trigger: JsonObject,
  component: JsonObject,
  previewProps: Record<string, Json> = {},
  fps = 60,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObject(trigger.params)) return out;
  const props = safeResolveProps(component, previewProps);
  const width = typeof component.width === "number" ? component.width : 100;
  const height = typeof component.height === "number" ? component.height : 100;
  const scope: Record<string, number> = {
    ...propScope(props),
    fps,
    width,
    height,
    tapX: 0.5,
    tapY: 0.5,
    partTapX: 0.5,
    partTapY: 0.5,
  };
  for (const [k, v] of Object.entries(trigger.params)) {
    if (typeof v === "number" && Number.isFinite(v)) {
      out[k] = v;
    } else if (typeof v === "string" && v.trim() !== "") {
      try {
        const evaluated = evaluateExpression(v, scope);
        if (Number.isFinite(evaluated)) out[k] = evaluated;
      } catch {
        // Ignore unparseable expression during test
      }
    }
  }
  return out;
}

/** Parses a `when` JSON object into an ordered list of editable condition entries. */
export function conditionsFromWhen(when: Json | undefined): ConditionEntry[] {
  if (!isObject(when)) return [];
  const entries: ConditionEntry[] = [];
  for (const [key, value] of Object.entries(when)) {
    if (typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
      entries.push({ key, value });
    }
  }
  return entries;
}

/** Serializes condition entries back into a `when` JSON object, or `null` if empty. */
export function whenFromConditions(entries: ConditionEntry[]): JsonObject | null {
  const out: JsonObject = {};
  for (const entry of entries) {
    const key = entry.key.trim();
    if (!key) continue;
    out[key] = entry.value as Json;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Coerces a string input value according to its condition key's declared kind. */
export function coerceConditionValue(raw: string, spec: ConditionKeySpec | undefined): PropValue {
  if (!spec) {
    if (raw === "true") return true;
    if (raw === "false") return false;
    if (/^-?\d+(\.\d+)?$/.test(raw.trim())) return Number(raw.trim());
    return raw;
  }
  if (spec.kind === "bool") return raw === "true";
  if (spec.kind === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  }
  return raw;
}

/** Builds a state machine rule object from condition entries and target state. */
export function buildMachineRule(conditions: ConditionEntry[], state: string): JsonObject {
  const when = whenFromConditions(conditions);
  return when ? { when, state } : { state };
}

/** Inserts a new machine rule before the trailing fallback (`otherwise`) rule when conditional. */
export function insertMachineRule(rules: JsonObject[], nextRule: JsonObject): JsonObject[] {
  const next = [...rules];
  const fallbackIdx = next.findIndex((r) => !isObject(r.when) || Object.keys(r.when).length === 0);
  const isConditional = isObject(nextRule.when) && Object.keys(nextRule.when).length > 0;
  if (fallbackIdx >= 0 && isConditional) {
    next.splice(fallbackIdx, 0, nextRule);
  } else {
    next.push(nextRule);
  }
  return next;
}

/** Moves an item in an array immutably from `fromIndex` to `toIndex`. */
export function moveListItem<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved !== undefined) next.splice(toIndex, 0, moved);
  return next;
}

/** Finds the index of the currently matching state machine rule for the active preview props (at resting inputs). */
export function findActiveMachineRuleIndex(
  component: JsonObject,
  previewProps: Record<string, Json> = {},
): number {
  const rules = Array.isArray(component.machine) ? (component.machine as JsonObject[]) : [];
  const props = safeResolveProps(component, previewProps);
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    if (!rule) continue;
    if (!isObject(rule.when)) return i;
    const matched = Object.entries(rule.when).every(([key, expected]) => {
      const actual = key in props ? props[key] : false;
      return actual === expected;
    });
    if (matched) return i;
  }
  return -1;
}

/** Parses a binding's `spring` value into a structured draft for the visual editor. */
export function parseSpringDraft(spring: Json | undefined, motionTokens: string[]): SpringDraft {
  const defaultToken = motionTokens[0] ? `token:${motionTokens[0]}` : "token:motion.fieldFocus";
  if (spring === undefined || spring === null) {
    return { mode: "none", token: defaultToken, response: "0.25", damping: "0.85", custom: "" };
  }
  if (typeof spring === "string") {
    if (spring.startsWith("token:")) {
      return { mode: "token", token: spring, response: "0.25", damping: "0.85", custom: spring };
    }
    const sr = /^springResponse\(\s*([^,]+)\s*,\s*([^)]+)\s*\)$/.exec(spring.trim());
    if (sr) {
      return { mode: "spring", token: defaultToken, response: sr[1]!.trim(), damping: sr[2]!.trim(), custom: spring };
    }
    const sb = /^springBounce\(\s*([^,]+)\s*,\s*([^,)]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(spring.trim());
    if (sb) {
      const bounce = Number(sb[2]);
      const damping = Number.isFinite(bounce) ? String(Math.round((1 - bounce) * 1000) / 1000) : "0.85";
      return { mode: "custom", token: defaultToken, response: sb[1]!.trim(), damping, custom: spring };
    }
    return { mode: "custom", token: defaultToken, response: "0.25", damping: "0.85", custom: spring };
  }
  if (isObject(spring)) {
    const response = typeof spring.response === "number" ? String(spring.response) : "0.25";
    const damping = typeof spring.damping === "number" ? String(spring.damping) : "0.85";
    return { mode: "spring", token: defaultToken, response, damping, custom: "" };
  }
  return { mode: "none", token: defaultToken, response: "0.25", damping: "0.85", custom: "" };
}

/** Serializes a spring draft back to `RawComponentBinding["spring"]` or `null` to clear. */
export function serializeSpringDraft(draft: SpringDraft): Json {
  if (draft.mode === "none") return null;
  if (draft.mode === "token") return draft.token.trim() || null;
  if (draft.mode === "spring") {
    const r = Number(draft.response);
    const d = Number(draft.damping);
    const response = Number.isFinite(r) && r > 0 ? Math.round(r * 1000) / 1000 : 0.25;
    const damping = Number.isFinite(d) && d > 0 ? Math.round(d * 1000) / 1000 : 0.85;
    return `springResponse(${response}, ${damping})`;
  }
  return draft.custom.trim() || null;
}

/** Formats a spring config concisely for collapsed card badges. */
export function formatSpringBadge(spring: Json | undefined): string | null {
  if (spring === undefined || spring === null) return null;
  if (typeof spring === "string") {
    if (spring.startsWith("token:motion.")) return spring.slice("token:motion.".length);
    if (spring.startsWith("token:")) return spring.slice("token:".length);
    return spring;
  }
  if (isObject(spring)) {
    const r = spring.response ?? 0.28;
    const d = spring.damping ?? 0.85;
    return `spring(${String(r)}, ${String(d)})`;
  }
  return null;
}

/** Parses a `blendIn` / `blendOut` value into a structured draft. */
export function parseBlendDraft(blend: Json | undefined, motionTokens: string[]): BlendDraft {
  const defaultToken = motionTokens[0] ? `token:${motionTokens[0]}` : "token:motion.release";
  if (blend === undefined || blend === null) {
    return { mode: "none", ms: "160", token: defaultToken };
  }
  if (typeof blend === "number") {
    return { mode: "ms", ms: String(blend), token: defaultToken };
  }
  if (typeof blend === "string" && blend.startsWith("token:")) {
    return { mode: "token", ms: "160", token: blend };
  }
  return { mode: "none", ms: "160", token: defaultToken };
}

/** Serializes a blend draft back to ms number, motion token, or `null` to clear. */
export function serializeBlendDraft(draft: BlendDraft): Json {
  if (draft.mode === "none") return null;
  if (draft.mode === "token") return draft.token.trim() || null;
  const n = Number(draft.ms);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 160;
}

/** Formats a blend value concisely for card badges. */
export function formatBlendBadge(blend: Json | undefined): string | null {
  if (blend === undefined || blend === null) return null;
  if (typeof blend === "number") return `${blend}ms`;
  if (typeof blend === "string") {
    if (blend.startsWith("token:motion.")) return blend.slice("token:motion.".length);
    if (blend.startsWith("token:")) return blend.slice("token:".length);
    return blend;
  }
  return null;
}

/** Parses a raw binding expression input into either a finite number or a formula string. */
export function serializeBindingExpr(raw: string): number | string {
  const trimmed = raw.trim();
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}
