import { linearToSrgb, srgbToLinear } from "../../web/src/color-space.js";
import { toneMap, type ToneMapping } from "../../web/src/tone-mapping.js";
import {
  checkDocument,
  checkTheme,
  classifyExtrudeContours,
  componentLooks,
  componentParts,
  componentRootSize,
  componentState,
  evaluateConformedMesh,
  evaluateExtrudeMesh,
  evaluateExtrudeShapes,
  evaluateMorphedCustomMesh,
  evaluateMorphedLatheMesh,
  evaluatePeelingSheetMesh,
  evaluateScene3DState,
  evaluateSubdividedPlaneMesh,
  evaluateTorusMesh,
  evaluateTubeMesh,
  evaluateWaveSphereMesh,
  layoutComponent,
  outlineSvg,
  parseSvgPathContours,
  prepareScene3D,
  prepareTimeline,
  resolvedPathData,
  resolveProps,
  roundedRectOutline,
  sampleParticle,
  sampleTimeline,
  solidGeometry,
  strokesPath,
  themeColorResolver,
  themeTextStyle,
  type Appearance,
  type ColorResolver,
  type CornerStyle,
  type Document,
  type LayoutFrame,
  type Look,
  type PartInfo,
  type RawComponent,
  type RGBA,
  type Scene3D,
  type Scene3DEvaluatedPose,
  type Scene3DIndexedMesh,
  type Scene3DMaterial,
  type Scene3DNode,
  type SolidGeometry,
  type TextMeasurer,
  type Theme,
  type Vec3,
} from "../../web/src/index.js";
import type { SharePayload } from "../../studio/app/share-link.js";
import { gooContours, gooPathData, gooShape } from "../../web/src/component-goo.js";
import { pathTrimSegments, solidTrim } from "../../web/src/component-trim.js";

/** SVG dash attributes for trim pieces along a `pathLength="1"` stroke; empty when the whole stroke draws (spec components §3.1). */
function trimDash(pieces: Array<[number, number]>): string {
  const [first, second] = pieces;
  if (!first) return "";
  if (second) return ` pathLength="1" stroke-dasharray="${fmtTrim(second[1])} ${fmtTrim(first[0] - second[1])} ${fmtTrim(1 - first[0])} 1"`;
  if (first[0] <= 0.001 && first[1] >= 0.999) return "";
  return ` pathLength="1" stroke-dasharray="${fmtTrim(first[1] - first[0])} 2" stroke-dashoffset="${fmtTrim(-first[0])}"`;
}

function fmtTrim(value: number): string {
  return String(+value.toFixed(4));
}

/** A solid's trim window as pieces of its closed outline from 12 o'clock, wrapping past it. */
function solidTrimPieces(look: Record<string, unknown>): Array<[number, number]> {
  const { start, length } = solidTrim(look);
  if (length <= 0) return [];
  if (length >= 1) return [[0, 1]];
  const end = start + length;
  return end <= 1 ? [[start, end]] : [[start, 1], [0, end - 1]];
}

const CARD_W = 1200;
const CARD_H = 630;
const FOOTER_H = 98;
const STAGE_H = CARD_H - FOOTER_H;
const OG_SANS_FONT = "Inter, -apple-system, BlinkMacSystemFont, system-ui, sans-serif";
const OG_MONO_FONT = "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace";

/** Bump when OG/stage rendering fixes should bust immutable CDN/browser caches on existing share URLs. */
export const OG_RENDER_VERSION = "5";

export function withOgRenderVersion(url: string): string {
  if (!url || /[?&]v=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}v=${OG_RENDER_VERSION}`;
}

export interface OgMetadata {
  title: string;
  description: string;
  kindLabel: string;
  kindKey: "component" | "scene3d" | "animation";
  subtitle: string;
  sizeLabel: string;
  byteLength: number;
  appearance: Appearance;
}

export interface RenderOgOptions {
  /** Optional zlib deflate compressor (e.g. Node `zlib.deflateSync`) for compact embedded 3D raster layers. */
  deflate?: (raw: Uint8Array) => Uint8Array;
  /** Render resolution scale for 3D software rasterization (default 1 = 1200x532; browser previews can pass 0.5). */
  rasterScale?: number;
  /** When true, omits the bottom metadata footer bar and outputs a clean 1200x532 stage preview (used by Explore cards). */
  stageOnly?: boolean;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function fmt(n: number): string {
  return Number(n.toFixed(2)).toString();
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb >= 10 ? `${kb.toFixed(0)} KB` : `${kb.toFixed(1)} KB`;
}

function rgbaToSvg(color: number[] | undefined, alphaMul = 1): { color: string; opacity: number } {
  const [r = 0, g = 0, b = 0, a = 0] = color ?? [];
  const rr = Math.round(clamp(r, 0, 1) * 255);
  const gg = Math.round(clamp(g, 0, 1) * 255);
  const bb = Math.round(clamp(b, 0, 1) * 255);
  const op = clamp(a * alphaMul, 0, 1);
  return { color: `rgb(${rr},${gg},${bb})`, opacity: +op.toFixed(4) };
}

function shadedRgba(color: number[] | undefined, shade: number): number[] {
  const [r = 0, g = 0, b = 0, a = 0] = color ?? [];
  const light = (v: number) => (shade <= 1 ? v * shade : v + (1 - v) * Math.min(1, (shade - 1) * 0.6));
  return [clamp(light(r), 0, 1), clamp(light(g), 0, 1), clamp(light(b), 0, 1), a];
}

function isContinuousCorner(style: unknown): style is CornerStyle {
  return style === "continuous" || style === "squircle";
}

function parseOptionalTheme(raw: unknown): Theme | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const checked = checkTheme(raw);
  return checked.issues.length === 0 ? checked.theme : undefined;
}

function defaultFallbackColorResolver(appearance: Appearance): ColorResolver {
  const dark = appearance === "dark";
  return (token: string): RGBA => {
    const t = token.toLowerCase();
    if (t.includes("surface.page") || t.includes("surfaces.page") || t.includes("canvas")) return dark ? [0.05, 0.06, 0.09, 1] : [0.97, 0.97, 0.98, 1];
    if (t.includes("surface") || t.includes("card")) return dark ? [0.11, 0.13, 0.17, 1] : [1, 1, 1, 1];
    if (t.includes("border") || t.includes("hairline")) return dark ? [0.22, 0.25, 0.31, 1] : [0.87, 0.89, 0.92, 1];
    if (t.includes("accent") || t.includes("primary") || t.includes("blue")) return [0.15, 0.39, 0.92, 1];
    if (t.includes("green") || t.includes("success")) return [0.09, 0.64, 0.29, 1];
    if (t.includes("amber") || t.includes("gold") || t.includes("yellow")) return [0.85, 0.47, 0.02, 1];
    if (t.includes("red") || t.includes("danger") || t.includes("coral")) return [0.86, 0.15, 0.15, 1];
    if (t.includes("white") || t.includes("onaccent") || t.includes("inverse")) return [1, 1, 1, 1];
    if (t.includes("muted") || t.includes("secondary")) return dark ? [0.64, 0.67, 0.73, 1] : [0.42, 0.45, 0.5, 1];
    if (t.includes("text") || t.includes("ink")) return dark ? [0.95, 0.96, 0.98, 1] : [0.06, 0.07, 0.09, 1];
    return dark ? [0.7, 0.74, 0.82, 1] : [0.25, 0.28, 0.34, 1];
  };
}

function makeColorResolver(theme: Theme | undefined, appearance: Appearance): ColorResolver {
  const fallback = defaultFallbackColorResolver(appearance);
  if (!theme) return fallback;
  const themed = themeColorResolver(theme, appearance);
  return (token: string) => {
    const resolved = themed(token);
    if (resolved) return resolved;
    return fallback(token);
  };
}

function mustParseDocument(raw: unknown): Document {
  const checked = checkDocument(raw);
  if (!checked.doc) {
    throw new Error(checked.issues[0]?.message ?? "Invalid .agim document");
  }
  return checked.doc;
}

export function extractShareMetadata(payload: SharePayload): OgMetadata {
  const doc = mustParseDocument(payload.doc.raw);
  const rawJson = JSON.stringify(payload.doc.raw);
  const byteLength = new TextEncoder().encode(rawJson).byteLength;
  const sizeLabel = `${formatByteSize(byteLength)} .agim`;

  const kindKey: OgMetadata["kindKey"] = doc.scene3d
    ? "scene3d"
    : doc.component
      ? "component"
      : "animation";
  const kindLabel = kindKey === "scene3d" ? "3D SCENE" : kindKey === "component" ? "COMPONENT" : "ANIMATION";

  const activeLabel =
    kindKey === "scene3d"
      ? (payload.state && doc.scene3d?.states?.[payload.state] ? payload.state : doc.scene3d?.initialState ?? "resting")
      : kindKey === "component"
        ? (payload.state && doc.component?.states?.[payload.state] ? payload.state : "default")
        : (payload.timeline && doc.timelines[payload.timeline] ? payload.timeline : Object.keys(doc.timelines)[0] ?? "timeline");

  const defaultAppearance: Appearance =
    payload.appearance ??
    (doc.scene3d?.environment === "dramaticDark" ? "dark" : "light");

  const docText = typeof doc.doc === "string" && doc.doc.trim()
    ? doc.doc.trim()
    : typeof doc.component?.doc === "string" && doc.component.doc.trim()
      ? doc.component.doc.trim()
      : "";

  const subtitle = docText
    ? truncateText(docText, 64)
    : `${kindKey === "scene3d" ? "Interactive 3D scene" : kindKey === "component" ? "Declarative component" : "Declarative animation"} · ${activeLabel}`;

  const description = docText
    ? `${truncateText(docText, 120)} (${sizeLabel} — open in Agimator Studio)`
    : `Interactive ${kindKey === "scene3d" ? "3D scene" : kindKey === "component" ? "component" : "animation"} (${sizeLabel}) — inspect, play, and export in Agimator Studio.`;

  return {
    title: doc.name || payload.doc.name || "Untitled",
    description,
    kindLabel,
    kindKey,
    subtitle,
    sizeLabel,
    byteLength,
    appearance: defaultAppearance,
  };
}

// ============================================================================
// Proportional Text Measurer & Wrapper (for Node SVG component layout)
// ============================================================================

interface ResolvedFontStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  letterSpacing: number;
}

function resolveFontStyle(theme: Theme | undefined, token: string): ResolvedFontStyle {
  const ts = theme ? themeTextStyle(theme, token, "web") : undefined;
  if (ts) {
    const w = typeof ts.weight === "number" ? ts.weight : Number(ts.weight) || 400;
    const family = ts.family?.trim();
    return {
      fontFamily: family || OG_SANS_FONT,
      fontSize: ts.size,
      fontWeight: w,
      lineHeight: ts.lineHeight,
      letterSpacing: ts.tracking ?? 0,
    };
  }
  return { fontFamily: OG_SANS_FONT, fontSize: 15, fontWeight: 600, lineHeight: 20, letterSpacing: 0 };
}

function charAdvanceEm(ch: string): number {
  if (ch === " ") return 0.27;
  if ("ijlI|!'.,:;`".includes(ch)) return 0.26;
  if ("ftfr()[]{}/\\".includes(ch)) return 0.36;
  if ("mwMW".includes(ch)) return 0.86;
  if (ch >= "A" && ch <= "Z") return 0.67;
  if (ch >= "0" && ch <= "9") return 0.59;
  if (ch === "-" || ch === "_") return 0.45;
  return 0.54;
}

function measureLinePx(line: string, style: ResolvedFontStyle): number {
  if (!line) return 0;
  const weightBoost = style.fontWeight >= 700 ? 1.05 : style.fontWeight >= 600 ? 1.025 : 1;
  let width = 0;
  for (let i = 0; i < line.length; i += 1) {
    width += charAdvanceEm(line[i]!) * style.fontSize * weightBoost;
    if (i > 0) width += style.letterSpacing;
  }
  return width;
}

function wrapTextLines(text: string, style: ResolvedFontStyle, maxWidth: number, maxLines?: number): string[] {
  const paragraphs = text.split("\n");
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push("");
      continue;
    }
    if (maxWidth <= 0 || measureLinePx(para, style) <= maxWidth + 0.5) {
      lines.push(para);
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = "";
    for (const part of words) {
      const candidate = current ? current + part : part;
      if (current && measureLinePx(candidate.trimEnd(), style) > maxWidth + 0.5) {
        lines.push(current.trimEnd());
        current = part.trimStart();
      } else {
        current = candidate;
      }
    }
    if (current.trimEnd()) lines.push(current.trimEnd());
  }
  if (maxLines && maxLines > 0 && lines.length > maxLines) {
    const clipped = lines.slice(0, maxLines);
    const last = clipped[maxLines - 1] ?? "";
    clipped[maxLines - 1] = last.length > 1 ? `${last.slice(0, -1)}…` : "…";
    return clipped;
  }
  return lines.length > 0 ? lines : [""];
}

function createNodeTextMeasurer(theme: Theme | undefined): TextMeasurer {
  return (text, styleToken, maxWidth, hugLines = false): [number, number] => {
    const style = resolveFontStyle(theme, styleToken);
    if (!text) return [0, style.lineHeight];
    const singleW = measureLinePx(text, style);
    if (maxWidth <= 0 || singleW <= maxWidth) {
      return [singleW, style.lineHeight];
    }
    const lines = wrapTextLines(text, style, maxWidth);
    const widest = Math.min(maxWidth, Math.max(...lines.map((l) => measureLinePx(l, style)), 0));
    return [hugLines ? widest : maxWidth, Math.max(style.lineHeight, lines.length * style.lineHeight)];
  };
}

// ============================================================================
// Component SVG Renderer
// ============================================================================

function paintWallGradientDef(
  id: string,
  geometry: SolidGeometry,
  color: number[] | undefined,
  dx: number,
  dy: number,
): string | null {
  const strips = geometry.walls;
  if (strips.length === 0) return null;
  const centers = strips.map((strip) => [
    strip.points.reduce((sum, p) => sum + p[0], 0) / strip.points.length + dx,
    strip.points.reduce((sum, p) => sum + p[1], 0) / strip.points.length + dy,
  ] as const);
  const meanX = centers.reduce((sum, c) => sum + c[0], 0) / centers.length;
  const meanY = centers.reduce((sum, c) => sum + c[1], 0) / centers.length;
  let xx = 0, xy = 0, yy = 0;
  for (const [x, y] of centers) {
    xx += (x - meanX) * (x - meanX);
    xy += (x - meanX) * (y - meanY);
    yy += (y - meanY) * (y - meanY);
  }
  const angle = centers.length > 1 ? 0.5 * Math.atan2(2 * xy, xx - yy) : 0;
  const ax = Math.cos(angle), ay = Math.sin(angle);
  const along = (x: number, y: number) => (x - meanX) * ax + (y - meanY) * ay;
  const extents = strips.flatMap((s) => s.points.map((p) => along(p[0] + dx, p[1] + dy)));
  const low = Math.min(...extents);
  const high = Math.max(...extents);
  const span = Math.max(high - low, 1e-6);
  const samples = centers
    .map((c, idx) => [(along(c[0], c[1]) - low) / span, strips[idx]!.shade] as const)
    .sort((a, b) => a[0] - b[0]);

  const shadeAt = (t: number) => {
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    if (t <= first[0]) return first[1];
    if (t >= last[0]) return last[1];
    const index = samples.findIndex((s) => s[0] >= t);
    const a = samples[index - 1]!;
    const b = samples[index]!;
    const amt = b[0] - a[0] < 1e-9 ? 0 : (t - a[0]) / (b[0] - a[0]);
    return a[1] + (b[1] - a[1]) * amt;
  };

  const stopCount = 12;
  const stops: string[] = [];
  for (let i = 0; i < stopCount; i += 1) {
    const t = i / (stopCount - 1);
    const c = rgbaToSvg(shadedRgba(color, shadeAt(t)));
    stops.push(`<stop offset="${fmt(t)}" stop-color="${c.color}" stop-opacity="${c.opacity}" />`);
  }
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${fmt(meanX + ax * low)}" y1="${fmt(meanY + ay * low)}" x2="${fmt(meanX + ax * high)}" y2="${fmt(meanY + ay * high)}">${stops.join("")}</linearGradient>`;
}

function buildBoxGradientDef(id: string, gradient: number[], w: number, h: number): string | null {
  if (gradient.length < 15 || w <= 0 || h <= 0) return null;
  const [radial, sx, sy, ex, ey] = gradient as [number, number, number, number, number];
  const stops: string[] = [];
  for (let i = 5; i + 4 < gradient.length; i += 5) {
    const c = rgbaToSvg(gradient.slice(i + 1, i + 5));
    stops.push(`<stop offset="${fmt(gradient[i]!)}" stop-color="${c.color}" stop-opacity="${c.opacity}" />`);
  }
  if (radial === 1) {
    const rx = Math.abs(ex - sx) * w;
    const ry = Math.abs(ey - sy) * h;
    if (rx <= 0 || ry <= 0) return null;
    return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${fmt(rx)} 0 0 ${fmt(ry)} ${fmt(sx * w)} ${fmt(sy * h)})">${stops.join("")}</radialGradient>`;
  }
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${fmt(sx * w)}" y1="${fmt(sy * h)}" x2="${fmt(ex * w)}" y2="${fmt(ey * h)}">${stops.join("")}</linearGradient>`;
}

function shapeOutlinePath(w: number, h: number, corners: number[], oval: boolean, cornerStyle: unknown, inset = 0): string {
  const x0 = inset;
  const y0 = inset;
  const bw = Math.max(0, w - inset * 2);
  const bh = Math.max(0, h - inset * 2);
  if (oval) {
    const cx = w / 2;
    const rx = bw / 2;
    const ry = bh / 2;
    return `M${fmt(cx)} ${fmt(y0)} A${fmt(rx)} ${fmt(ry)} 0 1 1 ${fmt(cx)} ${fmt(y0 + bh)} A${fmt(rx)} ${fmt(ry)} 0 1 1 ${fmt(cx)} ${fmt(y0)} Z`;
  }
  const adjusted = corners.map((c) => Math.max(0, c - inset));
  const style: CornerStyle = isContinuousCorner(cornerStyle) ? cornerStyle : "circular";
  return outlineSvg(roundedRectOutline(x0, y0, bw, bh, adjusted, style));
}

function renderComponentStage(
  doc: Document,
  comp: RawComponent,
  theme: Theme | undefined,
  appearance: Appearance,
  preferredState?: string | null,
): { defs: string; body: string } {
  const resolveColor = makeColorResolver(theme, appearance);
  const props = resolveProps(comp);
  const state =
    preferredState && comp.states[preferredState]
      ? preferredState
      : componentState(comp, props, { pressed: false, hovered: false, focused: false });
  const looks = componentLooks(comp, props, state, resolveColor, theme);
  const parts = componentParts(comp);
  const measure = createNodeTextMeasurer(theme);
  const rootSize = componentRootSize(comp, props);
  const offerW = typeof rootSize.width === "number" ? rootSize.width : 520;
  const offerH = typeof rootSize.height === "number" ? rootSize.height : 0;
  const { frames } = layoutComponent(comp, props, [offerW, offerH], measure, theme);

  const defs: string[] = [];
  let defSeq = 0;
  const nextId = (prefix: string) => `og-${prefix}-${++defSeq}`;

  // Build parent -> children map in declaration order
  const childrenByParent = new Map<string | null, PartInfo[]>();
  for (const part of parts.values()) {
    const key = part.parent ?? null;
    const list = childrenByParent.get(key) ?? [];
    list.push(part);
    childrenByParent.set(key, list);
  }

  // Compute component bounds across all rendered roots
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const expandBounds = (x0: number, y0: number, x1: number, y1: number) => {
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  };

  const scanBounds = (part: PartInfo, ox: number, oy: number) => {
    const look = looks[part.name];
    const frame = frames[part.name];
    if (!look || !frame) return;
    if (look.present === 0 || (typeof look.opacity === "number" && look.opacity <= 0.001)) return;
    const tx = ox + frame[0] + (typeof look.translateX === "number" ? look.translateX : 0);
    const ty = oy + frame[1] + (typeof look.translateY === "number" ? look.translateY : 0);
    const w = frame[2];
    const h = frame[3];
    const extrude = typeof look.extrude === "number" ? look.extrude : 0;
    const shR = typeof look.shadowRadius === "number" ? look.shadowRadius : 0;
    const shX = typeof look.shadowOffsetX === "number" ? look.shadowOffsetX : 0;
    const shY = typeof look.shadowOffsetY === "number" ? look.shadowOffsetY : 0;
    expandBounds(tx - shR * 0.5 + Math.min(0, shX), ty - shR * 0.5 + Math.min(0, shY), tx + w + shR * 0.5 + Math.max(0, shX), ty + h + extrude + shR * 0.6 + Math.max(0, shY));
    for (const child of childrenByParent.get(part.name) ?? []) {
      scanBounds(child, tx, ty);
    }
  };
  for (const root of childrenByParent.get(null) ?? []) scanBounds(root, 0, 0);
  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 240; maxY = 80;
  }

  const num = (look: Look, k: string, fb: number) => (typeof look[k] === "number" ? (look[k] as number) : fb);

  const renderPart = (part: PartInfo): string => {
    const look = looks[part.name];
    const frame: LayoutFrame | undefined = frames[part.name];
    if (!look || !frame) return "";
    if (look.present === 0) return "";
    const opacity = num(look, "opacity", 1);
    if (opacity <= 0.001) return "";

    const [fx, fy, w, h] = frame;
    const tx = num(look, "translateX", 0);
    const ty = num(look, "translateY", 0);
    const rotDeg = (num(look, "rotate", 0) * 180) / Math.PI;
    const sc = num(look, "scale", 1);
    const sx = sc * num(look, "scaleX", 1);
    const sy = sc * num(look, "scaleY", 1);
    const ax = num(look, "anchorX", 0.5) * w;
    const ay = num(look, "anchorY", 0.5) * h;

    const tfParts: string[] = [];
    if (fx + tx !== 0 || fy + ty !== 0) tfParts.push(`translate(${fmt(fx + tx)} ${fmt(fy + ty)})`);
    if (rotDeg !== 0 || sx !== 1 || sy !== 1) {
      tfParts.push(`translate(${fmt(ax)} ${fmt(ay)})`);
      if (rotDeg !== 0) tfParts.push(`rotate(${fmt(rotDeg)})`);
      if (sx !== 1 || sy !== 1) tfParts.push(`scale(${fmt(sx)} ${fmt(sy)})`);
      tfParts.push(`translate(${fmt(-ax)} ${fmt(-ay)})`);
    }
    const gAttrs = [
      tfParts.length > 0 ? `transform="${tfParts.join(" ")}"` : "",
      opacity < 0.999 ? `opacity="${fmt(opacity)}"` : "",
    ].filter(Boolean).join(" ");

    const children = childrenByParent.get(part.name) ?? [];
    // Liquid goo (spec components §3.10): childless solid children merge into one smooth-min silhouette under the rest.
    const blendRadius = part.type === "group" || part.type === "rect" ? num(look, "blendRadius", 0) : 0;
    const blended = new Set<string>();
    let gooMarkup = "";
    if (blendRadius > 0) {
      const shapes = [];
      let gooFill: number[] | undefined;
      for (const child of children) {
        if ((child.type !== "rect" && child.type !== "ellipse") || (childrenByParent.get(child.name)?.length ?? 0) > 0) continue;
        blended.add(child.name);
        const childLook = looks[child.name];
        const childFrame = frames[child.name];
        if (!childLook || !childFrame || childFrame[2] <= 0 || childFrame[3] <= 0 || childLook.present === 0 || num(childLook, "opacity", 1) <= 0) continue;
        shapes.push(gooShape(child.type, childFrame, childLook));
        gooFill ??= childLook.fill as number[] | undefined;
      }
      const goo = rgbaToSvg(gooFill);
      const d = shapes.length > 0 ? gooPathData(gooContours(shapes, blendRadius)) : "";
      if (d && goo.opacity > 0.001) gooMarkup = `<path d="${d}" fill="${goo.color}" fill-opacity="${goo.opacity}" fill-rule="evenodd" />`;
    }
    const childMarkup = gooMarkup + children.filter((child) => !blended.has(child.name)).map(renderPart).join("");

    if (part.type === "group") {
      return `<g ${gAttrs}>${childMarkup}</g>`;
    }

    if (part.type === "rect" || part.type === "ellipse") {
      const oval = part.type === "ellipse";
      const corners = (Array.isArray(look.cornerRadius) ? look.cornerRadius : [0, 0, 0, 0]) as number[];
      const anchorX = num(look, "anchorX", 0.5);
      const anchorY = num(look, "anchorY", 0.5);
      const extrude = num(look, "extrude", 0);
      const extrudeRest = num(look, "extrudeRest", 0);
      const tiltX = num(look, "tiltX", 0);
      const tiltY = num(look, "tiltY", 0);
      const viewAngle = num(look, "viewAngle", Math.PI / 6);
      const perspective = num(look, "perspective", 0);
      const lit = num(look, "lit", 1) !== 0;
      const cornerStyle: CornerStyle = !oval && isContinuousCorner(look.cornerStyle) ? (look.cornerStyle as CornerStyle) : "circular";

      const geom = solidGeometry(w, h, corners, anchorX, anchorY, extrude, extrudeRest, tiltX, tiltY, viewAngle, oval, perspective, lit, cornerStyle);
      const outlineD = geom.outline.length > 2
        ? `${geom.outline.map(([px, py], i) => `${i === 0 ? "M" : "L"}${fmt(px + anchorX * w)} ${fmt(py + anchorY * h)}`).join(" ")} Z`
        : "";

      const pieces: string[] = [];

      // Shadow
      const shadowOp = num(look, "shadowOpacity", 0);
      if (shadowOp > 0.001 && outlineD) {
        const shColor = rgbaToSvg(look.shadowColor as number[] | undefined, shadowOp);
        const shBlur = Math.max(0.5, num(look, "shadowRadius", 0) * 0.45);
        const shOx = num(look, "shadowOffsetX", 0);
        const shOy = num(look, "shadowOffsetY", 0);
        const fId = nextId("sh");
        defs.push(`<filter id="${fId}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${fmt(shBlur)}" /></filter>`);
        pieces.push(`<path d="${outlineD}" transform="translate(${fmt(shOx)} ${fmt(shOy)})" fill="${shColor.color}" fill-opacity="${shColor.opacity}" filter="url(#${fId})" />`);
      }

      // Extruded 2.5D walls
      if (extrude > 0 && outlineD) {
        const wallGradId = nextId("wall");
        const wallDef = paintWallGradientDef(wallGradId, geom, look.extrudeFill as number[] | undefined, anchorX * w, anchorY * h);
        if (wallDef) {
          defs.push(wallDef);
          pieces.push(`<path d="${outlineD}" fill="url(#${wallGradId})" />`);
        } else {
          const wc = rgbaToSvg(look.extrudeFill as number[] | undefined);
          if (wc.opacity > 0.001) {
            pieces.push(`<path d="${outlineD}" fill="${wc.color}" fill-opacity="${wc.opacity}" />`);
          }
        }
      }

      // Back face if tilted past 90deg
      if (geom.back && geom.back.points.length > 2) {
        const backD = `${geom.back.points.map(([px, py], i) => `${i === 0 ? "M" : "L"}${fmt(px + anchorX * w)} ${fmt(py + anchorY * h)}`).join(" ")} Z`;
        const bc = rgbaToSvg(shadedRgba((look.backFill ?? look.fill) as number[] | undefined, geom.back.shade));
        pieces.push(`<path d="${backD}" fill="${bc.color}" fill-opacity="${bc.opacity}" />`);
      }

      // Front face
      if (geom.facing) {
        const [a, b, c, d, mx, my] = geom.face;
        const faceTf = `matrix(${fmt(a)} ${fmt(b)} ${fmt(c)} ${fmt(d)} ${fmt(mx)} ${fmt(my)})`;
        const faceD = shapeOutlinePath(w, h, corners, oval, cornerStyle, 0);
        const faceFill = rgbaToSvg(shadedRgba(look.fill as number[] | undefined, geom.faceShade));
        const faceParts: string[] = [];

        if (faceFill.opacity > 0.001) {
          faceParts.push(`<path d="${faceD}" fill="${faceFill.color}" fill-opacity="${faceFill.opacity}" />`);
        }

        const gradArr = Array.isArray(look.gradient) ? (look.gradient as number[]) : [];
        if (gradArr.length >= 15) {
          const gId = nextId("grad");
          const gDef = buildBoxGradientDef(gId, gradArr, w, h);
          if (gDef) {
            defs.push(gDef);
            faceParts.push(`<path d="${faceD}" fill="url(#${gId})" />`);
          }
        }

        const strokeW = num(look, "strokeWidth", 0);
        if (strokeW > 0) {
          const scColor = rgbaToSvg(look.stroke as number[] | undefined);
          if (scColor.opacity > 0.001) {
            const inset = look.strokeAlign === "center" ? 0 : strokeW / 2;
            const stD = shapeOutlinePath(w, h, corners, oval, cornerStyle, inset);
            const pieces = solidTrimPieces(look);
            const dashAttr = trimDash(pieces);
            if (pieces.length > 0) faceParts.push(`<path d="${stD}" fill="none" stroke="${scColor.color}" stroke-opacity="${scColor.opacity}" stroke-width="${fmt(strokeW)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`);
          }
        }

        if (childMarkup) {
          if (num(look, "clip", 0) !== 0) {
            const clipId = nextId("clip");
            defs.push(`<clipPath id="${clipId}"><path d="${faceD}" /></clipPath>`);
            faceParts.push(`<g clip-path="url(#${clipId})">${childMarkup}</g>`);
          } else {
            faceParts.push(childMarkup);
          }
        }

        pieces.push(`<g transform="${faceTf}">${faceParts.join("")}</g>`);
      }

      return `<g ${gAttrs}>${pieces.join("")}</g>`;
    }

    if (part.type === "path") {
      const d = resolvedPathData(look);
      const vb = Array.isArray(look.viewBox) ? (look.viewBox as number[]) : [0, 0, w, h];
      const [vx = 0, vy = 0, vw = w || 24, vh = h || 24] = vb;
      if (!d || vw <= 0 || vh <= 0) return "";
      const fit = Math.min(w / vw, h / vh);
      const ox = (w - vw * fit) / 2 - vx * fit;
      const oy = (h - vh * fit) / 2 - vy * fit;
      const fillC = rgbaToSvg(look.fill as number[] | undefined);
      const strokeW = num(look, "strokeWidth", 0);
      const strokeC = rgbaToSvg(look.stroke as number[] | undefined);
      const trimPieces = pathTrimSegments(look);
      const dashAttr = trimDash(trimPieces);
      const strokeAttr = strokeW > 0 && trimPieces.length > 0 && strokeC.opacity > 0.001
        ? ` stroke="${strokeC.color}" stroke-opacity="${strokeC.opacity}" stroke-width="${fmt(strokeW / (fit || 1))}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}`
        : "";
      let gradOverlay = "";
      const gradArr = Array.isArray(look.gradient) ? (look.gradient as number[]) : [];
      if (gradArr.length >= 15 && fit > 0) {
        const gId = nextId("pgrad");
        const boxW = w / fit;
        const boxH = h / fit;
        const boxTx = -ox / fit;
        const boxTy = -oy / fit;
        const [radial, sx, sy, ex, ey] = gradArr as [number, number, number, number, number];
        const stops: string[] = [];
        for (let i = 5; i + 4 < gradArr.length; i += 5) {
          const c = rgbaToSvg(gradArr.slice(i + 1, i + 5));
          stops.push(`<stop offset="${fmt(gradArr[i]!)}" stop-color="${c.color}" stop-opacity="${c.opacity}" />`);
        }
        if (radial === 1) {
          const rx = Math.abs(ex - sx) * boxW;
          const ry = Math.abs(ey - sy) * boxH;
          if (rx > 0 && ry > 0) {
            defs.push(`<radialGradient id="${gId}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${fmt(rx)} 0 0 ${fmt(ry)} ${fmt(boxTx + sx * boxW)} ${fmt(boxTy + sy * boxH)})">${stops.join("")}</radialGradient>`);
            gradOverlay = `<path d="${escapeXml(d)}" fill="url(#${gId})" />`;
          }
        } else {
          defs.push(`<linearGradient id="${gId}" gradientUnits="userSpaceOnUse" x1="${fmt(sx)}" y1="${fmt(sy)}" x2="${fmt(ex)}" y2="${fmt(ey)}" gradientTransform="matrix(${fmt(boxW)} 0 0 ${fmt(boxH)} ${fmt(boxTx)} ${fmt(boxTy)})">${stops.join("")}</linearGradient>`);
          gradOverlay = `<path d="${escapeXml(d)}" fill="url(#${gId})" />`;
        }
      }
      return `<g ${gAttrs}><g transform="translate(${fmt(ox)} ${fmt(oy)}) scale(${fmt(fit)})"><path d="${escapeXml(d)}" fill="${fillC.opacity > 0.001 ? fillC.color : "none"}" fill-opacity="${fillC.opacity}"${strokeAttr} />${gradOverlay}</g></g>`;
    }

    if (part.type === "text") {
      const text = typeof look.text === "string" ? look.text : "";
      if (!text) return "";
      const styleToken = typeof look.style === "string" ? look.style : "";
      const fs = resolveFontStyle(theme, styleToken);
      const color = rgbaToSvg(look.color as number[] | undefined);
      const align = typeof look.textAlign === "string" ? look.textAlign : "left";
      const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
      const xPos = align === "center" ? w / 2 : align === "right" ? w : 0;
      const maxLines = typeof look.maxLines === "number" ? look.maxLines : undefined;
      const lines = wrapTextLines(text, fs, w > 0 ? w : 1000, maxLines);
      const totalH = lines.length * fs.lineHeight;
      const startY = (h - totalH) / 2 + fs.lineHeight * 0.5 + fs.fontSize * 0.36;
      const weight = fs.fontWeight >= 700 ? 700 : fs.fontWeight >= 550 ? 600 : 400;
      const lsAttr = fs.letterSpacing !== 0 ? ` letter-spacing="${fmt(fs.letterSpacing)}"` : "";
      const tspans = lines
        .map((line, i) => `<tspan x="${fmt(xPos)}" y="${fmt(startY + i * fs.lineHeight)}">${escapeXml(line)}</tspan>`)
        .join("");
      return `<g ${gAttrs}><text font-family="${escapeXml(fs.fontFamily)}" font-weight="${weight}" font-size="${fmt(fs.fontSize)}" fill="${color.color}" fill-opacity="${color.opacity}" text-anchor="${anchor}"${lsAttr}>${tspans}</text></g>`;
    }

    return "";
  };

  const renderedRoots = (childrenByParent.get(null) ?? []).map(renderPart).join("");
  const contentW = Math.max(24, maxX - minX);
  const contentH = Math.max(24, maxY - minY);
  const padX = 110;
  const padY = 64;
  const scale = clamp(Math.min((CARD_W - padX * 2) / contentW, (STAGE_H - padY * 2) / contentH), 0.55, 2.35);
  const offsetX = (CARD_W - contentW * scale) / 2 - minX * scale;
  const offsetY = (STAGE_H - contentH * scale) / 2 - minY * scale;

  return {
    defs: defs.join(""),
    body: `<g transform="translate(${fmt(offsetX)} ${fmt(offsetY)}) scale(${fmt(scale)})">${renderedRoots}</g>`,
  };
}

// ============================================================================
// 3D Scene PBR Software SVG Renderer
// ============================================================================

type Mat4 = Float32Array;

function mat4Identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] =
        a[0 * 4 + r]! * b[c * 4 + 0]! +
        a[1 * 4 + r]! * b[c * 4 + 1]! +
        a[2 * 4 + r]! * b[c * 4 + 2]! +
        a[3 * 4 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

function mat4Perspective(fovDeg: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(((fovDeg * Math.PI) / 180) * 0.5);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / Math.max(aspect, 0.001);
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

function mat4LookAt(eye: Vec3, center: Vec3, up: Vec3 = [0, 1, 0]): Mat4 {
  let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const m = new Float32Array(16);
  m[0] = xx; m[1] = yx; m[2] = zx;
  m[4] = xy; m[5] = yy; m[6] = zy;
  m[8] = xz; m[9] = yz; m[10] = zz;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

function mat4TRS(
  tx: number, ty: number, tz: number,
  rx: number, ry: number, rz: number,
  sx: number, sy: number, sz: number,
): Mat4 {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);
  const r00 = cz * cy;
  const r01 = cz * syr * sxr - szr * cx;
  const r02 = cz * syr * cx + szr * sxr;
  const r10 = szr * cy;
  const r11 = szr * syr * sxr + cz * cx;
  const r12 = szr * syr * cx - cz * sxr;
  const r20 = -syr;
  const r21 = cy * sxr;
  const r22 = cy * cx;
  const m = new Float32Array(16);
  m[0] = r00 * sx; m[1] = r10 * sx; m[2] = r20 * sx;
  m[4] = r01 * sy; m[5] = r11 * sy; m[6] = r21 * sy;
  m[8] = r02 * sz; m[9] = r12 * sz; m[10] = r22 * sz;
  m[12] = tx; m[13] = ty; m[14] = tz; m[15] = 1;
  return m;
}

function mat3NormalFromMat4(m: Mat4): Float32Array {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!;
  const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!;
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  let det = a00 * b01 + a01 * b11 + a02 * b21;
  if (Math.abs(det) < 1e-8) return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  det = 1 / det;
  return new Float32Array([
    b01 * det, b11 * det, b21 * det,
    (-a22 * a01 + a02 * a21) * det, (a22 * a00 - a02 * a20) * det, (-a21 * a00 + a01 * a20) * det,
    (a12 * a01 - a02 * a11) * det, (-a12 * a00 + a02 * a10) * det, (a11 * a00 - a01 * a10) * det,
  ]);
}

interface CpuSubMesh {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  materialSlot: number;
}

function indexedToCpu(m: Scene3DIndexedMesh): CpuSubMesh {
  return { positions: m.positions, normals: m.normals, uvs: m.uvs, indices: m.indices, materialSlot: m.materialSlot };
}

function buildCpuBox(w: number, h: number, d: number, chamferRadius = 0): CpuSubMesh[] {
  const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
  const r = Math.max(0, Math.min(chamferRadius, hw * 0.98, hh * 0.98, hd * 0.98));
  if (r <= 1e-5) {
    const faces: Array<{ pos: number[]; norm: Vec3; slot: number }> = [
      { pos: [-hw, -hh, hd, hw, -hh, hd, hw, hh, hd, -hw, hh, hd], norm: [0, 0, 1], slot: 0 },
      { pos: [hw, -hh, hd, hw, -hh, -hd, hw, hh, -hd, hw, hh, hd], norm: [1, 0, 0], slot: 1 },
      { pos: [hw, -hh, -hd, -hw, -hh, -hd, -hw, hh, -hd, hw, hh, -hd], norm: [0, 0, -1], slot: 2 },
      { pos: [-hw, -hh, -hd, -hw, -hh, hd, -hw, hh, hd, -hw, hh, -hd], norm: [-1, 0, 0], slot: 3 },
      { pos: [-hw, hh, hd, hw, hh, hd, hw, hh, -hd, -hw, hh, -hd], norm: [0, 1, 0], slot: 4 },
      { pos: [-hw, -hh, -hd, hw, -hh, -hd, hw, -hh, hd, -hw, -hh, hd], norm: [0, -1, 0], slot: 5 },
    ];
    return faces.map((f) => ({
      positions: f.pos,
      normals: [...f.norm, ...f.norm, ...f.norm, ...f.norm],
      uvs: [0, 1, 1, 1, 1, 0, 0, 0],
      indices: [0, 1, 2, 0, 2, 3],
      materialSlot: f.slot,
    }));
  }
  const ix = Math.max(0, hw - r), iy = Math.max(0, hh - r), iz = Math.max(0, hd - r);
  const stops = (half: number, inner: number) => {
    const k = 2;
    const raw: number[] = [];
    for (let i = 0; i <= k; i++) raw.push(-half + (r * i) / k);
    if (inner > 1e-5) raw.push(0);
    for (let i = 0; i <= k; i++) raw.push(inner + (r * i) / k);
    const out: number[] = [];
    for (const v of raw) if (out.length === 0 || Math.abs(v - out.at(-1)!) > 1e-6) out.push(v);
    return out;
  };
  const xs = stops(hw, ix), ys = stops(hh, iy), zs = stops(hd, iz);
  const project = (px: number, py: number, pz: number, fb: Vec3) => {
    const cx = clamp(px, -ix, ix), cy = clamp(py, -iy, iy), cz = clamp(pz, -iz, iz);
    let dx = px - cx, dy = py - cy, dz = pz - cz;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-7) { dx /= len; dy /= len; dz /= len; } else { [dx, dy, dz] = fb; }
    return { p: [cx + dx * r, cy + dy * r, cz + dz * r] as Vec3, n: [dx, dy, dz] as Vec3 };
  };
  const face = (us: number[], vs: number[], toP: (u: number, v: number) => Vec3, fb: Vec3, slot: number): CpuSubMesh => {
    const cols = us.length, rows = vs.length;
    const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
    const u0 = us[0]!, uSpan = Math.max(us.at(-1)! - u0, 1e-5);
    const v0 = vs[0]!, vSpan = Math.max(vs.at(-1)! - v0, 1e-5);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const raw = toP(us[i]!, vs[j]!);
        const { p, n } = project(raw[0], raw[1], raw[2], fb);
        positions.push(p[0], p[1], p[2]);
        normals.push(n[0], n[1], n[2]);
        uvs.push((us[i]! - u0) / uSpan, 1 - (vs[j]! - v0) / vSpan);
      }
    }
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = j * cols + i, b = a + 1, c = a + cols, dd = c + 1;
        indices.push(a, b, dd, a, dd, c);
      }
    }
    return { positions, normals, uvs, indices, materialSlot: slot };
  };
  return [
    face(xs, ys, (u, v) => [u, v, hd], [0, 0, 1], 0),
    face([...zs].reverse(), ys, (u, v) => [hw, v, u], [1, 0, 0], 1),
    face([...xs].reverse(), ys, (u, v) => [u, v, -hd], [0, 0, -1], 2),
    face(zs, ys, (u, v) => [-hw, v, u], [-1, 0, 0], 3),
    face(xs, [...zs].reverse(), (u, v) => [u, hh, v], [0, 1, 0], 4),
    face(xs, zs, (u, v) => [u, -hh, v], [0, -1, 0], 5),
  ];
}

function buildCpuRoundedBoard(w: number, h: number, d: number, spineR: number, outerR: number, chamferR = 0): CpuSubMesh[] {
  const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
  const lr = Math.min(spineR, Math.min(w, h) * 0.45);
  const rr = Math.min(outerR, Math.min(w, h) * 0.45);
  const segs = 10;
  const ring: Array<[number, number]> = [];
  const addArc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
    for (let i = 0; i <= segs; i++) {
      const a = a0 + ((a1 - a0) * i) / segs;
      ring.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  addArc(hw - rr, -hh + rr, rr, -Math.PI / 2, 0);
  addArc(hw - rr, hh - rr, rr, 0, Math.PI / 2);
  addArc(-hw + lr, hh - lr, lr, Math.PI / 2, Math.PI);
  addArc(-hw + lr, -hh + lr, lr, Math.PI, Math.PI * 1.5);
  if (chamferR > 1e-5) {
    return evaluateExtrudeMesh(ring, d, chamferR, false).map(indexedToCpu);
  }
  const n = ring.length;
  const fPos = [0, 0, hd], fNorm = [0, 0, 1], fUv = [0.5, 0.5], fIdx: number[] = [];
  const bPos = [0, 0, -hd], bNorm = [0, 0, -1], bUv = [0.5, 0.5], bIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y] = ring[i]!;
    const u = (x + hw) / w, v = 1 - (y + hh) / h;
    fPos.push(x, y, hd); fNorm.push(0, 0, 1); fUv.push(u, v);
    bPos.push(x, y, -hd); bNorm.push(0, 0, -1); bUv.push(1 - u, v);
    const next = ((i + 1) % n) + 1;
    fIdx.push(0, i + 1, next);
    bIdx.push(0, next, i + 1);
  }
  const sPos: number[] = [], sNorm: number[] = [], sUv: number[] = [], sIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    const [x0, y0] = ring[i]!, [x1, y1] = ring[(i + 1) % n]!;
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
    const nx = dy / len, ny = -dx / len;
    const base = i * 4;
    sPos.push(x0, y0, hd, x1, y1, hd, x1, y1, -hd, x0, y0, -hd);
    sNorm.push(nx, ny, 0, nx, ny, 0, nx, ny, 0, nx, ny, 0);
    sUv.push(i / n, 0, (i + 1) / n, 0, (i + 1) / n, 1, i / n, 1);
    sIdx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  return [
    { positions: fPos, normals: fNorm, uvs: fUv, indices: fIdx, materialSlot: 0 },
    { positions: bPos, normals: bNorm, uvs: bUv, indices: bIdx, materialSlot: 1 },
    { positions: sPos, normals: sNorm, uvs: sUv, indices: sIdx, materialSlot: 2 },
  ];
}

function buildCpuPlane(w: number, h: number): CpuSubMesh[] {
  const hw = w * 0.5, hh = h * 0.5;
  return [{
    positions: [-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [0, 1, 1, 1, 1, 0, 0, 0],
    indices: [0, 1, 2, 0, 2, 3],
    materialSlot: 0,
  }];
}

function buildCpuCylinder(radius: number, height: number, segs = 56, chamferRadius = 0, flatShading = false): CpuSubMesh[] {
  const nSegs = clamp(Math.round(segs), 3, 56);
  const hh = height * 0.5;
  const bevel = Math.max(0, Math.min(chamferRadius, radius * 0.45, hh * 0.85));
  const capRadius = radius - bevel;
  const sidePos: number[] = [], sideNorm: number[] = [], sideUv: number[] = [], sideIdx: number[] = [];
  const topPos = [0, hh, 0], topNorm = [0, 1, 0], topUv = [0.5, 0.5], topIdx: number[] = [];
  const botPos = [0, -hh, 0], botNorm = [0, -1, 0], botUv = [0.5, 0.5], botIdx: number[] = [];

  const rings: Array<{ r: number; y: number; nr: number; ny: number; v: number }> = [];
  if (bevel > 1e-5) {
    const bSteps = flatShading ? 1 : 2;
    for (let s = 0; s <= bSteps; s++) {
      const a = (s / bSteps) * (Math.PI * 0.5);
      rings.push({ r: capRadius + bevel * Math.sin(a), y: -hh + bevel * (1 - Math.cos(a)), nr: Math.sin(a), ny: -Math.cos(a), v: 1 - (s / bSteps) * 0.18 });
    }
    for (let s = 0; s <= bSteps; s++) {
      const a = (s / bSteps) * (Math.PI * 0.5);
      rings.push({ r: capRadius + bevel * Math.cos(a), y: hh - bevel * (1 - Math.sin(a)), nr: Math.cos(a), ny: Math.sin(a), v: 0.18 - (s / bSteps) * 0.18 });
    }
  } else {
    rings.push({ r: radius, y: -hh, nr: 1, ny: 0, v: 1 });
    rings.push({ r: radius, y: hh, nr: 1, ny: 0, v: 0 });
  }
  for (let rIdx = 0; rIdx < rings.length; rIdx++) {
    const ring = rings[rIdx]!;
    for (let i = 0; i <= nSegs; i++) {
      const u = i / nSegs, a = u * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      sidePos.push(ca * ring.r, ring.y, sa * ring.r);
      sideNorm.push(ca * ring.nr, ring.ny, sa * ring.nr);
      sideUv.push(u, ring.v);
    }
  }
  const stride = nSegs + 1;
  for (let rIdx = 0; rIdx < rings.length - 1; rIdx++) {
    for (let i = 0; i < nSegs; i++) {
      const a = rIdx * stride + i, b = a + stride, c = a + 1, dd = b + 1;
      sideIdx.push(a, b, c, c, b, dd);
    }
  }
  for (let i = 0; i <= nSegs; i++) {
    const u = i / nSegs, a = u * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    topPos.push(ca * capRadius, hh, sa * capRadius); topNorm.push(0, 1, 0); topUv.push(0.5 + ca * 0.5, 0.5 + sa * 0.5);
    botPos.push(ca * capRadius, -hh, sa * capRadius); botNorm.push(0, -1, 0); botUv.push(0.5 + ca * 0.5, 0.5 - sa * 0.5);
    if (i < nSegs) {
      topIdx.push(0, i + 2, i + 1);
      botIdx.push(0, i + 1, i + 2);
    }
  }
  return [
    { positions: sidePos, normals: sideNorm, uvs: sideUv, indices: sideIdx, materialSlot: 0 },
    { positions: topPos, normals: topNorm, uvs: topUv, indices: topIdx, materialSlot: 1 },
    { positions: botPos, normals: botNorm, uvs: botUv, indices: botIdx, materialSlot: 2 },
  ];
}

function buildCpuSphere(radius: number, segs = 32, flatShading = false): CpuSubMesh[] {
  const lon = clamp(Math.round(segs), 8, 36);
  const lat = Math.max(6, Math.round(lon * 0.65));
  return [
    indexedToCpu(
      evaluateWaveSphereMesh(
        radius,
        radius,
        { lobes: 0, amplitude: 0, phase: 0, secondaryLobes: 0, secondaryAmplitude: 0, secondaryPhase: 0 },
        lon,
        lat,
        flatShading,
      ),
    ),
  ];
}

function buildNodeSubMeshes(scene: Scene3D, node: Scene3DNode, pose: Scene3DEvaluatedPose): CpuSubMesh[] {
  const t = pose.nodes[node.name] ?? node.base;
  let subs: CpuSubMesh[] = [];

  if (node.type === "box") {
    subs = buildCpuBox(node.width, node.height, node.depth, node.chamferRadius);
  } else if (node.type === "roundedBoard") {
    subs = buildCpuRoundedBoard(node.width, node.height, node.depth, node.spineRadius, node.outerRadius, node.chamferRadius);
  } else if (node.type === "plane") {
    subs = node.conformTo
      ? [indexedToCpu(evaluateSubdividedPlaneMesh(node.width, node.height, Math.min(node.cols, 16), Math.min(node.rows, 16)))]
      : buildCpuPlane(node.width, node.height);
  } else if (node.type === "cylinder") {
    subs = buildCpuCylinder(node.radius, node.height, node.segments, node.chamferRadius, node.flatShading);
  } else if (node.type === "sphere") {
    subs = buildCpuSphere(node.radius, node.segments, node.flatShading);
  } else if (node.type === "waveSphere") {
    subs = [
      indexedToCpu(
        evaluateWaveSphereMesh(
          node.radiusXY,
          node.radiusZ,
          {
            lobes: t.waveLobes,
            amplitude: t.waveAmplitude,
            phase: t.wavePhase,
            secondaryLobes: t.waveSecondaryLobes,
            secondaryAmplitude: t.waveSecondaryAmplitude,
            secondaryPhase: t.waveSecondaryPhase,
          },
          Math.min(node.segments, 96),
          Math.min(node.latSegments, 40),
          node.flatShading,
        ),
      ),
    ];
  } else if (node.type === "torus") {
    subs = [indexedToCpu(evaluateTorusMesh(node.radius, node.tubeRadius, Math.min(node.segments, 48), Math.min(node.tubeSegments, 20), node.flatShading))];
  } else if (node.type === "lathe") {
    const m = evaluateMorphedLatheMesh(node.profile, node.morphTargets, t.morphWeights, Math.min(node.segments, 56), node.flatShading);
    if (m.indices.length > 0) subs = [indexedToCpu(m)];
  } else if (node.type === "extrude") {
    let shapes = node.shapes;
    if (typeof t.d === "string" && t.d.trim().length > 0 && t.d !== node.d) {
      const contours = parseSvgPathContours(t.d, node.curveSegments);
      shapes = classifyExtrudeContours(contours);
    } else if (shapes.length === 0 && node.points.length >= 3) {
      shapes = [{ outer: node.points, holes: node.holes }];
    }
    if (shapes.length > 0) {
      subs = evaluateExtrudeShapes(
        shapes,
        node.depth,
        node.chamferRadius,
        node.flatShading,
        node.bevelSegments,
        node.center,
        node.flipY,
      )
        .filter((m) => m.indices.length > 0)
        .map(indexedToCpu);
    }
  } else if (node.type === "tube") {
    const m = evaluateTubeMesh(node.path, node.tubeRadius, Math.min(node.segments, 28), Math.min(node.tubeSegments, 12), node.closed, node.flatShading);
    if (m.indices.length > 0) subs = [indexedToCpu(m)];
  } else if (node.type === "mesh") {
    const m = evaluateMorphedCustomMesh(node.vertices, node.faces, node.morphTargets, t.morphWeights, node.flatShading);
    if (m.indices.length > 0) subs = [indexedToCpu(m)];
  } else if (node.type === "peelingSheet") {
    const isActivePeel = pose.peel?.active && pose.peel.sheetNode === node.name;
    const progress = isActivePeel ? pose.peel!.progress : t.peel;
    const forward = isActivePeel ? pose.peel!.forward : (t.peelForward ?? true);
    const data = evaluatePeelingSheetMesh(
      {
        width: node.width,
        height: node.height,
        outerRadius: node.outerRadius,
        cols: Math.min(node.cols, 16),
        rows: Math.min(node.rows, 10),
        maxAngle: node.maxAngle,
        curlBoost: node.curlBoost,
        arch: t.arch,
        curl: t.curl,
        cornerCurl: t.cornerCurl,
      },
      progress,
      forward,
    );
    subs = [
      { positions: data.positions, normals: data.normals, uvs: data.uvs, indices: data.frontIndices, materialSlot: 0 },
      { positions: data.positions, normals: data.normals, uvs: data.uvs, indices: data.backIndices, materialSlot: 1 },
    ];
  }

  if (node.conformTo && subs.length > 0) {
    const targetNode = scene.nodeMap[node.conformTo];
    if (targetNode && targetNode.name !== node.name) {
      const targetTransform = pose.nodes[targetNode.name] ?? targetNode.base;
      const targetMeshes =
        targetNode.type !== "waveSphere" && targetNode.type !== "sphere"
          ? buildNodeSubMeshes(scene, targetNode, pose)
          : undefined;
      subs = subs.map((m) =>
        indexedToCpu(
          evaluateConformedMesh(
            m,
            [t.translateX - targetTransform.translateX, t.translateY - targetTransform.translateY],
            targetNode,
            targetTransform,
            node.conformOffset,
            targetMeshes,
          ),
        ),
      );
    }
  }

  return subs;
}

// PBR shading helpers matching web/src/scene3d-web.ts
function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function evalIridescenceCpu(ndv: number, worldPos: Vec3): Vec3 {
  const phase = (1 - ndv) * 6.2 + (worldPos[0] * 1.4 + worldPos[1] * 1.1);
  return [
    0.55 + 0.45 * Math.cos(phase),
    0.55 + 0.45 * Math.cos(phase + 2.094),
    0.55 + 0.45 * Math.cos(phase + 4.188),
  ];
}

const ENV_FRONT_DIR = norm3([-0.22, 0.34, 0.91]);
const ENV_KEY_DIR = norm3([-0.48, 0.62, 0.62]);
const ENV_TOP_DIR = norm3([0.18, 0.88, 0.44]);
const ENV_RIM_DIR = norm3([0.76, 0.24, -0.60]);
const ENV_SPARK_DIR = norm3([-0.32, 0.56, 0.76]);

function sampleStudioEnvCpu(R: Vec3, rough: number, envMode: number): Vec3 {
  const y = clamp(R[1], -1, 1);
  let skyLo: Vec3 = [0.70, 0.71, 0.74], skyHi: Vec3 = [1.06, 1.05, 1.03];
  let floorLo: Vec3 = [0.46, 0.43, 0.39], floorHi: Vec3 = [0.68, 0.64, 0.59];
  let keyTint: Vec3 = [1.0, 0.98, 0.93], rimTint: Vec3 = [0.88, 0.93, 1.0];

  if (envMode === 1) {
    skyLo = [0.76, 0.70, 0.60]; skyHi = [1.12, 1.05, 0.92];
    floorLo = [0.48, 0.38, 0.26]; floorHi = [0.76, 0.64, 0.46];
    keyTint = [1.08, 0.96, 0.80]; rimTint = [1.0, 0.90, 0.74];
  } else if (envMode === 2) {
    skyLo = [0.18, 0.21, 0.30]; skyHi = [0.55, 0.60, 0.76];
    floorLo = [0.10, 0.11, 0.16]; floorHi = [0.24, 0.26, 0.34];
    keyTint = [1.25, 1.18, 1.08]; rimTint = [0.65, 0.88, 1.35];
  } else if (envMode === 3) {
    skyLo = [0.82, 0.80, 0.92]; skyHi = [1.06, 1.02, 1.08];
    floorLo = [0.66, 0.60, 0.68]; floorHi = [0.88, 0.80, 0.84];
    keyTint = [1.05, 0.96, 0.98]; rimTint = [0.84, 0.92, 1.08];
  }

  const sky = mix3(skyLo, skyHi, smoothstep(-0.12, 0.70, y));
  const floorBounce = mix3(floorLo, floorHi, smoothstep(-1.0, -0.05, y));
  const env = mix3(floorBounce, sky, smoothstep(-0.18, 0.16, y));

  const sharpness = 32 + (2.5 - 32) * rough;
  const frontSoftbox = Math.pow(Math.max(dot3(R, ENV_FRONT_DIR), 0), 10 + (1.8 - 10) * rough);
  const keyCard = Math.pow(Math.max(dot3(R, ENV_KEY_DIR), 0), sharpness);
  const topStrip = Math.pow(Math.max(dot3(R, ENV_TOP_DIR), 0), sharpness * 0.8);
  const rimCard = Math.pow(Math.max(dot3(R, ENV_RIM_DIR), 0), sharpness * 0.65);

  const cardGain = 1.15 + (0.24 - 1.15) * rough;
  const frontGain = 0.46 + (0.14 - 0.46) * rough;
  const sparkle = Math.pow(Math.max(dot3(R, ENV_SPARK_DIR), 0), 110) * (1 - smoothstep(0.04, 0.26, rough));
  const horizonDip = Math.exp(-Math.pow((y + 0.14) * (5 + (1.8 - 5) * rough), 2));
  const dipMul = 1 - horizonDip * (0.20 + (0.03 - 0.20) * rough);

  return [
    (env[0] + keyTint[0] * frontSoftbox * frontGain + keyTint[0] * keyCard * cardGain + 0.96 * topStrip * cardGain * 0.72 + rimTint[0] * rimCard * cardGain * 0.68 + 1.38 * sparkle) * dipMul,
    (env[1] + keyTint[1] * frontSoftbox * frontGain + keyTint[1] * keyCard * cardGain + 0.98 * topStrip * cardGain * 0.72 + rimTint[1] * rimCard * cardGain * 0.68 + 1.34 * sparkle) * dipMul,
    (env[2] + keyTint[2] * frontSoftbox * frontGain + keyTint[2] * keyCard * cardGain + 1.00 * topStrip * cardGain * 0.72 + rimTint[2] * rimCard * cardGain * 0.68 + 1.28 * sparkle) * dipMul,
  ];
}

function shadePbrCpu(
  N: Vec3,
  worldPos: Vec3,
  camPos: Vec3,
  baseRgba: RGBA,
  mat: Scene3DMaterial | undefined,
  uv: [number, number],
  ambient: Vec3,
  lightDirs: Vec3[],
  lightCols: Vec3[],
  envMode: number,
  toneMapping?: ToneMapping,
): RGBA {
  let br = baseRgba[0], bg = baseRgba[1], bb = baseRgba[2];
  // Subtle procedural material modulation
  if (mat?.proceduralTexture === "pageEdges") {
    const stripe = 0.94 + 0.06 * Math.sin(uv[0] * 48);
    br = 0.94 * stripe; bg = 0.91 * stripe; bb = 0.84 * stripe;
  } else if (mat?.proceduralTexture === "radialMetal" || mat?.proceduralTexture === "brushedMetal") {
    const ang = Math.atan2(uv[1] - 0.5, uv[0] - 0.5);
    const sheen = 0.92 + 0.14 * (0.5 + 0.5 * Math.cos(ang * 2 - 0.8));
    br *= sheen; bg *= sheen; bb *= sheen;
  } else if (mat?.proceduralTexture === "knurledEdge") {
    const groove = 0.86 + 0.18 * (0.5 + 0.5 * Math.sin(uv[0] * 90));
    br *= groove; bg *= groove; bb *= groove;
  } else if (mat?.textureSlot && br > 0.95 && bg > 0.95 && bb > 0.95) {
    // Tactile slate-navy cover tone when a host cover slot texture isn't bound
    br = 0.17; bg = 0.22; bb = 0.31;
  }
  // RFC-11: a tone-mapped scene lights in linear sRGB (as the WebGL shader's linear flow does).
  if (toneMapping) {
    br = srgbToLinear(br); bg = srgbToLinear(bg); bb = srgbToLinear(bb);
  }

  const V = norm3([camPos[0] - worldPos[0], camPos[1] - worldPos[1], camPos[2] - worldPos[2]]);
  const r = clamp(mat?.roughness ?? 0.5, 0.04, 1.0);
  const m = clamp(mat?.metalness ?? 0, 0, 1);
  const coat = clamp(mat?.clearcoat ?? 0, 0, 1);
  const irid = clamp(mat?.iridescence ?? (mat?.proceduralTexture === "holoFoil" ? 0.45 : 0), 0, 1);
  const ndv = Math.max(dot3(N, V), 0);

  let f0: Vec3 = [0.05 + (br - 0.05) * m, 0.05 + (bg - 0.05) * m, 0.05 + (bb - 0.05) * m];
  if (irid > 0.01) {
    const ic = evalIridescenceCpu(ndv, worldPos);
    f0 = mix3(f0, ic, irid * 0.65);
  }
  const fPow = Math.pow(clamp(1 - ndv, 0, 1), 5);
  const fEnv: Vec3 = [f0[0] + (1 - f0[0]) * fPow, f0[1] + (1 - f0[1]) * fPow, f0[2] + (1 - f0[2]) * fPow];

  const hemi = 0.88 + 0.24 * (N[1] * 0.5 + 0.5);
  const camBounce = ndv * (0.20 + (0.12 - 0.20) * m) * (0.65 + 0.35 * r);
  const lit: Vec3 = [
    br * (1 - fEnv[0] * 0.55) * (1 - m * 0.52) * (ambient[0] * hemi + camBounce),
    bg * (1 - fEnv[1] * 0.55) * (1 - m * 0.52) * (ambient[1] * hemi + camBounce),
    bb * (1 - fEnv[2] * 0.55) * (1 - m * 0.52) * (ambient[2] * hemi + camBounce),
  ];

  // Reflect(-V, N) = 2*dot(N, V)*N - V
  const R = norm3([2 * ndv * N[0] - V[0], 2 * ndv * N[1] - V[1], 2 * ndv * N[2] - V[2]]);
  const envSpec = sampleStudioEnvCpu(R, r, envMode);
  const envStrength = (1 + (0.14 - 1) * r * r) * (0.72 + (1.18 - 0.72) * m);
  lit[0] += envSpec[0] * fEnv[0] * envStrength;
  lit[1] += envSpec[1] * fEnv[1] * envStrength;
  lit[2] += envSpec[2] * fEnv[2] * envStrength;

  if (coat > 0.01) {
    const coatEnv = sampleStudioEnvCpu(R, 0.06, envMode);
    const coatF = 0.04 + 0.96 * fPow;
    lit[0] += coatEnv[0] * coatF * coat * 0.9;
    lit[1] += coatEnv[1] * coatF * coat * 0.9;
    lit[2] += coatEnv[2] * coatF * coat * 0.9;
  }
  if (irid > 0.01) {
    const ic = evalIridescenceCpu(ndv, worldPos);
    const s = Math.pow(clamp(1 - ndv, 0, 1), 2.2) * irid * 0.55;
    lit[0] += ic[0] * s; lit[1] += ic[1] * s; lit[2] += ic[2] * s;
  }

  for (let li = 0; li < lightDirs.length; li += 1) {
    const ld = lightDirs[li]!;
    const lc = lightCols[li]!;
    const L = norm3([-ld[0], -ld[1], -ld[2]]);
    const ndl = Math.max(dot3(N, L), 0);
    const wrap = r * 0.30 * (1 - m * 0.55);
    const ndlWrap = Math.max((dot3(N, L) + wrap) / (1 + wrap), 0);
    const H = norm3([L[0] + V[0], L[1] + V[1], L[2] + V[2]]);
    const ndh = Math.max(dot3(N, H), 0);
    const vdh = Math.max(dot3(V, H), 0);
    const a = Math.max(0.055, r * r);
    const a2 = a * a;
    const denom = ndh * ndh * (a2 - 1) + 1;
    const D = a2 / Math.max(Math.PI * denom * denom, 0.0001);
    const fH = Math.pow(clamp(1 - vdh, 0, 1), 5);
    const F: Vec3 = [f0[0] + (1 - f0[0]) * fH, f0[1] + (1 - f0[1]) * fH, f0[2] + (1 - f0[2]) * fH];
    const vis = 0.25 / Math.max(Math.max(ndv, 0.001) * Math.max(ndl, 0.05) + 0.12, 0.12);
    const specMul: Vec3 = [
      Math.min(D * F[0] * vis, 3.4) * ndl,
      Math.min(D * F[1] * vis, 3.4) * ndl,
      Math.min(D * F[2] * vis, 3.4) * ndl,
    ];
    if (coat > 0.01) {
      const a2c = 0.045 * 0.045;
      const dcDen = ndh * ndh * (a2c - 1) + 1;
      const Dc = a2c / Math.max(Math.PI * dcDen * dcDen, 0.0001);
      const Fc = 0.04 + 0.96 * fH;
      const cs = Math.min(Dc * Fc * vis, 2.5) * ndl * coat;
      specMul[0] += cs; specMul[1] += cs; specMul[2] += cs;
    }
    lit[0] += ((1 - F[0]) * (1 - m * 0.62) * br * ndlWrap + specMul[0]) * lc[0];
    lit[1] += ((1 - F[1]) * (1 - m * 0.62) * bg * ndlWrap + specMul[1]) * lc[1];
    lit[2] += ((1 - F[2]) * (1 - m * 0.62) * bb * ndlWrap + specMul[2]) * lc[2];
  }

  let outAlpha = clamp(baseRgba[3] * (mat?.opacity ?? 1), 0, 1);
  const trans = clamp(mat?.transmission ?? 0, 0, 1);
  if (trans > 0.001) {
    const ior = clamp(mat?.ior ?? 1.5, 1.0, 2.5);
    const thick = Math.max(mat?.thickness ?? 0.5, 0.05);
    const disp = Math.max(mat?.dispersion ?? 0, 0);
    const halfSpread = Math.min((ior - 1) * 0.025 * disp, (ior - 1) * 0.85);
    const refractDir = (eta: number): Vec3 => {
      const k = 1 - eta * eta * (1 - ndv * ndv);
      if (k < 0) return R;
      const sq = Math.sqrt(k);
      return norm3([
        -V[0] * eta + (eta * ndv - sq) * N[0],
        -V[1] * eta + (eta * ndv - sq) * N[1],
        -V[2] * eta + (eta * ndv - sq) * N[2],
      ]);
    };
    const rEnv = sampleStudioEnvCpu(refractDir(1 / Math.max(1.001, ior - halfSpread)), r, envMode);
    const gEnv = sampleStudioEnvCpu(refractDir(1 / ior), r, envMode);
    const bEnv = sampleStudioEnvCpu(refractDir(1 / (ior + halfSpread)), r, envMode);
    const attCol = mat?.attenuationColor ?? [1, 1, 1, 1];
    const attDist = Math.max(mat?.attenuationDistance ?? 2.5, 0.01);
    const attPow = thick / attDist;
    const trR = rEnv[0] * Math.pow(Math.max(attCol[0], 0.01), attPow) * br;
    const trG = gEnv[1] * Math.pow(Math.max(attCol[1], 0.01), attPow) * bg;
    const trB = bEnv[2] * Math.pow(Math.max(attCol[2], 0.01), attPow) * bb;
    const rim = Math.pow(clamp(1 - ndv, 0, 1), 2.2);
    lit[0] = lit[0] * (1 - trans) + trR * (1 - fEnv[0]) * trans + envSpec[0] * fEnv[0] * trans + 0.88 * rim * 0.22;
    lit[1] = lit[1] * (1 - trans) + trG * (1 - fEnv[1]) * trans + envSpec[1] * fEnv[1] * trans + 0.93 * rim * 0.22;
    lit[2] = lit[2] * (1 - trans) + trB * (1 - fEnv[2]) * trans + envSpec[2] * fEnv[2] * trans + 1.00 * rim * 0.22;
    outAlpha = clamp(outAlpha + rim * 0.25, 0.12, 1);
  } else if ((mat?.opacity ?? 1) < 0.99) {
    const rim = Math.pow(clamp(1 - ndv, 0, 1), 2.5);
    const glow = (0.28 + 0.45 * (1 - r)) * (0.4 + 0.6 * ndv);
    lit[0] += br * glow; lit[1] += bg * glow; lit[2] += bb * glow;
    outAlpha = clamp(outAlpha + rim * 0.35 + coat * 0.12, 0.08, 1);
  }

  if (mat?.emissive && (mat.emissiveIntensity ?? 0) > 0) {
    const ei = mat.emissiveIntensity;
    const em = toneMapping ? mat.emissive.map(srgbToLinear) : mat.emissive;
    lit[0] += em[0]! * ei;
    lit[1] += em[1]! * ei;
    lit[2] += em[2]! * ei;
  }

  if (toneMapping) {
    const mapped = toneMap(toneMapping, lit[0], lit[1], lit[2]);
    return [clamp(linearToSrgb(mapped[0]), 0, 1), clamp(linearToSrgb(mapped[1]), 0, 1), clamp(linearToSrgb(mapped[2]), 0, 1), outAlpha];
  }
  // Soft highlight shoulder
  const soft = (c: number) => clamp(c / (1 + Math.max(c - 0.84, 0) * 0.65), 0, 1);
  return [soft(lit[0]), soft(lit[1]), soft(lit[2]), outAlpha];
}

// Pure-TS RGBA -> PNG encoder (zero Node imports; uses optional zlib deflate or stored blocks)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const blockMax = 65535;
  const blocks = Math.max(1, Math.ceil(raw.length / blockMax));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let off = 0;
  for (let b = 0; b < blocks; b += 1) {
    const len = Math.min(blockMax, raw.length - off);
    const last = b === blocks - 1 ? 1 : 0;
    out[pos++] = last;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(off, off + len), pos);
    pos += len;
    off += len;
  }
  const adler = adler32(raw);
  out[pos++] = (adler >>> 24) & 0xff;
  out[pos++] = (adler >>> 16) & 0xff;
  out[pos++] = (adler >>> 8) & 0xff;
  out[pos++] = adler & 0xff;
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function encodeRgbaToPngBase64(
  rgba: Uint8Array,
  width: number,
  height: number,
  deflate?: (raw: Uint8Array) => Uint8Array,
): string {
  const stride = width * 4;
  const scanlines = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y += 1) {
    const rowOut = y * (1 + stride);
    scanlines[rowOut] = 0; // filter None
    scanlines.set(rgba.subarray(y * stride, y * stride + stride), rowOut + 1);
  }
  const compressed = deflate ? deflate(scanlines) : zlibStore(scanlines);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIhdr = pngChunk("IHDR", ihdr);
  const cIdat = pngChunk("IDAT", compressed);
  const cIend = pngChunk("IEND", new Uint8Array(0));
  const png = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
  let p = 0;
  png.set(sig, p); p += sig.length;
  png.set(cIhdr, p); p += cIhdr.length;
  png.set(cIdat, p); p += cIdat.length;
  png.set(cIend, p);
  if (typeof Buffer !== "undefined") {
    return Buffer.from(png).toString("base64");
  }
  let bin = "";
  for (let i = 0; i < png.length; i += 0x8000) {
    bin += String.fromCharCode(...png.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

interface RasterTri {
  x0: number; y0: number; z0: number; invW0: number;
  x1: number; y1: number; z1: number; invW1: number;
  x2: number; y2: number; z2: number; invW2: number;
  wx0: number; wy0: number; wz0: number;
  wx1: number; wy1: number; wz1: number;
  wx2: number; wy2: number; wz2: number;
  nx0: number; ny0: number; nz0: number;
  nx1: number; ny1: number; nz1: number;
  nx2: number; ny2: number; nz2: number;
  u0: number; v0: number;
  u1: number; v1: number;
  u2: number; v2: number;
  depth: number;
  baseColor: RGBA;
  mat: Scene3DMaterial | undefined;
  frontFacing: boolean;
  transparent: boolean;
}

interface ProjectedSparkle {
  x: number;
  y: number;
  r: number;
  depth: number;
  color: string;
  opacity: number;
}

function renderScene3DStage(
  doc: Document,
  theme: Theme | undefined,
  appearance: Appearance,
  preferredState?: string | null,
  options?: RenderOgOptions,
): { defs: string; body: string } {
  const resolveColor = makeColorResolver(theme, appearance);
  const scene: Scene3D = prepareScene3D(doc.scene3d!, {}, { resolveColor, defaultParams: doc.params, ...(theme ? { theme } : {}) });
  const stateName = preferredState && scene.states[preferredState] ? preferredState : scene.initialState;
  const pose = evaluateScene3DState(scene, stateName);

  const camPos = pose.cameraPosition;
  const camLook = pose.cameraLookAt;
  const camFov = pose.cameraFov;

  const rScale = clamp(options?.rasterScale ?? 1, 0.35, 1);
  const vpW = Math.round(CARD_W * rScale);
  const vpH = Math.round(STAGE_H * rScale);
  const aspect = CARD_W / STAGE_H;
  const proj = mat4Perspective(camFov, aspect, scene.camera.near, scene.camera.far);
  const view = mat4LookAt(camPos, camLook);
  const viewProj = mat4Mul(proj, view);

  const envMode =
    scene.environment === "warmJewelry" ? 1
      : scene.environment === "dramaticDark" ? 2
        : scene.environment === "softPastel" ? 3
          : 0;

  let ambient: Vec3 = [0.35, 0.35, 0.35];
  const lightDirs: Vec3[] = [];
  const lightCols: Vec3[] = [];
  for (const light of scene.lights) {
    const scale = light.intensity / 1000;
    // Every scene lights in linear sRGB (spec/scene3d.md §4.1); no toneMapping means pbrNeutral.
    const color = light.color.map(srgbToLinear);
    const rgb: Vec3 = [color[0]! * scale, color[1]! * scale, color[2]! * scale];
    if (light.type === "ambient") {
      ambient = rgb;
    } else if (lightDirs.length < 2) {
      const rot = mat4TRS(0, 0, 0, light.rotation[0], light.rotation[1], light.rotation[2], 1, 1, 1);
      lightDirs.push([-rot[8]!, -rot[9]!, -rot[10]!]);
      lightCols.push(rgb);
    }
  }
  if (lightDirs.length === 0) {
    lightDirs.push([0, 0, -1]);
    lightCols.push([0.8, 0.8, 0.8]);
  }

  const opaqueTris: RasterTri[] = [];
  const transparentTris: RasterTri[] = [];
  const sparkles: ProjectedSparkle[] = [];

  const transformPoint = (m: Mat4, x: number, y: number, z: number): [number, number, number, number] => [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
    m[3]! * x + m[7]! * y + m[11]! * z + m[15]!,
  ];

  const transformNormal = (nm: Float32Array, x: number, y: number, z: number): Vec3 =>
    norm3([
      nm[0]! * x + nm[3]! * y + nm[6]! * z,
      nm[1]! * x + nm[4]! * y + nm[7]! * z,
      nm[2]! * x + nm[5]! * y + nm[8]! * z,
    ]);

  const walk = (node: Scene3DNode, parentWorld: Mat4) => {
    const t = pose.nodes[node.name] ?? node.base;
    if (!t.visible) return;
    const local = mat4TRS(t.translateX, t.translateY, t.translateZ, t.rotateX, t.rotateY, t.rotateZ, t.scaleX, t.scaleY, t.scaleZ);
    const world = mat4Mul(parentWorld, local);

    if (node.type === "sparkle") {
      const wp: Vec3 = [world[12]!, world[13]!, world[14]!];
      const [cx, cy, cz, cw] = transformPoint(viewProj, wp[0], wp[1], wp[2]);
      if (cw > 0.05) {
        const sx = (cx / cw * 0.5 + 0.5) * CARD_W;
        const sy = (0.5 - cy / cw * 0.5) * STAGE_H;
        const mats = t.materials && t.materials.length > 0 ? t.materials : node.materials;
        const matName = mats[0];
        const mat = matName ? (pose.materials?.[matName] ?? scene.materials[matName]) : undefined;
        const col = mat?.color ?? [1, 0.98, 0.88, 1];
        const pulse = 0.72 + 0.28 * Math.sin(0.35 * node.speed * Math.PI * 2 + node.phase);
        const worldScale = Math.hypot(world[0]!, world[1]!, world[2]!) || 1;
        const pxRadius = clamp((node.size * worldScale * pulse * STAGE_H) / (cw * 1.15), 5, 44);
        const c = rgbaToSvg(col, 0.92);
        sparkles.push({ x: sx, y: sy, r: pxRadius, depth: cz / cw, color: c.color, opacity: c.opacity });
      }
    } else if (node.type !== "group") {
      const subs = buildNodeSubMeshes(scene, node, pose);
      const normalMat = mat3NormalFromMat4(world);
      const mvp = mat4Mul(viewProj, world);
      const mats = t.materials && t.materials.length > 0 ? t.materials : node.materials;

      for (const sub of subs) {
        const matName = mats[Math.min(sub.materialSlot, mats.length - 1)];
        const mat = matName ? (pose.materials?.[matName] ?? scene.materials[matName]) : undefined;
        const baseColor: RGBA = mat?.color ?? [0.92, 0.90, 0.86, 1];
        const doubleSided = Boolean(mat?.doubleSided || node.type === "peelingSheet" || node.type === "plane");
        const isTransparent = (mat?.opacity ?? 1) < 0.99 || baseColor[3] < 0.99;

        const vCount = sub.positions.length / 3;
        const screenX = new Float32Array(vCount);
        const screenY = new Float32Array(vCount);
        const clipZ = new Float32Array(vCount);
        const invWArr = new Float32Array(vCount);
        const clipW = new Float32Array(vCount);
        const worldX = new Float32Array(vCount);
        const worldY = new Float32Array(vCount);
        const worldZ = new Float32Array(vCount);
        const normX = new Float32Array(vCount);
        const normY = new Float32Array(vCount);
        const normZ = new Float32Array(vCount);

        for (let vi = 0; vi < vCount; vi += 1) {
          const px = sub.positions[vi * 3]!, py = sub.positions[vi * 3 + 1]!, pz = sub.positions[vi * 3 + 2]!;
          const [wx, wy, wz] = transformPoint(world, px, py, pz);
          worldX[vi] = wx; worldY[vi] = wy; worldZ[vi] = wz;
          const [cx, cy, cz, cw] = transformPoint(mvp, px, py, pz);
          clipW[vi] = cw;
          const invW = cw > 1e-4 ? 1 / cw : 0;
          invWArr[vi] = invW;
          screenX[vi] = (cx * invW * 0.5 + 0.5) * vpW;
          screenY[vi] = (0.5 - cy * invW * 0.5) * vpH;
          clipZ[vi] = cz * invW;
          const [nx, ny, nz] = transformNormal(normalMat, sub.normals[vi * 3]!, sub.normals[vi * 3 + 1]!, sub.normals[vi * 3 + 2]!);
          normX[vi] = nx; normY[vi] = ny; normZ[vi] = nz;
        }

        for (let k = 0; k + 2 < sub.indices.length; k += 3) {
          const i0 = sub.indices[k]!, i1 = sub.indices[k + 1]!, i2 = sub.indices[k + 2]!;
          if (clipW[i0]! <= 0.05 || clipW[i1]! <= 0.05 || clipW[i2]! <= 0.05) continue;
          const x0 = screenX[i0]!, y0 = screenY[i0]!;
          const x1 = screenX[i1]!, y1 = screenY[i1]!;
          const x2 = screenX[i2]!, y2 = screenY[i2]!;
          const area2 = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
          if (Math.abs(area2) < 1e-4) continue;
          const frontFacing = area2 < 0;
          if (!frontFacing && !doubleSided) continue;

          const tri: RasterTri = {
            x0, y0, z0: clipZ[i0]!, invW0: invWArr[i0]!,
            x1, y1, z1: clipZ[i1]!, invW1: invWArr[i1]!,
            x2, y2, z2: clipZ[i2]!, invW2: invWArr[i2]!,
            wx0: worldX[i0]!, wy0: worldY[i0]!, wz0: worldZ[i0]!,
            wx1: worldX[i1]!, wy1: worldY[i1]!, wz1: worldZ[i1]!,
            wx2: worldX[i2]!, wy2: worldY[i2]!, wz2: worldZ[i2]!,
            nx0: normX[i0]!, ny0: normY[i0]!, nz0: normZ[i0]!,
            nx1: normX[i1]!, ny1: normY[i1]!, nz1: normZ[i1]!,
            nx2: normX[i2]!, ny2: normY[i2]!, nz2: normZ[i2]!,
            u0: sub.uvs[i0 * 2]!, v0: sub.uvs[i0 * 2 + 1]!,
            u1: sub.uvs[i1 * 2]!, v1: sub.uvs[i1 * 2 + 1]!,
            u2: sub.uvs[i2 * 2]!, v2: sub.uvs[i2 * 2 + 1]!,
            depth: (clipZ[i0]! + clipZ[i1]! + clipZ[i2]!) / 3,
            baseColor,
            mat,
            frontFacing,
            transparent: isTransparent,
          };
          if (isTransparent) transparentTris.push(tri);
          else opaqueTris.push(tri);
        }
      }
    }

    for (const child of node.children) walk(child, world);
  };

  const identity = mat4Identity();
  for (const root of scene.nodes) walk(root, identity);

  // Software Z-buffer rasterization (opaque first, then back-to-front translucent)
  const colorBuf = new Uint8Array(vpW * vpH * 4);
  const depthBuf = new Float32Array(vpW * vpH);
  depthBuf.fill(2);

  let bbMinX = vpW, bbMinY = vpH, bbMaxX = -1, bbMaxY = -1;

  const rasterizeTri = (tri: RasterTri, blend: boolean) => {
    const minX = Math.max(0, Math.floor(Math.min(tri.x0, tri.x1, tri.x2)));
    const maxX = Math.min(vpW - 1, Math.ceil(Math.max(tri.x0, tri.x1, tri.x2)));
    const minY = Math.max(0, Math.floor(Math.min(tri.y0, tri.y1, tri.y2)));
    const maxY = Math.min(vpH - 1, Math.ceil(Math.max(tri.y0, tri.y1, tri.y2)));
    if (minX > maxX || minY > maxY) return;

    // Ensure consistent winding sign for edge tests
    const area = (tri.x1 - tri.x0) * (tri.y2 - tri.y0) - (tri.y1 - tri.y0) * (tri.x2 - tri.x0);
    if (Math.abs(area) < 1e-6) return;
    const invArea = 1 / area;
    const flipN = tri.frontFacing ? 1 : -1;

    for (let y = minY; y <= maxY; y += 1) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x += 1) {
        const px = x + 0.5;
        const w0 = ((tri.x1 - px) * (tri.y2 - py) - (tri.y1 - py) * (tri.x2 - px)) * invArea;
        const w1 = ((tri.x2 - px) * (tri.y0 - py) - (tri.y2 - py) * (tri.x0 - px)) * invArea;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;

        const z = w0 * tri.z0 + w1 * tri.z1 + w2 * tri.z2;
        const idx = y * vpW + x;
        if (z < -1 || z > 1 || z >= depthBuf[idx]!) continue;

        // Perspective-correct interpolation weights
        const pw0 = w0 * tri.invW0;
        const pw1 = w1 * tri.invW1;
        const pw2 = w2 * tri.invW2;
        const invSum = 1 / (pw0 + pw1 + pw2 || 1);
        const a0 = pw0 * invSum, a1 = pw1 * invSum, a2 = pw2 * invSum;

        const wx = a0 * tri.wx0 + a1 * tri.wx1 + a2 * tri.wx2;
        const wy = a0 * tri.wy0 + a1 * tri.wy1 + a2 * tri.wy2;
        const wz = a0 * tri.wz0 + a1 * tri.wz1 + a2 * tri.wz2;
        const nx = (a0 * tri.nx0 + a1 * tri.nx1 + a2 * tri.nx2) * flipN;
        const ny = (a0 * tri.ny0 + a1 * tri.ny1 + a2 * tri.ny2) * flipN;
        const nz = (a0 * tri.nz0 + a1 * tri.nz1 + a2 * tri.nz2) * flipN;
        const u = a0 * tri.u0 + a1 * tri.u1 + a2 * tri.u2;
        const v = a0 * tri.v0 + a1 * tri.v1 + a2 * tri.v2;

        const N = norm3([nx, ny, nz]);
        const rgba = shadePbrCpu(N, [wx, wy, wz], camPos, tri.baseColor, tri.mat, [u, v], ambient, lightDirs, lightCols, envMode, scene.toneMapping ?? "pbrNeutral");
        const off = idx * 4;

        if (!blend) {
          depthBuf[idx] = z;
          colorBuf[off] = Math.round(rgba[0] * 255);
          colorBuf[off + 1] = Math.round(rgba[1] * 255);
          colorBuf[off + 2] = Math.round(rgba[2] * 255);
          colorBuf[off + 3] = 255;
        } else {
          const sa = rgba[3];
          const da = colorBuf[off + 3]! / 255;
          const outA = sa + da * (1 - sa);
          if (outA > 1e-4) {
            const sr = rgba[0] * 255, sg = rgba[1] * 255, sb = rgba[2] * 255;
            colorBuf[off] = Math.round((sr * sa + colorBuf[off]! * da * (1 - sa)) / outA);
            colorBuf[off + 1] = Math.round((sg * sa + colorBuf[off + 1]! * da * (1 - sa)) / outA);
            colorBuf[off + 2] = Math.round((sb * sa + colorBuf[off + 2]! * da * (1 - sa)) / outA);
            colorBuf[off + 3] = Math.round(outA * 255);
          }
        }

        if (x < bbMinX) bbMinX = x;
        if (y < bbMinY) bbMinY = y;
        if (x > bbMaxX) bbMaxX = x;
        if (y > bbMaxY) bbMaxY = y;
      }
    }
  };

  for (const tri of opaqueTris) rasterizeTri(tri, false);
  transparentTris.sort((a, b) => b.depth - a.depth);
  for (const tri of transparentTris) rasterizeTri(tri, true);

  const defs: string[] = [];
  const body: string[] = [];

  // Optional soft contact shadow under the 3D object
  if (scene.shadow?.enabled) {
    const sh = scene.shadow;
    const rootT = scene.nodes[0] ? pose.nodes[scene.nodes[0].name] : undefined;
    const [cx, cy, , cw] = transformPoint(viewProj, rootT?.translateX ?? 0, sh.offsetY, (rootT?.translateZ ?? 0) * 0.35);
    if (cw > 0.1) {
      const sx = (cx / cw * 0.5 + 0.5) * CARD_W;
      const sy = (0.5 - cy / cw * 0.5) * STAGE_H;
      const rx = clamp((sh.radius * 0.9 * STAGE_H) / cw, 40, 280);
      const ry = clamp(rx * 0.22, 10, 56);
      defs.push(
        `<radialGradient id="og-contact-shadow" cx="50%" cy="50%" r="50%">` +
        `<stop offset="0%" stop-color="#09090b" stop-opacity="${fmt(clamp(sh.opacity * 0.55, 0.06, 0.28))}" />` +
        `<stop offset="65%" stop-color="#09090b" stop-opacity="${fmt(clamp(sh.opacity * 0.18, 0.02, 0.10))}" />` +
        `<stop offset="100%" stop-color="#09090b" stop-opacity="0" /></radialGradient>`,
      );
      body.push(`<ellipse cx="${fmt(sx)}" cy="${fmt(sy)}" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="url(#og-contact-shadow)" />`);
    }
  }

  // Crop rendered pixels to tight bounding box and embed as crisp PNG layer
  if (bbMaxX >= bbMinX && bbMaxY >= bbMinY) {
    const x0 = Math.max(0, bbMinX - 1);
    const y0 = Math.max(0, bbMinY - 1);
    const cw = Math.min(vpW - x0, bbMaxX - x0 + 2);
    const ch = Math.min(vpH - y0, bbMaxY - y0 + 2);
    const cropped = new Uint8Array(cw * ch * 4);
    for (let row = 0; row < ch; row += 1) {
      const srcOff = ((y0 + row) * vpW + x0) * 4;
      cropped.set(colorBuf.subarray(srcOff, srcOff + cw * 4), row * cw * 4);
    }
    const b64 = encodeRgbaToPngBase64(cropped, cw, ch, options?.deflate);
    const invScale = 1 / rScale;
    body.push(
      `<image x="${fmt(x0 * invScale)}" y="${fmt(y0 * invScale)}" width="${fmt(cw * invScale)}" height="${fmt(ch * invScale)}" href="data:image/png;base64,${b64}" />`,
    );
  }

  // 4-point star sparkles
  for (const sp of sparkles) {
    const r = sp.r;
    const ri = r * 0.14;
    const pts = [
      [sp.x, sp.y - r], [sp.x + ri, sp.y - ri],
      [sp.x + r, sp.y], [sp.x + ri, sp.y + ri],
      [sp.x, sp.y + r], [sp.x - ri, sp.y + ri],
      [sp.x - r, sp.y], [sp.x - ri, sp.y - ri],
    ].map(([x, y]) => `${fmt(x!)},${fmt(y!)}`).join(" ");
    body.push(`<polygon points="${pts}" fill="${sp.color}" fill-opacity="${sp.opacity}" />`);
  }

  return { defs: defs.join(""), body: body.join("") };
}

// ============================================================================
// 2D Animation SVG Renderer
// ============================================================================

function renderAnimationStage(
  doc: Document,
  theme: Theme | undefined,
  appearance: Appearance,
  preferredTimeline?: string | null,
): { defs: string; body: string } {
  const resolveColor = makeColorResolver(theme, appearance);
  const timelineNames = Object.keys(doc.timelines);
  const tlName = preferredTimeline && doc.timelines[preferredTimeline] ? preferredTimeline : timelineNames[0];
  if (!tlName) return { defs: "", body: "" };

  const prepared = prepareTimeline(doc, tlName, { resolveColor });
  const fps = Math.max(1, prepared.fps || 60);
  const durationFrames = Math.max(1, prepared.duration);
  const durationSec = durationFrames / fps;

  // Pick the liveliest frame across candidate offsets (particles use seconds; timeline tracks use frames)
  let bestSec = durationSec * 0.34;
  let bestScore = -1;
  const candidates = [0.16, 0.24, 0.32, 0.40, 0.48, 0.56];
  for (const frac of candidates) {
    const tSec = durationSec * frac;
    const tFrame = durationFrames * frac;
    let score = 0;
    for (const p of prepared.particles) {
      const vals = sampleParticle(p, tSec);
      if (vals && (vals.opacity ?? 1) > 0.15) score += 1;
    }
    const frame = sampleTimeline(prepared, tFrame);
    for (const vals of Object.values(frame)) {
      if (vals.strokes && Array.isArray(vals.strokes) && vals.strokes.length > 0) score += 20;
      if (typeof vals.opacity === "number" && vals.opacity > 0.2) score += 1;
    }
    if (score > bestScore || (score === bestScore && frac <= 0.42)) {
      bestScore = score;
      bestSec = tSec;
    }
  }

  const bestTime = bestSec;
  const frame = sampleTimeline(prepared, bestSec * fps);
  const items: Array<{ z: number; svg: string; x0: number; y0: number; x1: number; y1: number }> = [];

  for (const node of prepared.nodes) {
    const vals = frame[node.name] ?? {};
    const op = typeof vals.opacity === "number" ? vals.opacity : 1;
    if (op <= 0.01) continue;
    const tx = node.x + (typeof vals.translateX === "number" ? vals.translateX : 0);
    const ty = node.y + (typeof vals.translateY === "number" ? vals.translateY : 0);
    const sc = typeof vals.scale === "number" ? vals.scale : 1;
    const sx = sc * (typeof vals.scaleX === "number" ? vals.scaleX : 1);
    const sy = sc * (typeof vals.scaleY === "number" ? vals.scaleY : 1);
    const rotDeg = ((typeof vals.rotate === "number" ? vals.rotate : 0) * 180) / Math.PI;
    const z = typeof vals.zIndex === "number" ? vals.zIndex : 0;
    const w = node.shape.width;
    const h = node.shape.height;
    const fill = rgbaToSvg(node.shape.fill, op);

    if (node.shape.type === "strokes") {
      const d = strokesPath(vals.strokes, w, h, node.shape.widthScale);
      if (!d) continue;
      items.push({
        z,
        x0: tx, y0: ty, x1: tx + w, y1: ty + h,
        svg: `<g transform="translate(${fmt(tx)} ${fmt(ty)}) rotate(${fmt(rotDeg)} ${fmt(w / 2)} ${fmt(h / 2)}) scale(${fmt(sx)} ${fmt(sy)})"><path d="${d}" fill="${fill.color}" fill-opacity="${fill.opacity}" /></g>`,
      });
    } else if (node.shape.type === "ellipse") {
      items.push({
        z,
        x0: tx - w * sx * 0.5, y0: ty - h * sy * 0.5, x1: tx + w * sx * 0.5, y1: ty + h * sy * 0.5,
        svg: `<ellipse cx="0" cy="0" rx="${fmt(w / 2)}" ry="${fmt(h / 2)}" transform="translate(${fmt(tx)} ${fmt(ty)}) rotate(${fmt(rotDeg)}) scale(${fmt(sx)} ${fmt(sy)})" fill="${fill.color}" fill-opacity="${fill.opacity}" />`,
      });
    } else {
      const cr = Math.min(node.shape.cornerRadius, w / 2, h / 2);
      items.push({
        z,
        x0: tx - w * sx * 0.5, y0: ty - h * sy * 0.5, x1: tx + w * sx * 0.5, y1: ty + h * sy * 0.5,
        svg: `<rect x="${fmt(-w / 2)}" y="${fmt(-h / 2)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(cr)}" transform="translate(${fmt(tx)} ${fmt(ty)}) rotate(${fmt(rotDeg)}) scale(${fmt(sx)} ${fmt(sy)})" fill="${fill.color}" fill-opacity="${fill.opacity}" />`,
      });
    }
  }

  for (const particle of prepared.particles) {
    const vals = sampleParticle(particle, bestTime);
    if (!vals) continue;
    const op = vals.opacity ?? 1;
    if (op <= 0.02) continue;
    const tx = vals.translateX ?? 0;
    const ty = vals.translateY ?? 0;
    const sc = vals.scale ?? 1;
    const sx = sc * (vals.scaleX ?? 1);
    const sy = sc * (vals.scaleY ?? 1);
    const rotDeg = ((vals.rotate ?? 0) * 180) / Math.PI;
    const z = vals.zIndex ?? 0;
    const w = particle.shape.width;
    const h = particle.shape.height;
    const fill = rgbaToSvg(particle.shape.fill, op);
    const reach = Math.max(Math.abs(w * sx), Math.abs(h * sy)) * 0.7;

    if (particle.shape.type === "ellipse") {
      items.push({
        z,
        x0: tx - reach, y0: ty - reach, x1: tx + reach, y1: ty + reach,
        svg: `<ellipse cx="0" cy="0" rx="${fmt(w / 2)}" ry="${fmt(h / 2)}" transform="translate(${fmt(tx)} ${fmt(ty)}) rotate(${fmt(rotDeg)}) scale(${fmt(sx)} ${fmt(sy)})" fill="${fill.color}" fill-opacity="${fill.opacity}" />`,
      });
    } else {
      const cr = Math.min(particle.shape.cornerRadius, w / 2, h / 2);
      items.push({
        z,
        x0: tx - reach, y0: ty - reach, x1: tx + reach, y1: ty + reach,
        svg: `<rect x="${fmt(-w / 2)}" y="${fmt(-h / 2)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(cr)}" transform="translate(${fmt(tx)} ${fmt(ty)}) rotate(${fmt(rotDeg)}) scale(${fmt(sx)} ${fmt(sy)})" fill="${fill.color}" fill-opacity="${fill.opacity}" />`,
      });
    }
  }

  if (items.length === 0) return { defs: "", body: "" };
  items.sort((a, b) => a.z - b.z);

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const it of items) {
    if (it.x0 < minX) minX = it.x0;
    if (it.y0 < minY) minY = it.y0;
    if (it.x1 > maxX) maxX = it.x1;
    if (it.y1 > maxY) maxY = it.y1;
  }
  const cw = Math.max(40, maxX - minX);
  const ch = Math.max(40, maxY - minY);
  const scale = clamp(Math.min((CARD_W - 180) / cw, (STAGE_H - 96) / ch), 0.5, 3.2);
  const ox = (CARD_W - cw * scale) / 2 - minX * scale;
  const oy = (STAGE_H - ch * scale) / 2 - minY * scale;

  return {
    defs: "",
    body: `<g transform="translate(${fmt(ox)} ${fmt(oy)}) scale(${fmt(scale)})">${items.map((i) => i.svg).join("")}</g>`,
  };
}

// ============================================================================
// Card Shell & Brand Mark
// ============================================================================

function agimatorMarkSvg(x: number, y: number, size: number, _dark: boolean): string {
  const s = size / 32;
  return (
    `<g transform="translate(${fmt(x)} ${fmt(y)}) scale(${fmt(s)})">` +
    `<defs>` +
    `<linearGradient id="og-ag-grad" x1="2" y1="1" x2="30" y2="31" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0%" stop-color="#2563EB" />` +
    `<stop offset="52%" stop-color="#4F46E5" />` +
    `<stop offset="100%" stop-color="#7C3AED" />` +
    `</linearGradient>` +
    `</defs>` +
    `<rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="url(#og-ag-grad)" />` +
    `<rect x="1" y="1" width="30" height="30" rx="8" fill="none" stroke="#FFFFFF" stroke-opacity="0.2" stroke-width="1" />` +
    `<path d="M5.0 24.1L11.0 8.1H13.45L7.45 24.1H5.0Z" fill="#FFFFFF" opacity="0.34" />` +
    `<path d="M8.4 24.1L14.4 8.1H16.85L10.85 24.1H8.4Z" fill="#FFFFFF" opacity="0.64" />` +
    `<path d="M11.8 24.1L17.8 8.1H20.75L25.75 24.1H22.2L21.08 20.35H15.95L14.6 24.1H11.8ZM16.95 17.45H20.2L18.78 12.15L16.95 17.45Z" fill="#FFFFFF" />` +
    `</g>`
  );
}

/**
 * Renders a crisp 1200x630 OpenGraph SVG showcasing the actual shared `.agim`
 * component, 3D scene, or 2D animation with restrained editorial metadata.
 */
export function renderShareOgSvg(payload: SharePayload, options?: RenderOgOptions): string {
  const doc = mustParseDocument(payload.doc.raw);
  const theme = parseOptionalTheme(payload.theme);
  const meta = extractShareMetadata(payload);
  const dark = meta.appearance === "dark";

  let stage: { defs: string; body: string };
  if (doc.scene3d) {
    stage = renderScene3DStage(doc, theme, meta.appearance, payload.state, options);
  } else if (doc.component) {
    stage = renderComponentStage(doc, doc.component, theme, meta.appearance, payload.state);
  } else {
    stage = renderAnimationStage(doc, theme, meta.appearance, payload.timeline);
  }

  const bg = dark ? "#0d1016" : "#fafafa";
  const footerBg = dark ? "#121620" : "#ffffff";
  const border = dark ? "#222836" : "#e4e4e7";
  const dot = dark ? "#262d3d" : "#d4d4d8";

  if (options?.stageOnly) {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${STAGE_H}" viewBox="0 0 ${CARD_W} ${STAGE_H}">` +
      `<defs>` +
      `<pattern id="og-dots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="14" cy="14" r="1.2" fill="${dot}" /></pattern>` +
      `<clipPath id="og-stage-clip"><rect x="0" y="0" width="${CARD_W}" height="${STAGE_H}" /></clipPath>` +
      stage.defs +
      `</defs>` +
      `<rect width="${CARD_W}" height="${STAGE_H}" fill="${bg}" />` +
      `<rect x="0" y="0" width="${CARD_W}" height="${STAGE_H}" fill="url(#og-dots)" opacity="${dark ? "0.7" : "0.65"}" />` +
      `<g clip-path="url(#og-stage-clip)">${stage.body}</g>` +
      `</svg>`
    );
  }

  const ink = dark ? "#f4f4f5" : "#09090b";
  const muted = dark ? "#9ca3af" : "#71717a";
  const pillBg = dark ? "#1b2130" : "#f4f4f5";
  const pillBorder = dark ? "#2a3346" : "#e4e4e7";
  const pillInk = dark ? "#d4d4d8" : "#3f3f46";

  const title = truncateText(meta.title, 34);
  const subtitle = truncateText(meta.subtitle, 56);

  // Right-aligned spec pills in footer
  const domainText = "agimator.com";
  const sizeText = meta.sizeLabel;
  const kindText = meta.kindLabel;

  const monoCharW = 8.9;
  const pillH = 34;
  const pillY = STAGE_H + (FOOTER_H - pillH) / 2;

  const domainW = Math.round(domainText.length * monoCharW + 26);
  const sizeW = Math.round(sizeText.length * monoCharW + 26);
  const kindW = Math.round(kindText.length * monoCharW + 26);

  const gap = 10;
  const domainX = CARD_W - 44 - domainW;
  const sizeX = domainX - gap - sizeW;
  const kindX = sizeX - gap - kindW;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">` +
    `<defs>` +
    `<pattern id="og-dots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="14" cy="14" r="1.2" fill="${dot}" /></pattern>` +
    `<clipPath id="og-stage-clip"><rect x="0" y="0" width="${CARD_W}" height="${STAGE_H}" /></clipPath>` +
    stage.defs +
    `</defs>` +
    // Stage background + subtle dot grid
    `<rect width="${CARD_W}" height="${CARD_H}" fill="${bg}" />` +
    `<rect x="0" y="0" width="${CARD_W}" height="${STAGE_H}" fill="url(#og-dots)" opacity="${dark ? "0.7" : "0.65"}" />` +
    // Rendered .agim object
    `<g clip-path="url(#og-stage-clip)">${stage.body}</g>` +
    // Footer bar
    `<rect x="0" y="${STAGE_H}" width="${CARD_W}" height="${FOOTER_H}" fill="${footerBg}" />` +
    `<line x1="0" y1="${STAGE_H}" x2="${CARD_W}" y2="${STAGE_H}" stroke="${border}" stroke-width="1.5" />` +
    // Brand mark + Title + Subtitle
    agimatorMarkSvg(44, STAGE_H + 29, 40, dark) +
    `<text x="100" y="${STAGE_H + 47}" font-family="${OG_SANS_FONT}" font-weight="700" font-size="26" fill="${ink}" letter-spacing="-0.4">${escapeXml(title)}</text>` +
    `<text x="100" y="${STAGE_H + 73}" font-family="${OG_SANS_FONT}" font-weight="400" font-size="15.5" fill="${muted}">${escapeXml(subtitle)}</text>` +
    // Right pills
    `<rect x="${kindX}" y="${pillY}" width="${kindW}" height="${pillH}" rx="8" fill="${pillBg}" stroke="${pillBorder}" stroke-width="1" />` +
    `<text x="${kindX + kindW / 2}" y="${pillY + 22}" font-family="${OG_MONO_FONT}" font-weight="500" font-size="13.5" fill="${pillInk}" text-anchor="middle">${escapeXml(kindText)}</text>` +
    `<rect x="${sizeX}" y="${pillY}" width="${sizeW}" height="${pillH}" rx="8" fill="${pillBg}" stroke="${pillBorder}" stroke-width="1" />` +
    `<text x="${sizeX + sizeW / 2}" y="${pillY + 22}" font-family="${OG_MONO_FONT}" font-weight="500" font-size="13.5" fill="${pillInk}" text-anchor="middle">${escapeXml(sizeText)}</text>` +
    `<rect x="${domainX}" y="${pillY}" width="${domainW}" height="${pillH}" rx="8" fill="${dark ? "#f4f4f5" : "#111318"}" />` +
    `<text x="${domainX + domainW / 2}" y="${pillY + 22}" font-family="${OG_MONO_FONT}" font-weight="500" font-size="13.5" fill="${dark ? "#111318" : "#fafafa"}" text-anchor="middle">${domainText}</text>` +
    `</svg>`
  );
}

/**
 * Default 1200x630 OpenGraph SVG for https://agimator.com/ and /studio without a share token.
 * Clean, restrained editorial design matching the site.
 */
export function renderDefaultOgSvg(): string {
  const bg = "#fafafa";
  const border = "#e4e4e7";
  const ink = "#09090b";
  const muted = "#52525b";

  // Subtle geometric 2.5D isometric showcase on the right
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">` +
    `<defs>` +
    `<pattern id="og-default-dots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="14" cy="14" r="1.2" fill="#d4d4d8" /></pattern>` +
    `<linearGradient id="og-btn-wall" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#1e40af" /><stop offset="50%" stop-color="#1d4ed8" /><stop offset="100%" stop-color="#172554" /></linearGradient>` +
    `<linearGradient id="og-btn-face" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3b82f6" /><stop offset="100%" stop-color="#2563eb" /></linearGradient>` +
    `<linearGradient id="og-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fde68a" /><stop offset="45%" stop-color="#d97706" /><stop offset="100%" stop-color="#92400e" /></linearGradient>` +
    `<filter id="og-soft-shadow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="12" /></filter>` +
    `</defs>` +
    `<rect width="${CARD_W}" height="${CARD_H}" fill="${bg}" />` +
    `<rect width="${CARD_W}" height="${CARD_H}" fill="url(#og-default-dots)" opacity="0.55" />` +
    // Left editorial column
    agimatorMarkSvg(76, 86, 48, false) +
    `<text x="142" y="120" font-family="${OG_SANS_FONT}" font-weight="700" font-size="28" fill="${ink}" letter-spacing="-0.5">Agimator</text>` +
    `<text x="76" y="250" font-family="${OG_SANS_FONT}" font-weight="700" font-size="56" fill="${ink}" letter-spacing="-1.6">Declarative 2D &amp; 3D UI.</text>` +
    `<text x="76" y="318" font-family="${OG_SANS_FONT}" font-weight="700" font-size="56" fill="${muted}" letter-spacing="-1.6">Authored once in JSON.</text>` +
    `<text x="76" y="388" font-family="${OG_SANS_FONT}" font-weight="400" font-size="23" fill="${muted}">One tiny .agim file runs natively on Swift, Web, and Android.</text>` +
    `<text x="76" y="422" font-family="${OG_SANS_FONT}" font-weight="400" font-size="23" fill="${muted}">Inspect live in Browser Studio or author directly via MCP.</text>` +
    // Bottom spec pills
    `<rect x="76" y="502" width="144" height="40" rx="10" fill="#111318" />` +
    `<text x="148" y="527" font-family="${OG_MONO_FONT}" font-weight="500" font-size="15" fill="#fafafa" text-anchor="middle">agimator.com</text>` +
    `<rect x="234" y="502" width="160" height="40" rx="10" fill="#ffffff" stroke="${border}" stroke-width="1.5" />` +
    `<text x="314" y="527" font-family="${OG_MONO_FONT}" font-weight="500" font-size="14.5" fill="#3f3f46" text-anchor="middle">0 runtime deps</text>` +
    `<rect x="408" y="502" width="212" height="40" rx="10" fill="#ffffff" stroke="${border}" stroke-width="1.5" />` +
    `<text x="514" y="527" font-family="${OG_MONO_FONT}" font-weight="500" font-size="14.5" fill="#3f3f46" text-anchor="middle">Swift · Web · Kotlin</text>` +
    // Right card showcasing tactile 2.5D + 3D primitives cleanly
    `<rect x="780" y="96" width="344" height="446" rx="22" fill="#ffffff" stroke="${border}" stroke-width="1.5" />` +
    `<text x="812" y="136" font-family="${OG_MONO_FONT}" font-weight="500" font-size="13" fill="#71717a">STUDIO PREVIEW · 1.4 KB .AGIM</text>` +
    `<line x1="780" y1="156" x2="1124" y2="156" stroke="${border}" stroke-width="1" />` +
    // Golden 3D medallion illustration
    `<ellipse cx="952" cy="368" rx="68" ry="14" fill="#09090b" opacity="0.11" filter="url(#og-soft-shadow)" />` +
    `<circle cx="952" cy="274" r="78" fill="#92400e" />` +
    `<circle cx="952" cy="268" r="76" fill="url(#og-gold)" stroke="#fef3c7" stroke-width="2" />` +
    `<circle cx="952" cy="268" r="58" fill="none" stroke="#b45309" stroke-width="2.5" opacity="0.55" />` +
    `<path d="M952 224 L986 244 L986 284 L952 304 L918 284 L918 244 Z" fill="#1d4ed8" stroke="#bfdbfe" stroke-width="2.5" stroke-linejoin="round" />` +
    `<path d="M952 304 L952 264 M986 244 L952 264 L918 244" fill="none" stroke="#eff6ff" stroke-width="2.5" stroke-linejoin="round" />` +
    // Extruded 2.5D tactile button below
    `<rect x="844" y="424" width="216" height="58" rx="16" fill="#1e3a8a" opacity="0.22" filter="url(#og-soft-shadow)" />` +
    `<rect x="844" y="420" width="216" height="56" rx="16" fill="url(#og-btn-wall)" />` +
    `<rect x="844" y="410" width="216" height="56" rx="16" fill="url(#og-btn-face)" stroke="#60a5fa" stroke-width="1.2" />` +
    `<text x="952" y="445" font-family="${OG_SANS_FONT}" font-weight="700" font-size="19" fill="#ffffff" text-anchor="middle">Open in Studio</text>` +
    `</svg>`
  );
}
