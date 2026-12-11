import {
  COMPONENT_INPUTS,
  checkTheme,
  componentState,
  componentTransition,
  layoutComponent,
  parseColorRef,
  resolveProps,
  themeColor,
  type Document,
  type PropValue,
  type RGBA,
  type Theme,
  type ThemeMotionToken,
  type ThemeShadowToken,
} from "../../web/src/index.js";
import { documentTokens, type JsonObject } from "../../studio/core/index.js";
import { stubMeasurer, type ComponentCase, type ComponentExpected, type ComponentTimelineCase, type ComponentTransitionCase, type Settings } from "./component-fixtures.js";

const MEASURE = { perChar: 10, lineHeight: 20 };
const WIDE: [number, number] = [320, 200];
const NARROW: [number, number] = [100, 200];
const MAX_COMBINATIONS = 48;

/** Every value each enum and bool prop can take, crossed, defaults first (so the first combination is the default look), with a sample for text props. Capped so files stay readable. */
function propCombinations(doc: Document): Settings[] {
  let combinations: Settings[] = [{}];
  for (const [name, prop] of Object.entries(doc.component!.props ?? {})) {
    const fallback = prop.type === "bool" ? (prop.default ?? false) : (prop.default ?? prop.values?.[0]);
    const values: PropValue[] =
      prop.type === "enum" ? [fallback as string, ...(prop.values ?? []).filter((value) => value !== fallback)]
      : prop.type === "bool" ? [fallback as boolean, !fallback]
      : prop.type === "list" ? [Array.isArray(prop.default) ? [...prop.default] : [], (prop.values ?? []).slice(0, 3)]
      : prop.type === "text" ? [name === "title" || name === "label" ? "UNLOCK NOW" : "Text"]
      : [];
    if (values.length === 0) continue;
    combinations = combinations
      .flatMap((settings) => values.map((value) => ({ ...settings, [name]: value })))
      .slice(0, MAX_COMBINATIONS);
  }
  return combinations;
}

/** The theme's Light values for every color, radius, spacing, shadow, and motion token the document uses. */
function usedThemeTokens(raw: JsonObject, checked: Theme): {
  tokens: Record<string, RGBA>;
  radii?: Record<string, number>;
  spacing?: Record<string, number>;
  shadows?: Record<string, ThemeShadowToken>;
  motion?: Record<string, ThemeMotionToken>;
} {
  const tokens: Record<string, RGBA> = {};
  const radii: Record<string, number> = {};
  const spacing: Record<string, number> = {};
  const shadows: Record<string, ThemeShadowToken> = {};
  const motion: Record<string, ThemeMotionToken> = {};
  const addColor = (token: string) => {
    const color = themeColor(checked, token, "light");
    if (color) tokens[token] = color;
  };
  for (const token of documentTokens(raw)) {
    addColor(token);
    if (checked.radii?.[token] !== undefined) radii[token] = checked.radii[token]!.value;
    if (checked.spacing?.[token] !== undefined) spacing[token] = checked.spacing[token]!.value;
    const shadow = checked.shadows?.[token];
    if (shadow) {
      shadows[token] = { color: shadow.color, opacity: shadow.opacity, radius: shadow.radius, offsetX: shadow.offsetX, offsetY: shadow.offsetY };
      const parsed = parseColorRef(shadow.color);
      if (parsed) addColor(parsed.token);
    }
    const preset = checked.motion?.[token];
    if (preset) motion[token] = { duration: preset.duration, easing: preset.easing };
  }
  return {
    tokens,
    ...(Object.keys(radii).length > 0 ? { radii } : {}),
    ...(Object.keys(spacing).length > 0 ? { spacing } : {}),
    ...(Object.keys(shadows).length > 0 ? { shadows } : {}),
    ...(Object.keys(motion).length > 0 ? { motion } : {}),
  };
}

/**
 * The cases an app component is checked with on every runtime: each
 * combination of its props, alone and with each input (pressed, hovered,
 * focused) that changes its state, at a wide size, plus a narrow case that
 * wraps text, and every transition between the default look and each input
 * or bool prop that changes the state, both ways. Expected values are
 * filled in by `buildComponentExpected`, like any component fixture.
 */
export function appComponentHeader(doc: Document, raw: JsonObject, theme: unknown): ComponentExpected {
  const checked = checkTheme(theme).theme;
  if (!checked) throw new Error("theme/agimator.theme.json is not a valid theme");
  const component = doc.component!;
  const cases: ComponentCase[] = [];
  const seen = new Set<string>();
  for (const settings of propCombinations(doc)) {
    const props = resolveProps(component, settings as Record<string, PropValue>);
    for (const input of [null, ...COMPONENT_INPUTS]) {
      const inputs = input ? { [input]: true } : {};
      const key = `${JSON.stringify(settings)}|${componentState(component, props, inputs)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cases.push({ props: settings, ...(input ? { inputs } : {}), size: WIDE });
    }
  }
  const first = propCombinations(doc)[0] ?? {};
  cases.push({ props: first, size: NARROW });
  // The default look laid out right to left (spec §4.1): frames mirrored in their parents, looks as drawn.
  cases.push({ props: first, size: WIDE, direction: "rtl" });
  const transitions: ComponentTransitionCase[] = [];
  const baseProps = resolveProps(component, first as Record<string, PropValue>);
  const baseState = componentState(component, baseProps, {});
  const flips: Settings[] = [
    ...COMPONENT_INPUTS.map((input) => ({ [input]: true })),
    ...Object.entries(component.props ?? {}).filter(([, prop]) => prop.type === "bool").map(([name, prop]) => ({ [name]: !(prop.default ?? false) })),
  ];
  for (const flip of flips) {
    const [name, value] = Object.entries(flip)[0]!;
    const isInput = (COMPONENT_INPUTS as readonly string[]).includes(name);
    const toState = isInput
      ? componentState(component, baseProps, { [name]: true })
      : componentState(component, resolveProps(component, { ...first, [name]: value } as Record<string, PropValue>), {});
    if (toState === baseState) continue;
    const input = name;
    const samples = (from: string, to: string) => {
      const frames = componentTransition(component, from, to, doc.fps, checked)?.frames ?? 0;
      return [0, frames / 2, frames].map((frame) => ({ frame: Math.round(frame * 1000) / 1000 }));
    };
    const back = isInput ? {} : { [input]: first[input] ?? !value };
    transitions.push(
      { props: first, from: isInput ? {} : back, to: flip, samples: samples(baseState, toState) },
      { props: first, from: flip, to: back, samples: samples(toState, baseState) },
    );
  }
  const laidOut = layoutComponent(component, baseProps, WIDE, stubMeasurer(MEASURE), checked).size;
  const size: [number, number] = [Math.round(laidOut[0] * 1000) / 1000, Math.round(laidOut[1] * 1000) / 1000];
  const timelines: ComponentTimelineCase[] = Object.entries(component.timelines ?? {}).map(([name, timeline]) => {
    const duration = typeof timeline.duration === "number" ? timeline.duration : 60;
    return { props: first, timeline: name, size, samples: Array.from({ length: 9 }, (_, index) => ({ frame: Math.round(((duration * index) / 8) * 1000) / 1000 })) };
  });
  return {
    ...usedThemeTokens(raw, checked),
    measure: MEASURE,
    cases,
    ...(transitions.length > 0 ? { transitions } : {}),
    ...(timelines.length > 0 ? { timelines } : {}),
  };
}
