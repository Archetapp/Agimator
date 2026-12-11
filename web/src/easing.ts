import type { Easing } from "./types.js";

/** An easing string that could not be read. */
export class EasingError extends Error {}

const NAMED_CUBICS: Record<string, [number, number, number, number]> = {
  ease: [0.25, 0.1, 0.25, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
  quadIn: [1 / 3, 0, 2 / 3, 1 / 3],
  quadOut: [1 / 3, 2 / 3, 2 / 3, 1],
};

/** Straight-line progress. */
export const linear: Easing = { name: "linear", isHold: false, progress: (p) => p };

/** Keeps the segment's start value until the next key. */
export const hold: Easing = { name: "hold", isHold: true, progress: () => 0 };

/**
 * A cubic Bézier timing curve from (0,0) to (1,1), solved for x with up to
 * eight Newton-Raphson steps, then bisection, to within 1e-7.
 */
export function cubic(x1: number, y1: number, x2: number, y2: number, name?: string): Easing {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const curveX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const curveY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;

  const solveX = (x: number): number => {
    let t = x;
    for (let step = 0; step < 8; step += 1) {
      const error = curveX(t) - x;
      if (Math.abs(error) < 1e-7) return t;
      const slope = slopeX(t);
      if (Math.abs(slope) < 1e-6) break;
      t -= error / slope;
    }
    let low = 0;
    let high = 1;
    t = x;
    while (low < high) {
      const value = curveX(t);
      if (Math.abs(value - x) < 1e-7) return t;
      if (x > value) low = t;
      else high = t;
      t = (high - low) / 2 + low;
      if (high - low < 1e-12) break;
    }
    return t;
  };

  return {
    name: name ?? `cubic(${x1},${y1},${x2},${y2})`,
    isHold: false,
    progress: (p) => (p <= 0 ? 0 : p >= 1 ? 1 : curveY(solveX(p))),
  };
}

/**
 * The UIKit-style spring the web's `springEasing` already uses: a damped
 * oscillator whose envelope reaches about 1% (e^-4.6) at the segment's end.
 * `damping` is clamped to `[0.001, 0.999]`; `velocity` is in segment lengths
 * per second, like `initialSpringVelocity`. Lands exactly on 1 at the end.
 */
export function spring(damping: number, velocity = 0): Easing {
  const zeta = Math.min(Math.max(damping, 0.001), 0.999);
  return {
    name: `spring(${damping},${velocity})`,
    isHold: false,
    progress: (p, segmentSeconds) => {
      if (p <= 0) return 0;
      if (p >= 1 || segmentSeconds <= 0) return 1;
      const omega = 4.6 / (zeta * segmentSeconds);
      const omegaD = omega * Math.sqrt(1 - zeta * zeta);
      const t = p * segmentSeconds;
      const envelope = Math.exp(-zeta * omega * t);
      return 1 - envelope * (Math.cos(omegaD * t) + ((zeta * omega - velocity) / omegaD) * Math.sin(omegaD * t));
    },
  };
}

/**
 * The SwiftUI-style spring: natural period `response` seconds and damping
 * ratio `dampingFraction`, in real time rather than stretched to the segment.
 * Lands exactly on 1 at the segment's end, so the segment should be at least
 * as long as the spring takes to settle.
 */
export function springResponse(response: number, dampingFraction: number): Easing {
  return springWithVelocity(response, dampingFraction, 0, `springResponse(${response},${dampingFraction})`);
}

function springWithVelocity(response: number, dampingFraction: number, velocity: number, name: string): Easing {
  const omega = (2 * Math.PI) / response;
  const zeta = dampingFraction;
  const solve = (t: number): number => {
    if (zeta < 1) {
      const omegaD = omega * Math.sqrt(1 - zeta * zeta);
      const envelope = Math.exp(-zeta * omega * t);
      return 1 - envelope * (Math.cos(omegaD * t) + ((zeta * omega - velocity) / omegaD) * Math.sin(omegaD * t));
    }
    if (zeta === 1) return 1 - Math.exp(-omega * t) * (1 + (omega - velocity) * t);
    // Overdamped (zeta > 1): factored decaying exponentials prevent cosh/sinh overflow for large t.
    const omegaD = omega * Math.sqrt(zeta * zeta - 1);
    const r1 = -zeta * omega + omegaD;
    const r2 = -zeta * omega - omegaD;
    const c1 = (r2 + velocity) / (r2 - r1);
    const c2 = 1 - c1;
    return 1 - (c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t));
  };
  return {
    name,
    isHold: false,
    progress: (p, segmentSeconds) => {
      if (p <= 0) return 0;
      if (p >= 1) return 1;
      return solve(p * segmentSeconds);
    },
  };
}

/**
 * SwiftUI iOS 17+ perceptual spring: `duration` in seconds (`> 0`), `bounce`
 * in `[-1, 1)` (`0` = critically damped, `> 0` = bouncy, `< 0` = overdamped),
 * and optional initial `velocity` in segment lengths per second.
 */
export function springBounce(duration: number, bounce: number, velocity = 0): Easing {
  const zeta = 1 - bounce;
  return springWithVelocity(duration, zeta, velocity, velocity === 0 ? `springBounce(${duration},${bounce})` : `springBounce(${duration},${bounce},${velocity})`);
}

export type StepPosition = "end" | "start";

/**
 * Discrete stepped easing ("on twos/fours" cadence): quantizes progress into
 * `count` uniform steps. `position = "end"` (default) holds each step until
 * the boundary; `position = "start"` jumps at the start of each step.
 */
export function steps(count: number, position: StepPosition = "end"): Easing {
  return {
    name: position === "end" ? `steps(${count})` : `steps(${count},${position})`,
    isHold: false,
    progress: (p) => {
      if (p <= 0) return 0;
      if (p >= 1) return 1;
      const bucket = Math.floor(p * count);
      return position === "start" ? Math.min(1, (bucket + 1) / count) : bucket / count;
    },
  };
}

function parseArguments(text: string, source: string): number[] {
  if (text.trim() === "") return [];
  return text.split(",").map((part) => {
    const value = Number(part.trim());
    if (part.trim() === "" || !Number.isFinite(value)) throw new EasingError(`"${source}" has a bad argument "${part.trim()}"`);
    return value;
  });
}

function requireCount(args: number[], allowed: number[], source: string): void {
  if (!allowed.includes(args.length)) {
    throw new EasingError(`"${source}" needs ${allowed.join(" or ")} argument(s), got ${args.length}`);
  }
}

/** Reads an easing string such as `easeOut`, `cubic(.55,0,.9,.6)` or `spring(0.68, 0.4)`. */
export function parseEasing(source: string | undefined): Easing {
  if (source === undefined || source === "linear") return linear;
  if (source === "hold") return hold;
  const named = NAMED_CUBICS[source];
  if (named) return cubic(...named, source);
  const call = /^([A-Za-z]+)\((.*)\)$/.exec(source.replace(/\s+/g, ""));
  if (!call) throw new EasingError(`Unknown easing "${source}"`);
  const [, fn, body] = call;
  if (fn === "steps") {
    const rawParts = body!.trim() === "" ? [] : body!.split(",").map((part) => part.trim());
    if (rawParts.length < 1 || rawParts.length > 2) {
      throw new EasingError(`"${source}" needs 1 or 2 argument(s), got ${rawParts.length}`);
    }
    const count = Number(rawParts[0]);
    if (!Number.isFinite(count) || count < 1 || Math.floor(count) !== count) {
      throw new EasingError(`"${source}": step count must be a positive integer`);
    }
    let position: StepPosition = "end";
    if (rawParts.length === 2) {
      const pos = rawParts[1]!.replace(/^["']|["']$/g, "");
      if (pos !== "end" && pos !== "start") {
        throw new EasingError(`"${source}": step position must be "start" or "end"`);
      }
      position = pos;
    }
    return steps(count, position);
  }
  const args = parseArguments(body!, source);
  switch (fn) {
    case "cubic": {
      requireCount(args, [4], source);
      const [x1, y1, x2, y2] = args as [number, number, number, number];
      if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) throw new EasingError(`"${source}": x1 and x2 must be between 0 and 1`);
      return cubic(x1, y1, x2, y2, source);
    }
    case "spring": {
      requireCount(args, [1, 2], source);
      if (args[0]! <= 0) throw new EasingError(`"${source}": damping must be above 0`);
      return spring(args[0]!, args[1] ?? 0);
    }
    case "springResponse": {
      requireCount(args, [2], source);
      if (args[0]! <= 0 || args[1]! <= 0) throw new EasingError(`"${source}": response and dampingFraction must be above 0`);
      return springResponse(args[0]!, args[1]!);
    }
    case "springBounce": {
      requireCount(args, [2, 3], source);
      if (args[0]! <= 0) throw new EasingError(`"${source}": duration must be above 0`);
      if (args[1]! < -1 || args[1]! >= 1) throw new EasingError(`"${source}": bounce must be in [-1, 1)`);
      return springBounce(args[0]!, args[1]!, args[2] ?? 0);
    }
    default:
      throw new EasingError(`Unknown easing "${fn}"`);
  }
}
