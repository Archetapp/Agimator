import { Player, animationFrameClock, type Clock } from "./player.js";
import type { Document, Frame } from "./types.js";

export interface FlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlightStageOptions {
  timeline?: string;
  target?: string;
  progressProp?: string;
  baseStageSize?: number;
  clock?: Clock;
  reduceMotion?: boolean;
  onUpdate: (state: { centerX: number; centerY: number; scale: number; isFlying: boolean; visible: boolean }) => void;
}

/**
 * Shared-element flight coordinator for the web: flies a single persistent element
 * (such as a live `WebScene3DController` canvas) smoothly between named source and
 * destination slots using any BrainblastAnimator flight timeline.
 */
export class FlightStageController {
  private readonly slots = new Map<string, FlightRect>();
  private player: Player | null = null;
  private currentCenter = { x: 0, y: 0 };
  private currentScale = 1;
  private visible = false;
  private isFlying = false;

  private readonly timelineName: string;
  private readonly targetName: string;
  private readonly progressProp: string;
  private readonly baseStageSize: number;
  private readonly clock: Clock;
  private readonly reduceMotion: boolean;
  private readonly onUpdate: FlightStageOptions["onUpdate"];

  constructor(private readonly document: Document, options: FlightStageOptions) {
    const cfg = document.scene3d?.flight;
    this.timelineName = options.timeline ?? cfg?.timeline ?? "bookFlight";
    this.targetName = options.target ?? cfg?.target ?? "transition";
    this.progressProp = options.progressProp ?? cfg?.progressProp ?? "x-flight";
    this.baseStageSize = options.baseStageSize ?? cfg?.baseStageSize ?? 224;
    this.clock = options.clock ?? animationFrameClock;
    this.reduceMotion = options.reduceMotion ?? false;
    this.onUpdate = options.onUpdate;
  }

  registerSlot(key: string, rect: FlightRect): void {
    if (rect.width > 0 && rect.height > 0) this.slots.set(key, rect);
  }

  fly(fromKey: string | null, toKey: string, onComplete?: () => void): void {
    const toRect = this.slots.get(toKey);
    if (!toRect) return;
    const fromRect = fromKey ? this.slots.get(fromKey) : undefined;
    const fromCenter = fromRect
      ? { x: fromRect.x + fromRect.width * 0.5, y: fromRect.y + fromRect.height * 0.5 }
      : { ...this.currentCenter };
    const fromScale = fromRect ? fromRect.width / this.baseStageSize : this.currentScale;
    const toCenter = { x: toRect.x + toRect.width * 0.5, y: toRect.y + toRect.height * 0.5 };
    const toScale = toRect.width / this.baseStageSize;

    this.player?.cancel();
    this.visible = true;
    this.isFlying = true;
    this.currentCenter = fromCenter;
    this.currentScale = fromScale;
    this.emit();

    const player = new Player(
      this.document,
      this.timelineName,
      (frame: Frame) => {
        const raw = frame[this.targetName]?.[this.progressProp];
        const t = typeof raw === "number" ? raw : 1;
        this.currentCenter = {
          x: fromCenter.x + (toCenter.x - fromCenter.x) * t,
          y: fromCenter.y + (toCenter.y - fromCenter.y) * t,
        };
        this.currentScale = fromScale + (toScale - fromScale) * t;
        this.emit();
      },
      {
        clock: this.clock,
        reduceMotion: this.reduceMotion,
      },
    );
    player.onEnd(() => {
      this.currentCenter = toCenter;
      this.currentScale = toScale;
      this.isFlying = false;
      this.emit();
      onComplete?.();
    });
    this.player = player;
    player.play();
  }

  hide(): void {
    this.player?.cancel();
    this.player = null;
    this.visible = false;
    this.isFlying = false;
    this.emit();
  }

  private emit(): void {
    this.onUpdate({
      centerX: this.currentCenter.x,
      centerY: this.currentCenter.y,
      scale: this.currentScale,
      isFlying: this.isFlying,
      visible: this.visible,
    });
  }
}
