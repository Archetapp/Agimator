import { sampleParticle } from "./scene.js";
import type { Particle, Shape, Timeline } from "./types.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** The elements a scene drew into its container. */
export interface SceneElements {
  /** Shape and strokes nodes by name, which tracks can animate like host targets. */
  nodes: Record<string, HTMLElement | SVGElement>;
  /** One element per particle, in the timeline's particle order. */
  particles: HTMLElement[];
  /** Takes every element out of the container. */
  remove(): void;
}

function rgba(color: number[]): string {
  const [r, g, b, a] = color;
  return `rgba(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)}, ${a})`;
}

function strokesElement(shape: Shape, centerX: number, centerY: number): SVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${shape.width} ${shape.height}`);
  svg.setAttribute("aria-hidden", "true");
  Object.assign(svg.style, {
    position: "absolute",
    left: `${centerX - shape.width / 2}px`,
    top: `${centerY - shape.height / 2}px`,
    width: `${shape.width}px`,
    height: `${shape.height}px`,
    overflow: "visible",
    pointerEvents: "none",
  });
  svg.dataset.bbaWidth = String(shape.width);
  svg.dataset.bbaHeight = String(shape.height);
  svg.dataset.bbaWidthScale = String(shape.widthScale);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("fill", rgba(shape.fill));
  path.setAttribute("fill-rule", "nonzero");
  svg.appendChild(path);
  return svg;
}

function shapeElement(shape: Shape, centerX: number, centerY: number): HTMLElement {
  const element = document.createElement("div");
  Object.assign(element.style, {
    position: "absolute",
    left: `${centerX - shape.width / 2}px`,
    top: `${centerY - shape.height / 2}px`,
    width: `${shape.width}px`,
    height: `${shape.height}px`,
    borderRadius: shape.type === "ellipse" ? "50%" : `${shape.cornerRadius}px`,
    background: rgba(shape.fill),
    pointerEvents: "none",
  });
  element.setAttribute("aria-hidden", "true");
  return element;
}

/**
 * Draws a timeline's scene into `container`: each shape node centered on
 * its `x`, `y`, and one element per particle centered on the container's
 * origin, hidden until its props move it.
 */
export function createSceneElements(timeline: Timeline, container: Element): SceneElements {
  const nodes: Record<string, HTMLElement | SVGElement> = {};
  for (const node of timeline.nodes) {
    const element = node.shape.type === "strokes" ? strokesElement(node.shape, node.x, node.y) : shapeElement(node.shape, node.x, node.y);
    element.dataset.bbaNode = node.name;
    container.appendChild(element);
    nodes[node.name] = element;
  }
  const particles = timeline.particles.map((particle) => {
    const element = shapeElement(particle.shape, 0, 0);
    element.dataset.bbaParticle = `${particle.emitter}:${particle.index}`;
    element.style.opacity = "0";
    container.appendChild(element);
    return element;
  });
  return {
    nodes,
    particles,
    remove: () => {
      for (const element of [...Object.values(nodes), ...particles]) element.remove();
    },
  };
}

function particleTransform(values: Record<string, number>): string {
  const scale = values.scale ?? 1;
  return [
    `translate(${values.translateX ?? 0}px, ${values.translateY ?? 0}px)`,
    `rotate(${values.rotate ?? 0}rad)`,
    `scale(${scale * (values.scaleX ?? 1)}, ${scale * (values.scaleY ?? 1)})`,
  ].join(" ");
}

/** Writes one particle's values into its element, for main-thread drivers. */
export function applyParticle(element: HTMLElement, particle: Particle, seconds: number): void {
  const values = sampleParticle(particle, seconds);
  if (!values) {
    element.style.opacity = "0";
    return;
  }
  element.style.transform = particleTransform(values);
  element.style.opacity = String(values.opacity ?? 1);
  if (values.zIndex !== undefined) element.style.zIndex = String(Math.round(values.zIndex));
}

/**
 * A particle's whole life as Web Animations keyframes across the
 * timeline, sampled `rate` times a second. It is invisible outside its life.
 */
export function bakeParticleKeyframes(particle: Particle, timeline: Timeline, rate = 60): Keyframe[] {
  const seconds = timeline.duration / timeline.fps;
  const count = Math.max(Math.ceil(seconds * rate), 1);
  const first = sampleParticle(particle, particle.start) ?? {};
  let last: Record<string, number> = first;
  return Array.from({ length: count + 1 }, (_, index) => {
    const offset = index / count;
    const values = sampleParticle(particle, offset * seconds);
    if (values) last = values;
    const shown = values ?? (offset * seconds < particle.start ? first : last);
    return {
      offset,
      transform: particleTransform(shown),
      opacity: values ? (values.opacity ?? 1) : 0,
      zIndex: String(Math.round(shown.zIndex ?? 0)),
    };
  });
}
