import { CommandError, requireName, type Command } from "./registry.js";
import { isObject, type Json, type JsonObject } from "./json.js";

const docArg = { type: "string", doc: "The component document's name" } as const;
const partArg = { type: "string", doc: "A part's name (part names are unique in a component)" } as const;
const stateArg = { type: "string", doc: "A state's name" } as const;
const valueArg = { type: "json", doc: "The value; null removes it" } as const;

/** The `component` block of a document, or a refusal. */
export function componentOf(raw: JsonObject): JsonObject {
  if (!isObject(raw.component)) throw new CommandError(`"${String(raw.name)}" is not a component`);
  return raw.component;
}

/** The part named `name` and the parts map that holds it. */
export function findPart(component: JsonObject, name: string): { owner: JsonObject; part: JsonObject } | undefined {
  const search = (parts: Json | undefined): { owner: JsonObject; part: JsonObject } | undefined => {
    if (!isObject(parts)) return undefined;
    for (const [key, part] of Object.entries(parts)) {
      if (!isObject(part)) continue;
      if (key === name) return { owner: parts, part };
      const found = search(part.children);
      if (found) return found;
    }
    return undefined;
  };
  return search(component.parts);
}

function requirePart(component: JsonObject, name: string): { owner: JsonObject; part: JsonObject } {
  const found = findPart(component, name);
  if (!found) throw new CommandError(`No part named "${name}"`);
  return found;
}

/** Renames a key in place, keeping its position. */
export function renameKey(object: JsonObject, from: string, to: string): void {
  if (!(from in object)) return;
  const entries = Object.entries(object).map(([key, value]) => [key === from ? to : key, value] as const);
  for (const key of Object.keys(object)) delete object[key];
  for (const [key, value] of entries) object[key] = value;
}

/** Every overrides map in a component: each state, each variant value, and each variant's state overrides. */
function overrideMaps(component: JsonObject): JsonObject[] {
  const maps: JsonObject[] = [];
  if (isObject(component.states)) for (const overrides of Object.values(component.states)) if (isObject(overrides)) maps.push(overrides);
  if (isObject(component.variants)) {
    for (const byValue of Object.values(component.variants)) {
      if (!isObject(byValue)) continue;
      for (const entry of Object.values(byValue)) {
        if (!isObject(entry)) continue;
        maps.push(entry);
        if (isObject(entry.states)) for (const overrides of Object.values(entry.states)) if (isObject(overrides)) maps.push(overrides);
      }
    }
  }
  return maps;
}

/** Every timeline in a component (spec §7.1). */
function timelineList(component: JsonObject): JsonObject[] {
  return isObject(component.timelines) ? Object.values(component.timelines).filter(isObject) : [];
}

function partNames(part: JsonObject, name: string): string[] {
  const names = [name];
  if (isObject(part.children)) for (const [child, value] of Object.entries(part.children)) if (isObject(value)) names.push(...partNames(value, child));
  return names;
}

function setOrRemove(object: JsonObject, key: string, value: Json | undefined): void {
  if (value === null || value === undefined) delete object[key];
  else object[key] = value;
}

function states(component: JsonObject): JsonObject {
  if (!isObject(component.states)) component.states = {};
  return component.states as JsonObject;
}

function editComponent(context: Parameters<Command["run"]>[0], doc: Json | undefined, change: (component: JsonObject) => void): void {
  context.edit(String(doc), (raw) => change(componentOf(raw)));
}

const propCommands: Command[] = [
  {
    name: "component.addProp",
    title: "Add prop",
    area: "component",
    doc: "Adds a prop the host passes: text, number, bool or enum.",
    args: {
      doc: docArg,
      prop: { type: "string", doc: "camelCase prop name" },
      type: { type: "string", doc: "Prop type", values: ["text", "number", "bool", "enum"] },
      values: { type: "json", doc: "For enum: the list of camelCase values", optional: true },
      default: { type: "json", doc: "Default value", optional: true },
      about: { type: "string", doc: "What the prop is for", optional: true },
    },
    run(context, args) {
      const prop = requireName(args.prop, "prop");
      editComponent(context, args.doc, (component) => {
        const props = isObject(component.props) ? component.props : (component.props = {});
        if (prop in props) throw new CommandError(`There is already a prop named "${prop}"`);
        const entry: JsonObject = { type: String(args.type) };
        if (args.values !== undefined) entry.values = args.values;
        if (args.default !== undefined) entry.default = args.default;
        if (args.about !== undefined) entry.doc = args.about;
        props[prop] = entry;
      });
    },
  },
  {
    name: "component.setProp",
    title: "Update prop",
    area: "component",
    doc: "Updates a declared component prop's default value or description.",
    args: {
      doc: docArg,
      prop: { type: "string", doc: "The prop's name" },
      default: { type: "json", doc: "New default value (or null to clear)", optional: true },
      about: { type: "string", doc: "Updated description for the prop", optional: true },
    },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        const prop = String(args.prop);
        if (!isObject(component.props) || !isObject(component.props[prop])) throw new CommandError(`No prop named "${prop}"`);
        const entry = component.props[prop] as JsonObject;
        if (args.default === null) delete entry.default;
        else if (args.default !== undefined) entry.default = args.default;
        if (args.about !== undefined) entry.doc = args.about;
      });
    },
  },
  {
    name: "component.removeProp",
    title: "Remove prop",
    area: "component",
    doc: "Removes a prop and its variants. Fails if the machine or a part still uses it.",
    args: { doc: docArg, prop: { type: "string", doc: "The prop's name" } },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        const prop = String(args.prop);
        if (!isObject(component.props) || !(prop in component.props)) throw new CommandError(`No prop named "${prop}"`);
        delete component.props[prop];
        if (isObject(component.variants)) delete component.variants[prop];
      });
    },
  },
];

const partCommands: Command[] = [
  {
    name: "component.addPart",
    title: "Add part",
    area: "component",
    doc: "Adds a group, rect, ellipse, path or text part at the root or inside a group, rect or ellipse. Text gets a body style and the primary text color unless given; a path gets a 24pt square until given d and viewBox (SVG path data drawn for Brainblast, not traced SF Symbols).",
    args: {
      doc: docArg,
      part: { type: "string", doc: "camelCase name, unique in the component" },
      type: { type: "string", doc: "Part type", values: ["group", "rect", "ellipse", "path", "text"] },
      parent: { type: "string", doc: "The group, rect or ellipse to put it in; root when left out", optional: true },
      properties: { type: "json", doc: "Starting fields, e.g. {\"fill\": \"token:…\", \"height\": 20}", optional: true },
      index: { type: "number", doc: "Position among its siblings (0 draws first); last when left out", optional: true },
    },
    run(context, args) {
      const name = requireName(args.part, "part");
      editComponent(context, args.doc, (component) => {
        if (findPart(component, name)) throw new CommandError(`There is already a part named "${name}"`);
        const part: JsonObject = { type: String(args.type) };
        if (args.type === "text") Object.assign(part, { text: "Text", style: "token:type.body", color: "token:shared.text.primary" });
        if (args.type === "path") Object.assign(part, { d: "M0 0 H24 V24 H0 Z", viewBox: [0, 0, 24, 24], fill: "token:shared.text.primary" });
        if (args.properties !== undefined) {
          if (!isObject(args.properties)) throw new CommandError("properties must be an object");
          Object.assign(part, args.properties);
        }
        let siblings: JsonObject;
        if (args.parent === undefined) siblings = isObject(component.parts) ? component.parts : (component.parts = {});
        else {
          const parent = requirePart(component, String(args.parent)).part;
          if (parent.type === "text" || parent.type === "path") throw new CommandError(`A ${String(parent.type)} can't hold parts`);
          siblings = isObject(parent.children) ? parent.children : (parent.children = {});
        }
        const entries = Object.entries(siblings);
        const index = typeof args.index === "number" ? Math.max(0, Math.min(entries.length, Math.round(args.index))) : entries.length;
        entries.splice(index, 0, [name, part]);
        for (const key of Object.keys(siblings)) delete siblings[key];
        for (const [key, value] of entries) siblings[key] = value;
      });
    },
  },
  {
    name: "component.removePart",
    title: "Remove part",
    area: "component",
    doc: "Removes a part, its children, and every state and variant override and timeline track that names them.",
    args: { doc: docArg, part: partArg },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        const { owner, part } = requirePart(component, String(args.part));
        const removed = partNames(part, String(args.part));
        delete owner[String(args.part)];
        for (const overrides of overrideMaps(component)) {
          for (const key of Object.keys(overrides)) if (removed.includes(key.split(".")[0]!)) delete overrides[key];
        }
        for (const timeline of timelineList(component)) {
          if (Array.isArray(timeline.tracks)) timeline.tracks = timeline.tracks.filter((track) => !(isObject(track) && removed.includes(String(track.part))));
        }
        if (Array.isArray(component.bindings)) {
          component.bindings = component.bindings.filter((binding) => !(isObject(binding) && removed.includes(String(binding.part))));
          if (component.bindings.length === 0) delete component.bindings;
        }
      });
    },
  },
  {
    name: "component.renamePart",
    title: "Rename part",
    area: "component",
    doc: "Renames a part and every override, timeline track and focus ring that names it.",
    args: { doc: docArg, part: partArg, to: { type: "string", doc: "The new camelCase name" } },
    run(context, args) {
      const from = String(args.part);
      const to = requireName(args.to, "to");
      editComponent(context, args.doc, (component) => {
        if (findPart(component, to)) throw new CommandError(`There is already a part named "${to}"`);
        renameKey(requirePart(component, from).owner, from, to);
        for (const overrides of overrideMaps(component)) {
          for (const key of Object.keys(overrides)) if (key.startsWith(`${from}.`)) renameKey(overrides, key, `${to}.${key.slice(from.length + 1)}`);
        }
        const ring = isObject(component.accessibility) ? component.accessibility.focusRing : undefined;
        if (isObject(ring) && ring.part === from) ring.part = to;
        for (const timeline of timelineList(component)) {
          for (const track of Array.isArray(timeline.tracks) ? timeline.tracks : []) if (isObject(track) && track.part === from) track.part = to;
        }
        if (Array.isArray(component.bindings)) {
          for (const binding of component.bindings) if (isObject(binding) && binding.part === from) binding.part = to;
        }
      });
    },
  },
  {
    name: "component.setPart",
    title: "Set part field",
    area: "component",
    doc: "Sets one field of a part's base look or layout (fill, height, cornerRadius, text…); null removes it.",
    args: { doc: docArg, part: partArg, field: { type: "string", doc: "The field, e.g. fill" }, value: valueArg },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        const field = String(args.field);
        if (field === "type" || field === "children") throw new CommandError(`Use addPart or removePart to change "${field}"`);
        setOrRemove(requirePart(component, String(args.part)).part, field, args.value);
      });
    },
  },
];

const stateCommands: Command[] = [
  {
    name: "component.addState",
    title: "Add state",
    area: "component",
    doc: "Adds a state, empty or copied from another. Add a machine rule to make it reachable.",
    args: { doc: docArg, state: { type: "string", doc: "camelCase state name" }, copyFrom: { type: "string", doc: "A state to copy overrides from", optional: true } },
    run(context, args) {
      const state = requireName(args.state, "state");
      editComponent(context, args.doc, (component) => {
        const all = states(component);
        if (state in all) throw new CommandError(`There is already a state named "${state}"`);
        const source = args.copyFrom === undefined ? {} : all[String(args.copyFrom)];
        if (!isObject(source)) throw new CommandError(`No state named "${String(args.copyFrom)}"`);
        all[state] = JSON.parse(JSON.stringify(source)) as JsonObject;
      });
    },
  },
  {
    name: "component.removeState",
    title: "Remove state",
    area: "component",
    doc: "Removes a state with the machine rules, transitions and variant overrides that name it.",
    args: { doc: docArg, state: stateArg },
    run(context, args) {
      const state = String(args.state);
      editComponent(context, args.doc, (component) => {
        const all = states(component);
        if (!(state in all)) throw new CommandError(`No state named "${state}"`);
        delete all[state];
        if (Array.isArray(component.machine)) component.machine = component.machine.filter((rule) => !isObject(rule) || rule.state !== state);
        if (Array.isArray(component.transitions)) component.transitions = component.transitions.filter((entry) => !isObject(entry) || (entry.from !== state && entry.to !== state));
        if (Array.isArray(component.triggers)) {
          component.triggers = component.triggers.filter((entry) => !isObject(entry) || !isObject(entry.when) || entry.when.state !== state);
          if (component.triggers.length === 0) delete component.triggers;
        }
        if (Array.isArray(component.bindings)) {
          component.bindings = component.bindings.filter((entry) => !isObject(entry) || !isObject(entry.when) || entry.when.state !== state);
          if (component.bindings.length === 0) delete component.bindings;
        }
        if (isObject(component.variants)) {
          for (const byValue of Object.values(component.variants)) {
            if (!isObject(byValue)) continue;
            for (const entry of Object.values(byValue)) if (isObject(entry) && isObject(entry.states)) delete entry.states[state];
          }
        }
      });
    },
  },
  {
    name: "component.renameState",
    title: "Rename state",
    area: "component",
    doc: "Renames a state everywhere it is named: machine, transitions and variants.",
    args: { doc: docArg, state: stateArg, to: { type: "string", doc: "The new camelCase name" } },
    run(context, args) {
      const from = String(args.state);
      const to = requireName(args.to, "to");
      editComponent(context, args.doc, (component) => {
        const all = states(component);
        if (!(from in all)) throw new CommandError(`No state named "${from}"`);
        if (to in all) throw new CommandError(`There is already a state named "${to}"`);
        renameKey(all, from, to);
        for (const rule of Array.isArray(component.machine) ? component.machine : []) if (isObject(rule) && rule.state === from) rule.state = to;
        for (const entry of Array.isArray(component.transitions) ? component.transitions : []) {
          if (!isObject(entry)) continue;
          if (entry.from === from) entry.from = to;
          if (entry.to === from) entry.to = to;
        }
        for (const entry of Array.isArray(component.triggers) ? component.triggers : []) {
          if (isObject(entry) && isObject(entry.when) && entry.when.state === from) entry.when.state = to;
        }
        for (const entry of Array.isArray(component.bindings) ? component.bindings : []) {
          if (isObject(entry) && isObject(entry.when) && entry.when.state === from) entry.when.state = to;
        }
        if (isObject(component.variants)) {
          for (const byValue of Object.values(component.variants)) {
            if (!isObject(byValue)) continue;
            for (const entry of Object.values(byValue)) if (isObject(entry) && isObject(entry.states)) renameKey(entry.states, from, to);
          }
        }
      });
    },
  },
  {
    name: "component.setStateTimeline",
    title: "Set state timeline",
    area: "component",
    doc: "Binds an ambient/looping timeline to a state (states.<name>.timeline) with optional blendIn/blendOut (ms or token:motion.*); pass null to clear.",
    args: {
      doc: docArg,
      state: stateArg,
      timeline: { type: "json", doc: "Timeline name string, or null to clear" },
      blendIn: { type: "json", doc: "Crossfade duration in ms or motion token, or null to clear", optional: true },
      blendOut: { type: "json", doc: "Crossfade duration in ms or motion token, or null to clear", optional: true },
    },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        const overrides = states(component)[String(args.state)];
        if (!isObject(overrides)) throw new CommandError(`No state named "${String(args.state)}"`);
        if (args.timeline === null) delete overrides.timeline;
        else overrides.timeline = String(args.timeline);
        if (args.blendIn === null) delete overrides.blendIn;
        else if (args.blendIn !== undefined) overrides.blendIn = args.blendIn;
        if (args.blendOut === null) delete overrides.blendOut;
        else if (args.blendOut !== undefined) overrides.blendOut = args.blendOut;
      });
    },
  },
  {
    name: "component.setLook",
    title: "Set state look",
    area: "component",
    doc: "Sets what one field of one part looks like in a state (e.g. face.translateY in pressed); null removes the override.",
    args: { doc: docArg, state: stateArg, part: partArg, field: { type: "string", doc: "The field, e.g. translateY" }, value: valueArg },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        const overrides = states(component)[String(args.state)];
        if (!isObject(overrides)) throw new CommandError(`No state named "${String(args.state)}"`);
        requirePart(component, String(args.part));
        setOrRemove(overrides, `${String(args.part)}.${String(args.field)}`, args.value);
      });
    },
  },
  {
    name: "component.setVariantLook",
    title: "Set variant look",
    area: "component",
    doc: "Sets one field of one part for one value of an enum or bool prop, optionally only in one state; null removes it.",
    args: {
      doc: docArg,
      prop: { type: "string", doc: "The enum or bool prop" },
      option: { type: "string", doc: "The prop value, e.g. secondary or true" },
      state: { type: "string", doc: "Only in this state", optional: true },
      part: partArg,
      field: { type: "string", doc: "The field, e.g. fill" },
      value: valueArg,
    },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        requirePart(component, String(args.part));
        const variants = isObject(component.variants) ? component.variants : (component.variants = {});
        const byValue = isObject(variants[String(args.prop)]) ? (variants[String(args.prop)] as JsonObject) : (variants[String(args.prop)] = {});
        let entry = isObject(byValue[String(args.option)]) ? (byValue[String(args.option)] as JsonObject) : (byValue[String(args.option)] = {});
        if (args.state !== undefined) {
          const stateMap = isObject(entry.states) ? entry.states : (entry.states = {});
          entry = isObject(stateMap[String(args.state)]) ? (stateMap[String(args.state)] as JsonObject) : (stateMap[String(args.state)] = {});
        }
        setOrRemove(entry, `${String(args.part)}.${String(args.field)}`, args.value);
      });
    },
  },
];

const machineCommands: Command[] = [
  {
    name: "component.setMachine",
    title: "Set state machine",
    area: "component",
    doc: "Replaces the machine: an ordered list of {when?, state}; the first rule whose when matches the props and inputs (pressed, hovered, focused) wins.",
    args: { doc: docArg, rules: { type: "json", doc: "The full list of rules" } },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        if (!Array.isArray(args.rules)) throw new CommandError("rules must be a list");
        component.machine = args.rules;
      });
    },
  },
  {
    name: "component.addTransition",
    title: "Add transition",
    area: "component",
    doc: "Adds a transition: how long changing from and/or to a state takes, and its easing.",
    args: {
      doc: docArg,
      from: { type: "string", doc: "From this state (any when left out)", optional: true },
      to: { type: "string", doc: "To this state (any when left out)", optional: true },
      duration: { type: "json", doc: "Frames, or an expression like \"0.1 * fps\"" },
      easing: { type: "string", doc: "e.g. easeOut, spring(0.6), cubic(…)", optional: true },
    },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        const list = Array.isArray(component.transitions) ? component.transitions : (component.transitions = []);
        const entry: JsonObject = {};
        if (args.from !== undefined) entry.from = args.from;
        if (args.to !== undefined) entry.to = args.to;
        entry.duration = args.duration ?? null;
        if (args.easing !== undefined) entry.easing = args.easing;
        list.push(entry);
      });
      return null;
    },
  },
  {
    name: "component.setTransition",
    title: "Edit transition",
    area: "component",
    doc: "Changes one transition's duration or easing.",
    args: { doc: docArg, index: { type: "number", doc: "Position in the transitions list" }, duration: { type: "json", doc: "Frames or an expression", optional: true }, easing: { type: "string", doc: "The easing", optional: true } },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        const entry = Array.isArray(component.transitions) ? component.transitions[Number(args.index)] : undefined;
        if (!isObject(entry)) throw new CommandError(`No transition at ${String(args.index)}`);
        if (args.duration !== undefined) entry.duration = args.duration;
        if (args.easing !== undefined) entry.easing = args.easing;
      });
    },
  },
  {
    name: "component.removeTransition",
    title: "Remove transition",
    area: "component",
    doc: "Removes one transition.",
    args: { doc: docArg, index: { type: "number", doc: "Position in the transitions list" } },
    run(context, args) {
      editComponent(context, args.doc, (component) => {
        if (!Array.isArray(component.transitions) || !isObject(component.transitions[Number(args.index)])) throw new CommandError(`No transition at ${String(args.index)}`);
        component.transitions.splice(Number(args.index), 1);
      });
    },
  },
];

/** Commands for components: props, parts, states, variants, the machine and transitions. */
export const componentCommands: Command[] = [...propCommands, ...partCommands, ...stateCommands, ...machineCommands];
