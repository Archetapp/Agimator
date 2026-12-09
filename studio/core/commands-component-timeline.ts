import { componentOf } from "./commands-component.js";
import { isObject, type Json, type JsonObject } from "./json.js";
import { CommandError, requireName, type Command } from "./registry.js";

const docArg = { type: "string", doc: "The component document's name" } as const;
const timelineArg = { type: "string", doc: "The component timeline's name, e.g. fall" } as const;
const trackArg = { type: "number", doc: "The track's index in the timeline (from describe)" } as const;
const keysArg = { type: "json", doc: "Keys as [[frame, value, easing?], …]; frames and values may be expressions like \"44*0.5\" or \"-2*pi*flips\"" } as const;

function timelines(component: JsonObject): JsonObject {
  if (!isObject(component.timelines)) component.timelines = {};
  return component.timelines as JsonObject;
}

function requireTimeline(component: JsonObject, name: Json | undefined): JsonObject {
  const timeline = timelines(component)[String(name)];
  if (!isObject(timeline)) throw new CommandError(`No timeline named "${String(name)}"; there are ${Object.keys(timelines(component)).join(", ") || "none"}`);
  return timeline;
}

function tracks(timeline: JsonObject): Json[] {
  if (!Array.isArray(timeline.tracks)) timeline.tracks = [];
  return timeline.tracks as Json[];
}

function requireTrack(timeline: JsonObject, index: Json | undefined): JsonObject {
  const list = tracks(timeline);
  const track = typeof index === "number" ? list[index] : undefined;
  if (!isObject(track)) throw new CommandError(`No track ${String(index)}; the timeline has ${list.length}`);
  return track;
}

function requireKeys(value: Json | undefined): Json[] {
  if (!Array.isArray(value) || value.length === 0 || !value.every((key) => Array.isArray(key) && key.length >= 2 && key.length <= 3)) {
    throw new CommandError("keys must be a list of [frame, value] or [frame, value, easing]");
  }
  return value;
}

function edit(context: Parameters<Command["run"]>[0], doc: Json | undefined, change: (component: JsonObject) => Json | void): Json | void {
  let result: Json | void = undefined;
  context.edit(String(doc), (raw) => {
    result = change(componentOf(raw));
  });
  return result;
}

/** Commands that write a component's own timelines (spec/components.md §7.1), like the level button's fall. */
export const componentTimelineCommands: Command[] = [
  {
    name: "component.addTimeline",
    title: "Add component timeline",
    area: "component",
    doc: "Adds a timeline the component plays on itself (play(\"fall\")), animating its own parts' number fields, e.g. a coin's drop-in tumbling on face.tiltX.",
    args: {
      doc: docArg,
      timeline: { type: "string", doc: "camelCase name, e.g. fall" },
      duration: { type: "json", doc: "Frames at the file's fps, or an expression" },
      about: { type: "string", doc: "What it is for, as its doc line", optional: true },
    },
    run(context, args) {
      const name = requireName(args.timeline, "timeline");
      edit(context, args.doc, (component) => {
        if (timelines(component)[name] !== undefined) throw new CommandError(`There is already a timeline named "${name}"`);
        timelines(component)[name] = { ...(args.about ? { doc: String(args.about) } : {}), duration: args.duration ?? 60, tracks: [], cues: [] };
      });
    },
  },
  {
    name: "component.setTimeline",
    title: "Edit component timeline",
    area: "component",
    doc: "Changes a timeline's duration, doc line or a param (a number the host can pass when it plays, e.g. a throw's fromX). A null param default removes the param.",
    args: {
      doc: docArg,
      timeline: timelineArg,
      duration: { type: "json", doc: "Frames or an expression", optional: true },
      about: { type: "string", doc: "The doc line", optional: true },
      param: { type: "string", doc: "A param to add, change or remove", optional: true },
      default: { type: "json", doc: "The param's default number; null removes it", optional: true },
      paramAbout: { type: "string", doc: "What the param means", optional: true },
    },
    run(context, args) {
      edit(context, args.doc, (component) => {
        const timeline = requireTimeline(component, args.timeline);
        if (args.duration !== undefined) timeline.duration = args.duration;
        if (args.about !== undefined) timeline.doc = String(args.about);
        if (args.param !== undefined) {
          const param = requireName(args.param, "param");
          const params = isObject(timeline.params) ? timeline.params : (timeline.params = {});
          if (args.default === null) delete params[param];
          else if (typeof args.default !== "number") throw new CommandError("default must be a number, or null to remove the param");
          else params[param] = { default: args.default, ...(args.paramAbout ? { doc: String(args.paramAbout) } : {}) };
          if (Object.keys(params).length === 0) delete timeline.params;
        }
      });
    },
  },
  {
    name: "component.renameTimeline",
    title: "Rename component timeline",
    area: "component",
    doc: "Renames a component timeline.",
    args: { doc: docArg, timeline: timelineArg, to: { type: "string", doc: "The new camelCase name" } },
    run(context, args) {
      const to = requireName(args.to, "to");
      edit(context, args.doc, (component) => {
        requireTimeline(component, args.timeline);
        const all = timelines(component);
        if (all[to] !== undefined) throw new CommandError(`There is already a timeline named "${to}"`);
        const entries = Object.entries(all).map(([key, value]) => [key === args.timeline ? to : key, value] as const);
        for (const key of Object.keys(all)) delete all[key];
        for (const [key, value] of entries) all[key] = value;
      });
    },
  },
  {
    name: "component.removeTimeline",
    title: "Remove component timeline",
    area: "component",
    doc: "Removes a component timeline.",
    args: { doc: docArg, timeline: timelineArg },
    run(context, args) {
      edit(context, args.doc, (component) => {
        requireTimeline(component, args.timeline);
        delete timelines(component)[String(args.timeline)];
        if (Object.keys(timelines(component)).length === 0) delete component.timelines;
      });
    },
  },
  {
    name: "component.addTrack",
    title: "Add timeline track",
    area: "component",
    doc: "Adds a track animating one number field of one part (translateX/Y, scale, scaleX/Y, rotate, opacity, extrude, tiltX/Y, shadow numbers). Tracks on one field stack: translations add, scales multiply. Returns the track's index.",
    args: {
      doc: docArg,
      timeline: timelineArg,
      part: { type: "string", doc: "The part to animate" },
      field: { type: "string", doc: "The field, e.g. tiltX" },
      keys: keysArg,
      about: { type: "string", doc: "What the track does", optional: true },
    },
    run(context, args) {
      return edit(context, args.doc, (component) => {
        const list = tracks(requireTimeline(component, args.timeline));
        list.push({ part: String(args.part), field: String(args.field), keys: requireKeys(args.keys), ...(args.about ? { doc: String(args.about) } : {}) });
        return list.length - 1;
      });
    },
  },
  {
    name: "component.setTrack",
    title: "Edit timeline track",
    area: "component",
    doc: "Replaces a track's keys, or changes its part, field or doc line.",
    args: {
      doc: docArg,
      timeline: timelineArg,
      track: trackArg,
      keys: { ...keysArg, optional: true },
      part: { type: "string", doc: "Another part", optional: true },
      field: { type: "string", doc: "Another field", optional: true },
      about: { type: "string", doc: "The doc line", optional: true },
    },
    run(context, args) {
      edit(context, args.doc, (component) => {
        const track = requireTrack(requireTimeline(component, args.timeline), args.track);
        if (args.keys !== undefined) track.keys = requireKeys(args.keys);
        if (args.part !== undefined) track.part = String(args.part);
        if (args.field !== undefined) track.field = String(args.field);
        if (args.about !== undefined) track.doc = String(args.about);
      });
    },
  },
  {
    name: "component.removeTrack",
    title: "Remove timeline track",
    area: "component",
    doc: "Removes a track; later tracks move up one index.",
    args: { doc: docArg, timeline: timelineArg, track: trackArg },
    run(context, args) {
      edit(context, args.doc, (component) => {
        const timeline = requireTimeline(component, args.timeline);
        requireTrack(timeline, args.track);
        tracks(timeline).splice(Number(args.track), 1);
      });
    },
  },
  {
    name: "component.addCue",
    title: "Add timeline cue",
    area: "component",
    doc: "Adds a cue the host hears when the timeline reaches a frame (landed, haptic.tick, …), kept in frame order. Returns its index.",
    args: {
      doc: docArg,
      timeline: timelineArg,
      at: { type: "json", doc: "Frame, or an expression like \"44*0.5\"" },
      emit: { type: "string", doc: "The cue's name, e.g. landed or haptic.land" },
      value: { type: "number", doc: "A number the host gets with it, e.g. haptic intensity", optional: true },
      about: { type: "string", doc: "What it marks", optional: true },
    },
    run(context, args) {
      return edit(context, args.doc, (component) => {
        const timeline = requireTimeline(component, args.timeline);
        const cues = Array.isArray(timeline.cues) ? timeline.cues : (timeline.cues = []);
        const cue: JsonObject = { at: args.at ?? 0, emit: String(args.emit), ...(args.value !== undefined ? { value: args.value } : {}), ...(args.about ? { doc: String(args.about) } : {}) };
        const at = typeof cue.at === "number" ? cue.at : Infinity;
        const index = cues.findIndex((other) => isObject(other) && typeof other.at === "number" && other.at > at);
        const position = index < 0 ? cues.length : index;
        cues.splice(position, 0, cue);
        return position;
      });
    },
  },
  {
    name: "component.setCue",
    title: "Edit timeline cue",
    area: "component",
    doc: "Moves a cue or changes its name, value or doc line; it stays in frame order. Returns its new index.",
    args: {
      doc: docArg,
      timeline: timelineArg,
      cue: { type: "number", doc: "The cue's index (from describe)" },
      at: { type: "json", doc: "Frame, or an expression", optional: true },
      emit: { type: "string", doc: "The cue's name", optional: true },
      value: { type: "json", doc: "A number, or null to remove it", optional: true },
      about: { type: "string", doc: "The doc line", optional: true },
    },
    run(context, args) {
      return edit(context, args.doc, (component) => {
        const timeline = requireTimeline(component, args.timeline);
        const cues = Array.isArray(timeline.cues) ? timeline.cues : [];
        const cue = typeof args.cue === "number" ? cues[args.cue] : undefined;
        if (!isObject(cue)) throw new CommandError(`No cue ${String(args.cue)}`);
        if (args.at !== undefined) cue.at = args.at;
        if (args.emit !== undefined) cue.emit = String(args.emit);
        if (args.value === null) delete cue.value;
        else if (typeof args.value === "number") cue.value = args.value;
        if (args.about !== undefined) cue.doc = String(args.about);
        cues.splice(Number(args.cue), 1);
        const at = typeof cue.at === "number" ? cue.at : Infinity;
        const index = cues.findIndex((other) => isObject(other) && typeof other.at === "number" && other.at > at);
        const position = index < 0 ? cues.length : index;
        cues.splice(position, 0, cue);
        return position;
      });
    },
  },
  {
    name: "component.removeCue",
    title: "Remove timeline cue",
    area: "component",
    doc: "Removes a cue by its index.",
    args: { doc: docArg, timeline: timelineArg, cue: { type: "number", doc: "The cue's index (from describe)" } },
    run(context, args) {
      edit(context, args.doc, (component) => {
        const timeline = requireTimeline(component, args.timeline);
        const cues = Array.isArray(timeline.cues) ? timeline.cues : [];
        if (typeof args.cue !== "number" || !isObject(cues[args.cue])) throw new CommandError(`No cue ${String(args.cue)}`);
        cues.splice(args.cue, 1);
      });
    },
  },
];
