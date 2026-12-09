import { evaluateExpression } from "./expr.js";
import { randomAt } from "./random.js";
import { sequencePick } from "./strokes.js";
import type { Cue, Document } from "./types.js";
import { WebAnimationsPlayer, type WebAnimationsOptions } from "./waapi.js";

/** The `index`-th timeline a sequence plays, given the previous pick. */
export function sequenceTimeline(doc: Document, sequence: string, seed: number, index: number, previous: number | null): number {
  const timelines = doc.sequences[sequence]?.random ?? [];
  return sequencePick(randomAt, seed, index, timelines.length, previous);
}

/** Resolves a sequence's seed expression for `params`. */
export function sequenceSeed(doc: Document, sequence: string, params: Record<string, number> = {}): number {
  const raw = doc.sequences[sequence];
  if (!raw) throw new Error(`${doc.name} has no sequence named "${sequence}"`);
  const scope: Record<string, number> = { unit: 1 };
  for (const [name, param] of Object.entries(doc.params)) scope[name] = param.default;
  Object.assign(scope, params);
  return typeof raw.seed === "number" ? raw.seed : evaluateExpression(raw.seed, scope);
}

/**
 * Plays a sequence's timelines back to back, forever, in seeded random
 * order (`sequencePick`), each with a fresh `WebAnimationsPlayer` on the
 * same targets and scene. Under Reduce Motion with a `skip` policy nothing
 * plays.
 */
export class WebSequencePlayer {
  private player: WebAnimationsPlayer | null = null;
  private readonly handlers: Array<[string, (cue: Cue) => void]> = [];
  private readonly seed: number;
  private index = 0;
  private previous: number | null = null;
  private stopped = true;

  constructor(
    private readonly doc: Document,
    private readonly sequence: string,
    private readonly targets: Record<string, Element>,
    private readonly options: WebAnimationsOptions = {},
  ) {
    this.seed = sequenceSeed(doc, sequence, options.params);
  }

  /** The timeline on screen, if any. */
  get current(): string | null {
    return this.player?.timeline.name ?? null;
  }

  /** Calls `handler` for cues named `emit` (or `"*"`) from every timeline played. */
  on(emit: string, handler: (cue: Cue) => void): void {
    this.handlers.push([emit, handler]);
    this.player?.on(emit, handler);
  }

  play(): void {
    this.stop();
    this.stopped = false;
    this.index = 0;
    this.previous = null;
    this.next();
  }

  stop(): void {
    this.stopped = true;
    this.player?.stop();
    this.player = null;
  }

  private next(): void {
    if (this.stopped) return;
    const timelines = this.doc.sequences[this.sequence]!.random;
    const pick = sequenceTimeline(this.doc, this.sequence, this.seed, this.index, this.previous);
    this.index += 1;
    this.previous = pick;
    this.player?.stop();
    const player = new WebAnimationsPlayer(this.doc, timelines[pick]!, this.targets, this.options);
    for (const [emit, handler] of this.handlers) player.on(emit, handler);
    this.player = player;
    let ended = false;
    player.onEnd(() => {
      if (ended) return;
      ended = true;
      if (this.options.reduceMotion ?? window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      this.next();
    });
    player.play();
  }
}
