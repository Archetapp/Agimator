import { checkDocument, type RGBA, type Theme } from "../../web/src/index.js";
import type { Json, JsonObject } from "../../studio/core/index.js";
import { formatDocumentText } from "./format.js";
import type { ImportResult } from "./import-svg.js";
import { toCamelIdentifier, TokenMatcher } from "./import-tokens.js";

export interface FigmaImportOptions {
  /** Component document name (camelCase). */
  name?: string;
  /** Optional specific node ID to extract from a Figma file payload. */
  nodeId?: string;
  /** Optional theme (parsed or raw JSON) for automatic color/radius/typography token matching. */
  theme?: Theme | Record<string, unknown> | null;
  /** Color matching tolerance (0..1, default 0.14). */
  colorThreshold?: number;
  /** Description string placed in `doc`. */
  doc?: string;
}

interface FigmaColor {
  r: number;
  g: number;
  b: number;
  a?: number;
}

interface FigmaPaint {
  type: string;
  visible?: boolean;
  opacity?: number;
  color?: FigmaColor;
  gradientStops?: Array<{ position: number; color: FigmaColor }>;
  gradientHandlePositions?: Array<{ x: number; y: number }>;
}

interface FigmaEffect {
  type: string;
  visible?: boolean;
  color?: FigmaColor;
  offset?: { x: number; y: number };
  radius?: number;
}

interface FigmaNode {
  id?: string;
  name?: string;
  type: string;
  visible?: boolean;
  opacity?: number;
  clipsContent?: boolean;
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number };
  size?: { x: number; y: number };
  rotation?: number;
  layoutMode?: "NONE" | "HORIZONTAL" | "VERTICAL";
  itemSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  primaryAxisAlignItems?: string;
  counterAxisAlignItems?: string;
  cornerRadius?: number;
  rectangleCornerRadii?: [number, number, number, number];
  cornerSmoothing?: number;
  fills?: FigmaPaint[];
  strokes?: FigmaPaint[];
  strokeWeight?: number;
  strokeAlign?: "INSIDE" | "CENTER" | "OUTSIDE";
  effects?: FigmaEffect[];
  characters?: string;
  style?: {
    fontSize?: number;
    fontWeight?: number;
    textAlignHorizontal?: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
  };
  fillGeometry?: Array<{ path: string }>;
  strokeGeometry?: Array<{ path: string }>;
  children?: FigmaNode[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function figmaColorToRgba(c: FigmaColor, paintOpacity = 1): RGBA {
  return [
    Math.max(0, Math.min(1, c.r)),
    Math.max(0, Math.min(1, c.g)),
    Math.max(0, Math.min(1, c.b)),
    Math.max(0, Math.min(1, (c.a ?? 1) * paintOpacity)),
  ];
}

function mapAlign(value: string | undefined): "start" | "center" | "end" | undefined {
  if (!value) return undefined;
  const v = value.toUpperCase();
  if (v === "MIN") return "start";
  if (v === "CENTER") return "center";
  if (v === "MAX") return "end";
  return undefined;
}

function findNodeById(node: FigmaNode, targetId: string): FigmaNode | null {
  const normalized = targetId.replace("-", ":");
  if (node.id === targetId || node.id === normalized) return node;
  for (const child of node.children ?? []) {
    const found = findNodeById(child, targetId);
    if (found) return found;
  }
  return null;
}

/** Extracts the target Figma frame/component node from a REST API file payload, nodes payload, or raw node object. */
function resolveRootNode(payload: unknown, nodeId?: string): FigmaNode {
  if (!payload || typeof payload !== "object") throw new Error("Figma JSON must be an object");
  const obj = payload as Record<string, unknown>;

  // `/v1/files/:key/nodes?ids=...` shape
  if (obj.nodes && typeof obj.nodes === "object" && !Array.isArray(obj.nodes)) {
    const entries = Object.values(obj.nodes as Record<string, { document?: FigmaNode }>);
    const chosen = nodeId
      ? entries.find((e) => e.document?.id === nodeId || e.document?.id === nodeId.replace("-", ":"))
      : entries[0];
    if (chosen?.document) return chosen.document;
  }

  // `/v1/files/:key` shape
  if (obj.document && typeof obj.document === "object") {
    const docNode = obj.document as FigmaNode;
    if (nodeId) {
      const found = findNodeById(docNode, nodeId);
      if (!found) throw new Error(`Figma node "${nodeId}" not found in document`);
      return found;
    }
    // Descend from DOCUMENT -> first CANVAS -> first child frame/component
    const canvas = docNode.children?.find((c) => c.type === "CANVAS") ?? docNode.children?.[0];
    const firstFrame = canvas?.children?.find((c) => c.visible !== false);
    if (firstFrame) return firstFrame;
    if (canvas) return canvas;
    return docNode;
  }

  if (typeof obj.type === "string") {
    const node = obj as unknown as FigmaNode;
    if (nodeId) {
      const found = findNodeById(node, nodeId);
      if (found) return found;
    }
    return node;
  }

  throw new Error("Unrecognized Figma JSON structure (expected a Figma node, document, or nodes map)");
}

/** Parses a Figma design/file URL to extract `fileKey` and optional `nodeId`. */
export function parseFigmaUrl(url: string): { fileKey: string; nodeId?: string } | null {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes("figma.com")) return null;
    const match = /\/(?:file|design|proto)\/([A-Za-z0-9]+)/.exec(parsed.pathname);
    if (!match) return null;
    const rawNodeId = parsed.searchParams.get("node-id") ?? undefined;
    const nodeId = rawNodeId ? rawNodeId.replace(/-/g, ":") : undefined;
    return { fileKey: match[1]!, ...(nodeId ? { nodeId } : {}) };
  } catch {
    return null;
  }
}

/** Fetches a Figma file or specific node tree using the Figma REST API. */
export async function fetchFigmaNode(fileKey: string, opts: { nodeId?: string; token: string }): Promise<unknown> {
  const endpoint = opts.nodeId
    ? `https://api.figma.com/v1/files/${encodeURIComponent(fileKey)}/nodes?ids=${encodeURIComponent(opts.nodeId)}&geometry=paths`
    : `https://api.figma.com/v1/files/${encodeURIComponent(fileKey)}?geometry=paths`;
  const response = await fetch(endpoint, {
    headers: { "X-Figma-Token": opts.token },
  });
  if (!response.ok) {
    throw new Error(`Figma API error (${response.status}): ${await response.text()}`);
  }
  return response.json();
}

function parseVariantPairs(variantName: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const segment of variantName.split(",")) {
    const eq = segment.indexOf("=");
    if (eq < 0) continue;
    const k = segment.slice(0, eq).trim();
    const v = segment.slice(eq + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

/**
 * Converts a Figma frame, component, or component set JSON payload into a validated,
 * theme-token-backed `.agim` component document.
 */
export function importFigmaToAgim(figmaPayload: unknown, options: FigmaImportOptions = {}): ImportResult {
  const root = resolveRootNode(figmaPayload, options.nodeId);
  const matcher = new TokenMatcher({
    theme: options.theme,
    colorThreshold: options.colorThreshold,
  });

  const usedNames = new Set<string>();
  const docName = toCamelIdentifier(options.name ?? root.name, "importedFigma", new Set());
  let partCount = 0;

  // Handle COMPONENT_SET: use first variant as base geometry and extract enum props + variant color overrides
  let geometryRoot = root;
  const extractedProps: Record<string, JsonObject> = {};
  const extractedVariants: Record<string, Record<string, Record<string, Json>>> = {};

  if (root.type === "COMPONENT_SET" && root.children && root.children.length > 0) {
    const visibleVariants = root.children.filter((c) => c.visible !== false);
    geometryRoot = visibleVariants[0] ?? root.children[0]!;
    const propValues = new Map<string, Set<string>>();
    const parsedVariants = visibleVariants.map((child) => ({ child, pairs: parseVariantPairs(child.name ?? "") }));
    for (const { pairs } of parsedVariants) {
      for (const [k, v] of Object.entries(pairs)) {
        const propKey = toCamelIdentifier(k, "variant", new Set());
        const valKey = toCamelIdentifier(v, "option", new Set());
        if (!propValues.has(propKey)) propValues.set(propKey, new Set());
        propValues.get(propKey)!.add(valKey);
      }
    }
    const basePairs = parsedVariants[0]?.pairs ?? {};
    const baseFill = geometryRoot.fills?.find((f) => f.visible !== false && f.type === "SOLID" && f.color);
    for (const [propKey, vals] of propValues) {
      const list = [...vals];
      if (list.length > 0) {
        extractedProps[propKey] = { type: "enum", values: list, default: list[0]! };
      }
    }
    for (const { child, pairs } of parsedVariants.slice(1)) {
      const fill = child.fills?.find((f) => f.visible !== false && f.type === "SOLID" && f.color);
      if (!fill || !fill.color) continue;
      if (baseFill?.color && JSON.stringify(fill.color) === JSON.stringify(baseFill.color)) continue;
      for (const [k, v] of Object.entries(pairs)) {
        if (basePairs[k] === v) continue;
        const propKey = toCamelIdentifier(k, "variant", new Set());
        const valKey = toCamelIdentifier(v, "option", new Set());
        extractedVariants[propKey] ??= {};
        extractedVariants[propKey]![valKey] ??= {};
        extractedVariants[propKey]![valKey]!["surface.fill"] = matcher.matchColor(figmaColorToRgba(fill.color, fill.opacity ?? 1), `${valKey}Fill`);
      }
    }
  }

  const applyPaintsAndEffects = (part: JsonObject, node: FigmaNode, hint: string, allowSolidExtras: boolean): void => {
    const fills = (node.fills ?? []).filter((f) => f.visible !== false);
    const firstFill = fills[0];
    if (firstFill) {
      if (firstFill.type === "SOLID" && firstFill.color) {
        part.fill = matcher.matchColor(figmaColorToRgba(firstFill.color, firstFill.opacity ?? 1), `${hint}Fill`);
      } else if (firstFill.type === "GRADIENT_LINEAR" && firstFill.gradientStops && firstFill.gradientStops.length >= 2) {
        const handles = firstFill.gradientHandlePositions;
        const start = handles && handles.length >= 2 ? [round2(handles[0]!.x), round2(handles[0]!.y)] : [0.5, 0];
        const end = handles && handles.length >= 2 ? [round2(handles[1]!.x), round2(handles[1]!.y)] : [0.5, 1];
        part.gradient = {
          colors: firstFill.gradientStops.map((s) => matcher.matchColor(figmaColorToRgba(s.color, firstFill.opacity ?? 1), `${hint}Stop`)),
          locations: firstFill.gradientStops.map((s) => round2(s.position)),
          start,
          end,
        };
      }
    }

    const strokes = (node.strokes ?? []).filter((s) => s.visible !== false);
    const firstStroke = strokes[0];
    if (firstStroke && firstStroke.type === "SOLID" && firstStroke.color && (node.strokeWeight ?? 0) > 0) {
      part.stroke = matcher.matchColor(figmaColorToRgba(firstStroke.color, firstStroke.opacity ?? 1), `${hint}Stroke`);
      part.strokeWidth = round2(node.strokeWeight ?? 1);
      if (allowSolidExtras && node.strokeAlign === "CENTER") part.strokeAlign = "center";
    }

    if (allowSolidExtras) {
      const shadow = (node.effects ?? []).find((e) => e.visible !== false && e.type === "DROP_SHADOW" && e.color);
      if (shadow && shadow.color) {
        part.shadowColor = matcher.matchColor(figmaColorToRgba({ ...shadow.color, a: 1 }), `${hint}Shadow`);
        part.shadowOpacity = round2(shadow.color.a ?? 0.25);
        part.shadowRadius = round2(shadow.radius ?? 8);
        if (shadow.offset?.x) part.shadowOffsetX = round2(shadow.offset.x);
        if (shadow.offset?.y) part.shadowOffsetY = round2(shadow.offset.y);
      }
    }

    if (node.opacity !== undefined && node.opacity < 0.999) {
      part.opacity = round2(Math.max(0, Math.min(1, node.opacity)));
    }
  };

  const rootBox = geometryRoot.absoluteBoundingBox ?? { x: 0, y: 0, width: geometryRoot.size?.x ?? 240, height: geometryRoot.size?.y ?? 120 };

  const convertNode = (
    node: FigmaNode,
    parentBox: { x: number; y: number; width: number; height: number },
    parentAutoLayout: boolean,
    isRoot = false,
  ): { name: string; part: JsonObject } | null => {
    if (node.visible === false) return null;
    const box = node.absoluteBoundingBox ?? {
      x: parentBox.x,
      y: parentBox.y,
      width: node.size?.x ?? parentBox.width,
      height: node.size?.y ?? parentBox.height,
    };
    const fallbackKind = isRoot
      ? "surface"
      : node.type === "TEXT"
        ? "label"
        : node.type === "ELLIPSE"
          ? "circle"
          : node.type === "VECTOR"
            ? "vector"
            : "layer";
    const name = isRoot && Object.keys(extractedVariants).length > 0
      ? (usedNames.add("surface"), "surface")
      : toCamelIdentifier(node.name, fallbackKind, usedNames);

    const relX = round2(box.x - parentBox.x);
    const relY = round2(box.y - parentBox.y);

    if (node.type === "TEXT") {
      const fill = (node.fills ?? []).find((f) => f.visible !== false && f.type === "SOLID" && f.color);
      const rgba: RGBA = fill?.color ? figmaColorToRgba(fill.color, fill.opacity ?? 1) : [0.06, 0.09, 0.16, 1];
      const part: JsonObject = {
        type: "text",
        text: node.characters ?? "",
        style: matcher.matchTextStyle(node.style?.fontSize ?? 15, node.style?.fontWeight ?? 500),
        color: matcher.matchColor(rgba, `${name}Text`),
      };
      if (node.style?.textAlignHorizontal === "CENTER") part.textAlign = "center";
      else if (node.style?.textAlignHorizontal === "RIGHT") part.textAlign = "end";
      if (!parentAutoLayout) {
        part.alignX = "start";
        part.alignY = "start";
        if (relX !== 0) part.translateX = relX;
        if (relY !== 0) part.translateY = relY;
      }
      if (node.opacity !== undefined && node.opacity < 0.999) part.opacity = round2(node.opacity);
      partCount += 1;
      return { name, part };
    }

    if (node.type === "ELLIPSE") {
      const part: JsonObject = {
        type: "ellipse",
        width: round2(Math.max(1, box.width)),
        height: round2(Math.max(1, box.height)),
      };
      if (!parentAutoLayout) {
        part.alignX = "start";
        part.alignY = "start";
        if (relX !== 0) part.translateX = relX;
        if (relY !== 0) part.translateY = relY;
      }
      applyPaintsAndEffects(part, node, name, true);
      partCount += 1;
      return { name, part };
    }

    if (["VECTOR", "STAR", "REGULAR_POLYGON", "LINE", "BOOLEAN_OPERATION"].includes(node.type)) {
      const geom = node.fillGeometry?.[0]?.path ?? node.strokeGeometry?.[0]?.path;
      const w = round2(Math.max(1, box.width));
      const h = round2(Math.max(1, box.height));
      if (geom && /^\s*[Mm]/.test(geom)) {
        const part: JsonObject = {
          type: "path",
          width: w,
          height: h,
          d: geom.trim(),
          viewBox: [0, 0, w, h],
        };
        if (!parentAutoLayout) {
          part.alignX = "start";
          part.alignY = "start";
          if (relX !== 0) part.translateX = relX;
          if (relY !== 0) part.translateY = relY;
        }
        applyPaintsAndEffects(part, node, name, false);
        partCount += 1;
        return { name, part };
      }
      // Fallback for vector nodes exported without geometry=paths: emit sized rect placeholder
      const part: JsonObject = {
        type: "rect",
        width: w,
        height: h,
      };
      if (!parentAutoLayout) {
        part.alignX = "start";
        part.alignY = "start";
        if (relX !== 0) part.translateX = relX;
        if (relY !== 0) part.translateY = relY;
      }
      applyPaintsAndEffects(part, node, name, true);
      partCount += 1;
      return { name, part };
    }

    // FRAME, COMPONENT, INSTANCE, GROUP, RECTANGLE
    const hasVisualBox =
      node.type === "RECTANGLE" ||
      (node.fills ?? []).some((f) => f.visible !== false) ||
      (node.strokes ?? []).some((s) => s.visible !== false) ||
      (node.effects ?? []).some((e) => e.visible !== false && e.type === "DROP_SHADOW") ||
      (node.cornerRadius ?? 0) > 0 ||
      Boolean(node.rectangleCornerRadii?.some((r) => r > 0));

    const isAutoLayout = node.layoutMode === "HORIZONTAL" || node.layoutMode === "VERTICAL";
    const part: JsonObject = {
      type: hasVisualBox ? "rect" : "group",
      width: round2(Math.max(1, box.width)),
      height: round2(Math.max(1, box.height)),
    };

    if (isAutoLayout) {
      part.stack = node.layoutMode === "HORIZONTAL" ? "row" : "column";
      if ((node.itemSpacing ?? 0) > 0) part.gap = round2(node.itemSpacing!);
      const pt = round2(node.paddingTop ?? 0);
      const pr = round2(node.paddingRight ?? 0);
      const pb = round2(node.paddingBottom ?? 0);
      const pl = round2(node.paddingLeft ?? 0);
      if (pt || pr || pb || pl) {
        part.padding = pt === pr && pr === pb && pb === pl ? pt : [pt, pr, pb, pl];
      }
      const mainAlign = mapAlign(node.primaryAxisAlignItems);
      const crossAlign = mapAlign(node.counterAxisAlignItems);
      if (node.layoutMode === "HORIZONTAL") {
        if (mainAlign) part.alignX = mainAlign;
        if (crossAlign) part.alignY = crossAlign;
      } else {
        if (crossAlign) part.alignX = crossAlign;
        if (mainAlign) part.alignY = mainAlign;
      }
    } else if (!isRoot && !parentAutoLayout) {
      part.alignX = "start";
      part.alignY = "start";
      if (relX !== 0) part.translateX = relX;
      if (relY !== 0) part.translateY = relY;
    }

    if (hasVisualBox) {
      if (node.rectangleCornerRadii && node.rectangleCornerRadii.some((r) => r > 0)) {
        const [tl, tr, br, bl] = node.rectangleCornerRadii.map(round2);
        part.cornerRadius = tl === tr && tr === br && br === bl ? matcher.matchRadius(tl!) : [tl!, tr!, br!, bl!];
      } else if ((node.cornerRadius ?? 0) > 0) {
        part.cornerRadius = matcher.matchRadius(node.cornerRadius!);
      }
      if ((node.cornerSmoothing ?? 0) > 0) part.cornerStyle = "continuous";
      if (node.clipsContent) part.clip = true;
      applyPaintsAndEffects(part, node, name, true);
    } else if (node.opacity !== undefined && node.opacity < 0.999) {
      part.opacity = round2(node.opacity);
    }

    if (node.children && node.children.length > 0) {
      const childMap: Record<string, JsonObject> = {};
      for (const child of node.children) {
        const converted = convertNode(child, box, isAutoLayout, false);
        if (converted) childMap[converted.name] = converted.part;
      }
      if (Object.keys(childMap).length > 0) part.children = childMap;
    }

    partCount += 1;
    return { name, part };
  };

  const rootPart = convertNode(geometryRoot, rootBox, false, true);
  if (!rootPart) {
    throw new Error("Root Figma node is hidden or empty");
  }

  const componentObj: JsonObject = {
    width: round2(Math.max(1, rootBox.width)),
    height: round2(Math.max(1, rootBox.height)),
    ...(Object.keys(extractedProps).length > 0 ? { props: extractedProps } : {}),
    ...(Object.keys(extractedVariants).length > 0 ? { variants: extractedVariants } : {}),
    states: { idle: {} },
    machine: [{ state: "idle" }],
    parts: {
      [rootPart.name]: rootPart.part,
    },
  };

  const raw: JsonObject = {
    agim: 0,
    name: docName,
    doc: options.doc ?? `Imported from Figma "${root.name ?? docName}" with semantic theme tokens.`,
    fps: 60,
    component: componentObj,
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
