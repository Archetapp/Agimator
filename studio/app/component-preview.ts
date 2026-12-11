import { componentParts, componentState, resolveProps, type PropValue, type RawComponent } from "../../web/src/index.js";
import { isObject, type Json, type JsonObject } from "../core/index.js";

/** One axis that a component can fan out across in Group / Gallery view. */
export interface ComponentAxis {
  /** Stable key: `prop:<name>` or `state`. */
  key: string;
  kind: "prop" | "state";
  prop?: string;
  label: string;
  values: Array<{ id: string; label: string; value: Json }>;
}

/**
 * Discovers meaningful axes for showing a component's whole group at once:
 * enum props first (e.g. `tier` with 7 logos, `icon` with 12 tabs),
 * then states (when > 1), then bool props.
 */
export function componentAxes(component: JsonObject | undefined): ComponentAxis[] {
  if (!isObject(component)) return [];
  const props = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const enumAxes: ComponentAxis[] = [];
  const boolAxes: ComponentAxis[] = [];

  for (const [name, spec] of Object.entries(props)) {
    if (!isObject(spec)) continue;
    if (spec.type === "enum" && Array.isArray(spec.values) && spec.values.length > 1) {
      const vals = spec.values.map(String);
      enumAxes.push({
        key: `prop:${name}`,
        kind: "prop",
        prop: name,
        label: name,
        values: vals.map((v) => ({ id: v, label: formatVariantLabel(v), value: v })),
      });
    } else if (spec.type === "bool") {
      boolAxes.push({
        key: `prop:${name}`,
        kind: "prop",
        prop: name,
        label: name,
        values: [
          { id: "false", label: `${name}: off`, value: false },
          { id: "true", label: `${name}: on`, value: true },
        ],
      });
    }
  }

  // Prefer the richest enum prop first (e.g. 7 tiers over 2 styles), keeping declaration order on ties.
  enumAxes.sort((a, b) => b.values.length - a.values.length);

  const stateAxes: ComponentAxis[] = [];
  const states = isObject(component.states) ? Object.keys(component.states) : [];
  if (states.length > 1) {
    stateAxes.push({
      key: "state",
      kind: "state",
      label: "states",
      values: states.map((st) => ({ id: st, label: st, value: st })),
    });
  }

  return [...enumAxes, ...stateAxes, ...boolAxes];
}

/** Formats camelCase variant ids into readable labels while keeping short names crisp. */
export function formatVariantLabel(raw: string): string {
  if (!raw) return raw;
  return raw.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
}

/** Returns numeric fixed dimensions if the component declares fixed numeric width/height. */
export function componentFixedSize(component: JsonObject | undefined): { width: number | null; height: number | null } {
  if (!isObject(component)) return { width: null, height: null };
  const width = typeof component.width === "number" && Number.isFinite(component.width) ? component.width : null;
  const height = typeof component.height === "number" && Number.isFinite(component.height) ? component.height : null;
  return { width, height };
}

/** True for compact icon/badge-sized components (like 32×32 tierLogo or lockIcon) that benefit from compact tiles & zoom. */
export function isCompactComponent(component: JsonObject | undefined): boolean {
  const { width, height } = componentFixedSize(component);
  if (width !== null && height !== null) return width <= 96 && height <= 96;
  if (width !== null) return width <= 96;
  return false;
}

/**
 * Default visual zoom multiplier when viewing a component at "Auto" scale:
 * tiny icons (<= 48px) preview at 2× so their vector details and animations are easy to see.
 */
export function autoComponentZoom(component: JsonObject | undefined): number {
  const { width, height } = componentFixedSize(component);
  const maxDim = Math.max(width ?? 0, height ?? 0);
  if (width !== null && height !== null && maxDim > 0 && maxDim <= 48) return 2;
  return 1;
}

/** Effective base+variant opacity of a part for a given prop set (ignoring state overrides). */
function effectivePartOpacity(
  component: JsonObject,
  partName: string,
  baseOpacity: unknown,
  basePresent: unknown,
  props: Record<string, Json>,
): number {
  let opacity = typeof baseOpacity === "number" ? baseOpacity : 1;
  let present = typeof basePresent === "number" ? basePresent : 1;
  const variants = isObject(component.variants) ? (component.variants as Record<string, Record<string, JsonObject>>) : {};
  const declared = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  for (const [propName, spec] of Object.entries(declared)) {
    const table = variants[propName];
    if (!isObject(table)) continue;
    const rawVal = props[propName] !== undefined ? props[propName] : spec.default;
    const entry = table[String(rawVal)];
    if (!isObject(entry)) continue;
    const opacityOverride = entry[`${partName}.opacity`];
    if (typeof opacityOverride === "number") opacity = opacityOverride;
    const presentOverride = entry[`${partName}.present`];
    if (typeof presentOverride === "number") present = presentOverride;
  }
  return present <= 0 ? 0 : opacity;
}

/**
 * When a user selects a layer in the outline that is currently hidden (`opacity === 0` or `present === 0`)
 * because another variant is active (e.g., clicking `dataAnalysis` in `tierLogo` while
 * `tier = foundations`), returns the minimal prop override that makes that part visible.
 */
export function revealPartProps(
  component: JsonObject | undefined,
  partName: string | null,
  currentProps: Record<string, Json>,
): Record<string, Json> | null {
  if (!isObject(component) || !partName) return null;
  let parts: ReturnType<typeof componentParts>;
  try {
    parts = componentParts(component as unknown as RawComponent);
  } catch {
    return null;
  }
  if (!parts.has(partName)) return null;

  const declared = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const variants = isObject(component.variants) ? (component.variants as Record<string, Record<string, JsonObject>>) : {};

  // Build resolved baseline props.
  const baseProps: Record<string, Json> = {};
  for (const [name, spec] of Object.entries(declared)) {
    if (!isObject(spec)) continue;
    if (currentProps[name] !== undefined) baseProps[name] = currentProps[name]!;
    else if (spec.default !== undefined) baseProps[name] = spec.default;
    else if (spec.type === "enum" && Array.isArray(spec.values) && spec.values.length > 0) baseProps[name] = spec.values[0]!;
    else if (spec.type === "bool") baseProps[name] = false;
  }

  // Walk from clicked part up to root; if any ancestor is hidden (opacity <= 0.01), try revealing it via variants.
  const chain: string[] = [];
  for (let cur: string | null = partName; cur; cur = parts.get(cur)?.parent ?? null) chain.push(cur);

  const updates: Record<string, Json> = {};
  const working = { ...baseProps };

  for (const ancestor of chain) {
    const rawPart = parts.get(ancestor)?.raw as Record<string, unknown> | undefined;
    if (!rawPart) continue;
    const currentOpacity = effectivePartOpacity(component, ancestor, rawPart.opacity, rawPart.present, working);
    if (currentOpacity > 0.01) continue;

    // Look for a prop with a variant table whose candidate value makes this ancestor visible.
    for (const [propName, spec] of Object.entries(declared)) {
      if (!isObject(spec) || !isObject(variants[propName])) continue;
      const candidates: Json[] =
        spec.type === "enum" && Array.isArray(spec.values)
          ? (spec.values as Json[])
          : spec.type === "bool"
            ? [true, false]
            : [];
      for (const candidate of candidates) {
        if (working[propName] === candidate) continue;
        const trial = { ...working, [propName]: candidate };
        if (effectivePartOpacity(component, ancestor, rawPart.opacity, rawPart.present, trial) > 0.01) {
          working[propName] = candidate;
          updates[propName] = candidate;
          break;
        }
      }
      if (effectivePartOpacity(component, ancestor, rawPart.opacity, rawPart.present, working) > 0.01) break;
    }
  }

  return Object.keys(updates).length > 0 ? updates : null;
}

/**
 * True when varying `propName` switches the component's resting state-machine state
 * (e.g. `mood` -> `idle`/`happy`/`thinking` or `tint` -> `blue`/`green`/`red`), or
 * when the prop is referenced in `component.machine` without any `component.variants`
 * table of its own.
 */
export function propDrivesMachineState(
  component: JsonObject | undefined,
  propName: string,
  baseProps: Record<string, PropValue> = {},
): boolean {
  if (!isObject(component) || !propName) return false;
  const machine = Array.isArray(component.machine) ? (component.machine as JsonObject[]) : [];
  if (machine.length === 0) return false;

  const referencedInMachine = machine.some((rule) => isObject(rule) && isObject(rule.when) && propName in rule.when);
  if (!referencedInMachine) return false;

  const variants = isObject(component.variants) ? (component.variants as Record<string, unknown>) : {};
  const hasVariants = isObject(variants[propName]) && Object.keys(variants[propName] as JsonObject).length > 0;
  if (!hasVariants) return true;

  const declared = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const spec = declared[propName];
  if (!isObject(spec)) return false;

  const candidates: PropValue[] =
    spec.type === "enum" && Array.isArray(spec.values)
      ? spec.values.map(String)
      : spec.type === "bool"
        ? [false, true]
        : [];
  if (candidates.length < 2) return false;

  const raw = component as unknown as RawComponent;
  const variesUnder = (seedProps: Record<string, PropValue>): boolean => {
    const seen = new Set<string>();
    for (const candidate of candidates) {
      try {
        const resolved = resolveProps(raw, { ...seedProps, [propName]: candidate });
        seen.add(componentState(raw, resolved, {}));
        if (seen.size > 1) return true;
      } catch {
        // Ignore transient invalid props while editing
      }
    }
    return false;
  };

  return variesUnder(baseProps) || (Object.keys(baseProps).length > 0 && variesUnder({}));
}

/**
 * Resolves the state to pass to `DomComponent.showState(...)` for one tile in Group view:
 * - State axis -> forces that tile's state (`String(itemValue)`).
 * - Prop axis whose prop drives the state machine -> `null` (Live Machine) so each tile
 *   evaluates its own prop value through `component.machine` instead of collapsing all
 *   tiles into `selectedState`.
 * - Pure variant prop axis (e.g. `body`, `role`, `icon`) -> preserves `selectedState`
 *   so users can inspect every variant under a chosen pose/state.
 */
export function resolveGroupTileState(
  component: JsonObject | undefined,
  axis: ComponentAxis,
  itemValue: Json,
  baseProps: Record<string, PropValue>,
  selectedState: string | null,
): string | null {
  if (axis.kind === "state") return String(itemValue);
  if (!axis.prop || selectedState === null) return null;
  if (propDrivesMachineState(component, axis.prop, baseProps)) return null;
  return selectedState;
}

/** Computes merged props for previewing a component (sample text + optional timeline `with` + user overrides). */
export function resolveComponentPreviewProps(
  component: JsonObject,
  userPreview: Record<string, Json>,
  timelineName?: string | null,
): Record<string, PropValue> {
  const declared = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const samples: Record<string, PropValue> = {};
  for (const [name, prop] of Object.entries(declared)) {
    if (isObject(prop) && prop.type === "text" && prop.default === undefined) {
      samples[name] = name === "title" || name === "label" ? "UNLOCK NOW" : "Text";
    }
  }
  const timelines = isObject(component.timelines) ? (component.timelines as Record<string, JsonObject>) : {};
  const rawTimeline = timelineName ? timelines[timelineName] : undefined;
  const withProps = isObject(rawTimeline?.with) ? (rawTimeline.with as Record<string, PropValue>) : {};
  return { ...samples, ...withProps, ...(userPreview as Record<string, PropValue>) };
}

/**
 * True when a component has native live interactive behavior in `DomComponent`:
 * part tap zones (`part.tap`), declarative `triggers`, hover pointer `bindings`,
 * interactive `machine` inputs (`pressed`, `hovered`, `focused`, `*Pressed`),
 * root `events.tap`, or state-bound looping timelines (`states.<name>.timeline`).
 */
export function isInteractiveComponent(component: JsonObject | undefined): boolean {
  if (!isObject(component)) return false;
  if (Array.isArray(component.triggers) && component.triggers.length > 0) return true;
  if (Array.isArray(component.bindings) && component.bindings.length > 0) return true;
  if (isObject(component.events) && "tap" in component.events) return true;
  if (isObject(component.states)) {
    for (const st of Object.values(component.states as Record<string, unknown>)) {
      if (isObject(st) && typeof st.timeline === "string" && st.timeline.length > 0) return true;
    }
  }
  if (Array.isArray(component.machine)) {
    for (const rule of component.machine) {
      if (!isObject(rule) || !isObject(rule.when)) continue;
      for (const key of Object.keys(rule.when)) {
        if (key === "pressed" || key === "hovered" || key === "focused" || key.endsWith("Pressed")) return true;
      }
    }
  }
  try {
    for (const part of componentParts(component as unknown as RawComponent).values()) {
      if (typeof part.raw.tap === "string" && part.raw.tap.length > 0) return true;
    }
  } catch {
    // Ignore transient invalid component trees while editing
  }
  return false;
}

/**
 * True only when the user is explicitly playing, previewing, or scrubbing a component timeline
 * on the Studio canvas. Merely keeping the bottom Timelines tab open at frame 0 (paused, with no
 * active preview) leaves Live mode in control so state-bound timelines and tap triggers run natively.
 */
export function isComponentTimelineEngaged(opts: {
  activeTimeline: string | null;
  isPreviewForDoc: boolean;
  playing: boolean;
  frame: number;
}): boolean {
  return Boolean(opts.activeTimeline) && (opts.isPreviewForDoc || opts.playing || opts.frame > 0);
}

/**
 * True when canvas part-selection drag handles (`PartHandles`) must stay out of the way so
 * pointer events reach `DomComponent` directly: while playing a timeline, or in Live mode
 * (`state === null`) on an interactive component.
 */
export function shouldSuppressPartHandles(opts: {
  component: JsonObject | undefined;
  state: string | null;
  playing: boolean;
}): boolean {
  if (opts.playing) return true;
  return opts.state === null && isInteractiveComponent(opts.component);
}
