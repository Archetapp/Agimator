import { sampleTrack, isSensoryCue, type Cue, type Timeline, type Track, type Value } from "../web/src/index.js";

const SVG = "http://www.w3.org/2000/svg";
const WIDTH = 200;
const HEIGHT = 34;
const PAD = 4;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function components(value: Value): number[] {
  if (typeof value === "number") return [value];
  return (value as Array<number | number[]>).flatMap((part) => (typeof part === "number" ? [part] : [part.length / 3]));
}

/** Short text for a value: two decimals, or the parts of a point or color. */
export function describe(value: Value | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "number") return value.toFixed(2);
  if (value.length > 0 && Array.isArray(value[0])) return `${value.length} stroke(s)`;
  return (value as number[]).map((part) => part.toFixed(2)).join(", ");
}

interface TrackRow {
  track: Track;
  playhead: SVGLineElement;
  readout: HTMLElement;
}

/** A row per track: its curve across the timeline, its keys, a playhead and the live value. */
export class TrackPanel {
  private rows: TrackRow[] = [];

  constructor(private readonly root: HTMLElement) {}

  show(timeline: Timeline): void {
    this.root.replaceChildren();
    this.rows = timeline.tracks.map((track) => this.row(track, timeline));
  }

  update(frame: number, timeline: Timeline, values: Record<string, Record<string, Value>>): void {
    const x = PAD + (frame / Math.max(timeline.duration, 1e-9)) * (WIDTH - 2 * PAD);
    for (const row of this.rows) {
      row.playhead.setAttribute("x1", String(x));
      row.playhead.setAttribute("x2", String(x));
      row.readout.textContent = describe(values[row.track.target]?.[row.track.prop]);
    }
  }

  private row(track: Track, timeline: Timeline): TrackRow {
    const container = document.createElement("div");
    container.className = "track";
    const name = document.createElement("div");
    name.className = "track-name";
    name.textContent = `${track.target}.${track.prop}`;
    const graph = svg("svg", { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: "none" });
    const readout = document.createElement("div");
    readout.className = "track-value";

    const steps = 160;
    const samples = Array.from({ length: steps + 1 }, (_, index) => {
      const frame = (index / steps) * timeline.duration;
      return { frame, parts: components(sampleTrack(track, frame, timeline.fps)) };
    });
    const parts = samples[0]!.parts.length;
    const all = samples.flatMap((sample) => sample.parts);
    const low = Math.min(...all);
    const high = Math.max(...all);
    const span = high - low || 1;
    const toX = (frame: number) => PAD + (frame / Math.max(timeline.duration, 1e-9)) * (WIDTH - 2 * PAD);
    const toY = (value: number) => HEIGHT - PAD - ((value - low) / span) * (HEIGHT - 2 * PAD);

    for (let part = 0; part < Math.min(parts, 3); part += 1) {
      const points = samples.map((sample) => `${toX(sample.frame).toFixed(2)},${toY(sample.parts[part]!).toFixed(2)}`);
      graph.append(svg("polyline", { class: "curve", points: points.join(" "), opacity: part === 0 ? 1 : 0.55 }));
    }
    for (const key of track.keys) {
      graph.append(svg("circle", { class: "key", cx: toX(key.frame), cy: toY(components(key.value)[0]!), r: 2.2 }));
    }
    const playhead = svg("line", { class: "playhead", x1: PAD, x2: PAD, y1: 0, y2: HEIGHT });
    graph.append(playhead);

    container.append(name, graph, readout);
    this.root.append(container);
    return { track, playhead, readout };
  }
}

/** The list of fired cues, newest last. */
export class CueLog {
  constructor(private readonly root: HTMLElement) {}

  clear(): void {
    this.root.replaceChildren();
  }

  add(cue: Cue): void {
    const item = document.createElement("li");
    item.textContent = `${cue.frame.toFixed(2).padStart(6)}  ${cue.emit}${cue.value === undefined ? "" : ` (${cue.value})`}`;
    if (isSensoryCue(cue.emit)) item.className = "sensory";
    this.root.append(item);
    this.root.scrollTop = this.root.scrollHeight;
  }
}

/** Tick marks above the scrubber at each cue's frame. */
export function drawCueMarks(root: HTMLElement, timeline: Timeline): void {
  root.replaceChildren();
  for (const cue of timeline.cues) {
    const mark = document.createElement("span");
    mark.style.left = `${(cue.frame / Math.max(timeline.duration, 1e-9)) * 100}%`;
    mark.title = `${cue.emit} @ ${cue.frame}`;
    if (!isSensoryCue(cue.emit)) mark.className = "event";
    root.append(mark);
  }
}
