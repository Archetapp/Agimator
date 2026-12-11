import type { ValueKind } from "./types.js";

/** How an animated value combines with the target's resting state. */
export type Composition = "add" | "multiply" | "replace";

/** A motion property every runtime knows. */
export interface PropertySpec {
  kind: ValueKind;
  composition: Composition;
  holdOnly?: boolean;
}

/** The v0 motion properties. Custom host properties start with `x-`. */
export const PROPERTIES: Record<string, PropertySpec> = {
  translateX: { kind: "scalar", composition: "add" },
  translateY: { kind: "scalar", composition: "add" },
  scale: { kind: "scalar", composition: "multiply" },
  scaleX: { kind: "scalar", composition: "multiply" },
  scaleY: { kind: "scalar", composition: "multiply" },
  rotate: { kind: "scalar", composition: "add" },
  rotateX: { kind: "scalar", composition: "add" },
  rotateY: { kind: "scalar", composition: "add" },
  opacity: { kind: "scalar", composition: "multiply" },
  anchorX: { kind: "scalar", composition: "replace" },
  anchorY: { kind: "scalar", composition: "replace" },
  cornerRadius: { kind: "scalar", composition: "replace" },
  borderWidth: { kind: "scalar", composition: "replace" },
  shadowOpacity: { kind: "scalar", composition: "replace" },
  shadowRadius: { kind: "scalar", composition: "replace" },
  backgroundColor: { kind: "color", composition: "replace" },
  borderColor: { kind: "color", composition: "replace" },
  shadowColor: { kind: "color", composition: "replace" },
  zIndex: { kind: "scalar", composition: "replace", holdOnly: true },
  strokes: { kind: "strokes", composition: "replace", holdOnly: true },
};

/** True for `x-` properties the host interprets itself. */
export function isCustomProperty(prop: string): boolean {
  return /^x-[a-z][A-Za-z0-9]*$/.test(prop);
}

const SCENE3D_EXTRA_SCALAR_PROPS = new Set([
  "translateZ",
  "rotateZ",
  "scaleZ",
  "peel",
  "arch",
  "curl",
  "cornerCurl",
  "wave.lobes",
  "wave.amplitude",
  "wave.phase",
  "wave.secondaryLobes",
  "wave.secondaryAmplitude",
  "wave.secondaryPhase",
]);

/** True when `prop` is an extra Scene3D channel (`translateZ`, `wave.*`, `morph.*`, `d`). */
export function scene3DTrackPropertyKind(prop: string): ValueKind | undefined {
  if (prop === "d") return "path";
  if (SCENE3D_EXTRA_SCALAR_PROPS.has(prop)) return "scalar";
  if (/^morph\.[a-z][A-Za-z0-9]*$/.test(prop)) return "scalar";
  return undefined;
}
