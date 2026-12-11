import { CommandError, requireName, type Command, type CommandContext } from "./registry.js";
import { isObject, type Json, type JsonObject } from "./json.js";

const docArg = { type: "string", doc: "The animation document's name" } as const;
const timelineArg = { type: "string", doc: "The timeline's name, e.g. main" } as const;
const trackArg = { type: "number", doc: "The track's position in the timeline" } as const;
const keyArg = { type: "number", doc: "The key's position in the track" } as const;
const cueArg = { type: "number", doc: "The cue's position in the timeline" } as const;
const timeArg = { type: "json", doc: "Frame number, or an expression like \"0.4 * fps\"" } as const;

function timelineOf(raw: JsonObject, name: string): JsonObject {
  const timeline = isObject(raw.timelines) ? raw.timelines[name] : undefined;
  if (!isObject(timeline)) throw new CommandError(`No timeline named "${name}"`);
  return timeline;
}

function trackOf(raw: JsonObject, timeline: string, index: Json | undefined): JsonObject {
  const tracks = timelineOf(raw, timeline).tracks;
  const track = Array.isArray(tracks) ? tracks[Number(index)] : undefined;
  if (!isObject(track) || !Array.isArray(track.keys)) throw new CommandError(`No track ${String(index)} in "${timeline}"`);
  return track;
}

function keysOf(raw: JsonObject, args: Record<string, Json>): Json[][] {
  return trackOf(raw, String(args.timeline), args.track).keys as Json[][];
}

function keyAt(raw: JsonObject, args: Record<string, Json>): Json[] {
  const key = keysOf(raw, args)[Number(args.key)];
  if (!Array.isArray(key)) throw new CommandError(`No key ${String(args.key)}`);
  return key;
}

function cuesOf(raw: JsonObject, timeline: string): JsonObject[] {
  const target = timelineOf(raw, timeline);
  if (!Array.isArray(target.cues)) target.cues = [];
  return target.cues as JsonObject[];
}

/** Puts numeric keys back in time order; keys at expressions keep their place. */
function sortKeys(keys: Json[][]): void {
  if (keys.every((key) => typeof key[0] === "number")) keys.sort((a, b) => (a[0] as number) - (b[0] as number));
}

function edit(context: CommandContext, args: Record<string, Json>, change: (raw: JsonObject) => Json | void): Json | null {
  let result: Json | null = null;
  context.edit(String(args.doc), (raw) => {
    result = change(raw) ?? null;
  });
  return result;
}

const wholeTimelineCommands: Command[] = [
  {
    name: "timeline.add",
    title: "Add timeline",
    area: "timeline",
    doc: "Adds an empty timeline.",
    args: {
      doc: docArg,
      timeline: { type: "string", doc: "camelCase name" },
      duration: timeArg,
      params: { type: "json", doc: "Optional timeline-local numeric params ({ dir: { default: 1, min?: -1, max?: 1 } })", optional: true },
    },
    run(context, args) {
      const name = requireName(args.timeline, "timeline");
      edit(context, args, (raw) => {
        const timelines = isObject(raw.timelines) ? raw.timelines : (raw.timelines = {});
        if (name in timelines) throw new CommandError(`There is already a timeline named "${name}"`);
        const tl: JsonObject = { duration: args.duration ?? 60, tracks: [], cues: [] };
        if (isObject(args.params)) tl.params = args.params;
        timelines[name] = tl;
      });
    },
  },
  {
    name: "timeline.setParams",
    title: "Set timeline params",
    area: "timeline",
    doc: "Sets or clears (when params is null) timeline-local numeric params (e.g. directional action params like dir or side).",
    args: {
      doc: docArg,
      timeline: timelineArg,
      params: { type: "json", doc: "Map of paramName -> { default, min?, max?, doc? } or null to clear" },
    },
    run(context, args) {
      edit(context, args, (raw) => {
        const tl = timelineOf(raw, String(args.timeline));
        if (args.params === null) delete tl.params;
        else if (isObject(args.params)) tl.params = args.params;
        else throw new CommandError("params must be an object or null");
      });
    },
  },
  {
    name: "timeline.remove",
    title: "Remove timeline",
    area: "timeline",
    doc: "Removes a timeline.",
    args: { doc: docArg, timeline: timelineArg },
    run(context, args) {
      edit(context, args, (raw) => {
        timelineOf(raw, String(args.timeline));
        delete (raw.timelines as JsonObject)[String(args.timeline)];
      });
    },
  },
  {
    name: "timeline.setDuration",
    title: "Set duration",
    area: "timeline",
    doc: "Sets how long a timeline runs.",
    args: { doc: docArg, timeline: timelineArg, duration: timeArg },
    run(context, args) {
      edit(context, args, (raw) => {
        timelineOf(raw, String(args.timeline)).duration = args.duration ?? 60;
      });
    },
  },
  {
    name: "track.add",
    title: "Add track",
    area: "timeline",
    doc: "Adds a track for one property of one target with its first key (a track always has a key). Returns its position.",
    args: {
      doc: docArg,
      timeline: timelineArg,
      target: { type: "string", doc: "A host target or node name" },
      prop: { type: "string", doc: "The property, e.g. scale" },
      value: { type: "json", doc: "The first key's value" },
      at: { ...timeArg, optional: true },
    },
    run(context, args) {
      return edit(context, args, (raw) => {
        const timeline = timelineOf(raw, String(args.timeline));
        const tracks = Array.isArray(timeline.tracks) ? timeline.tracks : (timeline.tracks = []);
        tracks.push({ target: String(args.target), prop: String(args.prop), keys: [[args.at ?? 0, args.value ?? null]] });
        return tracks.length - 1;
      });
    },
  },
  {
    name: "track.remove",
    title: "Remove track",
    area: "timeline",
    doc: "Removes a track and its keys.",
    args: { doc: docArg, timeline: timelineArg, track: trackArg },
    run(context, args) {
      edit(context, args, (raw) => {
        trackOf(raw, String(args.timeline), args.track);
        (timelineOf(raw, String(args.timeline)).tracks as Json[]).splice(Number(args.track), 1);
      });
    },
  },
];

const keyCommands: Command[] = [
  {
    name: "key.add",
    title: "Add key",
    area: "timeline",
    doc: "Adds a key to a track; keys stay in time order. The easing applies to the span after the key. Returns the key's position.",
    shortcut: "I",
    args: { doc: docArg, timeline: timelineArg, track: trackArg, at: timeArg, value: { type: "json", doc: "The value at that time" }, easing: { type: "string", doc: "Easing for the span after this key", optional: true } },
    run(context, args) {
      return edit(context, args, (raw) => {
        const keys = keysOf(raw, args);
        const key: Json[] = [args.at ?? 0, args.value ?? null];
        if (args.easing !== undefined) key.push(args.easing);
        keys.push(key);
        sortKeys(keys);
        return keys.indexOf(key);
      });
    },
  },
  {
    name: "key.move",
    title: "Move key",
    area: "timeline",
    doc: "Moves a key to a new time. Returns its new position.",
    args: { doc: docArg, timeline: timelineArg, track: trackArg, key: keyArg, at: timeArg },
    run(context, args) {
      return edit(context, args, (raw) => {
        const key = keyAt(raw, args);
        key[0] = args.at ?? 0;
        const keys = keysOf(raw, args);
        sortKeys(keys);
        return keys.indexOf(key);
      });
    },
  },
  {
    name: "key.setValue",
    title: "Set key value",
    area: "timeline",
    doc: "Changes a key's value.",
    args: { doc: docArg, timeline: timelineArg, track: trackArg, key: keyArg, value: { type: "json", doc: "The new value" } },
    run(context, args) {
      edit(context, args, (raw) => {
        keyAt(raw, args)[1] = args.value ?? null;
      });
    },
  },
  {
    name: "key.setEase",
    title: "Set easing",
    area: "timeline",
    doc: "Sets the easing of the span after a key; an empty string goes back to linear.",
    args: { doc: docArg, timeline: timelineArg, track: trackArg, key: keyArg, easing: { type: "string", doc: "e.g. easeOut, spring(0.6), hold; empty for linear" } },
    run(context, args) {
      edit(context, args, (raw) => {
        const key = keyAt(raw, args);
        if (args.easing === "") key.length = 2;
        else key[2] = String(args.easing);
      });
    },
  },
  {
    name: "key.delete",
    title: "Delete key",
    area: "timeline",
    doc: "Deletes a key.",
    shortcut: "⌫",
    args: { doc: docArg, timeline: timelineArg, track: trackArg, key: keyArg },
    run(context, args) {
      edit(context, args, (raw) => {
        keyAt(raw, args);
        keysOf(raw, args).splice(Number(args.key), 1);
      });
    },
  },
];

const cueCommands: Command[] = [
  {
    name: "cue.add",
    title: "Add cue",
    area: "timeline",
    doc: "Adds a cue: an event the host hears at a time (sounds and haptics hook here).",
    args: { doc: docArg, timeline: timelineArg, at: timeArg, emit: { type: "string", doc: "The event name" }, value: { type: "json", doc: "An optional number or string", optional: true } },
    run(context, args) {
      edit(context, args, (raw) => {
        const cue: JsonObject = { at: args.at ?? 0, emit: String(args.emit) };
        if (args.value !== undefined) cue.value = args.value;
        cuesOf(raw, String(args.timeline)).push(cue);
      });
    },
  },
  {
    name: "cue.move",
    title: "Move cue",
    area: "timeline",
    doc: "Moves a cue to a new time.",
    args: { doc: docArg, timeline: timelineArg, cue: cueArg, at: timeArg },
    run(context, args) {
      edit(context, args, (raw) => {
        const cue = cuesOf(raw, String(args.timeline))[Number(args.cue)];
        if (!isObject(cue)) throw new CommandError(`No cue ${String(args.cue)}`);
        cue.at = args.at ?? 0;
      });
    },
  },
  {
    name: "cue.delete",
    title: "Delete cue",
    area: "timeline",
    doc: "Deletes a cue.",
    args: { doc: docArg, timeline: timelineArg, cue: cueArg },
    run(context, args) {
      edit(context, args, (raw) => {
        const cues = cuesOf(raw, String(args.timeline));
        if (!isObject(cues[Number(args.cue)])) throw new CommandError(`No cue ${String(args.cue)}`);
        cues.splice(Number(args.cue), 1);
      });
    },
  },
];

/** Commands for animation timelines: timelines, tracks, keys and cues. */
export const timelineCommands: Command[] = [...wholeTimelineCommands, ...keyCommands, ...cueCommands];
