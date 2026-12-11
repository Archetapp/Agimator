import {
  applyComponentTimeline,
  blendLooks,
  componentLooks,
  componentStateTimeline,
  componentTimelineCues,
  componentTransition,
  evaluateComponentBindings,
  hasRootTapTrigger,
  interpolatePathData,
  layoutComponent,
  loadDocument,
  mirrorLook,
  prepareComponentTimeline,
  prepareTimeline,
  resolveBlendConfig,
  resolveComponentTrigger,
  resolvedPathData,
  resolveProps,
  sampleComponentTimeline,
  sampleComponentTransition,
  sampleParticle,
  sampleTimeline,
  stepComponentBindings,
  stepSpring,
  cuesBetween,
  themeColorResolver,
  wavePathData,
  type Appearance,
  type BindingSpringState,
  type ColorResolver,
  type LayoutDirection,
  type ComponentPathKey,
  type ComponentPathTrack,
  type ComponentPointer,
  type ComponentTapLocation,
  type ComponentTimeline,
  type ComponentTimelineFrame,
  type ComponentTimelineValue,
  type CubicSegment,
  type CubicSubpath,
  type Document,
  type Frame,
  type LayoutFrame,
  type Look,
  type PropValue,
  type RawComponentBinding,
  type RawPart,
  type RawWave,
  type ResolvedBlend,
  type ResolvedComponentTrigger,
  type RGBA,
  type SpringParams,
  type StateTimelineBinding,
  type Theme,
  type Timeline,
  type WaveContour,
} from "../../web/src/index.js";

export interface ComponentInput {
  pressed?: boolean;
  hovered?: boolean;
  focused?: boolean;
}

/** Converts an Agimator normalized RGBA tuple `[0..1]` into a React Native CSS `rgba(...)` string. */
export function rgbaToRnColor(rgba: number[] | RGBA | undefined): string {
  if (!rgba || rgba.length < 4) return "transparent";
  const r = Math.round(Math.max(0, Math.min(1, rgba[0]!)) * 255);
  const g = Math.round(Math.max(0, Math.min(1, rgba[1]!)) * 255);
  const b = Math.round(Math.max(0, Math.min(1, rgba[2]!)) * 255);
  const a = Math.round(Math.max(0, Math.min(1, rgba[3]!)) * 1000) / 1000;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** Platform-neutral React Native style object produced by the conformance-tested evaluator. */
export interface RnViewStyle {
  position?: "absolute" | "relative";
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  backgroundColor?: string;
  borderColor?: string;
  borderWidth?: number;
  borderTopLeftRadius?: number;
  borderTopRightRadius?: number;
  borderBottomRightRadius?: number;
  borderBottomLeftRadius?: number;
  opacity?: number;
  overflow?: "hidden" | "visible";
  shadowColor?: string;
  shadowOpacity?: number;
  shadowRadius?: number;
  shadowOffset?: { width: number; height: number };
  elevation?: number;
  transform?: Array<
    | { translateX: number }
    | { translateY: number }
    | { scale: number }
    | { scaleX: number }
    | { scaleY: number }
    | { rotate: string }
  >;
}

export interface RnTextStyle {
  color?: string;
  fontSize?: number;
  fontWeight?: string;
  lineHeight?: number;
  textAlign?: "left" | "center" | "right";
}

export interface RnRenderNode {
  name: string;
  type: RawPart["type"];
  box: LayoutFrame;
  style: RnViewStyle;
  /** Optional 2.5D extrusion plate rendered behind the face when `extrude > 0`. */
  extrudePlate?: RnViewStyle;
  text?: string;
  textStyle?: RnTextStyle;
  pathD?: string;
  pathViewBox?: [number, number, number, number];
  tapEvent?: string;
}

export interface RnComponentEvaluation {
  width: number;
  height: number;
  state: string;
  /** State-bound ambient timeline metadata for `state`, if declared (spec §5). */
  stateTimeline?: StateTimelineBinding;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  disabled: boolean;
  nodes: RnRenderNode[];
}

export interface RnComponentEvalOptions {
  props?: Record<string, PropValue>;
  input?: ComponentInput;
  /** Optional normalized pointer position `[0, 1]` for reactive bindings (spec §7.3). */
  pointer?: ComponentPointer;
  theme?: Theme;
  appearance?: Appearance;
  resolveColor?: ColorResolver;
  availableWidth?: number;
  /** Optional sampled component timeline frame to overlay onto the state's looks. */
  timelineFrame?: ComponentTimelineFrame;
  /**
   * Layout direction (spec §2.2); default `"ltr"`. Pass `I18nManager.isRTL ? "rtl" : "ltr"`. Under `"rtl"` the
   * nodes' `left` is already mirrored, so render them in a container with `direction: "ltr"`, where React Native
   * doesn't swap `left` again. `pointer` counts from the leading edge, as it does on every runtime.
   */
  layoutDirection?: LayoutDirection;
}

function buildTransforms(look: Look): RnViewStyle["transform"] {
  const transforms: NonNullable<RnViewStyle["transform"]> = [];
  const tx = Number(look.translateX ?? 0);
  const ty = Number(look.translateY ?? 0);
  const scale = Number(look.scale ?? 1);
  const scaleX = Number(look.scaleX ?? 1);
  const scaleY = Number(look.scaleY ?? 1);
  const rotate = Number(look.rotate ?? 0);
  if (Math.abs(tx) > 1e-4) transforms.push({ translateX: tx });
  if (Math.abs(ty) > 1e-4) transforms.push({ translateY: ty });
  if (Math.abs(scale - 1) > 1e-4) transforms.push({ scale });
  if (Math.abs(scaleX - 1) > 1e-4) transforms.push({ scaleX });
  if (Math.abs(scaleY - 1) > 1e-4) transforms.push({ scaleY });
  if (Math.abs(rotate) > 1e-4) transforms.push({ rotate: `${rotate}rad` });
  return transforms.length > 0 ? transforms : undefined;
}

function resolveStateName(
  doc: Document,
  props: Record<string, PropValue>,
  input: ComponentInput,
): string {
  const comp = doc.component!;
  const scope: Record<string, PropValue | boolean> = { ...props, pressed: Boolean(input.pressed), hovered: Boolean(input.hovered), focused: Boolean(input.focused) };
  for (const rule of comp.machine ?? []) {
    if (!rule.when) return rule.state;
    const matched = Object.entries(rule.when).every(([k, expected]) => scope[k] === expected);
    if (matched) return rule.state;
  }
  return Object.keys(comp.states)[0] ?? "idle";
}

function collectParts(parts: Record<string, RawPart>, out: Map<string, RawPart>): void {
  for (const [name, part] of Object.entries(parts)) {
    out.set(name, part);
    if (part.children) collectParts(part.children, out);
  }
}

/**
 * Evaluates a `.agim` component document using the shared conformance-tested Agimator evaluator
 * and returns positioned React Native `ViewStyle` / `TextStyle` render nodes, 2.5D extrusion plates,
 * and accessibility metadata.
 */
export function evaluateRnComponent(doc: Document, options: RnComponentEvalOptions = {}): RnComponentEvaluation {
  if (!doc.component) throw new Error(`Document "${doc.name}" is not a component document`);
  const comp = doc.component;
  const props = resolveProps(comp, options.props ?? {});
  const input: ComponentInput = options.input ?? {};
  const state = resolveStateName(doc, props, input);
  const resolveColor: ColorResolver =
    options.resolveColor ??
    (options.theme ? themeColorResolver(options.theme, options.appearance ?? "light") : () => [0, 0, 0, 1]);

  const measureText = (text: string, styleToken: string, maxWidth: number) => {
    const tokenName = styleToken.replace(/^token:/, "");
    const style = options.theme?.textStyles?.[tokenName];
    const fontSize = style?.size ?? 15;
    const lineHeight = style?.lineHeight ?? Math.round(fontSize * 1.3);
    const width = Math.min(maxWidth || Infinity, Math.max(8, text.length * fontSize * 0.58));
    return [width, lineHeight] as [number, number];
  };

  const layout = layoutComponent(
    comp,
    props,
    [options.availableWidth ?? 360, 0],
    measureText,
    options.theme,
    options.layoutDirection ?? "ltr",
  );
  const rtl = options.layoutDirection === "rtl";
  const baseLooks = componentLooks(comp, props, state, resolveColor, options.theme);
  const withTimeline = options.timelineFrame ? applyComponentTimeline(baseLooks, options.timelineFrame) : baseLooks;
  const looks = evaluateComponentBindings(
    comp,
    withTimeline,
    props,
    { pressed: Boolean(input.pressed), hovered: Boolean(input.hovered), focused: Boolean(input.focused) },
    state,
    doc.fps,
    layout.size,
    options.pointer ?? { x: 0.5, y: 0.5 },
  );
  const stateTimeline = componentStateTimeline(comp, props, state);
  const rawParts = new Map<string, RawPart>();
  collectParts(comp.parts, rawParts);

  const nodes: RnRenderNode[] = [];
  for (const [name, box] of Object.entries(layout.frames)) {
    const [x, y, width, height] = box;
    const raw = rawParts.get(name);
    const type = raw?.type ?? "group";
    // Mirrored after every source of motion is combined (spec §4.1).
    const look = rtl ? mirrorLook(looks[name] ?? {}, type) : looks[name] ?? {};
    const opacity = Number(look.opacity ?? 1);
    const extrude = Number(look.extrude ?? 0);
    const extrudeRest = Number(look.extrudeRest ?? extrude);
    const depthShift = Math.max(0, extrudeRest - extrude);
    const radii = Array.isArray(look.cornerRadius) ? (look.cornerRadius as number[]) : [0, 0, 0, 0];
    const [tl = 0, tr = 0, br = 0, bl = 0] = type === "ellipse"
      ? [height / 2, height / 2, height / 2, height / 2]
      : radii;

    const baseTransforms = buildTransforms(look) ?? [];
    if (depthShift > 0) baseTransforms.push({ translateY: depthShift });

    const style: RnViewStyle = {
      position: "absolute",
      left: x,
      top: y,
      width,
      height,
      opacity,
      ...(tl || tr || br || bl
        ? {
            borderTopLeftRadius: tl,
            borderTopRightRadius: tr,
            borderBottomRightRadius: br,
            borderBottomLeftRadius: bl,
          }
        : {}),
      ...(look.clip ? { overflow: "hidden" } : {}),
      ...(baseTransforms.length > 0 ? { transform: baseTransforms } : {}),
    };

    if (type === "rect" || type === "ellipse") {
      const fill = look.fill as number[] | undefined;
      if (fill && fill[3]! > 0) style.backgroundColor = rgbaToRnColor(fill);
      const stroke = look.stroke as number[] | undefined;
      const strokeWidth = Number(look.strokeWidth ?? 0);
      if (stroke && stroke[3]! > 0 && strokeWidth > 0) {
        style.borderColor = rgbaToRnColor(stroke);
        style.borderWidth = strokeWidth;
      }
      const shadowOpacity = Number(look.shadowOpacity ?? 0);
      const shadowRadius = Number(look.shadowRadius ?? 0);
      if (shadowOpacity > 0 && shadowRadius > 0) {
        style.shadowColor = rgbaToRnColor(look.shadowColor as number[] | undefined);
        style.shadowOpacity = shadowOpacity;
        style.shadowRadius = shadowRadius;
        style.shadowOffset = {
          width: Number(look.shadowOffsetX ?? 0),
          height: Number(look.shadowOffsetY ?? 0),
        };
        style.elevation = Math.max(1, Math.round(shadowRadius * 0.6));
      }
    }

    let extrudePlate: RnViewStyle | undefined;
    if ((type === "rect" || type === "ellipse") && extrude > 0) {
      extrudePlate = {
        position: "absolute",
        left: x,
        top: y + depthShift + extrude,
        width,
        height,
        backgroundColor: rgbaToRnColor(look.extrudeFill as number[] | undefined),
        borderTopLeftRadius: tl,
        borderTopRightRadius: tr,
        borderBottomRightRadius: br,
        borderBottomLeftRadius: bl,
        opacity,
      };
    }

    const node: RnRenderNode = {
      name,
      type,
      box,
      style,
      ...(extrudePlate ? { extrudePlate } : {}),
      ...(typeof raw?.tap === "string" ? { tapEvent: raw.tap } : {}),
    };

    if (type === "text") {
      const rawText = String(look.text ?? raw?.text ?? "");
      const styleToken = String(raw?.style ?? "").replace(/^token:/, "");
      const ts = options.theme?.textStyles?.[styleToken];
      const leading = rtl ? "right" : "left";
      const trailing = rtl ? "left" : "right";
      const align = raw?.textAlign === "center" ? "center" : raw?.textAlign === "end" ? trailing : leading;
      node.text = rawText;
      node.textStyle = {
        color: rgbaToRnColor(look.color as number[] | undefined),
        fontSize: ts?.size ?? 15,
        fontWeight: String(ts?.weight ?? 600),
        ...(ts?.lineHeight ? { lineHeight: ts.lineHeight } : {}),
        textAlign: align,
      };
    }

    if (type === "path") {
      node.pathD = resolvedPathData(look) || String(raw?.d ?? "");
      if (Array.isArray(look.viewBox) && look.viewBox.length === 4) {
        node.pathViewBox = look.viewBox as [number, number, number, number];
      }
    }

    nodes.push(node);
  }

  const a11y = comp.accessibility;
  let accessibilityLabel: string | undefined;
  if (typeof a11y?.label === "string") {
    accessibilityLabel = a11y.label.startsWith("=") ? String(props[a11y.label.slice(1)] ?? "") : a11y.label;
  }
  const disabled = a11y?.disabledWhen
    ? Object.entries(a11y.disabledWhen).every(([k, expected]) => props[k] === expected)
    : false;

  return {
    width: layout.size[0],
    height: layout.size[1],
    state,
    ...(stateTimeline ? { stateTimeline } : {}),
    ...(a11y?.role ? { accessibilityRole: a11y.role } : {}),
    ...(accessibilityLabel ? { accessibilityLabel } : {}),
    disabled,
    nodes,
  };
}

export interface RnTimelineFrame {
  frame: number;
  values: Frame;
  particles: Array<{
    key: string;
    x: number;
    y: number;
    width: number;
    height: number;
    cornerRadius: number;
    rotate: number;
    opacity: number;
    color: string;
  }>;
  cues: Array<{ frame: number; emit: string; value?: number }>;
}

/**
 * Conformance-tested timeline & particle frame evaluator for React Native.
 * Drives `Animated` values or frame-synced `View` transforms identically to Web, Swift, and Kotlin.
 */
export class RnTimelineSession {
  readonly timeline: Timeline;
  private lastCueFrame = -1;

  constructor(
    doc: Document | string,
    timelineName?: string,
    options: { params?: Record<string, number>; theme?: Theme; appearance?: Appearance; resolveColor?: ColorResolver } = {},
  ) {
    const parsed = typeof doc === "string" ? loadDocument(doc) : doc;
    const chosen = timelineName ?? Object.keys(parsed.timelines)[0];
    if (!chosen) throw new Error(`Document "${parsed.name}" has no timelines`);
    const resolveColor =
      options.resolveColor ??
      (options.theme ? themeColorResolver(options.theme, options.appearance ?? "light") : undefined);
    this.timeline = prepareTimeline(parsed, chosen, {
      ...(options.params ? { params: options.params } : {}),
      ...(resolveColor ? { resolveColor } : {}),
    });
  }

  sample(frame: number): RnTimelineFrame {
    const clamped = Math.max(0, Math.min(this.timeline.duration, frame));
    const values = sampleTimeline(this.timeline, clamped);
    const seconds = clamped / this.timeline.fps;
    const particles: RnTimelineFrame["particles"] = [];
    for (const p of this.timeline.particles) {
      const sample = sampleParticle(p, seconds);
      if (!sample) continue;
      particles.push({
        key: `${p.emitter}-${p.index}`,
        x: sample.translateX ?? 0,
        y: sample.translateY ?? 0,
        width: p.shape.width,
        height: p.shape.height,
        cornerRadius: p.shape.type === "ellipse" ? p.shape.height / 2 : p.shape.cornerRadius,
        rotate: sample.rotate ?? 0,
        opacity: sample.opacity ?? 1,
        color: rgbaToRnColor(p.shape.fill),
      });
    }
    const cues = cuesBetween(this.timeline, this.lastCueFrame, clamped).map((c) => ({
      frame: c.frame,
      emit: c.emit,
      ...(c.value !== undefined ? { value: c.value } : {}),
    }));
    this.lastCueFrame = clamped;
    return { frame: clamped, values, particles, cues };
  }

  reset(): void {
    this.lastCueFrame = -1;
  }
}

export {
  applyComponentTimeline,
  blendLooks,
  componentLooks,
  componentStateTimeline,
  componentTimelineCues,
  componentTransition,
  cuesBetween,
  evaluateComponentBindings,
  hasRootTapTrigger,
  interpolatePathData,
  loadDocument,
  prepareComponentTimeline,
  prepareTimeline,
  resolveBlendConfig,
  resolveComponentTrigger,
  resolvedPathData,
  sampleComponentTimeline,
  sampleComponentTransition,
  sampleParticle,
  sampleTimeline,
  stepComponentBindings,
  stepSpring,
  themeColorResolver,
  wavePathData,
  type BindingSpringState,
  type ComponentPathKey,
  type ComponentPathTrack,
  type ComponentPointer,
  type ComponentTapLocation,
  type ComponentTimeline,
  type ComponentTimelineFrame,
  type ComponentTimelineValue,
  type CubicSegment,
  type CubicSubpath,
  type RawComponentBinding,
  type RawWave,
  type ResolvedBlend,
  type ResolvedComponentTrigger,
  type SpringParams,
  type StateTimelineBinding,
  type WaveContour,
};
