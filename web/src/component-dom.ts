import {
  blendLooks,
  componentDisabled,
  componentRootSize,
  componentLooks,
  componentParts,
  componentState,
  componentStateTimeline,
  isSolid,
  componentTransition,
  layoutComponent,
  resolveProps,
  sampleComponentTransition,
  type LayoutDirection,
  type LayoutFrame,
  type Look,
  type RawPart,
  type PartInfo,
  type PropValue,
  type RawComponent,
  type ResolvedComponentTransition,
  type TextMeasurer,
} from "./component.js";
import { currentAppearance, onAppearanceChange } from "./appearance.js";
import {
  captureInertialTransition,
  resolveBlendConfig,
  sampleInertialTransition,
  stepComponentBindings,
  type BindingSpringState,
  type ComponentPointer,
  type LookVelocities,
} from "./component-bindings.js";
import { mirrorComponentLooks } from "./component-direction.js";
import { createShapeStroke, createPathDrawing, createSolid, css, drawPath, drawSolid, type Solid } from "./component-dom-draw.js";
import { gooContours, gooPathData, gooShape, type GooShape } from "./component-goo.js";
import {
  applyComponentTimeline,
  componentTimelineCues,
  hasRootTapTrigger,
  prepareComponentTimeline,
  resolveComponentTrigger,
  sampleComponentTimeline,
  type ComponentTapLocation,
  type ComponentTimeline,
} from "./component-timeline.js";
import { imageUrl } from "./images.js";
import { themeColorResolver, themeTextStyle, type Theme } from "./theme.js";
import type { ColorResolver, Document, Easing } from "./types.js";

/** A text style token resolved for CSS. */
export interface TextStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number | string;
  lineHeight: number;
  letterSpacing?: number;
}

/** Turns a text style token path such as `type.button` into a CSS font. */
export type TextStyleResolver = (token: string) => TextStyle;

/** Optional crossfade and completion options for `DomComponent.play()`. */
export interface PlayTimelineOptions {
  /** Crossfade duration in ms or theme motion token (`"token:motion.*"`) when entering the timeline. */
  blendIn?: number | string;
  /** Crossfade duration in ms or theme motion token (`"token:motion.*"`) when leaving the timeline. */
  blendOut?: number | string;
  /** Completion behavior when a one-shot timeline ends: `"resumeStateTimeline"` (default) or `"stop"`. */
  then?: "resumeStateTimeline" | "stop";
  /** Internal flag marking a state-bound ambient timeline. */
  isStateTimeline?: boolean;
}

/** How a DOM component is themed and driven. Without resolvers it uses its bundle theme in the current appearance. */
export interface DomComponentOptions {
  props?: Record<string, PropValue>;
  theme?: Theme;
  resolveColor?: ColorResolver;
  resolveTextStyle?: TextStyleResolver;
  /** Defaults to the viewer's `prefers-reduced-motion`. */
  reduceMotion?: boolean;
  /**
   * Which way the component lays out (spec §4.1). Defaults to the CSS `direction` of the element it is mounted in,
   * so a page or container with `dir="rtl"` mirrors it.
   */
  layoutDirection?: LayoutDirection;
}

function font(style: TextStyle): Partial<CSSStyleDeclaration> {
  return {
    fontFamily: style.fontFamily,
    fontSize: `${style.fontSize}px`,
    fontWeight: String(style.fontWeight),
    lineHeight: `${style.lineHeight}px`,
    letterSpacing: style.letterSpacing === undefined ? "normal" : `${style.letterSpacing}px`,
  };
}

/** The browser's text engine, measuring off screen with the element's own font. */
/** The widest line of the wrapped text in `probe`: the widest run of its text's line boxes, never past `maxWidth`. */
function widestLine(probe: HTMLElement, maxWidth: number): number {
  const node = probe.firstChild;
  if (!node) return 0;
  const range = document.createRange();
  range.selectNodeContents(node);
  const lines = new Map<number, [number, number]>();
  for (const rect of Array.from(range.getClientRects())) {
    if (rect.width <= 0) continue;
    const key = Math.round(rect.top * 2);
    const [left, right] = lines.get(key) ?? [rect.left, rect.right];
    lines.set(key, [Math.min(left, rect.left), Math.max(right, rect.right)]);
  }
  let widest = 0;
  for (const [left, right] of lines.values()) widest = Math.max(widest, right - left);
  return Math.min(maxWidth, widest);
}

/** The width a hugging root is laid out at when no box offers it a width: wide enough for any one-line label, so it takes its natural width. */
const HUGGING_UNBOUNDED = 100_000;

/** Lets a host's content inside a part take pointer events: every part's own element and drawing ignores the pointer (inline), and this rule gives back the default to the host's elements placed in a part. */
function installSlotStyle(): void {
  if (typeof document === "undefined" || typeof document.getElementById !== "function" || !document.head || document.getElementById("bba-slot-style")) return;
  const style = document.createElement("style");
  style.id = "bba-slot-style";
  style.textContent = "[data-bba-part] > :not([data-bba-part]) { pointer-events: auto; }";
  document.head.append(style);
}

export function domTextMeasurer(resolveTextStyle: TextStyleResolver): TextMeasurer {
  const probe = document.createElement("div");
  Object.assign(probe.style, { position: "absolute", left: "-10000px", top: "0", visibility: "hidden", pointerEvents: "none" });
  const cache = new Map<string, [number, number]>();
  return (text, style, maxWidth, hugLines = false) => {
    const key = `${style}\u0000${maxWidth}\u0000${hugLines}\u0000${text}`;
    const cached = cache.get(key);
    if (cached) return cached;
    if (!probe.isConnected) document.body.append(probe);
    const resolved = resolveTextStyle(style);
    Object.assign(probe.style, font(resolved), { whiteSpace: "pre", width: "auto" });
    probe.textContent = text || "​";
    let width = text ? probe.getBoundingClientRect().width : 0;
    let height = probe.getBoundingClientRect().height;
    if (width > maxWidth && maxWidth > 0) {
      Object.assign(probe.style, { whiteSpace: "pre-wrap", width: `${maxWidth}px` });
      width = hugLines ? widestLine(probe, maxWidth) : maxWidth;
      height = probe.getBoundingClientRect().height;
    }
    const size: [number, number] = [width, Math.max(height, resolved.lineHeight)];
    probe.remove();
    cache.set(key, size);
    return size;
  };
}

/**
 * One of the app's elements, built from its file as real DOM (spec/components.md):
 * an element per part, laid out by the reference layout with the browser's text
 * engine, driven by presses, hover, focus and keys, and eased between states.
 */
export class DomComponent {
  /** The component's root element. Put it in a container whose width it fills. */
  readonly element: HTMLElement;
  private readonly component: RawComponent;
  private readonly parts: Map<string, PartInfo>;
  private readonly elements = new Map<string, HTMLElement>();
  /** Each rect's solid (spec §3.3, §3.4): its walls and the shadow it casts, under the face. */
  private readonly solids = new Map<string, Solid>();
  private readonly faceSizes = new Map<string, [number, number]>();
  private readonly shapeStrokes = new Map<string, SVGPathElement>();
  /** The component's size at its last layout, for timelines that scale with it (spec §7.1). */
  private laidOutSize: [number, number] = [0, 0];
  private measure: TextMeasurer;
  /** The box whose width a hugging root is offered, watched for size changes alongside the container. */
  private widthSource: HTMLElement | null = null;
  private readonly fontsLoaded = () => {
    this.measure = domTextMeasurer(this.resolveTextStyle);
    if (this.element.isConnected) this.relayout(true);
  };
  private readonly handlers = new Map<string, Array<(value?: number) => void>>();
  private readonly paths = new Map<string, SVGPathElement>();
  /** Each part's laid-out frame relative to its parent, for liquid goo (spec §3.10). */
  private readonly frames = new Map<string, LayoutFrame>();
  /** A goo container's merged silhouette, drawn under its children. */
  private readonly gooLayers = new Map<string, SVGPathElement>();
  /** What each goo layer last drew, so an unchanged frame is not traced again. */
  private readonly gooDrawn = new Map<string, string>();
  /** The look each part was last drawn with, so a frame only touches the parts that changed. */
  private readonly drawn = new Map<string, Look>();
  /** Parts that are buttons of their own (spec §7): their event by part name. */
  private readonly partTaps = new Map<string, string>();
  /** The part a press started on, while it lasts. */
  private pressedPart: { name: string; event: string } | null = null;
  private playbackGeneration = 0;
  private playing: {
    timeline: ComponentTimeline;
    params: Record<string, number>;
    start: number;
    frame: number;
    frameId: number;
    isStateTimeline: boolean;
    isFrozenFrame?: boolean;
    blendOut?: number | string;
    then: "resumeStateTimeline" | "stop";
  } | null = null;
  private timelineBlend: { from: Record<string, Look>; start: number; durationMs: number; easing: Easing } | null = null;
  private pointer: ComponentPointer = { x: 0.5, y: 0.5 };
  private bindingStates: BindingSpringState[] = [];
  private lastBindingTime: number | null = null;
  private overlayFrameId = 0;
  private readonly stateHandlers: Array<(state: string) => void> = [];
  private readonly resizeObserver: ResizeObserver;
  private props: Record<string, PropValue>;
  private inputs: Record<string, boolean> = { pressed: false, hovered: false, focused: false };
  private running: { transition: ResolvedComponentTransition; start: number } | null = null;
  private lookVelocities: LookVelocities | null = null;
  private forced: string | null = null;
  private current: string;
  private shown: Record<string, Look>;
  private animation = 0;
  private stopAppearance: (() => void) | null = null;
  private direction: LayoutDirection = "ltr";
  private readonly resolveTextStyle: TextStyleResolver;
  private readonly theme: Theme | undefined;

  constructor(
    private readonly doc: Document,
    private options: DomComponentOptions,
  ) {
    if (!doc.component) throw new Error(`${doc.name} is not a component`);
    this.component = doc.component;
    this.parts = componentParts(this.component);
    this.props = resolveProps(this.component, options.props);
    const theme = options.theme ?? doc.theme;
    this.theme = theme;
    this.resolveTextStyle =
      options.resolveTextStyle ??
      ((token) => {
        const style = theme ? themeTextStyle(theme, token, "web") : undefined;
        return style
          ? { fontFamily: style.family, fontSize: style.size, fontWeight: style.weight, lineHeight: style.lineHeight, ...(style.tracking ? { letterSpacing: style.tracking } : {}) }
          : { fontFamily: "system-ui, sans-serif", fontSize: 15, fontWeight: 400, lineHeight: 20 };
      });
    if (!options.resolveColor && theme) {
      this.options = { ...options, resolveColor: themeColorResolver(theme, currentAppearance()) };
      this.stopAppearance = onAppearanceChange(() => this.setColorResolver(themeColorResolver(theme, currentAppearance())));
    }
    this.measure = domTextMeasurer(this.resolveTextStyle);
    this.element = document.createElement("div");
    this.element.dataset.bbaComponent = doc.name;
    Object.assign(this.element.style, { position: "relative", touchAction: "manipulation", userSelect: "none", webkitUserSelect: "none" });
    if (this.component.accessibility?.focusRing) this.element.style.outline = "none";
    this.build();
    this.current = this.computeState();
    this.shown = this.looksFor(this.current);
    this.applyLooks(this.shown);
    this.wireInput();
    this.syncStateTimeline(true);
    this.resizeObserver = new ResizeObserver(() => this.relayout());
    installSlotStyle();
    if (typeof document !== "undefined" && document.fonts) {
      document.fonts.addEventListener?.("loadingdone", this.fontsLoaded);
      document.fonts.ready?.then(this.fontsLoaded, () => undefined);
    }
    this.updateAccessibility();
  }

  /** The state on screen. */
  get state(): string {
    return this.current;
  }

  /** Calls `handler` for the event `name`, such as `tap`. */
  on(name: string, handler: (value?: number) => void): void {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), handler]);
  }

  /** The element that draws part `name`, for a host to put its own content in: a child moves, fades, scales and flips with the part. The component's own drawing ignores the pointer, but the host's content takes taps, clicks and hovers as usual, and a press that starts on it doesn't press the component. */
  partElement(name: string): HTMLElement | undefined {
    return this.elements.get(name);
  }

  /** Calls `handler` whenever the state changes. */
  onState(handler: (state: string) => void): void {
    this.stateHandlers.push(handler);
  }

  /** Puts the element in `container` and lays it out at the container's width. */
  mount(container: HTMLElement): void {
    container.append(this.element);
    this.resizeObserver.observe(container);
    this.relayout();
  }

  /** Changes props; layout and looks follow, and a state change eases. */
  setProps(props: Record<string, PropValue>): void {
    const next = resolveProps(this.component, { ...this.props, ...props });
    const keys = new Set([...Object.keys(next), ...Object.keys(this.props)]);
    const equal = (a: PropValue | undefined, b: PropValue | undefined) =>
      a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, index) => v === b[index]));
    if ([...keys].every((key) => equal(next[key], this.props[key]))) return;
    this.props = next;
    this.updateAccessibility();
    this.relayout(true);
    this.refresh();
  }

  /** Swaps the color resolver, for a theme change; the looks follow at once. */
  setColorResolver(resolveColor: ColorResolver): void {
    this.options = { ...this.options, resolveColor };
    this.shown = this.looksFor(this.current);
    this.applyLooks(this.shown);
  }

  /** Shows a state regardless of input, for previews and screenshots; null hands control back to the machine. */
  showState(state: string | null): void {
    this.forced = state;
    this.refresh();
  }

  /** The direction the component is laid out in (spec §4.1). */
  get layoutDirection(): LayoutDirection {
    return this.direction;
  }

  /** Lays the component out right to left or left to right; null follows the CSS `direction` of its container again. */
  setLayoutDirection(direction: LayoutDirection | null): void {
    this.options = { ...this.options, layoutDirection: direction ?? undefined };
    this.relayout();
  }

  /**
   * Updates normalized pointer coordinates `[0, 1]` from the component's top-left corner, and optional hover state,
   * for reactive bindings (spec §7.3). Under RTL bindings read `pointerX` from the right edge.
   */
  setPointer(x: number, y: number, hovered?: boolean): void {
    const clamp = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5);
    const nx = this.direction === "rtl" ? 1 - clamp(x) : clamp(x);
    const ny = clamp(y);
    const moved = nx !== this.pointer.x || ny !== this.pointer.y;
    this.pointer = { x: nx, y: ny };
    if (hovered !== undefined) this.setInput("hovered", hovered);
    if ((moved || hovered !== undefined) && this.component.bindings?.length) {
      this.wakeOverlay();
    }
  }

  /** Takes the element out and stops listening. */
  destroy(): void {
    this.playbackGeneration++;
    cancelAnimationFrame(this.animation);
    cancelAnimationFrame(this.overlayFrameId);
    this.overlayFrameId = 0;
    if (this.playing) cancelAnimationFrame(this.playing.frameId);
    this.playing = null;
    this.timelineBlend = null;
    this.stopAppearance?.();
    this.resizeObserver.disconnect();
    if (typeof document !== "undefined") document.fonts?.removeEventListener?.("loadingdone", this.fontsLoaded);
    this.element.remove();
  }

  private build(): void {
    for (const [name, info] of this.parts) {
      const element = document.createElement("div");
      element.dataset.part = name;
      element.dataset.bbaPart = "";
      Object.assign(element.style, { position: "absolute", boxSizing: "border-box", pointerEvents: "none" });
      // The paragraph direction comes from the text's first strong character, else the layout direction (spec §4.1).
      if (info.type === "text") Object.assign(element.style, { whiteSpace: "pre-wrap", overflowWrap: "break-word", unicodeBidi: "plaintext" });
      this.elements.set(name, element);
      const parent = info.parent ? this.elements.get(info.parent)! : this.element;
      if (isSolid(info.type)) {
        const solid = createSolid();
        this.solids.set(name, solid);
        parent.append(solid.element);
      }
      if (info.type === "path") this.paths.set(name, createPathDrawing(element));
      if (isSolid(info.type)) this.shapeStrokes.set(name, createShapeStroke(element));
      parent.append(element);
    }
  }

  /**
   * The width the root is offered. A root that fills takes its container's width. A hugging root
   * is offered the width of the nearest box that keeps its width without the component: in a
   * shrink-to-fit container (inline-flex, a flex or grid item, a float, a box not laid out yet)
   * the container's width comes from the component itself, so measuring against it would only
   * repeat whatever width the component had, truncating its text for good after a narrow first
   * layout. With no such box (nothing laid out yet) it gets its natural width.
   *
   * The component is taken out by zeroing its width, not hiding it: its parts are absolutely
   * placed, so its width is all it gives its container. Hiding it would also drop its height for
   * that measuring layout, and a scroller around it (a chat thread at its bottom) would clamp its
   * scroll position to the shorter content and stay there.
   */
  private offeredWidth(): number {
    const host = this.element.parentElement;
    if (!host) return 0;
    if (componentRootSize(this.component, this.props).width !== "hug") return host.clientWidth;
    const chain: HTMLElement[] = [];
    for (let box: HTMLElement | null = host; box; box = box.parentElement) chain.push(box);
    const before = chain.map((box) => box.clientWidth);
    const width = this.element.style.width;
    this.element.style.width = "0px";
    const without = chain.map((box) => box.clientWidth);
    this.element.style.width = width;
    const index = chain.findIndex((box, at) => without[at]! > 0 && Math.abs(without[at]! - before[at]!) < 0.5);
    this.watchWidthSource(index >= 0 ? chain[index]! : null);
    if (index < 0) return HUGGING_UNBOUNDED;
    const box = chain[index]!;
    const style = getComputedStyle(box);
    return Math.max(0, box.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0));
  }

  private watchWidthSource(box: HTMLElement | null): void {
    if (box === this.widthSource) return;
    if (this.widthSource && this.widthSource !== this.element.parentElement) this.resizeObserver.unobserve(this.widthSource);
    this.widthSource = box;
    if (box) this.resizeObserver.observe(box);
  }

  /** The host's layout direction, or the CSS `direction` the component's container gives it. */
  private resolveDirection(): LayoutDirection {
    if (this.options.layoutDirection) return this.options.layoutDirection;
    const host = this.element.parentElement;
    if (!host || typeof getComputedStyle !== "function") return "ltr";
    return getComputedStyle(host).direction === "rtl" ? "rtl" : "ltr";
  }

  private relayout(propsChanged = false): void {
    const host = this.element.parentElement;
    const width = this.offeredWidth();
    const height = componentRootSize(this.component, this.props).height === "fill" ? host?.clientHeight ?? 0 : 100_000;
    const direction = this.resolveDirection();
    if (direction !== this.direction) {
      // The pointer is kept along the layout direction; keep it on the same spot on screen.
      this.pointer = { x: 1 - this.pointer.x, y: this.pointer.y };
      this.direction = direction;
    }
    this.element.dir = direction;
    const { size, frames } = layoutComponent(this.component, this.props, [width, height], this.measure, this.theme, direction);
    if (this.playing && (propsChanged || size[0] !== this.laidOutSize[0] || size[1] !== this.laidOutSize[1])) {
      this.playing.timeline = prepareComponentTimeline(this.component, this.props, this.playing.timeline.name, this.doc.fps, this.playing.params, size);
    }
    this.laidOutSize = size;
    this.drawn.clear();
    Object.assign(this.element.style, { width: `${size[0]}px`, height: `${size[1]}px` });
    for (const [name, frame] of Object.entries(frames)) this.place(name, frame);
    const statics = this.looksFor(this.current);
    for (const [name, info] of this.parts) {
      if (info.type !== "text") continue;
      const look = statics[name];
      const element = this.elements.get(name)!;
      element.textContent = String(look?.text ?? "");
      Object.assign(element.style, font(this.resolveTextStyle(String(look?.style ?? ""))));
      const leading = direction === "rtl" ? "right" : "left";
      const trailing = direction === "rtl" ? "left" : "right";
      element.style.textAlign = look?.textAlign === "center" ? "center" : look?.textAlign === "end" ? trailing : leading;
      const lines = typeof look?.maxLines === "number" ? look.maxLines : 0;
      element.style.setProperty("display", lines > 0 ? "-webkit-box" : "");
      element.style.setProperty("-webkit-box-orient", lines > 0 ? "vertical" : "");
      element.style.setProperty("-webkit-line-clamp", lines > 0 ? String(lines) : "");
      // A text part laid out with no width or height (chatBubble's label while the host draws the message)
      // would otherwise wrap a letter per line and overflow into the page's scroll area.
      const frame = frames[name];
      const collapsed = frame != null && (frame[2] <= 0 || frame[3] <= 0);
      const minScale = typeof look?.minScale === "number" ? look.minScale : 1;
      const shrinks = minScale < 1;
      if (shrinks) {
        const styleName = String(look?.style ?? "");
        const natural = this.measure(String(look?.text ?? ""), styleName, 100_000)[0];
        const width = frame?.[2] ?? natural;
        const scale = natural > width && natural > 0 ? Math.max(minScale, width / natural) : 1;
        element.style.fontSize = `${this.resolveTextStyle(styleName).fontSize * scale}px`;
      }
      element.style.setProperty("white-space", shrinks ? "nowrap" : "");
      element.style.setProperty("text-overflow", shrinks ? "ellipsis" : "");
      element.style.setProperty("overflow", lines > 0 || collapsed || shrinks ? "hidden" : "");
    }
    this.applyLooks(this.shown);
  }

  private place(name: string, [x, y, width, height]: LayoutFrame): void {
    Object.assign(this.elements.get(name)!.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    const solid = this.solids.get(name);
    if (solid) Object.assign(solid.element.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    this.faceSizes.set(name, [width, height]);
    this.frames.set(name, [x, y, width, height]);
  }

  private computeState(): string {
    return this.forced ?? componentState(this.component, this.props, this.inputs);
  }

  private looksFor(state: string): Record<string, Look> {
    return componentLooks(this.component, this.props, state, this.options.resolveColor ?? (() => [0.5, 0.5, 0.5, 1]), this.theme);
  }

  private get reduceMotion(): boolean {
    return this.options.reduceMotion ?? window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  private refresh(): void {
    const next = this.computeState();
    const target = this.looksFor(next);
    const previous = this.current;
    this.current = next;
    if (next !== previous) for (const handler of this.stateHandlers) handler(next);
    const transition = next === previous || this.reduceMotion ? this.continuingTransition() : componentTransition(this.component, previous, next, this.doc.fps, this.theme);
    cancelAnimationFrame(this.animation);
    if (!transition) {
      this.running = null;
      this.lookVelocities = null;
      this.shown = target;
      this.applyLooks(target);
    } else {
      this.animate(transition, this.shown, target);
    }
    this.syncStateTimeline(false, previous);
  }

  /** The rest of a state transition still easing when the looks change within the same state: it eases on from the look on screen over the time it had left, rather than snapping. */
  private continuingTransition(): ResolvedComponentTransition | null {
    if (this.reduceMotion || !this.running) return null;
    const left = this.running.transition.frames - ((performance.now() - this.running.start) / 1000) * this.doc.fps;
    if (left <= 1) return null;
    return {
      frames: left,
      easing: this.running.transition.easing,
      ...(this.running.transition.blendMode ? { blendMode: this.running.transition.blendMode } : {}),
      ...(this.running.transition.inertialDurationSec !== undefined ? { inertialDurationSec: left / this.doc.fps } : {}),
      ...(this.running.transition.colorSpace ? { colorSpace: this.running.transition.colorSpace } : {}),
      ...(this.running.transition.hueMode ? { hueMode: this.running.transition.hueMode } : {}),
    };
  }

  private animate(transition: ResolvedComponentTransition, from: Record<string, Look>, to: Record<string, Look>): void {
    const start = performance.now();
    this.running = { transition, start };
    if (transition.blendMode === "inertial") {
      const durationSec = transition.inertialDurationSec ?? Math.max(0.001, transition.frames / this.doc.fps);
      const inertial = captureInertialTransition(from, to, this.lookVelocities, durationSec);
      const step = () => {
        const elapsedSec = Math.max(0, (performance.now() - start) / 1000);
        const sampled = sampleInertialTransition(inertial, to, elapsedSec);
        this.shown = sampled.looks;
        this.lookVelocities = sampled.settled ? null : sampled.velocities;
        this.applyLooks(this.shown);
        if (!sampled.settled && elapsedSec < durationSec) {
          this.animation = requestAnimationFrame(step);
        } else {
          this.running = null;
          this.lookVelocities = null;
        }
      };
      step();
      return;
    }
    this.lookVelocities = null;
    const step = () => {
      const frame = ((performance.now() - start) / 1000) * this.doc.fps;
      this.shown = sampleComponentTransition(transition, from, to, frame, this.doc.fps);
      this.applyLooks(this.shown);
      if (frame < transition.frames) this.animation = requestAnimationFrame(step);
      else this.running = null;
    };
    step();
  }

  private basePoseWithBlend(looks: Record<string, Look>): Record<string, Look> {
    const playing = this.playing;
    const target = playing && playing.frame >= 0
      ? applyComponentTimeline(looks, sampleComponentTimeline(playing.timeline, playing.frame))
      : looks;
    if (!this.timelineBlend) return target;
    const elapsed = performance.now() - this.timelineBlend.start;
    const rawT = this.timelineBlend.durationMs > 0 ? elapsed / this.timelineBlend.durationMs : 1;
    if (rawT >= 1) {
      this.timelineBlend = null;
      return target;
    }
    const eased = this.timelineBlend.easing.progress(Math.max(0, rawT), this.timelineBlend.durationMs / 1000);
    return blendLooks(this.timelineBlend.from, target, eased);
  }

  private currentRenderedLooks(looks: Record<string, Look>): Record<string, Look> {
    const base = this.basePoseWithBlend(looks);
    if (!this.component.bindings?.length) {
      if (this.timelineBlend && !this.playing) this.scheduleOverlayTick();
      return base;
    }
    const now = performance.now();
    const dt = this.lastBindingTime === null ? 0 : Math.max(0, (now - this.lastBindingTime) / 1000);
    this.lastBindingTime = now;
    const { looks: bound, active } = stepComponentBindings(
      this.component,
      base,
      this.bindingStates,
      this.props,
      this.inputs,
      this.current,
      this.doc.fps,
      this.laidOutSize,
      this.pointer,
      dt,
      this.reduceMotion,
      this.theme,
    );
    if (active || (this.timelineBlend && !this.playing)) this.scheduleOverlayTick();
    else if (!active) this.lastBindingTime = null;
    return bound;
  }

  private scheduleOverlayTick(): void {
    if (this.overlayFrameId) return;
    if (typeof requestAnimationFrame !== "function") return;
    this.overlayFrameId = requestAnimationFrame(() => {
      this.overlayFrameId = 0;
      this.applyLooks(this.shown);
    });
  }

  private wakeOverlay(): void {
    this.applyLooks(this.shown);
  }

  /**
   * Captures the currently rendered looks and smoothly eases into subsequent frames
   * over `durationMs` (cubic ease-out), so switching animations mid-playback transitions
   * cleanly instead of snapping. No-op under reduced motion.
   */
  blendFromCurrent(durationMs = 180): void {
    const resolved = resolveBlendConfig(durationMs, this.theme);
    if (this.reduceMotion || !resolved) {
      this.timelineBlend = null;
      return;
    }
    this.timelineBlend = { from: this.basePoseWithBlend(this.shown), start: performance.now(), durationMs: resolved.durationMs, easing: resolved.easing };
  }

  /** Cancels any active timeline cross-fade immediately (for exact frame scrubbing). */
  clearTimelineBlend(): void {
    this.timelineBlend = null;
  }

  /** Puts looks on screen, with a playing or frozen timeline frame (and any active switch blend + reactive bindings) on top. */
  private applyLooks(looks: Record<string, Look>): void {
    this.draw(this.currentRenderedLooks(looks));
  }

  private draw(logical: Record<string, Look>): void {
    const looks = this.direction === "rtl" ? mirrorComponentLooks(logical, this.parts) : logical;
    for (const [name, look] of Object.entries(looks)) {
      const element = this.elements.get(name);
      if (!element) continue;
      const previous = this.drawn.get(name);
      if (previous && sameLook(previous, look)) continue;
      this.drawn.set(name, look);
      const n = (field: string, fallback: number) => (typeof look[field] === "number" ? (look[field] as number) : fallback);
      const scale = n("scale", 1);
      const transform = `translate(${n("translateX", 0)}px, ${n("translateY", 0)}px) rotate(${n("rotate", 0)}rad) scale(${scale * n("scaleX", 1)}, ${scale * n("scaleY", 1)})`;
      const opacity = String(Math.min(Math.max(n("opacity", 1), 0), 1));
      element.style.transformOrigin = `${n("anchorX", 0.5) * 100}% ${n("anchorY", 0.5) * 100}%`;
      element.style.opacity = opacity;
      const type = this.parts.get(name)!.type;
      if (isSolid(type)) {
        const size = this.faceSizes.get(name) ?? [element.offsetWidth, element.offsetHeight];
        drawSolid(element, this.solids.get(name), look, size, transform, opacity, type === "ellipse", this.shapeStrokes.get(name));
      } else if (type === "path") {
        drawPath(element, this.paths.get(name)!, look, transform, this.faceSizes.get(name) ?? [element.offsetWidth, element.offsetHeight]);
      } else {
        element.style.transform = transform;
      }
      if (type === "text") {
        element.style.color = css(look.color as number[]);
      }
      if (type === "image") drawImage(element, look);
    }
    this.drawGoo(looks);
    this.updatePartButtons(looks);
  }

  /**
   * Liquid goo (spec §3.10): every group or rect with `blendRadius` > 0 draws its childless rect and ellipse
   * children as one smooth-min merged silhouette, filled with the first one's fill, under its other children.
   * The blended children themselves are hidden while it does.
   */
  private drawGoo(looks: Record<string, Look>): void {
    for (const [name, info] of this.parts) {
      if (info.type !== "group" && info.type !== "rect") continue;
      const radius = typeof looks[name]?.blendRadius === "number" ? (looks[name]!.blendRadius as number) : 0;
      const layer = this.gooLayers.get(name);
      if (radius <= 0 && !layer) continue;
      const blended = info.children.filter((child) => {
        const childInfo = this.parts.get(child);
        return childInfo !== undefined && isSolid(childInfo.type) && childInfo.children.length === 0;
      });
      const active = radius > 0;
      const shapes: GooShape[] = [];
      let fill: number[] | undefined;
      if (active) {
        for (const child of blended) {
          const look = looks[child];
          const frame = this.frames.get(child);
          if (!look || !frame || frame[2] <= 0 || frame[3] <= 0) continue;
          if ((typeof look.opacity === "number" ? look.opacity : 1) <= 0) continue;
          shapes.push(gooShape(this.parts.get(child)!.type, frame, look));
          fill ??= look.fill as number[] | undefined;
        }
      }
      const signature = active ? JSON.stringify([radius, fill, shapes]) : "";
      if (this.gooDrawn.get(name) === signature) continue;
      this.gooDrawn.set(name, signature);
      for (const child of blended) {
        const visibility = active ? "hidden" : "";
        this.elements.get(child)!.style.visibility = visibility;
        const solid = this.solids.get(child);
        if (solid) solid.element.style.visibility = visibility;
      }
      let path = layer;
      if (!path) {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("data-goo", name);
        Object.assign(svg.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", overflow: "visible", pointerEvents: "none" });
        path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("fill-rule", "evenodd");
        svg.append(path);
        this.elements.get(name)!.prepend(svg);
        this.gooLayers.set(name, path);
      }
      path.setAttribute("d", active ? gooPathData(gooContours(shapes, radius)) : "");
      path.setAttribute("fill", active && fill ? css(fill) : "none");
    }
  }

  /**
   * Plays one of the component's timelines (spec §7.1) on top of its current
   * state: each frame overrides the fields its tracks animate, cues fire
   * through `on(name)` with their value, and at the end the state's look is
   * back, or the last frame stays when the timeline holds. Playing again restarts; under reduced motion every cue fires at
   * once and nothing moves. A one-shot invokes onComplete after its final cues.
   * Stopping, replacing or destroying that run cancels its completion.
   */
  play(name: string, params: Record<string, number> = {}, onComplete?: () => void, options?: PlayTimelineOptions): void {
    const timeline = prepareComponentTimeline(this.component, this.props, name, this.doc.fps, params, this.laidOutSize);
    const blendInSpec = options?.blendIn !== undefined ? options.blendIn : timeline.blendIn;
    const blendOutSpec = options?.blendOut !== undefined ? options.blendOut : timeline.blendOut;
    const thenMode = options?.then ?? "resumeStateTimeline";
    const isStateTimeline = options?.isStateTimeline === true;

    const capturedFrom = this.basePoseWithBlend(this.shown);
    const stagedBlend = this.timelineBlend;

    this.playbackGeneration++;
    if (this.playing) {
      cancelAnimationFrame(this.playing.frameId);
      this.playing = null;
    }

    if (!this.reduceMotion && blendInSpec !== undefined) {
      const resolved = resolveBlendConfig(blendInSpec, this.theme);
      this.timelineBlend = resolved
        ? { from: capturedFrom, start: performance.now(), durationMs: resolved.durationMs, easing: resolved.easing }
        : null;
    } else if (!this.reduceMotion && stagedBlend) {
      this.timelineBlend = stagedBlend;
    } else {
      this.timelineBlend = null;
    }

    const generation = this.playbackGeneration;
    if (this.reduceMotion) {
      if (timeline.hold) {
        this.playing = { timeline, params, start: 0, frame: timeline.duration, frameId: 0, isStateTimeline, blendOut: blendOutSpec, then: thenMode };
        this.applyLooks(this.shown);
      }
      for (const cue of componentTimelineCues(timeline, -1, timeline.duration)) {
        if (this.playbackGeneration !== generation) return;
        this.emit(cue.emit, cue.value);
      }
      if (!timeline.loop && this.playbackGeneration === generation) onComplete?.();
      return;
    }

    const playing = {
      timeline,
      params,
      start: performance.now(),
      frame: -1,
      frameId: 0,
      isStateTimeline,
      blendOut: blendOutSpec,
      then: thenMode,
    };
    this.playing = playing;
    const step = () => {
      if (this.playing !== playing) return;
      const timeline = playing.timeline;
      let frame = Math.min(timeline.duration, ((performance.now() - playing.start) / 1000) * timeline.fps);
      let cues = componentTimelineCues(playing.timeline, playing.frame, frame);
      if (timeline.loop && frame >= timeline.duration) {
        const elapsed = ((performance.now() - playing.start) / 1000) * timeline.fps;
        frame = timeline.duration > 0 ? elapsed % timeline.duration : 0;
        playing.start = performance.now() - (frame / timeline.fps) * 1000;
        cues = [...componentTimelineCues(playing.timeline, playing.frame, timeline.duration), ...componentTimelineCues(playing.timeline, -1, frame)];
      }
      playing.frame = frame;
      const finished = !timeline.loop && frame >= timeline.duration;
      if (finished) {
        const endPose = this.basePoseWithBlend(this.shown);
        if (!timeline.hold) this.playing = null;
        const resumeBinding = !timeline.hold && playing.then !== "stop"
          ? componentStateTimeline(this.component, this.props, this.current)
          : null;
        const outSpec = !timeline.hold ? (playing.blendOut ?? resumeBinding?.blendIn) : undefined;
        const willSmoothExit = !timeline.hold && (resumeBinding !== null || (outSpec !== undefined && resolveBlendConfig(outSpec, this.theme) !== null));

        if (!willSmoothExit) {
          this.applyLooks(this.shown);
        }
        for (const cue of cues) {
          if (this.playbackGeneration !== generation) return;
          this.emit(cue.emit, cue.value);
        }
        if (this.playbackGeneration !== generation) return;
        onComplete?.();
        if (this.playbackGeneration !== generation) return;
        if (willSmoothExit) {
          if (resumeBinding) {
            const blendConfig = resolveBlendConfig(
              playing.blendOut ?? resumeBinding.blendIn ?? this.component.timelines?.[resumeBinding.timeline]?.blendIn,
              this.theme,
            );
            this.timelineBlend = blendConfig
              ? { from: endPose, start: performance.now(), durationMs: blendConfig.durationMs, easing: blendConfig.easing }
              : null;
            this.play(resumeBinding.timeline, {}, undefined, {
              isStateTimeline: true,
              blendIn: blendConfig ? undefined : 0,
              blendOut: resumeBinding.blendOut,
            });
          } else {
            const blendConfig = resolveBlendConfig(outSpec, this.theme);
            this.timelineBlend = blendConfig
              ? { from: endPose, start: performance.now(), durationMs: blendConfig.durationMs, easing: blendConfig.easing }
              : null;
            this.applyLooks(this.shown);
          }
        }
      } else {
        this.applyLooks(this.shown);
        playing.frameId = requestAnimationFrame(step);
        for (const cue of cues) {
          if (this.playbackGeneration !== generation) return;
          this.emit(cue.emit, cue.value);
        }
      }
    };
    step();
  }

  /** Synchronizes any state-bound looping timeline (`states.<name>.timeline`) on mount or state change (spec §5). */
  private syncStateTimeline(initial: boolean, previousState?: string): void {
    if (this.playing && !this.playing.isStateTimeline) return;
    const nextBinding = componentStateTimeline(this.component, this.props, this.current);
    const prevBinding = previousState ? componentStateTimeline(this.component, this.props, previousState) : null;
    if (nextBinding) {
      if (this.playing?.isStateTimeline && this.playing.timeline.name === nextBinding.timeline) return;
      if (this.reduceMotion) return;
      const blendIn = initial
        ? 0
        : (nextBinding.blendIn ?? prevBinding?.blendOut ?? this.component.timelines?.[nextBinding.timeline]?.blendIn);
      this.play(nextBinding.timeline, {}, undefined, {
        isStateTimeline: true,
        blendIn,
        blendOut: nextBinding.blendOut,
      });
    } else if (this.playing?.isStateTimeline) {
      const endPose = this.basePoseWithBlend(this.shown);
      const outSpec = prevBinding?.blendOut ?? this.playing.blendOut ?? this.playing.timeline.blendOut;
      this.playbackGeneration++;
      cancelAnimationFrame(this.playing.frameId);
      this.playing = null;
      const outBlend = !this.reduceMotion ? resolveBlendConfig(outSpec, this.theme) : null;
      this.timelineBlend = outBlend
        ? { from: endPose, start: performance.now(), durationMs: outBlend.durationMs, easing: outBlend.easing }
        : null;
      this.applyLooks(this.shown);
    }
  }

  /** Shows a timeline frozen at `frame`, for previews and renders; `null` goes back to the state. */
  showTimelineFrame(name: string | null, frame = 0, params: Record<string, number> = {}): void {
    if (name === null) {
      this.releaseTimelineFrame();
      return;
    }
    this.playbackGeneration++;
    if (this.playing) cancelAnimationFrame(this.playing.frameId);
    const timeline = prepareComponentTimeline(this.component, this.props, name, this.doc.fps, params, this.laidOutSize);
    this.playing = {
      timeline,
      params,
      start: 0,
      frame: Math.max(0, Math.min(frame, timeline.duration)),
      frameId: 0,
      isStateTimeline: false,
      isFrozenFrame: true,
      then: "stop",
    };
    this.applyLooks(this.shown);
  }

  /**
   * Releases an externally frozen/scrubbed timeline frame (`showTimelineFrame`) and restores
   * native live state behavior (including any state-bound looping timeline).
   * Leaves native `play()` and triggered timelines untouched so live interactions are never stomped.
   */
  releaseTimelineFrame(): void {
    if (this.playing && !this.playing.isFrozenFrame) return;
    if (this.playing) {
      this.playbackGeneration++;
      cancelAnimationFrame(this.playing.frameId);
      this.playing = null;
      this.timelineBlend = null;
      this.applyLooks(this.shown);
    }
    this.syncStateTimeline(false);
  }

  /** Shows a state transition frozen at normalized progress `t` (0..1) using the declared transition easing. */
  showTransitionAt(fromState: string, toState: string, t: number): void {
    this.stop();
    cancelAnimationFrame(this.animation);
    this.running = null;
    const fromLooks = this.looksFor(fromState);
    const toLooks = this.looksFor(toState);
    const transition = componentTransition(this.component, fromState, toState, this.doc.fps, this.theme);
    const clamped = Math.max(0, Math.min(1, t));
    this.shown = transition
      ? sampleComponentTransition(transition, fromLooks, toLooks, clamped * transition.frames, this.doc.fps)
      : blendLooks(fromLooks, toLooks, clamped);
    this.applyLooks(this.shown);
  }

  /** Stops a playing timeline where it is and shows the state's look. */
  stop(): void {
    this.playbackGeneration++;
    this.timelineBlend = null;
    if (!this.playing) return;
    cancelAnimationFrame(this.playing.frameId);
    this.playing = null;
    this.applyLooks(this.shown);
  }

  private emit(name: string, value?: number): void {
    for (const handler of this.handlers.get(name) ?? []) handler(value);
  }

  /** Emits an interaction event to host listeners and runs the first matching declarative trigger (spec §7.2). */
  private fireInteractionEvent(name: string, physicalTap?: ComponentTapLocation): void {
    // Tap positions are read along the layout direction (spec §4.1), from the right edge under RTL.
    const tap = physicalTap && this.direction === "rtl"
      ? { ...physicalTap, x: 1 - physicalTap.x, ...(physicalTap.partX !== undefined ? { partX: 1 - physicalTap.partX } : {}) }
      : physicalTap;
    this.emit(name);
    const resolved = resolveComponentTrigger(this.component, name, this.props, this.current, this.doc.fps, this.laidOutSize, tap);
    if (resolved) {
      this.play(resolved.timeline, resolved.params, undefined, {
        ...(resolved.blendIn !== undefined ? { blendIn: resolved.blendIn } : {}),
        ...(resolved.blendOut !== undefined ? { blendOut: resolved.blendOut } : {}),
        ...(resolved.then !== undefined ? { then: resolved.then } : {}),
      });
    }
  }

  /** Normalized tap location `[0, 1]` within the component and optional tapped part bounds (spec §7.2). */
  private tapLocation(clientX: number, clientY: number, partName?: string): ComponentTapLocation {
    const clamp = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5);
    const rootBox = typeof this.element.getBoundingClientRect === "function" ? this.element.getBoundingClientRect() : null;
    const x = rootBox && rootBox.width > 0 ? clamp((clientX - rootBox.left) / rootBox.width) : 0.5;
    const y = rootBox && rootBox.height > 0 ? clamp((clientY - rootBox.top) / rootBox.height) : 0.5;
    if (!partName) return { x, y, partX: x, partY: y };
    const partEl = this.elements.get(partName);
    const partBox = partEl && typeof partEl.getBoundingClientRect === "function" ? partEl.getBoundingClientRect() : null;
    const partX = partBox && partBox.width > 0 ? clamp((clientX - partBox.left) / partBox.width) : x;
    const partY = partBox && partBox.height > 0 ? clamp((clientY - partBox.top) / partBox.height) : y;
    return { x, y, partX, partY };
  }

  /** Holds `part` as the pressed tap part and sets its `<event>Pressed` input, so the machine can sink that button. */
  private setPressedPart(part: { name: string; event: string } | null): void {
    const before = this.pressedPart;
    this.pressedPart = part;
    if (before?.event === part?.event) return;
    if (before) this.inputs[`${before.event}Pressed`] = false;
    if (part) this.inputs[`${part.event}Pressed`] = true;
    this.refresh();
  }

  private setInput(name: "pressed" | "hovered" | "focused", value: boolean): void {
    if (this.inputs[name] === value) return;
    this.inputs[name] = value;
    this.refresh();
  }

  /** An action in a hidden variant must disappear from hit testing and the tab order together. */
  private updatePartButtons(looks: Record<string, Look>): void {
    for (const [name] of this.partTaps) {
      const el = this.elements.get(name)!;
      let visible = true;
      for (let part: string | undefined = name; visible && part; part = this.parts.get(part)?.parent ?? undefined) {
        const opacity = looks[part]?.opacity;
        const frame = this.faceSizes.get(part);
        visible = !!frame && frame[0] > 0 && frame[1] > 0 && (typeof opacity !== "number" || opacity > 0.01);
      }
      const enabled = visible && !componentDisabled(this.component, this.props);
      if (el.tabIndex !== (enabled ? 0 : -1)) el.tabIndex = enabled ? 0 : -1;
      if (!visible && !el.hasAttribute("aria-hidden")) el.setAttribute("aria-hidden", "true");
      if (visible && el.hasAttribute("aria-hidden")) el.removeAttribute("aria-hidden");
    }
  }

  private wirePartButton(name: string, action: string): void {
    const el = this.elements.get(name)!;
    el.setAttribute("role", "button");
    // Text descendants give the accessible name for titled buttons. Icon-only actions use their event.
    if (!el.querySelector("[data-part]") || ![...this.parts.values()].some(part =>
      part.type === "text" && el.contains(this.elements.get(part.name)!),
    )) el.setAttribute("aria-label", action.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/ tapped$/i, ""));
    el.addEventListener("keydown", event => {
      if (event.target !== el || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      if (!event.repeat && el.tabIndex === 0) this.setPressedPart({ name, event: action });
    });
    el.addEventListener("keyup", event => {
      if (event.target !== el || (event.key !== "Enter" && event.key !== " ") || this.pressedPart?.name !== name) return;
      event.preventDefault();
      this.setPressedPart(null);
      if (el.tabIndex === 0) this.fireInteractionEvent(action);
    });
    el.addEventListener("blur", () => {
      if (this.pressedPart?.name === name) this.setPressedPart(null);
    });
    // Screen readers can activate an element by sending a click without a pointer sequence.
    el.addEventListener("click", event => {
      if (event.detail === 0 && el.tabIndex === 0) this.fireInteractionEvent(action);
    });
  }

  /** True for a target inside content a host put in a part, rather than the component's own element. */
  private isHostContent(target: EventTarget | null): boolean {
    return target instanceof Node && target !== this.element && this.element.contains(target);
  }

  /** The top-most showing tap part under a point, if any (reverse drawing order, children before parents). */
  private tapPartAt(x: number, y: number): { name: string; event: string } | null {
    const entries = [...this.partTaps];
    for (let i = entries.length - 1; i >= 0; i--) {
      const [name, event] = entries[i]!;
      if (this.elements.get(name)?.tabIndex !== 0) continue;
      const box = this.elements.get(name)?.getBoundingClientRect();
      if (box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return { name, event };
    }
    return null;
  }

  private wireInput(): void {
    const element = this.element;
    const disabled = () => componentDisabled(this.component, this.props);
    for (const [name, info] of this.parts) {
      if (typeof info.raw.tap === "string") {
        this.partTaps.set(name, info.raw.tap);
        this.wirePartButton(name, info.raw.tap);
      }
    }
    element.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || disabled() || this.isHostContent(event.target)) return;
      this.setPressedPart(this.tapPartAt(event.clientX, event.clientY));
      if (this.pressedPart) return;
      if (!this.hasRootAction()) return;
      this.setInput("pressed", true);
    });
    element.addEventListener("pointerup", (event) => {
      const part = this.pressedPart;
      if (part) {
        this.setPressedPart(null);
        if (this.tapPartAt(event.clientX, event.clientY)?.name === part.name) {
          this.fireInteractionEvent(part.event, this.tapLocation(event.clientX, event.clientY, part.name));
        }
        return;
      }
      if (!this.inputs.pressed) return;
      this.setInput("pressed", false);
      if (!disabled()) this.fireInteractionEvent("tap", this.tapLocation(event.clientX, event.clientY));
    });
    element.addEventListener("pointercancel", () => {
      this.setPressedPart(null);
      this.setInput("pressed", false);
    });
    element.addEventListener("pointerleave", () => {
      this.setPressedPart(null);
      this.setInput("pressed", false);
      this.setInput("hovered", false);
      if (this.component.bindings?.length) this.wakeOverlay();
    });
    element.addEventListener("pointerenter", (event) => {
      if (event.pointerType && event.pointerType !== "mouse" && event.pointerType !== "pen") return;
      const loc = this.tapLocation(event.clientX, event.clientY);
      this.setPointer(loc.x, loc.y, true);
    });
    element.addEventListener("pointermove", (event) => {
      if (event.pointerType && event.pointerType !== "mouse" && event.pointerType !== "pen") return;
      const loc = this.tapLocation(event.clientX, event.clientY);
      this.setPointer(loc.x, loc.y, true);
    });
    element.addEventListener("focus", () => {
      this.setInput("focused", true);
      this.showFocusRing(element.matches(":focus-visible"));
    });
    element.addEventListener("blur", () => {
      this.showFocusRing(false);
      this.setInput("focused", false);
      this.setInput("pressed", false);
    });
    element.addEventListener("click", (event) => {
      if (event.target === element && event.detail === 0 && this.hasRootAction() && !disabled()) this.fireInteractionEvent("tap");
    });
    element.addEventListener("keydown", (event) => {
      if (event.target !== element || !this.hasRootAction() || (event.key !== "Enter" && event.key !== " ") || event.repeat || disabled()) return;
      event.preventDefault();
      this.setInput("pressed", true);
    });
    element.addEventListener("keyup", (event) => {
      if (event.target !== element || (event.key !== "Enter" && event.key !== " ") || !this.inputs.pressed) return;
      this.setInput("pressed", false);
      if (!disabled()) this.fireInteractionEvent("tap");
    });
  }

  private hasRootAction(): boolean {
    if (hasRootTapTrigger(this.component)) return true;
    if (!this.partTaps.size && this.component.events?.tap) return true;
    return this.component.machine.some(({ when }) => when?.pressed === true &&
      Object.entries(when).every(([key, value]) => key === "pressed" || this.props[key] === value));
  }

  private showFocusRing(visible: boolean): void {
    const ring = this.component.accessibility?.focusRing;
    if (!ring) return;
    const part = this.elements.get(ring.part);
    if (!part) return;
    part.style.outline = visible ? `${ring.width}px solid ${css((this.options.resolveColor ?? (() => [0.5, 0.5, 0.5, 1]))(ring.color.slice("token:".length)))}` : "none";
    part.style.outlineOffset = `${ring.offset}px`;
  }

  private updateAccessibility(): void {
    const accessibility = this.component.accessibility;
    const element = this.element;
    const role = accessibility?.role === "button" && this.partTaps.size && !this.hasRootAction()
      ? "group" : accessibility?.role ?? "none";
    if (role === "none") element.removeAttribute("role");
    else element.setAttribute("role", role === "header" ? "heading" : role === "image" ? "img" : role);
    const label = accessibility?.label;
    if (label !== undefined) element.setAttribute("aria-label", label.startsWith("=") ? String(this.props[label.slice(1)] ?? "") : label);
    const disabled = componentDisabled(this.component, this.props);
    if (role === "button") {
      element.tabIndex = disabled ? -1 : 0;
      element.setAttribute("aria-disabled", String(disabled));
      element.style.cursor = disabled ? "default" : "pointer";
    } else {
      element.removeAttribute("tabindex");
      element.removeAttribute("aria-disabled");
      element.style.cursor = "";
    }
  }
}

/** An image part (spec §3.6): its registered image centered in its box, fitted whole (`contain`) or filling it (`cover`). */
function drawImage(element: HTMLElement, look: Look): void {
  const name = String(look.src ?? "");
  if (element.dataset.src !== name) {
    const url = imageUrl(name);
    element.style.backgroundImage = url ? `url("${url}")` : "none";
    element.dataset.src = name;
  }
  Object.assign(element.style, { backgroundSize: look.fit === "cover" ? "cover" : "contain", backgroundPosition: "center", backgroundRepeat: "no-repeat" });
}

/** True when two looks hold the same values; colors and other vectors compare by element. */
function sameLook(a: Look, b: Look): boolean {
  if (a === b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    const x = a[key];
    const y = b[key];
    if (x === y) continue;
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
    for (let index = 0; index < x.length; index += 1) if (x[index] !== y[index]) return false;
  }
  return true;
}
