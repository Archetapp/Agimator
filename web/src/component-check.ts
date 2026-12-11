import { COLOR_SPACES, isColorSpace, isHueMode } from "./color-space.js";
import { gradientProblem, parseColorRef } from "./component-color.js";
import { CORNER_STYLES } from "./corners.js";
import { checkComponentBindings, checkComponentTimelines, checkComponentTriggers, isValidBlendDuration } from "./component-check-timelines.js";
import { isValidPathData } from "./component-path.js";
import { WAVE_ALL_KEYS } from "./component-wave.js";
import { EasingError, parseEasing } from "./easing.js";
import {
  COMPONENT_INPUTS,
  FIELDS,
  IDENTIFIER,
  STATIC_FIELDS,
  TOKEN,
  componentLooks,
  layoutComponent,
  resolveProps,
  type PartType,
  type RawComponent,
  type RawProp,
} from "./component.js";
import type { ColorResolver, Issue, RGBA } from "./types.js";

/** Checks a `component` block and adds every problem to `issues`. */
export function checkComponent(raw: unknown, issues: Issue[]): void {
  const fail = (path: string, message: string): void => {
    issues.push({ path, message });
  };
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isObject(raw)) return fail("component", "Must be an object");
  const allowed = new Set(["width", "height", "props", "parts", "variants", "states", "machine", "transitions", "timelines", "triggers", "bindings", "events", "accessibility", "doc"]);
  for (const key of Object.keys(raw)) if (!allowed.has(key)) fail(`component.${key}`, `Unknown field "${key}"`);

  const props = isObject(raw.props) ? raw.props : {};
  for (const [name, prop] of Object.entries(props)) {
    const path = `component.props.${name}`;
    if (["state", "event", "props", "timeline"].includes(name)) fail(path, `"${name}" is taken by the generated ${name === "props" ? "Props" : name[0]!.toUpperCase() + name.slice(1)} type; name the prop for what it means, such as "kind"`);
    if (!IDENTIFIER.test(name)) fail(path, `"${name}" must be camelCase`);
    if (!isObject(prop) || !["text", "number", "bool", "enum", "list"].includes(prop.type as string)) {
      fail(path, 'Needs a "type": text, number, bool, enum or list');
      continue;
    }
    if ((prop.type === "enum" || prop.type === "list") && (!Array.isArray(prop.values) || prop.values.length === 0 || !prop.values.every((value) => typeof value === "string" && IDENTIFIER.test(value)))) {
      fail(`${path}.values`, `A ${prop.type} needs a list of camelCase values`);
    }
    if (prop.type === "list" && prop.default !== undefined) {
      const vals = Array.isArray(prop.values) ? prop.values : [];
      if (!Array.isArray(prop.default) || !prop.default.every((item) => typeof item === "string" && vals.includes(item))) {
        fail(`${path}.default`, "Must be a list of values from \"values\"");
      }
    }
  }

  const partTypes = new Map<string, PartType>();
  const validatePart = (name: string, part: Record<string, unknown>, partPath: string, bindings: Record<string, number>) => {
    let resolvedName = name;
    for (const [variable, num] of Object.entries(bindings)) resolvedName = resolvedName.split(`{${variable}}`).join(String(num));
    if (!IDENTIFIER.test(resolvedName)) fail(partPath, `"${resolvedName}" must be camelCase`);
    if (partTypes.has(resolvedName)) fail(partPath, `Another part is already named "${resolvedName}"`);
    if (!["group", "rect", "ellipse", "path", "text", "image"].includes(part.type as string)) {
      fail(partPath, 'Needs a "type": group, rect, ellipse, path, text or image');
      return;
    }
    const type = part.type as PartType;
    partTypes.set(resolvedName, type);
    for (const field of Object.keys(part)) {
      if (field !== "type" && field !== "children" && field !== "doc" && field !== "tap" && field !== "repeat" && !FIELDS[type].has(field)) {
        fail(`${partPath}.${field}`, `A ${type} has no "${field}"`);
      }
    }
    if (part.tap !== undefined) {
      const declared = isObject(raw.events) ? Object.keys(raw.events) : [];
      if (typeof part.tap !== "string" || !declared.includes(part.tap)) fail(`${partPath}.tap`, `Must name an event declared in events (${declared.join(", ") || "none"})`);
    }
    if (part.present !== undefined && typeof part.present !== "number" && typeof part.present !== "string") {
      fail(`${partPath}.present`, "Must be a number or expression");
    }
    if (type === "text" && (typeof part.style !== "string" || !TOKEN.test(part.style))) fail(`${partPath}.style`, 'Needs a text style token like "token:type.button"');
    if (type === "text" && part.color === undefined) fail(`${partPath}.color`, "Needs a color token");
    if (type === "image") {
      if (typeof part.src !== "string" || !/^=?[a-z][A-Za-z0-9]*$/.test(part.src)) fail(`${partPath}.src`, 'Needs an image name from images/, like "derdCrowned", or "=prop" for a text prop');
      if (part.fit !== undefined && part.fit !== "contain" && part.fit !== "cover") fail(`${partPath}.fit`, 'Must be "contain" or "cover"');
      if (part.children !== undefined) fail(`${partPath}.children`, "An image has no children");
    }
    if (type === "path") {
      const hasWave = part.wave !== undefined;
      if (hasWave) {
        if (!isObject(part.wave)) {
          fail(`${partPath}.wave`, "Must be an object with at least baseRadius");
        } else {
          const wave = part.wave;
          for (const key of Object.keys(wave)) {
            if (!(WAVE_ALL_KEYS as readonly string[]).includes(key)) fail(`${partPath}.wave.${key}`, `Unknown wave field "${key}"`);
          }
          const isScalar = (v: unknown) => (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.trim() !== "");
          if (!isScalar(wave.baseRadius)) fail(`${partPath}.wave.baseRadius`, "Needs a number or expression");
          for (const key of ["lobes", "amplitude", "phase", "secondaryLobes", "secondaryAmplitude", "secondaryPhase", "centerX", "centerY"]) {
            if (wave[key] !== undefined && !isScalar(wave[key])) fail(`${partPath}.wave.${key}`, "Must be a number or expression");
          }
          if (wave.samples !== undefined && (typeof wave.samples !== "number" || !Number.isInteger(wave.samples) || wave.samples < 8 || wave.samples > 256)) {
            fail(`${partPath}.wave.samples`, "Must be an integer from 8 to 256");
          }
        }
      }
      if (!hasWave || part.d !== undefined) {
        if (!isValidPathData(part.d)) fail(`${partPath}.d`, "Needs SVG path data starting with M");
      }
      if (!hasWave || part.viewBox !== undefined) {
        const box = part.viewBox;
        if (!Array.isArray(box) || box.length !== 4 || !box.every((value) => typeof value === "number") || (box[2] as number) <= 0 || (box[3] as number) <= 0) {
          fail(`${partPath}.viewBox`, "Needs [x, y, width, height] with a positive size");
        }
      }
      if (part.children !== undefined) fail(`${partPath}.children`, "A path has no children");
    }
    if (part.lit !== undefined && typeof part.lit !== "boolean") fail(`${partPath}.lit`, "Must be true or false");
    if (part.clip !== undefined && typeof part.clip !== "boolean") fail(`${partPath}.clip`, "Must be true or false");
    if (part.textAlign !== undefined && !["start", "center", "end"].includes(part.textAlign as string)) fail(`${partPath}.textAlign`, 'Must be "start", "center" or "end"');
    if (part.perspective !== undefined && !(typeof part.perspective === "number" && part.perspective >= 0)) fail(`${partPath}.perspective`, "Must be a number of points, 0 or more");
    if (typeof part.perspective === "number" && part.perspective > 0 && (part.extrude !== undefined || part.shadowColor !== undefined || part.shadow !== undefined)) fail(`${partPath}.perspective`, "Only a flat solid, with no extrude or shadow, can be seen in perspective");
    if (part.strokeAlign !== undefined && part.strokeAlign !== "inside" && part.strokeAlign !== "center") fail(`${partPath}.strokeAlign`, 'Must be "inside" or "center"');
    if (part.cornerStyle !== undefined && !(CORNER_STYLES as readonly unknown[]).includes(part.cornerStyle)) fail(`${partPath}.cornerStyle`, 'Must be "circular", "continuous" or "continuousPath"');
    if (part.maxWidth !== undefined && part.maxWidth !== "fill" && typeof part.maxWidth !== "number" && typeof part.maxWidth !== "string") fail(`${partPath}.maxWidth`, 'Must be a number of points, an expression, or "fill"');
    if (part.maxWidth === "hug") fail(`${partPath}.maxWidth`, 'Must be a number of points, an expression, or "fill"');
    if (part.hugLines !== undefined && typeof part.hugLines !== "boolean") fail(`${partPath}.hugLines`, "Must be true or false");
    if (part.localizable !== undefined && typeof part.localizable !== "boolean") fail(`${partPath}.localizable`, "Must be true or false");
    if (part.mirrorInRTL !== undefined) {
      if (typeof part.mirrorInRTL !== "boolean") fail(`${partPath}.mirrorInRTL`, "Must be true or false");
      else if (part.mirrorInRTL && part.wave !== undefined) fail(`${partPath}.mirrorInRTL`, "A wave contour is drawn as authored in both directions; draw directional art with d");
    }
    if (part.outset !== undefined && part.children !== undefined) fail(`${partPath}.outset`, "Only a part without children can draw past its frame");
    if (typeof part.viewAngle === "number" && !(part.viewAngle > 0 && part.viewAngle < Math.PI / 2)) fail(`${partPath}.viewAngle`, "Must be between 0 and π/2 (radians)");
    if (part.shadow !== undefined && part.shadow !== null && (typeof part.shadow !== "string" || !TOKEN.test(part.shadow))) {
      fail(`${partPath}.shadow`, 'Needs a shadow token, like "token:shadow.depthButton"');
    }
    for (const field of ["fill", "stroke", "shadowColor", "color", "extrudeFill"]) {
      if (part[field] !== undefined && part[field] !== null && !parseColorRef(part[field])) fail(`${partPath}.${field}`, 'Needs a color token, like "token:shared.text.primary", optionally with brightness(…), saturation(…) or alpha(…)');
    }
    if (part.gradient !== undefined) {
      const problem = gradientProblem(part.gradient);
      if (problem) fail(`${partPath}.gradient`, problem);
    }
    if (part.children !== undefined) {
      if (type === "text") fail(`${partPath}.children`, "Text has no children");
      else if (type !== "path" && type !== "image") visit(part.children, `${partPath}.children`, bindings);
    }
  };
  const visit = (children: unknown, path: string, bindings: Record<string, number> = {}) => {
    if (!isObject(children)) return fail(path, "Must be an object of parts");
    for (const [name, part] of Object.entries(children)) {
      const partPath = `${path}.${name}`;
      if (!isObject(part)) {
        fail(partPath, 'Needs a "type": group, rect, ellipse, path, text or image');
        continue;
      }
      if (part.repeat !== undefined) {
        const repeat = part.repeat;
        if (!isObject(repeat)) {
          fail(`${partPath}.repeat`, 'Needs { "count": positive integer, "from"?: integer, "as"?: identifier }');
          continue;
        }
        for (const key of Object.keys(repeat)) if (!["count", "from", "as"].includes(key)) fail(`${partPath}.repeat.${key}`, `Unknown field "${key}"`);
        if (typeof repeat.count !== "number" || !Number.isInteger(repeat.count) || repeat.count < 1 || repeat.count > 100) {
          fail(`${partPath}.repeat.count`, "Must be an integer from 1 to 100");
          continue;
        }
        if (repeat.from !== undefined && (typeof repeat.from !== "number" || !Number.isInteger(repeat.from))) {
          fail(`${partPath}.repeat.from`, "Must be an integer");
          continue;
        }
        const variable = repeat.as ?? "i";
        if (typeof variable !== "string" || !IDENTIFIER.test(variable)) {
          fail(`${partPath}.repeat.as`, "Must be a camelCase identifier");
          continue;
        }
        if (variable in props) fail(`${partPath}.repeat.as`, `"${variable}" is already a prop name`);
        const from = (repeat.from as number | undefined) ?? 1;
        for (let k = 0; k < repeat.count; k++) {
          validatePart(name, part, partPath, { ...bindings, [variable]: from + k });
        }
      } else {
        validatePart(name, part, partPath, bindings);
      }
    }
  };
  visit(raw.parts, "component.parts");

  const timelineNames = isObject(raw.timelines) ? Object.keys(raw.timelines) : [];
  const checkOverrides = (overrides: unknown, path: string, statesOnly: boolean, indexed = false, allowNullTimeline = false) => {
    if (!isObject(overrides)) return fail(path, "Must be an object");
    for (const key of Object.keys(overrides)) {
      if (key === "states" && !statesOnly) continue;
      if (!statesOnly && (key === "width" || key === "height")) {
        const size = (overrides as Record<string, unknown>)[key];
        if (size !== "fill" && size !== "hug" && typeof size !== "number" && typeof size !== "string") fail(`${path}.${key}`, 'Needs "fill", "hug" or a number');
        continue;
      }
      if (statesOnly && (key === "width" || key === "height")) {
        fail(`${path}.${key}`, `States can't change the root's ${key}; use a variant`);
        continue;
      }
      if (statesOnly && key === "timeline") {
        const val = (overrides as Record<string, unknown>).timeline;
        if (val === null && allowNullTimeline) continue;
        if (typeof val !== "string" || !timelineNames.includes(val)) {
          fail(`${path}.timeline`, `No timeline named ${JSON.stringify(val)}`);
        }
        continue;
      }
      if (statesOnly && (key === "blendIn" || key === "blendOut")) {
        const val = (overrides as Record<string, unknown>)[key];
        if (!isValidBlendDuration(val)) {
          fail(`${path}.${key}`, 'Must be a non-negative number (ms) or motion token like "token:motion.release"');
        }
        continue;
      }
      const dot = key.indexOf(".");
      const [part, field] = [key.slice(0, dot), key.slice(dot + 1)];
      if (dot < 0) {
        fail(`${path}.${key}`, `No part named "${part}"`);
        continue;
      }
      if (indexed && part.includes("{i}")) {
        const pattern = new RegExp(`^${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{i\\\}/g, "[0-9]+")}$`);
        const matches = [...partTypes.entries()].filter(([candidate]) => pattern.test(candidate));
        if (matches.length === 0) fail(`${path}.${key}`, `No part matches "${part}"`);
        else {
          for (const [, type] of matches) {
            if (!FIELDS[type].has(field)) {
              fail(`${path}.${key}`, `A ${type} has no "${field}"`);
              break;
            }
            if (statesOnly && STATIC_FIELDS.has(field)) {
              fail(`${path}.${key}`, `States can't change "${field}"; use a variant`);
              break;
            }
            if (field === "d" && !isValidPathData((overrides as Record<string, unknown>)[key])) {
              fail(`${path}.${key}`, "Needs SVG path data starting with M");
              break;
            }
          }
        }
        continue;
      }
      const type = partTypes.get(part);
      if (!type) fail(`${path}.${key}`, `No part named "${part}"`);
      else if (!FIELDS[type].has(field)) fail(`${path}.${key}`, `A ${type} has no "${field}"`);
      else if (statesOnly && STATIC_FIELDS.has(field)) fail(`${path}.${key}`, `States can't change "${field}"; use a variant`);
      else if (field === "d" && !isValidPathData((overrides as Record<string, unknown>)[key])) fail(`${path}.${key}`, "Needs SVG path data starting with M");
    }
  };
  const states = isObject(raw.states) ? raw.states : {};
  if (Object.keys(states).length === 0) fail("component.states", "Needs at least one state");
  for (const [name, overrides] of Object.entries(states)) checkOverrides(overrides, `component.states.${name}`, true);
  if (raw.variants !== undefined) {
    if (!isObject(raw.variants)) fail("component.variants", "Must be an object");
    else {
      for (const [prop, byValue] of Object.entries(raw.variants)) {
        const path = `component.variants.${prop}`;
        const declared = props[prop] as RawProp | undefined;
        if (!declared || (declared.type !== "enum" && declared.type !== "bool" && declared.type !== "list")) fail(path, `"${prop}" is not an enum, bool or list prop`);
        if (!isObject(byValue)) continue;
        const indexed = declared?.type === "list";
        for (const [value, entry] of Object.entries(byValue)) {
          const valuePath = `${path}.${value}`;
          const known = declared?.type === "bool" ? ["true", "false"] : (declared?.values ?? []);
          if (!known.includes(value)) fail(valuePath, `"${prop}" has no value "${value}"`);
          checkOverrides(entry, valuePath, false, indexed);
          const stateEntries = isObject(entry) ? entry.states : undefined;
          if (isObject(stateEntries)) {
            for (const [state, overrides] of Object.entries(stateEntries)) {
              if (!(state in states)) fail(`${valuePath}.states.${state}`, `No state named "${state}"`);
              checkOverrides(overrides, `${valuePath}.states.${state}`, true, indexed, true);
            }
          }
        }
      }
    }
  }

  const partPressInputs = isObject(raw.events) ? Object.keys(raw.events).map((event) => `${event}Pressed`) : [];
  const known = (name: string) => name in props || (COMPONENT_INPUTS as readonly string[]).includes(name) || partPressInputs.includes(name);
  if (!Array.isArray(raw.machine) || raw.machine.length === 0) fail("component.machine", "Needs at least one entry");
  else {
    raw.machine.forEach((entry: unknown, index: number) => {
      const path = `component.machine[${index}]`;
      if (!isObject(entry) || typeof entry.state !== "string" || !(entry.state in states)) return fail(path, "Needs a known \"state\"");
      if (entry.when !== undefined) {
        if (!isObject(entry.when)) return fail(`${path}.when`, "Must be an object");
        for (const name of Object.keys(entry.when)) if (!known(name)) fail(`${path}.when.${name}`, `No prop or input named "${name}"`);
      }
    });
  }

  if (raw.transitions !== undefined) {
    if (!Array.isArray(raw.transitions)) fail("component.transitions", "Must be a list");
    else {
      raw.transitions.forEach((entry: unknown, index: number) => {
        const path = `component.transitions[${index}]`;
        if (!isObject(entry)) return fail(path, "Must be an object");
        for (const key of Object.keys(entry)) {
          if (!["from", "to", "duration", "easing", "motion", "blendMode", "inertialDuration", "colorSpace", "hueMode"].includes(key)) {
            fail(`${path}.${key}`, `Unknown field "${key}"`);
          }
        }
        for (const end of ["from", "to"]) {
          const value = entry[end];
          if (value !== undefined && value !== "*" && !(typeof value === "string" && value in states)) fail(`${path}.${end}`, `No state named ${JSON.stringify(value)}`);
        }
        if (entry.blendMode !== undefined && entry.blendMode !== "standard" && entry.blendMode !== "inertial") {
          fail(`${path}.blendMode`, 'Must be "standard" or "inertial"');
        }
        if (entry.inertialDuration !== undefined && (typeof entry.inertialDuration !== "number" || !Number.isFinite(entry.inertialDuration) || entry.inertialDuration <= 0)) {
          fail(`${path}.inertialDuration`, "Must be a positive number in milliseconds");
        }
        if (entry.colorSpace !== undefined && !isColorSpace(entry.colorSpace)) {
          fail(`${path}.colorSpace`, `Must be one of ${COLOR_SPACES.map((name) => `"${name}"`).join(", ")}`);
        }
        if (entry.hueMode !== undefined && !isHueMode(entry.hueMode)) fail(`${path}.hueMode`, 'Must be "shorter" or "longer"');
        else if (entry.hueMode !== undefined && entry.colorSpace !== "oklch") fail(`${path}.hueMode`, 'hueMode only applies to colorSpace "oklch"');
        if (entry.motion !== undefined && (typeof entry.motion !== "string" || !TOKEN.test(entry.motion))) {
          fail(`${path}.motion`, 'Needs a motion token, like "token:motion.press"');
        }
        if (entry.motion === undefined && entry.blendMode !== "inertial" && typeof entry.duration !== "number" && typeof entry.duration !== "string") {
          fail(`${path}.duration`, "Needs a duration in frames or a motion token");
        }
        if (entry.easing !== undefined) {
          try {
            parseEasing(entry.easing as string | undefined);
          } catch (error) {
            fail(`${path}.easing`, error instanceof EasingError ? error.message : String(error));
          }
        }
      });
    }
  }

  const stateNames = typeof raw.states === "object" && raw.states !== null ? Object.keys(raw.states) : [];
  checkComponentTimelines(raw.timelines, partTypes, fail, props as Record<string, Record<string, unknown>>, stateNames);
  checkComponentTriggers(
    raw.triggers,
    isObject(raw.events) ? Object.keys(raw.events) : [],
    isObject(raw.timelines) ? raw.timelines : {},
    props as Record<string, Record<string, unknown>>,
    stateNames,
    fail,
  );
  checkComponentBindings(
    raw.bindings,
    partTypes,
    props as Record<string, Record<string, unknown>>,
    stateNames,
    partPressInputs,
    fail,
  );

  const accessibility = raw.accessibility;
  if (accessibility !== undefined) {
    if (!isObject(accessibility)) fail("component.accessibility", "Must be an object");
    else {
      if (accessibility.role !== undefined && !["button", "image", "header", "none"].includes(accessibility.role as string)) {
        fail("component.accessibility.role", "Must be button, image, header or none");
      }
      const ring = accessibility.focusRing;
      if (ring !== undefined) {
        const ok =
          isObject(ring) && typeof ring.part === "string" && partTypes.has(ring.part) && typeof ring.color === "string" && TOKEN.test(ring.color) &&
          typeof ring.width === "number" && typeof ring.offset === "number";
        if (!ok) fail("component.accessibility.focusRing", 'Needs { "part": a part, "color": a token, "width": number, "offset": number }');
      }
      if (isObject(accessibility.disabledWhen)) {
        for (const name of Object.keys(accessibility.disabledWhen)) if (!(name in props)) fail(`component.accessibility.disabledWhen.${name}`, `No prop named "${name}"`);
      }
    }
  }
  if (issues.length > 0) return;

  const component = raw as unknown as RawComponent;
  const defaults = resolveProps(component);
  const grey: ColorResolver = () => [0.5, 0.5, 0.5, 1] as RGBA;
  for (const state of Object.keys(states)) {
    try {
      componentLooks(component, defaults, state, grey);
    } catch (error) {
      fail(`component.states.${state}`, (error as Error).message);
    }
  }
  try {
    layoutComponent(component, defaults, [320, 640], (value) => [value.length * 8, 20]);
  } catch (error) {
    fail("component.parts", (error as Error).message);
  }
}

/** A string a person reads: it has a letter in any script. Digits, punctuation and symbols drawn as decoration don't count. */
const READABLE = /\p{L}/u;

/**
 * Display strings baked into a component instead of read from a text prop (spec §2.1): a literal `text` with a letter in
 * it, in a part or a variant, and a literal `accessibility.label`. Each can't be translated, so the host can't ship the
 * component in another language. A text part that is never read (an invisible sizer, a glyph used as art) opts out with
 * `"localizable": false`. These are warnings: the component still loads and draws.
 */
export function localizationWarnings(raw: unknown): Issue[] {
  const warnings: Issue[] = [];
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isObject(raw)) return warnings;
  const literal = (value: unknown): value is string => typeof value === "string" && !value.startsWith("=") && READABLE.test(value);
  const advice = "move it to a text prop with this as its default, and read it with \"=prop\" (or set \"localizable\": false on a part nobody reads)";
  const optedOut = new Set<string>();
  const visit = (children: unknown, path: string) => {
    if (!isObject(children)) return;
    for (const [name, part] of Object.entries(children)) {
      if (!isObject(part)) continue;
      const partPath = `${path}.${name}`;
      if (part.localizable === false) optedOut.add(name);
      else if (part.type === "text" && literal(part.text)) warnings.push({ path: `${partPath}.text`, message: `${JSON.stringify(part.text)} is baked-in display text: ${advice}` });
      if (part.children !== undefined) visit(part.children, `${partPath}.children`);
    }
  };
  visit(raw.parts, "component.parts");
  const overrides = (entry: unknown, path: string) => {
    if (!isObject(entry)) return;
    for (const [key, value] of Object.entries(entry)) {
      if (key === "states") {
        if (isObject(value)) for (const [state, stateEntry] of Object.entries(value)) overrides(stateEntry, `${path}.states.${state}`);
        continue;
      }
      const dot = key.lastIndexOf(".");
      if (dot < 0 || key.slice(dot + 1) !== "text" || optedOut.has(key.slice(0, dot))) continue;
      if (literal(value)) warnings.push({ path: `${path}.${key}`, message: `${JSON.stringify(value)} is baked-in display text: ${advice}` });
    }
  };
  if (isObject(raw.variants)) {
    for (const [prop, values] of Object.entries(raw.variants)) {
      if (isObject(values)) for (const [value, entry] of Object.entries(values)) overrides(entry, `component.variants.${prop}.${value}`);
    }
  }
  const label = isObject(raw.accessibility) ? raw.accessibility.label : undefined;
  if (literal(label)) {
    warnings.push({ path: "component.accessibility.label", message: `${JSON.stringify(label)} is a baked-in label screen readers speak: move it to a text prop with this as its default, and read it with "=prop"` });
  }
  return warnings;
}
