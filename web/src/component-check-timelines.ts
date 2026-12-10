import { FIELDS, IDENTIFIER, STATIC_FIELDS, type PartType } from "./component.js";
import { EasingError, parseEasing } from "./easing.js";

const ANIMATABLE = new Set([
  "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity", "strokeWidth", "shadowOpacity", "shadowRadius",
  "shadowOffsetX", "shadowOffsetY", "extrude", "tiltX", "tiltY", "trim", "trimStart",
]);

/** Checks `component.timelines` (spec §7.1): number fields of real parts, ordered keys, known easings, cues. */
export function checkComponentTimelines(
  raw: unknown,
  partTypes: Map<string, PartType>,
  fail: (path: string, message: string) => void,
  props: Record<string, Record<string, unknown>> = {},
  states: string[] = [],
): void {
  if (raw === undefined) return;
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  const expression = (value: unknown) => typeof value === "number" || (typeof value === "string" && value.trim() !== "");
  if (!isObject(raw)) return fail("component.timelines", "Must be an object of timelines");
  for (const [name, timeline] of Object.entries(raw)) {
    const path = `component.timelines.${name}`;
    if (!IDENTIFIER.test(name)) fail(path, `"${name}" must be camelCase`);
    if (!isObject(timeline)) {
      fail(path, "Must be an object");
      continue;
    }
    for (const key of Object.keys(timeline)) if (!["doc", "duration", "loop", "hold", "params", "tracks", "cues", "with", "state"].includes(key)) fail(`${path}.${key}`, `Unknown field "${key}"`);
    if (timeline.with !== undefined) {
      if (!isObject(timeline.with)) fail(`${path}.with`, "Must be an object of prop values");
      else {
        for (const [prop, value] of Object.entries(timeline.with)) {
          const spec = props[prop];
          const ok =
            spec !== undefined &&
            ((spec.type === "bool" && typeof value === "boolean") ||
              (spec.type === "number" && typeof value === "number") ||
              (spec.type === "text" && typeof value === "string") ||
              (spec.type === "enum" && Array.isArray(spec.values) && spec.values.includes(value)) ||
              (spec.type === "list" && Array.isArray(spec.values) && Array.isArray(value) && value.every((item) => typeof item === "string" && (spec.values as unknown[]).includes(item))));
          if (!ok) fail(`${path}.with.${prop}`, spec === undefined ? `No prop "${prop}"` : `Not a value of the ${String(spec.type)} prop "${prop}"`);
        }
      }
    }
    if (timeline.state !== undefined && (typeof timeline.state !== "string" || !states.includes(timeline.state))) {
      fail(`${path}.state`, `Must be one of the states: ${states.join(", ")}`);
    }
    if (!expression(timeline.duration)) fail(`${path}.duration`, "Needs a duration in frames");
    if (timeline.loop !== undefined && typeof timeline.loop !== "boolean") fail(`${path}.loop`, "Must be true or false");
    if (timeline.hold !== undefined && typeof timeline.hold !== "boolean") fail(`${path}.hold`, "Must be true or false");
    if (timeline.hold === true && timeline.loop === true) fail(`${path}.hold`, "A looping timeline never ends, so it can't hold");
    if (timeline.params !== undefined) {
      if (!isObject(timeline.params)) fail(`${path}.params`, "Must be an object");
      else {
        for (const [param, spec] of Object.entries(timeline.params)) {
          if (!IDENTIFIER.test(param)) fail(`${path}.params.${param}`, `"${param}" must be camelCase`);
          if (!isObject(spec) || typeof spec.default !== "number") fail(`${path}.params.${param}`, 'Needs a number "default"');
        }
      }
    }
    if (!Array.isArray(timeline.tracks)) {
      fail(`${path}.tracks`, "Must be a list");
      continue;
    }
    timeline.tracks.forEach((track: unknown, index: number) => {
      const trackPath = `${path}.tracks[${index}]`;
      if (!isObject(track)) return fail(trackPath, "Must be an object");
      for (const key of Object.keys(track)) if (!["part", "field", "keys", "repeat", "doc"].includes(key)) fail(`${trackPath}.${key}`, `Unknown field "${key}"`);
      if (track.repeat !== undefined) {
        const repeat = track.repeat;
        if (!isObject(repeat)) fail(`${trackPath}.repeat`, 'Needs { "from"?: expr, "to"|"count": expr, "as"?: identifier }');
        else {
          for (const key of Object.keys(repeat)) if (!["from", "to", "count", "as"].includes(key)) fail(`${trackPath}.repeat.${key}`, `Unknown field "${key}"`);
          if (repeat.from !== undefined && !expression(repeat.from)) fail(`${trackPath}.repeat.from`, "Needs a number or expression");
          if (repeat.to === undefined && repeat.count === undefined) fail(`${trackPath}.repeat`, 'Needs "to" or "count"');
          if (repeat.to !== undefined && !expression(repeat.to)) fail(`${trackPath}.repeat.to`, "Needs a number or expression");
          if (repeat.count !== undefined && !expression(repeat.count)) fail(`${trackPath}.repeat.count`, "Needs a number or expression");
          if (repeat.as !== undefined && (typeof repeat.as !== "string" || !IDENTIFIER.test(repeat.as))) fail(`${trackPath}.repeat.as`, "Must be a camelCase identifier");
        }
      }
      const field = String(track.field);
      if (typeof track.part !== "string") return fail(`${trackPath}.part`, `No part named ${JSON.stringify(track.part)}`);
      if (track.part.includes("{")) {
        const pattern = new RegExp(`^${track.part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{[^}]+\\\}/g, "[0-9]+")}$`);
        const matches = [...partTypes.entries()].filter(([candidate]) => pattern.test(candidate));
        if (matches.length === 0) return fail(`${trackPath}.part`, `No part matches ${JSON.stringify(track.part)}`);
        for (const [, type] of matches) {
          if (!FIELDS[type].has(field) || STATIC_FIELDS.has(field) || !ANIMATABLE.has(field)) {
            return fail(`${trackPath}.field`, `A ${type}'s "${field}" can't be animated on a timeline`);
          }
        }
      } else {
        const type = partTypes.get(track.part);
        if (!type) return fail(`${trackPath}.part`, `No part named ${JSON.stringify(track.part)}`);
        if (!FIELDS[type].has(field) || STATIC_FIELDS.has(field) || !ANIMATABLE.has(field)) return fail(`${trackPath}.field`, `A ${type}'s "${field}" can't be animated on a timeline`);
      }
      if (!Array.isArray(track.keys) || track.keys.length === 0) return fail(`${trackPath}.keys`, "Needs at least one key");
      let last = -Infinity;
      track.keys.forEach((key: unknown, keyIndex: number) => {
        const keyPath = `${trackPath}.keys[${keyIndex}]`;
        if (!Array.isArray(key) || key.length < 2 || key.length > 3 || !expression(key[0]) || !expression(key[1])) return fail(keyPath, "Must be [frame, value] or [frame, value, easing]");
        if (typeof key[0] === "number") {
          if (key[0] < last) fail(keyPath, "Keys must be in frame order");
          last = key[0];
        }
        try {
          parseEasing(key[2] as string | undefined);
        } catch (error) {
          fail(`${keyPath}[2]`, error instanceof EasingError ? error.message : String(error));
        }
      });
    });
    if (timeline.cues !== undefined) {
      if (!Array.isArray(timeline.cues)) fail(`${path}.cues`, "Must be a list");
      else {
        timeline.cues.forEach((cue: unknown, index: number) => {
          if (!isObject(cue) || !expression(cue.at) || typeof cue.emit !== "string" || !/^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$/.test(cue.emit)) {
            fail(`${path}.cues[${index}]`, 'Needs { "at": frame, "emit": "name" } and an optional number "value"');
          }
        });
      }
    }
  }
}
