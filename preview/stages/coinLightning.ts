import type { StageBuilder } from "./types.js";

const SCALE = 3;

/**
 * A stand-in level coin, drawn three times its 84 × 74 size, with the
 * scene laid over its face-plus-ledge box so the bolt's strokes land where
 * they do on the real coin and spill past it where they cross the ring.
 */
export const coinLightningStage: StageBuilder = (root) => {
  const box = document.createElement("div");
  box.className = "bolt-box";
  Object.assign(box.style, { width: `${84 * SCALE}px`, height: `${74 * SCALE}px`, marginLeft: `${(-84 * SCALE) / 2}px`, marginTop: `${(-74 * SCALE) / 2}px` });
  const ledge = document.createElement("div");
  ledge.className = "bolt-coin-ledge";
  const face = document.createElement("div");
  face.className = "bolt-coin-face";
  box.append(ledge, face);
  root.append(box);
  return { targets: {}, scene: box, params: { boxWidth: 84 * SCALE, boxHeight: 74 * SCALE } };
};
