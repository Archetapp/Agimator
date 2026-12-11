import type { Json, JsonObject } from "./json.js";

/** Accent tone used on widget cards, badges, and suggestion pills. */
export type WidgetAccent = "purple" | "blue" | "green" | "orange" | "pink" | "neutral";

/** One clickable action button on a widget. */
export interface WidgetAction {
  label: string;
  prompt?: string;
  command?: string;
  args?: Record<string, Json>;
  steps?: Array<{ command: string; args?: Record<string, Json> }>;
  doc?: string;
  state?: string;
  timeline?: string;
  icon?: string;
  accent?: WidgetAccent;
}

/** Live interactive preview of a component, 2D animation, component timeline, or 3D scene. */
export interface PreviewWidget {
  type: "preview";
  title?: string;
  subtitle?: string;
  badge?: string;
  accent?: WidgetAccent;
  doc: string;
  state?: string;
  timeline?: string;
  action?: string;
  frame?: number;
  appearance?: "light" | "dark";
  props?: Record<string, Json>;
  autoplay?: boolean;
  loop?: boolean;
  highlights?: string[];
  actions?: WidgetAction[];
}

/** One interactive suggestion card or chip. */
export interface SuggestionItem {
  id?: string;
  label: string;
  description?: string;
  icon?: string;
  accent?: WidgetAccent;
  /** Prompt sent back to the agent when clicked (unless instant command/steps is applied). */
  prompt?: string;
  /** Optional single command for 1-click instant apply. */
  command?: string;
  args?: Record<string, Json>;
  /** Optional atomic batch of commands for 1-click instant apply. */
  steps?: Array<{ command: string; args?: Record<string, Json> }>;
  /** Optional document to focus when hovered or applied. */
  doc?: string;
}

/** Curated interactive change suggestions the user can click to apply or explore. */
export interface SuggestionsWidget {
  type: "suggestions";
  title?: string;
  subtitle?: string;
  doc?: string;
  items: SuggestionItem[];
}

/** One interactive control inside a tweak widget. */
export interface TweakControl {
  id: string;
  label: string;
  kind: "slider" | "easing" | "choice" | "color";
  value: number | string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: string[];
  /** Human-readable path describing exactly which transition/track/part field this control modifies. */
  targetLabel?: string;
  /** Live animation param name (adjusts paramOverrides immediately). */
  param?: string;
  /** Optional Studio command executed on change/commit; `valueArg` receives the control's value. */
  command?: string;
  args?: Record<string, Json>;
  valueArg?: string;
}

/** Interactive feel/parameter tuner with live sliders, easing curves, choices, and theme colors. */
export interface TweakWidget {
  type: "tweak";
  title?: string;
  subtitle?: string;
  doc: string;
  state?: string;
  timeline?: string;
  showPreview?: boolean;
  controls: TweakControl[];
  applyPrompt?: string;
}

/** One tile in a side-by-side comparison widget. */
export interface CompareVariant {
  label: string;
  badge?: string;
  state?: string;
  appearance?: "light" | "dark";
  frame?: number;
  timeline?: string;
  props?: Record<string, Json>;
  prompt?: string;
  command?: string;
  args?: Record<string, Json>;
}

/** Side-by-side live comparison of states, appearances, frames, or prop variants. */
export interface CompareWidget {
  type: "compare";
  title?: string;
  subtitle?: string;
  doc: string;
  variants: CompareVariant[];
}

/** One color slot inside a prefilled or custom palette option. */
export interface PaletteColorSlot {
  /** Semantic role label, e.g. "Face", "Ledge", "Surface", "Accent", "Text". */
  role: string;
  /** Existing theme color token path (with or without `token:`), e.g. "shared.button.primaryBackground". */
  token?: string;
  /** Custom or fallback Light hex color (`#rrggbb` or `#rrggbbaa`). */
  light?: string;
  /** Custom or fallback Dark hex color (`#rrggbb` or `#rrggbbaa`). */
  dark?: string;
}

/** One prefilled palette / design-direction preset the user can pick or customize. */
export interface PaletteOption {
  id?: string;
  label: string;
  description?: string;
  colors: PaletteColorSlot[];
  /** Optional design-system tokens paired with this palette. */
  radius?: string;
  spacing?: string;
  shadow?: string;
  motion?: string;
  /** Optional custom prompt sent when this preset is applied as-is. */
  prompt?: string;
}

/** Optional design-system scale choices shown alongside a palette picker. */
export interface PaletteScales {
  radii?: string[];
  spacing?: string[];
  shadows?: string[];
  motion?: string[];
}

/** Curated theme color tokens, prefilled palettes, and customizable design-system picker. */
export interface PaletteWidget {
  type: "palette";
  title?: string;
  subtitle?: string;
  /** Flat theme color token list for quick swatch picking. */
  tokens?: string[];
  /** Prefilled palettes the user can pick in 1 click or customize. */
  presets?: PaletteOption[];
  /** Optional radius, spacing, shadow, and motion token choices. */
  scales?: PaletteScales;
  /** Allow customizing swatches or building a brand-new custom palette (default true when `presets` is set). */
  allowCustom?: boolean;
  /** Optional prompt instruction prefix when sending the chosen palette back to the agent. */
  applyPrompt?: string;
  doc?: string;
  part?: string;
  state?: string;
  field?: string;
}

/** One line in a structured creation/change summary card. */
export interface SummaryChange {
  kind: "added" | "updated" | "removed";
  label: string;
  detail?: string;
  doc?: string;
  part?: string;
  state?: string;
}

/** Structured summary card of what the agent created or modified, with interactive follow-ups. */
export interface SummaryWidget {
  type: "summary";
  title: string;
  subtitle?: string;
  badge?: string;
  accent?: WidgetAccent;
  doc?: string;
  changes: SummaryChange[];
  nextSteps?: WidgetAction[];
}

/** Delivery state of a filed support / feature feedback report. */
export type FeedbackStatus = "submitted" | "ready" | "draft";

/** Confirmation card for a filed bug report, support feedback, or feature request. */
export interface FeedbackWidget {
  type: "feedback";
  title: string;
  summary?: string;
  status: FeedbackStatus;
  repo?: string;
  area?: string;
  labels?: string[];
  url?: string;
  issueNumber?: number;
  via?: string;
  reason?: string;
  example?: string;
  accent?: WidgetAccent;
}

/** Any interactive widget an agent can send into the Studio Agent Dock. */
export type AgentWidget =
  | PreviewWidget
  | SuggestionsWidget
  | TweakWidget
  | CompareWidget
  | PaletteWidget
  | SummaryWidget
  | FeedbackWidget;

const ACCENTS = new Set<WidgetAccent>(["purple", "blue", "green", "orange", "pink", "neutral"]);
const CONTROL_KINDS = new Set<TweakControl["kind"]>(["slider", "easing", "choice", "color"]);
const CHANGE_KINDS = new Set<SummaryChange["kind"]>(["added", "updated", "removed"]);
const FEEDBACK_STATUSES = new Set<FeedbackStatus>(["submitted", "ready", "draft"]);

function asHttpUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function extractGitHubIssueNumber(url: string | undefined): number | undefined {
  if (!url) return undefined;
  const match = /\/issues\/(\d+)(?:[/?#]|$)/.exec(url);
  if (!match) return undefined;
  const num = Number(match[1]);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function asAccent(value: unknown): WidgetAccent | undefined {
  return typeof value === "string" && ACCENTS.has(value as WidgetAccent) ? (value as WidgetAccent) : undefined;
}

function asSteps(value: unknown): Array<{ command: string; args?: Record<string, Json> }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: Array<{ command: string; args?: Record<string, Json> }> = [];
  for (const step of value) {
    if (!isRecord(step) || typeof step.command !== "string") continue;
    out.push({ command: step.command, ...(isRecord(step.args) ? { args: step.args as Record<string, Json> } : {}) });
  }
  return out.length > 0 ? out : undefined;
}

function asAction(value: unknown): WidgetAction | null {
  if (!isRecord(value)) return null;
  const label = asString(value.label);
  if (!label) return null;
  const steps = asSteps(value.steps);
  return {
    label,
    ...(asString(value.prompt) ? { prompt: asString(value.prompt) } : {}),
    ...(asString(value.command) ? { command: asString(value.command) } : {}),
    ...(isRecord(value.args) ? { args: value.args as Record<string, Json> } : {}),
    ...(steps ? { steps } : {}),
    ...(asString(value.doc) ? { doc: asString(value.doc) } : {}),
    ...(asString(value.state) ? { state: asString(value.state) } : {}),
    ...(asString(value.timeline) ? { timeline: asString(value.timeline) } : {}),
    ...(asString(value.icon) ? { icon: asString(value.icon) } : {}),
    ...(asAccent(value.accent) ? { accent: asAccent(value.accent) } : {}),
  };
}

/** Validates and normalizes an untrusted widget payload from an agent or MCP call. */
export function validateWidget(raw: unknown): { widget?: AgentWidget; error?: string } {
  if (!isRecord(raw)) return { error: "Widget must be a JSON object" };
  const type = raw.type;
  if (type === "preview") {
    const doc = asString(raw.doc);
    if (!doc) return { error: 'preview widget requires "doc"' };
    const highlights = Array.isArray(raw.highlights)
      ? raw.highlights.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 8)
      : undefined;
    const actions = Array.isArray(raw.actions)
      ? raw.actions.map(asAction).filter((item): item is WidgetAction => item !== null).slice(0, 6)
      : undefined;
    return {
      widget: {
        type: "preview",
        doc,
        ...(asString(raw.title) ? { title: asString(raw.title) } : {}),
        ...(asString(raw.subtitle) ? { subtitle: asString(raw.subtitle) } : {}),
        ...(asString(raw.badge) ? { badge: asString(raw.badge) } : {}),
        ...(asAccent(raw.accent) ? { accent: asAccent(raw.accent) } : {}),
        ...(asString(raw.state) ? { state: asString(raw.state) } : {}),
        ...(asString(raw.timeline) ? { timeline: asString(raw.timeline) } : {}),
        ...(asString(raw.action) ? { action: asString(raw.action) } : {}),
        ...(typeof raw.frame === "number" && Number.isFinite(raw.frame) ? { frame: raw.frame } : {}),
        ...(raw.appearance === "light" || raw.appearance === "dark" ? { appearance: raw.appearance } : {}),
        ...(isRecord(raw.props) ? { props: raw.props as JsonObject } : {}),
        ...(typeof raw.autoplay === "boolean" ? { autoplay: raw.autoplay } : {}),
        ...(typeof raw.loop === "boolean" ? { loop: raw.loop } : {}),
        ...(highlights && highlights.length > 0 ? { highlights } : {}),
        ...(actions && actions.length > 0 ? { actions } : {}),
      },
    };
  }
  if (type === "suggestions") {
    if (!Array.isArray(raw.items) || raw.items.length === 0) return { error: 'suggestions widget requires a non-empty "items" array' };
    const items: SuggestionItem[] = [];
    for (const entry of raw.items.slice(0, 8)) {
      if (!isRecord(entry)) continue;
      const label = asString(entry.label);
      if (!label) continue;
      const steps = asSteps(entry.steps);
      items.push({
        ...(asString(entry.id) ? { id: asString(entry.id) } : {}),
        label,
        ...(asString(entry.description) ? { description: asString(entry.description) } : {}),
        ...(asString(entry.icon) ? { icon: asString(entry.icon) } : {}),
        ...(asAccent(entry.accent) ? { accent: asAccent(entry.accent) } : {}),
        ...(asString(entry.prompt) ? { prompt: asString(entry.prompt) } : {}),
        ...(asString(entry.command) ? { command: asString(entry.command) } : {}),
        ...(isRecord(entry.args) ? { args: entry.args as Record<string, Json> } : {}),
        ...(steps ? { steps } : {}),
        ...(asString(entry.doc) ? { doc: asString(entry.doc) } : {}),
      });
    }
    if (items.length === 0) return { error: 'suggestions widget "items" must contain objects with "label"' };
    return {
      widget: {
        type: "suggestions",
        ...(asString(raw.title) ? { title: asString(raw.title) } : {}),
        ...(asString(raw.subtitle) ? { subtitle: asString(raw.subtitle) } : {}),
        ...(asString(raw.doc) ? { doc: asString(raw.doc) } : {}),
        items,
      },
    };
  }
  if (type === "tweak") {
    const doc = asString(raw.doc);
    if (!doc) return { error: 'tweak widget requires "doc"' };
    if (!Array.isArray(raw.controls) || raw.controls.length === 0) return { error: 'tweak widget requires a non-empty "controls" array' };
    const controls: TweakControl[] = [];
    for (let i = 0; i < Math.min(raw.controls.length, 10); i += 1) {
      const entry = raw.controls[i];
      if (!isRecord(entry)) continue;
      const label = asString(entry.label);
      const kind = typeof entry.kind === "string" && CONTROL_KINDS.has(entry.kind as TweakControl["kind"]) ? (entry.kind as TweakControl["kind"]) : null;
      if (!label || !kind) continue;
      const value = typeof entry.value === "number" || typeof entry.value === "string" ? entry.value : kind === "slider" ? 0 : "";
      const options = Array.isArray(entry.options) ? entry.options.filter((opt): opt is string => typeof opt === "string") : undefined;
      controls.push({
        id: asString(entry.id) ?? `ctrl_${i}`,
        label,
        kind,
        value,
        ...(typeof entry.min === "number" && Number.isFinite(entry.min) ? { min: entry.min } : {}),
        ...(typeof entry.max === "number" && Number.isFinite(entry.max) ? { max: entry.max } : {}),
        ...(typeof entry.step === "number" && Number.isFinite(entry.step) ? { step: entry.step } : {}),
        ...(asString(entry.unit) ? { unit: asString(entry.unit) } : {}),
        ...(options && options.length > 0 ? { options } : {}),
        ...(asString(entry.targetLabel) ? { targetLabel: asString(entry.targetLabel) } : {}),
        ...(asString(entry.param) ? { param: asString(entry.param) } : {}),
        ...(asString(entry.command) ? { command: asString(entry.command) } : {}),
        ...(isRecord(entry.args) ? { args: entry.args as Record<string, Json> } : {}),
        ...(asString(entry.valueArg) ? { valueArg: asString(entry.valueArg) } : {}),
      });
    }
    if (controls.length === 0) return { error: 'tweak widget "controls" must include valid slider, easing, choice, or color items' };
    return {
      widget: {
        type: "tweak",
        doc,
        ...(asString(raw.title) ? { title: asString(raw.title) } : {}),
        ...(asString(raw.subtitle) ? { subtitle: asString(raw.subtitle) } : {}),
        ...(asString(raw.state) ? { state: asString(raw.state) } : {}),
        ...(asString(raw.timeline) ? { timeline: asString(raw.timeline) } : {}),
        ...(typeof raw.showPreview === "boolean" ? { showPreview: raw.showPreview } : {}),
        controls,
        ...(asString(raw.applyPrompt) ? { applyPrompt: asString(raw.applyPrompt) } : {}),
      },
    };
  }
  if (type === "compare") {
    const doc = asString(raw.doc);
    if (!doc) return { error: 'compare widget requires "doc"' };
    if (!Array.isArray(raw.variants) || raw.variants.length < 2) return { error: 'compare widget requires at least 2 "variants"' };
    const variants: CompareVariant[] = [];
    for (const entry of raw.variants.slice(0, 4)) {
      if (!isRecord(entry)) continue;
      const label = asString(entry.label);
      if (!label) continue;
      variants.push({
        label,
        ...(asString(entry.badge) ? { badge: asString(entry.badge) } : {}),
        ...(asString(entry.state) ? { state: asString(entry.state) } : {}),
        ...(entry.appearance === "light" || entry.appearance === "dark" ? { appearance: entry.appearance } : {}),
        ...(typeof entry.frame === "number" && Number.isFinite(entry.frame) ? { frame: entry.frame } : {}),
        ...(asString(entry.timeline) ? { timeline: asString(entry.timeline) } : {}),
        ...(isRecord(entry.props) ? { props: entry.props as JsonObject } : {}),
        ...(asString(entry.prompt) ? { prompt: asString(entry.prompt) } : {}),
        ...(asString(entry.command) ? { command: asString(entry.command) } : {}),
        ...(isRecord(entry.args) ? { args: entry.args as Record<string, Json> } : {}),
      });
    }
    if (variants.length < 2) return { error: 'compare widget needs at least 2 valid "variants" with labels' };
    return {
      widget: {
        type: "compare",
        doc,
        ...(asString(raw.title) ? { title: asString(raw.title) } : {}),
        ...(asString(raw.subtitle) ? { subtitle: asString(raw.subtitle) } : {}),
        variants,
      },
    };
  }
  if (type === "palette") {
    const tokens = Array.isArray(raw.tokens)
      ? raw.tokens.filter((token): token is string => typeof token === "string" && token.trim().length > 0).slice(0, 12)
      : [];
    const presets: PaletteOption[] = [];
    if (Array.isArray(raw.presets)) {
      for (let i = 0; i < Math.min(raw.presets.length, 6); i += 1) {
        const entry = raw.presets[i];
        if (!isRecord(entry)) continue;
        const label = asString(entry.label);
        if (!label || !Array.isArray(entry.colors)) continue;
        const colors: PaletteColorSlot[] = [];
        for (const slot of entry.colors.slice(0, 8)) {
          if (!isRecord(slot)) continue;
          const role = asString(slot.role);
          if (!role) continue;
          const token = asString(slot.token);
          const light = asString(slot.light);
          const dark = asString(slot.dark);
          if (!token && !light && !dark) continue;
          colors.push({
            role,
            ...(token ? { token: token.replace(/^token:/, "") } : {}),
            ...(light ? { light } : {}),
            ...(dark ? { dark } : {}),
          });
        }
        if (colors.length === 0) continue;
        presets.push({
          id: asString(entry.id) ?? `preset_${i}`,
          label,
          ...(asString(entry.description) ? { description: asString(entry.description) } : {}),
          colors,
          ...(asString(entry.radius) ? { radius: asString(entry.radius)!.replace(/^token:/, "") } : {}),
          ...(asString(entry.spacing) ? { spacing: asString(entry.spacing)!.replace(/^token:/, "") } : {}),
          ...(asString(entry.shadow) ? { shadow: asString(entry.shadow)!.replace(/^token:/, "") } : {}),
          ...(asString(entry.motion) ? { motion: asString(entry.motion)!.replace(/^token:/, "") } : {}),
          ...(asString(entry.prompt) ? { prompt: asString(entry.prompt) } : {}),
        });
      }
    }
    const scales: PaletteScales = {};
    if (isRecord(raw.scales)) {
      const pick = (key: keyof PaletteScales) => {
        const list = raw.scales && isRecord(raw.scales) ? raw.scales[key] : undefined;
        if (!Array.isArray(list)) return;
        const clean = list
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.replace(/^token:/, ""))
          .slice(0, 8);
        if (clean.length > 0) scales[key] = clean;
      };
      pick("radii");
      pick("spacing");
      pick("shadows");
      pick("motion");
    }
    const hasScales = Object.keys(scales).length > 0;
    const allowCustom = typeof raw.allowCustom === "boolean" ? raw.allowCustom : presets.length > 0;
    if (tokens.length === 0 && presets.length === 0 && !allowCustom) {
      return { error: 'palette widget requires a non-empty "tokens" or "presets" array (or allowCustom: true)' };
    }
    return {
      widget: {
        type: "palette",
        ...(asString(raw.title) ? { title: asString(raw.title) } : {}),
        ...(asString(raw.subtitle) ? { subtitle: asString(raw.subtitle) } : {}),
        ...(tokens.length > 0 ? { tokens } : {}),
        ...(presets.length > 0 ? { presets } : {}),
        ...(hasScales ? { scales } : {}),
        ...(typeof raw.allowCustom === "boolean" || presets.length > 0 ? { allowCustom } : {}),
        ...(asString(raw.applyPrompt) ? { applyPrompt: asString(raw.applyPrompt) } : {}),
        ...(asString(raw.doc) ? { doc: asString(raw.doc) } : {}),
        ...(asString(raw.part) ? { part: asString(raw.part) } : {}),
        ...(asString(raw.state) ? { state: asString(raw.state) } : {}),
        ...(asString(raw.field) ? { field: asString(raw.field) } : {}),
      },
    };
  }
  if (type === "summary") {
    const title = asString(raw.title);
    if (!title) return { error: 'summary widget requires "title"' };
    if (!Array.isArray(raw.changes) || raw.changes.length === 0) return { error: 'summary widget requires a non-empty "changes" array' };
    const changes: SummaryChange[] = [];
    for (const entry of raw.changes.slice(0, 12)) {
      if (!isRecord(entry)) continue;
      const label = asString(entry.label);
      const kind = typeof entry.kind === "string" && CHANGE_KINDS.has(entry.kind as SummaryChange["kind"]) ? (entry.kind as SummaryChange["kind"]) : "updated";
      if (!label) continue;
      changes.push({
        kind,
        label,
        ...(asString(entry.detail) ? { detail: asString(entry.detail) } : {}),
        ...(asString(entry.doc) ? { doc: asString(entry.doc) } : {}),
        ...(asString(entry.part) ? { part: asString(entry.part) } : {}),
        ...(asString(entry.state) ? { state: asString(entry.state) } : {}),
      });
    }
    if (changes.length === 0) return { error: 'summary widget "changes" must contain entries with "label"' };
    const nextSteps = Array.isArray(raw.nextSteps)
      ? raw.nextSteps.map(asAction).filter((item): item is WidgetAction => item !== null).slice(0, 6)
      : undefined;
    return {
      widget: {
        type: "summary",
        title,
        ...(asString(raw.subtitle) ? { subtitle: asString(raw.subtitle) } : {}),
        ...(asString(raw.badge) ? { badge: asString(raw.badge) } : {}),
        ...(asAccent(raw.accent) ? { accent: asAccent(raw.accent) } : {}),
        ...(asString(raw.doc) ? { doc: asString(raw.doc) } : {}),
        changes,
        ...(nextSteps && nextSteps.length > 0 ? { nextSteps } : {}),
      },
    };
  }
  if (type === "feedback") {
    const title = asString(raw.title);
    const rawStatus = typeof raw.status === "string" && FEEDBACK_STATUSES.has(raw.status as FeedbackStatus)
      ? (raw.status as FeedbackStatus)
      : undefined;
    if (!title && rawStatus !== "draft") return { error: 'feedback widget requires "title"' };
    if (raw.url !== undefined && raw.url !== "" && !asHttpUrl(raw.url)) {
      return { error: 'feedback widget "url" must be a valid http(s) URL' };
    }
    const url = asHttpUrl(raw.url);
    const issueNumber =
      typeof raw.issueNumber === "number" && Number.isSafeInteger(raw.issueNumber) && raw.issueNumber > 0
        ? raw.issueNumber
        : extractGitHubIssueNumber(url);
    const status: FeedbackStatus = rawStatus ?? (issueNumber ? "submitted" : url ? "ready" : "draft");
    const labels = Array.isArray(raw.labels)
      ? [...new Set(raw.labels.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()))].slice(0, 10)
      : undefined;
    return {
      widget: {
        type: "feedback",
        title: title ?? "",
        status,
        ...(asString(raw.summary) ? { summary: asString(raw.summary) } : {}),
        ...(asString(raw.repo) ? { repo: asString(raw.repo) } : {}),
        ...(asString(raw.area) ? { area: asString(raw.area) } : {}),
        ...(labels && labels.length > 0 ? { labels } : {}),
        ...(url ? { url } : {}),
        ...(issueNumber !== undefined ? { issueNumber } : {}),
        ...(asString(raw.via) ? { via: asString(raw.via) } : {}),
        ...(asString(raw.reason) ? { reason: asString(raw.reason) } : {}),
        ...(asString(raw.example) ? { example: asString(raw.example) } : {}),
        ...(asAccent(raw.accent) ? { accent: asAccent(raw.accent) } : {}),
      },
    };
  }
  return { error: `Unknown widget type "${String(type)}". Use preview, suggestions, tweak, compare, palette, summary, or feedback.` };
}
