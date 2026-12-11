import { mixColor } from "./color-space.js";
import { interpolatePathData } from "./component-path.js";
import { PROPERTIES } from "./props.js";
import type { Cue, Frame, Key, Timeline, Track, Value } from "./types.js";

function lerp(from: Value, to: Value, amount: number): Value {
  if (typeof from === "number" && typeof to === "number") return from + (to - from) * amount;
  if (typeof from === "string" && typeof to === "string") {
    return interpolatePathData(from, to, amount) ?? (amount < 0.5 ? from : to);
  }
  const a = from as number[];
  const b = to as number[];
  return a.map((part, index) => part + (b[index]! - part) * amount);
}

/** Index of the last key at or before `frame`, or -1 when `frame` is before every key. */
function lastKeyAtOrBefore(keys: Key[], frame: number): number {
  let low = 0;
  let high = keys.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (keys[middle]!.frame <= frame) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/**
 * A track's value at `frame`. Before the first key it holds the first value,
 * after the last key the last value. Between keys it uses the easing of the
 * key that starts the segment. Two keys on the same frame make an instant
 * jump, and the later key wins on that frame.
 */
export function sampleTrack(track: Track, frame: number, fps: number): Value {
  const keys = track.keys;
  const index = lastKeyAtOrBefore(keys, frame);
  if (index < 0) return keys[0]!.value;
  if (index === keys.length - 1) return keys[index]!.value;
  const start = keys[index]!;
  const end = keys[index + 1]!;
  if (start.easing.isHold) return start.value;
  const length = end.frame - start.frame;
  const progress = start.easing.progress((frame - start.frame) / length, length / fps);
  if (track.kind === "color" && track.colorSpace && track.colorSpace !== "srgb") {
    return mixColor(start.value as number[], end.value as number[], progress, track.colorSpace, track.hueMode);
  }
  return lerp(start.value, end.value, progress);
}

/**
 * Every animated property's value at `frame`. Several tracks on one
 * property stack: added for `add` properties, multiplied for `multiply` ones.
 */
export function sampleTimeline(timeline: Timeline, frame: number): Frame {
  const values: Frame = {};
  for (const track of timeline.tracks) {
    const target = (values[track.target] ??= {});
    const value = sampleTrack(track, frame, timeline.fps);
    const previous = target[track.prop];
    if (typeof previous === "number" && typeof value === "number") {
      target[track.prop] = PROPERTIES[track.prop]?.composition === "multiply" ? previous * value : previous + value;
    } else {
      target[track.prop] = value;
    }
  }
  return values;
}

/**
 * Cues whose frame is in `(from, to]`, in time order, with ties kept in file
 * order. Pass `from = -1` when playback starts so cues on frame 0 fire.
 */
export function cuesBetween(timeline: Timeline, from: number, to: number): Cue[] {
  return timeline.cues.filter((cue) => cue.frame > from && cue.frame <= to);
}
