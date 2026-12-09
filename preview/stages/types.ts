import type { Cue, Document } from "../../web/src/index.js";

/** A stand-in for the host app: the elements a file's targets bind to, plus how the host reacts to cues. */
export interface Stage {
  targets: Record<string, HTMLElement>;
  /** Where the file's scene nodes and particles are drawn. */
  scene?: HTMLElement;
  /** Params the stage measures from its own layout, such as a card's edges. */
  params?: Record<string, number>;
  onCue?(cue: Cue): void;
  reset?(): void;
}

/** Builds a stage inside `root` for one document. */
export type StageBuilder = (root: HTMLElement, doc: Document) => Stage;
