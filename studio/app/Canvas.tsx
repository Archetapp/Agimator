import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  DomComponent,
  checkDocument,
  componentParts,
  prepareComponentTimeline,
  resolveProps,
  themeColor,
  themeColorResolver,
  type Appearance,
  type ComponentTimeline,
  type Document,
  type PropValue,
  type RawComponent,
  type Theme,
} from "../../web/src/index.js";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { PartHandles, widthDrag } from "./CanvasHandles.js";
import {
  autoComponentZoom,
  componentAxes,
  isCompactComponent,
  isComponentTimelineEngaged,
  isInteractiveComponent,
  resolveComponentPreviewProps,
  resolveGroupTileState,
  shouldSuppressPartHandles,
  type ComponentAxis,
} from "./component-preview.js";
import { ComponentTimelineCanvas, componentTimelines } from "./ComponentTimeline.js";
import { Icon } from "./icons.js";
import { replay, seekFrame, setActivePlayable, stopPlayback, togglePlay, type Playable } from "./playback.js";
import { Scene3DCanvas } from "./Scene3DCanvas.js";
import { EditorStage } from "./stage.js";
import {
  current,
  openComponentTimelineEditor,
  previewComponentTimeline,
  resetComponentPreviewProps,
  resetParamOverrides,
  select,
  setComponentPreviewProp,
  setParamOverride,
  settleAgent,
  stopComponentTimelinePreview,
  toast,
  update,
  updateDock,
  useStudio,
} from "./store.js";
import { cssColor, webTextStyle } from "./theme-css.js";
import { ThemeCanvas } from "./ThemeStudio.js";

function surfaceColor(theme: Theme, token: string, appearance: Appearance): string {
  const candidates =
    token === "shared.surfaces.page"
      ? [token, "surface.page"]
      : token === "shared.text.slate"
        ? [token, "text.secondary", "text.primary"]
        : [token];
  for (const candidate of candidates) {
    const color = themeColor(theme, candidate, appearance);
    if (color) return cssColor(color);
  }
  if (token === "shared.surfaces.page") return appearance === "dark" ? "#0b0e14" : "#f6f8fc";
  if (token === "shared.text.slate") return appearance === "dark" ? "#94a3b8" : "#475569";
  return "transparent";
}

function hexColor(theme: Theme, token: string, appearance: Appearance): string {
  const color = themeColor(theme, token, appearance);
  if (!color) return "—";
  const [r, g, b, a] = color;
  const h = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
  return a < 0.999 ? `#${h(r)}${h(g)}${h(b)} · ${Math.round(a * 100)}%` : `#${h(r)}${h(g)}${h(b)}`;
}

interface SurfaceProps {
  document: WorkspaceDocument;
  theme: Theme;
  appearance: Appearance;
  props: Record<string, PropValue>;
  state: string | null;
  part: string | null;
  zoom: number;
  fitsContent: boolean;
  engagedTimeline: string | null;
  onLiveInteract?: () => void;
  onMountInstance: (instance: DomComponent, tileKey: string | null) => void;
  onUnmountInstance: (instance: DomComponent) => void;
}

/** The deepest part under a point, by its drawn box. */
function partAt(slot: HTMLElement | null, x: number, y: number): string | undefined {
  const elements = Array.from(slot?.querySelectorAll<HTMLElement>("[data-part]") ?? []).reverse();
  return elements.find((element) => {
    const box = element.getBoundingClientRect();
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  })?.dataset.part;
}

/**
 * One appearance of a component: the real DOM runtime, with the selected part
 * outlined and directly manipulable via Figma-style handles.
 */
function Surface({
  document,
  theme,
  appearance,
  props,
  state,
  part,
  zoom,
  fitsContent,
  engagedTimeline,
  onLiveInteract,
  onMountInstance,
  onUnmountInstance,
}: SurfaceProps): ReactElement {
  const { draft, previewWidth, hoveredPart, showGuides, frame, playing } = useStudio();
  const slot = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<DomComponent | null>(null);
  const [outline, setOutline] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [hoverOutline, setHoverOutline] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [pivot, setPivot] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const raw = draft?.doc === document.name ? draft.raw : document.raw;
  const dragging = draft?.doc === document.name;
  const source = JSON.stringify(raw);
  const propsKey = JSON.stringify(props);

  useEffect(() => {
    const { doc } = checkDocument(raw);
    if (!doc || !slot.current) return;
    const component = new DomComponent(doc as Document, {
      props,
      theme,
      resolveColor: themeColorResolver(theme, appearance),
      resolveTextStyle: (token) => webTextStyle(theme, token),
      reduceMotion: dragging,
    });
    component.mount(slot.current);
    component.showState(state);
    if (engagedTimeline) {
      try {
        component.showTimelineFrame(engagedTimeline, current().frame);
      } catch {
        // Ignore invalid timeline during live edits
      }
    }
    instance.current = component;
    onMountInstance(component, null);
    return () => {
      onUnmountInstance(component);
      component.destroy();
      instance.current = null;
    };
  }, [source, appearance, theme]);

  useEffect(() => {
    instance.current?.setProps(props);
    if (engagedTimeline && instance.current) {
      try {
        instance.current.showTimelineFrame(engagedTimeline, current().frame);
      } catch {
        // Ignore
      }
    }
  }, [propsKey, engagedTimeline]);

  useEffect(() => {
    instance.current?.showState(state);
    if (engagedTimeline && instance.current) {
      try {
        instance.current.showTimelineFrame(engagedTimeline, current().frame);
      } catch {
        // Ignore
      }
    }
  }, [state, source]);

  const measurePart = (name: string | null) => {
    const element = name ? slot.current?.querySelector<HTMLElement>(`[data-part="${name}"]`) : null;
    if (!element || !host.current) return null;
    const box = element.getBoundingClientRect();
    const frameRect = host.current.getBoundingClientRect();
    const left = frameRect.left + host.current.clientLeft;
    const top = frameRect.top + host.current.clientTop;
    return { element, left, top, box: { left: box.left - left, top: box.top - top, width: box.width, height: box.height } };
  };

  useEffect(() => {
    const measure = () => {
      const m = measurePart(part);
      if (!m) {
        setPivot(null);
        setOutline(null);
        return;
      }
      setOutline(m.box);
      const own = (componentParts(raw.component as unknown as RawComponent).get(part!)?.raw ?? {}) as Record<string, unknown>;
      const probe = window.document.createElement("div");
      Object.assign(probe.style, {
        position: "absolute",
        left: `${Number(own.anchorX ?? 0.5) * 100}%`,
        top: `${Number(own.anchorY ?? 0.5) * 100}%`,
        width: "0",
        height: "0",
      });
      m.element.append(probe);
      const point = probe.getBoundingClientRect();
      probe.remove();
      setPivot({ x: point.left - m.left, y: point.top - m.top, width: m.element.offsetWidth, height: m.element.offsetHeight });
    };
    measure();
    const timer = window.setTimeout(measure, 240);
    const observer = new ResizeObserver(() => measure());
    if (host.current) observer.observe(host.current);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [part, state, source, propsKey, previewWidth, zoom]);

  useEffect(() => {
    if (!hoveredPart || hoveredPart === part) return setHoverOutline(null);
    const m = measurePart(hoveredPart);
    setHoverOutline(m ? m.box : null);
  }, [hoveredPart, part, state, source, previewWidth, zoom]);

  const rawComponent = isObject(raw.component) ? (raw.component as JsonObject) : undefined;
  const liveInteractive = state === null && isInteractiveComponent(rawComponent);
  const suppressHandles = shouldSuppressPartHandles({ component: rawComponent, state, playing });
  const type = part ? componentParts(raw.component as unknown as RawComponent).get(part)?.type : undefined;

  return (
    <div
      ref={host}
      className="surface"
      style={{
        background: surfaceColor(theme, "shared.surfaces.page", appearance),
        ...(fitsContent && !previewWidth ? { overflow: "hidden" } : {}),
      }}
      onPointerMove={(event) => {
        if (liveInteractive) {
          if (current().hoveredPart) update({ hoveredPart: null });
          return;
        }
        if ((event.target as HTMLElement).closest(".handles, .width-handle")) return;
        const hit = partAt(slot.current, event.clientX, event.clientY) ?? null;
        if (hit !== current().hoveredPart) update({ hoveredPart: hit });
      }}
      onPointerLeave={() => {
        if (current().hoveredPart) update({ hoveredPart: null });
      }}
      onPointerDownCapture={(event) => {
        if ((event.target as HTMLElement).closest(".handles, .width-handle")) return;
        if (liveInteractive) {
          const insideSlot = Boolean(slot.current?.contains(event.target as Node));
          if (insideSlot) {
            if (engagedTimeline) onLiveInteract?.();
            return;
          }
          select({ part: null });
          return;
        }
        const hit = partAt(slot.current, event.clientX, event.clientY);
        select({ part: hit ?? null });
      }}
    >
      <div className="surface-head">
        <span className="label" style={{ color: surfaceColor(theme, "shared.text.slate", appearance) }}>
          <span
            className="surface-dot"
            style={{ background: appearance === "light" ? "#f59e0b" : "#6366f1" }}
          />
          {appearance === "light" ? "Light" : "Dark"}
          {engagedTimeline
            ? ` · ${playing ? "▶ " : ""}${engagedTimeline} · f${Math.round(frame)}`
            : state
              ? ` · ${state}`
              : " · Live"}
        </span>
        <span className="note" style={{ fontSize: 10, opacity: 0.75 }}>
          {zoom !== 1 ? `${zoom}× · ` : ""}
          {previewWidth ? `${previewWidth}pt` : "auto"}
        </span>
      </div>
      <div
        className="slot-wrap"
        style={{
          ...(previewWidth ? { maxWidth: "none", width: previewWidth } : {}),
          ...(zoom > 1 ? { padding: `${Math.round((zoom - 1) * 18)}px 0` } : {}),
        }}
      >
        <div
          className={`slot${fitsContent ? " fit-content" : ""}`}
          ref={slot}
          style={zoom === 1 ? undefined : { transform: `scale(${zoom})`, transformOrigin: "center center" }}
        />
        <div
          className="width-handle"
          title="Drag to preview at another width (not saved)"
          onPointerDown={(event) => widthDrag(event, slot.current?.clientWidth ?? 360)}
        />
      </div>
      {showGuides && !playing && !liveInteractive && hoverOutline ? <div className="part-hover-outline" style={hoverOutline} /> : null}
      {showGuides && !playing && outline ? <div className="part-outline" style={outline} /> : null}
      {showGuides && !playing && outline && part ? (
        <div className="part-tag" style={{ left: outline.left, top: outline.top }}>
          {part} · {Math.round(outline.width / zoom)}×{Math.round(outline.height / zoom)}
          {dragging ? " · release to apply" : ""}
        </div>
      ) : null}
      {showGuides && !suppressHandles && outline && part && type ? (
        <PartHandles
          box={outline}
          pivot={pivot}
          docName={document.name}
          part={part}
          type={type}
          state={state}
          zoom={zoom}
          onClick={(x, y) => {
            const hit = partAt(slot.current, x, y);
            if (hit) select({ part: hit });
          }}
        />
      ) : null}
    </div>
  );
}

/** One miniature live component render inside a Group variant tile. */
function GroupCell({
  document,
  theme,
  appearance,
  props,
  state,
  zoom,
  fitsContent,
  tileKey,
  engagedTimeline,
  onMountInstance,
  onUnmountInstance,
}: {
  document: WorkspaceDocument;
  theme: Theme;
  appearance: Appearance;
  props: Record<string, PropValue>;
  state: string | null;
  zoom: number;
  fitsContent: boolean;
  tileKey: string;
  engagedTimeline: string | null;
  onMountInstance: (instance: DomComponent, tileKey: string | null) => void;
  onUnmountInstance: (instance: DomComponent) => void;
}): ReactElement {
  const { draft, componentPreview } = useStudio();
  const slot = useRef<HTMLDivElement>(null);
  const instance = useRef<DomComponent | null>(null);
  const raw = draft?.doc === document.name ? draft.raw : document.raw;
  const source = JSON.stringify(raw);
  const propsKey = JSON.stringify(props);
  const targetKey = componentPreview?.doc === document.name ? componentPreview.targetKey : null;
  const shouldApply = Boolean(engagedTimeline) && (targetKey === null || targetKey === tileKey);

  useEffect(() => {
    const { doc } = checkDocument(raw);
    if (!doc || !slot.current) return;
    const component = new DomComponent(doc as Document, {
      props,
      theme,
      resolveColor: themeColorResolver(theme, appearance),
      resolveTextStyle: (token) => webTextStyle(theme, token),
      reduceMotion: false,
    });
    component.mount(slot.current);
    component.showState(state);
    if (shouldApply && engagedTimeline) {
      try {
        component.showTimelineFrame(engagedTimeline, current().frame);
      } catch {
        // Ignore
      }
    }
    instance.current = component;
    onMountInstance(component, tileKey);
    return () => {
      onUnmountInstance(component);
      component.destroy();
      instance.current = null;
    };
  }, [source, appearance, theme, tileKey]);

  useEffect(() => {
    instance.current?.setProps(props);
    if (shouldApply && engagedTimeline && instance.current) {
      try {
        instance.current.showTimelineFrame(engagedTimeline, current().frame);
      } catch {
        // Ignore
      }
    } else if (!shouldApply && instance.current) {
      instance.current.releaseTimelineFrame();
    }
  }, [propsKey, shouldApply, engagedTimeline]);

  useEffect(() => {
    instance.current?.showState(state);
    if (shouldApply && engagedTimeline && instance.current) {
      try {
        instance.current.showTimelineFrame(engagedTimeline, current().frame);
      } catch {
        // Ignore
      }
    }
  }, [state, source, shouldApply, engagedTimeline]);

  return (
    <div
      className={`group-cell group-cell-${appearance}`}
      style={{
        background: surfaceColor(theme, "shared.surfaces.page", appearance),
        minHeight: Math.max(78, Math.round(48 * zoom + 28)),
      }}
    >
      <div
        className={`group-slot${fitsContent ? " fit-content" : ""}`}
        ref={slot}
        style={zoom === 1 ? undefined : { transform: `scale(${zoom})`, transformOrigin: "center center" }}
      />
    </div>
  );
}

/** One card in the Group / All-Variants gallery representing a single variant value or state. */
function VariantTile({
  document,
  theme,
  axis,
  item,
  selected,
  appearances,
  props,
  state,
  zoom,
  compact,
  fitsContent,
  engagedTimeline,
  activeTimeline,
  onSelect,
  onFocusSingle,
  onPlayTile,
  onMountInstance,
  onUnmountInstance,
}: {
  document: WorkspaceDocument;
  theme: Theme;
  axis: ComponentAxis;
  item: ComponentAxis["values"][number];
  selected: boolean;
  appearances: Appearance[];
  props: Record<string, PropValue>;
  state: string | null;
  zoom: number;
  compact: boolean;
  fitsContent: boolean;
  engagedTimeline: string | null;
  activeTimeline: string | null;
  onSelect: () => void;
  onFocusSingle: () => void;
  onPlayTile: () => void;
  onMountInstance: (instance: DomComponent, tileKey: string | null) => void;
  onUnmountInstance: (instance: DomComponent) => void;
}): ReactElement {
  const { playing, componentPreview } = useStudio();
  const targetKey = componentPreview?.doc === document.name ? componentPreview.targetKey : null;
  const isTilePlaying = playing && Boolean(engagedTimeline) && (targetKey === null || targetKey === item.id);

  return (
    <div
      className={`variant-tile${selected ? " on" : ""}${isTilePlaying ? " playing" : ""}`}
      onClick={onSelect}
      onDoubleClick={onFocusSingle}
      title={`Click to select ${axis.label} = ${item.id} · Double-click to edit in Single view`}
    >
      <div className="variant-tile-head">
        <span className="variant-tile-name">{item.label}</span>
        <span className="variant-tile-actions">
          {activeTimeline ? (
            <button
              type="button"
              className={`variant-mini-btn${isTilePlaying ? " on" : ""}`}
              title={`Preview "${activeTimeline}" on ${item.label}`}
              onClick={(event) => {
                event.stopPropagation();
                onPlayTile();
              }}
            >
              <Icon name="play" size={10} />
            </button>
          ) : null}
          <button
            type="button"
            className="variant-mini-btn"
            title={`Open ${item.label} in Single view to edit parts`}
            onClick={(event) => {
              event.stopPropagation();
              onFocusSingle();
            }}
          >
            <Icon name="expand" size={10} />
          </button>
        </span>
      </div>
      <div className={`variant-tile-stage${appearances.length === 2 ? (compact ? " split" : " stack") : ""}`}>
        {appearances.map((app) => (
          <GroupCell
            key={app}
            document={document}
            theme={theme}
            appearance={app}
            props={props}
            state={state}
            zoom={zoom}
            fitsContent={fitsContent}
            tileKey={item.id}
            engagedTimeline={engagedTimeline}
            onMountInstance={onMountInstance}
            onUnmountInstance={onUnmountInstance}
          />
        ))}
      </div>
    </div>
  );
}

/** Unified Playable driving every mounted DomComponent (Single Light+Dark OR every tile in Group view) in lockstep. */
class MultiDomTimelinePlayer implements Playable {
  frame = 0;
  private raf = 0;

  constructor(
    private readonly getEntries: () => Iterable<[DomComponent, string | null]>,
    private readonly getTargetKey: () => string | null,
    private timeline: ComponentTimeline,
  ) {}

  setTimeline(next: ComponentTimeline): void {
    this.timeline = next;
  }

  get duration(): number {
    return this.timeline.duration;
  }

  get fps(): number {
    return this.timeline.fps;
  }

  get loop(): boolean {
    return this.timeline.loop;
  }

  show(frame: number): void {
    this.frame = Math.max(0, Math.min(frame, this.timeline.duration));
    const targetKey = this.getTargetKey();
    const exactScrub = !current().playing;
    for (const [inst, tileKey] of this.getEntries()) {
      try {
        if (targetKey !== null && tileKey !== targetKey) inst.releaseTimelineFrame();
        else {
          if (exactScrub) inst.clearTimelineBlend();
          inst.showTimelineFrame(this.timeline.name, this.frame);
        }
      } catch {
        // Ignore transient invalid state while editing
      }
    }
  }

  play(from: number, onEnd: () => void): void {
    this.pause();
    const { duration, fps, loop } = this.timeline;
    let start = performance.now() - ((from >= duration ? 0 : from) / fps) * 1000;
    const step = () => {
      let f = ((performance.now() - start) / 1000) * fps;
      if (loop && duration > 0 && f >= duration) {
        const laps = Math.floor(f / duration);
        start += ((laps * duration) / fps) * 1000;
        f -= laps * duration;
      }
      this.show(f);
      if (!loop && f >= duration) return onEnd();
      this.raf = requestAnimationFrame(step);
    };
    step();
  }

  pause(): void {
    cancelAnimationFrame(this.raf);
  }
}

function ComponentCanvas({ document }: { document: WorkspaceDocument }): ReactElement {
  const {
    theme,
    selection,
    previewProps,
    previewWidth,
    showGuides,
    componentViewMode,
    componentGroupAxis,
    componentGroupAppearance,
    componentZoom,
    componentBottomTab,
    componentPreview,
    componentTriggerRun,
    frame,
    playing,
    loop,
    playbackSpeed,
    draft,
  } = useStudio();

  const mountedRef = useRef<Map<DomComponent, string | null>>(new Map());
  const playerRef = useRef<MultiDomTimelinePlayer | null>(null);
  const targetKeyRef = useRef<string | null>(null);
  const wasEngagedRef = useRef<boolean>(false);
  const lastRunIdRef = useRef<number>(0);
  const lastTriggerRunIdRef = useRef<number>(0);
  const prevDocNameRef = useRef<string | null>(null);
  const prevTimelineNameRef = useRef<string | null>(null);
  const [showAllBoolProps, setShowAllBoolProps] = useState(false);

  useEffect(() => {
    setShowAllBoolProps(false);
  }, [document.name]);

  const rawDoc = draft?.doc === document.name ? { ...document, raw: draft.raw } : document;
  const component = rawDoc.raw.component as JsonObject;
  const states = isObject(component.states) ? Object.keys(component.states) : [];
  const timelinesMap = componentTimelines(rawDoc);
  const timelineNames = Object.keys(timelinesMap);
  const axes = useMemo(() => componentAxes(component), [JSON.stringify(component.props ?? {}), JSON.stringify(Object.keys(component.states ?? {}))]);
  const hasGroupAxes = axes.length > 0;
  const effectiveViewMode: "single" | "group" = hasGroupAxes ? componentViewMode : "single";

  const activeAxis: ComponentAxis | null = useMemo(() => {
    if (axes.length === 0) return null;
    const chosenKey = componentGroupAxis[document.name];
    return axes.find((a) => a.key === chosenKey) ?? axes[0]!;
  }, [axes, componentGroupAxis, document.name]);

  const activeTimelineName =
    (selection.timeline && timelinesMap[selection.timeline] ? selection.timeline : null) ??
    (componentPreview?.doc === document.name && timelinesMap[componentPreview.timeline] ? componentPreview.timeline : null) ??
    timelineNames[0] ??
    null;

  const isPreviewForDoc = componentPreview?.doc === document.name;
  targetKeyRef.current = isPreviewForDoc ? componentPreview!.targetKey : null;

  const isInteractive = isInteractiveComponent(component);
  const timelineEngaged = isComponentTimelineEngaged({
    activeTimeline: activeTimelineName,
    isPreviewForDoc,
    playing,
    frame,
  });
  const engagedTimeline = timelineEngaged ? activeTimelineName : null;

  const effectiveZoom = componentZoom ?? autoComponentZoom(component);
  const compact = isCompactComponent(component);
  const fitsContent = component.width !== undefined && component.width !== "fill";
  const userPreview = previewProps[document.name] ?? {};
  const baseProps = resolveComponentPreviewProps(component, userPreview, engagedTimeline);
  const rawSource = JSON.stringify(rawDoc.raw);
  const basePropsKey = JSON.stringify(baseProps);

  const preparedTimeline = useMemo(() => {
    if (!activeTimelineName) return null;
    try {
      const comp = rawDoc.raw.component as unknown as RawComponent;
      return prepareComponentTimeline(comp, resolveProps(comp, baseProps), activeTimelineName, Number(rawDoc.raw.fps ?? 60));
    } catch {
      return null;
    }
  }, [activeTimelineName, rawSource, basePropsKey]);

  const timelineLoopMap = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const [tlName, tl] of Object.entries(timelinesMap)) map[tlName] = Boolean(tl.loop);
    return map;
  }, [rawSource]);

  const onMountInstance = (inst: DomComponent, tileKey: string | null) => {
    mountedRef.current.set(inst, tileKey);
  };
  const onUnmountInstance = (inst: DomComponent) => {
    mountedRef.current.delete(inst);
  };

  // Register ONE unified Playable per (doc, activeTimelineName) and update its timeline in place when props/source change,
  // so switching layers or variants mid-playback NEVER interrupts or stops the animation.
  useEffect(() => {
    if (!activeTimelineName || !preparedTimeline) {
      if (playerRef.current) {
        playerRef.current.pause();
        setActivePlayable(null, playerRef.current);
        playerRef.current = null;
      }
      return;
    }
    const switchedTimelineLive =
      prevDocNameRef.current === document.name &&
      prevTimelineNameRef.current !== null &&
      prevTimelineNameRef.current !== activeTimelineName &&
      current().playing;
    if (switchedTimelineLive) {
      for (const inst of mountedRef.current.keys()) inst.blendFromCurrent(180);
    }
    prevDocNameRef.current = document.name;
    prevTimelineNameRef.current = activeTimelineName;

    const player = new MultiDomTimelinePlayer(
      () => mountedRef.current.entries(),
      () => targetKeyRef.current,
      preparedTimeline,
    );
    playerRef.current = player;
    setActivePlayable(player);
    if (timelineEngaged && !current().playing) player.show(current().frame);
    return () => {
      player.pause();
      setActivePlayable(null, player);
      if (playerRef.current === player) playerRef.current = null;
    };
  }, [document.name, activeTimelineName]);

  // Keep timeline definition fresh without recreating the Playable or stopping active playback.
  useEffect(() => {
    if (playerRef.current && preparedTimeline) {
      playerRef.current.setTimeline(preparedTimeline);
      if (timelineEngaged && !current().playing) playerRef.current.show(current().frame);
    }
  }, [preparedTimeline]);

  // Only release externally frozen timeline frames when leaving timeline preview mode (never stomp native triggers/state timelines!).
  useEffect(() => {
    if (wasEngagedRef.current && !timelineEngaged) {
      for (const inst of mountedRef.current.keys()) inst.releaseTimelineFrame();
    }
    wasEngagedRef.current = timelineEngaged;
  }, [timelineEngaged]);

  // Sync frame onto mounted instances when paused/scrubbing or switching view mode / axis.
  useEffect(() => {
    if (timelineEngaged && !playing) playerRef.current?.show(frame);
  }, [timelineEngaged, frame, playing, effectiveViewMode, componentGroupAppearance, activeAxis?.key]);

  // Respond to external preview triggers (from Inspector, Sidebar, or Motion pills) via runId.
  useEffect(() => {
    if (!isPreviewForDoc || !componentPreview) return;
    if (componentPreview.runId === lastRunIdRef.current) return;
    lastRunIdRef.current = componentPreview.runId;
    if (componentPreview.playing) {
      replay();
    } else {
      if (current().playing) togglePlay();
    }
  }, [isPreviewForDoc, componentPreview?.runId, componentPreview?.playing, activeTimelineName]);

  // Fire one-shot live trigger tests from the Triggers inspector directly onto mounted DomComponent instances.
  useEffect(() => {
    if (!componentTriggerRun || componentTriggerRun.doc !== document.name) return;
    if (componentTriggerRun.runId === lastTriggerRunIdRef.current) return;
    lastTriggerRunIdRef.current = componentTriggerRun.runId;
    for (const inst of mountedRef.current.keys()) {
      try {
        inst.releaseTimelineFrame();
        inst.play(componentTriggerRun.timeline, componentTriggerRun.params, undefined, {
          ...(componentTriggerRun.blendIn !== undefined ? { blendIn: componentTriggerRun.blendIn } : {}),
          ...(componentTriggerRun.blendOut !== undefined ? { blendOut: componentTriggerRun.blendOut } : {}),
          ...(componentTriggerRun.then !== undefined ? { then: componentTriggerRun.then } : {}),
        });
      } catch {
        // Ignore transient invalid timeline/param state
      }
    }
  }, [componentTriggerRun?.runId, document.name]);

  if (!theme) return <div className="note" style={{ padding: 24 }}>No theme loaded.</div>;

  const duration = preparedTimeline?.duration ?? 60;
  const fps = preparedTimeline?.fps ?? Number(rawDoc.raw.fps ?? 60);

  const playTimeline = (tlName: string, targetKey: string | null = null) => {
    select({ timeline: tlName, track: null, key: null, cue: null });
    previewComponentTimeline(document.name, tlName, { targetKey });
  };

  const handleMainPlayToggle = () => {
    if (!activeTimelineName) return;
    if (playing) {
      togglePlay();
      return;
    }
    if (!isPreviewForDoc) {
      update({
        componentPreview: {
          doc: document.name,
          timeline: activeTimelineName,
          playing: true,
          loop,
          runId: lastRunIdRef.current,
          targetKey: null,
        },
      });
    }
    if (frame >= duration - 0.5) replay();
    else togglePlay();
  };

  const disengageTimelineToLive = (opts?: { selectLiveState?: boolean; closeTimelineTab?: boolean }) => {
    stopPlayback();
    for (const inst of mountedRef.current.keys()) inst.releaseTimelineFrame();
    stopComponentTimelinePreview();
    update({
      frame: 0,
      playing: false,
      ...(opts?.closeTimelineTab ? { componentBottomTab: "states" } : {}),
    });
    if (opts?.selectLiveState) select({ state: null });
  };

  const resetToLive = () => {
    disengageTimelineToLive({ closeTimelineTab: false });
  };

  const setAxisValue = (axis: ComponentAxis, value: Json) => {
    if (axis.kind === "state") {
      select({ state: String(value) });
    } else if (axis.prop) {
      setComponentPreviewProp(document.name, axis.prop, value);
    }
  };

  const openGroupAxis = (axisKey: string) => {
    update((s) => ({
      componentViewMode: "group",
      componentGroupAxis: { ...s.componentGroupAxis, [document.name]: axisKey },
    }));
  };

  const declaredProps = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const stripAxes = axes.filter(
    (ax) => ax.kind === "prop" && ax.prop && !(effectiveViewMode === "group" && activeAxis?.key === ax.key),
  );
  const stripEnumAxes = stripAxes.filter((ax) => declaredProps[ax.prop!]?.type === "enum");
  const stripBoolAxes = stripAxes.filter((ax) => declaredProps[ax.prop!]?.type === "bool");
  const MAX_INLINE_BOOLS = 4;
  const visibleBoolAxes = showAllBoolProps ? stripBoolAxes : stripBoolAxes.slice(0, MAX_INLINE_BOOLS);
  const hiddenBoolCount = Math.max(0, stripBoolAxes.length - visibleBoolAxes.length);
  const hasCustomPreviewProps = Object.keys(userPreview).length > 0;
  const showPropsStrip = stripEnumAxes.length > 0 || stripBoolAxes.length > 0;

  const currentAxisValue = (axis: ComponentAxis): string => {
    if (axis.kind === "state") return selection.state ?? states[0] ?? "";
    if (!axis.prop) return "";
    const declared = isObject(component.props) ? (component.props as Record<string, JsonObject>)[axis.prop] : undefined;
    const val = userPreview[axis.prop] !== undefined ? userPreview[axis.prop] : declared?.default ?? axis.values[0]?.value;
    return String(val);
  };

  const groupAppearances: Appearance[] =
    componentGroupAppearance === "both" ? ["light", "dark"] : [componentGroupAppearance];

  return (
    <>
      <div className="canvas-tools">
        {hasGroupAxes ? (
          <>
            <span className="seg" title="Switch between Single artboards and Group gallery showing all variants">
              <button
                className={effectiveViewMode === "single" ? "on" : ""}
                onClick={() => update({ componentViewMode: "single" })}
              >
                Single
              </button>
              <button
                className={effectiveViewMode === "group" ? "on" : ""}
                onClick={() => update({ componentViewMode: "group" })}
              >
                <Icon name="grid" size={11} /> Group ({activeAxis?.values.length ?? 0})
              </button>
            </span>
            <span className="tool-sep" />
          </>
        ) : null}

        {effectiveViewMode === "single" ? (
          <>
            <span className="seg">
              {([
                [null, "Fit"],
                [343, "343"],
                [390, "390"],
                [520, "520"],
              ] as Array<[number | null, string]>).map(([width, label]) => (
                <button key={label} className={previewWidth === width ? "on" : ""} onClick={() => update({ previewWidth: width })}>
                  {label}
                </button>
              ))}
            </span>
            {previewWidth && ![343, 390, 520].includes(previewWidth) ? <span className="chip on">{previewWidth} pt</span> : null}
            {states.length > 1 || (states.length === 1 && isInteractive) ? (
              <>
                <span className="tool-sep" />
                <span className="seg" title="Quick-switch active component state">
                  <button
                    className={selection.state === null && !timelineEngaged ? "on" : ""}
                    title="Run live state machine, hover bindings, state timelines, and tap triggers"
                    onClick={() => disengageTimelineToLive({ selectLiveState: true })}
                  >
                    Live
                  </button>
                  {states.slice(0, 6).map((st) => (
                    <button key={st} className={selection.state === st ? "on" : ""} onClick={() => select({ state: st })}>
                      {st}
                    </button>
                  ))}
                </span>
              </>
            ) : null}
          </>
        ) : (
          <>
            {axes.length > 1 && activeAxis ? (
              axes.length <= 3 ? (
                <span className="seg" title="Choose which property or state to group by">
                  {axes.map((ax) => (
                    <button
                      key={ax.key}
                      className={activeAxis.key === ax.key ? "on" : ""}
                      onClick={() =>
                        update((s) => ({
                          componentGroupAxis: { ...s.componentGroupAxis, [document.name]: ax.key },
                        }))
                      }
                    >
                      {ax.label} ({ax.values.length})
                    </button>
                  ))}
                </span>
              ) : (
                <select
                  className="prop-select"
                  value={activeAxis.key}
                  title="Choose which property or state to group by"
                  onChange={(e) =>
                    update((s) => ({
                      componentGroupAxis: { ...s.componentGroupAxis, [document.name]: e.target.value },
                    }))
                  }
                >
                  {axes.map((ax) => (
                    <option key={ax.key} value={ax.key}>
                      Group by {ax.label} ({ax.values.length})
                    </option>
                  ))}
                </select>
              )
            ) : activeAxis ? (
              <span className="code-pill">
                {activeAxis.label} · {activeAxis.values.length}
              </span>
            ) : null}
            <span className="tool-sep" />
            <span className="seg" title="Tile surface theme">
              {([
                ["both", "Both"],
                ["light", "Light"],
                ["dark", "Dark"],
              ] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  className={componentGroupAppearance === mode ? "on" : ""}
                  onClick={() => update({ componentGroupAppearance: mode })}
                >
                  {label}
                </button>
              ))}
            </span>
          </>
        )}

        <span className="spacer" />

        <span className="seg" title="Preview zoom">
          {([1, 2, 3, 4] as const).map((z) => (
            <button
              key={z}
              className={effectiveZoom === z ? "on" : ""}
              onClick={() => update({ componentZoom: z })}
            >
              {z}×
            </button>
          ))}
        </span>

        {effectiveViewMode === "single" ? (
          <button
            className={`chip${showGuides ? " on" : ""}`}
            title={
              selection.state === null && isInteractive
                ? "Selection outlines visible; switch to a state (e.g. idle) to drag handles while Live mode handles clicks"
                : "Toggle selection outlines and drag handles"
            }
            onClick={() => update({ showGuides: !showGuides })}
          >
            <Icon name="guide" size={12} /> Handles
          </button>
        ) : null}
      </div>

      {showPropsStrip ? (
        <div className="variant-props-strip" aria-label="Component variant props">
          <span className="variant-props-label">Props</span>
          {stripEnumAxes.map((ax) => {
            const propName = ax.prop!;
            const val = currentAxisValue(ax);
            const propDoc = typeof declaredProps[propName]?.doc === "string" ? String(declaredProps[propName]!.doc) : "";
            return (
              <div key={ax.key} className="variant-prop-pill" title={propDoc || `Switch "${propName}" variant`}>
                <label htmlFor={`canvas-prop-${propName}`}>{ax.label}</label>
                <select
                  id={`canvas-prop-${propName}`}
                  className="variant-prop-select"
                  value={val}
                  onChange={(e) => setComponentPreviewProp(document.name, propName, e.target.value)}
                >
                  {ax.values.map((item) => (
                    <option key={item.id} value={String(item.value)}>
                      {item.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="variant-prop-grid-btn"
                  title={`Show all ${ax.values.length} "${ax.label}" variants side by side in Group view`}
                  onClick={() => openGroupAxis(ax.key)}
                >
                  <Icon name="grid" size={10} />
                </button>
              </div>
            );
          })}
          {visibleBoolAxes.map((ax) => {
            const propName = ax.prop!;
            const spec = declaredProps[propName];
            const checked = Boolean(userPreview[propName] !== undefined ? userPreview[propName] : spec?.default ?? false);
            const propDoc = typeof spec?.doc === "string" ? String(spec.doc) : "";
            return (
              <button
                key={ax.key}
                type="button"
                className={`variant-bool-chip${checked ? " on" : ""}`}
                aria-pressed={checked}
                title={propDoc || `Toggle "${propName}"`}
                onClick={() => setComponentPreviewProp(document.name, propName, !checked)}
              >
                <span className="variant-bool-dot" />
                <span>{ax.label}</span>
              </button>
            );
          })}
          {hiddenBoolCount > 0 ? (
            <button
              type="button"
              className="chip"
              title={`Show ${hiddenBoolCount} more toggle props`}
              onClick={() => setShowAllBoolProps(true)}
            >
              +{hiddenBoolCount} more
            </button>
          ) : showAllBoolProps && stripBoolAxes.length > MAX_INLINE_BOOLS ? (
            <button
              type="button"
              className="chip"
              onClick={() => setShowAllBoolProps(false)}
            >
              Less
            </button>
          ) : null}
          {hasCustomPreviewProps ? (
            <button
              type="button"
              className="chip"
              style={{ marginLeft: "auto" }}
              title="Reset preview props back to defaults"
              onClick={() => resetComponentPreviewProps(document.name)}
            >
              Reset props
            </button>
          ) : null}
        </div>
      ) : null}

      {timelineNames.length > 0 && activeTimelineName ? (
        <div className="motion-strip">
          <button
            type="button"
            className={`motion-play-primary${playing ? " active" : ""}`}
            title={playing ? "Pause animation (Space)" : `Play "${activeTimelineName}" (Space)`}
            onClick={handleMainPlayToggle}
          >
            <Icon name={playing ? "pause" : "play"} size={11} />
            <span>{playing ? "Pause" : "Play"}</span>
          </button>

          <button
            type="button"
            className="t-btn"
            title={`Replay "${activeTimelineName}" from frame 0`}
            onClick={() => playTimeline(activeTimelineName, null)}
          >
            <Icon name="refresh" size={12} />
          </button>

          {timelineNames.length <= 5 ? (
            <span className="seg small" title="Click any animation to play it">
              {timelineNames.map((tl) => {
                const isSelected = activeTimelineName === tl;
                const isLooping = Boolean(timelineLoopMap[tl]);
                return (
                  <button
                    key={tl}
                    type="button"
                    className={isSelected ? "on" : ""}
                    title={`Play "${tl}"${effectiveViewMode === "group" ? " across all items" : ""}`}
                    onClick={() => playTimeline(tl, null)}
                  >
                    {tl}
                    {isLooping ? <span className="motion-loop-tag">↻</span> : null}
                  </button>
                );
              })}
            </span>
          ) : (
            <select
              className="prop-select"
              value={activeTimelineName}
              onChange={(e) => playTimeline(e.target.value, null)}
            >
              {timelineNames.map((tl) => (
                <option key={tl} value={tl}>
                  {tl} ({String(timelinesMap[tl]?.duration ?? "")}f)
                </option>
              ))}
            </select>
          )}

          <div className="motion-scrubber" title="Drag to scrub animation frame-by-frame">
            <input
              type="range"
              min={0}
              max={Math.max(1, duration)}
              step={0.1}
              value={Math.min(frame, duration)}
              onChange={(e) => {
                const nextFrame = Number(e.target.value);
                if (!isPreviewForDoc) {
                  update({
                    componentPreview: {
                      doc: document.name,
                      timeline: activeTimelineName,
                      playing: false,
                      loop,
                      runId: lastRunIdRef.current,
                      targetKey: null,
                    },
                  });
                }
                seekFrame(nextFrame);
              }}
            />
            <span className="motion-frame-readout">
              {Math.round(frame)}/{Math.round(duration)}f
              <span className="muted"> · {(duration / fps).toFixed(2)}s</span>
            </span>
          </div>

          <span className="seg small" title="Playback speed">
            {([0.5, 1] as const).map((spd) => (
              <button
                key={spd}
                type="button"
                className={playbackSpeed === spd ? "on" : ""}
                onClick={() => update({ playbackSpeed: spd })}
              >
                {spd}×
              </button>
            ))}
          </span>

          <button
            type="button"
            className={`chip${loop || timelineLoopMap[activeTimelineName] ? " on" : ""}`}
            title={loop ? "Looping on" : "Loop playback"}
            onClick={() => update({ loop: !loop })}
          >
            <Icon name="loop" size={11} /> Loop
          </button>

          {timelineEngaged ? (
            <button
              type="button"
              className="chip"
              title="Stop scrubbing and return to live component state"
              onClick={resetToLive}
            >
              Reset
            </button>
          ) : null}

          <button
            type="button"
            className={`chip${componentBottomTab === "timeline" ? " on" : ""}`}
            title={componentBottomTab === "timeline" ? "Hide keyframe tracks" : "Show keyframe tracks below"}
            onClick={() => {
              if (componentBottomTab === "timeline") {
                update({ componentBottomTab: "states" });
              } else {
                openComponentTimelineEditor(document.name, activeTimelineName);
              }
            }}
          >
            <Icon name="timeline" size={11} /> {componentBottomTab === "timeline" ? "Tracks" : "Keyframes"}
          </button>
        </div>
      ) : null}

      <div
        className="canvas-scroll"
        onPointerDown={(event) => {
          if (!(event.target as HTMLElement).closest(".surface, .variant-tile")) {
            select({ part: null });
          }
        }}
      >
        {effectiveViewMode === "group" && activeAxis ? (
          <div
            className={`variant-grid${compact ? " compact" : ""}${componentGroupAppearance === "both" ? " split-mode" : ""}`}
          >
            {activeAxis.values.map((item) => {
              const tileProps: Record<string, PropValue> =
                activeAxis.kind === "prop" && activeAxis.prop
                  ? { ...baseProps, [activeAxis.prop]: item.value as PropValue }
                  : baseProps;
              const tileState = resolveGroupTileState(component, activeAxis, item.value, baseProps, selection.state);
              const isSelected = currentAxisValue(activeAxis) === item.id;
              return (
                <VariantTile
                  key={`${activeAxis.key}:${item.id}`}
                  document={rawDoc}
                  theme={theme}
                  axis={activeAxis}
                  item={item}
                  selected={isSelected}
                  appearances={groupAppearances}
                  props={tileProps}
                  state={tileState}
                  zoom={effectiveZoom}
                  compact={compact}
                  fitsContent={fitsContent}
                  engagedTimeline={engagedTimeline}
                  activeTimeline={activeTimelineName}
                  onSelect={() => setAxisValue(activeAxis, item.value)}
                  onFocusSingle={() => {
                    setAxisValue(activeAxis, item.value);
                    update({ componentViewMode: "single" });
                  }}
                  onPlayTile={() => {
                    if (activeTimelineName) playTimeline(activeTimelineName, item.id);
                  }}
                  onMountInstance={onMountInstance}
                  onUnmountInstance={onUnmountInstance}
                />
              );
            })}
          </div>
        ) : (
          <div className="surfaces" style={previewWidth ? ({ "--surface-min": `${previewWidth + 50}px` } as CSSProperties) : undefined}>
            {(["light", "dark"] as const).map((appearance) => (
              <Surface
                key={appearance}
                document={document}
                theme={theme}
                appearance={appearance}
                props={baseProps}
                state={selection.state}
                part={selection.part}
                zoom={effectiveZoom}
                fitsContent={fitsContent}
                engagedTimeline={engagedTimeline}
                onLiveInteract={() => disengageTimelineToLive()}
                onMountInstance={onMountInstance}
                onUnmountInstance={onUnmountInstance}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

let activeStage: EditorStage | null = null;

export { togglePlay } from "./playback.js";

/** The prepared timeline on the stage, for the timeline panel. */
export function stageTimeline() {
  return activeStage?.timeline ?? null;
}

function AnimationCanvas({ document }: { document: WorkspaceDocument }): ReactElement {
  const { theme, appearance, selection, frame, playing, canvasZoom, showGuides, paramOverrides, draft } = useStudio();
  const host = useRef<HTMLDivElement>(null);
  const raw = draft?.doc === document.name ? draft.raw : document.raw;
  const source = JSON.stringify(raw);
  const timelines = Object.keys((raw.timelines as Record<string, unknown> | undefined) ?? {});
  const timeline = selection.timeline ?? timelines[0] ?? "main";
  const declaredParams = isObject(raw.params) ? (raw.params as Record<string, JsonObject>) : {};
  const overrides = paramOverrides[document.name] ?? {};
  const overridesKey = JSON.stringify(overrides);
  const seedParam = Object.keys(declaredParams).find((k) => k.toLowerCase().includes("seed"));

  useEffect(() => {
    const { doc } = checkDocument(raw);
    if (!doc || !host.current || !theme) return;
    const stage = new EditorStage(host.current, (cue) => toast(`cue ${cue.emit} at ${cue.frame.toFixed(1)}`), themeColorResolver(theme, appearance));
    try {
      stage.load(doc, timeline, current().frame, overrides, showGuides);
      activeStage = stage;
      setActivePlayable(stage);
      if (!draft) update({ frame: current().frame });
    } catch (error) {
      toast(String((error as Error).message), "error");
    }
    return () => {
      stage.pause();
      if (activeStage === stage) activeStage = null;
      setActivePlayable(null, stage);
    };
  }, [source, timeline, theme, appearance, overridesKey, showGuides]);

  useEffect(() => {
    if (!playing) activeStage?.show(frame);
  }, [frame, playing]);

  const paramEntries = Object.entries(declaredParams);
  const hasOverrides = Object.keys(overrides).length > 0;

  return (
    <>
      <div className="canvas-tools">
        {timelines.length > 1 ? (
          <span className="seg">
            {timelines.slice(0, 6).map((tl) => (
              <button key={tl} className={timeline === tl ? "on" : ""} onClick={() => select({ timeline: tl, track: null, key: null, cue: null })}>
                {tl}
              </button>
            ))}
          </span>
        ) : (
          <span className="code-pill">{timeline}</span>
        )}
        <button className="chip" onClick={() => replay()} title="Replay from frame 0">
          <Icon name="refresh" size={12} /> Replay
        </button>
        {seedParam ? (
          <button
            className="chip"
            title={`Randomize ${seedParam} and replay`}
            onClick={() => {
              const nextSeed = Math.floor(Math.random() * 999) + 1;
              setParamOverride(document.name, seedParam, nextSeed);
              window.setTimeout(() => replay(), 20);
            }}
          >
            <Icon name="dice" size={12} /> New Seed
          </button>
        ) : null}
        <span className="spacer" />
        <button
          className={`chip${showGuides ? " on" : ""}`}
          title="Toggle stage reference box & origin guides"
          onClick={() => update({ showGuides: !showGuides })}
        >
          <Icon name="guide" size={12} /> Guides
        </button>
        <span className="seg" title="Stage zoom">
          {([0.75, 1, 1.5, 2] as const).map((z) => (
            <button key={z} className={canvasZoom === z ? "on" : ""} onClick={() => update({ canvasZoom: z })}>
              {Math.round(z * 100)}%
            </button>
          ))}
        </span>
      </div>

      <div
        className="stage-viewport"
        onPointerDown={(event) => {
          if (!(event.target as HTMLElement).closest("button, input, select")) {
            select({ part: null, node: null, track: null, key: null, cue: null });
          }
        }}
      >
        <div className="stage-card">
          <span className="stage-card-badge">
            <span>{document.name}</span>
            <span className="muted">· {timeline} · f{frame.toFixed(0)}</span>
          </span>
          <div
            className="stage-host"
            ref={host}
            style={{ transform: canvasZoom === 1 ? undefined : `scale(${canvasZoom})` }}
          />
        </div>
      </div>

      {paramEntries.length > 0 ? (
        <div className="params-strip">
          <span className="note" style={{ fontWeight: 700, textTransform: "uppercase", fontSize: 10, letterSpacing: "0.05em" }}>
            Params
          </span>
          {paramEntries.map(([key, spec]) => {
            const def = typeof spec.default === "number" ? spec.default : 0;
            const val = overrides[key] ?? def;
            const span = Math.max(Math.abs(def) * 2, 100);
            const min = key.toLowerCase().includes("seed") ? 1 : Math.min(0, Math.floor(def - span));
            const max = key.toLowerCase().includes("seed") ? 200 : Math.ceil(def + span);
            const step = max - min <= 5 ? 0.05 : 1;
            return (
              <div key={key} className="param-pill" title={String(spec.doc ?? "")}>
                <label>{key}</label>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={val}
                  onChange={(e) => setParamOverride(document.name, key, Number(e.target.value))}
                />
                <span className="val">{Number.isInteger(val) ? val : val.toFixed(2)}</span>
              </div>
            );
          })}
          {hasOverrides ? (
            <button className="chip" onClick={() => resetParamOverrides(document.name)}>
              Reset Params
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function ThemeView(): ReactElement {
  const { theme } = useStudio();
  const [tab, setTab] = useState<"colors" | "type">("colors");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();

  const groupedColors = useMemo(() => {
    if (!theme) return [];
    const groups = new Map<string, string[]>();
    for (const token of Object.keys(theme.colors).sort()) {
      if (needle && !token.toLowerCase().includes(needle)) continue;
      const parts = token.split(".");
      const group = parts.slice(0, 2).join(".");
      const list = groups.get(group) ?? [];
      list.push(token);
      groups.set(group, list);
    }
    return [...groups.entries()];
  }, [theme, needle]);

  const textStyles = useMemo(() => {
    if (!theme) return [];
    return Object.entries(theme.textStyles)
      .filter(([name]) => !needle || name.toLowerCase().includes(needle))
      .sort((a, b) => a[0].localeCompare(b[0]));
  }, [theme, needle]);

  if (!theme) return <div className="note" style={{ padding: 24 }}>No theme loaded.</div>;

  return (
    <>
      <div className="canvas-tools">
        <span className="seg">
          <button className={tab === "colors" ? "on" : ""} onClick={() => setTab("colors")}>
            Colors ({Object.keys(theme.colors).length})
          </button>
          <button className={tab === "type" ? "on" : ""} onClick={() => setTab("type")}>
            Typography ({Object.keys(theme.textStyles).length})
          </button>
        </span>
        <div className="sidebar-search" style={{ margin: 0, width: 240 }}>
          <Icon name="search" size={13} />
          <input
            value={query}
            placeholder={tab === "colors" ? "Filter color tokens…" : "Filter text styles…"}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          {query ? (
            <button className="clear-search" onClick={() => setQuery("")}>
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </div>
        <span className="note" style={{ marginLeft: "auto" }}>
          Click any token to copy its <code>token:</code> reference
        </span>
      </div>

      <div className="theme-browser">
        {tab === "colors" ? (
          groupedColors.map(([group, tokens]) => (
            <div key={group}>
              <div className="theme-group-title">
                {group} ({tokens.length})
              </div>
              <div className="theme-grid">
                {tokens.map((token) => (
                  <div
                    key={token}
                    className="theme-card"
                    onClick={() => {
                      void navigator.clipboard.writeText(`token:${token}`);
                      toast(`Copied token:${token}`);
                    }}
                  >
                    <div className="theme-card-swatches">
                      <span style={{ background: surfaceColor(theme, token, "light") }} title={`Light: ${hexColor(theme, token, "light")}`} />
                      <span style={{ background: surfaceColor(theme, token, "dark") }} title={`Dark: ${hexColor(theme, token, "dark")}`} />
                    </div>
                    <div className="theme-card-name">{token}</div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--s-text-muted)", fontFamily: "var(--s-mono)" }}>
                      <span>L {hexColor(theme, token, "light")}</span>
                      <span>D {hexColor(theme, token, "dark")}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {textStyles.map(([name]) => {
              const st = webTextStyle(theme, name);
              return (
                <div
                  key={name}
                  className="type-card"
                  onClick={() => {
                    void navigator.clipboard.writeText(`token:${name}`);
                    toast(`Copied token:${name}`);
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span className="code-pill" style={{ alignSelf: "flex-start" }}>
                      {name}
                    </span>
                    <span className="note">
                      {st.fontSize}px · weight {st.fontWeight} · line {st.lineHeight}px
                    </span>
                  </div>
                  <div
                    style={{
                      fontFamily: st.fontFamily,
                      fontSize: st.fontSize,
                      fontWeight: st.fontWeight,
                      lineHeight: `${st.lineHeight}px`,
                      letterSpacing: st.letterSpacing,
                    }}
                  >
                    The quick brown fox
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

/** What an agent staged, while the dock is closed: Review opens the dock, Apply keeps everything as one undo step, Discard drops it. */
function StagedBar(): ReactElement | null {
  const { status, dock } = useStudio();
  const staged = status.staged;
  if (staged.count === 0 || dock.open) return null;
  return (
    <div className="staged-bar">
      <Icon name="sparkles" size={14} />
      <b>
        Agent staged {staged.count} change{staged.count === 1 ? "" : "s"}
      </b>
      <span className="muted">
        {staged.changes.map((change) => change.label).join(", ")} · {staged.documents.join(", ")}
      </span>
      <span className="spacer" />
      <button className="button quiet sm" onClick={() => updateDock({ open: true })}>
        Review
      </button>
      <button className="button quiet sm" onClick={() => void settleAgent(false)}>
        Discard
      </button>
      <button className="button agent-apply sm" onClick={() => void settleAgent(true)}>
        Apply All
      </button>
    </div>
  );
}

/** Subtle status bar shown while the agent is actively editing. */
function AgentLiveBar(): ReactElement | null {
  const { agentActivity, followAgent, dock } = useStudio();
  if (!agentActivity && !dock.busy) return null;
  return (
    <div className="agent-live-bar">
      <span className="agent-live-dot" />
      <span className="agent-live-text">
        {agentActivity ? (
          <>
            <b>Agent</b> · <code>{agentActivity.doc}</code> · {agentActivity.label}
          </>
        ) : (
          <b>Agent working…</b>
        )}
      </span>
      <span className="spacer" />
      <button
        type="button"
        className={`agent-follow-btn${followAgent ? " on" : ""}`}
        title={followAgent ? "Canvas follows the agent's edits. Click to pause." : "Click to follow the agent's edits automatically."}
        onClick={() => update({ followAgent: !followAgent })}
      >
        {followAgent ? "Following" : "Follow"}
      </button>
    </div>
  );
}

/** The center workspace: component artboards, framed animation stage, 3D WebGL stage, or Theme token browser. */
export function Canvas(): ReactElement {
  const { documents, selection, area } = useStudio();
  const document = selection.doc ? documents[selection.doc] : undefined;
  const kind = area === "components" ? "component" : "animation";
  let body: ReactElement;
  if (area === "theme") body = <ThemeCanvas />;
  else if (area === "animations" && document?.kind === "component") {
    const name = selection.timeline ?? Object.keys(componentTimelines(document))[0];
    body = name ? (
      <ComponentTimelineCanvas document={document} name={name} />
    ) : (
      <div
        className="stage-viewport"
        onPointerDown={(event) => {
          if (!(event.target as HTMLElement).closest("button, input, select")) {
            select({ part: null, node: null, track: null, key: null, cue: null });
          }
        }}
      >
        <div className="note">{document.name} has no timelines yet. Add one with ⌘K › Add component timeline.</div>
      </div>
    );
  } else if (!document || document.kind !== kind) {
    body = (
      <div
        className="stage-viewport"
        onPointerDown={(event) => {
          if (!(event.target as HTMLElement).closest("button, input, select")) {
            select({ part: null, node: null, track: null, key: null, cue: null });
          }
        }}
      >
        <div className="note">Pick a {kind} from the library on the left, or press ⌘K to create one.</div>
      </div>
    );
  } else if (document.kind === "component") body = <ComponentCanvas document={document} />;
  else if (typeof document.raw.scene3d === "object" && document.raw.scene3d !== null) body = <Scene3DCanvas document={document} />;
  else body = <AnimationCanvas document={document} />;
  return (
    <main className="canvas">
      <AgentLiveBar />
      <StagedBar />
      {body}
    </main>
  );
}
