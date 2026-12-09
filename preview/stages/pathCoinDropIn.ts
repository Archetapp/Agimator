import type { StageBuilder } from "./types.js";

const DIAMETER = 84;
const FACE_ASPECT = 64 / DIAMETER;
const LEDGE_RATIO = 10 / DIAMETER;
const PERSPECTIVE_DEPTH = 10;
const EDGE_SLICES = 10;
const BOLT_PATH = "M13 2 4 14h6l-1 8 9-12h-6l1-8z";

function element(tag: string, className: string, parent: HTMLElement): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  parent.append(node);
  return node;
}

/**
 * The iOS coin rig, rebuilt in the DOM: a stage with perspective
 * `diameter × 10` (iOS `m34 = −1 / (diameter · perspectiveDepth)`), a spin
 * layer resting at `acos(64/84)` so the face reads as the drawn oval, and a
 * solid edge as thick as iOS draws it. On `landed` the host presses the coin
 * and pops a ring; on `settled` it releases the press.
 */
export const pathCoinDropInStage: StageBuilder = (root) => {
  const tilt = Math.acos(FACE_ASPECT);
  const thickness = (DIAMETER * LEDGE_RATIO) / Math.sin(tilt);

  element("div", "path-line", root);
  const anchor = element("div", "coin-anchor", root);
  const shadow = element("div", "coin-shadow", anchor);
  const ring = element("div", "landed-ring", anchor);
  const coin = element("div", "coin-stage", anchor);
  coin.style.perspective = `${DIAMETER * PERSPECTIVE_DEPTH}px`;
  const spin = element("div", "coin-spin", coin);
  spin.style.transform = `rotateX(${tilt}rad)`;

  for (let slice = 1; slice <= EDGE_SLICES; slice += 1) {
    const edge = element("div", "coin-edge", spin);
    edge.style.transform = `translateZ(${(-thickness * slice) / EDGE_SLICES}px)`;
  }
  const back = element("div", "coin-disc coin-back", spin);
  back.style.transform = `translateZ(${-thickness}px) rotateY(180deg)`;
  const front = element("div", "coin-disc coin-front", spin);
  front.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${BOLT_PATH}"/></svg>`;

  return {
    targets: { coin, spin, shadow },
    onCue(cue) {
      if (cue.emit === "landed") {
        front.classList.add("pressed");
        ring.classList.remove("pop");
        void ring.offsetWidth;
        ring.classList.add("pop");
      }
      if (cue.emit === "settled") front.classList.remove("pressed");
    },
    reset() {
      front.classList.remove("pressed");
      ring.classList.remove("pop");
    },
  };
};
