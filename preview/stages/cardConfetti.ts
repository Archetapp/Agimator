import type { StageBuilder } from "./types.js";

/**
 * A stand-in for the Home card that pops confetti: an opaque card in the
 * middle of the stage, with the scene drawn into the stage around it, so
 * leaflets rise from behind the card (zIndex -1) and fall in front (1).
 */
export const cardConfettiStage: StageBuilder = (root) => {
  const card = document.createElement("div");
  card.className = "confetti-card";
  card.textContent = "Today done";
  root.append(card);
  const stage = root.getBoundingClientRect();
  const rect = card.getBoundingClientRect();
  return {
    targets: {},
    scene: root,
    params: {
      cardMinX: rect.left - stage.left,
      cardMaxX: rect.right - stage.left,
      cardMinY: rect.top - stage.top,
      burstSeed: Math.floor(Math.random() * 1_000_000),
    },
  };
};
