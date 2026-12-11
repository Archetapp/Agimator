import {
  COMPONENT_INPUTS,
  componentLooks,
  componentParts,
  componentState,
  componentTransition,
  componentTimelineCues,
  layoutComponent,
  mirrorComponentLooks,
  prepareComponentTimeline,
  resolveProps,
  sampleComponentTimeline,
  sampleComponentTransition,
  type Document,
  type LayoutDirection,
  type LayoutFrame,
  type Look,
  type PropValue,
  type RGBA,
  type TextMeasurer,
  type Theme,
  type ThemeMotionToken,
  type ThemeShadowToken,
} from "../../web/src/index.js";
import { round, roundDeep, tokenResolver } from "./fixtures.js";

/** The stub text engine conformance files use (spec/components.md §8). */
export interface MeasureStub {
  perChar: number;
  lineHeight: number;
}

/** Props and inputs together, as fixture cases write them; inputs are the names in `COMPONENT_INPUTS`. */
export type Settings = Record<string, PropValue>;

/** One layout and look check. */
export interface ComponentCase {
  props?: Settings;
  inputs?: Record<string, boolean>;
  size: [number, number];
  /** Lays out and draws in this direction (spec §4.1): frames mirror in their parents and looks are the ones drawn under it. */
  direction?: LayoutDirection;
  state?: string;
  measured?: [number, number];
  frames?: Record<string, LayoutFrame>;
  looks?: Record<string, Look>;
}

/** One transition check: settle in `props` + `from`, then switch to `props` + `to`. */
export interface ComponentTransitionCase {
  props?: Settings;
  from: Settings;
  to: Settings;
  states?: [string, string];
  frames?: number;
  samples: Array<{ frame: number; looks?: Record<string, Look> }>;
}

/** One timeline check (spec §7.1): the values its tracks give at each sampled frame, and every cue it fires. */
export interface ComponentTimelineCase {
  props?: Settings;
  timeline: string;
  params?: Record<string, number>;
  /** The component's laid-out size the timeline plays at: its `width` and `height` (spec §7.1). */
  size?: [number, number];
  duration?: number;
  samples: Array<{ frame: number; values?: Record<string, Record<string, number | string>> }>;
  cues?: Array<{ frame: number; emit: string; value?: number }>;
}

/** A component fixture's expected file. */
export interface ComponentExpected {
  tokens?: Record<string, RGBA>;
  radii?: Record<string, number>;
  spacing?: Record<string, number>;
  shadows?: Record<string, ThemeShadowToken>;
  motion?: Record<string, ThemeMotionToken>;
  measure: MeasureStub;
  cases: ComponentCase[];
  transitions?: ComponentTransitionCase[];
  timelines?: ComponentTimelineCase[];
}

/** Reconstructs a minimal Theme containing the fixture's scalar, shadow, and motion tokens. */
export function fixtureTheme(header: ComponentExpected): Theme | undefined {
  if (!header.radii && !header.spacing && !header.shadows && !header.motion) return undefined;
  return {
    name: "fixture",
    appearances: ["light"],
    fonts: {},
    textStyles: {},
    colors: {},
    ...(header.radii ? { radii: Object.fromEntries(Object.entries(header.radii).map(([k, value]) => [k, { value }])) } : {}),
    ...(header.spacing ? { spacing: Object.fromEntries(Object.entries(header.spacing).map(([k, value]) => [k, { value }])) } : {}),
    ...(header.shadows ? { shadows: header.shadows } : {}),
    ...(header.motion ? { motion: header.motion } : {}),
  };
}

/** The stub measurer: `n · perChar` wide on one line, wrapping to `maxWidth`; with `hugLines`, a wrapped string is as wide as the most whole characters a line holds. */
export function stubMeasurer(stub: MeasureStub): TextMeasurer {
  return (text, _style, maxWidth, hugLines = false) => {
    const width = text.length * stub.perChar;
    if (width <= maxWidth || maxWidth <= 0) return [width, stub.lineHeight];
    const lineWidth = hugLines && stub.perChar > 0 ? Math.floor(maxWidth / stub.perChar) * stub.perChar : maxWidth;
    return [lineWidth, Math.ceil(width / maxWidth) * stub.lineHeight];
  };
}

/** Splits fixture settings into props and inputs. */
export function splitSettings(settings: Settings = {}): { props: Record<string, PropValue>; inputs: Record<string, boolean> } {
  const props: Record<string, PropValue> = {};
  const inputs: Record<string, boolean> = {};
  for (const [name, value] of Object.entries(settings)) {
    if ((COMPONENT_INPUTS as readonly string[]).includes(name)) inputs[name] = value === true;
    else props[name] = value;
  }
  return { props, inputs };
}

function roundLooks(looks: Record<string, Look>): Record<string, Look> {
  const rounded: Record<string, Look> = {};
  for (const [part, look] of Object.entries(looks)) {
    rounded[part] = Object.fromEntries(
      Object.entries(look).map(([field, value]) => [field, typeof value === "string" ? value : roundDeep(value as number | number[])]),
    ) as Look;
  }
  return rounded;
}

/** Only the fields that differ between two sets of looks, for compact transition samples. */
function changedFields(from: Record<string, Look>, to: Record<string, Look>): Array<[string, string]> {
  const fields: Array<[string, string]> = [];
  for (const [part, look] of Object.entries(to)) {
    for (const [field, value] of Object.entries(look)) {
      if (JSON.stringify(value) !== JSON.stringify(from[part]?.[field])) fields.push([part, field]);
    }
  }
  return fields;
}

/** Computes a component fixture's expected values with the reference, keeping its inputs. */
export function buildComponentExpected(doc: Document, header: ComponentExpected): ComponentExpected {
  const component = doc.component!;
  const resolveColor = tokenResolver(header.tokens);
  const theme = fixtureTheme(header);
  const measure = stubMeasurer(header.measure);
  const cases = header.cases.map((entry) => {
    const props = resolveProps(component, { ...(entry.props ?? {}) });
    const inputs = entry.inputs ?? {};
    const state = componentState(component, props, inputs);
    const direction = entry.direction ?? "ltr";
    const { size, frames } = layoutComponent(component, props, entry.size, measure, theme, direction);
    const looks = componentLooks(component, props, state, resolveColor, theme);
    return {
      ...(entry.props ? { props: entry.props } : {}),
      ...(entry.inputs ? { inputs: entry.inputs } : {}),
      size: entry.size,
      ...(entry.direction ? { direction: entry.direction } : {}),
      state,
      measured: roundDeep(size) as [number, number],
      frames: Object.fromEntries(Object.entries(frames).map(([part, frame]) => [part, roundDeep(frame) as LayoutFrame])),
      looks: roundLooks(direction === "rtl" ? mirrorComponentLooks(looks, componentParts(component)) : looks),
    };
  });
  const transitions = (header.transitions ?? []).map((entry) => {
    const before = splitSettings({ ...(entry.props ?? {}), ...entry.from });
    const after = splitSettings({ ...(entry.props ?? {}), ...entry.to });
    const fromProps = resolveProps(component, before.props);
    const toProps = resolveProps(component, after.props);
    const fromState = componentState(component, fromProps, before.inputs);
    const toState = componentState(component, toProps, after.inputs);
    const fromLooks = componentLooks(component, fromProps, fromState, resolveColor, theme);
    const toLooks = componentLooks(component, toProps, toState, resolveColor, theme);
    const transition = componentTransition(component, fromState, toState, doc.fps, theme);
    const fields = changedFields(fromLooks, toLooks);
    return {
      ...(entry.props ? { props: entry.props } : {}),
      from: entry.from,
      to: entry.to,
      states: [fromState, toState] as [string, string],
      frames: transition ? round(transition.frames) : 0,
      samples: entry.samples.map(({ frame }) => {
        const looks = transition ? sampleComponentTransition(transition, fromLooks, toLooks, frame, doc.fps) : toLooks;
        const picked: Record<string, Look> = {};
        for (const [part, field] of fields) (picked[part] ??= {})[field] = looks[part]![field]!;
        return { frame, looks: roundLooks(picked) };
      }),
    };
  });
  const timelines = (header.timelines ?? []).map((entry) => {
    const props = resolveProps(component, splitSettings(entry.props).props);
    const timeline = prepareComponentTimeline(component, props, entry.timeline, doc.fps, entry.params ?? {}, entry.size ?? [0, 0]);
    return {
      ...(entry.props ? { props: entry.props } : {}),
      timeline: entry.timeline,
      ...(entry.params ? { params: entry.params } : {}),
      ...(entry.size ? { size: entry.size } : {}),
      duration: round(timeline.duration),
      samples: entry.samples.map(({ frame }) => {
        const values = sampleComponentTimeline(timeline, frame);
        return { frame, values: Object.fromEntries(Object.entries(values).map(([part, fields]) => [part, Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, typeof value === "string" ? value : round(value)]))])) };
      }),
      cues: componentTimelineCues(timeline, -1, timeline.duration).map((cue) => ({ frame: round(cue.frame), emit: cue.emit, ...(cue.value !== undefined ? { value: cue.value } : {}) })),
    };
  });
  return {
    ...(header.tokens ? { tokens: header.tokens } : {}),
    ...(header.radii ? { radii: header.radii } : {}),
    ...(header.spacing ? { spacing: header.spacing } : {}),
    ...(header.shadows ? { shadows: header.shadows } : {}),
    ...(header.motion ? { motion: header.motion } : {}),
    measure: header.measure,
    cases,
    ...(transitions.length > 0 ? { transitions } : {}),
    ...(timelines.length > 0 ? { timelines } : {}),
  };
}
