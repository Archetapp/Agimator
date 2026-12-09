import { cuesBetween, sampleTimeline, sampleTrack } from "./evaluate.js";
import { drawStrokes } from "./strokes.js";
import { isSensoryCue } from "./player.js";
import { prepareTimeline, type PrepareOptions } from "./prepare.js";
import { bakeParticleKeyframes, createSceneElements, type SceneElements } from "./scene-dom.js";
import type { Cue, Document, Frame, Timeline, Value } from "./types.js";

/** Options for playing a timeline with the Web Animations API. */
export interface WebAnimationsOptions extends PrepareOptions {
  /** Defaults to the viewer's `prefers-reduced-motion` setting. */
  reduceMotion?: boolean;
  /** Samples a second when baking keyframes. Default 120. */
  bakeRate?: number;
  /** Where the file's scene nodes and particles are drawn. Needed when the file has `nodes`. */
  scene?: Element;
}

type CueHandler = (cue: Cue) => void;
type Values = Record<string, Value>;

const TRANSFORM_PROPS = new Set(["translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "rotateX", "rotateY"]);

function num(values: Values, prop: string, fallback: number): number {
  const value = values[prop];
  return typeof value === "number" ? value : fallback;
}

function rgba(value: Value | undefined, alphaScale = 1): string {
  const [r, g, b, a] = (value as number[] | undefined) ?? [0, 0, 0, 1];
  return `rgba(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)}, ${a! * alphaScale})`;
}

/**
 * The animated transform as a CSS list, `T · Rz · Ry · Rx · S`, always with
 * every function so browsers interpolate each one instead of falling back
 * to matrices (which would lose whole turns).
 */
export function cssTransform(values: Values): string {
  const scale = num(values, "scale", 1);
  return [
    `translate(${num(values, "translateX", 0)}px, ${num(values, "translateY", 0)}px)`,
    `rotateZ(${num(values, "rotate", 0)}rad)`,
    `rotateY(${num(values, "rotateY", 0)}rad)`,
    `rotateX(${num(values, "rotateX", 0)}rad)`,
    `scale(${scale * num(values, "scaleX", 1)}, ${scale * num(values, "scaleY", 1)})`,
  ].join(" ");
}

function otherStyles(values: Values, props: Set<string>, restOpacity: number): Keyframe {
  const frame: Keyframe = {};
  if (props.has("opacity")) frame.opacity = restOpacity * num(values, "opacity", 1);
  if (props.has("anchorX") || props.has("anchorY")) {
    frame.transformOrigin = `${num(values, "anchorX", 0.5) * 100}% ${num(values, "anchorY", 0.5) * 100}%`;
  }
  if (props.has("cornerRadius")) frame.borderRadius = `${num(values, "cornerRadius", 0)}px`;
  if (props.has("borderWidth")) frame.borderWidth = `${num(values, "borderWidth", 0)}px`;
  if (props.has("backgroundColor")) frame.backgroundColor = rgba(values.backgroundColor);
  if (props.has("borderColor")) frame.borderColor = rgba(values.borderColor);
  if (props.has("shadowColor") || props.has("shadowOpacity") || props.has("shadowRadius")) {
    frame.boxShadow = `0 0 ${num(values, "shadowRadius", 0)}px ${rgba(values.shadowColor, num(values, "shadowOpacity", 1))}`;
  }
  if (props.has("zIndex")) frame.zIndex = String(Math.round(num(values, "zIndex", 0)));
  return frame;
}

/** The keyframes one target needs: an additive transform list, and the other properties. */
export function bakeKeyframes(
  timeline: Timeline,
  target: string,
  restOpacity = 1,
  bakeRate = 120,
): { transform: Keyframe[] | null; other: Keyframe[] | null } {
  const props = new Set(timeline.tracks.filter((track) => track.target === target).map((track) => track.prop));
  if (props.size === 0) return { transform: null, other: null };
  const count = Math.max(Math.ceil((timeline.duration / timeline.fps) * bakeRate), 1);
  const samples = Array.from({ length: count + 1 }, (_, index) => {
    const offset = index / count;
    return { offset, values: sampleTimeline(timeline, offset * timeline.duration)[target] ?? {} };
  });
  const hasTransform = [...props].some((prop) => TRANSFORM_PROPS.has(prop));
  const hasOther = [...props].some((prop) => !TRANSFORM_PROPS.has(prop) && !prop.startsWith("x-") && prop !== "strokes");
  return {
    transform: hasTransform ? samples.map(({ offset, values }) => ({ offset, transform: cssTransform(values) })) : null,
    other: hasOther ? samples.map(({ offset, values }) => ({ offset, ...otherStyles(values, props, restOpacity) })) : null,
  };
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Plays one timeline on DOM elements with the Web Animations API. Each
 * target's values are baked into keyframes, so the browser runs them on the
 * compositor with the spec's exact math, springs included. Transforms
 * compose onto the element's own transform (`composite: "add"`), opacity
 * multiplies its own, other properties replace. Cues fire from the
 * animations' clock on the main thread.
 */
export class WebAnimationsPlayer<CueName extends string = string> {
  readonly timeline: Timeline;
  private readonly handlers = new Map<string, CueHandler[]>();
  private readonly endHandlers: Array<() => void> = [];
  private readonly reduceMotion: boolean;
  private animations: Animation[] = [];
  private scene: SceneElements | null = null;
  private particleAnimations: Animation[] = [];
  private delayMs = 0;
  private startedAt = 0;
  private lastFrame = -1;
  private frameRequest = 0;
  private playing = false;

  constructor(
    doc: Document,
    timelineName: string,
    private readonly targets: Record<string, Element>,
    private readonly options: WebAnimationsOptions = {},
  ) {
    this.reduceMotion = options.reduceMotion ?? prefersReducedMotion();
    const policy = doc.reduceMotion;
    const name = this.reduceMotion && typeof policy === "object" ? policy.timeline : timelineName;
    this.timeline = prepareTimeline(doc, name, options);
  }

  /** The playhead, in frames. */
  get frame(): number {
    return Math.max(this.lastFrame, 0);
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Calls `handler` for every cue named `emit`, or every cue for `"*"`. Returns an unsubscribe function. */
  on(emit: CueName | "*", handler: CueHandler): () => void {
    const list = this.handlers.get(emit) ?? [];
    list.push(handler);
    this.handlers.set(emit, list);
    return () => list.splice(list.indexOf(handler) >>> 0, 1);
  }

  /** Calls `handler` when the timeline finishes, or right away when Reduce Motion skips it. */
  onEnd(handler: () => void): void {
    this.endHandlers.push(handler);
  }

  /** Plays from the start after `delay` seconds. During the delay the targets show frame 0. */
  play(options: { delay?: number } = {}): void {
    this.stop();
    if (this.reduceMotion && typeof this.timeline.reduceMotion === "string") {
      if (this.timeline.reduceMotion === "skipToEnd") {
        this.holdFinal();
        this.lastFrame = this.timeline.duration;
        for (const cue of cuesBetween(this.timeline, -1, this.timeline.duration)) {
          if (!isSensoryCue(cue.emit)) this.emit(cue);
        }
      }
      for (const handler of this.endHandlers) handler();
      return;
    }
    this.delayMs = (options.delay ?? 0) * 1000;
    this.startedAt = performance.now();
    this.lastFrame = -1;
    this.playing = true;
    this.animations = this.install(this.delayMs);
    this.frameRequest = requestAnimationFrame(() => this.tick());
  }

  /** Shows `frame` and pauses, without firing cues. `resume()` continues from there. */
  seek(frame: number): void {
    cancelAnimationFrame(this.frameRequest);
    this.playing = false;
    if (this.animations.length === 0) this.animations = this.install(0);
    this.delayMs = 0;
    const clamped = Math.min(Math.max(frame, 0), this.timeline.duration);
    for (const animation of this.animations) {
      animation.pause();
      animation.currentTime = (clamped / this.timeline.fps) * 1000;
    }
    this.lastFrame = clamped === 0 ? -1 : clamped;
    this.drawStrokes(clamped);
  }

  private drawStrokes(frame: number): void {
    const targets = this.scene ? { ...this.targets, ...this.scene.nodes } : this.targets;
    for (const track of this.timeline.tracks) {
      if (track.prop !== "strokes") continue;
      const element = targets[track.target];
      if (element) drawStrokes(element, sampleTrack(track, frame, this.timeline.fps));
    }
  }

  /** Continues after `seek()`. */
  resume(): void {
    if (this.playing || this.lastFrame >= this.timeline.duration) return;
    this.startedAt = performance.now() - (this.frame / this.timeline.fps) * 1000;
    this.delayMs = 0;
    for (const animation of this.animations) animation.play();
    this.playing = true;
    this.frameRequest = requestAnimationFrame(() => this.tick());
  }

  /** Stops cues, cancels the animations and removes the scene, putting the targets back at rest. */
  stop(): void {
    cancelAnimationFrame(this.frameRequest);
    this.playing = false;
    for (const animation of this.animations) animation.cancel();
    this.animations = [];
    this.particleAnimations = [];
    this.scene?.remove();
    this.scene = null;
  }

  private allTargets(): Record<string, Element> {
    if (this.timeline.nodes.length === 0 && this.timeline.particles.length === 0) return this.targets;
    if (!this.options.scene) throw new Error(`${this.timeline.animation} draws a scene; pass options.scene`);
    this.scene ??= createSceneElements(this.timeline, this.options.scene);
    return { ...this.targets, ...this.scene.nodes };
  }

  private install(delayMs: number): Animation[] {
    const duration = (this.timeline.duration / this.timeline.fps) * 1000;
    const animations: Animation[] = [];
    const targets = this.allTargets();
    this.scene?.particles.forEach((element, index) => {
      const keyframes = bakeParticleKeyframes(this.timeline.particles[index]!, this.timeline);
      const animation = element.animate(keyframes, { duration, delay: delayMs, fill: "both", easing: "linear" });
      this.particleAnimations.push(animation);
      animations.push(animation);
    });
    for (const [name, element] of Object.entries(targets)) {
      const restOpacity = Number(getComputedStyle(element).opacity) || 1;
      const { transform, other } = bakeKeyframes(this.timeline, name, restOpacity, this.options.bakeRate);
      const timing: KeyframeAnimationOptions = { duration, delay: delayMs, fill: "both", easing: "linear" };
      if (transform) animations.push(element.animate(transform, { ...timing, composite: "add" }));
      if (other) animations.push(element.animate(other, timing));
    }
    return animations;
  }

  private holdFinal(): void {
    this.allTargets();
    this.drawStrokes(this.timeline.duration);
    const last = sampleTimeline(this.timeline, this.timeline.duration);
    for (const [name, element] of Object.entries(this.allTargets())) {
      const values = last[name];
      if (!values) continue;
      const props = new Set(Object.keys(values));
      const restOpacity = Number(getComputedStyle(element).opacity) || 1;
      if ([...props].some((prop) => TRANSFORM_PROPS.has(prop))) {
        this.animations.push(element.animate([{ transform: cssTransform(values) }], { duration: 0, fill: "forwards", composite: "add" }));
      }
      const other = otherStyles(values, props, restOpacity);
      if (Object.keys(other).length > 0) this.animations.push(element.animate([other], { duration: 0, fill: "forwards" }));
    }
  }

  /** Frames since the start, from the animations' own clock, or from the page clock when only strokes play. */
  private currentFrame(): number {
    const clock = this.animations[0];
    const time = clock ? clock.currentTime : performance.now() - this.startedAt;
    const elapsed = typeof time === "number" ? time - this.delayMs : -1;
    return Math.min((elapsed / 1000) * this.timeline.fps, this.timeline.duration);
  }

  private tick(): void {
    if (!this.playing) return;
    const frame = this.currentFrame();
    if (frame >= 0) {
      this.drawStrokes(frame);
      const due = cuesBetween(this.timeline, this.lastFrame, frame);
      this.lastFrame = frame;
      for (const cue of due) this.emit(cue);
    }
    if (frame >= this.timeline.duration) {
      this.playing = false;
      this.removeParticles();
      for (const handler of this.endHandlers) handler();
      return;
    }
    this.frameRequest = requestAnimationFrame(() => this.tick());
  }

  private removeParticles(): void {
    for (const animation of this.particleAnimations) animation.cancel();
    this.animations = this.animations.filter((animation) => !this.particleAnimations.includes(animation));
    this.particleAnimations = [];
    if (this.scene) {
      for (const element of this.scene.particles) element.remove();
      this.scene = { ...this.scene, particles: [] };
    }
  }

  private emit(cue: Cue): void {
    for (const handler of this.handlers.get(cue.emit) ?? []) handler(cue);
    for (const handler of this.handlers.get("*") ?? []) handler(cue);
  }

  /** The values the reference evaluator gives for the current frame, for readouts. */
  sample(): Frame {
    return sampleTimeline(this.timeline, this.frame);
  }
}
