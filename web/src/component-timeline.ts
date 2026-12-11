import { componentParts, propScope, type Look, type PropValue, type RawComponent } from "./component.js";
import { interpolatePathData } from "./component-path.js";
import { parseEasing } from "./easing.js";
import { cuesBetween, sampleTrack } from "./evaluate.js";
import { evaluateExpression } from "./expr.js";
import type { Cue, Easing, Track } from "./types.js";

/** One keyframe on a component timeline path morph track (`path.d`). */
export interface ComponentPathKey {
  frame: number;
  value: string;
  easing: Easing;
}

/** A component timeline track animating a `path` part's SVG `d` string. */
export interface ComponentPathTrack {
  target: string;
  prop: "d";
  keys: ComponentPathKey[];
}

/** A component timeline ready to sample (spec §7.1). */
export interface ComponentTimeline {
  name: string;
  fps: number;
  duration: number;
  /** Plays again from the start at its end, forever, until stopped (spec §7.1). */
  loop: boolean;
  /** Keeps its last frame on screen when it ends, until the host plays again or stops it (spec §7.1). */
  hold: boolean;
  /** Optional crossfade duration in ms or `"token:motion.*"` when entering this timeline. */
  blendIn?: number | string;
  /** Optional crossfade duration in ms or `"token:motion.*"` when leaving this timeline. */
  blendOut?: number | string;
  tracks: Track[];
  /** Path morph tracks (`field === "d"`), sampled via normalized cubic Bézier interpolation (spec §3.9). */
  pathTracks: ComponentPathTrack[];
  cues: Cue[];
}

/** A value sampled from a component timeline track: a scalar number, or an SVG path `d` string. */
export type ComponentTimelineValue = number | string;

/** One frame of a timeline: values by part, then by field. */
export type ComponentTimelineFrame = Record<string, Record<string, ComponentTimelineValue>>;

const ADDS = new Set(["translateX", "translateY"]);
const MULTIPLIES = new Set(["scale", "scaleX", "scaleY"]);

function value(raw: unknown, scope: Record<string, number>, where: string): number {
  if (typeof raw === "number") return raw;
  if (typeof raw === "string") return evaluateExpression(raw, scope);
  throw new Error(`${where} needs a number or an expression`);
}

const MAX_TRACK_REPEAT = 200;

function interpolatePart(template: string, scope: Record<string, number>, where: string): string {
  return template.replace(/\{([^}]+)\}/g, (_, expr: string) => {
    const evaluated = evaluateExpression(expr.trim(), scope);
    if (!Number.isFinite(evaluated)) throw new Error(`${where} part template "${template}" evaluated to non-finite number`);
    return String(Math.round(evaluated));
  });
}

/**
 * Resolves `component.timelines[name]` with the given props and params (over
 * the timeline's defaults). Keys and cue frames may be expressions over the
 * number and bool props, the params, `fps`, and `width` and `height`: the
 * component's laid-out size, so a motion can scale with the element it plays on.
 */
export function prepareComponentTimeline(
  component: RawComponent,
  props: Record<string, PropValue>,
  name: string,
  fps: number,
  params: Record<string, number> = {},
  size: [number, number] = [0, 0],
): ComponentTimeline {
  const raw = component.timelines?.[name];
  if (!raw) throw new Error(`No timeline named "${name}"`);
  const scope: Record<string, number> = { ...propScope(props), fps, width: size[0], height: size[1] };
  for (const [param, spec] of Object.entries(raw.params ?? {})) scope[param] = params[param] ?? spec.default;
  const where = `component.timelines.${name}`;
  const partNames = new Set(componentParts(component).keys());
  const tracks: Track[] = [];
  const pathTracks: ComponentPathTrack[] = [];
  raw.tracks.forEach((track, index) => {
    const trackWhere = `${where}.tracks[${index}]`;
    const emit = (iterScope: Record<string, number>) => {
      const dynamic = track.part.includes("{");
      const target = dynamic ? interpolatePart(track.part, iterScope, trackWhere) : track.part;
      if (dynamic && !partNames.has(target)) return;
      if (track.field === "d") {
        pathTracks.push({
          target,
          prop: "d",
          keys: track.keys
            .map(([frame, keyValue, easing], key) => {
              if (typeof keyValue !== "string") throw new Error(`${trackWhere}.keys[${key}][1] needs SVG path data`);
              return {
                frame: value(frame, iterScope, `${trackWhere}.keys[${key}][0]`),
                value: keyValue,
                easing: parseEasing(easing),
              };
            })
            .sort((a, b) => a.frame - b.frame),
        });
        return;
      }
      tracks.push({
        target,
        prop: track.field,
        kind: "scalar",
        keys: track.keys
          .map(([frame, keyValue, easing], key) => ({
            frame: value(frame, iterScope, `${trackWhere}.keys[${key}][0]`),
            value: value(keyValue, iterScope, `${trackWhere}.keys[${key}][1]`),
            easing: parseEasing(easing),
          }))
          .sort((a, b) => a.frame - b.frame),
      });
    };
    if (track.repeat) {
      const variable = track.repeat.as ?? "i";
      const from = track.repeat.from === undefined ? 1 : Math.round(value(track.repeat.from, scope, `${trackWhere}.repeat.from`));
      const to = track.repeat.to !== undefined
        ? Math.round(value(track.repeat.to, scope, `${trackWhere}.repeat.to`))
        : from + Math.round(value(track.repeat.count, scope, `${trackWhere}.repeat.count`)) - 1;
      const limit = Math.min(to, from + MAX_TRACK_REPEAT - 1);
      for (let v = from; v <= limit; v++) emit({ ...scope, [variable]: v });
    } else {
      emit(scope);
    }
  });
  const cues: Cue[] = (raw.cues ?? []).map((cue, order) => ({
    frame: value(cue.at, scope, `${where}.cues[${order}].at`),
    emit: cue.emit,
    ...(cue.value !== undefined ? { value: cue.value } : {}),
    order,
  }));
  cues.sort((a, b) => a.frame - b.frame || a.order - b.order);
  return {
    name,
    fps,
    duration: value(raw.duration, scope, `${where}.duration`),
    loop: raw.loop === true,
    hold: raw.hold === true,
    ...(raw.blendIn !== undefined ? { blendIn: raw.blendIn } : {}),
    ...(raw.blendOut !== undefined ? { blendOut: raw.blendOut } : {}),
    tracks,
    pathTracks,
    cues,
  };
}

/** Samples a path morph track (`path.d`) at `frame`, matching `sampleTrack` key/hold/easing semantics. */
export function sampleComponentPathTrack(track: ComponentPathTrack, frame: number, fps: number): string {
  const keys = track.keys;
  let low = 0;
  let high = keys.length - 1;
  let index = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (keys[mid]!.frame <= frame) {
      index = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (index < 0) return keys[0]!.value;
  if (index === keys.length - 1) return keys[index]!.value;
  const start = keys[index]!;
  const end = keys[index + 1]!;
  if (start.easing.isHold) return start.value;
  const length = end.frame - start.frame;
  const progress = start.easing.progress((frame - start.frame) / length, length / fps);
  return interpolatePathData(start.value, end.value, progress);
}

/** Every track's value at `frame`. Tracks on one field stack: translations add, scales multiply, others take the later track. */
export function sampleComponentTimeline(timeline: ComponentTimeline, frame: number): ComponentTimelineFrame {
  const values: ComponentTimelineFrame = {};
  for (const track of timeline.tracks) {
    const part = (values[track.target] ??= {});
    const next = sampleTrack(track, frame, timeline.fps) as number;
    const previous = part[track.prop];
    if (typeof previous !== "number") part[track.prop] = next;
    else if (ADDS.has(track.prop)) part[track.prop] = previous + next;
    else if (MULTIPLIES.has(track.prop)) part[track.prop] = previous * next;
    else part[track.prop] = next;
  }
  for (const track of timeline.pathTracks ?? []) {
    const part = (values[track.target] ??= {});
    part[track.prop] = sampleComponentPathTrack(track, frame, timeline.fps);
  }
  return values;
}

/** The looks with a timeline frame on top: translations add to the state's, scales multiply it, other fields replace it. */
export function applyComponentTimeline(looks: Record<string, Look>, frame: ComponentTimelineFrame): Record<string, Look> {
  const result: Record<string, Look> = {};
  for (const [name, look] of Object.entries(looks)) {
    const values = frame[name];
    if (!values) {
      result[name] = look;
      continue;
    }
    const next: Look = { ...look };
    for (const [field, amount] of Object.entries(values)) {
      if (typeof amount === "string") {
        next[field] = amount;
        continue;
      }
      const base = typeof look[field] === "number" ? (look[field] as number) : undefined;
      if (ADDS.has(field)) next[field] = (base ?? 0) + amount;
      else if (MULTIPLIES.has(field)) next[field] = (base ?? 1) * amount;
      else next[field] = amount;
    }
    result[name] = next;
  }
  return result;
}

/** Cues in `(from, to]`; pass `from = -1` at the start so frame-0 cues fire. */
export function componentTimelineCues(timeline: ComponentTimeline, from: number, to: number): Cue[] {
  return cuesBetween({ cues: timeline.cues } as Parameters<typeof cuesBetween>[0], from, to);
}

/** Normalized tap location passed to trigger resolution (spec §7.2). */
export interface ComponentTapLocation {
  /** Normalized X within the component bounds `[0, 1]` (defaults to `0.5`). */
  x: number;
  /** Normalized Y within the component bounds `[0, 1]` (defaults to `0.5`). */
  y: number;
  /** Normalized X within the tapped part's bounds `[0, 1]` (defaults to `x`). */
  partX?: number;
  /** Normalized Y within the tapped part's bounds `[0, 1]` (defaults to `y`). */
  partY?: number;
}

/** A matched declarative trigger ready to pass to `play(timeline, params)` (spec §7.2). */
export interface ResolvedComponentTrigger {
  timeline: string;
  params: Record<string, number>;
  blendIn?: number | string;
  blendOut?: number | string;
  then?: "resumeStateTimeline" | "stop";
}

const AUTO_TAP_PARAMS = ["tapX", "tapY", "partTapX", "partTapY"] as const;

function clampUnit(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function triggerValueMatches(actual: PropValue | undefined, expected: PropValue): boolean {
  if (actual === expected) return true;
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return actual.length === expected.length && actual.every((item, index) => item === expected[index]);
  }
  return false;
}

/** True when `component.triggers` binds the root `"tap"` event. */
export function hasRootTapTrigger(component: RawComponent): boolean {
  return (component.triggers ?? []).some((trigger) => trigger.on === "tap");
}

/**
 * Resolves the first matching declarative trigger for `event` (spec §7.2).
 * Evaluates any static or expression `params` with props, `fps`, `width`, `height`,
 * `tapX`, `tapY`, `partTapX`, and `partTapY` in scope, and auto-binds declared tap
 * params on the target timeline unless overridden by `trigger.params`.
 */
export function resolveComponentTrigger(
  component: RawComponent,
  event: string,
  props: Record<string, PropValue>,
  state: string,
  fps: number,
  size: [number, number] = [0, 0],
  tap?: ComponentTapLocation,
): ResolvedComponentTrigger | null {
  const triggers = component.triggers;
  if (!triggers || triggers.length === 0) return null;
  const compX = clampUnit(tap?.x, 0.5);
  const compY = clampUnit(tap?.y, 0.5);
  const partX = clampUnit(tap?.partX, compX);
  const partY = clampUnit(tap?.partY, compY);

  for (let index = 0; index < triggers.length; index++) {
    const trigger = triggers[index]!;
    if (trigger.on !== event) continue;
    if (trigger.when) {
      const ok = Object.entries(trigger.when).every(([key, expected]) =>
        key === "state" ? state === expected : triggerValueMatches(props[key], expected),
      );
      if (!ok) continue;
    }
    const rawTimeline = component.timelines?.[trigger.play];
    if (!rawTimeline) continue;

    const tapX = trigger.space === "part" ? partX : compX;
    const tapY = trigger.space === "part" ? partY : compY;
    const scope: Record<string, number> = {
      ...propScope(props),
      fps,
      width: size[0],
      height: size[1],
      tapX,
      tapY,
      partTapX: partX,
      partTapY: partY,
    };
    const resolvedParams: Record<string, number> = {};
    const declaredParams = rawTimeline.params ?? {};
    for (const key of AUTO_TAP_PARAMS) {
      if (key in declaredParams) resolvedParams[key] = scope[key]!;
    }
    for (const [paramName, rawVal] of Object.entries(trigger.params ?? {})) {
      resolvedParams[paramName] = value(rawVal, scope, `component.triggers[${index}].params.${paramName}`);
    }
    return {
      timeline: trigger.play,
      params: resolvedParams,
      ...(trigger.blendIn !== undefined ? { blendIn: trigger.blendIn } : {}),
      ...(trigger.blendOut !== undefined ? { blendOut: trigger.blendOut } : {}),
      ...(trigger.then !== undefined ? { then: trigger.then } : {}),
    };
  }
  return null;
}
