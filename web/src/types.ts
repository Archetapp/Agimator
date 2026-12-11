import type { ColorSpaceName, HueMode } from "./color-space.js";
import type { RawComponent } from "./component.js";
import type { RawScene3D } from "./scene3d.js";
import type { Theme } from "./theme.js";

/** A value as written in a file: a number, an expression or token string, or a list of those. */
export type RawValue = number | string | Array<number | string>;

/** A keyframe as written: `[time, value]` or `[time, value, easing]`. */
export type RawKey = [number | string, RawValue] | [number | string, RawValue, string];

/** A track as written in a timeline. */
export interface RawTrack {
  target: string;
  prop: string;
  keys: RawKey[];
  /** How a color track mixes between keys (RFC-11); `srgb` when left out. */
  colorSpace?: ColorSpaceName;
  /** Which way an `oklch` color track turns its hue; `shorter` when left out. */
  hueMode?: HueMode;
  doc?: string;
}

/** A cue as written in a timeline. */
export interface RawCue {
  at: number | string;
  emit: string;
  value?: number | string;
  doc?: string;
}

/** A timeline as written in a file. */
export interface RawTimeline {
  duration: number | string;
  tracks?: RawTrack[];
  cues?: RawCue[];
  /** Optional timeline-local parameters (e.g. `dir`, `side`) with numeric defaults. */
  params?: Record<string, RawParam>;
  doc?: string;
}

/** A host-supplied number declared by the file. */
export interface RawParam {
  default: number;
  min?: number;
  max?: number;
  doc?: string;
}

/** A host view, layer or scene node the file animates. */
export interface RawTarget {
  doc?: string;
}

/** A shape the runtime draws: a rectangle (optionally rounded) or an ellipse. */
export interface RawShape {
  type: "rect" | "ellipse";
  width: number | string;
  height: number | string;
  cornerRadius?: number | string;
  /** A theme token, or for emitter particles a list of tokens used in turn. */
  fill: string | string[];
}

/** A scene node: a shape placed at `x`, `y` (its center) in the scene container. */
export interface RawShapeNode extends RawShape {
  x?: number | string;
  y?: number | string;
  doc?: string;
}

/**
 * Particles the runtime draws. Each particle `i` resolves `let` in order
 * (with `rand(k)` seeded per particle), lives from `start` for `life`
 * seconds, and takes each of `props` as an expression of its age `t`.
 */
export interface RawEmitterNode {
  type: "emitter";
  count: number | string;
  seed: number | string;
  start?: number | string;
  life: number | string;
  let?: Record<string, number | string>;
  shape: RawShape;
  props: Record<string, number | string>;
  doc?: string;
}

/**
 * A box the runtime draws variable-width strokes into, such as lightning.
 * Its `strokes` property holds the drawing; it draws nothing at rest.
 */
export interface RawStrokesNode {
  type: "strokes";
  x?: number | string;
  y?: number | string;
  width: number | string;
  height: number | string;
  fill: string;
  /** Multiplies every stroke's width. Default 1. */
  widthScale?: number | string;
  doc?: string;
}

/** Something the runtime draws in the host's scene container. */
export type RawNode = RawShapeNode | RawEmitterNode | RawStrokesNode;

/** Timelines played back to back in seeded random order, forever. */
export interface RawSequence {
  random: string[];
  seed: number | string;
  doc?: string;
}

/** What to do when the viewer has Reduce Motion on. */
export type ReduceMotionPolicy = "skip" | "skipToEnd" | { timeline: string };

/** A whole `.bba.json` document, after structural validation. */
export interface Document {
  $schema?: string;
  bba: 0;
  name: string;
  doc?: string;
  fps: number;
  params: Record<string, RawParam>;
  targets: Record<string, RawTarget>;
  nodes: Record<string, RawNode>;
  timelines: Record<string, RawTimeline>;
  sequences: Record<string, RawSequence>;
  reduceMotion: ReduceMotionPolicy;
  /** One of the app's elements, when the file describes a component. See `spec/components.md`. */
  component?: RawComponent;
  /** Self-contained 3D scene graph, PBR materials, states, constraints, interactions, and flight. See `spec/scene3d.md`. */
  scene3d?: RawScene3D;
  /** The theme `token:` values resolve against, when the document came from a bundle. */
  theme?: Theme;
}

/** How a property's values are stored and interpolated. */
export type ValueKind = "scalar" | "color" | "point" | "strokes" | "path";

/** A resolved value: a scalar, path string, or the components of a color (RGBA, 0 to 1) or point. */
export type Value = number | string | number[] | number[][];

/** A straight-alpha sRGB color with components from 0 to 1. */
export type RGBA = [number, number, number, number];

/** Turns a theme token path such as `shared.text.primary` into a color. */
export type ColorResolver = (token: string) => RGBA;

/** An easing curve applied to one keyframe segment. */
export interface Easing {
  readonly name: string;
  readonly isHold: boolean;
  /** Maps linear progress `p` (0 to 1) to eased progress, given the segment's length in seconds. */
  progress(p: number, segmentSeconds: number): number;
}

/** A keyframe with its time, value and easing resolved. */
export interface Key {
  frame: number;
  value: Value;
  easing: Easing;
}

/** A track ready to sample. */
export interface Track {
  target: string;
  prop: string;
  kind: ValueKind;
  keys: Key[];
  colorSpace?: ColorSpaceName;
  hueMode?: HueMode;
}

/** A cue ready to fire. */
export interface Cue {
  frame: number;
  emit: string;
  value?: number;
  order: number;
}

/** A shape with its size and color resolved. */
export interface Shape {
  type: "rect" | "ellipse" | "strokes";
  width: number;
  height: number;
  cornerRadius: number;
  fill: RGBA;
  /** Strokes nodes only: multiplies every stroke's width. */
  widthScale: number;
}

/** A scene shape node, resolved. */
export interface SceneNode {
  name: string;
  x: number;
  y: number;
  shape: Shape;
}

/** One particle of an emitter, resolved except for its age-dependent props. */
export interface Particle {
  emitter: string;
  index: number;
  /** Seconds after the timeline starts. */
  start: number;
  life: number;
  shape: Shape;
  /** The particle's `let` values plus params, `i` and `seed`. */
  scope: Record<string, number>;
  props: Array<{ prop: string; expression: import("./expr.js").Node }>;
}

/** A timeline with every expression evaluated for one set of params. */
export interface Timeline {
  animation: string;
  name: string;
  fps: number;
  duration: number;
  tracks: Track[];
  cues: Cue[];
  nodes: SceneNode[];
  particles: Particle[];
  reduceMotion: ReduceMotionPolicy;
}

/** Property values at one moment, by target then property. */
export type Frame = Record<string, Record<string, Value>>;

/** A problem found while loading a document, with the JSON path it came from. */
export interface Issue {
  path: string;
  message: string;
}
