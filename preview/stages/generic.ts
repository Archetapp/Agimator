import type { StageBuilder } from "./types.js";

/** One labelled tile per target, for files without a hand-built stage. */
export const genericStage: StageBuilder = (root, doc) => {
  const grid = document.createElement("div");
  grid.className = "generic-stage";
  root.append(grid);
  const targets: Record<string, HTMLElement> = {};
  for (const name of Object.keys(doc.targets)) {
    const tile = document.createElement("div");
    tile.className = "generic-target";
    tile.textContent = name;
    grid.append(tile);
    targets[name] = tile;
  }
  return { targets, scene: root };
};
