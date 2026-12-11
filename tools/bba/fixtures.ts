import {
  cuesBetween,
  prepareTimeline,
  sampleParticle,
  sampleTimeline,
  sequenceSeed,
  sequenceTimeline,
  type Document,
  type RGBA,
  type Shape,
  type Timeline,
} from "../../web/src/index.js";

/** The inputs a fixture's expected file carries, which regeneration keeps. */
export interface FixtureHeader {
  params?: Record<string, number>;
  tokens?: Record<string, RGBA>;
}

/** A resolved shape, as expected files store it. */
export interface ExpectedShape {
  widthScale?: number;
  type: string;
  width: number;
  height: number;
  cornerRadius: number;
  fill: number[];
}

/** Expected values for one timeline. */
export interface ExpectedTimeline {
  samples: Array<{ frame: number; values: Record<string, number | number[]> }>;
  cues: Array<[number, string] | [number, string, number]>;
  nodes?: Array<{ name: string; x: number; y: number; shape: ExpectedShape }>;
  particles?: Array<{
    emitter: string;
    i: number;
    start: number;
    life: number;
    shape: ExpectedShape;
    samples: Array<{ frame: number; values: Record<string, number> | null }>;
  }>;
}

/** A fixture's expected file. */
export interface ExpectedFile extends FixtureHeader {
  timelines: Record<string, ExpectedTimeline>;
  /** The first 12 timelines each sequence plays. */
  sequences?: Record<string, string[]>;
}

/** Rounds to 6 decimal places, the precision expected files store. */
export function round(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

type Nested = number | Nested[];

/** Rounds every number in a value, however deeply nested. */
export function roundDeep(value: Nested): Nested {
  return typeof value === "number" ? round(value) : value.map(roundDeep);
}

/** A color resolver that reads the fixture's token table and fails on unknown tokens. */
export function tokenResolver(tokens: Record<string, RGBA> = {}): (token: string) => RGBA {
  return (token) => {
    const color = tokens[token];
    if (!color) throw new Error(`Fixture has no color for token "${token}"`);
    return color;
  };
}

/** The frames a fixture samples: just before the start, every whole frame, a quarter past each key, and just after the end. */
export function sampleFrames(duration: number, keyFrames: number[]): number[] {
  const frames = new Set<number>([-5, duration + 5]);
  for (let frame = 0; frame <= Math.ceil(duration); frame += 1) frames.add(frame);
  for (const frame of keyFrames) if (frame + 0.25 < duration) frames.add(frame + 0.25);
  return [...frames].sort((a, b) => a - b);
}

function expectedShape(shape: Shape): ExpectedShape {
  return {
    type: shape.type,
    width: round(shape.width),
    height: round(shape.height),
    cornerRadius: round(shape.cornerRadius),
    fill: shape.fill.map(round),
    ...(shape.type === "strokes" ? { widthScale: round(shape.widthScale) } : {}),
  };
}

/** Every particle's start, life, shape and props at the frames around its life and every 10 frames. */
function expectedScene(timeline: Timeline): Pick<ExpectedTimeline, "nodes" | "particles"> {
  if (timeline.nodes.length === 0 && timeline.particles.length === 0) return {};
  return {
    nodes: timeline.nodes.map((node) => ({ name: node.name, x: round(node.x), y: round(node.y), shape: expectedShape(node.shape) })),
    particles: timeline.particles.map((particle) => {
      const startFrame = particle.start * timeline.fps;
      const endFrame = (particle.start + particle.life) * timeline.fps;
      const frames = new Set<number>([-1, startFrame - 0.25, startFrame + 0.25, endFrame - 0.25, endFrame + 0.25, timeline.duration]);
      for (let frame = 0; frame <= timeline.duration; frame += 10) frames.add(frame);
      return {
        emitter: particle.emitter,
        i: particle.index,
        start: round(particle.start),
        life: round(particle.life),
        shape: expectedShape(particle.shape),
        samples: [...frames]
          .map(round)
          .sort((a, b) => a - b)
          .map((frame) => {
            const values = sampleParticle(particle, frame / timeline.fps);
            return { frame, values: values && Object.fromEntries(Object.entries(values).map(([prop, value]) => [prop, round(value)])) };
          }),
      };
    }),
  };
}

/** Computes a fixture's expected values with the reference evaluator. */
export function buildExpected(doc: Document, header: FixtureHeader): ExpectedFile {
  const timelines: Record<string, ExpectedTimeline> = {};
  for (const name of Object.keys(doc.timelines)) {
    const timeline = prepareTimeline(doc, name, {
      ...(header.params ? { params: header.params } : {}),
      resolveColor: tokenResolver(header.tokens),
    });
    const keyFrames = timeline.tracks.flatMap((track) => track.keys.map((key) => key.frame));
    const samples = sampleFrames(timeline.duration, keyFrames).map((frame) => {
      const values: Record<string, number | number[]> = {};
      for (const [target, props] of Object.entries(sampleTimeline(timeline, frame))) {
        for (const [prop, value] of Object.entries(props)) {
          values[`${target}.${prop}`] = (typeof value === "string" ? value : roundDeep(value)) as number | number[];
        }
      }
      return { frame, values };
    });
    const cues = cuesBetween(timeline, -1, timeline.duration).map((cue) =>
      cue.value === undefined ? ([cue.frame, cue.emit] as [number, string]) : ([cue.frame, cue.emit, round(cue.value)] as [number, string, number]),
    );
    timelines[name] = { samples, cues, ...expectedScene(timeline) };
  }
  const sequences: Record<string, string[]> = {};
  for (const [name, sequence] of Object.entries(doc.sequences)) {
    const seed = sequenceSeed(doc, name, header.params);
    let previous: number | null = null;
    sequences[name] = Array.from({ length: 12 }, (_, index) => {
      previous = sequenceTimeline(doc, name, seed, index, previous);
      return sequence.random[previous]!;
    });
  }
  return {
    ...(header.params ? { params: header.params } : {}),
    ...(header.tokens ? { tokens: header.tokens } : {}),
    timelines,
    ...(Object.keys(sequences).length > 0 ? { sequences } : {}),
  };
}
