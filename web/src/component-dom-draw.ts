import { pathTrimSegments, solidTrim } from "./component-trim.js";
import type { Look } from "./component.js";
import { solidGeometry, type SolidGeometry } from "./component-solid.js";
import { resolvedPathData } from "./component-wave.js";
import { isContinuous, outlineSvg, roundedRectOutline, type CornerStyle } from "./corners.js";

const SVG = "http://www.w3.org/2000/svg";

/** A color array as CSS `rgba()`, with an extra alpha multiplier. */
export function css(color: number[] | undefined, alpha = 1): string {
  const [r = 0, g = 0, b = 0, a = 0] = color ?? [];
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${+(a * alpha).toFixed(4)})`;
}

/** A rect's or ellipse's solid: a box the face's size holding its blurred shadow, then its walls, both drawn from the solid's outline. */
export interface Solid {
  element: HTMLElement;
  shadowLayer: SVGSVGElement;
  shadow: SVGPathElement;
  wall: SVGPathElement;
  /** The walls lit along one gradient (spec §3.5), as iOS draws them, so neighbouring strips never show seams. */
  litWalls: SVGPathElement;
  wallGradient: SVGLinearGradientElement;
  /** The back of the slab when it faces the viewer. */
  back: SVGPathElement;
}

/** How many colors the lit walls' gradient samples (spec §3.5; iOS `wallStops`). */
const WALL_STOPS = 16;
let nextGradientId = 0;

/** A color lit by `shade` (spec §3.5): darker multiplies RGB; lighter mixes toward white by `(shade − 1) · 0.6`, keeping the hue. */
function shaded(color: number[] | undefined, shade: number): number[] {
  const [r = 0, g = 0, b = 0, a = 0] = color ?? [];
  const light = (value: number) => (shade <= 1 ? value * shade : value + (1 - value) * Math.min(1, (shade - 1) * 0.6));
  return [light(r), light(g), light(b), a];
}

function svgLayer(parent: Element): { svg: SVGSVGElement; path: SVGPathElement } {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  Object.assign(svg.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", overflow: "visible", pointerEvents: "none" });
  const path = document.createElementNS(SVG, "path");
  svg.append(path);
  parent.append(svg);
  return { svg, path };
}

export function createSolid(): Solid {
  const element = document.createElement("div");
  Object.assign(element.style, { position: "absolute", pointerEvents: "none" });
  const shadow = svgLayer(element);
  const wall = svgLayer(element);
  const defs = document.createElementNS(SVG, "defs");
  const wallGradient = document.createElementNS(SVG, "linearGradient");
  wallGradient.id = `bba-wall-${(nextGradientId += 1)}`;
  wallGradient.setAttribute("gradientUnits", "userSpaceOnUse");
  for (let index = 0; index < WALL_STOPS; index += 1) {
    const stop = document.createElementNS(SVG, "stop");
    stop.setAttribute("offset", String(index / (WALL_STOPS - 1)));
    wallGradient.append(stop);
  }
  defs.append(wallGradient);
  const litWalls = document.createElementNS(SVG, "path");
  const back = document.createElementNS(SVG, "path");
  wall.svg.prepend(defs);
  wall.svg.append(litWalls, back);
  return { element, shadowLayer: shadow.svg, shadow: shadow.path, wall: wall.path, litWalls, wallGradient, back };
}

/**
 * iOS `wallGradient`: one gradient across the visible walls, along the main
 * direction of the strips' centers, sampling each strip's shade at 16 stops.
 * Returns false when there are no walls to light.
 */
function paintWallGradient(gradient: SVGLinearGradientElement, geometry: SolidGeometry, color: number[] | undefined, dx: number, dy: number): boolean {
  const strips = geometry.walls;
  if (strips.length === 0) return false;
  const centers = strips.map((strip) => [
    strip.points.reduce((sum, point) => sum + point[0], 0) / strip.points.length + dx,
    strip.points.reduce((sum, point) => sum + point[1], 0) / strip.points.length + dy,
  ] as const);
  const meanX = centers.reduce((sum, center) => sum + center[0], 0) / centers.length;
  const meanY = centers.reduce((sum, center) => sum + center[1], 0) / centers.length;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const [x, y] of centers) {
    xx += (x - meanX) * (x - meanX);
    xy += (x - meanX) * (y - meanY);
    yy += (y - meanY) * (y - meanY);
  }
  const angle = centers.length > 1 ? 0.5 * Math.atan2(2 * xy, xx - yy) : 0;
  const axis = [Math.cos(angle), Math.sin(angle)] as const;
  const along = (x: number, y: number) => (x - meanX) * axis[0] + (y - meanY) * axis[1];
  const extents = strips.flatMap((strip) => strip.points.map((point) => along(point[0] + dx, point[1] + dy)));
  const low = Math.min(...extents);
  const high = Math.max(...extents);
  const span = Math.max(high - low, 1e-6);
  const samples = centers
    .map((center, index) => [(along(center[0], center[1]) - low) / span, strips[index]!.shade] as const)
    .sort((a, b) => a[0] - b[0]);
  const shadeAt = (t: number) => {
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    if (t <= first[0]) return first[1];
    if (t >= last[0]) return last[1];
    const index = samples.findIndex((sample) => sample[0] >= t);
    const a = samples[index - 1]!;
    const b = samples[index]!;
    const amount = b[0] - a[0] < 1e-9 ? 0 : (t - a[0]) / (b[0] - a[0]);
    return a[1] + (b[1] - a[1]) * amount;
  };
  gradient.setAttribute("x1", (meanX + axis[0] * low).toFixed(3));
  gradient.setAttribute("y1", (meanY + axis[1] * low).toFixed(3));
  gradient.setAttribute("x2", (meanX + axis[0] * high).toFixed(3));
  gradient.setAttribute("y2", (meanY + axis[1] * high).toFixed(3));
  Array.from(gradient.children).forEach((stop, index) => {
    stop.setAttribute("stop-color", css(shaded(color, shadeAt(index / (WALL_STOPS - 1)))));
  });
  return true;
}

/** A solid's trimmable stroke: an SVG path inside the face, under its children (spec §3.1). */
export function createShapeStroke(element: HTMLElement): SVGPathElement {
  const { svg, path } = svgLayer(element);
  element.prepend(svg);
  return path;
}

/** Where a trimmed stroke starts (0 to 1, from 12 o'clock clockwise) and how much of the way round it runs; it may run on past 12 o'clock. */
export function strokeTrim(look: Look): { start: number; length: number } {
  return solidTrim(look);
}

/** True when a rect's stroke is trimmed, so it draws as a path rather than an inset border. */
export function isTrimmed(look: Look): boolean {
  const { start, length } = strokeTrim(look);
  return length < 1 || start > 0;
}

/** How far inside the edge a stroke's center line runs: half its width, or none when `strokeAlign` is `center`. */
export function strokeInset(look: Look, width: number): number {
  return look.strokeAlign === "center" ? 0 : width / 2;
}

/** The outline a stroke follows, inset by `strokeInset`, starting at 12 o'clock and running clockwise. */
function strokeOutline(look: Look, size: [number, number], oval: boolean, width: number): string {
  const [w, h] = size;
  const inset = strokeInset(look, width);
  const x0 = inset;
  const y0 = inset;
  const x1 = w - inset;
  const y1 = h - inset;
  const cx = w / 2;
  if (oval) {
    const rx = Math.max(0, (x1 - x0) / 2);
    const ry = Math.max(0, (y1 - y0) / 2);
    return `M${cx} ${y0} A${rx} ${ry} 0 1 1 ${cx} ${y1} A${rx} ${ry} 0 1 1 ${cx} ${y0}`;
  }
  const corners = (look.cornerRadius as number[] | undefined) ?? [0, 0, 0, 0];
  if (isContinuous(look.cornerStyle)) {
    const inner = corners.map((corner) => Math.max(0, corner - inset));
    return outlineSvg(roundedRectOutline(x0, y0, x1 - x0, y1 - y0, inner, look.cornerStyle)).replace(/ Z$/, "");
  }
  const r = Math.max(0, Math.min(Math.max(...corners) - inset, (x1 - x0) / 2, (y1 - y0) / 2));
  return `M${cx} ${y0} L${x1 - r} ${y0} A${r} ${r} 0 0 1 ${x1} ${y0 + r} L${x1} ${y1 - r} A${r} ${r} 0 0 1 ${x1 - r} ${y1} `
    + `L${x0 + r} ${y1} A${r} ${r} 0 0 1 ${x0} ${y1 - r} L${x0} ${y0 + r} A${r} ${r} 0 0 1 ${x0 + r} ${y0} L${cx} ${y0}`;
}

/** An untrimmed rect stroke as box shadows: all inside the edge, or half inside and half outside when centered. */
function borderShadow(look: Look, width: number): string {
  const color = css(look.stroke as number[]);
  if (look.strokeAlign !== "center") return `inset 0 0 0 ${width}px ${color}`;
  return `inset 0 0 0 ${width / 2}px ${color}, 0 0 0 ${width / 2}px ${color}`;
}

/** A solid's stroke as a path, from `trimStart` to `trim` of the way round clockwise from 12 o'clock, wrapping past it, with round caps. The outline is traced twice as one subpath, so a stroke across 12 o'clock has no seam where two caps would overlap. */
function drawShapeStroke(path: SVGPathElement, look: Look, size: [number, number], oval: boolean): void {
  const width = typeof look.strokeWidth === "number" ? look.strokeWidth : 0;
  const { start, length } = strokeTrim(look);
  if (width <= 0 || length <= 0 || (!oval && !isTrimmed(look) && !isContinuous(look.cornerStyle))) {
    path.setAttribute("stroke", "none");
    return;
  }
  const outline = strokeOutline(look, size, oval, width);
  path.setAttribute("d", length >= 1 ? `${outline} Z` : `${outline} L${outline.slice(1)}`);
  path.setAttribute("pathLength", length >= 1 ? "1" : "2");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", css(look.stroke as number[]));
  path.setAttribute("stroke-width", String(width));
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("stroke-dasharray", length >= 1 ? "none" : `${length} ${2 - length}`);
  path.setAttribute("stroke-dashoffset", String(-start));
}

/** A continuous-cornered face's fill (spec §3.7), drawn as its outline under its stroke and children; nothing for other faces. */
function drawShapeFill(stroke: SVGPathElement, outline: string, look: Look): void {
  const svg = stroke.ownerSVGElement!;
  let fill = svg.querySelector<SVGPathElement>("path[data-fill]");
  if (!outline) {
    fill?.remove();
    return;
  }
  if (!fill) {
    fill = document.createElementNS(SVG, "path");
    fill.setAttribute("data-fill", "");
    svg.insertBefore(fill, stroke);
  }
  fill.setAttribute("d", outline);
  fill.setAttribute("fill", css(look.fill as number[]));
}

/** A path part's drawing: an SVG filling the part, its view box fitted inside (spec §3.1). */
export function createPathDrawing(element: HTMLElement): SVGPathElement {
  return svgLayer(element).path;
}

/** Draws a path part; `size` is its laid-out box, passed in so drawing never reads layout back from the DOM. */
export function drawPath(element: HTMLElement, path: SVGPathElement, look: Look, transform: string, size: [number, number]): void {
  element.style.transform = transform;
  const svg = path.ownerSVGElement!;
  const viewBox = look.viewBox as number[];
  svg.setAttribute("viewBox", viewBox.join(" "));
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  const d = resolvedPathData(look);
  path.setAttribute("d", d);
  path.setAttribute("fill", css(look.fill as number[]));
  drawPathStroke(path, look, viewBox, size);
  drawPathGradient(svg, d, look.gradient as number[] | undefined, viewBox, size[0], size[1]);
}

/**
 * A path's stroke (spec §3.1): centered on the drawing with round caps and joins, `strokeWidth` points wide on screen
 * (so divided by the view box's fit), drawn from `trimStart` to `trim` of the way along it.
 */
function drawPathStroke(path: SVGPathElement, look: Look, viewBox: number[], size: [number, number]): void {
  const width = typeof look.strokeWidth === "number" ? look.strokeWidth : 0;
  const pieces = pathTrimSegments(look);
  if (width <= 0 || pieces.length === 0) {
    path.setAttribute("stroke", "none");
    return;
  }
  const fit = Math.min(size[0] / (viewBox[2] || 1), size[1] / (viewBox[3] || 1)) || 1;
  path.setAttribute("stroke", css(look.stroke as number[]));
  path.setAttribute("stroke-width", String(width / fit));
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("pathLength", "1");
  const [first, second] = pieces as [[number, number], [number, number] | undefined];
  if (second) {
    // A window wrapped past the end: dash [0, second end], gap, dash [first start, 1].
    path.setAttribute("stroke-dasharray", `${second[1]} ${first[0] - second[1]} ${1 - first[0]} 1`);
    path.setAttribute("stroke-dashoffset", "0");
  } else {
    path.setAttribute("stroke-dasharray", first[0] <= 0 && first[1] >= 1 ? "none" : `${first[1] - first[0]} 2`);
    path.setAttribute("stroke-dashoffset", String(-first[0]));
  }
}

/**
 * A path's gradient (spec §3.1), painted over its fill as a second SVG path
 * filled with an SVG gradient. The gradient's unit space is the part's box,
 * mapped into the viewBox the way `xMidYMid meet` fits it, so a linear one
 * runs as `CAGradientLayer` draws it and a radial one is an ellipse.
 */
function drawPathGradient(svg: SVGSVGElement, d: string, gradient: number[] | undefined, viewBox: number[], width: number, height: number): void {
  let overlay = svg.querySelector<SVGPathElement>("path[data-gradient]");
  if (!gradient || gradient.length < 15 || width <= 0 || height <= 0) {
    overlay?.remove();
    svg.querySelector("defs")?.remove();
    return;
  }
  const [vx = 0, vy = 0, vw = 0, vh = 0] = viewBox;
  if (vw <= 0 || vh <= 0) return;
  const scale = Math.min(width / vw, height / vh);
  const tx = (width - vw * scale) / 2 - vx * scale;
  const ty = (height - vh * scale) / 2 - vy * scale;
  const [radial, sx, sy, ex, ey] = gradient as [number, number, number, number, number];
  const radialGradient = radial === 1;
  let defs = svg.querySelector("defs");
  if (!defs) {
    defs = document.createElementNS(SVG, "defs");
    svg.prepend(defs);
  }
  const tag = radialGradient ? "radialGradient" : "linearGradient";
  let fill = defs.firstElementChild as SVGElement | null;
  if (!fill || fill.tagName !== tag) {
    fill = document.createElementNS(SVG, tag);
    fill.id = `bba-path-gradient-${(gradientCount += 1)}`;
    defs.replaceChildren(fill);
  }
  fill.setAttribute("gradientUnits", "userSpaceOnUse");
  const box = [width / scale, height / scale, -tx / scale, -ty / scale] as const;
  if (radialGradient) {
    const rx = Math.abs(ex - sx);
    const ry = Math.abs(ey - sy);
    for (const [name, value] of [["cx", "0"], ["cy", "0"], ["r", "1"]]) fill.setAttribute(name!, value!);
    fill.setAttribute("gradientTransform", `matrix(${box[0] * rx} 0 0 ${box[1] * ry} ${box[2] + sx * box[0]} ${box[3] + sy * box[1]})`);
  } else {
    for (const [name, value] of [["x1", sx], ["y1", sy], ["x2", ex], ["y2", ey]] as const) fill.setAttribute(name, String(value));
    fill.setAttribute("gradientTransform", `matrix(${box[0]} 0 0 ${box[1]} ${box[2]} ${box[3]})`);
  }
  const stops: SVGStopElement[] = [];
  for (let index = 5; index + 4 < gradient.length; index += 5) {
    const stop = document.createElementNS(SVG, "stop");
    const [r = 0, g = 0, b = 0, a = 0] = gradient.slice(index + 1, index + 5);
    stop.setAttribute("offset", String(gradient[index]));
    stop.setAttribute("stop-color", `rgb(${r * 255}, ${g * 255}, ${b * 255})`);
    stop.setAttribute("stop-opacity", String(a));
    stops.push(stop);
  }
  fill.replaceChildren(...stops);
  if (!overlay) {
    overlay = document.createElementNS(SVG, "path");
    overlay.setAttribute("data-gradient", "");
    svg.append(overlay);
  }
  overlay.setAttribute("d", d);
  overlay.setAttribute("fill", `url(#${fill.id})`);
}

let gradientCount = 0;

/**
 * A gradient look value (spec §3.1) as a CSS image for a `width` × `height`
 * face, or "none". A linear gradient runs from its start to its end point in
 * the box's unit space, as `CAGradientLayer` draws it; a radial one is an
 * ellipse centered on the start whose radii reach the end.
 */
export function gradientCss(gradient: number[] | undefined, width: number, height: number): string {
  if (!gradient || gradient.length < 15 || width <= 0 || height <= 0) return "none";
  const [radial, sx, sy, ex, ey] = gradient as [number, number, number, number, number];
  const stops: Array<[number, string]> = [];
  for (let index = 5; index + 4 < gradient.length; index += 5) stops.push([gradient[index]!, css(gradient.slice(index + 1, index + 5))]);
  if (radial) {
    const rx = Math.abs(ex - sx) * width;
    const ry = Math.abs(ey - sy) * height;
    if (rx <= 0 || ry <= 0) return "none";
    return `radial-gradient(${rx}px ${ry}px at ${sx * width}px ${sy * height}px, ${stops.map(([at, color]) => `${color} ${at * 100}%`).join(", ")})`;
  }
  const dx = ex - sx;
  const dy = ey - sy;
  const span = dx * dx + dy * dy;
  if (span <= 0) return "none";
  const gx = dx / width / span;
  const gy = dy / height / span;
  const reach = Math.hypot(gx, gy);
  const angle = Math.atan2(gx, -gy);
  const length = Math.abs(width * Math.sin(angle)) + Math.abs(height * Math.cos(angle));
  const middle = (0.5 - sx) * dx / span + (0.5 - sy) * dy / span;
  const at = (t: number) => (0.5 + (t - middle) / (length * reach)) * 100;
  return `linear-gradient(${angle}rad, ${stops.map(([t, color]) => `${color} ${at(t)}%`).join(", ")})`;
}

/**
 * Draws a rect or ellipse (spec §3.3, §3.4): the face tilted and sunk, with
 * its fill, stroke and clip, and under it the solid's walls and the shadow
 * the whole solid casts.
 */
/** The face's tilt and sink as a CSS transform: an affine `matrix`, or a `matrix3d` carrying the perspective divide. */
function faceMatrix(geometry: SolidGeometry): string {
  const [a, b, c, d, tx, ty] = geometry.face;
  const [px, py] = geometry.perspective;
  if (px === 0 && py === 0) return `matrix(${geometry.face.join(", ")})`;
  return `matrix3d(${[a, b, 0, px, c, d, 0, py, 0, 0, 1, 0, tx, ty, 0, 1].join(", ")})`;
}

export function drawSolid(element: HTMLElement, solid: Solid | undefined, look: Look, size: [number, number], transform: string, opacity: string, oval: boolean, shapeStroke?: SVGPathElement): void {
  const n = (field: string, fallback: number) => (typeof look[field] === "number" ? (look[field] as number) : fallback);
  const corners = look.cornerRadius as number[];
  const [width, height] = size;
  const anchorX = n("anchorX", 0.5);
  const anchorY = n("anchorY", 0.5);
  const continuous = !oval && isContinuous(look.cornerStyle);
  const cornerStyle: CornerStyle = continuous ? (look.cornerStyle as CornerStyle) : "circular";
  const geometry = solidGeometry(width, height, corners, anchorX, anchorY, n("extrude", 0), n("extrudeRest", 0), n("tiltX", 0), n("tiltY", 0), n("viewAngle", Math.PI / 6), oval, n("perspective", 0), n("lit", 1) !== 0, cornerStyle);
  element.style.transform = `${transform} ${faceMatrix(geometry)}`;
  element.style.opacity = geometry.facing ? opacity : "0";
  element.style.filter = Math.abs(geometry.faceShade - 1) < 1e-4 ? "" : `brightness(${geometry.faceShade.toFixed(4)})`;
  const faceOutline = continuous ? outlineSvg(roundedRectOutline(0, 0, width, height, corners, cornerStyle)) : "";
  const gradient = gradientCss(look.gradient as number[] | undefined, width, height);
  const svgFill = continuous && gradient === "none";
  element.style.backgroundColor = svgFill ? "transparent" : css(look.fill as number[]);
  element.style.backgroundImage = gradient;
  const [tl = 0, tr = 0, br = 0, bl = 0] = corners;
  element.style.borderRadius = oval ? "50%" : `${tl}px ${tr}px ${br}px ${bl}px`;
  element.style.overflow = n("clip", 0) ? "hidden" : "visible";
  element.style.clipPath = continuous && (n("clip", 0) || gradient !== "none") ? `path("${faceOutline}")` : "";
  const strokeWidth = n("strokeWidth", 0);
  element.style.boxShadow = strokeWidth > 0 && !oval && !continuous && !isTrimmed(look) ? borderShadow(look, strokeWidth) : "";
  if (shapeStroke) drawShapeFill(shapeStroke, svgFill ? faceOutline : "", look);
  if (shapeStroke) drawShapeStroke(shapeStroke, look, size, oval);
  if (!solid) return;
  const outline = geometry.outline.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x + anchorX * width} ${y + anchorY * height}`).join(" ") + " Z";
  const shadowOpacity = n("shadowOpacity", 0);
  Object.assign(solid.element.style, { transform, transformOrigin: `${anchorX * 100}% ${anchorY * 100}%`, opacity });
  solid.wall.setAttribute("d", outline);
  solid.wall.setAttribute("fill", n("extrude", 0) > 0 ? css(look.extrudeFill as number[]) : "none");
  const toPath = (points: Array<[number, number]>) => points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${(x + anchorX * width).toFixed(3)} ${(y + anchorY * height).toFixed(3)}`).join(" ") + " Z";
  const walled = n("extrude", 0) > 0 && paintWallGradient(solid.wallGradient, geometry, look.extrudeFill as number[], anchorX * width, anchorY * height);
  solid.litWalls.setAttribute("d", walled ? outline : "");
  solid.litWalls.setAttribute("fill", walled ? `url(#${solid.wallGradient.id})` : "none");
  solid.back.setAttribute("d", geometry.back ? toPath(geometry.back.points) : "");
  solid.back.setAttribute("fill", geometry.back ? css(shaded((look.backFill ?? look.fill) as number[], geometry.back.shade)) : "none");
  solid.shadow.setAttribute("d", outline);
  solid.shadow.setAttribute("fill", shadowOpacity > 0 ? css(look.shadowColor as number[], shadowOpacity) : "none");
  Object.assign(solid.shadowLayer.style, { transform: `translate(${n("shadowOffsetX", 0)}px, ${n("shadowOffsetY", 0)}px)`, filter: `blur(${n("shadowRadius", 0) / 2}px)` });
}
