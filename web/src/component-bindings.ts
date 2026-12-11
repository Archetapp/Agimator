import type { Look, PropValue, RawComponent } from "./component.js";
import { propScope } from "./component.js";
import { parseEasing } from "./easing.js";
import { evaluateExpression } from "./expr.js";
import { themeMotion, type Theme } from "./theme.js";
import type { Easing } from "./types.js";

/** Spring configuration for reactive bindings (spec §7.3). */
export type BindingSpringSpec = string | { response?: number; damping?: number; duration?: number; bounce?: number };

/** A continuous reactive field binding on a component part (spec §7.3). */
export interface RawComponentBinding {
  part: string;
  field: string;
  expr: number | string;
  /** Optional prop / input / state condition (`hovered`, `pressed`, `focused`, `<event>Pressed`, `"state"`, or props). */
  when?: Record<string, PropValue>;
  /** Optional spring smoothing (`"token:motion.*"`, `"springResponse(r, d)"`, `"spring(d[, v])"`, or `{ response?, damping? }`). */
  spring?: BindingSpringSpec;
  /** Overrides combination mode: `true` adds to base look, `false` replaces base look; omitted uses field default (additive for translates/rotates/tilts, multiplicative for scales, replace for others). */
  additive?: boolean;
  doc?: string;
}

/** Normalized pointer position `[0, 1]` within component bounds (spec §7.3). */
export interface ComponentPointer {
  x: number;
  y: number;
}

/** Resolved physical parameters of a damped harmonic oscillator. */
export interface SpringParams {
  omega: number;
  zeta: number;
}

/** Resolved crossfade timing for timeline `blendIn` / `blendOut` (spec §7.1 / §7.2). */
export interface ResolvedBlend {
  durationMs: number;
  easing: Easing;
}

/** Stateful per-binding spring tracker. */
export interface BindingSpringState {
  value: number;
  velocity: number;
  initialized: boolean;
  /** For replacement bindings: true while actively overriding or returning smoothly to base look. */
  engaging: boolean;
}

const DEFAULT_ADDITIVE_FIELDS = new Set(["translateX", "translateY", "rotate", "tiltX", "tiltY"]);
const DEFAULT_MULTIPLICATIVE_FIELDS = new Set(["scale", "scaleX", "scaleY"]);

const DEFAULT_CUBIC_EASE_OUT: Easing = {
  name: "cubicEaseOut",
  isHold: false,
  progress: (p) => {
    const t = Math.min(1, Math.max(0, p));
    return 1 - Math.pow(1 - t, 3);
  },
};

function clampUnit(value: number | undefined, fallback = 0.5): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function bindingMode(binding: RawComponentBinding): "add" | "multiply" | "replace" {
  if (binding.additive === true) return "add";
  if (binding.additive === false) return "replace";
  if (DEFAULT_ADDITIVE_FIELDS.has(binding.field)) return "add";
  if (DEFAULT_MULTIPLICATIVE_FIELDS.has(binding.field)) return "multiply";
  return "replace";
}

function propValueMatches(actual: PropValue | undefined, expected: PropValue): boolean {
  if (actual === expected) return true;
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return actual.length === expected.length && actual.every((item, idx) => item === expected[idx]);
  }
  return false;
}

/** True when a binding's optional `when` clause matches the current props, inputs, and state. */
export function bindingMatchesWhen(
  when: Record<string, PropValue> | undefined,
  props: Record<string, PropValue>,
  inputs: Record<string, boolean>,
  state: string,
): boolean {
  if (!when) return true;
  return Object.entries(when).every(([key, expected]) => {
    if (key === "state") return state === expected;
    const actual = key in props ? props[key] : (inputs[key] ?? false);
    return propValueMatches(actual, expected);
  });
}

/** Resolves a `blendIn` / `blendOut` duration (ms number or `"token:motion.*"`) to `{ durationMs, easing }` or `null`. */
export function resolveBlendConfig(spec: number | string | undefined, theme?: Theme): ResolvedBlend | null {
  if (spec === undefined) return null;
  if (typeof spec === "number") {
    if (!Number.isFinite(spec) || spec <= 0) return null;
    return { durationMs: spec, easing: DEFAULT_CUBIC_EASE_OUT };
  }
  if (typeof spec === "string" && spec.startsWith("token:")) {
    const preset = themeMotion(theme, spec.slice("token:".length));
    if (preset && preset.duration > 0) {
      let easing = DEFAULT_CUBIC_EASE_OUT;
      try {
        easing = parseEasing(preset.easing);
      } catch {
        // fallback to cubic ease-out
      }
      return { durationMs: preset.duration * 1000, easing };
    }
    return { durationMs: 180, easing: DEFAULT_CUBIC_EASE_OUT };
  }
  return null;
}

/** Resolves a binding's `spring` config (`"token:motion.*"`, `"springResponse(r, d)"`, `"spring(d[, v])"`, or `{ response?, damping? }`) into oscillator parameters. */
export function resolveBindingSpring(spec: BindingSpringSpec | undefined, theme?: Theme): SpringParams | null {
  if (spec === undefined) return null;
  const fallback: SpringParams = { omega: (2 * Math.PI) / 0.28, zeta: 0.85 };
  if (typeof spec === "object" && spec !== null) {
    if (spec.duration !== undefined || spec.bounce !== undefined) {
      const duration = Math.max(0.02, typeof spec.duration === "number" && Number.isFinite(spec.duration) ? spec.duration : 0.28);
      const bounce = typeof spec.bounce === "number" && Number.isFinite(spec.bounce) ? Math.min(Math.max(spec.bounce, -1), 0.95) : 0;
      return { omega: (2 * Math.PI) / duration, zeta: Math.max(0.05, 1 - bounce) };
    }
    const response = Math.max(0.02, typeof spec.response === "number" && Number.isFinite(spec.response) ? spec.response : 0.28);
    const zeta = Math.max(0.05, typeof spec.damping === "number" && Number.isFinite(spec.damping) ? spec.damping : 0.85);
    return { omega: (2 * Math.PI) / response, zeta };
  }
  if (typeof spec !== "string") return null;

  const parseEasingSpring = (easingStr: string, durationSec?: number): SpringParams | null => {
    const trimmed = easingStr.replace(/\s+/g, "");
    const sr = /^springResponse\(([^,]+),([^)]+)\)$/.exec(trimmed);
    if (sr) {
      const response = Number(sr[1]);
      const damping = Number(sr[2]);
      if (Number.isFinite(response) && response > 0 && Number.isFinite(damping) && damping > 0) {
        return { omega: (2 * Math.PI) / Math.max(0.02, response), zeta: Math.max(0.05, damping) };
      }
    }
    const sb = /^springBounce\(([^,]+),([^,)]+)(?:,([^)]+))?\)$/.exec(trimmed);
    if (sb) {
      const duration = Number(sb[1]);
      const bounce = Number(sb[2]);
      if (Number.isFinite(duration) && duration > 0 && Number.isFinite(bounce) && bounce >= -1 && bounce < 1) {
        return { omega: (2 * Math.PI) / Math.max(0.02, duration), zeta: Math.max(0.05, 1 - bounce) };
      }
    }
    const sp = /^spring\(([^,)]+)(?:,([^)]+))?\)$/.exec(trimmed);
    if (sp) {
      const damping = Number(sp[1]);
      if (Number.isFinite(damping) && damping > 0) {
        const zeta = Math.min(Math.max(damping, 0.05), 1.5);
        const dur = Math.max(0.05, durationSec && durationSec > 0 ? durationSec : 0.35);
        return { omega: 4.6 / (Math.min(zeta, 0.999) * dur), zeta };
      }
    }
    return null;
  };

  if (spec.startsWith("token:")) {
    const preset = themeMotion(theme, spec.slice("token:".length));
    if (!preset) return fallback;
    const fromSpring = parseEasingSpring(preset.easing, preset.duration);
    if (fromSpring) return fromSpring;
    const response = Math.max(0.05, preset.duration > 0 ? preset.duration : 0.28);
    return { omega: (2 * Math.PI) / response, zeta: 1 };
  }

  return parseEasingSpring(spec) ?? fallback;
}

/**
 * Exact closed-form damped harmonic oscillator step over `dt` seconds.
 * Unconditionally stable at any refresh rate and deterministic across platforms.
 */
export function stepSpring(
  value: number,
  velocity: number,
  target: number,
  spring: SpringParams,
  dt: number,
): { value: number; velocity: number; settled: boolean } {
  const step = Math.min(Math.max(dt, 0), 0.05);
  const x0 = value - target;
  const v0 = velocity;
  if (Math.abs(x0) < 1e-4 && Math.abs(v0) < 1e-3) {
    return { value: target, velocity: 0, settled: true };
  }
  if (step <= 0) {
    return { value, velocity, settled: false };
  }
  const omega = spring.omega;
  const zeta = spring.zeta;
  let x: number;
  let v: number;

  if (zeta < 1 - 1e-4) {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const exp = Math.exp(-zeta * omega * step);
    const cos = Math.cos(wd * step);
    const sin = Math.sin(wd * step);
    const c1 = x0;
    const c2 = (v0 + zeta * omega * x0) / wd;
    x = exp * (c1 * cos + c2 * sin);
    v = exp * ((-zeta * omega * c1 + wd * c2) * cos + (-zeta * omega * c2 - wd * c1) * sin);
  } else if (Math.abs(zeta - 1) <= 1e-4) {
    const exp = Math.exp(-omega * step);
    const k = v0 + omega * x0;
    x = exp * (x0 + k * step);
    v = exp * (v0 - k * omega * step);
  } else {
    const wd = omega * Math.sqrt(zeta * zeta - 1);
    const r1 = -omega * zeta + wd;
    const r2 = -omega * zeta - wd;
    const c1 = (v0 - r2 * x0) / (r1 - r2);
    const c2 = x0 - c1;
    const e1 = Math.exp(r1 * step);
    const e2 = Math.exp(r2 * step);
    x = c1 * e1 + c2 * e2;
    v = c1 * r1 * e1 + c2 * r2 * e2;
  }

  if (Math.abs(x) < 1e-3 && Math.abs(v) < 1e-2) {
    return { value: target, velocity: 0, settled: true };
  }
  return { value: target + x, velocity: v, settled: false };
}

/** Builds the numeric expression scope for reactive bindings (spec §7.3). */
export function bindingScope(
  props: Record<string, PropValue>,
  inputs: Record<string, boolean>,
  fps: number,
  size: [number, number],
  pointer: ComponentPointer,
): Record<string, number> {
  const scope: Record<string, number> = {
    ...propScope(props),
    fps,
    width: size[0],
    height: size[1],
    pointerX: clampUnit(pointer.x, 0.5),
    pointerY: clampUnit(pointer.y, 0.5),
    hovered: inputs.hovered ? 1 : 0,
    pressed: inputs.pressed ? 1 : 0,
    focused: inputs.focused ? 1 : 0,
  };
  for (const [key, val] of Object.entries(inputs)) {
    if (!(key in scope)) scope[key] = val ? 1 : 0;
  }
  return scope;
}

/**
 * Evaluates `component.bindings` synchronously (ignoring springs, as at settled rest or under Reduce Motion)
 * and applies them on top of `looks`.
 */
export function evaluateComponentBindings(
  component: RawComponent,
  looks: Record<string, Look>,
  props: Record<string, PropValue>,
  inputs: Record<string, boolean>,
  state: string,
  fps: number,
  size: [number, number] = [0, 0],
  pointer: ComponentPointer = { x: 0.5, y: 0.5 },
): Record<string, Look> {
  const bindings = component.bindings;
  if (!bindings || bindings.length === 0) return looks;
  const scope = bindingScope(props, inputs, fps, size, pointer);
  let result: Record<string, Look> | null = null;

  for (const binding of bindings) {
    const baseLook = (result ?? looks)[binding.part];
    if (!baseLook) continue;
    if (!bindingMatchesWhen(binding.when, props, inputs, state)) continue;
    const rawVal = typeof binding.expr === "number" ? binding.expr : evaluateExpression(binding.expr, scope);
    if (!Number.isFinite(rawVal)) continue;
    if (!result) result = { ...looks };
    const nextLook: Look = { ...result[binding.part]! };
    const mode = bindingMode(binding);
    const current = typeof nextLook[binding.field] === "number" ? (nextLook[binding.field] as number) : undefined;
    if (mode === "add") nextLook[binding.field] = (current ?? 0) + rawVal;
    else if (mode === "multiply") nextLook[binding.field] = (current ?? 1) * rawVal;
    else nextLook[binding.field] = rawVal;
    result[binding.part] = nextLook;
  }

  return result ?? looks;
}

/**
 * Advances stateful spring-smoothed bindings by `dt` seconds and applies them on top of `looks`.
 * Returns `{ looks, active }` where `active` is true while any spring is still settling.
 */
export function stepComponentBindings(
  component: RawComponent,
  looks: Record<string, Look>,
  states: BindingSpringState[],
  props: Record<string, PropValue>,
  inputs: Record<string, boolean>,
  state: string,
  fps: number,
  size: [number, number],
  pointer: ComponentPointer,
  dt: number,
  reduceMotion: boolean,
  theme?: Theme,
): { looks: Record<string, Look>; active: boolean } {
  const bindings = component.bindings;
  if (!bindings || bindings.length === 0) return { looks, active: false };
  const scope = bindingScope(props, inputs, fps, size, pointer);
  let result: Record<string, Look> | null = null;
  let anyActive = false;

  for (let i = 0; i < bindings.length; i++) {
    const binding = bindings[i]!;
    const baseLook = (result ?? looks)[binding.part];
    if (!baseLook) continue;
    const mode = bindingMode(binding);
    const restValue = mode === "add" ? 0 : mode === "multiply" ? 1 : (typeof baseLook[binding.field] === "number" ? (baseLook[binding.field] as number) : 0);

    let st = states[i];
    if (!st) {
      st = { value: restValue, velocity: 0, initialized: true, engaging: false };
      states[i] = st;
    }

    const matched = bindingMatchesWhen(binding.when, props, inputs, state);
    let target = restValue;
    if (matched) {
      const evaluated = typeof binding.expr === "number" ? binding.expr : evaluateExpression(binding.expr, scope);
      if (Number.isFinite(evaluated)) target = evaluated;
      st.engaging = true;
    }

    const spring = reduceMotion ? null : resolveBindingSpring(binding.spring, theme);
    if (!spring) {
      st.value = target;
      st.velocity = 0;
      if (!matched) st.engaging = false;
    } else if (mode === "replace" && !matched && !st.engaging) {
      st.value = restValue;
      st.velocity = 0;
    } else {
      const stepped = stepSpring(st.value, st.velocity, target, spring, dt);
      st.value = stepped.value;
      st.velocity = stepped.velocity;
      if (!stepped.settled) {
        anyActive = true;
      } else if (!matched && mode === "replace") {
        st.engaging = false;
      }
    }

    if (mode === "add") {
      if (Math.abs(st.value) > 1e-6) {
        if (!result) result = { ...looks };
        const nextLook: Look = { ...result[binding.part]! };
        const base = typeof nextLook[binding.field] === "number" ? (nextLook[binding.field] as number) : 0;
        nextLook[binding.field] = base + st.value;
        result[binding.part] = nextLook;
      }
    } else if (mode === "multiply") {
      if (Math.abs(st.value - 1) > 1e-6) {
        if (!result) result = { ...looks };
        const nextLook: Look = { ...result[binding.part]! };
        const base = typeof nextLook[binding.field] === "number" ? (nextLook[binding.field] as number) : 1;
        nextLook[binding.field] = base * st.value;
        result[binding.part] = nextLook;
      }
    } else if (st.engaging) {
      if (!result) result = { ...looks };
      const nextLook: Look = { ...result[binding.part]! };
      nextLook[binding.field] = st.value;
      result[binding.part] = nextLook;
    }
  }

  return { looks: result ?? looks, active: anyActive };
}

/** O(1) inertialization offset & velocity state for one scalar or vector channel. */
export interface InertialChannelState {
  x0: number;
  v0: number;
}

/** Captured O(1) inertial state transition across all component parts & fields (RFC-01). */
export interface InertialTransitionState {
  durationSec: number;
  scalars: Record<string, Record<string, InertialChannelState>>;
  arrays: Record<string, Record<string, InertialChannelState[]>>;
  fromLooks: Record<string, Look>;
}

/** Per-part, per-field live velocities (units/sec) sampled on the previous frame. */
export interface LookVelocities {
  scalars: Record<string, Record<string, number>>;
  arrays: Record<string, Record<string, number[]>>;
}

/**
 * Exact closed-form critically-damped O(1) inertial offset decay (RFC-01):
 * `Δx(t) = e^(-ωt) * (x0 + (v0 + ω * x0) * t)` with `ω = 5 / durationSec`.
 * Preserves exact `(x0, v0)` at `t = 0` and snaps cleanly to `0` at `t >= durationSec`.
 */
export function inertialDecay(
  x0: number,
  v0: number,
  t: number,
  durationSec: number,
): { offset: number; velocity: number; settled: boolean } {
  if (durationSec <= 0 || t >= durationSec) {
    return { offset: 0, velocity: 0, settled: true };
  }
  if (t <= 0) {
    const settled = Math.abs(x0) < 1e-4 && Math.abs(v0) < 1e-3;
    return settled ? { offset: 0, velocity: 0, settled: true } : { offset: x0, velocity: v0, settled: false };
  }
  const omega = 5 / durationSec;
  const e = Math.exp(-omega * t);
  const k = v0 + omega * x0;
  const offset = e * (x0 + k * t);
  const velocity = e * (v0 - omega * k * t);
  if (Math.abs(offset) < 1e-4 && Math.abs(velocity) < 1e-3) {
    return { offset: 0, velocity: 0, settled: true };
  }
  return { offset, velocity, settled: false };
}

/**
 * Captures the instantaneous offset `(current - target)` and live velocity for
 * every animated channel so an interrupted state switch decays in O(1) with C¹ continuity.
 */
export function captureInertialTransition(
  currentLooks: Record<string, Look>,
  targetLooks: Record<string, Look>,
  currentVelocities: LookVelocities | null,
  durationSec: number,
): InertialTransitionState {
  const scalars: Record<string, Record<string, InertialChannelState>> = {};
  const arrays: Record<string, Record<string, InertialChannelState[]>> = {};

  for (const [partName, target] of Object.entries(targetLooks)) {
    const cur = currentLooks[partName] ?? target;
    const partScalarVel = currentVelocities?.scalars[partName];
    const partArrayVel = currentVelocities?.arrays[partName];
    for (const [field, targetVal] of Object.entries(target)) {
      const curVal = cur[field];
      if (typeof targetVal === "number" && typeof curVal === "number") {
        const x0 = curVal - targetVal;
        const v0 = partScalarVel?.[field] ?? 0;
        if (Math.abs(x0) > 1e-5 || Math.abs(v0) > 1e-4) {
          (scalars[partName] ??= {})[field] = { x0, v0 };
        }
      } else if (Array.isArray(targetVal) && Array.isArray(curVal) && targetVal.length === curVal.length) {
        const vArr = partArrayVel?.[field];
        const channels: InertialChannelState[] = targetVal.map((tv, i) => ({
          x0: (curVal[i] as number) - (tv as number),
          v0: vArr?.[i] ?? 0,
        }));
        if (channels.some((c) => Math.abs(c.x0) > 1e-5 || Math.abs(c.v0) > 1e-4)) {
          (arrays[partName] ??= {})[field] = channels;
        }
      }
    }
  }

  return { durationSec: Math.max(0.001, durationSec), scalars, arrays, fromLooks: currentLooks };
}

/**
 * Evaluates an O(1) inertial transition at `elapsedSec`, returning the combined
 * `target + offset` looks, updated live per-channel velocities, and whether every channel settled.
 */
export function sampleInertialTransition(
  state: InertialTransitionState,
  targetLooks: Record<string, Look>,
  elapsedSec: number,
): { looks: Record<string, Look>; velocities: LookVelocities; settled: boolean } {
  const outLooks: Record<string, Look> = {};
  const outVel: LookVelocities = { scalars: {}, arrays: {} };
  let allSettled = true;

  for (const [partName, target] of Object.entries(targetLooks)) {
    const partScalars = state.scalars[partName];
    const partArrays = state.arrays[partName];
    if (!partScalars && !partArrays) {
      outLooks[partName] = target;
      continue;
    }
    const look: Look = { ...target };
    if (partScalars) {
      for (const [field, ch] of Object.entries(partScalars)) {
        const targetVal = target[field];
        if (typeof targetVal !== "number") continue;
        const d = inertialDecay(ch.x0, ch.v0, elapsedSec, state.durationSec);
        look[field] = targetVal + d.offset;
        if (!d.settled) {
          allSettled = false;
          (outVel.scalars[partName] ??= {})[field] = d.velocity;
        }
      }
    }
    if (partArrays) {
      for (const [field, channels] of Object.entries(partArrays)) {
        const targetVal = target[field];
        if (!Array.isArray(targetVal) || targetVal.length !== channels.length) continue;
        const nextArr: number[] = [];
        const nextVel: number[] = [];
        let arrActive = false;
        for (let i = 0; i < channels.length; i += 1) {
          const ch = channels[i]!;
          const d = inertialDecay(ch.x0, ch.v0, elapsedSec, state.durationSec);
          nextArr.push((targetVal[i] as number) + d.offset);
          nextVel.push(d.velocity);
          if (!d.settled) arrActive = true;
        }
        look[field] = nextArr;
        if (arrActive) {
          allSettled = false;
          (outVel.arrays[partName] ??= {})[field] = nextVel;
        }
      }
    }
    outLooks[partName] = look;
  }

  return { looks: outLooks, velocities: outVel, settled: allSettled };
}
