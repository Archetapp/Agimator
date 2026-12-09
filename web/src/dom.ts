import { drawStrokes } from "./strokes.js";
import type { Frame, Value } from "./types.js";

type Styled = HTMLElement | SVGElement;

interface Rest {
  transform: string;
  opacity: number;
  transformOrigin: string;
}

/** Applies frames to DOM elements and can put them back the way they were. */
export interface DomBinding {
  apply(frame: Frame): void;
  release(): void;
}

function rgba(value: Value): string {
  const [r, g, b, a] = value as number[];
  return `rgba(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)}, ${a})`;
}

function num(values: Record<string, Value>, prop: string, fallback: number): number {
  const value = values[prop];
  return typeof value === "number" ? value : fallback;
}

/**
 * The transform each runtime builds from motion values, applied after the
 * target's resting transform: T · Rz · Ry · Rx · S. Translation adds,
 * rotation adds (radians), scale multiplies.
 */
export function transformString(values: Record<string, Value>): string {
  const parts: string[] = [];
  const x = num(values, "translateX", 0);
  const y = num(values, "translateY", 0);
  if (x !== 0 || y !== 0) parts.push(`translate(${x}px, ${y}px)`);
  const rz = num(values, "rotate", 0);
  const ry = num(values, "rotateY", 0);
  const rx = num(values, "rotateX", 0);
  if (rz !== 0) parts.push(`rotateZ(${rz}rad)`);
  if (ry !== 0) parts.push(`rotateY(${ry}rad)`);
  if (rx !== 0) parts.push(`rotateX(${rx}rad)`);
  const scale = num(values, "scale", 1);
  const sx = scale * num(values, "scaleX", 1);
  const sy = scale * num(values, "scaleY", 1);
  if (sx !== 1 || sy !== 1) parts.push(`scale(${sx}, ${sy})`);
  return parts.join(" ");
}

/**
 * A simple main-thread driver for the preview: writes each frame's values
 * into inline styles. The compositor-backed Web Animations driver comes in
 * Phase 2. `onCustom` receives `x-` properties.
 */
export function bindElements(
  targets: Record<string, Styled>,
  onCustom?: (target: string, prop: string, value: Value) => void,
): DomBinding {
  const rests = new Map<string, Rest>();
  for (const [name, element] of Object.entries(targets)) {
    const opacity = element.style.opacity === "" ? 1 : Number(element.style.opacity);
    rests.set(name, { transform: element.style.transform, opacity, transformOrigin: element.style.transformOrigin });
  }

  const apply = (frame: Frame) => {
    for (const [name, values] of Object.entries(frame)) {
      const element = targets[name];
      const rest = rests.get(name);
      if (!element || !rest) continue;
      const style = element.style;
      style.transform = [rest.transform, transformString(values)].filter(Boolean).join(" ");
      if ("anchorX" in values || "anchorY" in values) {
        style.transformOrigin = `${num(values, "anchorX", 0.5) * 100}% ${num(values, "anchorY", 0.5) * 100}%`;
      }
      if ("opacity" in values) style.opacity = String(rest.opacity * num(values, "opacity", 1));
      if ("cornerRadius" in values) style.borderRadius = `${num(values, "cornerRadius", 0)}px`;
      if ("borderWidth" in values) style.borderWidth = `${num(values, "borderWidth", 0)}px`;
      if (values.backgroundColor) style.backgroundColor = rgba(values.backgroundColor);
      if (values.borderColor) style.borderColor = rgba(values.borderColor);
      if (values.shadowColor || "shadowOpacity" in values || "shadowRadius" in values) {
        const [r, g, b, a] = (values.shadowColor as number[] | undefined) ?? [0, 0, 0, 1];
        const alpha = a! * num(values, "shadowOpacity", 1);
        style.boxShadow = `0 0 ${num(values, "shadowRadius", 0)}px ${rgba([r!, g!, b!, alpha])}`;
      }
      if ("zIndex" in values) style.zIndex = String(Math.round(num(values, "zIndex", 0)));
      if ("strokes" in values) drawStrokes(element, values.strokes);
      if (onCustom) {
        for (const [prop, value] of Object.entries(values)) if (prop.startsWith("x-")) onCustom(name, prop, value);
      }
    }
  };

  const release = () => {
    for (const [name, element] of Object.entries(targets)) {
      const rest = rests.get(name)!;
      element.style.transform = rest.transform;
      element.style.opacity = rest.opacity === 1 ? "" : String(rest.opacity);
      element.style.transformOrigin = rest.transformOrigin;
    }
  };

  return { apply, release };
}
