import {
  Player,
  applyParticle,
  bindElements,
  createSceneElements,
  type Cue,
  type Document,
  type DomBinding,
  type Frame,
  type ColorResolver,
  type SceneElements,
  type Timeline,
} from "../../web/src/index.js";
import { cardConfettiStage } from "../../preview/stages/cardConfetti.js";
import { coinLightningStage } from "../../preview/stages/coinLightning.js";
import { pathCoinDropInStage } from "../../preview/stages/pathCoinDropIn.js";
import type { Stage, StageBuilder } from "../../preview/stages/types.js";

const STAGES: Record<string, StageBuilder> = {
  pathCoinDropIn: pathCoinDropInStage,
  cardConfetti: cardConfettiStage,
  coinLightning: coinLightningStage,
};

/**
 * Studio stage for generic animations: centers a crisp coordinate frame, draws a
 * dashed reference box when `boxWidth`/`boxHeight` params exist (like confetti or
 * lightning), and lays out labelled host targets when declared.
 */
function buildEditorStage(root: HTMLElement, doc: Document, paramOverrides: Record<string, number>, showGuides: boolean): Stage {
  const targets: Record<string, HTMLElement> = {};
  const targetNames = Object.keys(doc.targets);

  const origin = document.createElement("div");
  origin.className = "editor-origin";

  const p = (name: string): number | undefined => {
    if (typeof paramOverrides[name] === "number") return paramOverrides[name];
    const spec = doc.params[name];
    return spec ? spec.default : undefined;
  };

  const boxWidth = p("boxWidth");
  const boxHeight = p("boxHeight");
  const boxMinX = p("boxMinX") ?? 0;
  const boxMinY = p("boxMinY") ?? 0;
  const sceneWidth = p("sceneWidth");
  const originX = p("originX");
  const originY = p("originY");

  if (boxWidth !== undefined && boxHeight !== undefined) {
    // Center the bounding box inside the stage container
    const frameW = boxMinX * 2 + boxWidth;
    const frameH = boxMinY * 2 + boxHeight;
    origin.className = "editor-box-origin";
    origin.style.width = `${frameW}px`;
    origin.style.height = `${frameH}px`;
    if (showGuides) {
      const guide = document.createElement("div");
      guide.className = "editor-box-guide";
      guide.style.left = `${boxMinX}px`;
      guide.style.top = `${boxMinY}px`;
      guide.style.width = `${boxWidth}px`;
      guide.style.height = `${boxHeight}px`;
      guide.innerHTML = `<span class="editor-box-label">${Math.round(boxWidth)} × ${Math.round(boxHeight)}</span>`;
      origin.append(guide);
    }
  } else if (originX !== undefined && originY !== undefined) {
    // Full-box origin-based effect (e.g. confettiBurst in an 800×800 virtual stage)
    const defaultOriginX = doc.params.originX?.default ?? originX;
    const defaultOriginY = doc.params.originY?.default ?? originY;
    const frameW = Math.max(360, defaultOriginX * 2);
    const frameH = Math.max(360, defaultOriginY * 2);
    const stageW = root.clientWidth || 680;
    const stageH = root.clientHeight || 400;
    const fitScale = Math.min(1, (stageW - 36) / frameW, (stageH - 36) / frameH);
    origin.className = "editor-box-origin";
    origin.style.width = `${frameW}px`;
    origin.style.height = `${frameH}px`;
    origin.style.transform = `translate(-50%, -50%) scale(${fitScale.toFixed(4)})`;
    if (showGuides) {
      const guide = document.createElement("div");
      guide.className = "editor-box-guide";
      guide.style.inset = "0";
      guide.innerHTML = `<span class="editor-box-label">${Math.round(frameW)} × ${Math.round(frameH)} (${Math.round(fitScale * 100)}% fit)</span>`;
      origin.append(guide);
      const cross = document.createElement("div");
      cross.className = "editor-crosshair";
      cross.style.left = `${originX - 14}px`;
      cross.style.top = `${originY - 14}px`;
      origin.append(cross);
    }
  } else if (sceneWidth !== undefined) {
    const frameH = 340;
    origin.className = "editor-box-origin";
    origin.style.width = `${sceneWidth}px`;
    origin.style.height = `${frameH}px`;
    if (showGuides) {
      const guide = document.createElement("div");
      guide.className = "editor-box-guide";
      guide.style.inset = "0";
      guide.innerHTML = `<span class="editor-box-label">sceneWidth ${Math.round(sceneWidth)}pt</span>`;
      origin.append(guide);
    }
  } else if (showGuides) {
    const cross = document.createElement("div");
    cross.className = "editor-crosshair";
    origin.append(cross);
  }

  root.append(origin);

  if (targetNames.length > 0) {
    const hasNodes = Object.keys(doc.nodes).length > 0;
    const row = document.createElement("div");
    row.className = hasNodes ? "editor-targets" : "editor-targets centered";
    root.append(row);
    for (const name of targetNames) {
      const tile = document.createElement("div");
      tile.className = "editor-target";
      tile.innerHTML = `<span class="editor-target-kind">target</span><b>${name}</b>`;
      row.append(tile);
      targets[name] = tile;
    }
  }

  return { targets, scene: origin };
}

/** The editor's live view of one timeline, driven by the reference player and colored by the theme. */
export class EditorStage {
  private player: Player | null = null;
  private binding: DomBinding | null = null;
  private scene: SceneElements | null = null;
  private stage: Stage | null = null;
  private endHandler: (() => void) | null = null;
  timeline: Timeline | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly onCue: (cue: Cue) => void,
    private readonly resolveColor: ColorResolver,
  ) {}

  /** Rebuilds the stage for `doc` and shows `frame`. Throws when the timeline can't be prepared. */
  load(doc: Document, timelineName: string, frame: number, paramOverrides: Record<string, number> = {}, showGuides = true): void {
    this.player?.cancel();
    this.binding?.release();
    this.root.replaceChildren();
    const custom = STAGES[doc.name];
    const stage = custom ? custom(this.root, doc) : buildEditorStage(this.root, doc, paramOverrides, showGuides);
    let binding: DomBinding = bindElements(stage.targets);
    let scene: SceneElements | null = null;
    const mergedParams = { ...(stage.params ?? {}), ...paramOverrides };
    const player = new Player(
      doc,
      timelineName,
      (values: Frame, at: number) => {
        binding.apply(values);
        scene?.particles.forEach((element, index) => applyParticle(element, player.timeline.particles[index]!, at / player.timeline.fps));
      },
      {
        params: mergedParams,
        resolveColor: this.resolveColor,
        reduceMotion: false,
      },
    );
    if (stage.scene && (player.timeline.nodes.length > 0 || player.timeline.particles.length > 0)) {
      scene = createSceneElements(player.timeline, stage.scene);
      binding = bindElements({ ...stage.targets, ...scene.nodes });
    }
    player.on("*", (cue) => {
      stage.onCue?.(cue);
      this.onCue(cue);
    });
    player.onEnd(() => this.endHandler?.());
    Object.assign(this, { player, binding, scene, stage, timeline: player.timeline });
    player.seek(frame);
  }

  get frame(): number {
    return this.player?.frame ?? 0;
  }

  get duration(): number {
    return this.timeline?.duration ?? 60;
  }

  get fps(): number {
    return this.timeline?.fps ?? 60;
  }

  get isPlaying(): boolean {
    return this.player?.isPlaying ?? false;
  }

  show(frame: number): void {
    this.stage?.reset?.();
    this.player?.seek(frame);
  }

  play(fromFrame: number, onEnd: () => void): void {
    if (!this.player) return;
    this.endHandler = onEnd;
    if (fromFrame >= (this.timeline?.duration ?? 0)) {
      this.stage?.reset?.();
      this.player.play();
    } else {
      this.player.seek(fromFrame);
      this.player.resume();
    }
  }

  pause(): void {
    this.player?.pause();
  }
}
