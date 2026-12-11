import { current, update } from "./store.js";

/** Something the transport plays: an animation's stage, a 3D transition/action, or a component timeline. */
export interface Playable {
  readonly frame: number;
  readonly duration?: number;
  readonly fps?: number;
  /** When true, loops automatically even if the user's global Loop toggle is off. */
  readonly loop?: boolean;
  play(from: number, onEnd: () => void): void;
  pause(): void;
  show(frame: number): void;
}

let active: Playable | null = null;
let rafId = 0;

/** Makes `playable` the one the play button and Space drive; pass null when it goes away. */
export function setActivePlayable(playable: Playable | null, owner?: Playable): void {
  if (playable === null && owner && active !== owner) return;
  const changed = playable !== active;
  if (changed && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
  active = playable;
  if (playable && changed) {
    const state = current();
    if (state.playing) {
      startPlayback(state.frame);
    } else {
      const clamped = typeof playable.duration === "number" ? Math.max(0, Math.min(state.frame, playable.duration)) : state.frame;
      update({ frame: clamped });
    }
  }
}

/** Current active playable's duration and fps, if any. */
export function activeDuration(): { duration: number; fps: number } | null {
  if (!active) return null;
  return { duration: active.duration ?? 60, fps: active.fps ?? 60 };
}

/** Seeks the active playable directly to a frame and pauses playback. */
export function seekFrame(frame: number): void {
  const state = current();
  if (state.playing) {
    active?.pause();
    cancelAnimationFrame(rafId);
  }
  const duration = active?.duration ?? Infinity;
  const clamped = Math.max(0, Math.min(duration, frame));
  update({ playing: false, frame: clamped });
  active?.show(clamped);
}

/** Steps forward or backward by `delta` frames. */
export function stepFrame(delta: number): void {
  const state = current();
  const duration = active?.duration ?? 60;
  const next = Math.max(0, Math.min(duration, Math.round(state.frame) + delta));
  seekFrame(next);
}

/** Replays from frame 0. */
export function replay(): void {
  if (!active) return;
  active.pause();
  cancelAnimationFrame(rafId);
  update({ frame: 0, playing: false });
  active.show(0);
  startPlayback(0);
}

function startPlayback(fromFrame: number): void {
  const playable = active;
  if (!playable) return;
  cancelAnimationFrame(rafId);
  const duration = playable.duration;
  const fps = playable.fps ?? 60;

  // Drive frame stepping smoothly with speed + loop support when duration is known,
  // or fall back to playable.play for custom players without duration.
  if (typeof duration === "number" && duration > 0) {
    const startFrame = fromFrame >= duration - 0.05 ? 0 : Math.max(0, fromFrame);
    let currentFrame = startFrame;
    let lastTime = performance.now();
    update({ playing: true, frame: currentFrame });
    playable.show(currentFrame);

    const tick = (now: number) => {
      if (active !== playable || !current().playing) return;
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      const speed = current().playbackSpeed || 1;
      currentFrame += dt * fps * speed;
      if (currentFrame >= duration) {
        if (current().loop || playable.loop) {
          currentFrame = currentFrame % duration;
        } else {
          currentFrame = duration;
          playable.show(currentFrame);
          update({ frame: currentFrame, playing: false });
          return;
        }
      }
      playable.show(currentFrame);
      update({ frame: currentFrame });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return;
  }

  update({ playing: true });
  playable.play(fromFrame, () => {
    if (current().loop && active === playable) {
      startPlayback(0);
    } else {
      update({ playing: false });
    }
  });
  const follow = () => {
    if (active !== playable || !current().playing) return;
    update({ frame: playable.frame });
    rafId = requestAnimationFrame(follow);
  };
  rafId = requestAnimationFrame(follow);
}

/** Stops active transport playback synchronously without toggling it back on. */
export function stopPlayback(): void {
  if (active) active.pause();
  if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
  if (current().playing) update({ playing: false });
}

/** Plays or pauses what is open from the playhead. */
export function togglePlay(): void {
  const state = current();
  if (!active) return;
  if (state.playing) {
    active.pause();
    cancelAnimationFrame(rafId);
    update({ playing: false });
    return;
  }
  startPlayback(state.frame);
}
