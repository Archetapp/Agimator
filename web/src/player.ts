import { cuesBetween, sampleTimeline } from "./evaluate.js";
import { prepareTimeline, type PrepareOptions } from "./prepare.js";
import type { Cue, Document, Frame, Timeline } from "./types.js";

/** A source of frame callbacks: `requestAnimationFrame` in browsers, a manual clock in tests. */
export interface Clock {
  now(): number;
  request(callback: () => void): unknown;
  cancel(handle: unknown): void;
}

/** The browser's display-synced clock. */
export const animationFrameClock: Clock = {
  now: () => performance.now(),
  request: (callback) => requestAnimationFrame(() => callback()),
  cancel: (handle) => cancelAnimationFrame(handle as number),
};

/** Options for creating a player. */
export interface PlayerOptions extends PrepareOptions {
  reduceMotion?: boolean;
  speed?: number;
  clock?: Clock;
}

type CueHandler = (cue: Cue) => void;

/** True for cues that only make sense while motion plays, which Reduce Motion drops. */
export function isSensoryCue(emit: string): boolean {
  return emit.startsWith("haptic.") || emit.startsWith("sound.");
}

/**
 * Plays one timeline: samples it on every clock tick, hands the values to
 * `apply`, and fires cues on the frame they're due. Honors the file's
 * Reduce Motion policy.
 */
export class Player {
  readonly timeline: Timeline;
  private readonly handlers = new Map<string, CueHandler[]>();
  private readonly endHandlers: Array<() => void> = [];
  private readonly clock: Clock;
  private handle: unknown;
  private lastFrame = -1;
  private startedAt = 0;
  private startFrame = 0;
  private playing = false;
  private rate: number;

  constructor(
    doc: Document,
    timelineName: string,
    private readonly apply: (frame: Frame, at: number) => void,
    private readonly options: PlayerOptions = {},
  ) {
    const policy = doc.reduceMotion;
    const name = options.reduceMotion && typeof policy === "object" ? policy.timeline : timelineName;
    this.timeline = prepareTimeline(doc, name, options);
    this.clock = options.clock ?? animationFrameClock;
    this.rate = options.speed ?? 1;
  }

  /** Playback rate; 1 is real time. Changing it mid-play keeps the playhead where it is. */
  get speed(): number {
    return this.rate;
  }

  set speed(value: number) {
    if (this.playing && this.clock.now() >= this.startedAt) {
      this.startFrame = this.frame;
      this.startedAt = this.clock.now();
    }
    this.rate = value;
  }

  /** The playhead, in frames. */
  get frame(): number {
    return Math.max(this.lastFrame, 0);
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Calls `handler` for every cue named `emit`, or every cue for `"*"`. Returns an unsubscribe function. */
  on(emit: string, handler: CueHandler): () => void {
    const list = this.handlers.get(emit) ?? [];
    list.push(handler);
    this.handlers.set(emit, list);
    return () => list.splice(list.indexOf(handler) >>> 0, 1);
  }

  /** Calls `handler` once the timeline finishes, or right away when Reduce Motion skips it. */
  onEnd(handler: () => void): void {
    this.endHandlers.push(handler);
  }

  /** Plays from the start, after `delay` seconds. */
  play(options: { delay?: number } = {}): void {
    this.cancel();
    if (this.options.reduceMotion && typeof this.timeline.reduceMotion === "string") {
      this.skip(this.timeline.reduceMotion);
      return;
    }
    this.lastFrame = -1;
    this.startFrame = 0;
    this.playing = true;
    const delayMs = (options.delay ?? 0) * 1000;
    this.startedAt = this.clock.now() + delayMs;
    this.schedule();
  }

  /** Pauses at the current frame. */
  pause(): void {
    this.cancel();
  }

  /** Continues from the current frame. */
  resume(): void {
    if (this.playing || this.lastFrame >= this.timeline.duration) return;
    this.startFrame = this.frame;
    this.startedAt = this.clock.now();
    this.playing = true;
    this.schedule();
  }

  /** Shows `frame` without firing cues. Playing on from here fires cues after `frame`. */
  seek(frame: number): void {
    this.cancel();
    const clamped = Math.min(Math.max(frame, 0), this.timeline.duration);
    this.lastFrame = clamped === 0 ? -1 : clamped;
    this.apply(sampleTimeline(this.timeline, clamped), clamped);
  }

  /** Stops ticking. Values stay where they are. */
  cancel(): void {
    if (this.handle !== undefined) this.clock.cancel(this.handle);
    this.handle = undefined;
    this.playing = false;
  }

  private skip(policy: "skip" | "skipToEnd"): void {
    if (policy === "skipToEnd") {
      this.apply(sampleTimeline(this.timeline, this.timeline.duration), this.timeline.duration);
      for (const cue of cuesBetween(this.timeline, -1, this.timeline.duration)) {
        if (!isSensoryCue(cue.emit)) this.emit(cue);
      }
      this.lastFrame = this.timeline.duration;
    }
    for (const handler of this.endHandlers) handler();
  }

  private schedule(): void {
    this.handle = this.clock.request(() => this.tick());
  }

  private tick(): void {
    this.handle = undefined;
    const elapsed = this.clock.now() - this.startedAt;
    if (elapsed < 0) {
      this.schedule();
      return;
    }
    const frame = Math.min(this.startFrame + (elapsed / 1000) * this.timeline.fps * this.rate, this.timeline.duration);
    this.apply(sampleTimeline(this.timeline, frame), frame);
    const due = cuesBetween(this.timeline, this.lastFrame, frame);
    this.lastFrame = frame;
    for (const cue of due) this.emit(cue);
    if (frame >= this.timeline.duration) {
      this.playing = false;
      for (const handler of this.endHandlers) handler();
      return;
    }
    if (this.playing) this.schedule();
  }

  private emit(cue: Cue): void {
    for (const handler of this.handlers.get(cue.emit) ?? []) handler(cue);
    for (const handler of this.handlers.get("*") ?? []) handler(cue);
  }
}
