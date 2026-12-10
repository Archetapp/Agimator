import { checkDocument, type Issue, type RGBA, type Theme } from "../../web/src/index.js";
import type { JsonObject } from "../../studio/core/index.js";
import { formatDocumentText } from "./format.js";
import { parseCssColor, toCamelIdentifier, TokenMatcher, type TokenReport } from "./import-tokens.js";

export interface SvgImportOptions {
  /** Component document name (camelCase). */
  name?: string;
  /** Optional theme (parsed or raw JSON) for automatic color/radius/typography token matching. */
  theme?: Theme | Record<string, unknown> | null;
  /** Color matching tolerance (0..1, default 0.14). */
  colorThreshold?: number;
  /** Description string placed in `doc`. */
  doc?: string;
}

export interface ImportResult {
  name: string;
  raw: JsonObject;
  formatted: string;
  issues: Issue[];
  partCount: number;
  tokens: TokenReport;
}

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

interface GradientDef {
  start: [number, number];
  end: [number, number];
  stops: Array<{ offset: number; color: RGBA }>;
}

interface InheritedStyle {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  fontSize?: number;
  fontWeight?: number;
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(raw)) !== null) {
    attrs[m[1]!] = (m[2] ?? m[3] ?? "").trim();
  }
  return attrs;
}

function parseStyleAttr(styleStr: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!styleStr) return out;
  for (const decl of styleStr.split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const key = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (key && val) out[key] = val;
  }
  return out;
}

/** Minimal self-contained XML parser tailored for SVG trees. */
function parseXml(input: string): XmlNode | null {
  const cleaned = input
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  const tokenRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(cleaned)) !== null) {
    if (m[5] !== undefined) {
      const top = stack[stack.length - 1];
      if (top) top.text += m[5];
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2]!.toLowerCase().replace(/^.*:/, "");
    const rawAttrs = m[3] ?? "";
    const selfClosing = m[4] === "/";

    if (closing) {
      while (stack.length > 0 && stack[stack.length - 1]!.tag !== tag) stack.pop();
      stack.pop();
      continue;
    }

    const node: XmlNode = { tag, attrs: parseAttributes(rawAttrs), children: [], text: "" };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else if (!root) root = node;
    if (!selfClosing) stack.push(node);
  }
  return root;
}

function num(value: string | undefined, fallback = 0): number {
  if (value === undefined) return fallback;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseTransform(raw: string | undefined): { tx: number; ty: number; rotate: number; scaleX: number; scaleY: number } {
  let tx = 0;
  let ty = 0;
  let rotate = 0;
  let scaleX = 1;
  let scaleY = 1;
  if (!raw) return { tx, ty, rotate, scaleX, scaleY };
  const fnRe = /([a-zA-Z]+)\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = fnRe.exec(raw)) !== null) {
    const fn = m[1]!.toLowerCase();
    const nums = m[2]!.split(/[\s,]+/).filter(Boolean).map(Number).filter(Number.isFinite);
    if (fn === "translate") {
      tx += nums[0] ?? 0;
      ty += nums[1] ?? 0;
    } else if (fn === "rotate") {
      rotate += ((nums[0] ?? 0) * Math.PI) / 180;
    } else if (fn === "scale") {
      scaleX *= nums[0] ?? 1;
      scaleY *= nums[1] ?? nums[0] ?? 1;
    }
  }
  return { tx, ty, rotate, scaleX, scaleY };
}

function extractGradients(root: XmlNode): Map<string, GradientDef> {
  const map = new Map<string, GradientDef>();
  const coord = (v: string | undefined, def: number): number => {
    if (!v) return def;
    const n = num(v, def);
    return v.trim().endsWith("%") ? n / 100 : n > 1 ? n / 100 : n;
  };
  const visit = (node: XmlNode) => {
    if (node.tag === "lineargradient" && node.attrs.id) {
      const start: [number, number] = [round2(coord(node.attrs.x1, 0)), round2(coord(node.attrs.y1, 0))];
      const end: [number, number] = [round2(coord(node.attrs.x2, 1)), round2(coord(node.attrs.y2, 0))];
      const stops: Array<{ offset: number; color: RGBA }> = [];
      for (const child of node.children) {
        if (child.tag !== "stop") continue;
        const style = parseStyleAttr(child.attrs.style);
        const rawOff = child.attrs.offset ?? "0";
        const offset = rawOff.endsWith("%") ? num(rawOff) / 100 : num(rawOff);
        const col = parseCssColor(style["stop-color"] ?? child.attrs["stop-color"]);
        if (!col) continue;
        const op = num(style["stop-opacity"] ?? child.attrs["stop-opacity"], 1);
        stops.push({ offset: Math.max(0, Math.min(1, offset)), color: [col[0], col[1], col[2], col[3] * op] });
      }
      if (stops.length >= 2) map.set(node.attrs.id, { start, end, stops });
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return map;
}

function pointsToPath(pointsStr: string, close: boolean): string | null {
  const nums = pointsStr
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number)
    .filter(Number.isFinite);
  if (nums.length < 4) return null;
  const segs: string[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    segs.push(`${i === 0 ? "M" : "L"}${round2(nums[i]!)} ${round2(nums[i + 1]!)}`);
  }
  if (close) segs.push("Z");
  return segs.join(" ");
}

/**
 * Converts raw SVG artwork into a validated, theme-token-backed `.agim` component document.
 */
export function importSvgToAgim(svgText: string, options: SvgImportOptions = {}): ImportResult {
  const xml = parseXml(svgText);
  if (!xml || xml.tag !== "svg") {
    throw new Error("Input is not a valid <svg> document");
  }

  let vbX = 0;
  let vbY = 0;
  let vbW = num(xml.attrs.width, 0);
  let vbH = num(xml.attrs.height, 0);
  if (xml.attrs.viewBox) {
    const parts = xml.attrs.viewBox.split(/[\s,]+/).filter(Boolean).map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite)) {
      [vbX, vbY, vbW, vbH] = parts as [number, number, number, number];
    }
  }
  if (vbW <= 0) vbW = 100;
  if (vbH <= 0) vbH = 100;

  const width = round2(num(xml.attrs.width, vbW) || vbW);
  const height = round2(num(xml.attrs.height, vbH) || vbH);
  const scaleToCanvasX = width / vbW;
  const scaleToCanvasY = height / vbH;

  const matcher = new TokenMatcher({
    theme: options.theme,
    colorThreshold: options.colorThreshold,
  });
  const gradients = extractGradients(xml);
  const usedNames = new Set<string>(["canvas"]);
  const docName = toCamelIdentifier(options.name ?? xml.attrs.id, "importedSvg", new Set());
  let partCount = 0;

  const applyPaint = (
    part: JsonObject,
    style: InheritedStyle,
    hint: string,
    supportsGradient: boolean,
  ): void => {
    const rawFill = style.fill;
    if (rawFill && rawFill !== "none") {
      const gradMatch = /^url\(#([^)]+)\)$/.exec(rawFill.trim());
      if (gradMatch && supportsGradient && gradients.has(gradMatch[1]!)) {
        const g = gradients.get(gradMatch[1]!)!;
        part.gradient = {
          colors: g.stops.map((s) => matcher.matchColor(s.color, `${hint}Stop`)),
          locations: g.stops.map((s) => round2(s.offset)),
          start: g.start,
          end: g.end,
        };
      } else {
        const rgba = parseCssColor(rawFill);
        if (rgba) part.fill = matcher.matchColor(rgba, `${hint}Fill`);
      }
    }
    if (style.stroke && style.stroke !== "none") {
      const rgba = parseCssColor(style.stroke);
      if (rgba) {
        part.stroke = matcher.matchColor(rgba, `${hint}Stroke`);
        part.strokeWidth = round2((style.strokeWidth ?? 1) * ((scaleToCanvasX + scaleToCanvasY) / 2));
      }
    }
    if (style.opacity !== undefined && style.opacity < 0.999) {
      part.opacity = round2(Math.max(0, Math.min(1, style.opacity)));
    }
  };

  const mergeStyle = (parent: InheritedStyle, node: XmlNode): InheritedStyle => {
    const css = parseStyleAttr(node.attrs.style);
    const fill = css.fill ?? node.attrs.fill ?? parent.fill;
    const stroke = css.stroke ?? node.attrs.stroke ?? parent.stroke;
    const swRaw = css["stroke-width"] ?? node.attrs["stroke-width"];
    const strokeWidth = swRaw !== undefined ? num(swRaw, 1) : parent.strokeWidth;
    const opRaw = css.opacity ?? node.attrs.opacity;
    const opacity = opRaw !== undefined ? (parent.opacity ?? 1) * num(opRaw, 1) : parent.opacity;
    const fsRaw = css["font-size"] ?? node.attrs["font-size"];
    const fontSize = fsRaw !== undefined ? num(fsRaw, 14) : parent.fontSize;
    const fwRaw = css["font-weight"] ?? node.attrs["font-weight"];
    const fontWeight = fwRaw !== undefined ? (fwRaw === "bold" ? 700 : num(fwRaw, 500)) : parent.fontWeight;
    return { fill, stroke, strokeWidth, opacity, fontSize, fontWeight };
  };

  const convertChildren = (nodes: XmlNode[], inherited: InheritedStyle): Record<string, JsonObject> => {
    const parts: Record<string, JsonObject> = {};

    for (const node of nodes) {
      if (["defs", "title", "desc", "metadata", "style", "clippath", "mask", "lineargradient", "radialgradient"].includes(node.tag)) {
        continue;
      }
      const style = mergeStyle(inherited, node);
      const tf = parseTransform(node.attrs.transform);

      if (node.tag === "g") {
        const sub = convertChildren(node.children, style);
        if (Object.keys(sub).length === 0) continue;
        const name = toCamelIdentifier(node.attrs.id, "group", usedNames);
        const groupPart: JsonObject = {
          type: "group",
          width: "fill",
          height: "fill",
          children: sub,
        };
        if (tf.tx !== 0) groupPart.translateX = round2(tf.tx * scaleToCanvasX);
        if (tf.ty !== 0) groupPart.translateY = round2(tf.ty * scaleToCanvasY);
        if (tf.rotate !== 0) groupPart.rotate = round2(tf.rotate);
        if (tf.scaleX !== 1) groupPart.scaleX = round2(tf.scaleX);
        if (tf.scaleY !== 1) groupPart.scaleY = round2(tf.scaleY);
        if (style.opacity !== undefined && style.opacity < 0.999) groupPart.opacity = round2(style.opacity);
        parts[name] = groupPart;
        partCount += 1;
        continue;
      }

      if (node.tag === "rect") {
        const rx = num(node.attrs.x, 0);
        const ry = num(node.attrs.y, 0);
        const rw = num(node.attrs.width, 0);
        const rh = num(node.attrs.height, 0);
        if (rw <= 0 || rh <= 0) continue;
        const name = toCamelIdentifier(node.attrs.id, "rect", usedNames);
        const radius = num(node.attrs.rx ?? node.attrs.ry, 0);
        const cx = (rx - vbX + tf.tx) * scaleToCanvasX;
        const cy = (ry - vbY + tf.ty) * scaleToCanvasY;
        const part: JsonObject = {
          type: "rect",
          width: round2(rw * scaleToCanvasX),
          height: round2(rh * scaleToCanvasY),
          alignX: "start",
          alignY: "start",
        };
        if (cx !== 0) part.translateX = round2(cx);
        if (cy !== 0) part.translateY = round2(cy);
        if (radius > 0) part.cornerRadius = matcher.matchRadius(radius * scaleToCanvasX);
        if (tf.rotate !== 0) part.rotate = round2(tf.rotate);
        applyPaint(part, { ...style, fill: style.fill ?? "#000000" }, name, true);
        parts[name] = part;
        partCount += 1;
        continue;
      }

      if (node.tag === "circle" || node.tag === "ellipse") {
        const cxAttr = num(node.attrs.cx, 0);
        const cyAttr = num(node.attrs.cy, 0);
        const rx = node.tag === "circle" ? num(node.attrs.r, 0) : num(node.attrs.rx, 0);
        const ry = node.tag === "circle" ? rx : num(node.attrs.ry, rx);
        if (rx <= 0 || ry <= 0) continue;
        const name = toCamelIdentifier(node.attrs.id, node.tag === "circle" ? "circle" : "ellipse", usedNames);
        const left = (cxAttr - rx - vbX + tf.tx) * scaleToCanvasX;
        const top = (cyAttr - ry - vbY + tf.ty) * scaleToCanvasY;
        const part: JsonObject = {
          type: "ellipse",
          width: round2(rx * 2 * scaleToCanvasX),
          height: round2(ry * 2 * scaleToCanvasY),
          alignX: "start",
          alignY: "start",
        };
        if (left !== 0) part.translateX = round2(left);
        if (top !== 0) part.translateY = round2(top);
        if (tf.rotate !== 0) part.rotate = round2(tf.rotate);
        applyPaint(part, { ...style, fill: style.fill ?? "#000000" }, name, true);
        parts[name] = part;
        partCount += 1;
        continue;
      }

      if (node.tag === "path" || node.tag === "line" || node.tag === "polygon" || node.tag === "polyline") {
        let d: string | null = null;
        if (node.tag === "path") {
          d = (node.attrs.d ?? "").trim();
        } else if (node.tag === "line") {
          const x1 = round2(num(node.attrs.x1));
          const y1 = round2(num(node.attrs.y1));
          const x2 = round2(num(node.attrs.x2));
          const y2 = round2(num(node.attrs.y2));
          d = `M${x1} ${y1} L${x2} ${y2}`;
        } else {
          d = pointsToPath(node.attrs.points ?? "", node.tag === "polygon");
        }
        if (!d || !/^[Mm]/.test(d)) continue;
        const name = toCamelIdentifier(node.attrs.id, node.tag === "path" ? "path" : node.tag, usedNames);
        const part: JsonObject = {
          type: "path",
          width,
          height,
          d,
          viewBox: [round2(vbX), round2(vbY), round2(vbW), round2(vbH)],
        };
        if (tf.tx !== 0) part.translateX = round2(tf.tx * scaleToCanvasX);
        if (tf.ty !== 0) part.translateY = round2(tf.ty * scaleToCanvasY);
        if (tf.rotate !== 0) part.rotate = round2(tf.rotate);
        const defaultFill = node.tag === "line" || node.tag === "polyline" ? "none" : (style.fill ?? "#000000");
        applyPaint(part, { ...style, fill: defaultFill }, name, true);
        parts[name] = part;
        partCount += 1;
        continue;
      }

      if (node.tag === "text") {
        const content = node.text.trim();
        if (!content) continue;
        const name = toCamelIdentifier(node.attrs.id, "label", usedNames);
        const tx = (num(node.attrs.x, 0) - vbX + tf.tx) * scaleToCanvasX;
        const ty = (num(node.attrs.y, 0) - vbY + tf.ty) * scaleToCanvasY;
        const fillRgba = parseCssColor(style.fill ?? "#0f172a") ?? [0.06, 0.09, 0.16, 1];
        const anchor = node.attrs["text-anchor"];
        const part: JsonObject = {
          type: "text",
          text: content,
          style: matcher.matchTextStyle(style.fontSize ?? 16, style.fontWeight ?? 600),
          color: matcher.matchColor(fillRgba, `${name}Text`),
          alignX: "start",
          alignY: "start",
          ...(anchor === "middle" ? { textAlign: "center" } : anchor === "end" ? { textAlign: "end" } : {}),
        };
        if (tx !== 0) part.translateX = round2(tx);
        if (ty !== 0) part.translateY = round2(Math.max(0, ty - (style.fontSize ?? 16)));
        parts[name] = part;
        partCount += 1;
      }
    }

    return parts;
  };

  const rootStyle = mergeStyle({}, xml);
  const children = convertChildren(xml.children, rootStyle);

  const raw: JsonObject = {
    agim: 0,
    name: docName,
    doc: options.doc ?? `Imported from SVG (${width}×${height}) with semantic theme tokens.`,
    fps: 60,
    component: {
      width,
      height,
      states: { idle: {} },
      machine: [{ state: "idle" }],
      parts: {
        canvas: {
          type: "group",
          width,
          height,
          children,
        },
      },
    },
  };

  const formatted = formatDocumentText(JSON.stringify(raw));
  const { issues } = checkDocument(raw);
  return {
    name: docName,
    raw,
    formatted,
    issues,
    partCount,
    tokens: matcher.report(),
  };
}
