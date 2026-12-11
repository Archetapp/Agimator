import { COMPONENT_INPUTS, FIELDS, IDENTIFIER, STATIC_FIELDS, TOKEN, propScope, resolveProps, type PartType, type RawComponent } from "./component.js";
import { isValidPathData } from "./component-path.js";
import { WAVE_ANIMATABLE_FIELDS } from "./component-wave.js";
import { EasingError, parseEasing } from "./easing.js";
import { ExpressionError, evaluateExpression } from "./expr.js";

export const ANIMATABLE_SCALAR_FIELDS = new Set<string>([
  "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity", "strokeWidth", "shadowOpacity", "shadowRadius",
  "shadowOffsetX", "shadowOffsetY", "extrude", "tiltX", "tiltY", "trim", "trimStart", "trimEnd", "trimOffset", "blendRadius",
  ...WAVE_ANIMATABLE_FIELDS,
]);

export const ANIMATABLE_TIMELINE_FIELDS = new Set<string>([
  ...ANIMATABLE_SCALAR_FIELDS,
  "d",
]);

export function isValidBlendDuration(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0;
  if (typeof value === "string") return TOKEN.test(value);
  return false;
}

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
    for (const key of Object.keys(timeline)) if (!["doc", "duration", "loop", "hold", "blendIn", "blendOut", "params", "tracks", "cues", "with", "state"].includes(key)) fail(`${path}.${key}`, `Unknown field "${key}"`);
    if (timeline.blendIn !== undefined && !isValidBlendDuration(timeline.blendIn)) fail(`${path}.blendIn`, 'Must be a non-negative number (ms) or motion token like "token:motion.release"');
    if (timeline.blendOut !== undefined && !isValidBlendDuration(timeline.blendOut)) fail(`${path}.blendOut`, 'Must be a non-negative number (ms) or motion token like "token:motion.release"');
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
          if (!FIELDS[type].has(field) || STATIC_FIELDS.has(field) || !ANIMATABLE_TIMELINE_FIELDS.has(field)) {
            return fail(`${trackPath}.field`, `A ${type}'s "${field}" can't be animated on a timeline`);
          }
        }
      } else {
        const type = partTypes.get(track.part);
        if (!type) return fail(`${trackPath}.part`, `No part named ${JSON.stringify(track.part)}`);
        if (!FIELDS[type].has(field) || STATIC_FIELDS.has(field) || !ANIMATABLE_TIMELINE_FIELDS.has(field)) return fail(`${trackPath}.field`, `A ${type}'s "${field}" can't be animated on a timeline`);
      }
      if (!Array.isArray(track.keys) || track.keys.length === 0) return fail(`${trackPath}.keys`, "Needs at least one key");
      const isPathTrack = field === "d";
      let last = -Infinity;
      track.keys.forEach((key: unknown, keyIndex: number) => {
        const keyPath = `${trackPath}.keys[${keyIndex}]`;
        if (!Array.isArray(key) || key.length < 2 || key.length > 3 || !expression(key[0]) || (isPathTrack ? !isValidPathData(key[1]) : !expression(key[1]))) {
          return fail(keyPath, isPathTrack ? "Must be [frame, svgPath] or [frame, svgPath, easing] with SVG path data starting with M" : "Must be [frame, value] or [frame, value, easing]");
        }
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

/** Checks `component.triggers` (spec §7.2): valid event names, target timelines, `when` filters, `space`, and param expressions. */
export function checkComponentTriggers(
  raw: unknown,
  events: string[],
  timelines: Record<string, unknown>,
  props: Record<string, Record<string, unknown>>,
  states: string[],
  fail: (path: string, message: string) => void,
): void {
  if (raw === undefined) return;
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!Array.isArray(raw)) return fail("component.triggers", "Must be a list");
  const allowedEvents = new Set(["tap", ...events]);
  const sampleProps = resolveProps({ props } as unknown as RawComponent);
  const sampleScope: Record<string, number> = {
    ...propScope(sampleProps),
    fps: 60,
    width: 100,
    height: 100,
    tapX: 0.5,
    tapY: 0.5,
    partTapX: 0.5,
    partTapY: 0.5,
  };
  raw.forEach((entry: unknown, index: number) => {
    const path = `component.triggers[${index}]`;
    if (!isObject(entry)) return fail(path, "Must be an object");
    for (const key of Object.keys(entry)) {
      if (!["on", "play", "when", "space", "params", "blendIn", "blendOut", "then", "doc"].includes(key)) fail(`${path}.${key}`, `Unknown field "${key}"`);
    }
    if (typeof entry.on !== "string" || !allowedEvents.has(entry.on)) {
      fail(`${path}.on`, `Must be "tap" or an event declared in events (${events.join(", ") || "none"})`);
    }
    const rawTarget = typeof entry.play === "string" ? timelines[entry.play] : undefined;
    const targetTimeline = isObject(rawTarget) ? rawTarget : undefined;
    if (typeof entry.play !== "string" || !targetTimeline) {
      fail(`${path}.play`, `No timeline named ${JSON.stringify(entry.play)}`);
    }
    if (entry.space !== undefined && entry.space !== "component" && entry.space !== "part") {
      fail(`${path}.space`, 'Must be "component" or "part"');
    }
    if (entry.blendIn !== undefined && !isValidBlendDuration(entry.blendIn)) {
      fail(`${path}.blendIn`, 'Must be a non-negative number (ms) or motion token like "token:motion.release"');
    }
    if (entry.blendOut !== undefined && !isValidBlendDuration(entry.blendOut)) {
      fail(`${path}.blendOut`, 'Must be a non-negative number (ms) or motion token like "token:motion.release"');
    }
    if (entry.then !== undefined && entry.then !== "resumeStateTimeline" && entry.then !== "stop") {
      fail(`${path}.then`, 'Must be "resumeStateTimeline" or "stop"');
    }
    if (entry.doc !== undefined && typeof entry.doc !== "string") {
      fail(`${path}.doc`, "Must be a string");
    }
    if (entry.when !== undefined) {
      if (!isObject(entry.when)) {
        fail(`${path}.when`, "Must be an object");
      } else {
        for (const [key, expected] of Object.entries(entry.when)) {
          if (key === "state") {
            if (typeof expected !== "string" || !states.includes(expected)) {
              fail(`${path}.when.state`, `Must be one of the states: ${states.join(", ")}`);
            }
            continue;
          }
          if (!(key in props)) fail(`${path}.when.${key}`, `No prop named "${key}"`);
        }
      }
    }
    if (entry.params !== undefined) {
      if (!isObject(entry.params)) {
        fail(`${path}.params`, "Must be an object");
      } else {
        const declaredParams = targetTimeline && isObject(targetTimeline.params) ? targetTimeline.params : {};
        for (const [paramName, paramVal] of Object.entries(entry.params)) {
          if (targetTimeline && !(paramName in declaredParams)) {
            fail(`${path}.params.${paramName}`, `Timeline "${String(entry.play)}" has no param "${paramName}"`);
          }
          if (typeof paramVal === "number") {
            if (!Number.isFinite(paramVal)) fail(`${path}.params.${paramName}`, "Must be a finite number or expression");
          } else if (typeof paramVal === "string" && paramVal.trim() !== "") {
            try {
              const result = evaluateExpression(paramVal, sampleScope);
              if (!Number.isFinite(result)) fail(`${path}.params.${paramName}`, "Expression evaluated to a non-finite number");
            } catch (error) {
              fail(`${path}.params.${paramName}`, error instanceof ExpressionError ? error.message : String(error));
            }
          } else {
            fail(`${path}.params.${paramName}`, "Must be a finite number or expression");
          }
        }
      }
    }
  });
}

/** Checks `component.bindings` (spec §7.3): valid part/field, expression over pointer/props/inputs, `when`, and `spring`. */
export function checkComponentBindings(
  raw: unknown,
  partTypes: Map<string, PartType>,
  props: Record<string, Record<string, unknown>>,
  states: string[],
  partPressInputs: string[],
  fail: (path: string, message: string) => void,
): void {
  if (raw === undefined) return;
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!Array.isArray(raw)) return fail("component.bindings", "Must be a list");
  const sampleProps = resolveProps({ props } as unknown as RawComponent);
  const sampleScope: Record<string, number> = {
    ...propScope(sampleProps),
    fps: 60,
    width: 100,
    height: 100,
    pointerX: 0.5,
    pointerY: 0.5,
    hovered: 1,
    pressed: 0,
    focused: 0,
  };
  for (const input of partPressInputs) sampleScope[input] = 0;
  const knownInputs = new Set([...COMPONENT_INPUTS, ...partPressInputs]);

  raw.forEach((entry: unknown, index: number) => {
    const path = `component.bindings[${index}]`;
    if (!isObject(entry)) return fail(path, "Must be an object");
    for (const key of Object.keys(entry)) {
      if (!["part", "field", "expr", "when", "spring", "additive", "doc"].includes(key)) {
        fail(`${path}.${key}`, `Unknown field "${key}"`);
      }
    }
    const partType = typeof entry.part === "string" ? partTypes.get(entry.part) : undefined;
    if (!partType) {
      fail(`${path}.part`, `No part named ${JSON.stringify(entry.part)}`);
    } else if (typeof entry.field !== "string" || !FIELDS[partType].has(entry.field) || STATIC_FIELDS.has(entry.field) || !ANIMATABLE_SCALAR_FIELDS.has(entry.field)) {
      fail(`${path}.field`, `A ${partType}'s ${JSON.stringify(entry.field)} can't be driven by a binding`);
    }
    if (typeof entry.expr === "number") {
      if (!Number.isFinite(entry.expr)) fail(`${path}.expr`, "Must be a finite number or expression");
    } else if (typeof entry.expr === "string" && entry.expr.trim() !== "") {
      try {
        const result = evaluateExpression(entry.expr, sampleScope);
        if (!Number.isFinite(result)) fail(`${path}.expr`, "Expression evaluated to a non-finite number");
      } catch (error) {
        fail(`${path}.expr`, error instanceof ExpressionError ? error.message : String(error));
      }
    } else {
      fail(`${path}.expr`, "Needs a finite number or expression");
    }
    if (entry.when !== undefined) {
      if (!isObject(entry.when)) {
        fail(`${path}.when`, "Must be an object");
      } else {
        for (const [key, expected] of Object.entries(entry.when)) {
          if (key === "state") {
            if (typeof expected !== "string" || !states.includes(expected)) {
              fail(`${path}.when.state`, `Must be one of the states: ${states.join(", ")}`);
            }
            continue;
          }
          if (!(key in props) && !knownInputs.has(key)) {
            fail(`${path}.when.${key}`, `No prop or input named "${key}"`);
          }
        }
      }
    }
    if (entry.spring !== undefined) {
      if (typeof entry.spring === "string") {
        if (!TOKEN.test(entry.spring)) {
          try {
            parseEasing(entry.spring);
          } catch (error) {
            fail(`${path}.spring`, error instanceof EasingError ? error.message : 'Needs a motion token or spring easing like "springResponse(0.25, 0.85)"');
          }
        }
      } else if (isObject(entry.spring)) {
        for (const key of Object.keys(entry.spring)) {
          if (key !== "response" && key !== "damping" && key !== "duration" && key !== "bounce") fail(`${path}.spring.${key}`, `Unknown field "${key}"`);
        }
        if (entry.spring.response !== undefined && (typeof entry.spring.response !== "number" || !Number.isFinite(entry.spring.response) || entry.spring.response <= 0)) {
          fail(`${path}.spring.response`, "Must be a positive number in seconds");
        }
        if (entry.spring.damping !== undefined && (typeof entry.spring.damping !== "number" || !Number.isFinite(entry.spring.damping) || entry.spring.damping <= 0)) {
          fail(`${path}.spring.damping`, "Must be a positive damping ratio");
        }
        if (entry.spring.duration !== undefined && (typeof entry.spring.duration !== "number" || !Number.isFinite(entry.spring.duration) || entry.spring.duration <= 0)) {
          fail(`${path}.spring.duration`, "Must be a positive perceptual duration in seconds");
        }
        if (entry.spring.bounce !== undefined && (typeof entry.spring.bounce !== "number" || !Number.isFinite(entry.spring.bounce) || entry.spring.bounce < -1 || entry.spring.bounce >= 1)) {
          fail(`${path}.spring.bounce`, "Must be a number in [-1, 1)");
        }
      } else {
        fail(`${path}.spring`, 'Must be a motion token, spring easing, or { "response"?, "damping"?, "duration"?, "bounce"? }');
      }
    }
    if (entry.additive !== undefined && typeof entry.additive !== "boolean") {
      fail(`${path}.additive`, "Must be true or false");
    }
    if (entry.doc !== undefined && typeof entry.doc !== "string") {
      fail(`${path}.doc`, "Must be a string");
    }
  });
}
