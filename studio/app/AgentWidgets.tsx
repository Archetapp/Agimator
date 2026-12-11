import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { createPortal } from "react-dom";
import {
  DomComponent,
  WebScene3DController,
  checkDocument,
  componentRootSize,
  componentTimelineCues,
  parseEasing,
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
import {
  findPart,
  isObject,
  type AgentWidget,
  type CompareWidget,
  type FeedbackWidget,
  type Json,
  type JsonObject,
  type PaletteColorSlot,
  type PaletteOption,
  type PaletteWidget,
  type PreviewWidget,
  type SuggestionItem,
  type SuggestionsWidget,
  type SummaryWidget,
  type TweakControl,
  type TweakWidget,
  type WidgetAction,
  type WorkspaceDocument,
} from "../core/index.js";
import { Icon } from "./icons.js";
import { EditorStage } from "./stage.js";
import {
  apiUrl,
  askAgent,
  copyTextToClipboard,
  current,
  exportDocument,
  resetParamOverrides,
  run,
  runSteps,
  select,
  sendToDevice,
  setParamOverride,
  toast,
  update,
  updateTheme,
  useStudio,
} from "./store.js";
import { cssColor, webTextStyle } from "./theme-css.js";

const DEFAULT_EASINGS = [
  "easeOut",
  "easeInOut",
  "spring(0.55)",
  "spring(0.82, 0.42)",
  "cubic(0.22, 1, 0.36, 1)",
  "linear",
];

function surfaceBg(theme: Theme | null, token: string, appearance: Appearance): string {
  if (!theme) return appearance === "dark" ? "#14171e" : "#f4f5f7";
  const color = themeColor(theme, token, appearance);
  return color ? cssColor(color) : appearance === "dark" ? "#14171e" : "#f4f5f7";
}

function rgbaHex(rgba: readonly [number, number, number, number]): string {
  const b = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 255).toString(16).padStart(2, "0");
  return `#${b(rgba[0])}${b(rgba[1])}${b(rgba[2])}`;
}

function isScene3D(doc: WorkspaceDocument | undefined): boolean {
  return Boolean(doc && isObject(doc.raw.scene3d));
}

function defaultComponentProps(doc: WorkspaceDocument, overrides?: Record<string, Json>): Record<string, PropValue> {
  const declared = isObject(doc.raw.component) && isObject(doc.raw.component.props)
    ? (doc.raw.component.props as Record<string, JsonObject>)
    : {};
  const out: Record<string, PropValue> = {};
  for (const [name, spec] of Object.entries(declared)) {
    if (spec.type === "text" && spec.default === undefined) {
      out[name] = name === "title" || name === "label" ? "UNLOCK NOW" : "Sample";
    }
  }
  const editorProps = (current().previewProps[doc.name] ?? {}) as Record<string, PropValue>;
  const widgetProps = (overrides ?? {}) as Record<string, PropValue>;
  return { ...out, ...editorProps, ...widgetProps };
}

/** Extracts primitive prop overrides declared on a component timeline's `with` map. */
function timelineWithProps(rawTimeline: JsonObject | undefined): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  if (rawTimeline && isObject(rawTimeline.with)) {
    for (const [k, v] of Object.entries(rawTimeline.with)) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
    }
  }
  return out;
}

/** Resolves effective root sizing flags for a component (omitted root width defaults to "fill"). */
function componentFillFlags(
  rawComponent: JsonObject,
  props: Record<string, PropValue>,
): { fillWidth: boolean; fillHeight: boolean; wideFixed: boolean } {
  let width: unknown = rawComponent.width;
  let height: unknown = rawComponent.height;
  try {
    const raw = rawComponent as unknown as RawComponent;
    const resolved = resolveProps(raw, props);
    const root = componentRootSize(raw, resolved);
    width = root.width;
    height = root.height;
  } catch {
    // Fall back to rawComponent width/height
  }
  return {
    fillWidth: width === undefined || width === "fill",
    fillHeight: height === "fill",
    wideFixed: typeof width === "number" && width >= 220,
  };
}

/** Jumps the main Studio canvas right to a document (and optionally part/state/timeline/appearance). */
export function focusInStudio(
  docName: string,
  opts?: { part?: string | null; state?: string | null; timeline?: string | null; appearance?: Appearance },
): void {
  const doc = current().documents[docName];
  if (!doc) {
    toast(`Document "${docName}" not found`, "error");
    return;
  }
  const nextArea = doc.kind === "component" && opts?.timeline ? "animations" : doc.kind === "component" ? "components" : "animations";
  update({ area: nextArea, ...(opts?.appearance ? { appearance: opts.appearance } : {}) });
  select({ doc: docName });
  if (opts?.part !== undefined || opts?.state !== undefined || opts?.timeline !== undefined) {
    select({
      ...(opts.part !== undefined ? { part: opts.part } : {}),
      ...(opts.state !== undefined ? { state: opts.state } : {}),
      ...(opts.timeline !== undefined ? { timeline: opts.timeline } : {}),
    });
  }
}

/** Runs an interactive widget action (1-click command/steps, canvas jump, or agent prompt). */
async function triggerWidgetAction(action: WidgetAction): Promise<boolean> {
  if (action.steps && action.steps.length > 0) {
    const ok = await runSteps(action.steps);
    if (ok) toast(`Applied: ${action.label}`);
    if (ok && action.doc) focusInStudio(action.doc, { state: action.state, timeline: action.timeline });
    return ok;
  }
  if (action.command) {
    const outcome = await run(action.command, action.args ?? {});
    if (outcome) {
      toast(`Applied: ${action.label}`);
      if (action.doc) focusInStudio(action.doc, { state: action.state, timeline: action.timeline });
      return true;
    }
    return false;
  }
  if (action.prompt) {
    if (action.doc) focusInStudio(action.doc, { state: action.state, timeline: action.timeline });
    askAgent(action.prompt, true);
    return true;
  }
  if (action.doc) {
    focusInStudio(action.doc, { state: action.state, timeline: action.timeline });
    return true;
  }
  return false;
}

/* ==========================================================================
   Live Mini Runtimes (Component, Component Timeline, 2D Animation, 3D Scene)
   ========================================================================== */

type StageScrubSpec =
  | { kind: "componentTransition"; from: string; to: string; t: number }
  | { kind: "componentTimeline"; timeline: string; frame: number; duration: number }
  | { kind: "animationTimeline"; timeline: string; frame: number }
  | { kind: "scene3dTransition"; from: string; to: string; timeline: string; target?: string; t: number }
  | { kind: "scene3dAction"; action: string; t: number };

type StageReplaySpec =
  | { kind: "componentTransition"; from: string; to: string; seq: number }
  | { kind: "componentTimeline"; timeline: string; seq: number }
  | { kind: "animationTimeline"; timeline: string; seq: number }
  | { kind: "scene3dTransition"; from: string; to: string; seq: number }
  | { kind: "scene3dAction"; action: string; seq: number };

interface MiniStageProps {
  doc: WorkspaceDocument;
  theme: Theme | null;
  appearance: Appearance;
  state?: string | null;
  timeline?: string;
  action?: string;
  frame?: number;
  props?: Record<string, Json>;
  autoplay?: boolean;
  loop?: boolean;
  compact?: boolean;
  expanded?: boolean;
  onExpand?: () => void;
  playTrigger?: { name: string; seq: number } | null;
  scrub?: StageScrubSpec | null;
  replay?: StageReplaySpec | null;
  onUserTriggerTimeline?: (timelineName: string) => void;
  onUserSelectState?: (stateName: string | null) => void;
}

function MiniComponentStage({
  doc,
  theme,
  appearance,
  initialState,
  props,
  compact,
  playTrigger,
  scrub,
  replay,
  onUserTriggerTimeline,
  onUserSelectState,
}: {
  doc: WorkspaceDocument;
  theme: Theme | null;
  appearance: Appearance;
  initialState?: string | null;
  props?: Record<string, Json>;
  compact?: boolean;
  playTrigger?: { name: string; seq: number } | null;
  scrub?: StageScrubSpec | null;
  replay?: StageReplaySpec | null;
  onUserTriggerTimeline?: (timelineName: string) => void;
  onUserSelectState?: (stateName: string | null) => void;
}): ReactElement {
  const slotRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<DomComponent | null>(null);
  const rawComponent = (doc.raw.component ?? {}) as JsonObject;
  const states = useMemo(() => (isObject(rawComponent.states) ? Object.keys(rawComponent.states) : []), [rawComponent]);
  const timelines = useMemo(
    () => (isObject(rawComponent.timelines) ? Object.keys(rawComponent.timelines) : []),
    [rawComponent],
  );
  const declaredProps = useMemo(
    () => (isObject(rawComponent.props) ? (rawComponent.props as Record<string, JsonObject>) : {}),
    [rawComponent],
  );
  const enumProps = useMemo(
    () =>
      Object.entries(declaredProps)
        .filter(([, spec]) => spec.type === "enum" && Array.isArray(spec.values) && spec.values.length > 0)
        .map(([name, spec]) => ({ name, values: spec.values as string[], def: spec.default })),
    [declaredProps],
  );
  const boolProps = useMemo(
    () =>
      Object.entries(declaredProps)
        .filter(([, spec]) => spec.type === "bool")
        .map(([name, spec]) => ({ name, def: Boolean(spec.default) })),
    [declaredProps],
  );

  const [activeState, setActiveState] = useState<string | null>(initialState ?? null);
  const [localAppearance, setLocalAppearance] = useState<Appearance>(appearance);
  const [localProps, setLocalProps] = useState<Record<string, PropValue>>({});
  const [playingTl, setPlayingTl] = useState<string | null>(null);
  const [holdingTl, setHoldingTl] = useState<string | null>(null);
  const [lastCue, setLastCue] = useState<string | null>(null);
  const [propsOpen, setPropsOpen] = useState(false);

  const source = JSON.stringify(doc.raw);
  const mergedProps = useMemo(
    () => ({ ...defaultComponentProps(doc, props), ...localProps }),
    [doc, props, localProps],
  );
  const propsKey = JSON.stringify(mergedProps);

  useEffect(() => setLocalAppearance(appearance), [appearance]);
  useEffect(() => {
    if (initialState !== undefined) setActiveState(initialState);
  }, [initialState]);

  useEffect(() => {
    if (!theme || !slotRef.current) return;
    const { doc: parsed } = checkDocument(doc.raw);
    if (!parsed) return;
    const comp = new DomComponent(parsed as Document, {
      props: mergedProps,
      theme,
      resolveColor: themeColorResolver(theme, localAppearance),
      resolveTextStyle: (token) => webTextStyle(theme, token),
      reduceMotion: false,
    });
    // Listen for any declared cue emits across all component timelines
    const cueNames = new Set<string>();
    if (isObject(rawComponent.timelines)) {
      for (const tl of Object.values(rawComponent.timelines)) {
        if (isObject(tl) && Array.isArray(tl.cues)) {
          for (const cue of tl.cues) {
            if (isObject(cue) && typeof cue.emit === "string") cueNames.add(cue.emit);
          }
        }
      }
    }
    for (const cueName of cueNames) {
      comp.on(cueName, () => setLastCue(cueName));
    }
    comp.mount(slotRef.current);
    comp.showState(activeState);
    instanceRef.current = comp;
    return () => {
      comp.destroy();
      instanceRef.current = null;
    };
  }, [source, localAppearance, theme]);

  useEffect(() => {
    instanceRef.current?.setProps(mergedProps);
  }, [propsKey]);

  useEffect(() => {
    instanceRef.current?.showState(activeState);
  }, [activeState, source]);

  useEffect(() => {
    if (!lastCue) return;
    const t = window.setTimeout(() => setLastCue(null), 950);
    return () => window.clearTimeout(t);
  }, [lastCue]);

  const demoPropsForTimeline = (tlName: string): Record<string, PropValue> => {
    const rawTl = isObject(rawComponent.timelines) ? (rawComponent.timelines as Record<string, JsonObject>)[tlName] : undefined;
    const nextOverrides: Record<string, PropValue> = {};
    if (rawTl && isObject(rawTl.with)) {
      for (const [k, v] of Object.entries(rawTl.with)) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") nextOverrides[k] = v;
      }
    }
    if (/submit|heat|correct|wrong|grade/i.test(tlName)) {
      if ("text" in declaredProps && !mergedProps.text && !nextOverrides.text) {
        nextOverrides.text = /wrong/i.test(tlName) ? "3x − 2" : "3x + 2";
        if ("hasText" in declaredProps) nextOverrides.hasText = true;
      }
      if ("heat" in declaredProps && Number(mergedProps.heat ?? 0) === 0 && nextOverrides.heat === undefined) {
        nextOverrides.heat = 0.42;
      }
      if ("showsHeat" in declaredProps && /heat|submit/i.test(tlName) && nextOverrides.showsHeat === undefined) {
        nextOverrides.showsHeat = true;
      }
    }
    return nextOverrides;
  };

  const triggerTimeline = (tlName: string, fromUser = false) => {
    const comp = instanceRef.current;
    if (!comp) return;
    const nextOverrides = demoPropsForTimeline(tlName);
    if (Object.keys(nextOverrides).length > 0) {
      const updated = { ...mergedProps, ...nextOverrides };
      setLocalProps((prev) => ({ ...prev, ...nextOverrides }));
      comp.setProps(updated);
    }
    const rawTl = isObject(rawComponent.timelines) ? (rawComponent.timelines as Record<string, JsonObject>)[tlName] : undefined;
    if (typeof rawTl?.state === "string") {
      setActiveState(rawTl.state);
      comp.showState(rawTl.state);
    }
    const holds = Boolean(rawTl?.hold);
    setPlayingTl(tlName);
    setHoldingTl(null);
    if (fromUser) onUserTriggerTimeline?.(tlName);
    comp.play(tlName, {}, () => {
      setPlayingTl((cur) => (cur === tlName ? null : cur));
      if (holds) setHoldingTl(tlName);
    });
  };

  useEffect(() => {
    if (playTrigger && timelines.includes(playTrigger.name)) {
      triggerTimeline(playTrigger.name);
    }
  }, [playTrigger?.seq]);

  // Apply live scrubbing from the Feel & Param Tuner easing bar
  useEffect(() => {
    const comp = instanceRef.current;
    if (!comp || !scrub) return;
    if (scrub.kind === "componentTimeline" && timelines.includes(scrub.timeline)) {
      const nextOverrides = demoPropsForTimeline(scrub.timeline);
      if (Object.keys(nextOverrides).length > 0) {
        const needsUpdate = Object.entries(nextOverrides).some(([k, v]) => mergedProps[k] !== v);
        if (needsUpdate) {
          const updated = { ...mergedProps, ...nextOverrides };
          setLocalProps((prev) => ({ ...prev, ...nextOverrides }));
          comp.setProps(updated);
        }
      }
      setPlayingTl(null);
      setHoldingTl(scrub.timeline);
      comp.showTimelineFrame(scrub.timeline, scrub.frame);
    } else if (scrub.kind === "componentTransition") {
      setPlayingTl(null);
      setHoldingTl(null);
      comp.showTransitionAt(scrub.from, scrub.to, scrub.t);
    }
  }, [scrub, source]);

  // Apply auto-replay when user commits an easing change or clicks Replay
  useEffect(() => {
    const comp = instanceRef.current;
    if (!comp || !replay) return;
    if (replay.kind === "componentTimeline" && timelines.includes(replay.timeline)) {
      triggerTimeline(replay.timeline);
    } else if (replay.kind === "componentTransition") {
      setPlayingTl(null);
      setHoldingTl(null);
      comp.showTransitionAt(replay.from, replay.to, 0);
      const raf = requestAnimationFrame(() => {
        setActiveState(replay.to);
        instanceRef.current?.showState(replay.to);
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [replay?.seq]);

  const resetPlayback = () => {
    instanceRef.current?.stop();
    setPlayingTl(null);
    setHoldingTl(null);
  };

  const { fillWidth: isFillWidth, fillHeight: isFillHeight } = useMemo(
    () => componentFillFlags(rawComponent, mergedProps),
    [source, propsKey],
  );

  return (
    <div className={`w-stage-wrap${compact ? " compact" : ""}`}>
      <div
        className={`w-stage-surface${isFillWidth ? " fill-width" : ""}${timelines.length > 0 && !compact ? " has-anim" : ""}`}
        style={{ background: surfaceBg(theme, "shared.surfaces.page", localAppearance) }}
      >
        {!compact ? (
          <div className="w-stage-corner">
            {scrub?.kind === "componentTimeline" ? (
              <span className="w-frame-badge">
                {scrub.timeline} · {scrub.frame.toFixed(1)}/{Math.round(scrub.duration)}f
              </span>
            ) : scrub?.kind === "componentTransition" ? (
              <span className="w-frame-badge">
                {scrub.from} → {scrub.to} · {Math.round(scrub.t * 100)}%
              </span>
            ) : playingTl ? (
              <span className="w-playing-badge">
                <span className="w-playing-dot" />
                {playingTl}
              </span>
            ) : holdingTl ? (
              <button type="button" className="w-pill-btn" onClick={resetPlayback} title="Reset held frame">
                <Icon name="refresh" size={10} /> Reset
              </button>
            ) : null}
            <button
              type="button"
              className="w-pill-btn"
              title="Toggle Light / Dark preview"
              onClick={(e) => {
                e.stopPropagation();
                setLocalAppearance((prev) => (prev === "light" ? "dark" : "light"));
              }}
            >
              <Icon name={localAppearance === "light" ? "sun" : "moon"} size={11} />
              {localAppearance === "light" ? "Light" : "Dark"}
            </button>
          </div>
        ) : null}
        {lastCue ? (
          <span className="w-cue-flash" key={`${lastCue}-${Date.now()}`}>
            <Icon name="zap" size={10} /> {lastCue}
          </span>
        ) : null}
        <div className={`w-component-slot${isFillWidth ? " fill" : ""}${isFillHeight ? " fill-height" : ""}`} ref={slotRef} />
      </div>

      {!compact && timelines.length > 0 ? (
        <div className="w-control-bar">
          <span className="w-bar-label">Animate</span>
          <div className="w-pill-row">
            {timelines.map((tl) => {
              const active = playingTl === tl || holdingTl === tl;
              return (
                <button
                  key={tl}
                  type="button"
                  className={`w-anim-pill${active ? " playing" : ""}`}
                  title={`Play ${tl} animation`}
                  onClick={() => triggerTimeline(tl, true)}
                >
                  <Icon name="play" size={9} />
                  <span>{tl}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {!compact && states.length > 0 ? (
        <div className="w-control-bar">
          <span className="w-bar-label">State</span>
          <div className="w-pill-row">
            <button
              type="button"
              className={`w-state-pill${activeState === null ? " on" : ""}`}
              onClick={() => {
                resetPlayback();
                setActiveState(null);
              }}
            >
              live
            </button>
            {states.map((st) => (
              <button
                key={st}
                type="button"
                className={`w-state-pill${activeState === st ? " on" : ""}`}
                onClick={() => {
                  resetPlayback();
                  setActiveState(st);
                  onUserSelectState?.(st);
                }}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {!compact && enumProps.slice(0, 1).map((ep) => {
        const currentVal = String(mergedProps[ep.name] ?? ep.def ?? ep.values[0] ?? "");
        return (
          <div key={ep.name} className="w-control-bar">
            <span className="w-bar-label">{ep.name}</span>
            <div className="w-pill-row">
              {ep.values.map((val) => (
                <button
                  key={val}
                  type="button"
                  className={`w-state-pill${currentVal === val ? " on" : ""}`}
                  onClick={() => {
                    resetPlayback();
                    const patch: Record<string, PropValue> = { [ep.name]: val };
                    if (ep.name === "status" && (val === "typing" || val === "correct" || val === "incorrect") && "text" in declaredProps && !mergedProps.text) {
                      patch.text = val === "incorrect" ? "3x − 2" : "3x + 2";
                      if ("hasText" in declaredProps) patch.hasText = true;
                    }
                    setLocalProps((prev) => ({ ...prev, ...patch }));
                  }}
                >
                  {val}
                </button>
              ))}
            </div>
          </div>
        );
      })}

      {!compact && boolProps.length > 0 ? (
        <div className="w-props-drawer">
          <button
            type="button"
            className="w-props-toggle"
            onClick={() => setPropsOpen((o) => !o)}
          >
            <Icon name={propsOpen ? "chevronDown" : "chevronRight"} size={11} />
            <span>Interactive props ({boolProps.length})</span>
          </button>
          {propsOpen ? (
            <div className="w-bool-grid">
              {boolProps.map((bp) => {
                const on = Boolean(mergedProps[bp.name] ?? bp.def);
                return (
                  <button
                    key={bp.name}
                    type="button"
                    className={`w-bool-chip${on ? " on" : ""}`}
                    onClick={() => {
                      resetPlayback();
                      setLocalProps((prev) => ({ ...prev, [bp.name]: !on }));
                    }}
                  >
                    <span className="w-bool-dot" />
                    {bp.name}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function MiniComponentTimelineStage({
  doc,
  theme,
  appearance,
  timelineName,
  initialState,
  initialFrame,
  props,
  autoplay,
  loop: initialLoop,
  compact,
  playTrigger,
  scrub,
  replay,
}: {
  doc: WorkspaceDocument;
  theme: Theme | null;
  appearance: Appearance;
  timelineName: string;
  initialState?: string | null;
  initialFrame?: number;
  props?: Record<string, Json>;
  autoplay?: boolean;
  loop?: boolean;
  compact?: boolean;
  playTrigger?: { name: string; seq: number } | null;
  scrub?: StageScrubSpec | null;
  replay?: StageReplaySpec | null;
}): ReactElement {
  const slotRef = useRef<HTMLDivElement>(null);
  const compRef = useRef<DomComponent | null>(null);
  const timelineRef = useRef<ComponentTimeline | null>(null);
  const rafRef = useRef<number>(0);
  const lastCueRef = useRef<number>(-1);
  const frameRef = useRef<number>(initialFrame ?? 0);
  const rawComponent = (doc.raw.component ?? {}) as JsonObject;
  const rawTimelines = useMemo(
    () => (isObject(rawComponent.timelines) ? (rawComponent.timelines as Record<string, JsonObject>) : {}),
    [rawComponent],
  );
  const [activeTimeline, setActiveTimeline] = useState(timelineName);
  const [playing, setPlaying] = useState(Boolean(autoplay));
  const [playSeq, setPlaySeq] = useState(0);
  const [loop, setLoop] = useState(initialLoop ?? true);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [frame, setFrame] = useState(initialFrame ?? 0);
  const [duration, setDuration] = useState(60);
  const [lastCue, setLastCue] = useState<string | null>(null);
  const [localAppearance, setLocalAppearance] = useState<Appearance>(appearance);
  const source = JSON.stringify(doc.raw);

  const activeTl = activeTimeline in rawTimelines ? activeTimeline : timelineName;
  const rawTl = rawTimelines[activeTl];
  const tlWith = useMemo(() => timelineWithProps(rawTl), [source, activeTl]);
  const mergedProps = useMemo(
    () => ({ ...defaultComponentProps(doc), ...tlWith, ...((props ?? {}) as Record<string, PropValue>) }),
    [doc, tlWith, props],
  );
  const propsKey = JSON.stringify(mergedProps);
  const effectiveState = useMemo(() => {
    const tlState = typeof rawTl?.state === "string" ? rawTl.state : null;
    if (activeTl === timelineName) return initialState ?? tlState;
    return tlState;
  }, [activeTl, timelineName, initialState, rawTl]);
  const { fillWidth: isFillWidth, fillHeight: isFillHeight } = useMemo(
    () => componentFillFlags(rawComponent, mergedProps),
    [source, propsKey],
  );

  useEffect(() => setLocalAppearance(appearance), [appearance]);
  useEffect(() => setActiveTimeline(timelineName), [timelineName]);
  useEffect(() => {
    if (initialFrame !== undefined) {
      frameRef.current = initialFrame;
      setFrame(initialFrame);
      compRef.current?.showTimelineFrame(activeTl, initialFrame);
    }
  }, [initialFrame]);

  useEffect(() => {
    if (!theme || !slotRef.current) return;
    const { doc: parsed } = checkDocument(doc.raw);
    if (!parsed || !parsed.component) return;
    const comp = new DomComponent(parsed as Document, {
      props: mergedProps,
      theme,
      resolveColor: themeColorResolver(theme, localAppearance),
      resolveTextStyle: (token) => webTextStyle(theme, token),
      reduceMotion: true,
    });
    comp.mount(slotRef.current);
    if (effectiveState) comp.showState(effectiveState);
    const laidOutSize: [number, number] = [
      Math.max(1, comp.element.offsetWidth || slotRef.current.clientWidth || 320),
      Math.max(1, comp.element.offsetHeight || slotRef.current.clientHeight || 66),
    ];
    let prepared: ComponentTimeline | null = null;
    try {
      prepared = prepareComponentTimeline(
        parsed.component,
        resolveProps(parsed.component, mergedProps),
        activeTl,
        Number(parsed.fps ?? 60),
        {},
        laidOutSize,
      );
    } catch {
      prepared = null;
    }
    timelineRef.current = prepared;
    if (prepared) {
      setDuration(Math.max(1, prepared.duration));
      const startFrame = Math.max(0, Math.min(frameRef.current, prepared.duration));
      comp.showTimelineFrame(activeTl, startFrame);
    }
    compRef.current = comp;
    return () => {
      cancelAnimationFrame(rafRef.current);
      comp.destroy();
      compRef.current = null;
      timelineRef.current = null;
    };
  }, [source, activeTl, effectiveState, theme, localAppearance, propsKey]);

  useEffect(() => {
    if (!playTrigger || !(playTrigger.name in rawTimelines)) return;
    setActiveTimeline(playTrigger.name);
    frameRef.current = 0;
    setFrame(0);
    setPlaying(true);
    setPlaySeq((s) => s + 1);
  }, [playTrigger?.seq]);

  useEffect(() => {
    const comp = compRef.current;
    if (!comp || !scrub) return;
    if (scrub.kind === "componentTimeline" && scrub.timeline in rawTimelines) {
      if (activeTl !== scrub.timeline) setActiveTimeline(scrub.timeline);
      setPlaying(false);
      frameRef.current = scrub.frame;
      setFrame(scrub.frame);
      comp.showTimelineFrame(scrub.timeline, scrub.frame);
    } else if (scrub.kind === "componentTransition") {
      setPlaying(false);
      comp.showTransitionAt(scrub.from, scrub.to, scrub.t);
    }
  }, [scrub, source]);

  useEffect(() => {
    if (!replay) return;
    if (replay.kind === "componentTimeline" && replay.timeline in rawTimelines) {
      setActiveTimeline(replay.timeline);
      frameRef.current = 0;
      setFrame(0);
      setPlaying(true);
      setPlaySeq((s) => s + 1);
    }
  }, [replay?.seq]);

  useEffect(() => {
    const tl = timelineRef.current;
    if (!playing || !tl) return;
    let cur = frameRef.current >= tl.duration - 0.1 ? 0 : frameRef.current;
    lastCueRef.current = cur <= 0 ? -1 : cur;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      cur += dt * tl.fps * speed;
      if (cur >= tl.duration) {
        for (const cue of componentTimelineCues(tl, lastCueRef.current, tl.duration)) setLastCue(cue.emit);
        if (loop || tl.loop) {
          cur = cur % tl.duration;
          lastCueRef.current = -1;
        } else {
          cur = tl.duration;
          frameRef.current = cur;
          compRef.current?.showTimelineFrame(tl.name, cur);
          setFrame(cur);
          setPlaying(false);
          return;
        }
      }
      for (const cue of componentTimelineCues(tl, lastCueRef.current, cur)) setLastCue(cue.emit);
      lastCueRef.current = cur;
      frameRef.current = cur;
      compRef.current?.showTimelineFrame(tl.name, cur);
      setFrame(cur);
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, speed, loop, activeTl, effectiveState, source, theme, localAppearance, propsKey, playSeq]);

  useEffect(() => {
    if (!lastCue) return;
    const t = window.setTimeout(() => setLastCue(null), 900);
    return () => window.clearTimeout(t);
  }, [lastCue]);

  const seek = (next: number) => {
    setPlaying(false);
    frameRef.current = next;
    setFrame(next);
    compRef.current?.showTimelineFrame(activeTl, next);
  };

  return (
    <div className={`w-stage-wrap${compact ? " compact" : ""}`}>
      <div
        className={`w-stage-surface timeline-surface${isFillWidth ? " fill-width" : ""}`}
        style={{ background: surfaceBg(theme, "shared.surfaces.page", localAppearance) }}
      >
        <div className="w-stage-corner">
          <span className="w-frame-badge">{Math.round(frame)} / {Math.round(duration)}f</span>
          <button
            type="button"
            className="w-pill-btn"
            onClick={(e) => {
              e.stopPropagation();
              setLocalAppearance((p) => (p === "light" ? "dark" : "light"));
            }}
          >
            <Icon name={localAppearance === "light" ? "sun" : "moon"} size={11} />
          </button>
        </div>
        {lastCue ? <span className="w-cue-flash" key={lastCue}><Icon name="zap" size={10} /> {lastCue}</span> : null}
        <div
          className={`w-component-slot${isFillWidth ? " fill" : ""}${isFillHeight ? " fill-height" : ""}`}
          ref={slotRef}
        />
      </div>
      {!compact ? (
        <div className="w-transport">
          <button
            type="button"
            className={`w-play-btn${playing ? " active" : ""}`}
            onClick={() => {
              if (!playing && frameRef.current >= duration - 0.5) {
                frameRef.current = 0;
                setFrame(0);
              }
              setPlaying((p) => !p);
            }}
            title={playing ? "Pause" : "Play"}
          >
            <Icon name={playing ? "pause" : "play"} size={11} />
          </button>
          <button
            type="button"
            className="w-mini-icon"
            title="Replay"
            onClick={() => {
              frameRef.current = 0;
              setFrame(0);
              compRef.current?.showTimelineFrame(activeTl, 0);
              setPlaying(true);
              setPlaySeq((s) => s + 1);
            }}
          >
            <Icon name="refresh" size={11} />
          </button>
          <input
            className="w-scrubber"
            type="range"
            min={0}
            max={duration}
            step={0.5}
            value={frame}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <button
            type="button"
            className={`w-mini-chip${loop ? " on" : ""}`}
            title="Toggle loop"
            onClick={() => setLoop((l) => !l)}
          >
            <Icon name="loop" size={10} />
          </button>
          <button
            type="button"
            className="w-mini-chip"
            title="Playback speed"
            onClick={() => setSpeed((s) => (s === 1 ? 0.5 : s === 0.5 ? 2 : 1))}
          >
            {speed}×
          </button>
        </div>
      ) : null}
    </div>
  );
}

function MiniAnimationStage({
  doc,
  theme,
  appearance,
  timelineName,
  initialFrame,
  autoplay,
  loop: initialLoop,
  compact,
  scrub,
  replay,
}: {
  doc: WorkspaceDocument;
  theme: Theme | null;
  appearance: Appearance;
  timelineName?: string;
  initialFrame?: number;
  autoplay?: boolean;
  loop?: boolean;
  compact?: boolean;
  scrub?: StageScrubSpec | null;
  replay?: StageReplaySpec | null;
}): ReactElement {
  const { paramOverrides } = useStudio();
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<EditorStage | null>(null);
  const rafRef = useRef<number>(0);
  const timelines = Object.keys((doc.raw.timelines as Record<string, unknown> | undefined) ?? {});
  const [activeTl, setActiveTl] = useState(timelineName && timelines.includes(timelineName) ? timelineName : (timelines[0] ?? "main"));
  const [playing, setPlaying] = useState(Boolean(autoplay));
  const [loop, setLoop] = useState(initialLoop ?? true);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [frame, setFrame] = useState(initialFrame ?? 0);
  const [duration, setDuration] = useState(60);
  const [fps, setFps] = useState(60);
  const [cues, setCues] = useState<Array<{ frame: number; emit: string }>>([]);
  const [activeCue, setActiveCue] = useState<string | null>(null);
  const [localAppearance, setLocalAppearance] = useState<Appearance>(appearance);
  const docOverrides = paramOverrides[doc.name] ?? {};
  const overridesKey = JSON.stringify(docOverrides);
  const source = JSON.stringify(doc.raw);

  useEffect(() => setLocalAppearance(appearance), [appearance]);
  useEffect(() => {
    if (timelineName && timelines.includes(timelineName)) setActiveTl(timelineName);
  }, [timelineName]);

  useEffect(() => {
    if (!hostRef.current || !theme) return;
    const { doc: parsed } = checkDocument(doc.raw);
    if (!parsed) return;
    const stage = new EditorStage(
      hostRef.current,
      (cue) => setActiveCue(cue.emit),
      themeColorResolver(theme, localAppearance),
    );
    try {
      stage.load(parsed, activeTl, initialFrame ?? 0, docOverrides, false);
      stageRef.current = stage;
      setDuration(Math.max(1, stage.duration));
      setFps(stage.fps || 60);
      setCues((stage.timeline?.cues ?? []).map((c) => ({ frame: c.frame, emit: c.emit })));
      if (!playing) stage.show(frame);
    } catch {
      stageRef.current = null;
    }
    return () => {
      cancelAnimationFrame(rafRef.current);
      stage.pause();
      if (stageRef.current === stage) stageRef.current = null;
    };
  }, [source, activeTl, theme, localAppearance, overridesKey]);

  useEffect(() => {
    if (!playing || !stageRef.current) return;
    let cur = frame >= duration - 0.1 ? 0 : frame;
    let last = performance.now();
    const tick = (now: number) => {
      const stage = stageRef.current;
      if (!stage) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const prev = cur;
      cur += dt * fps * speed;
      for (const cue of cues) {
        if (cue.frame > prev && cue.frame <= cur) setActiveCue(cue.emit);
      }
      if (cur >= duration) {
        if (loop) {
          cur = cur % duration;
        } else {
          cur = duration;
          stage.show(cur);
          setFrame(cur);
          setPlaying(false);
          return;
        }
      }
      stage.show(cur);
      setFrame(cur);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, speed, loop, duration, fps, activeTl, source, overridesKey]);

  useEffect(() => {
    if (!activeCue) return;
    const t = window.setTimeout(() => setActiveCue(null), 900);
    return () => window.clearTimeout(t);
  }, [activeCue]);

  useEffect(() => {
    if (!scrub || scrub.kind !== "animationTimeline") return;
    if (timelines.includes(scrub.timeline) && activeTl !== scrub.timeline) setActiveTl(scrub.timeline);
    setPlaying(false);
    setFrame(scrub.frame);
    stageRef.current?.show(scrub.frame);
  }, [scrub, source]);

  useEffect(() => {
    if (!replay || replay.kind !== "animationTimeline") return;
    if (timelines.includes(replay.timeline) && activeTl !== replay.timeline) setActiveTl(replay.timeline);
    setFrame(0);
    stageRef.current?.show(0);
    setPlaying(true);
  }, [replay?.seq]);

  const seek = (next: number) => {
    setPlaying(false);
    setFrame(next);
    stageRef.current?.show(next);
  };

  return (
    <div className={`w-stage-wrap${compact ? " compact" : ""}`}>
      <div
        className="w-stage-surface anim-surface"
        style={{ background: surfaceBg(theme, "shared.surfaces.grouped", localAppearance) }}
      >
        <div className="w-stage-corner">
          <span className="w-frame-badge">{Math.round(frame)} / {Math.round(duration)}f</span>
          <button
            type="button"
            className="w-pill-btn"
            onClick={() => setLocalAppearance((p) => (p === "light" ? "dark" : "light"))}
          >
            <Icon name={localAppearance === "light" ? "sun" : "moon"} size={11} />
          </button>
        </div>
        {activeCue ? <span className="w-cue-flash" key={`${activeCue}-${Math.round(frame)}`}><Icon name="zap" size={10} /> {activeCue}</span> : null}
        <div className="w-anim-viewport">
          <div className="w-anim-stage stage-host" ref={hostRef} />
        </div>
      </div>
      {!compact ? (
        <>
          <div className="w-transport">
            <button
              type="button"
              className={`w-play-btn${playing ? " active" : ""}`}
              onClick={() => {
                if (!playing && frame >= duration - 0.5) setFrame(0);
                setPlaying((p) => !p);
              }}
              title={playing ? "Pause" : "Play"}
            >
              <Icon name={playing ? "pause" : "play"} size={11} />
            </button>
            <button
              type="button"
              className="w-mini-icon"
              title="Replay"
              onClick={() => {
                setFrame(0);
                stageRef.current?.show(0);
                setPlaying(true);
              }}
            >
              <Icon name="refresh" size={11} />
            </button>
            <div className="w-scrubber-wrap">
              <input
                className="w-scrubber"
                type="range"
                min={0}
                max={duration}
                step={0.5}
                value={frame}
                onChange={(e) => seek(Number(e.target.value))}
              />
              {cues.map((cue, idx) => (
                <span
                  key={idx}
                  className="w-cue-dot"
                  style={{ left: `${(cue.frame / duration) * 100}%` }}
                  title={`Cue: ${cue.emit} @ ${cue.frame.toFixed(0)}f`}
                />
              ))}
            </div>
            <button
              type="button"
              className={`w-mini-chip${loop ? " on" : ""}`}
              title="Loop"
              onClick={() => setLoop((l) => !l)}
            >
              <Icon name="loop" size={10} />
            </button>
            <button
              type="button"
              className="w-mini-chip"
              title="Playback speed"
              onClick={() => setSpeed((s) => (s === 1 ? 0.5 : s === 0.5 ? 2 : 1))}
            >
              {speed}×
            </button>
          </div>
          {timelines.length > 1 ? (
            <div className="w-control-bar">
              <span className="w-bar-label">Timeline</span>
              <div className="w-pill-row">
                {timelines.map((tl) => (
                  <button
                    key={tl}
                    type="button"
                    className={`w-state-pill${activeTl === tl ? " on" : ""}`}
                    onClick={() => {
                      setActiveTl(tl);
                      setFrame(0);
                    }}
                  >
                    {tl}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function MiniScene3DStage({
  doc,
  theme,
  appearance,
  initialState,
  compact,
  expanded,
  onExpand,
  scrub,
  replay,
}: {
  doc: WorkspaceDocument;
  theme: Theme | null;
  appearance: Appearance;
  initialState?: string | null;
  compact?: boolean;
  expanded?: boolean;
  onExpand?: () => void;
  scrub?: StageScrubSpec | null;
  replay?: StageReplaySpec | null;
}): ReactElement {
  const { paramOverrides } = useStudio();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<WebScene3DController | null>(null);
  const baseFovsRef = useRef<{ camera: number; states: Record<string, number> } | null>(null);
  const rawScene = (doc.raw.scene3d ?? {}) as JsonObject;
  const states = useMemo(() => (isObject(rawScene.states) ? Object.keys(rawScene.states) : []), [rawScene]);
  const actions = useMemo(() => (isObject(rawScene.actions) ? Object.keys(rawScene.actions) : []), [rawScene]);
  const defaultState = typeof rawScene.initialState === "string" ? rawScene.initialState : (states[0] ?? "");
  const [activeState, setActiveState] = useState(initialState && states.includes(initialState) ? initialState : defaultState);
  const [localAppearance, setLocalAppearance] = useState<Appearance>(appearance);
  const [lastEvent, setLastEvent] = useState<string | null>(null);
  const [zoom, setZoom] = useState(expanded ? 1.55 : compact ? 1.48 : 1.38);
  const docOverrides = paramOverrides[doc.name] ?? {};
  const overridesKey = JSON.stringify(docOverrides);
  const source = JSON.stringify(doc.raw);

  useEffect(() => setLocalAppearance(appearance), [appearance]);

  const applyZoom = (nextZoom: number) => {
    const controller = controllerRef.current;
    const base = baseFovsRef.current;
    if (!controller || !base) return;
    const clampFov = (v: number) => Math.max(10, Math.min(95, v));
    controller.scene.camera.fov = clampFov(base.camera / nextZoom);
    for (const [key, stateDef] of Object.entries(controller.scene.states)) {
      stateDef.cameraFov = clampFov((base.states[key] ?? base.camera) / nextZoom);
    }
    const curBase = base.states[controller.currentState] ?? base.camera;
    controller.currentPose = { ...controller.currentPose, cameraFov: clampFov(curBase / nextZoom) };
    controller.render();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !theme) return;
    const { doc: parsed } = checkDocument(doc.raw);
    if (!parsed || !parsed.scene3d) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
    };
    resize();

    const controller = new WebScene3DController(parsed as Document, canvas, {
      params: docOverrides,
      resolveColor: themeColorResolver(theme, localAppearance),
      interactive: true,
      onEvent: (emit) => setLastEvent(emit),
      onStateChange: (next) => setActiveState(next),
    });
    baseFovsRef.current = {
      camera: controller.scene.camera.fov,
      states: Object.fromEntries(Object.entries(controller.scene.states).map(([k, st]) => [k, st.cameraFov])),
    };
    controllerRef.current = controller;
    if (activeState && activeState !== controller.currentState) controller.snap(activeState);
    applyZoom(zoom);

    const observer = new ResizeObserver(() => {
      resize();
      controller.render();
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      controller.destroy();
      controllerRef.current = null;
      baseFovsRef.current = null;
    };
  }, [source, theme, localAppearance]);

  useEffect(() => {
    applyZoom(zoom);
  }, [zoom]);

  useEffect(() => {
    controllerRef.current?.updateParams(docOverrides);
    applyZoom(zoom);
  }, [overridesKey]);

  useEffect(() => {
    if (!lastEvent) return;
    const t = window.setTimeout(() => setLastEvent(null), 1200);
    return () => window.clearTimeout(t);
  }, [lastEvent]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller || !scrub) return;
    if (scrub.kind === "scene3dTransition") {
      controller.showTransitionAt(scrub.from, scrub.to, scrub.timeline, scrub.t, scrub.target ?? "transition");
      applyZoom(zoom);
    } else if (scrub.kind === "scene3dAction") {
      controller.showActionAt(scrub.action, scrub.t);
      applyZoom(zoom);
    }
  }, [scrub, source]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller || !replay) return;
    if (replay.kind === "scene3dTransition") {
      controller.snap(replay.from);
      applyZoom(zoom);
      const raf = requestAnimationFrame(() => {
        setActiveState(replay.to);
        controllerRef.current?.transition(replay.to);
      });
      return () => cancelAnimationFrame(raf);
    }
    if (replay.kind === "scene3dAction") {
      const req = controller.scene.actions[replay.action]?.requireState;
      if (req && controller.currentState !== req) {
        controller.snap(req);
        setActiveState(req);
        applyZoom(zoom);
      }
      controller.runAction(replay.action);
    }
  }, [replay?.seq]);

  const bumpZoom = (delta: number) => setZoom((z) => Math.round(Math.max(0.75, Math.min(2.6, z + delta)) * 100) / 100);

  return (
    <div className={`w-stage-wrap${compact ? " compact" : ""}${expanded ? " expanded" : ""}`}>
      <div
        className={`w-stage-surface scene3d-surface${expanded ? " expanded" : ""}`}
        style={{ background: surfaceBg(theme, "shared.surfaces.grouped", localAppearance) }}
        onWheel={(event) => {
          if (compact) return;
          if (!event.ctrlKey && !event.metaKey && !expanded) return;
          event.preventDefault();
          bumpZoom(event.deltaY < 0 ? 0.14 : -0.14);
        }}
      >
        {compact ? (
          onExpand ? (
            <button
              type="button"
              className="w-expand-fab"
              title="Open close-up 3D view"
              onClick={(e) => {
                e.stopPropagation();
                onExpand();
              }}
            >
              <Icon name="expand" size={11} />
            </button>
          ) : null
        ) : (
          <div className="w-stage-corner">
            {scrub?.kind === "scene3dTransition" ? (
              <span className="w-frame-badge">
                {scrub.from} → {scrub.to} · {Math.round(scrub.t * 100)}%
              </span>
            ) : scrub?.kind === "scene3dAction" ? (
              <span className="w-frame-badge">
                {scrub.action} · {Math.round(scrub.t * 100)}%
              </span>
            ) : null}
            <span className="w-zoom-pill">
              <button type="button" title="Zoom out" onClick={() => bumpZoom(-0.2)}>−</button>
              <button type="button" title="Reset close-up zoom" onClick={() => setZoom(expanded ? 1.55 : 1.38)}>
                {zoom.toFixed(1)}×
              </button>
              <button type="button" title="Zoom in closer" onClick={() => bumpZoom(0.2)}>+</button>
            </span>
            <button
              type="button"
              className="w-pill-btn"
              title="Toggle Light / Dark"
              onClick={() => setLocalAppearance((p) => (p === "light" ? "dark" : "light"))}
            >
              <Icon name={localAppearance === "light" ? "sun" : "moon"} size={11} />
            </button>
            {onExpand && !expanded ? (
              <button
                type="button"
                className="w-pill-btn"
                title="Open close-up showcase"
                onClick={onExpand}
              >
                <Icon name="expand" size={11} />
              </button>
            ) : null}
          </div>
        )}
        {lastEvent ? <span className="w-cue-flash"><Icon name="zap" size={10} /> {lastEvent}</span> : null}
        <canvas ref={canvasRef} className="w-scene3d-canvas" />
      </div>
      {!compact && (states.length > 0 || actions.length > 0) ? (
        <div className="w-control-bar">
          <div className="w-pill-row">
            {states.map((st) => (
              <button
                key={st}
                type="button"
                className={`w-state-pill${activeState === st ? " on" : ""}`}
                onClick={() => {
                  setActiveState(st);
                  controllerRef.current?.transition(st);
                }}
              >
                {st}
              </button>
            ))}
            {actions.map((act) => (
              <button
                key={act}
                type="button"
                className="w-state-pill action"
                onClick={() => controllerRef.current?.runAction(act)}
              >
                ▸ {act}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function LiveMiniStage(props: MiniStageProps): ReactElement {
  const { draft } = useStudio();
  const doc = draft?.doc === props.doc.name ? { ...props.doc, raw: draft.raw } : props.doc;
  if (isScene3D(doc)) {
    return (
      <MiniScene3DStage
        doc={doc}
        theme={props.theme}
        appearance={props.appearance}
        initialState={props.state}
        compact={props.compact}
        expanded={props.expanded}
        onExpand={props.onExpand}
        scrub={props.scrub}
        replay={props.replay}
      />
    );
  }
  if (doc.kind === "component") {
    const timelines = isObject(doc.raw.component) && isObject(doc.raw.component.timelines)
      ? Object.keys(doc.raw.component.timelines)
      : [];
    if (props.timeline && timelines.includes(props.timeline)) {
      return (
        <MiniComponentTimelineStage
          doc={doc}
          theme={props.theme}
          appearance={props.appearance}
          timelineName={props.timeline}
          initialState={props.state}
          initialFrame={props.frame}
          props={props.props}
          autoplay={props.autoplay}
          loop={props.loop}
          compact={props.compact}
          playTrigger={props.playTrigger}
          scrub={props.scrub}
          replay={props.replay}
        />
      );
    }
    return (
      <MiniComponentStage
        doc={doc}
        theme={props.theme}
        appearance={props.appearance}
        initialState={props.state}
        props={props.props}
        compact={props.compact}
        playTrigger={props.playTrigger}
        scrub={props.scrub}
        replay={props.replay}
        onUserTriggerTimeline={props.onUserTriggerTimeline}
        onUserSelectState={props.onUserSelectState}
      />
    );
  }
  return (
    <MiniAnimationStage
      doc={doc}
      theme={props.theme}
      appearance={props.appearance}
      timelineName={props.timeline}
      initialFrame={props.frame}
      autoplay={props.autoplay}
      loop={props.loop}
      compact={props.compact}
      scrub={props.scrub}
      replay={props.replay}
    />
  );
}

/* ==========================================================================
   Animated Easing Curve Picker (Real Agimator Easing Math!)
   ========================================================================== */

function easingSvgPath(spec: string, w = 52, h = 34, pad = 4): string {
  try {
    const easing = parseEasing(spec);
    const pts: string[] = [];
    const steps = 40;
    const innerW = w - pad * 2;
    const innerH = h - pad * 2;
    const baseY = h - pad - innerH * 0.12;
    const spanY = innerH * 0.72;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const y = easing.progress(t, 0.76);
      const px = pad + t * innerW;
      const py = baseY - Math.max(-0.25, Math.min(1.32, y)) * spanY;
      pts.push(`${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`);
    }
    return pts.join(" ");
  } catch {
    return `M${pad},${h - pad} L${w - pad},${pad}`;
  }
}

function parseSpringParams(spec: string): { damping: number; response: number } | null {
  const m = /^spring\(\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(spec.trim());
  if (!m) return null;
  const damping = Number(m[1]);
  const response = m[2] !== undefined ? Number(m[2]) : 0.45;
  if (!Number.isFinite(damping) || !Number.isFinite(response)) return null;
  return { damping, response };
}

function formatSliderNum(num: number, step: number): string {
  const decimals = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return decimals === 0 ? String(Math.round(num)) : num.toFixed(decimals);
}

function smartStepForRange(range: number): number {
  if (range <= 0.6) return 0.005;
  if (range <= 5) return 0.01;
  if (range <= 25) return 0.1;
  if (range <= 120) return 0.5;
  return 1;
}

function smartParamBounds(def: number, spec: JsonObject): { min: number; max: number; step: number } {
  const hasMin = typeof spec.min === "number" && Number.isFinite(spec.min);
  const hasMax = typeof spec.max === "number" && Number.isFinite(spec.max);
  const hasStep = typeof spec.step === "number" && Number.isFinite(spec.step) && spec.step > 0;
  let min: number;
  let max: number;
  if (hasMin && hasMax) {
    min = spec.min as number;
    max = spec.max as number;
  } else if (def === 0) {
    min = hasMin ? (spec.min as number) : 0;
    max = hasMax ? (spec.max as number) : 2;
  } else if (Math.abs(def) < 0.5) {
    min = hasMin ? (spec.min as number) : Number(Math.max(0.01, def * 0.2).toFixed(3));
    max = hasMax ? (spec.max as number) : Number(Math.max(def * 3, def + 0.35).toFixed(3));
  } else if (Math.abs(def) < 6) {
    min = hasMin ? (spec.min as number) : Number(Math.max(0.05, def * 0.25).toFixed(2));
    max = hasMax ? (spec.max as number) : Number(Math.max(def * 2.2, def + 0.8).toFixed(2));
  } else {
    min = hasMin ? (spec.min as number) : Math.max(0, Math.round(def * 0.2));
    max = hasMax ? (spec.max as number) : Math.round(def * 2.5);
  }
  const step = hasStep ? (spec.step as number) : smartStepForRange(Math.max(0.01, max - min));
  return { min, max, step };
}

interface LiveEasingTarget {
  id: string;
  label: string;
  badge: "Transition" | "Timeline" | "Action";
  detail: string;
  easing: string;
  startFrame: number;
  endFrame: number;
  duration: number;
  applyToRaw: (raw: JsonObject, nextEasing: string) => void;
  commit: (docName: string, nextEasing: string) => Promise<void>;
  makeScrub: (t: number) => StageScrubSpec;
  makeReplay: (seq: number) => StageReplaySpec;
  timelineName?: string;
  stateName?: string;
}

function numericFrame(val: Json | undefined, fallback: number): number {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  return fallback;
}

function activeMotionKeyIndices(keys: Json[][]): number[] {
  const out: number[] = [];
  for (let i = 0; i < keys.length - 1; i += 1) {
    const ease = keys[i]?.[2];
    if (ease === "hold") continue;
    out.push(i);
  }
  return out;
}

function describeTransitionProps(comp: JsonObject, fromState: string, toState: string): string {
  const states = isObject(comp.states) ? (comp.states as Record<string, JsonObject>) : {};
  const fromOv = isObject(states[fromState]) ? states[fromState]! : {};
  const toOv = isObject(states[toState]) ? states[toState]! : {};
  const keys = Array.from(new Set([...Object.keys(toOv), ...Object.keys(fromOv)]));
  if (keys.length === 0) return "";
  const shown = keys.slice(0, 2).map((k) => {
    const val = toOv[k];
    return typeof val === "number" ? `${k} → ${val}` : k;
  });
  return shown.join(", ") + (keys.length > 2 ? ` +${keys.length - 2}` : "");
}

function findPrimaryVisualPart(comp: JsonObject): { name: string; part: JsonObject } | null {
  const preferred = new Set(["face", "body", "card", "pill", "button", "container", "surface", "frame"]);
  let fallback: { name: string; part: JsonObject } | null = null;
  let preferredHit: { name: string; part: JsonObject } | null = null;
  const walk = (parts: Json | undefined) => {
    if (!isObject(parts)) return;
    for (const [name, value] of Object.entries(parts)) {
      if (!isObject(value)) continue;
      const type = String(value.type ?? "");
      if (type === "rect" || type === "ellipse") {
        const hasGeometry = typeof value.cornerRadius === "number" || typeof value.extrude === "number" || typeof value.height === "number";
        if (preferred.has(name) && !preferredHit) preferredHit = { name, part: value };
        if (!fallback && hasGeometry) fallback = { name, part: value };
      }
      walk(value.children);
    }
  };
  walk(comp.parts);
  return preferredHit ?? fallback;
}

function extractEasingTargets(doc: WorkspaceDocument | undefined): LiveEasingTarget[] {
  if (!doc) return [];
  const targets: LiveEasingTarget[] = [];

  if (doc.kind === "component") {
    const comp = isObject(doc.raw.component) ? doc.raw.component : {};
    const stateNames = isObject(comp.states) ? Object.keys(comp.states) : [];
    const defaultFrom = stateNames.includes("idle") ? "idle" : (stateNames[0] ?? "idle");
    const defaultTo = stateNames.find((s) => s !== defaultFrom) ?? defaultFrom;

    // 1. State transitions
    if (Array.isArray(comp.transitions)) {
      comp.transitions.forEach((entry, index) => {
        if (!isObject(entry)) return;
        const fromLabel = typeof entry.from === "string" ? entry.from : "any";
        const toLabel = typeof entry.to === "string" ? entry.to : "any";
        const fromState = typeof entry.from === "string" && stateNames.includes(entry.from)
          ? entry.from
          : (stateNames.find((s) => s !== entry.to) ?? defaultFrom);
        const toState = typeof entry.to === "string" && stateNames.includes(entry.to)
          ? entry.to
          : (stateNames.find((s) => s !== fromState) ?? defaultTo);
        const currentEase = typeof entry.easing === "string" ? entry.easing : "easeOut";
        const durLabel = typeof entry.duration === "number" ? `${entry.duration}f` : String(entry.duration ?? "15f");
        const propsSummary = describeTransitionProps(comp, fromState, toState);
        targets.push({
          id: `comp_tr_${index}`,
          label: `${fromLabel} → ${toLabel}`,
          badge: "Transition",
          detail: `transitions[${index}].easing${propsSummary ? ` · ${propsSummary}` : ""} · ${durLabel}`,
          easing: currentEase,
          startFrame: 0,
          endFrame: typeof entry.duration === "number" ? entry.duration : 15,
          duration: typeof entry.duration === "number" ? entry.duration : 15,
          stateName: toState,
          applyToRaw(raw, nextEasing) {
            const c = isObject(raw.component) ? raw.component : null;
            const tr = c && Array.isArray(c.transitions) ? c.transitions[index] : null;
            if (isObject(tr)) tr.easing = nextEasing;
          },
          async commit(docName, nextEasing) {
            await run("component.setTransition", { doc: docName, index, easing: nextEasing });
          },
          makeScrub(t) {
            return { kind: "componentTransition", from: fromState, to: toState, t };
          },
          makeReplay(seq) {
            return { kind: "componentTransition", from: fromState, to: toState, seq };
          },
        });
      });
    }

    // 2. Component timelines (pick the clearest eased motion track per timeline, plus secondary distinct eased tracks)
    if (isObject(comp.timelines)) {
      for (const [tlName, rawTl] of Object.entries(comp.timelines)) {
        if (!isObject(rawTl) || !Array.isArray(rawTl.tracks)) continue;
        const duration = numericFrame(rawTl.duration, 60);
        const scored: Array<{ trackIdx: number; track: JsonObject; keyIndices: number[]; explicitEase: boolean; score: number }> = [];
        rawTl.tracks.forEach((tr, trackIdx) => {
          if (!isObject(tr) || !Array.isArray(tr.keys) || tr.keys.length < 2) return;
          const keys = tr.keys as Json[][];
          const keyIndices = activeMotionKeyIndices(keys);
          if (keyIndices.length === 0) return;
          const explicitEase = keyIndices.some((i) => typeof keys[i]?.[2] === "string");
          const field = String(tr.field ?? "");
          const part = String(tr.part ?? "");
          let score = 0;
          if (explicitEase) score += 10;
          if (/translate|scale|rotate|tilt/i.test(field)) score += 5;
          if (/face|body|card|heatBar/i.test(part)) score += 3;
          if (keyIndices.length <= 8) score += 2;
          scored.push({ trackIdx, track: tr, keyIndices, explicitEase, score });
        });
        scored.sort((a, b) => b.score - a.score);
        for (const picked of scored.slice(0, 2)) {
          // Only include a second track if it explicitly declares an easing
          if (picked !== scored[0] && !picked.explicitEase) continue;
          const { trackIdx, track, keyIndices } = picked;
          const keys = track.keys as Json[][];
          const firstIdx = keyIndices[0]!;
          const lastIdx = keyIndices[keyIndices.length - 1]!;
          const firstKey = keys[firstIdx]!;
          const endKey = keys[Math.min(keys.length - 1, lastIdx + 1)]!;
          const currentEase = typeof firstKey[2] === "string" ? firstKey[2] : "linear";
          const startFrame = numericFrame(firstKey[0], 0);
          const endFrame = Math.max(startFrame + 1, numericFrame(endKey[0], duration));
          const part = String(track.part ?? "part");
          const field = String(track.field ?? "field");
          const spanText = keyIndices.length === 1
            ? `key ${firstIdx} (${startFrame}→${endFrame}f)`
            : `${keyIndices.length} keys (${startFrame}→${endFrame}f)`;
          targets.push({
            id: `comp_tl_${tlName}_${trackIdx}`,
            label: `${tlName} · ${part}.${field}`,
            badge: "Timeline",
            detail: `timelines.${tlName} · ${part}.${field} · ${spanText}`,
            easing: currentEase,
            startFrame,
            endFrame,
            duration,
            timelineName: tlName,
            applyToRaw(raw, nextEasing) {
              const c = isObject(raw.component) ? raw.component : null;
              const tl = c && isObject(c.timelines) ? (c.timelines as Record<string, JsonObject>)[tlName] : null;
              const tr = tl && Array.isArray(tl.tracks) ? tl.tracks[trackIdx] : null;
              if (!isObject(tr) || !Array.isArray(tr.keys)) return;
              const list = tr.keys as Json[][];
              for (const kIdx of keyIndices) {
                const k = list[kIdx];
                if (Array.isArray(k)) list[kIdx] = [k[0]!, k[1]!, nextEasing];
              }
            },
            async commit(docName, nextEasing) {
              const fresh = current().documents[docName];
              const freshComp = fresh && isObject(fresh.raw.component) ? fresh.raw.component : null;
              const freshTl = freshComp && isObject(freshComp.timelines) ? (freshComp.timelines as Record<string, JsonObject>)[tlName] : null;
              const freshTr = freshTl && Array.isArray(freshTl.tracks) ? freshTl.tracks[trackIdx] : null;
              if (!isObject(freshTr) || !Array.isArray(freshTr.keys)) return;
              const updatedKeys = (freshTr.keys as Json[][]).map((k, i) =>
                keyIndices.includes(i) ? [k[0]!, k[1]!, nextEasing] : [...k],
              );
              await run("component.setTrack", { doc: docName, timeline: tlName, track: trackIdx, keys: updatedKeys as unknown as Json });
            },
            makeScrub(t) {
              return {
                kind: "componentTimeline",
                timeline: tlName,
                frame: startFrame + Math.max(0, Math.min(1, t)) * (endFrame - startFrame),
                duration,
              };
            },
            makeReplay(seq) {
              return { kind: "componentTimeline", timeline: tlName, seq };
            },
          });
        }
      }
    }
    return targets;
  }

  // 3D Scenes
  if (isScene3D(doc)) {
    const scene = doc.raw.scene3d as JsonObject;
    const timelines = isObject(doc.raw.timelines) ? (doc.raw.timelines as Record<string, JsonObject>) : {};
    const stateNames = isObject(scene.states) ? Object.keys(scene.states) : [];
    const initialState = typeof scene.initialState === "string" && stateNames.includes(scene.initialState) ? scene.initialState : (stateNames[0] ?? "front");
    const secondState = stateNames.find((s) => s !== initialState) ?? initialState;
    const seenTimelines = new Set<string>();

    if (Array.isArray(scene.transitions)) {
      scene.transitions.forEach((tr, idx) => {
        if (!isObject(tr) || typeof tr.timeline !== "string") return;
        const tlName = tr.timeline;
        if (seenTimelines.has(tlName)) return;
        const tl = timelines[tlName];
        if (!isObject(tl) || !Array.isArray(tl.tracks)) return;
        const fromRaw = typeof tr.from === "string" ? tr.from : "*";
        const toRaw = typeof tr.to === "string" ? tr.to : "*";
        const fromState = fromRaw !== "*" && stateNames.includes(fromRaw) ? fromRaw : initialState;
        const toState = toRaw !== "*" && stateNames.includes(toRaw) ? toRaw : (stateNames.find((s) => s !== fromState) ?? secondState);
        const targetPropName = typeof tr.target === "string" ? tr.target : "transition";
        const duration = numericFrame(tl.duration, 33);
        const tracks = tl.tracks as JsonObject[];
        // Prefer the transition target track or first track with active motion keys
        let pickedIdx = tracks.findIndex((t) => isObject(t) && t.target === targetPropName && Array.isArray(t.keys) && activeMotionKeyIndices(t.keys as Json[][]).length > 0);
        if (pickedIdx < 0) pickedIdx = tracks.findIndex((t) => isObject(t) && Array.isArray(t.keys) && activeMotionKeyIndices(t.keys as Json[][]).length > 0);
        if (pickedIdx < 0) return;
        seenTimelines.add(tlName);
        const track = tracks[pickedIdx]!;
        const keys = track.keys as Json[][];
        const keyIndices = activeMotionKeyIndices(keys);
        const firstIdx = keyIndices[0]!;
        const startFrame = numericFrame(keys[firstIdx]?.[0], 0);
        const endFrame = numericFrame(keys[Math.min(keys.length - 1, firstIdx + 1)]?.[0], duration);
        const currentEase = typeof keys[firstIdx]?.[2] === "string" ? (keys[firstIdx]![2] as string) : "easeOut";
        const targetLabel = `${String(track.target ?? "target")}.${String(track.prop ?? "prop")}`;
        targets.push({
          id: `s3d_tr_${idx}_${tlName}`,
          label: `${fromRaw} → ${toRaw} (${tlName})`,
          badge: "Transition",
          detail: `timelines.${tlName} · ${targetLabel} · key ${firstIdx} (${startFrame}→${endFrame}f)`,
          easing: currentEase,
          startFrame,
          endFrame,
          duration,
          timelineName: tlName,
          applyToRaw(raw, nextEasing) {
            const rawTl = isObject(raw.timelines) ? (raw.timelines as Record<string, JsonObject>)[tlName] : null;
            const rawTr = rawTl && Array.isArray(rawTl.tracks) ? rawTl.tracks[pickedIdx] : null;
            if (!isObject(rawTr) || !Array.isArray(rawTr.keys)) return;
            const k = (rawTr.keys as Json[][])[firstIdx];
            if (Array.isArray(k)) (rawTr.keys as Json[][])[firstIdx] = [k[0]!, k[1]!, nextEasing];
          },
          async commit(docName, nextEasing) {
            await run("key.setEase", { doc: docName, timeline: tlName, track: pickedIdx, key: firstIdx, easing: nextEasing });
          },
          makeScrub(t) {
            return { kind: "scene3dTransition", from: fromState, to: toState, timeline: tlName, target: targetPropName, t };
          },
          makeReplay(seq) {
            return { kind: "scene3dTransition", from: fromState, to: toState, seq };
          },
        });
      });
    }

    if (isObject(scene.actions)) {
      for (const [actName, act] of Object.entries(scene.actions)) {
        if (!isObject(act) || typeof act.timeline !== "string") continue;
        const tlName = act.timeline;
        const tl = timelines[tlName];
        if (!isObject(tl) || !Array.isArray(tl.tracks)) continue;
        const duration = numericFrame(tl.duration, 38);
        const tracks = tl.tracks as JsonObject[];
        const pickedIdx = tracks.findIndex((t) => isObject(t) && Array.isArray(t.keys) && activeMotionKeyIndices(t.keys as Json[][]).length > 0);
        if (pickedIdx < 0) continue;
        const track = tracks[pickedIdx]!;
        const keys = track.keys as Json[][];
        const keyIndices = activeMotionKeyIndices(keys);
        const firstIdx = keyIndices[0]!;
        const startFrame = numericFrame(keys[firstIdx]?.[0], 0);
        const endFrame = numericFrame(keys[Math.min(keys.length - 1, firstIdx + 1)]?.[0], duration);
        const currentEase = typeof keys[firstIdx]?.[2] === "string" ? (keys[firstIdx]![2] as string) : "easeInOut";
        targets.push({
          id: `s3d_act_${actName}`,
          label: `▸ ${actName}`,
          badge: "Action",
          detail: `timelines.${tlName} · ${String(track.target ?? "target")}.${String(track.prop ?? "prop")} · key ${firstIdx} (${startFrame}→${endFrame}f)`,
          easing: currentEase,
          startFrame,
          endFrame,
          duration,
          timelineName: tlName,
          applyToRaw(raw, nextEasing) {
            const rawTl = isObject(raw.timelines) ? (raw.timelines as Record<string, JsonObject>)[tlName] : null;
            const rawTr = rawTl && Array.isArray(rawTl.tracks) ? rawTl.tracks[pickedIdx] : null;
            if (!isObject(rawTr) || !Array.isArray(rawTr.keys)) return;
            const k = (rawTr.keys as Json[][])[firstIdx];
            if (Array.isArray(k)) (rawTr.keys as Json[][])[firstIdx] = [k[0]!, k[1]!, nextEasing];
          },
          async commit(docName, nextEasing) {
            await run("key.setEase", { doc: docName, timeline: tlName, track: pickedIdx, key: firstIdx, easing: nextEasing });
          },
          makeScrub(t) {
            return { kind: "scene3dAction", action: actName, t };
          },
          makeReplay(seq) {
            return { kind: "scene3dAction", action: actName, seq };
          },
        });
      }
    }
    return targets;
  }

  // 2D Animations
  const timelines = isObject(doc.raw.timelines) ? (doc.raw.timelines as Record<string, JsonObject>) : {};
  for (const [tlName, tl] of Object.entries(timelines)) {
    if (!isObject(tl) || !Array.isArray(tl.tracks)) continue;
    const duration = numericFrame(tl.duration, 60);
    (tl.tracks as JsonObject[]).forEach((track, trackIdx) => {
      if (!isObject(track) || !Array.isArray(track.keys) || track.keys.length < 2) return;
      const keys = track.keys as Json[][];
      const keyIndices = activeMotionKeyIndices(keys);
      if (keyIndices.length === 0) return;
      const firstIdx = keyIndices[0]!;
      const startFrame = numericFrame(keys[firstIdx]?.[0], 0);
      const endFrame = numericFrame(keys[Math.min(keys.length - 1, firstIdx + 1)]?.[0], duration);
      const currentEase = typeof keys[firstIdx]?.[2] === "string" ? (keys[firstIdx]![2] as string) : "easeOut";
      const targetName = String(track.target ?? "target");
      const propName = String(track.prop ?? "prop");
      targets.push({
        id: `anim_${tlName}_${trackIdx}`,
        label: `${tlName} · ${targetName}.${propName}`,
        badge: "Timeline",
        detail: `timelines.${tlName} · ${targetName}.${propName} · key ${firstIdx} (${startFrame}→${endFrame}f)`,
        easing: currentEase,
        startFrame,
        endFrame,
        duration,
        timelineName: tlName,
        applyToRaw(raw, nextEasing) {
          const rawTl = isObject(raw.timelines) ? (raw.timelines as Record<string, JsonObject>)[tlName] : null;
          const rawTr = rawTl && Array.isArray(rawTl.tracks) ? rawTl.tracks[trackIdx] : null;
          if (!isObject(rawTr) || !Array.isArray(rawTr.keys)) return;
          const k = (rawTr.keys as Json[][])[firstIdx];
          if (Array.isArray(k)) (rawTr.keys as Json[][])[firstIdx] = [k[0]!, k[1]!, nextEasing];
        },
        async commit(docName, nextEasing) {
          await run("key.setEase", { doc: docName, timeline: tlName, track: trackIdx, key: firstIdx, easing: nextEasing });
        },
        makeScrub(t) {
          return {
            kind: "animationTimeline",
            timeline: tlName,
            frame: startFrame + Math.max(0, Math.min(1, t)) * Math.max(1, endFrame - startFrame),
          };
        },
        makeReplay(seq) {
          return { kind: "animationTimeline", timeline: tlName, seq };
        },
      });
    });
  }
  return targets.slice(0, 10);
}

function describeControlBinding(ctrl: TweakControl): string | null {
  if (ctrl.targetLabel) return ctrl.targetLabel;
  if (ctrl.param) return `params.${ctrl.param}`;
  if (!ctrl.command) return null;
  const a = ctrl.args ?? {};
  if (ctrl.command === "component.setPart" && typeof a.part === "string" && typeof a.field === "string") {
    return `parts.${a.part}.${a.field}`;
  }
  if (ctrl.command === "component.setLook" && typeof a.part === "string" && typeof a.field === "string") {
    return `${typeof a.state === "string" ? `states.${a.state}.` : ""}${a.part}.${a.field}`;
  }
  if (ctrl.command === "component.setTransition") {
    return `transitions[${String(a.index ?? 0)}].easing`;
  }
  if (ctrl.command === "key.setEase") {
    return `timelines.${String(a.timeline ?? "main")} · track ${String(a.track ?? 0)} key ${String(a.key ?? 0)}`;
  }
  return ctrl.command;
}

function evaluateEasingProgress(spec: string, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const sp = parseSpringParams(spec);
  const durationSec = sp ? Math.max(0.32, Math.min(1.3, sp.response * 1.8)) : 0.76;
  try {
    return parseEasing(spec).progress(clamped, durationSec);
  } catch {
    return clamped;
  }
}

function EasingCurvePicker({
  value,
  options,
  scrubHint,
  onPreview,
  onSelect,
  onScrub,
  onReplay,
}: {
  value: string;
  options?: string[];
  scrubHint?: string;
  onPreview?: (next: string) => void;
  onSelect: (next: string) => void;
  onScrub?: (t: number | null) => void;
  onReplay?: () => void;
}): ReactElement {
  const list = options && options.length > 0 ? options : DEFAULT_EASINGS;
  const [hoverSpec, setHoverSpec] = useState<string | null>(null);
  const activeSpec = hoverSpec ?? (value || list[0]!);
  const parsedSpring = parseSpringParams(value);
  const [springDamping, setSpringDamping] = useState(parsedSpring?.damping ?? 0.82);
  const [springResponse, setSpringResponse] = useState(parsedSpring?.response ?? 0.42);
  const [playT, setPlayT] = useState(1);
  const [scrubT, setScrubT] = useState<number | null>(null);
  const [draggingScrub, setDraggingScrub] = useState(false);
  const [pulseKey, setPulseKey] = useState(0);
  const scrubBoxRef = useRef<HTMLDivElement>(null);
  const dragMovedRef = useRef(false);
  const dragStartXRef = useRef(0);

  useEffect(() => {
    const sp = parseSpringParams(value);
    if (sp) {
      setSpringDamping(sp.damping);
      setSpringResponse(sp.response);
    }
  }, [value]);

  useEffect(() => {
    if (scrubT !== null) return;
    let raf = 0;
    const sp = parseSpringParams(activeSpec);
    const durationMs = sp ? Math.round(Math.max(420, Math.min(1300, sp.response * 1800))) : 760;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      setPlayT(t);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [activeSpec, pulseKey, scrubT]);

  const currentT = scrubT !== null ? scrubT : playT;
  const ballPos = evaluateEasingProgress(activeSpec, currentT);

  // SVG playhead coordinates matching easingSvgPath(activeSpec, 88, 46, 6)
  const svgX = 6 + currentT * (88 - 12);
  const svgY = (46 - 6 - (46 - 12) * 0.12) - Math.max(-0.25, Math.min(1.32, ballPos)) * ((46 - 12) * 0.72);

  const computeScrubFromClientX = (clientX: number): number => {
    const box = scrubBoxRef.current;
    if (!box) return 0;
    const rect = box.getBoundingClientRect();
    const pad = 10;
    return Math.max(0, Math.min(1, (clientX - rect.left - pad) / Math.max(1, rect.width - pad * 2)));
  };

  const triggerReplay = () => {
    setScrubT(null);
    onScrub?.(null);
    setPulseKey((k) => k + 1);
    onReplay?.();
  };

  const formatSpring = (damping: number, response: number) => `spring(${Number(damping.toFixed(2))}, ${Number(response.toFixed(2))})`;

  const previewSpring = (damping: number, response: number) => {
    const d = Number(damping.toFixed(2));
    const r = Number(response.toFixed(2));
    setSpringDamping(d);
    setSpringResponse(r);
    const spec = formatSpring(d, r);
    if (scrubT !== null) onScrub?.(scrubT);
    if (onPreview) onPreview(spec);
    else onSelect(spec);
  };

  const commitSpring = (damping: number, response: number) => {
    const spec = formatSpring(damping, response);
    setScrubT(null);
    onScrub?.(null);
    setPulseKey((k) => k + 1);
    onSelect(spec);
  };

  return (
    <div className="w-easing-picker">
      <div
        ref={scrubBoxRef}
        className={`w-easing-preview-box${draggingScrub || scrubT !== null ? " scrubbing" : ""}`}
        title="Drag left/right to scrub animation progress visually, or click Replay"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          e.preventDefault();
          dragMovedRef.current = false;
          dragStartXRef.current = e.clientX;
          setDraggingScrub(true);
          (e.currentTarget as HTMLDivElement).setPointerCapture?.(e.pointerId);
          const t = computeScrubFromClientX(e.clientX);
          setScrubT(t);
          onScrub?.(t);
        }}
        onPointerMove={(e) => {
          if (!draggingScrub) return;
          if (Math.abs(e.clientX - dragStartXRef.current) > 3) dragMovedRef.current = true;
          const t = computeScrubFromClientX(e.clientX);
          setScrubT(t);
          onScrub?.(t);
        }}
        onPointerUp={(e) => {
          if (!draggingScrub) return;
          setDraggingScrub(false);
          (e.currentTarget as HTMLDivElement).releasePointerCapture?.(e.pointerId);
          if (!dragMovedRef.current) {
            triggerReplay();
          }
        }}
        onPointerCancel={() => setDraggingScrub(false)}
      >
        <svg viewBox="0 0 88 46" className="w-easing-hero-svg" aria-hidden="true">
          <line x1="6" y1="36" x2="82" y2="36" className="w-easing-axis" />
          <line x1="6" y1="11" x2="82" y2="11" className="w-easing-axis dashed" />
          <path d={easingSvgPath(activeSpec, 88, 46, 6)} className="w-easing-path" />
          <line x1={svgX} y1="6" x2={svgX} y2="40" className="w-easing-playhead" />
          <circle cx={svgX} cy={svgY} r="3.4" className="w-easing-dot" />
        </svg>
        <div className="w-easing-track-col">
          <div className="w-easing-track-head">
            <span className="w-easing-track-label">
              {scrubT !== null
                ? `${Math.round(scrubT * 100)}% → ${Math.round(ballPos * 100)}%${scrubHint ? ` · ${scrubHint}` : ""}`
                : activeSpec}
            </span>
            <button
              type="button"
              className="w-easing-replay-btn"
              onClick={(e) => {
                e.stopPropagation();
                triggerReplay();
              }}
            >
              <Icon name="play" size={9} /> Replay
            </button>
          </div>
          <div className="w-easing-rail">
            <span className="w-easing-rail-fill" style={{ width: `${Math.max(0, Math.min(100, currentT * 100))}%` }} />
            <span
              className="w-easing-ball"
              style={{ left: `${Math.max(4, Math.min(96, 6 + ballPos * 88))}%` }}
            />
          </div>
          <div className="w-easing-scrub-hint">
            {scrubT !== null ? "Scrubbing live · drag curve or click Replay" : "Drag bar to scrub visually · click Replay"}
          </div>
        </div>
      </div>

      <div className="w-easing-grid">
        {list.map((spec) => {
          const active = value === spec;
          return (
            <button
              key={spec}
              type="button"
              className={`w-easing-card${active ? " on" : ""}`}
              onMouseEnter={() => {
                setHoverSpec(spec);
                if (scrubT === null) setPulseKey((k) => k + 1);
              }}
              onMouseLeave={() => setHoverSpec(null)}
              onClick={() => {
                setHoverSpec(null);
                setScrubT(null);
                onScrub?.(null);
                setPulseKey((k) => k + 1);
                onSelect(spec);
              }}
            >
              <svg viewBox="0 0 52 34" className="w-easing-svg" aria-hidden="true">
                <line x1="4" y1="28" x2="48" y2="28" className="w-easing-axis" />
                <line x1="4" y1="8" x2="48" y2="8" className="w-easing-axis dashed" />
                <path d={easingSvgPath(spec)} className="w-easing-path" />
              </svg>
              <span className="w-easing-name">{spec}</span>
            </button>
          );
        })}
      </div>

      {/* Precision Spring Physics Fine-Tuning */}
      <div className="w-spring-fine">
        <div className="w-spring-fine-row">
          <span className="w-spring-fine-label">Bounce (damping)</span>
          <input
            className="w-slider"
            type="range"
            min={0.2}
            max={1.15}
            step={0.01}
            value={springDamping}
            style={{ "--pct": `${((springDamping - 0.2) / 0.95) * 100}%` } as CSSProperties}
            onChange={(e) => previewSpring(Number(e.target.value), springResponse)}
            onPointerUp={(e) => commitSpring(Number((e.target as HTMLInputElement).value), springResponse)}
          />
          <span className="w-tweak-val">{springDamping.toFixed(2)}</span>
        </div>
        <div className="w-spring-fine-row">
          <span className="w-spring-fine-label">Speed (response)</span>
          <input
            className="w-slider"
            type="range"
            min={0.12}
            max={1.2}
            step={0.01}
            value={springResponse}
            style={{ "--pct": `${((springResponse - 0.12) / 1.08) * 100}%` } as CSSProperties}
            onChange={(e) => previewSpring(springDamping, Number(e.target.value))}
            onPointerUp={(e) => commitSpring(springDamping, Number((e.target as HTMLInputElement).value))}
          />
          <span className="w-tweak-val">{springResponse.toFixed(2)}s</span>
        </div>
      </div>
    </div>
  );
}

function CloseUpModal({
  title,
  subtitle,
  doc,
  theme,
  appearance,
  state,
  timeline,
  frame,
  props,
  onClose,
}: {
  title: string;
  subtitle?: string;
  doc: WorkspaceDocument;
  theme: Theme | null;
  appearance: Appearance;
  state?: string | null;
  timeline?: string;
  frame?: number;
  props?: Record<string, Json>;
  onClose: () => void;
}): ReactElement {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="w-closeup-scrim" onClick={onClose}>
      <div className="w-closeup-modal" onClick={(e) => e.stopPropagation()}>
        <div className="w-closeup-head">
          <div className="w-closeup-titles">
            <b>{title}</b>
            {subtitle ? <span className="muted">{subtitle}</span> : null}
          </div>
          <div className="w-closeup-actions">
            <button
              type="button"
              className="w-btn primary"
              onClick={() => {
                onClose();
                focusInStudio(doc.name, { state: state ?? null, timeline, appearance });
              }}
            >
              <Icon name="external" size={11} /> Open on Canvas
            </button>
            <button type="button" className="dock-head-btn" title="Close (Esc)" onClick={onClose}>
              <Icon name="close" size={14} />
            </button>
          </div>
        </div>
        <div className="w-closeup-body">
          <LiveMiniStage
            doc={doc}
            theme={theme}
            appearance={appearance}
            state={state}
            timeline={timeline}
            frame={frame}
            props={props}
            autoplay={doc.kind === "animation"}
            loop
            expanded
          />
        </div>
      </div>
    </div>,
    window.document.body,
  );
}

/* ==========================================================================
   Widget 1: Preview Card
   ========================================================================== */

function WidgetDismissButton({ onDismiss }: { onDismiss?: () => void }): ReactElement | null {
  if (!onDismiss) return null;
  return (
    <button
      type="button"
      className="w-icon-btn w-dismiss-btn"
      title="Dismiss widget"
      aria-label="Dismiss widget"
      onClick={onDismiss}
    >
      <Icon name="close" size={12} />
    </button>
  );
}

function PreviewWidgetCard({ widget, onDismiss }: { widget: PreviewWidget; onDismiss?: () => void }): ReactElement {
  const { documents, theme, appearance } = useStudio();
  const [closeUp, setCloseUp] = useState(false);
  const doc = documents[widget.doc];
  const is3d = isScene3D(doc);

  // Filter out widget actions that just duplicate states/actions already interactive on the preview stage
  const stageTriggers = useMemo(() => {
    const names = new Set<string>();
    if (!doc) return names;
    if (isObject(doc.raw.scene3d)) {
      const s = doc.raw.scene3d as JsonObject;
      if (isObject(s.states)) Object.keys(s.states).forEach((k) => names.add(k.toLowerCase()));
      if (isObject(s.actions)) Object.keys(s.actions).forEach((k) => names.add(k.toLowerCase()));
    } else if (doc.kind === "component" && isObject(doc.raw.component)) {
      const c = doc.raw.component as JsonObject;
      if (isObject(c.states)) Object.keys(c.states).forEach((k) => names.add(k.toLowerCase()));
      if (isObject(c.timelines)) Object.keys(c.timelines).forEach((k) => names.add(k.toLowerCase()));
    }
    return names;
  }, [doc]);

  const extraActions = useMemo(() => {
    return (widget.actions ?? [])
      .filter((act) => {
        if (act.state && stageTriggers.has(act.state.toLowerCase()) && !act.prompt && !act.command && !act.steps) return false;
        const words = act.label.toLowerCase().split(/\s+/);
        if (words.some((w) => stageTriggers.has(w)) && !act.command && !act.steps) return false;
        return true;
      })
      .slice(0, 2);
  }, [widget.actions, stageTriggers]);

  return (
    <div className="w-card">
      <div className="w-head">
        <div className="w-head-text">
          <div className="w-title-line">
            <b>{widget.title ?? widget.doc}</b>
          </div>
          {widget.subtitle ? <span className="w-sub">{widget.subtitle}</span> : null}
        </div>
        <div className="w-head-actions">
          {doc && !is3d ? (
            <button type="button" className="w-icon-btn" title="Expand preview" onClick={() => setCloseUp(true)}>
              <Icon name="expand" size={12} />
            </button>
          ) : null}
          <WidgetDismissButton onDismiss={onDismiss} />
        </div>
      </div>

      {doc ? (
        <LiveMiniStage
          doc={doc}
          theme={theme}
          appearance={widget.appearance ?? appearance}
          state={widget.state}
          timeline={widget.timeline}
          action={widget.action}
          frame={widget.frame}
          props={widget.props}
          autoplay={widget.autoplay ?? doc.kind === "animation"}
          loop={widget.loop ?? true}
          onExpand={() => setCloseUp(true)}
        />
      ) : (
        <div className="w-missing">Document <code>{widget.doc}</code> isn't in the workspace.</div>
      )}

      {closeUp && doc ? (
        <CloseUpModal
          title={widget.title ?? doc.name}
          subtitle={widget.subtitle ?? "Drag to orbit · use +/− to zoom closer"}
          doc={doc}
          theme={theme}
          appearance={widget.appearance ?? appearance}
          state={widget.state}
          timeline={widget.timeline}
          frame={widget.frame}
          props={widget.props}
          onClose={() => setCloseUp(false)}
        />
      ) : null}

      {widget.highlights && widget.highlights.length > 0 ? (
        <ul className="w-highlights">
          {widget.highlights.map((line, i) => (
            <li key={i}><span className="w-bullet" /><span>{line}</span></li>
          ))}
        </ul>
      ) : null}

      <div className="w-footer">
        {doc ? (
          <button
            type="button"
            className="w-btn primary"
            onClick={() => focusInStudio(doc.name, { state: widget.state, timeline: widget.timeline })}
          >
            <Icon name="external" size={11} /> Inspect
          </button>
        ) : null}
        {extraActions.map((act, idx) => (
          <button
            key={idx}
            type="button"
            className="w-btn"
            onClick={() => void triggerWidgetAction(act)}
          >
            {act.label}
          </button>
        ))}
        {doc ? (
          <div className="w-footer-util">
            <button
              type="button"
              className="w-btn quiet"
              title={`Export ${doc.name}.agim`}
              onClick={() => void exportDocument("agim", { doc: doc.name })}
            >
              <Icon name="download" size={11} /> .agim
            </button>
            <button
              type="button"
              className="w-btn quiet"
              title="Send live document to iOS/Android preview device"
              onClick={() => void sendToDevice(doc.name)}
            >
              <Icon name="phone" size={11} /> Device
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ==========================================================================
   Widget 2: Suggestions Card
   ========================================================================== */

function SuggestionsWidgetCard({ widget, onDismiss }: { widget: SuggestionsWidget; onDismiss?: () => void }): ReactElement {
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});

  const onPick = async (item: SuggestionItem, key: string) => {
    const isInstant = Boolean(item.command || (item.steps && item.steps.length > 0));
    if (isInstant) {
      const ok = await triggerWidgetAction({
        label: item.label,
        command: item.command,
        args: item.args,
        steps: item.steps,
        doc: item.doc ?? widget.doc,
      });
      if (ok) setAppliedIds((prev) => ({ ...prev, [key]: true }));
      return;
    }
    const prompt = item.prompt ?? item.label;
    if (item.doc ?? widget.doc) focusInStudio(item.doc ?? widget.doc!);
    askAgent(prompt, true);
  };

  return (
    <div className="w-card">
      <div className="w-head">
        <div className="w-head-text">
          <div className="w-title-line">
            <b>{widget.title ?? "Suggestions"}</b>
          </div>
          {widget.subtitle ? <span className="w-sub">{widget.subtitle}</span> : null}
        </div>
        <WidgetDismissButton onDismiss={onDismiss} />
      </div>

      <div className="w-suggestions-list">
        {widget.items.map((item, idx) => {
          const key = item.id ?? `${idx}-${item.label}`;
          const applied = Boolean(appliedIds[key]);
          return (
            <button
              key={key}
              type="button"
              className={`w-suggestion-row${applied ? " applied" : ""}`}
              onClick={() => void onPick(item, key)}
            >
              <span className="w-suggestion-copy">
                <span className="w-suggestion-title">{item.label}</span>
                {item.description ? <span className="w-suggestion-desc">{item.description}</span> : null}
              </span>
              <span className="w-suggestion-arrow">
                <Icon name={applied ? "check" : "chevronRight"} size={12} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ==========================================================================
   Widget 3: Interactive Feel / Parameter Tweak Card
   ========================================================================== */

function TweakWidgetCard({ widget, onDismiss }: { widget: TweakWidget; onDismiss?: () => void }): ReactElement {
  const { documents, draft, theme, appearance } = useStudio();
  const baseDoc = documents[widget.doc];
  const doc = baseDoc && draft?.doc === widget.doc ? { ...baseDoc, raw: draft.raw } : baseDoc;
  const [values, setValues] = useState<Record<string, number | string>>(() =>
    Object.fromEntries(widget.controls.map((c) => [c.id, c.value])),
  );
  const [dirty, setDirty] = useState(false);
  const [scrubSpec, setScrubSpec] = useState<StageScrubSpec | null>(null);
  const [replaySpec, setReplaySpec] = useState<StageReplaySpec | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const liveTargets = useMemo(() => extractEasingTargets(doc), [doc]);
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const activeTarget = useMemo(
    () => liveTargets.find((t) => t.id === selectedTargetId) ?? liveTargets[0] ?? null,
    [liveTargets, selectedTargetId],
  );

  useEffect(() => {
    if (!savedNotice) return;
    const t = window.setTimeout(() => setSavedNotice(null), 1500);
    return () => window.clearTimeout(t);
  }, [savedNotice]);

  const previewControlDraft = (ctrl: TweakControl, nextVal: number | string) => {
    if (!baseDoc) return;
    if (ctrl.command === "component.setPart" && ctrl.args && typeof ctrl.args.part === "string" && typeof ctrl.args.field === "string") {
      const cloned = JSON.parse(JSON.stringify(baseDoc.raw)) as JsonObject;
      const comp = isObject(cloned.component) ? cloned.component : null;
      const hit = comp ? findPart(comp, ctrl.args.part) : undefined;
      if (hit) {
        hit.part[ctrl.args.field] = nextVal;
        update({ draft: { doc: widget.doc, raw: cloned } });
      }
      return;
    }
    if (ctrl.command === "component.setTransition" && ctrl.args && typeof ctrl.args.index === "number") {
      const cloned = JSON.parse(JSON.stringify(baseDoc.raw)) as JsonObject;
      const comp = isObject(cloned.component) ? cloned.component : null;
      const tr = comp && Array.isArray(comp.transitions) ? comp.transitions[ctrl.args.index] : null;
      if (isObject(tr)) {
        tr[ctrl.valueArg ?? "easing"] = nextVal;
        update({ draft: { doc: widget.doc, raw: cloned } });
      }
      return;
    }
    if (ctrl.command === "key.setEase" && ctrl.args && typeof ctrl.args.timeline === "string") {
      const cloned = JSON.parse(JSON.stringify(baseDoc.raw)) as JsonObject;
      const tl = isObject(cloned.timelines) ? (cloned.timelines as Record<string, JsonObject>)[ctrl.args.timeline] : null;
      const tr = tl && Array.isArray(tl.tracks) ? tl.tracks[Number(ctrl.args.track ?? 0)] : null;
      const kIdx = Number(ctrl.args.key ?? 0);
      if (isObject(tr) && Array.isArray(tr.keys) && Array.isArray(tr.keys[kIdx])) {
        const k = tr.keys[kIdx] as Json[];
        tr.keys[kIdx] = [k[0]!, k[1]!, nextVal];
        update({ draft: { doc: widget.doc, raw: cloned } });
      }
    }
  };

  const commitControl = async (ctrl: TweakControl, nextVal: number | string) => {
    setValues((prev) => ({ ...prev, [ctrl.id]: nextVal }));
    setDirty(true);
    if (ctrl.param && typeof nextVal === "number") {
      setParamOverride(widget.doc, ctrl.param, nextVal);
    }
    if (ctrl.command) {
      const valueKey = ctrl.valueArg ?? "value";
      const ok = await run(ctrl.command, { doc: widget.doc, ...(ctrl.args ?? {}), [valueKey]: nextVal });
      if (ok) setSavedNotice(describeControlBinding(ctrl) ?? ctrl.label);
    }
  };

  const previewTargetEasing = (target: LiveEasingTarget, nextEasing: string) => {
    if (!baseDoc) return;
    setDirty(true);
    const cloned = JSON.parse(JSON.stringify(baseDoc.raw)) as JsonObject;
    target.applyToRaw(cloned, nextEasing);
    update({ draft: { doc: widget.doc, raw: cloned } });
  };

  const commitTargetEasing = async (target: LiveEasingTarget, nextEasing: string) => {
    setDirty(true);
    setScrubSpec(null);
    await target.commit(widget.doc, nextEasing);
    setSavedNotice(target.label);
    setReplaySpec((prev) => target.makeReplay((prev?.seq ?? 0) + 1));
  };

  const matchTargetForControl = (ctrl: TweakControl): LiveEasingTarget | null => {
    if (!ctrl.command) return null;
    if (ctrl.command === "component.setTransition" && typeof ctrl.args?.index === "number") {
      return liveTargets.find((t) => t.id === `comp_tr_${ctrl.args!.index}`) ?? null;
    }
    if (ctrl.command === "key.setEase" && typeof ctrl.args?.timeline === "string") {
      return liveTargets.find((t) => t.timelineName === ctrl.args!.timeline) ?? null;
    }
    return null;
  };

  const resetAll = () => {
    setValues(Object.fromEntries(widget.controls.map((c) => [c.id, c.value])));
    resetParamOverrides(widget.doc);
    setScrubSpec(null);
    update({ draft: null });
    setDirty(false);
    toast("Reset tweak values");
  };

  const sendTweaksToAgent = () => {
    const parts = widget.controls.map((c) => {
      if (c.kind === "easing" && activeTarget && (!c.command || c.id === "live_easing_tuner")) {
        return `${activeTarget.detail}=${activeTarget.easing}`;
      }
      return `${c.label}=${String(values[c.id])}${c.unit ?? ""}`;
    });
    const summary = parts.join(", ");
    const prompt = widget.applyPrompt
      ? `${widget.applyPrompt} (${summary})`
      : `Update ${widget.doc} with my tuned values: ${summary}`;
    askAgent(prompt, true);
  };

  return (
    <div className="w-card">
      <div className="w-head">
        <div className="w-head-text">
          <div className="w-title-line">
            <b>{widget.title ?? `Tune ${widget.doc}`}</b>
            {savedNotice ? (
              <span className="w-badge accent-green">Saved</span>
            ) : null}
          </div>
          {widget.subtitle ? <span className="w-sub">{widget.subtitle}</span> : null}
        </div>
        <WidgetDismissButton onDismiss={onDismiss} />
      </div>

      {doc && widget.showPreview !== false ? (
        <LiveMiniStage
          doc={doc}
          theme={theme}
          appearance={appearance}
          state={widget.state}
          timeline={widget.timeline}
          autoplay={doc.kind === "animation" && !isScene3D(doc)}
          loop
          scrub={scrubSpec}
          replay={replaySpec}
          onUserTriggerTimeline={(tlName) => {
            setScrubSpec(null);
            const hit = liveTargets.find((t) => t.timelineName === tlName);
            if (hit) setSelectedTargetId(hit.id);
          }}
          onUserSelectState={(stateName) => {
            setScrubSpec(null);
            if (!stateName) return;
            const hit = liveTargets.find((t) => t.badge === "Transition" && t.stateName === stateName);
            if (hit) setSelectedTargetId(hit.id);
          }}
        />
      ) : null}

      <div className="w-tweak-controls">
        {widget.controls.map((ctrl) => {
          const val = values[ctrl.id] ?? ctrl.value;
          const bindingPath = describeControlBinding(ctrl);
          if (ctrl.kind === "slider") {
            const num = typeof val === "number" ? val : Number(val) || 0;
            const min = ctrl.min ?? 0;
            const max = ctrl.max ?? Math.max(num * 2.2, num + 1);
            const step = ctrl.step ?? smartStepForRange(Math.max(0.01, max - min));
            const pct = max > min ? Math.max(0, Math.min(100, ((num - min) / (max - min)) * 100)) : 0;
            const decimals = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
            const updateSlider = (nextRaw: number, commitNow = false) => {
              const clamped = Number(Math.max(min, Math.min(max, nextRaw)).toFixed(decimals));
              setValues((prev) => ({ ...prev, [ctrl.id]: clamped }));
              setDirty(true);
              if (ctrl.param) setParamOverride(widget.doc, ctrl.param, clamped);
              if (!commitNow && ctrl.command) previewControlDraft(ctrl, clamped);
              if (commitNow && ctrl.command) void commitControl(ctrl, clamped);
            };
            return (
              <div key={ctrl.id} className="w-tweak-row">
                <div className="w-tweak-label-line">
                  <span className="w-tweak-title-group">
                    <span>{ctrl.label}</span>
                    {bindingPath && bindingPath !== ctrl.label ? (
                      <span className="w-tweak-path">{bindingPath}</span>
                    ) : null}
                  </span>
                  <span className="w-num-stepper">
                    <button
                      type="button"
                      className="w-step-btn"
                      title={`Decrease by ${step} (Shift ×10)`}
                      onClick={(e) => updateSlider(num - step * (e.shiftKey ? 10 : 1), true)}
                    >
                      −
                    </button>
                    <input
                      className="w-tweak-num-input"
                      type="number"
                      step={step}
                      value={formatSliderNum(num, step)}
                      onKeyDown={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const parsed = Number(e.target.value);
                        if (Number.isFinite(parsed)) updateSlider(parsed, false);
                      }}
                      onBlur={(e) => {
                        const parsed = Number(e.target.value);
                        if (Number.isFinite(parsed)) updateSlider(parsed, true);
                      }}
                    />
                    {ctrl.unit ? <span className="w-step-unit">{ctrl.unit}</span> : null}
                    <button
                      type="button"
                      className="w-step-btn"
                      title={`Increase by ${step} (Shift ×10)`}
                      onClick={(e) => updateSlider(num + step * (e.shiftKey ? 10 : 1), true)}
                    >
                      +
                    </button>
                  </span>
                </div>
                <input
                  className="w-slider"
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={Math.max(min, Math.min(max, num))}
                  style={{ "--pct": `${pct}%` } as CSSProperties}
                  onChange={(e) => updateSlider(Number(e.target.value), false)}
                  onPointerUp={(e) => {
                    const next = Number((e.target as HTMLInputElement).value);
                    if (ctrl.command) void commitControl(ctrl, next);
                  }}
                />
              </div>
            );
          }

          if (ctrl.kind === "easing") {
            const useLiveTargetSelector = (ctrl.id === "live_easing_tuner" || !ctrl.command) && liveTargets.length > 0 && activeTarget !== null;
            if (useLiveTargetSelector && activeTarget) {
              const scrubHint = activeTarget.badge === "Transition"
                ? activeTarget.label
                : `${activeTarget.startFrame}→${activeTarget.endFrame}f`;
              return (
                <div key={ctrl.id} className="w-tweak-row">
                  <div className="w-tweak-label-line">
                    <span>Easing curve</span>
                    <span className="w-tweak-val">{activeTarget.easing}</span>
                  </div>

                  {liveTargets.length > 1 ? (
                    <div className="w-target-picker">
                      <span className="w-target-badge">{activeTarget.badge}</span>
                      <select
                        className="w-target-select"
                        aria-label="Choose which transition or timeline to tune"
                        value={activeTarget.id}
                        onChange={(e) => {
                          setScrubSpec(null);
                          const nextTarget = liveTargets.find((t) => t.id === e.target.value);
                          setSelectedTargetId(e.target.value);
                          if (nextTarget) {
                            setReplaySpec((prev) => nextTarget.makeReplay((prev?.seq ?? 0) + 1));
                          }
                        }}
                      >
                        {liveTargets.map((t) => (
                          <option key={t.id} value={t.id}>
                            [{t.badge}] {t.label} ({t.easing})
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}

                  <div className="w-binding-strip live">
                    <span className="w-binding-dot" />
                    <span className="w-binding-text" title={activeTarget.detail}>
                      <b>Editing</b> {activeTarget.detail}
                    </span>
                  </div>

                  <EasingCurvePicker
                    value={activeTarget.easing}
                    options={ctrl.options}
                    scrubHint={scrubHint}
                    onPreview={(next) => previewTargetEasing(activeTarget, next)}
                    onSelect={(next) => void commitTargetEasing(activeTarget, next)}
                    onScrub={(t) => setScrubSpec(t === null ? null : activeTarget.makeScrub(t))}
                    onReplay={() => {
                      setScrubSpec(null);
                      setReplaySpec((prev) => activeTarget.makeReplay((prev?.seq ?? 0) + 1));
                    }}
                  />
                </div>
              );
            }

            const matchedTarget = matchTargetForControl(ctrl);
            const isBound = Boolean(ctrl.command);
            return (
              <div key={ctrl.id} className="w-tweak-row">
                <div className="w-tweak-label-line">
                  <span>{ctrl.label}</span>
                  <span className="w-tweak-val">{String(val)}</span>
                </div>
                <div className={`w-binding-strip ${isBound ? "live" : "preview-only"}`}>
                  <span className="w-binding-dot" />
                  <span className="w-binding-text">
                    {isBound
                      ? <><b>Editing</b> {matchedTarget?.detail ?? bindingPath}</>
                      : <><b>Preview only</b> · click Bake with Agent to apply</>}
                  </span>
                </div>
                <EasingCurvePicker
                  value={String(val)}
                  options={ctrl.options}
                  onPreview={isBound ? (next) => {
                    setValues((prev) => ({ ...prev, [ctrl.id]: next }));
                    previewControlDraft(ctrl, next);
                  } : undefined}
                  onSelect={(next) => {
                    setScrubSpec(null);
                    void commitControl(ctrl, next).then(() => {
                      if (matchedTarget) setReplaySpec((prev) => matchedTarget.makeReplay((prev?.seq ?? 0) + 1));
                    });
                  }}
                  onScrub={matchedTarget ? (t) => setScrubSpec(t === null ? null : matchedTarget.makeScrub(t)) : undefined}
                  onReplay={matchedTarget ? () => {
                    setScrubSpec(null);
                    setReplaySpec((prev) => matchedTarget.makeReplay((prev?.seq ?? 0) + 1));
                  } : undefined}
                />
              </div>
            );
          }

          if (ctrl.kind === "choice") {
            return (
              <div key={ctrl.id} className="w-tweak-row">
                <div className="w-tweak-label-line">
                  <span>{ctrl.label}</span>
                </div>
                <div className="w-choice-row">
                  {(ctrl.options ?? []).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className={`w-state-pill${String(val) === opt ? " on" : ""}`}
                      onClick={() => void commitControl(ctrl, opt)}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            );
          }

          // color token selector
          const colorOpts = ctrl.options ?? [];
          return (
            <div key={ctrl.id} className="w-tweak-row">
              <div className="w-tweak-label-line">
                <span>{ctrl.label}</span>
                <span className="w-tweak-val">{String(val).replace(/^token:/, "")}</span>
              </div>
              <div className="w-swatch-strip">
                {colorOpts.map((tok) => {
                  const clean = tok.replace(/^token:/, "");
                  const resolved = theme ? themeColor(theme, clean, appearance) : null;
                  const bg = resolved ? cssColor(resolved) : tok;
                  const selected = String(val) === tok || String(val) === clean;
                  return (
                    <button
                      key={tok}
                      type="button"
                      className={`w-swatch-btn${selected ? " on" : ""}`}
                      style={{ background: bg }}
                      title={tok}
                      onClick={() => void commitControl(ctrl, tok)}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="w-footer">
        {dirty ? (
          <button type="button" className="w-btn quiet" onClick={resetAll}>
            Reset
          </button>
        ) : null}
        <button type="button" className="w-btn primary" onClick={sendTweaksToAgent}>
          Apply with Agent
        </button>
      </div>
    </div>
  );
}

/* ==========================================================================
   Widget 4: Side-by-Side Comparison Card
   ========================================================================== */

function CompareWidgetCard({ widget, onDismiss }: { widget: CompareWidget; onDismiss?: () => void }): ReactElement {
  const { documents, theme, appearance } = useStudio();
  const doc = documents[widget.doc];
  const [picked, setPicked] = useState<number | null>(null);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  const [localAppearance, setLocalAppearance] = useState<Appearance>(appearance);
  const [playTrigger, setPlayTrigger] = useState<{ name: string; seq: number } | null>(null);

  useEffect(() => setLocalAppearance(appearance), [appearance]);

  const rawComp = doc && doc.kind === "component" && isObject(doc.raw.component) ? (doc.raw.component as JsonObject) : null;
  const isWideFill = useMemo(() => {
    if (!doc || !rawComp) return false;
    const base = componentFillFlags(rawComp, defaultComponentProps(doc));
    if (base.fillWidth || base.wideFixed) return true;
    return widget.variants.some((v) => {
      const f = componentFillFlags(rawComp, defaultComponentProps(doc, v.props));
      return f.fillWidth || f.wideFixed;
    });
  }, [doc, rawComp, widget.variants]);
  const componentTimelines = useMemo(
    () => (rawComp && isObject(rawComp.timelines) ? Object.keys(rawComp.timelines) : []),
    [rawComp],
  );
  const pinsAppearances = widget.variants.some((v) => v.appearance === "light") && widget.variants.some((v) => v.appearance === "dark");

  return (
    <div className="w-card">
      <div className="w-head">
        <div className="w-head-text">
          <div className="w-title-line">
            <b>{widget.title ?? `Compare ${widget.doc}`}</b>
          </div>
          {widget.subtitle ? <span className="w-sub">{widget.subtitle}</span> : null}
        </div>
        <div className="w-head-actions">
          {!pinsAppearances ? (
            <button
              type="button"
              className="w-pill-btn"
              title="Toggle Light / Dark across all tiles"
              onClick={() => setLocalAppearance((p) => (p === "light" ? "dark" : "light"))}
            >
              <Icon name={localAppearance === "light" ? "sun" : "moon"} size={11} />
            </button>
          ) : null}
          <WidgetDismissButton onDismiss={onDismiss} />
        </div>
      </div>

      {doc ? (
        <>
          <div className={`w-compare-grid${isWideFill ? " single" : ""}`}>
            {widget.variants.map((variant, idx) => (
              <div
                key={`${variant.label}-${idx}`}
                className={`w-compare-tile${picked === idx ? " picked" : ""}`}
                style={{ "--stagger": idx } as CSSProperties}
                onClick={() => {
                  setPicked(idx);
                  if (variant.props) {
                    update((prev) => ({
                      previewProps: {
                        ...prev.previewProps,
                        [doc.name]: { ...(prev.previewProps[doc.name] ?? {}), ...variant.props },
                      },
                    }));
                  }
                  if (variant.command) {
                    void run(variant.command, variant.args ?? {}).then((ok) => ok && toast(`Selected ${variant.label}`));
                  } else if (variant.prompt) {
                    askAgent(variant.prompt, true);
                  } else {
                    focusInStudio(doc.name, {
                      state: variant.state ?? null,
                      timeline: variant.timeline,
                      appearance: variant.appearance ?? localAppearance,
                    });
                  }
                }}
              >
                <div className="w-compare-label">
                  <span>{variant.label}</span>
                  <span className="w-compare-tags">
                    {variant.appearance ? <span className="w-mini-tag">{variant.appearance}</span> : null}
                    {variant.badge ? <span className="w-mini-tag">{variant.badge}</span> : null}
                  </span>
                </div>
                <LiveMiniStage
                  doc={doc}
                  theme={theme}
                  appearance={variant.appearance ?? localAppearance}
                  state={variant.state}
                  timeline={variant.timeline}
                  frame={variant.frame}
                  props={variant.props}
                  autoplay={false}
                  compact
                  onExpand={() => setExpandedIdx(idx)}
                  playTrigger={playTrigger}
                />
              </div>
            ))}
          </div>

          {expandedIdx !== null && widget.variants[expandedIdx] ? (
            <CloseUpModal
              title={`${doc.name} · ${widget.variants[expandedIdx]!.label}`}
              subtitle={widget.subtitle ?? "Drag to orbit · use +/− to zoom closer"}
              doc={doc}
              theme={theme}
              appearance={widget.variants[expandedIdx]!.appearance ?? localAppearance}
              state={widget.variants[expandedIdx]!.state}
              timeline={widget.variants[expandedIdx]!.timeline}
              frame={widget.variants[expandedIdx]!.frame}
              props={widget.variants[expandedIdx]!.props}
              onClose={() => setExpandedIdx(null)}
            />
          ) : null}

          {componentTimelines.length > 0 ? (
            <div className="w-control-bar">
              <span className="w-bar-label">Trigger</span>
              <div className="w-pill-row">
                {componentTimelines.map((tl) => (
                  <button
                    key={tl}
                    type="button"
                    className={`w-anim-pill${playTrigger?.name === tl ? " playing" : ""}`}
                    title={`Play ${tl} across all previews`}
                    onClick={() => setPlayTrigger((prev) => ({ name: tl, seq: (prev?.seq ?? 0) + 1 }))}
                  >
                    <Icon name="play" size={9} />
                    <span>{tl}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <div className="w-missing">Document <code>{widget.doc}</code> isn't in the workspace.</div>
      )}
    </div>
  );
}

/* ==========================================================================
   Widget 5: Interactive Design System Palette & Customizer Card
   ========================================================================== */

interface EditableRole {
  id: string;
  role: string;
  mode: "token" | "custom";
  token: string;
  light: string;
  dark: string;
}

function resolveSlotHex(
  theme: Theme | null,
  slot: Pick<PaletteColorSlot, "token" | "light" | "dark">,
  appearance: Appearance,
): string {
  if (slot.token && theme) {
    const clean = slot.token.replace(/^token:/, "");
    const rgba = themeColor(theme, clean, appearance);
    if (rgba) return rgbaHex(rgba);
  }
  const raw = appearance === "dark" ? (slot.dark ?? slot.light) : (slot.light ?? slot.dark);
  if (raw && /^#[0-9a-fA-F]{6,8}$/.test(raw.trim())) return raw.trim().toLowerCase();
  return appearance === "dark" ? "#29292b" : "#2a6bff";
}

function toPickerHex(hex: string): string {
  const clean = hex.trim();
  return /^#[0-9a-fA-F]{6,8}$/.test(clean) ? clean.slice(0, 7).toLowerCase() : "#2a6bff";
}

function slugTokenSegment(text: string): string {
  const words = text
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "customColor";
  return words
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase()))
    .join("")
    .replace(/^[^a-z]/, "c$&");
}

function slotsToEditable(slots: PaletteColorSlot[], theme: Theme | null): EditableRole[] {
  return slots.map((slot, idx) => {
    const cleanToken = slot.token ? slot.token.replace(/^token:/, "") : "";
    const hasValidToken = Boolean(cleanToken && theme && cleanToken in theme.colors);
    return {
      id: `role_${idx}_${Date.now().toString(36)}`,
      role: slot.role,
      mode: hasValidToken ? "token" : "custom",
      token: hasValidToken ? cleanToken : (Object.keys(theme?.colors ?? {})[0] ?? "shared.brand.primary"),
      light: resolveSlotHex(theme, slot, "light"),
      dark: resolveSlotHex(theme, slot, "dark"),
    };
  });
}

function blankCustomRoles(theme: Theme | null): EditableRole[] {
  const fallback = (tok: string, light: string, dark: string) => ({
    light: (theme && themeColor(theme, tok, "light") ? rgbaHex(themeColor(theme, tok, "light")!) : light),
    dark: (theme && themeColor(theme, tok, "dark") ? rgbaHex(themeColor(theme, tok, "dark")!) : dark),
  });
  const primary = fallback("shared.button.primaryBackground", "#2a6bff", "#2a6bff");
  const surface = fallback("shared.surfaces.card", "#ffffff", "#29292b");
  const accent = fallback("shared.accents.purple.base", "#9069cd", "#ce82ff");
  const text = fallback("shared.text.primary", "#4b4b4b", "#f7f7f7");
  return [
    { id: "c_primary", role: "Primary", mode: "custom", token: "shared.button.primaryBackground", ...primary },
    { id: "c_surface", role: "Surface", mode: "custom", token: "shared.surfaces.card", ...surface },
    { id: "c_accent", role: "Accent", mode: "custom", token: "shared.accents.purple.base", ...accent },
    { id: "c_text", role: "Text", mode: "custom", token: "shared.text.primary", ...text },
  ];
}

function PaletteWidgetCard({ widget, onDismiss }: { widget: PaletteWidget; onDismiss?: () => void }): ReactElement {
  const { theme, selection } = useStudio();
  const presets = widget.presets ?? [];
  const tokens = widget.tokens ?? [];
  const allowCustom = widget.allowCustom ?? presets.length > 0;
  const hasPresets = presets.length > 0;
  const hasTokens = tokens.length > 0;

  type Mode = "presets" | "tokens" | "custom";
  const initialMode: Mode = hasPresets ? "presets" : hasTokens ? "tokens" : "custom";
  const [mode, setMode] = useState<Mode>(initialMode);
  const [applied, setApplied] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(presets[0]?.id ?? "");
  const [paletteName, setPaletteName] = useState<string>(presets[0]?.label ?? "Custom Palette");
  const [roles, setRoles] = useState<EditableRole[]>(() =>
    presets[0] ? slotsToEditable(presets[0].colors, theme) : blankCustomRoles(theme),
  );
  const [radiusToken, setRadiusToken] = useState<string>(presets[0]?.radius ?? widget.scales?.radii?.[0] ?? "");
  const [spacingToken, setSpacingToken] = useState<string>(presets[0]?.spacing ?? widget.scales?.spacing?.[0] ?? "");
  const [shadowToken, setShadowToken] = useState<string>(presets[0]?.shadow ?? widget.scales?.shadows?.[0] ?? "");
  const [motionToken, setMotionToken] = useState<string>(presets[0]?.motion ?? widget.scales?.motion?.[0] ?? "");
  const [savingTheme, setSavingTheme] = useState(false);

  const allColorTokens = useMemo(() => (theme ? Object.keys(theme.colors).sort() : []), [theme]);
  const radiusOptions = useMemo(
    () => (widget.scales?.radii?.length ? widget.scales.radii : Object.keys(theme?.radii ?? {})),
    [widget.scales?.radii, theme],
  );
  const spacingOptions = useMemo(
    () => (widget.scales?.spacing?.length ? widget.scales.spacing : Object.keys(theme?.spacing ?? {})),
    [widget.scales?.spacing, theme],
  );
  const shadowOptions = useMemo(
    () => (widget.scales?.shadows?.length ? widget.scales.shadows : Object.keys(theme?.shadows ?? {})),
    [widget.scales?.shadows, theme],
  );
  const motionOptions = useMemo(
    () => (widget.scales?.motion?.length ? widget.scales.motion : Object.keys(theme?.motion ?? {})),
    [widget.scales?.motion, theme],
  );

  const pickToken = async (rawToken: string) => {
    const clean = rawToken.replace(/^token:/, "");
    const value = `token:${clean}`;
    const targetDoc = widget.doc ?? selection.doc;
    const targetPart = widget.part ?? selection.part;
    if (targetDoc && targetPart && current().documents[targetDoc]?.kind === "component") {
      const outcome = await run("component.setLook", {
        doc: targetDoc,
        part: targetPart,
        ...(widget.state ?? selection.state ? { state: widget.state ?? selection.state } : {}),
        field: widget.field ?? "fill",
        value,
      });
      if (outcome) {
        setApplied(clean);
        toast(`Set ${targetPart}.${widget.field ?? "fill"} → ${value}`);
        return;
      }
    }
    void navigator.clipboard?.writeText(value);
    setApplied(clean);
    toast(`Copied ${value}`);
  };

  const loadPresetIntoEditor = (preset: PaletteOption) => {
    setSelectedPresetId(preset.id ?? preset.label);
    setPaletteName(`${preset.label} (Custom)`);
    setRoles(slotsToEditable(preset.colors, theme));
    setRadiusToken(preset.radius ?? widget.scales?.radii?.[0] ?? "");
    setSpacingToken(preset.spacing ?? widget.scales?.spacing?.[0] ?? "");
    setShadowToken(preset.shadow ?? widget.scales?.shadows?.[0] ?? "");
    setMotionToken(preset.motion ?? widget.scales?.motion?.[0] ?? "");
    setMode("custom");
  };

  const startMakeYourOwn = () => {
    setSelectedPresetId("");
    setPaletteName("My Custom Palette");
    setRoles(blankCustomRoles(theme));
    setRadiusToken(widget.scales?.radii?.[0] ?? (theme?.radii && "radius.button" in theme.radii ? "radius.button" : ""));
    setSpacingToken(widget.scales?.spacing?.[0] ?? (theme?.spacing && "space.card" in theme.spacing ? "space.card" : ""));
    setShadowToken(widget.scales?.shadows?.[0] ?? (theme?.shadows && "shadow.depthButton" in theme.shadows ? "shadow.depthButton" : ""));
    setMotionToken(widget.scales?.motion?.[0] ?? (theme?.motion && "motion.press" in theme.motion ? "motion.press" : ""));
    setMode("custom");
  };

  const applyPresetDirectly = (preset: PaletteOption) => {
    setApplied(preset.id ?? preset.label);
    if (preset.prompt) {
      askAgent(preset.prompt, true);
      return;
    }
    const colorLines = preset.colors
      .map((slot) => {
        const clean = slot.token?.replace(/^token:/, "");
        if (clean) return `${slot.role}: token:${clean}`;
        return `${slot.role}: light ${slot.light ?? "#2a6bff"} / dark ${slot.dark ?? slot.light ?? "#2a6bff"}`;
      })
      .join(", ");
    const scaleParts = [
      preset.radius ? `cornerRadius: token:${preset.radius}` : "",
      preset.spacing ? `spacing: token:${preset.spacing}` : "",
      preset.shadow ? `shadow: token:${preset.shadow}` : "",
      preset.motion ? `motion: token:${preset.motion}` : "",
    ].filter(Boolean);
    const prefix = widget.applyPrompt ?? (widget.doc ? `Update ${widget.doc} using` : "Build this using");
    const msg = `${prefix} the "${preset.label}" palette — ${colorLines}${scaleParts.length > 0 ? `; ${scaleParts.join(", ")}` : ""}.`;
    askAgent(msg, true);
  };

  const hasCustomHexRoles = roles.some((r) => r.mode === "custom");

  const saveCustomRolesToTheme = async () => {
    const customRoles = roles.filter((r) => r.mode === "custom");
    if (customRoles.length === 0) return;
    setSavingTheme(true);
    const ns = slugTokenSegment(paletteName || "custom");
    const savedMap = new Map<string, string>();
    const ok = await updateTheme((draft) => {
      const colors = isObject(draft.colors) ? (draft.colors as JsonObject) : (draft.colors = {});
      for (const item of customRoles) {
        const roleSlug = slugTokenSegment(item.role || "color");
        const tokenPath = `custom.${ns}.${roleSlug}`;
        colors[tokenPath] = {
          light: toPickerHex(item.light),
          dark: toPickerHex(item.dark),
          doc: `${paletteName} · ${item.role}`,
        };
        savedMap.set(item.id, tokenPath);
      }
    }, `Add custom palette "${paletteName}"`);
    setSavingTheme(false);
    if (ok) {
      setRoles((prev) =>
        prev.map((r) => {
          const saved = savedMap.get(r.id);
          return saved ? { ...r, mode: "token", token: saved } : r;
        }),
      );
      toast(`Saved ${savedMap.size} custom token${savedMap.size === 1 ? "" : "s"} to theme`);
    }
  };

  const applyCustomToDesign = () => {
    const colorLines = roles
      .map((r) =>
        r.mode === "token"
          ? `${r.role}: token:${r.token}`
          : `${r.role}: custom light ${toPickerHex(r.light)} / dark ${toPickerHex(r.dark)} (save as theme token via set_theme_token)`,
      )
      .join(", ");
    const scaleParts = [
      radiusToken ? `cornerRadius: token:${radiusToken}` : "",
      spacingToken ? `spacing: token:${spacingToken}` : "",
      shadowToken ? `shadow: token:${shadowToken}` : "",
      motionToken ? `motion: token:${motionToken}` : "",
    ].filter(Boolean);
    const prefix = widget.applyPrompt ?? (widget.doc ? `Update ${widget.doc} using` : "Build this using");
    const msg = `${prefix} "${paletteName}" — ${colorLines}${scaleParts.length > 0 ? `; ${scaleParts.join(", ")}` : ""}.`;
    setApplied("custom");
    askAgent(msg, true);
  };

  const previewColors = (appearance: Appearance) => {
    const get = (idx: number, fallback: string) => {
      const slot = roles[idx];
      if (!slot) return fallback;
      return resolveSlotHex(theme, { token: slot.mode === "token" ? slot.token : undefined, light: slot.light, dark: slot.dark }, appearance);
    };
    const primary = get(0, "#2a6bff");
    const surface = get(1, appearance === "dark" ? "#29292b" : "#ffffff");
    const accent = get(2, "#9069cd");
    const textCol = get(3, appearance === "dark" ? "#f7f7f7" : "#4b4b4b");
    const radiusVal = radiusToken && theme?.radii?.[radiusToken] ? Math.min(theme.radii[radiusToken]!.value, 20) : 12;
    return { primary, surface, accent, textCol, radiusVal };
  };

  const showTabs = (hasPresets ? 1 : 0) + (hasTokens ? 1 : 0) + (allowCustom ? 1 : 0) > 1;

  return (
    <div className="w-card">
      <div className="w-head">
        <div className="w-head-text">
          <div className="w-title-line">
            <b>{widget.title ?? "Design Palette"}</b>
          </div>
          {widget.subtitle ? <span className="w-sub">{widget.subtitle}</span> : null}
        </div>
        <WidgetDismissButton onDismiss={onDismiss} />
      </div>

      {showTabs ? (
        <div className="w-palette-tabs">
          {hasPresets ? (
            <button type="button" className={`w-palette-tab${mode === "presets" ? " on" : ""}`} onClick={() => setMode("presets")}>
              Prefilled
            </button>
          ) : null}
          {allowCustom ? (
            <button
              type="button"
              className={`w-palette-tab${mode === "custom" ? " on" : ""}`}
              onClick={() => {
                if (mode !== "custom") setMode("custom");
              }}
            >
              Customize
            </button>
          ) : null}
          {allowCustom ? (
            <button type="button" className="w-palette-tab make-own" onClick={startMakeYourOwn}>
              + Make Your Own
            </button>
          ) : null}
          {hasTokens ? (
            <button type="button" className={`w-palette-tab${mode === "tokens" ? " on" : ""}`} onClick={() => setMode("tokens")}>
              Swatches
            </button>
          ) : null}
        </div>
      ) : null}

      {mode === "presets" && hasPresets ? (
        <div className="w-palette-presets">
          {presets.map((preset) => {
            const key = preset.id ?? preset.label;
            const isPicked = applied === key;
            const scaleTags = [
              preset.radius ? `${preset.radius.replace(/^radius\./, "r:")}${theme?.radii?.[preset.radius] ? ` ${theme.radii[preset.radius]!.value}pt` : ""}` : "",
              preset.shadow ? preset.shadow.replace(/^shadow\./, "sh:") : "",
              preset.motion ? preset.motion.replace(/^motion\./, "m:") : "",
            ].filter(Boolean);
            return (
              <div key={key} className={`w-palette-preset${isPicked ? " on" : ""}`}>
                <div className="w-palette-preset-head">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="w-palette-preset-title">{preset.label}</div>
                    {preset.description ? <div className="w-palette-preset-desc">{preset.description}</div> : null}
                  </div>
                  <div className="w-palette-preset-actions">
                    {allowCustom ? (
                      <button
                        type="button"
                        className="w-btn quiet"
                        title="Customize colors or design-system scales"
                        onClick={() => loadPresetIntoEditor(preset)}
                      >
                        Customize
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="w-btn primary"
                      onClick={() => applyPresetDirectly(preset)}
                    >
                      {isPicked ? "Sent ✓" : "Use"}
                    </button>
                  </div>
                </div>
                <div className="w-palette-swatches">
                  {preset.colors.map((slot, i) => {
                    const lHex = resolveSlotHex(theme, slot, "light");
                    const dHex = resolveSlotHex(theme, slot, "dark");
                    return (
                      <span
                        key={`${slot.role}_${i}`}
                        className="w-palette-role-pill"
                        title={`${slot.role}: ${slot.token ? `token:${slot.token}` : "custom"} · Light ${lHex} · Dark ${dHex}`}
                      >
                        <span className="w-split-swatch sm">
                          <span style={{ background: lHex }} />
                          <span style={{ background: dHex }} />
                        </span>
                        <span className="w-palette-role-label">{slot.role}</span>
                      </span>
                    );
                  })}
                </div>
                {scaleTags.length > 0 ? (
                  <div className="w-palette-scale-tags">
                    {scaleTags.map((tag) => (
                      <span key={tag} className="w-palette-scale-tag">{tag}</span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {mode === "custom" ? (
        <div className="w-palette-editor">
          {/* Live Light & Dark Mini Preview */}
          <div className="w-palette-preview-strip">
            {(["light", "dark"] as const).map((app) => {
              const p = previewColors(app);
              return (
                <div key={app} className={`w-palette-preview-box ${app}`}>
                  <div
                    className="w-palette-preview-card"
                    style={{
                      background: p.surface,
                      borderRadius: `${p.radiusVal}px`,
                      color: p.textCol,
                    }}
                  >
                    <span className="w-palette-preview-dot" style={{ background: p.accent }} />
                    <span className="w-palette-preview-cta" style={{ background: p.primary, borderRadius: `${Math.max(4, p.radiusVal - 4)}px` }}>
                      {app === "light" ? "Light" : "Dark"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Palette Name */}
          <div className="w-palette-name-row">
            <input
              className="w-palette-name-input"
              value={paletteName}
              placeholder="Palette name…"
              onChange={(e) => setPaletteName(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
            {selectedPresetId ? (
              <span className="w-palette-hint">Customized</span>
            ) : (
              <span className="w-palette-hint">Custom</span>
            )}
          </div>

          {/* Editable Color Roles */}
          <div className="w-palette-roles">
            {roles.map((r) => {
              const lHex = resolveSlotHex(theme, { token: r.mode === "token" ? r.token : undefined, light: r.light, dark: r.dark }, "light");
              const dHex = resolveSlotHex(theme, { token: r.mode === "token" ? r.token : undefined, light: r.light, dark: r.dark }, "dark");
              const updateRole = (patch: Partial<EditableRole>) =>
                setRoles((prev) => prev.map((item) => (item.id === r.id ? { ...item, ...patch } : item)));
              return (
                <div key={r.id} className="w-palette-role-row">
                  <input
                    className="w-palette-role-name"
                    value={r.role}
                    onChange={(e) => updateRole({ role: e.target.value })}
                    onKeyDown={(e) => e.stopPropagation()}
                    title="Color role name"
                  />
                  <button
                    type="button"
                    className="w-palette-mode-btn"
                    title={r.mode === "token" ? "Switch to custom Light/Dark hex picker" : "Switch to workspace theme token"}
                    onClick={() => updateRole({ mode: r.mode === "token" ? "custom" : "token", light: lHex, dark: dHex })}
                  >
                    {r.mode === "token" ? "Token" : "Custom"}
                  </button>
                  {r.mode === "token" ? (
                    <div className="w-palette-role-token">
                      <span className="w-split-swatch sm">
                        <span style={{ background: lHex }} />
                        <span style={{ background: dHex }} />
                      </span>
                      <select
                        className="w-palette-select"
                        value={r.token}
                        onChange={(e) => updateRole({ token: e.target.value })}
                      >
                        {allColorTokens.map((tok) => (
                          <option key={tok} value={tok}>
                            {tok}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="w-palette-role-pickers">
                      <label className="w-palette-well-wrap" title="Light appearance color">
                        <span>L</span>
                        <input
                          type="color"
                          className="w-palette-well"
                          value={toPickerHex(r.light)}
                          onChange={(e) => updateRole({ light: e.target.value })}
                        />
                      </label>
                      <label className="w-palette-well-wrap" title="Dark appearance color">
                        <span>D</span>
                        <input
                          type="color"
                          className="w-palette-well"
                          value={toPickerHex(r.dark)}
                          onChange={(e) => updateRole({ dark: e.target.value })}
                        />
                      </label>
                    </div>
                  )}
                  {roles.length > 1 ? (
                    <button
                      type="button"
                      className="w-palette-remove"
                      title="Remove color role"
                      onClick={() => setRoles((prev) => prev.filter((item) => item.id !== r.id))}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              );
            })}
            {roles.length < 8 ? (
              <button
                type="button"
                className="w-palette-add-role"
                onClick={() =>
                  setRoles((prev) => [
                    ...prev,
                    {
                      id: `role_${Date.now().toString(36)}`,
                      role: `Color ${prev.length + 1}`,
                      mode: "custom",
                      token: "shared.brand.primary",
                      light: "#ff9600",
                      dark: "#ffb020",
                    },
                  ])
                }
              >
                + Add Color Role
              </button>
            ) : null}
          </div>

          {/* Design System Scale Pickers */}
          {(radiusOptions.length > 0 || spacingOptions.length > 0 || shadowOptions.length > 0 || motionOptions.length > 0) ? (
            <div className="w-palette-scales">
              {radiusOptions.length > 0 ? (
                <label className="w-palette-scale-field">
                  <span>Radius</span>
                  <select className="w-palette-select" value={radiusToken} onChange={(e) => setRadiusToken(e.target.value)}>
                    <option value="">Auto</option>
                    {radiusOptions.map((r) => (
                      <option key={r} value={r}>
                        {r}{theme?.radii?.[r] ? ` (${theme.radii[r]!.value}pt)` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {spacingOptions.length > 0 ? (
                <label className="w-palette-scale-field">
                  <span>Space</span>
                  <select className="w-palette-select" value={spacingToken} onChange={(e) => setSpacingToken(e.target.value)}>
                    <option value="">Auto</option>
                    {spacingOptions.map((s) => (
                      <option key={s} value={s}>
                        {s}{theme?.spacing?.[s] ? ` (${theme.spacing[s]!.value}pt)` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {shadowOptions.length > 0 ? (
                <label className="w-palette-scale-field">
                  <span>Shadow</span>
                  <select className="w-palette-select" value={shadowToken} onChange={(e) => setShadowToken(e.target.value)}>
                    <option value="">Auto</option>
                    {shadowOptions.map((sh) => (
                      <option key={sh} value={sh}>
                        {sh}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {motionOptions.length > 0 ? (
                <label className="w-palette-scale-field">
                  <span>Motion</span>
                  <select className="w-palette-select" value={motionToken} onChange={(e) => setMotionToken(e.target.value)}>
                    <option value="">Auto</option>
                    {motionOptions.map((m) => (
                      <option key={m} value={m}>
                        {m}{theme?.motion?.[m] ? ` (${Math.round(theme.motion[m]!.duration * 1000)}ms)` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          ) : null}

          <div className="w-palette-foot">
            {hasCustomHexRoles ? (
              <button
                type="button"
                className="w-btn quiet"
                disabled={savingTheme}
                title="Save custom hex colors as reusable Light/Dark tokens in agimator.theme.json"
                onClick={() => void saveCustomRolesToTheme()}
              >
                {savingTheme ? "Saving…" : "Save to Theme"}
              </button>
            ) : null}
            <button type="button" className="w-btn primary" onClick={applyCustomToDesign}>
              Apply to Design →
            </button>
          </div>
        </div>
      ) : null}

      {mode === "tokens" && hasTokens ? (
        <div className="w-palette-grid">
          {tokens.map((raw) => {
            const clean = raw.replace(/^token:/, "");
            const light = theme ? themeColor(theme, clean, "light") : null;
            const dark = theme ? themeColor(theme, clean, "dark") : null;
            const short = clean.split(".").slice(-2).join(".");
            return (
              <button
                key={clean}
                type="button"
                className={`w-palette-chip${applied === clean ? " on" : ""}`}
                title={`token:${clean}${light ? ` · Light ${rgbaHex(light)}` : ""}${dark ? ` · Dark ${rgbaHex(dark)}` : ""}`}
                onClick={() => void pickToken(clean)}
              >
                <span className="w-split-swatch">
                  <span style={{ background: light ? cssColor(light) : "#ccc" }} />
                  <span style={{ background: dark ? cssColor(dark) : "#333" }} />
                </span>
                <span className="w-palette-name">{short}</span>
                <span className="w-palette-hex">{light ? rgbaHex(light) : "—"}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/* ==========================================================================
   Widget 6: Structured Creation / Change Summary Card
   ========================================================================== */

function SummaryWidgetCard({ widget, onDismiss }: { widget: SummaryWidget; onDismiss?: () => void }): ReactElement {
  return (
    <div className="w-card">
      <div className="w-head">
        <div className="w-head-text">
          <div className="w-title-line">
            <b>{widget.title}</b>
          </div>
          {widget.subtitle ? <span className="w-sub">{widget.subtitle}</span> : null}
        </div>
        <WidgetDismissButton onDismiss={onDismiss} />
      </div>

      <div className="w-summary-list">
        {widget.changes.map((ch, idx) => (
          <div
            key={idx}
            className="w-summary-row"
            onClick={() => {
              const target = ch.doc ?? widget.doc;
              if (target) focusInStudio(target, { part: ch.part, state: ch.state });
            }}
          >
            <span className={`w-diff-pill ${ch.kind}`}>
              {ch.kind === "added" ? "+" : ch.kind === "removed" ? "−" : "~"}
            </span>
            <span className="w-summary-copy">
              <b>{ch.label}</b>
              {ch.detail ? <span className="muted"> · {ch.detail}</span> : null}
            </span>
          </div>
        ))}
      </div>

      {widget.nextSteps && widget.nextSteps.length > 0 ? (
        <div className="w-footer">
          {widget.nextSteps.slice(0, 3).map((step, idx) => (
            <button
              key={idx}
              type="button"
              className={`w-btn${idx === 0 ? " primary" : ""}`}
              onClick={() => void triggerWidgetAction(step)}
            >
              {step.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ==========================================================================
   Widget 7: Support / Feature Feedback Report Card
   ========================================================================== */

const FEEDBACK_AREAS = ["components", "scene3d", "studio", "web", "apple", "android", "mcp", "cli"] as const;
const DEFAULT_FEEDBACK_REPO = "Archetapp/Agimator";

function buildClientGitHubIssueUrl(opts: {
  repo: string;
  title: string;
  summary: string;
  area: string;
  labels: string[];
  example?: string;
}): string {
  const lines = ["## Summary", opts.summary.trim(), "", "## Area", `\`${opts.area}\``];
  if (opts.example?.trim()) {
    lines.push("", "## Proposed `.agim` / API Example", "```json", opts.example.trim(), "```");
  }
  lines.push("", "---", "_Submitted via Agimator Studio._");
  const params = new URLSearchParams({
    title: opts.title.trim(),
    body: lines.join("\n"),
    labels: opts.labels.join(","),
  });
  return `https://github.com/${opts.repo}/issues/new?${params.toString()}`;
}

function FeedbackWidgetCard({
  widget,
  widgetId,
  onDismiss,
}: {
  widget: FeedbackWidget;
  widgetId?: string;
  onDismiss?: () => void;
}): ReactElement {
  const { connection } = useStudio();
  const [live, setLive] = useState<FeedbackWidget>(widget);
  const [editing, setEditing] = useState<boolean>(widget.status === "draft" && !widget.title.trim());
  const [draftTitle, setDraftTitle] = useState(widget.title);
  const [draftSummary, setDraftSummary] = useState(widget.summary ?? "");
  const [draftArea, setDraftArea] = useState(widget.area || "components");
  const [submitting, setSubmitting] = useState(false);
  const [showExample, setShowExample] = useState(false);
  const [copied, setCopied] = useState(false);
  const [openedOnGitHub, setOpenedOnGitHub] = useState(false);

  useEffect(() => {
    setLive(widget);
    setDraftTitle(widget.title);
    setDraftSummary(widget.summary ?? "");
    setDraftArea(widget.area || "components");
    setEditing(widget.status === "draft" && !widget.title.trim());
    setOpenedOnGitHub(false);
  }, [widget]);

  const repo = live.repo || DEFAULT_FEEDBACK_REPO;
  const labels = live.labels ?? [];
  const isSubmitted = live.status === "submitted";
  const isReady = live.status === "ready";
  const isDraft = live.status === "draft";
  const visualConfirmed = isSubmitted || (isReady && openedOnGitHub);

  const badgeLabel = isSubmitted
    ? "Report Filed"
    : isReady
      ? openedOnGitHub
        ? "Opened on GitHub"
        : "Ready to File"
      : "Draft Preview";
  const badgeAccent = visualConfirmed ? "green" : isReady ? "orange" : "blue";

  const copyPayload = async () => {
    const textToCopy =
      isSubmitted && live.url
        ? live.url
        : [
            `# ${live.title}`,
            live.area ? `Area: ${live.area}` : "",
            live.summary ? `\n${live.summary}` : "",
            live.example ? `\n\`\`\`json\n${live.example}\n\`\`\`` : "",
            live.url ? `\n${live.url}` : "",
          ]
            .filter(Boolean)
            .join("\n");
    const ok = await copyTextToClipboard(textToCopy);
    if (ok) {
      setCopied(true);
      toast(isSubmitted && live.url ? "Copied issue link" : "Copied report");
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      toast("Couldn't copy to clipboard", "error");
    }
  };

  const submitDraft = async () => {
    const title = draftTitle.trim();
    const summary = draftSummary.trim();
    if (!title || !summary) {
      toast("Enter both a title and a short summary", "error");
      return;
    }
    const nextLabels = [...new Set(["roadmap", draftArea, ...(live.labels ?? []).filter((l) => !FEEDBACK_AREAS.includes(l as (typeof FEEDBACK_AREAS)[number]))])];

    if (connection.mode === "sandbox") {
      const fallbackUrl = buildClientGitHubIssueUrl({
        repo,
        title,
        summary,
        area: draftArea,
        labels: nextLabels,
        example: live.example,
      });
      setLive({
        ...live,
        status: "ready",
        title,
        summary,
        area: draftArea,
        repo,
        labels: nextLabels,
        url: fallbackUrl,
      });
      setEditing(false);
      setOpenedOnGitHub(true);
      window.open(fallbackUrl, "_blank", "noopener,noreferrer");
      toast("Opened prefilled GitHub report");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(apiUrl("/api/feedback"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          summary,
          area: draftArea,
          labels: nextLabels,
          ...(live.example ? { example: live.example } : {}),
          ...(widgetId ? { widgetId } : {}),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; widget?: FeedbackWidget; error?: string };
      if (!res.ok || !json.ok || !json.widget) {
        toast(json.error || "Couldn't file report", "error");
        return;
      }
      setLive(json.widget);
      setEditing(false);
      toast(
        json.widget.status === "submitted"
          ? `Filed report${json.widget.issueNumber ? ` #${json.widget.issueNumber}` : ""}`
          : "Prepared 1-click GitHub report",
      );
    } catch {
      toast("Couldn't reach Studio server to submit report", "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={`w-card w-feedback-card status-${visualConfirmed ? "submitted" : live.status}`}>
      <div className="w-feedback-head">
        <span className={`w-feedback-icon accent-${badgeAccent}`} aria-hidden="true">
          <Icon name={visualConfirmed ? "check" : "lifebuoy"} size={14} />
        </span>
        <div className="w-head-text">
          <div className="w-title-line">
            <span className={`w-badge accent-${badgeAccent}`}>{badgeLabel}</span>
            {live.issueNumber ? (
              live.url ? (
                <a className="w-feedback-issue" href={live.url} target="_blank" rel="noreferrer">
                  #{live.issueNumber}
                </a>
              ) : (
                <span className="w-feedback-issue">#{live.issueNumber}</span>
              )
            ) : null}
            <span className="w-feedback-repo">{repo}</span>
          </div>
          {!editing ? (
            <div className="w-feedback-title">{live.title || "Support Feedback"}</div>
          ) : (
            <div className="w-feedback-title">File Support Report</div>
          )}
        </div>
        <WidgetDismissButton onDismiss={onDismiss} />
      </div>

      {editing ? (
        <div className="w-feedback-form">
          <input
            type="text"
            className="w-feedback-input"
            placeholder="Short title — e.g. Support backdrop blur filter"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
          />
          <div className="w-feedback-area-row">
            <span className="w-bar-label">Area</span>
            <select
              className="w-palette-select"
              value={draftArea}
              onChange={(e) => setDraftArea(e.target.value)}
            >
              {FEEDBACK_AREAS.map((areaOption) => (
                <option key={areaOption} value={areaOption}>
                  {areaOption}
                </option>
              ))}
            </select>
          </div>
          <textarea
            className="w-feedback-textarea"
            rows={3}
            placeholder="Describe the bug, missing primitive, or feature idea…"
            value={draftSummary}
            onChange={(e) => setDraftSummary(e.target.value)}
          />
          <div className="w-footer">
            <button
              type="button"
              className="w-btn primary"
              disabled={submitting || !draftTitle.trim() || !draftSummary.trim()}
              onClick={() => void submitDraft()}
            >
              {submitting ? "Filing…" : connection.mode === "sandbox" ? "File on GitHub ↗" : "File Report"}
            </button>
            {live.title.trim() ? (
              <button type="button" className="w-btn quiet" disabled={submitting} onClick={() => setEditing(false)}>
                Cancel
              </button>
            ) : onDismiss ? (
              <button type="button" className="w-btn quiet" disabled={submitting} onClick={onDismiss}>
                Cancel
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          {live.summary ? <p className="w-feedback-summary">{live.summary}</p> : null}

          {live.area || labels.length > 0 || live.via ? (
            <div className="w-feedback-meta">
              {live.area ? <span className="w-feedback-tag area">{live.area}</span> : null}
              {labels
                .filter((label) => label !== live.area)
                .map((label) => (
                  <span key={label} className="w-feedback-tag">
                    {label}
                  </span>
                ))}
              {live.via ? <span className="w-feedback-via">via {live.via}</span> : null}
            </div>
          ) : null}

          {live.reason && isReady && !openedOnGitHub ? (
            <div className="w-feedback-note">
              Auto-submit unavailable ({live.reason}) — click below to open the prefilled GitHub issue.
            </div>
          ) : null}

          {live.example ? (
            <div className="w-feedback-example">
              <button
                type="button"
                className="w-feedback-example-toggle"
                onClick={() => setShowExample((open) => !open)}
              >
                <Icon name={showExample ? "chevronDown" : "chevronRight"} size={11} />
                <span>Attached `.agim` / API sketch</span>
              </button>
              {showExample ? <pre className="w-feedback-code">{live.example}</pre> : null}
            </div>
          ) : null}

          <div className="w-footer">
            {isDraft ? (
              <button
                type="button"
                className="w-btn primary"
                disabled={submitting}
                onClick={() => void submitDraft()}
              >
                {submitting ? "Filing…" : "File Report"}
              </button>
            ) : null}

            {live.url ? (
              <a
                className={`w-btn${isDraft ? "" : isSubmitted ? " success" : " primary"}`}
                href={live.url}
                target="_blank"
                rel="noreferrer"
                onClick={() => {
                  if (isReady) setOpenedOnGitHub(true);
                }}
              >
                <span>
                  {isSubmitted
                    ? live.issueNumber
                      ? `View Issue #${live.issueNumber}`
                      : "View on GitHub"
                    : isReady
                      ? openedOnGitHub
                        ? "Open GitHub Issue"
                        : "File on GitHub"
                      : "Open on GitHub"}
                </span>
                <Icon name="external" size={11} />
              </a>
            ) : null}

            {isDraft ? (
              <button type="button" className="w-btn quiet" onClick={() => setEditing(true)}>
                Edit
              </button>
            ) : null}

            <button type="button" className="w-btn quiet" onClick={() => void copyPayload()}>
              <Icon name={copied ? "check" : "copy"} size={11} />
              <span>{copied ? "Copied" : isSubmitted && live.url ? "Copy link" : "Copy"}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* ==========================================================================
   Main Dispatcher
   ========================================================================== */

export function AgentWidgetCard({
  widget,
  widgetId,
  onDismiss,
}: {
  widget: AgentWidget;
  widgetId?: string;
  onDismiss?: () => void;
}): ReactElement {
  switch (widget.type) {
    case "preview":
      return <PreviewWidgetCard widget={widget} onDismiss={onDismiss} />;
    case "suggestions":
      return <SuggestionsWidgetCard widget={widget} onDismiss={onDismiss} />;
    case "tweak":
      return <TweakWidgetCard widget={widget} onDismiss={onDismiss} />;
    case "compare":
      return <CompareWidgetCard widget={widget} onDismiss={onDismiss} />;
    case "palette":
      return <PaletteWidgetCard widget={widget} onDismiss={onDismiss} />;
    case "summary":
      return <SummaryWidgetCard widget={widget} onDismiss={onDismiss} />;
    case "feedback":
      return <FeedbackWidgetCard widget={widget} widgetId={widgetId} onDismiss={onDismiss} />;
  }
}

export function buildFeedbackDraftWidget(doc?: WorkspaceDocument): FeedbackWidget {
  const area = !doc
    ? "studio"
    : isScene3D(doc)
      ? "scene3d"
      : doc.kind === "component"
        ? "components"
        : "web";
  return {
    type: "feedback",
    status: "draft",
    title: "",
    summary: "",
    area,
    repo: DEFAULT_FEEDBACK_REPO,
    labels: ["roadmap", area],
  };
}

/* ==========================================================================
   Smart Local Widget Generators (for Slash Commands & Instant Showcase)
   ========================================================================== */

export function buildPreviewWidget(doc: WorkspaceDocument): PreviewWidget {
  if (isScene3D(doc)) {
    const scene = doc.raw.scene3d as JsonObject;
    const states = isObject(scene.states) ? Object.keys(scene.states) : [];
    const actions = isObject(scene.actions) ? Object.keys(scene.actions) : [];
    return {
      type: "preview",
      doc: doc.name,
      title: doc.name,
      subtitle: "Drag to orbit live · tap states to spring-transition",
      badge: "3D Scene",
      accent: "purple",
      highlights: [
        `${states.length} 3D pose state${states.length === 1 ? "" : "s"}${states.length ? `: ${states.slice(0, 4).join(", ")}` : ""}`,
        actions.length > 0 ? `Actions: ${actions.join(", ")}` : "WebGL PBR + Apple SceneKit + Android Compose",
      ],
      actions: [
        { label: "Add showcase pose", icon: "sparkles", prompt: `Add a dynamic angled showcase state to ${doc.name} and present a comparison widget.` },
      ],
    };
  }
  if (doc.kind === "component") {
    const comp = (doc.raw.component ?? {}) as JsonObject;
    const states = isObject(comp.states) ? Object.keys(comp.states) : [];
    const timelines = isObject(comp.timelines) ? Object.keys(comp.timelines) : [];
    return {
      type: "preview",
      doc: doc.name,
      title: doc.name,
      subtitle: "Live interactive component — click it or switch states below",
      badge: "Component",
      accent: "purple",
      highlights: [
        states.length > 0 ? `States: ${states.join(", ")}` : "Single default state — ready for interactive states",
        timelines.length > 0 ? `Timelines: ${timelines.join(", ")}` : "Theme-aware Light & Dark rendering",
      ],
      actions: [
        { label: "Suggest polish", icon: "wand", prompt: `Inspect ${doc.name}, suggest 3 micro-interaction improvements with a suggestions widget, and let me pick.` },
      ],
    };
  }
  const timelines = isObject(doc.raw.timelines) ? Object.keys(doc.raw.timelines) : [];
  const firstTl = timelines[0];
  const tlObj = firstTl && isObject(doc.raw.timelines) ? (doc.raw.timelines as Record<string, JsonObject>)[firstTl] : undefined;
  const cues = Array.isArray(tlObj?.cues) ? tlObj.cues.length : 0;
  return {
    type: "preview",
    doc: doc.name,
    title: doc.name,
    subtitle: "Live playable stage — scrub frames, loop, or adjust speed",
    badge: "Animation",
    accent: "blue",
    timeline: firstTl,
    autoplay: true,
    loop: true,
    highlights: [
      `${timelines.length} timeline${timelines.length === 1 ? "" : "s"}${firstTl ? ` (${firstTl})` : ""}`,
      cues > 0 ? `${cues} haptic/sound cue${cues === 1 ? "" : "s"} synced to playback` : "No haptic cues yet — easy to add at peak motion",
    ],
    actions: [
      { label: "Make it snappier", icon: "zap", prompt: `Make ${doc.name} feel snappier with a crisp spring curve and send a live preview + tweak widget.` },
    ],
  };
}

export function buildTweakWidget(doc: WorkspaceDocument, _theme: Theme | null): TweakWidget {
  const controls: TweakControl[] = [];
  const targets = extractEasingTargets(doc);

  if (doc.kind === "animation") {
    const params = isObject(doc.raw.params) ? (doc.raw.params as Record<string, JsonObject>) : {};
    for (const [key, spec] of Object.entries(params).slice(0, 4)) {
      if (!isObject(spec) || typeof spec.default !== "number") continue;
      const def = spec.default;
      const { min, max, step } = smartParamBounds(def, spec);
      controls.push({
        id: `param_${key}`,
        label: key,
        targetLabel: `params.${key}`,
        kind: "slider",
        value: def,
        min,
        max,
        step,
        param: key,
      });
    }
  } else if (doc.kind === "component") {
    const comp = (doc.raw.component ?? {}) as JsonObject;
    const primary = findPrimaryVisualPart(comp);
    if (primary) {
      if (typeof primary.part.cornerRadius === "number") {
        controls.push({
          id: "part_radius",
          label: `${primary.name}.cornerRadius`,
          targetLabel: `parts.${primary.name}.cornerRadius`,
          kind: "slider",
          value: primary.part.cornerRadius,
          min: 0,
          max: 36,
          step: 0.5,
          unit: "pt",
          command: "component.setPart",
          args: { part: primary.name, field: "cornerRadius" },
          valueArg: "value",
        });
      }
      if (typeof primary.part.extrude === "number") {
        controls.push({
          id: "part_extrude",
          label: `${primary.name}.extrude`,
          targetLabel: `parts.${primary.name}.extrude`,
          kind: "slider",
          value: primary.part.extrude,
          min: 0,
          max: 16,
          step: 0.5,
          unit: "pt",
          command: "component.setPart",
          args: { part: primary.name, field: "extrude" },
          valueArg: "value",
        });
      }
      if (typeof primary.part.shadowOpacity === "number") {
        controls.push({
          id: "part_shadow",
          label: `${primary.name}.shadowOpacity`,
          targetLabel: `parts.${primary.name}.shadowOpacity`,
          kind: "slider",
          value: primary.part.shadowOpacity,
          min: 0,
          max: 0.8,
          step: 0.02,
          command: "component.setPart",
          args: { part: primary.name, field: "shadowOpacity" },
          valueArg: "value",
        });
      }
    }
  }

  if (targets.length > 0) {
    controls.push({
      id: "live_easing_tuner",
      label: "Easing curve",
      targetLabel: targets[0]!.detail,
      kind: "easing",
      value: targets[0]!.easing,
    });
  } else if (controls.length === 0) {
    controls.push({ id: "feel_curve", label: "Target easing feel", kind: "easing", value: "spring(0.82, 0.42)" });
  }

  return {
    type: "tweak",
    doc: doc.name,
    title: `Feel & Param Tuner · ${doc.name}`,
    subtitle: "Scrub the curve, pick a transition or timeline, and feel edits live",
    showPreview: true,
    controls,
  };
}

export function buildCompareWidget(doc: WorkspaceDocument): CompareWidget {
  if (doc.kind === "component") {
    const comp = (doc.raw.component ?? {}) as JsonObject;
    const states = isObject(comp.states) ? Object.keys(comp.states) : [];
    if (states.length >= 2) {
      return {
        type: "compare",
        doc: doc.name,
        title: `State Matrix · ${doc.name}`,
        subtitle: "Click any tile to focus that state on the Studio canvas",
        variants: [
          { label: "Default", badge: "Light", appearance: "light" },
          { label: "Default", badge: "Dark", appearance: "dark" },
          ...states.slice(0, 2).map((st) => ({ label: st, badge: "State", state: st })),
        ],
      };
    }
    return {
      type: "compare",
      doc: doc.name,
      title: `Light vs Dark · ${doc.name}`,
      subtitle: "Click either tile to switch Studio appearance",
      variants: [
        { label: "Light Mode", badge: "Light", appearance: "light" },
        { label: "Dark Mode", badge: "Dark", appearance: "dark" },
      ],
    };
  }
  if (isScene3D(doc)) {
    const scene = doc.raw.scene3d as JsonObject;
    const states = isObject(scene.states) ? Object.keys(scene.states) : [];
    const variants = states.length >= 2
      ? states.slice(0, 4).map((st) => ({ label: st, badge: "Pose", state: st }))
      : [
          { label: "Light Stage", badge: "Light", appearance: "light" as const },
          { label: "Dark Stage", badge: "Dark", appearance: "dark" as const },
        ];
    return {
      type: "compare",
      doc: doc.name,
      title: `3D Poses · ${doc.name}`,
      subtitle: "Orbit any mini stage or click to inspect",
      variants,
    };
  }
  const timelines = isObject(doc.raw.timelines) ? (doc.raw.timelines as Record<string, JsonObject>) : {};
  const firstTl = Object.keys(timelines)[0];
  const dur = typeof timelines[firstTl ?? ""]?.duration === "number" ? Number(timelines[firstTl!]!.duration) : 60;
  return {
    type: "compare",
    doc: doc.name,
    title: `Key Moments · ${doc.name}`,
    subtitle: "Inspect start, midpoint, and landing frames side-by-side",
    variants: [
      { label: "Launch", badge: "0f", timeline: firstTl, frame: 0 },
      { label: "Peak", badge: `${Math.round(dur * 0.5)}f`, timeline: firstTl, frame: Math.round(dur * 0.5) },
      { label: "Landing", badge: `${Math.round(dur * 0.85)}f`, timeline: firstTl, frame: Math.round(dur * 0.85) },
      { label: "Rest", badge: `${Math.round(dur)}f`, timeline: firstTl, frame: Math.round(dur) },
    ],
  };
}

export function buildSuggestionsWidget(doc: WorkspaceDocument): SuggestionsWidget {
  if (isScene3D(doc)) {
    return {
      type: "suggestions",
      doc: doc.name,
      title: `Ideas for ${doc.name}`,
      subtitle: "Click any suggestion to explore with the Agent",
      items: [
        { label: "Add hero showcase pose", description: "Dramatic tilted 3/4 angle with soft spring settle", icon: "cube", accent: "purple", prompt: `Add a dramatic 3/4 showcase pose state to ${doc.name}, wire a spring transition, and present a live preview widget.` },
        { label: "Boost ground shadow depth", description: "Make lift-reactive contact shadow feel grounded", icon: "sparkles", accent: "blue", prompt: `Tune the ground contact shadow on ${doc.name} for richer depth and show a before/after summary widget.` },
        { label: "Compare all 3D poses", description: "Render every state side by side in Light & Dark", icon: "compare", accent: "pink", prompt: `Render all states of ${doc.name} side by side and send a compare widget.` },
      ],
    };
  }
  if (doc.kind === "component") {
    return {
      type: "suggestions",
      doc: doc.name,
      title: `Level up ${doc.name}`,
      subtitle: "Pick a direction — Agent stages changes for you to review",
      items: [
        { label: "Juicier press spring", description: "Tighter tactile squish + crisp spring rebound", icon: "zap", accent: "purple", prompt: `Make the pressed state and transition on ${doc.name} feel more tactile and springy, then present a live preview + tweak widget.` },
        { label: "Add a loading state", description: "Shimmer or gentle pulse state ready for async actions", icon: "sparkles", accent: "blue", prompt: `Add a clean loading state to ${doc.name} using theme tokens and present a compare widget.` },
        { label: "Audit Light & Dark contrast", description: "Check surface tokens and polish dark appearance", icon: "palette", accent: "orange", prompt: `Review ${doc.name} in Light and Dark mode, suggest any token improvements via a palette widget.` },
      ],
    };
  }
  return {
    type: "suggestions",
    doc: doc.name,
    title: `Polish ${doc.name}`,
    subtitle: "Interactive motion ideas for your animation",
    items: [
      { label: "Heavier anticipation + settle", description: "Add snappy spring overshoot on the landing beat", icon: "curve", accent: "purple", prompt: `Make ${doc.name} land with a heavier, more satisfying spring overshoot and send a live preview + tweak widget.` },
      { label: "Sync a haptic cue at peak", description: "Fire a tactile cue right where the action hits", icon: "zap", accent: "green", prompt: `Add a well-timed haptic cue at the peak moment of ${doc.name} and show where it lands.` },
      { label: "Explore 3 timing variations", description: "Compare Snappy, Playful, and Dramatic curves", icon: "sliders", accent: "blue", prompt: `Send a tweak widget for ${doc.name} so I can experiment with easing curves and params live.` },
    ],
  };
}

export function buildPaletteWidget(theme: Theme | null, doc?: WorkspaceDocument): PaletteWidget {
  const all = theme ? Object.keys(theme.colors) : [];
  const has = (t: string) => Boolean(theme && t in theme.colors);
  const preferred = all.filter((k) =>
    k.includes("accents.") || k.includes("button.primary") || k.includes("status.feedback"),
  );
  const tokens = (preferred.length >= 6 ? preferred : all).slice(0, 8);
  const presets: PaletteOption[] = [];
  if (has("shared.button.primaryBackground")) {
    presets.push({
      id: "brainblast-blue",
      label: "Brainblast Blue",
      description: "Signature primary CTA face, deep blue ledge & clean card surface",
      colors: [
        { role: "Primary", token: "shared.button.primaryBackground" },
        { role: "Surface", token: "shared.surfaces.card" },
        { role: "Ledge", token: has("shared.button.selectedBackground") ? "shared.button.selectedBackground" : "shared.accents.blue.deep" },
        { role: "Text", token: "shared.text.primary" },
      ],
      radius: theme?.radii && "radius.button" in theme.radii ? "radius.button" : undefined,
      spacing: theme?.spacing && "space.card" in theme.spacing ? "space.card" : undefined,
      shadow: theme?.shadows && "shadow.depthButton" in theme.shadows ? "shadow.depthButton" : undefined,
      motion: theme?.motion && "motion.press" in theme.motion ? "motion.press" : undefined,
    });
  }
  if (has("shared.status.answer.correct") || has("shared.accents.green.base")) {
    presets.push({
      id: "emerald-victory",
      label: "Emerald Victory",
      description: "Celebratory green highlight with soft tint & crisp feedback contrast",
      colors: [
        { role: "Primary", token: has("shared.status.answer.correct") ? "shared.status.answer.correct" : "shared.accents.green.base" },
        { role: "Surface", token: has("shared.status.feedback.successBackground") ? "shared.status.feedback.successBackground" : "shared.surfaces.card" },
        { role: "Ledge", token: has("shared.accents.green.deep") ? "shared.accents.green.deep" : "shared.status.feedback.successMark" },
        { role: "Text", token: "shared.text.primary" },
      ],
      radius: theme?.radii && "radius.card" in theme.radii ? "radius.card" : undefined,
      spacing: theme?.spacing && "space.card" in theme.spacing ? "space.card" : undefined,
      shadow: theme?.shadows && "shadow.chip" in theme.shadows ? "shadow.chip" : undefined,
      motion: theme?.motion && "motion.optionPress" in theme.motion ? "motion.optionPress" : undefined,
    });
  }
  if (has("shared.accents.orange.base") || has("shared.status.feedback.warning")) {
    presets.push({
      id: "sunset-streak",
      label: "Sunset Streak",
      description: "Warm orange & gold streak energy for badges, milestones & rewards",
      colors: [
        { role: "Primary", token: has("shared.accents.orange.base") ? "shared.accents.orange.base" : "shared.status.feedback.warning" },
        { role: "Surface", token: "shared.surfaces.card" },
        { role: "Accent", token: has("shared.status.feedback.warning") ? "shared.status.feedback.warning" : "shared.accents.orange.base" },
        { role: "Text", token: "shared.text.primary" },
      ],
      radius: theme?.radii && "radius.cardLarge" in theme.radii ? "radius.cardLarge" : undefined,
      spacing: theme?.spacing && "space.md" in theme.spacing ? "space.md" : undefined,
      shadow: theme?.shadows && "shadow.banner" in theme.shadows ? "shadow.banner" : undefined,
      motion: theme?.motion && "motion.cardRelease" in theme.motion ? "motion.cardRelease" : undefined,
    });
  }
  if (has("shared.accents.purple.base") || has("shared.selection.tint")) {
    presets.push({
      id: "royal-violet",
      label: "Royal Violet",
      description: "Playful purple & elevated card tone for special unlocks and tutor UI",
      colors: [
        { role: "Primary", token: has("shared.accents.purple.base") ? "shared.accents.purple.base" : "shared.selection.tint" },
        { role: "Surface", token: "shared.surfaces.elevated" },
        { role: "Accent", token: has("shared.selection.tint") ? "shared.selection.tint" : "shared.accents.purple.base" },
        { role: "Text", token: "shared.text.primary" },
      ],
      radius: theme?.radii && "radius.banner" in theme.radii ? "radius.banner" : undefined,
      spacing: theme?.spacing && "space.card" in theme.spacing ? "space.card" : undefined,
      shadow: theme?.shadows && "shadow.popover" in theme.shadows ? "shadow.popover" : undefined,
      motion: theme?.motion && "motion.chipRelease" in theme.motion ? "motion.chipRelease" : undefined,
    });
  }
  return {
    type: "palette",
    title: "Design System Palettes",
    subtitle: doc?.kind === "component" ? `Pick a prefilled palette for ${doc.name}, customize roles, or make your own` : "Pick a prefilled palette, customize tokens & scales, or create your own",
    doc: doc?.name,
    tokens,
    ...(presets.length > 0 ? { presets } : {}),
    allowCustom: true,
  };
}
