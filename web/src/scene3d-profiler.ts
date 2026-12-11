export const scene3DPhases = [
  "rig solve", "pose apply / node transforms", "skinning", "dynamic meshes",
  "fur groom bake", "fur strands/shells sync", "buffer upload / geometry rebuild", "render submit", "total",
] as const;

export type Scene3DPhase = typeof scene3DPhases[number];

export interface Scene3DFrameSample {
  phases: Partial<Record<Scene3DPhase, number>>;
  counters: Record<string, number>;
}

/** One producer. Timings use milliseconds and exclude nested phases. Total is wall time. */
export class Scene3DFrameProfiler {
  private ring: Scene3DFrameSample[] = [];
  private cursor = 0;
  private frame?: Scene3DFrameSample;
  private stack: Array<{ phase: Scene3DPhase; start: number }> = [];
  private start = 0;

  constructor(private readonly capacity = 120, private readonly clock = () => performance.now()) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Profiler capacity must be positive");
  }

  beginFrame(): void {
    this.frame = { phases: {}, counters: {} };
    this.stack.length = 0;
    this.start = this.clock();
  }

  begin(phase: Scene3DPhase): void {
    if (!this.frame) return;
    const now = this.clock();
    this.accrue(now);
    this.stack.push({ phase, start: now });
  }

  end(): void {
    if (!this.frame || !this.stack.length) return;
    const now = this.clock();
    this.accrue(now);
    this.stack.pop();
    const parent = this.stack.at(-1);
    if (parent) parent.start = now;
  }

  private accrue(now: number): void {
    const span = this.stack.at(-1);
    if (!span) return;
    const phases = this.frame!.phases;
    phases[span.phase] = (phases[span.phase] ?? 0) + now - span.start;
  }

  count(name: string, amount = 1): void {
    if (!this.frame) return;
    const counters = this.frame.counters;
    counters[name] = (counters[name] ?? 0) + amount;
  }

  endFrame(): void {
    if (!this.frame) return;
    this.frame.phases.total = this.clock() - this.start;
    this.ring[this.cursor] = this.frame;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.frame = undefined;
  }

  samples(): Scene3DFrameSample[] {
    return [...this.ring.slice(this.cursor), ...this.ring.slice(0, this.cursor)]
      .map(({ phases, counters }) => ({ phases: { ...phases }, counters: { ...counters } }));
  }
}
