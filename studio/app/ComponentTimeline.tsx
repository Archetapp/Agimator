import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import {
  DomComponent,
  checkDocument,
  componentTimelineCues,
  prepareComponentTimeline,
  resolveProps,
  sampleComponentPathTrack,
  sampleTrack,
  themeColor,
  themeColorResolver,
  type ComponentTimeline,
  type Document,
  type PropValue,
  type RawComponent,
  type Theme,
} from "../../web/src/index.js";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { dragFrames } from "./Bottom.js";
import { autoComponentZoom, isCompactComponent } from "./component-preview.js";
import { EasingPicker } from "./EasingPicker.js";
import { Group, ValueField, formatValue } from "./fields.js";
import { Icon } from "./icons.js";
import { InteractivePreviewGroup } from "./Inspector.js";
import { replay, seekFrame, setActivePlayable, type Playable } from "./playback.js";
import { current, openMenu, openPalette, run, select, toast, update, useStudio, type MenuItem } from "./store.js";
import { cssColor, webTextStyle } from "./theme-css.js";

const EASINGS = ["linear", "easeIn", "easeOut", "easeInOut", "quadIn", "quadOut", "spring(0.6)", "hold"];
/** Room above the component for timelines that throw or drop it in, in points. */
const HEADROOM = 160;

/** A component document's timelines (spec/components.md §7.1). */
export function componentTimelines(document: WorkspaceDocument | undefined): Record<string, JsonObject> {
  const component = document?.raw.component;
  return isObject(component) && isObject(component.timelines) ? (component.timelines as Record<string, JsonObject>) : {};
}

/** The props a component timeline is previewed with: sample text, the timeline's `with` defaults, and any editor preview overrides. */
function previewProps(document: WorkspaceDocument, timelineName?: string): Record<string, PropValue> {
  const declared = ((document.raw.component as JsonObject).props ?? {}) as Record<string, JsonObject>;
  const props: Record<string, PropValue> = {};
  for (const [name, prop] of Object.entries(declared)) if (prop.type === "text" && prop.default === undefined) props[name] = name === "title" || name === "label" ? "UNLOCK NOW" : "Text";
  const rawTimeline = timelineName ? componentTimelines(document)[timelineName] : undefined;
  const withProps = isObject(rawTimeline?.with) ? (rawTimeline.with as Record<string, PropValue>) : {};
  return { ...props, ...withProps, ...((current().previewProps[document.name] ?? {}) as Record<string, PropValue>) };
}

function prepare(document: WorkspaceDocument, name: string): ComponentTimeline | null {
  try {
    const component = document.raw.component as unknown as RawComponent;
    return prepareComponentTimeline(component, resolveProps(component, previewProps(document, name)), name, Number(document.raw.fps ?? 60));
  } catch {
    return null;
  }
}

/** Plays a component timeline on the real component, once per appearance, for the transport. */
class ComponentTimelinePlayer implements Playable {
  frame = 0;
  private request = 0;
  private lastCue = -1;

  constructor(
    private readonly getComponents: () => DomComponent[],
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
    const exactScrub = !current().playing;
    for (const component of this.getComponents()) {
      if (exactScrub) component.clearTimelineBlend();
      component.showTimelineFrame(this.timeline.name, this.frame);
    }
  }

  play(from: number, onEnd: () => void): void {
    this.pause();
    const { duration, fps, loop } = this.timeline;
    let start = performance.now() - ((from >= duration ? 0 : from) / fps) * 1000;
    this.lastCue = from >= duration || from <= 0 ? -1 : from;
    const step = () => {
      let frame = ((performance.now() - start) / 1000) * fps;
      if (loop && duration > 0 && frame >= duration) {
        this.toastCues(duration);
        this.lastCue = -1;
        const laps = Math.floor(frame / duration);
        start += ((laps * duration) / fps) * 1000;
        frame -= laps * duration;
      }
      this.show(frame);
      this.toastCues(this.frame);
      if (!loop && frame >= duration) return onEnd();
      this.request = requestAnimationFrame(step);
    };
    step();
  }

  private toastCues(upTo: number): void {
    for (const cue of componentTimelineCues(this.timeline, this.lastCue, upTo)) toast(`cue ${cue.emit}${cue.value !== undefined ? ` ${cue.value}` : ""} at ${cue.frame.toFixed(1)}`);
    this.lastCue = upTo;
  }

  pause(): void {
    cancelAnimationFrame(this.request);
  }
}

function surfaceColor(theme: Theme, token: string, appearance: "light" | "dark"): string {
  const value = themeColor(theme, token, appearance);
  return value ? cssColor(value) : "transparent";
}

/** A component's timeline on the canvas: Light and Dark live artboards at the playhead. */
export function ComponentTimelineCanvas({ document, name }: { document: WorkspaceDocument; name: string }): ReactElement {
  const { theme, selection, frame, playing, previewProps: preview, componentZoom, draft, layoutDirection } = useStudio();
  const slots = useRef<Array<HTMLDivElement | null>>([]);
  const componentsRef = useRef<DomComponent[]>([]);
  const player = useRef<ComponentTimelinePlayer | null>(null);
  const prevDocRef = useRef<string | null>(null);
  const prevTimelineRef = useRef<string | null>(null);
  const rawDoc = draft?.doc === document.name ? { ...document, raw: draft.raw } : document;
  const source = JSON.stringify(rawDoc.raw);
  const allTimelines = Object.keys(componentTimelines(rawDoc));
  const compObj = isObject(rawDoc.raw.component) ? (rawDoc.raw.component as JsonObject) : undefined;
  const states = isObject(compObj?.states) ? Object.keys(compObj.states as JsonObject) : [];
  const effectiveZoom = componentZoom ?? autoComponentZoom(compObj);
  const compact = isCompactComponent(compObj);
  const topPad = compact ? Math.max(36, Math.round(effectiveZoom * 20)) : HEADROOM;
  const resolvedProps = previewProps(rawDoc, name);
  const propsKey = JSON.stringify(resolvedProps);

  // Mount live Light & Dark DomComponent instances once per (source, theme) so changing
  // props, states, or switching timelines preserves real spring/easing state transitions.
  useEffect(() => {
    const { doc } = checkDocument(rawDoc.raw);
    if (!doc || !theme) return;
    const components = (["light", "dark"] as const).map((appearance, index) => {
      const component = new DomComponent(doc as Document, {
        props: previewProps(rawDoc, name),
        theme,
        resolveColor: themeColorResolver(theme, appearance),
        resolveTextStyle: (token) => webTextStyle(theme, token),
        layoutDirection,
        reduceMotion: Boolean(draft),
      });
      component.mount(slots.current[index]!);
      component.showState(current().selection.state);
      return component;
    });
    componentsRef.current = components;
    return () => {
      for (const component of components) component.destroy();
      if (componentsRef.current === components) componentsRef.current = [];
    };
  }, [source, theme]);

  useEffect(() => {
    for (const component of componentsRef.current) component.setLayoutDirection(layoutDirection);
  }, [layoutDirection]);

  // Update props & forced state in place so Interactive Preview changes and state pills
  // animate smoothly via declared transitions without remounting or stopping playback.
  useEffect(() => {
    const components = componentsRef.current;
    if (components.length === 0) return;
    for (const component of components) {
      component.setProps(resolvedProps);
      component.showState(selection.state);
    }
    const updatedTimeline = prepare(rawDoc, name);
    if (updatedTimeline && player.current) {
      player.current.setTimeline(updatedTimeline);
      if (!current().playing) player.current.show(current().frame);
    }
  }, [propsKey, selection.state, source, name]);

  // Register the active timeline Playable; when switching timelines mid-playback,
  // smoothly cross-fade from the outgoing pose into the incoming animation.
  useEffect(() => {
    const timeline = prepare(rawDoc, name);
    if (!timeline || !theme) return;
    const switchedTimelineLive =
      prevDocRef.current === document.name &&
      prevTimelineRef.current !== null &&
      prevTimelineRef.current !== name &&
      current().playing;
    if (switchedTimelineLive) {
      for (const component of componentsRef.current) component.blendFromCurrent(180);
    }
    prevDocRef.current = document.name;
    prevTimelineRef.current = name;

    const created = new ComponentTimelinePlayer(() => componentsRef.current, timeline);
    player.current = created;
    setActivePlayable(created);
    if (!current().playing) created.show(current().frame);
    return () => {
      created.pause();
      setActivePlayable(null, created);
      if (player.current === created) player.current = null;
    };
  }, [document.name, name, source, theme]);

  useEffect(() => {
    if (!playing) player.current?.show(frame);
  }, [frame, playing]);

  if (!theme) return <div className="note" style={{ padding: 24 }}>No theme loaded.</div>;
  return (
    <>
      <div className="canvas-tools">
        {allTimelines.length > 1 ? (
          <span className="seg">
            {allTimelines.map((tl) => (
              <button key={tl} className={tl === name ? "on" : ""} onClick={() => select({ timeline: tl, track: null, key: null, cue: null })}>
                {tl}
              </button>
            ))}
          </span>
        ) : (
          <span className="code-pill">{name}</span>
        )}
        <button className="chip" onClick={() => replay()}>
          <Icon name="refresh" size={12} /> Replay
        </button>
        <span className="spacer" />
        <span className="seg" title="Preview zoom">
          {([1, 2, 3, 4] as const).map((z) => (
            <button key={z} className={effectiveZoom === z ? "on" : ""} onClick={() => update({ componentZoom: z })}>
              {z}×
            </button>
          ))}
        </span>
        <button className="chip" onClick={() => update({ area: "library", componentBottomTab: "states" })}>
          <Icon name="components" size={12} /> Edit {document.name} Looks
        </button>
      </div>
      {states.length > 1 ? (
        <div className="variant-props-strip" aria-label="Component states and transitions">
          <span className="variant-props-label">State</span>
          <button
            type="button"
            className={`variant-bool-chip${selection.state === null ? " on" : ""}`}
            title="Drive state live from props and pointer interaction"
            onClick={() => select({ state: null })}
          >
            Live
          </button>
          {states.map((st) => (
            <button
              key={st}
              type="button"
              className={`variant-bool-chip${selection.state === st ? " on" : ""}`}
              title={`Transition to "${st}" state`}
              onClick={() => select({ state: st })}
            >
              {st}
            </button>
          ))}
        </div>
      ) : null}
      <div
        className="canvas-scroll"
        onPointerDown={() => select({ part: null, track: null, key: null, cue: null })}
      >
        <div className="surfaces">
          {(["light", "dark"] as const).map((appearance, index) => (
            <div key={appearance} className="surface" style={{ background: surfaceColor(theme, "shared.surfaces.page", appearance), overflow: "visible" }}>
              <div className="surface-head">
                <span className="label" style={{ color: surfaceColor(theme, "shared.text.slate", appearance) }}>
                  <span className="surface-dot" style={{ background: appearance === "light" ? "#f59e0b" : "#6366f1" }} />
                  {appearance === "light" ? "Light" : "Dark"} · {name} · f{frame.toFixed(0)}
                </span>
                {effectiveZoom !== 1 ? (
                  <span className="note" style={{ fontSize: 10, opacity: 0.75 }}>
                    {effectiveZoom}×
                  </span>
                ) : null}
              </div>
              <div className="slot-wrap" style={{ marginTop: topPad, marginBottom: compact ? topPad : 24 }}>
                <div
                  className="slot"
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    ...(effectiveZoom === 1 ? {} : { transform: `scale(${effectiveZoom})`, transformOrigin: "center center" }),
                  }}
                  ref={(element) => {
                    slots.current[index] = element;
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** The timeline panel for a component timeline: tracks on its parts' fields, draggable keys, and cues. */
export function ComponentTimelinePanel({ document, name }: { document: WorkspaceDocument; name: string }): ReactElement {
  const { selection, frame } = useStudio();
  const lane = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [dragging, setDragging] = useState<{ kind: "key" | "cue"; track: number; index: number; frame: number } | null>(null);
  const raw = componentTimelines(document)[name];
  const hasRaw = Boolean(raw);
  useEffect(() => {
    const el = lane.current;
    if (!el) return;
    setWidth(el.clientWidth || 600);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth || 600));
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasRaw]);

  const prepared = prepare(document, name);
  const duration = Math.max(prepared?.duration ?? (typeof raw?.duration === "number" ? raw.duration : 60), 1);
  const fps = Number(document.raw.fps ?? 60);
  const x = (at: number) => 14 + (at / duration) * (width - 28);
  const toFrame = (clientX: number) => {
    const box = lane.current!.getBoundingClientRect();
    const laneWidth = box.width || width;
    return Math.max(0, Math.min(duration, Math.round(((clientX - box.left - 14) / Math.max(1, laneWidth - 28)) * duration)));
  };
  const base = { doc: document.name, timeline: name };
  if (!raw) return <div className="note" style={{ padding: 14 }}>No timeline named {name}.</div>;
  const tracks = (raw.tracks ?? []) as JsonObject[];
  const cues = (raw.cues ?? []) as JsonObject[];
  const step = duration > 120 ? 20 : duration > 60 ? 10 : 5;
  const keysOf = (track: number) => ((tracks[track]?.keys ?? []) as Json[][]).map((key) => [...key]);
  const setKeys = (track: number, keys: Json[][], selectFrame?: number) => {
    const sorted = keys
      .map((key, index) => ({ key, index, at: typeof key[0] === "number" ? key[0] : (prepared?.tracks[track]?.keys[index]?.frame ?? 0) }))
      .sort((a, b) => a.at - b.at);
    void run("component.setTrack", { ...base, track, keys: sorted.map((entry) => entry.key) }).then((outcome) => {
      if (outcome && selectFrame !== undefined) select({ track, key: sorted.findIndex((entry) => entry.at === selectFrame), cue: null });
      else if (!outcome) update({ draft: null });
    });
  };
  const keyMenu = (track: number, key: number): MenuItem[] => [
    {
      label: "Easing",
      items: EASINGS.map((easing) => ({
        label: easing,
        run: () => {
          const keys = keysOf(track);
          keys[key] = easing === "linear" ? keys[key]!.slice(0, 2) : [keys[key]![0]!, keys[key]![1]!, easing];
          setKeys(track, keys);
        },
      })),
    },
    {
      label: "Delete key",
      danger: true,
      run: () => {
        const keys = keysOf(track).filter((_, index) => index !== key);
        if (keys.length === 0) void run("component.removeTrack", { ...base, track }).then(() => select({ track: null, key: null }));
        else setKeys(track, keys);
        select({ key: null });
      },
    },
  ];
  const scrubAt = (at: number) => {
    const st = current();
    if (
      st.area === "library" &&
      (st.componentPreview?.doc !== document.name || st.componentPreview.timeline !== name || st.componentPreview.playing)
    ) {
      update({
        componentPreview: {
          doc: document.name,
          timeline: name,
          playing: false,
          loop: st.loop,
          runId: 0,
          targetKey: null,
        },
      });
    }
    seekFrame(at);
  };
  const scrubLanePointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest(".key, .cue")) return;
    dragFrames(event, toFrame, scrubAt, scrubAt, { immediate: true, preventDefault: false });
  };
  return (
    <div className="tracks">
      <div className="track-row ruler">
        <div className="lab">
          <b>{name}</b>
          <span className="muted" style={{ marginLeft: "auto", fontFamily: "var(--s-mono)", fontSize: 10 }}>
            {+duration.toFixed(1)}f · {(duration / fps).toFixed(2)}s
          </span>
        </div>
        <div
          className="lane"
          ref={lane}
          onPointerDown={(event) => {
            if (event.button === 0) dragFrames(event, toFrame, scrubAt, scrubAt, { immediate: true });
          }}
        >
          {Array.from({ length: Math.floor(duration / step) + 1 }, (_, index) => index * step).map((at) => (
            <span key={at} className="tick" style={{ left: x(at) }}>
              {at}
            </span>
          ))}
        </div>
      </div>
      {tracks.map((track, trackIndex) => {
        const hasRepeat = isObject(track.repeat);
        const isPathTrack = String(track.field) === "d";
        const preparedTrack = hasRepeat || isPathTrack ? undefined : prepared?.tracks.find((candidate) => candidate.target === String(track.part) && candidate.prop === String(track.field));
        const preparedPathTrack = hasRepeat || !isPathTrack ? undefined : prepared?.pathTracks?.find((candidate) => candidate.target === String(track.part));
        const frames = (track.keys as Json[][]).map((key, keyIndex) =>
          dragging?.kind === "key" && dragging.track === trackIndex && dragging.index === keyIndex
            ? dragging.frame
            : (preparedTrack?.keys[keyIndex]?.frame ?? preparedPathTrack?.keys[keyIndex]?.frame ?? (typeof key[0] === "number" ? key[0] : 0)),
        );
        return (
          <div className="track-row" key={trackIndex}>
            <div
              className={`lab${selection.track === trackIndex && selection.key === null ? " on" : ""}`}
              title={String(track.doc ?? "")}
              onClick={() => select({ track: trackIndex, key: null, cue: null })}
              onContextMenu={(event) =>
                openMenu(event, [{ label: "Delete track", danger: true, run: () => void run("component.removeTrack", { ...base, track: trackIndex }).then(() => select({ track: null, key: null })) }])
              }
            >
              <span className="muted">{String(track.part)}</span>
              <b>{String(track.field)}</b>
              {hasRepeat ? <span className="meta" title="Repeated track">×</span> : null}
            </div>
            <div
              className="lane"
              onPointerDown={scrubLanePointerDown}
              onDoubleClick={(event) => {
                const at = toFrame(event.clientX);
                const value: Json = isPathTrack
                  ? (preparedPathTrack && prepared ? sampleComponentPathTrack(preparedPathTrack, at, prepared.fps) : String((track.keys as Json[][])[0]?.[1] ?? "M0 0 Z"))
                  : (preparedTrack && prepared ? round(sampleTrack(preparedTrack, at, prepared.fps) as number) : 0);
                setKeys(trackIndex, [...keysOf(trackIndex), [at, value]], at);
              }}
            >
              {frames.slice(0, -1).map((at, index) =>
                ((track.keys as Json[][])[index]![2] ?? "") !== "hold" ? (
                  <span key={`s${index}`} className="span" style={{ left: x(at), width: Math.max(0, x(frames[index + 1]!) - x(at)) }} />
                ) : null,
              )}
              {frames.map((at, keyIndex) => (
                <span
                  key={keyIndex}
                  className={`key${selection.track === trackIndex && selection.key === keyIndex ? " on" : ""}`}
                  style={{ left: x(at) }}
                  title={`${formatValue((track.keys as Json[][])[keyIndex]![1])} at ${formatValue((track.keys as Json[][])[keyIndex]![0])}${(track.keys as Json[][])[keyIndex]![2] ? `, ${String((track.keys as Json[][])[keyIndex]![2])}` : ""}`}
                  onContextMenu={(event) => openMenu(event, keyMenu(trackIndex, keyIndex))}
                  onPointerDown={(event) => {
                    select({ track: trackIndex, key: keyIndex, cue: null });
                    dragFrames(
                      event,
                      toFrame,
                      (next) => {
                        setDragging({ kind: "key", track: trackIndex, index: keyIndex, frame: next });
                        const cloned = structuredClone(document.raw) as JsonObject;
                        const comp = cloned.component as JsonObject;
                        const tls = comp.timelines as Record<string, JsonObject>;
                        const tr = (tls[name]!.tracks as JsonObject[])[trackIndex]!;
                        const nextKeys = (tr.keys as Json[][]).map((k) => [...k]);
                        nextKeys[keyIndex]![0] = next;
                        const sorted = nextKeys
                          .map((key, idx) => ({
                            key,
                            at: typeof key[0] === "number" ? key[0] : (prepared?.tracks[trackIndex]?.keys[idx]?.frame ?? 0),
                          }))
                          .sort((a, b) => a.at - b.at);
                        tr.keys = sorted.map((entry) => entry.key);
                        update({ draft: { doc: document.name, raw: cloned } });
                      },
                      (next, moved) => {
                        setDragging(null);
                        if (!moved) {
                          update({ draft: null });
                          return;
                        }
                        const keys = keysOf(trackIndex);
                        keys[keyIndex]![0] = next;
                        setKeys(trackIndex, keys, next);
                      },
                    );
                  }}
                />
              ))}
            </div>
          </div>
        );
      })}
      <div className="track-row">
        <div className="lab">
          <Icon name="sparkles" size={11} />
          <span className="muted">cues</span>
        </div>
        <div className="lane" onPointerDown={scrubLanePointerDown} onDoubleClick={(event) => openPalette("component.addCue", { ...base, at: toFrame(event.clientX) })}>
          {cues.map((cue, index) => {
            const at = dragging?.kind === "cue" && dragging.index === index ? dragging.frame : (prepared?.cues.find((item) => item.order === index)?.frame ?? (typeof cue.at === "number" ? cue.at : 0));
            return (
              <span
                key={index}
                className={`cue${selection.cue === index ? " on" : ""}`}
                style={{ left: x(at) }}
                title={`${String(cue.emit)}${cue.value !== undefined ? ` ${String(cue.value)}` : ""} at ${formatValue(cue.at ?? 0)}`}
                onContextMenu={(event) =>
                  openMenu(event, [{ label: "Delete cue", danger: true, run: () => void run("component.removeCue", { ...base, cue: index }).then(() => select({ cue: null })) }])
                }
                onPointerDown={(event) => {
                  select({ cue: index, track: null, key: null });
                  dragFrames(
                    event,
                    toFrame,
                    (next) => setDragging({ kind: "cue", track: -1, index, frame: next }),
                    (next, moved) => {
                      setDragging(null);
                      if (moved) void run("component.setCue", { ...base, cue: index, at: next }).then((outcome) => outcome && select({ cue: outcome.result as number }));
                    },
                  );
                }}
              >
                {String(cue.emit)}
              </span>
            );
          })}
        </div>
      </div>
      <div className="playhead" style={{ left: 216 + x(frame) }} />
    </div>
  );
}

/** The inspector for a component timeline: duration, params, key with visual easing curve, and cues. */
export function ComponentTimelineInspector({ document, name, inline = false }: { document: WorkspaceDocument; name: string; inline?: boolean }): ReactElement {
  const { selection } = useStudio();
  const raw = componentTimelines(document)[name];
  if (!raw) return <div className="note">No timeline named {name}.</div>;
  const base = { doc: document.name, timeline: name };
  const params = isObject(raw.params) ? (raw.params as Record<string, JsonObject>) : {};
  const tracks = (raw.tracks ?? []) as JsonObject[];
  const track = selection.track !== null ? tracks[selection.track] : undefined;
  const keys = (track?.keys ?? []) as Json[][];
  const key = selection.key !== null ? keys[selection.key] : undefined;
  const cue = selection.cue !== null ? ((raw.cues ?? []) as JsonObject[])[selection.cue] : undefined;
  const prepared = prepare(document, name);
  const fps = Number(document.raw.fps ?? 60);
  const durEval = prepared ? `${+prepared.duration.toFixed(1)}f · ${(prepared.duration / fps).toFixed(2)}s` : undefined;

  const setKey = (index: 0 | 1 | 2, value: Json) => {
    if (selection.track === null || selection.key === null) return;
    const next = keys.map((entry) => [...entry]);
    next[selection.key]![index] = value;
    if (index === 2 && (value === "" || value === null)) next[selection.key] = next[selection.key]!.slice(0, 2);
    void run("component.setTrack", { ...base, track: selection.track, keys: next }).then((ok) => {
      if (!ok) update({ draft: null });
    });
  };

  const previewKey = (index: 0 | 1, value: Json | undefined) => {
    if (value === undefined || selection.track === null || selection.key === null) {
      update({ draft: null });
      return;
    }
    const cloned = structuredClone(document.raw) as JsonObject;
    const comp = cloned.component as JsonObject;
    const tls = comp.timelines as Record<string, JsonObject>;
    const tr = (tls[name]!.tracks as JsonObject[])[selection.track]!;
    const nextKeys = (tr.keys as Json[][]).map((entry) => [...entry]);
    nextKeys[selection.key]![index] = value;
    tr.keys = nextKeys;
    update({ draft: { doc: document.name, raw: cloned } });
  };

  return (
    <>
      <div className="title-row">
        <span className="title-icon">
          <Icon name="timeline" size={14} />
        </span>
        <b>{name}</b>
        <span className="title-badge">{document.name}</span>
        {inline ? (
          <button
            type="button"
            className="chip"
            style={{ padding: "2px 7px", fontSize: 10.5 }}
            title="Return to component properties"
            onClick={() => select({ track: null, key: null, cue: null })}
          >
            ← Component
          </button>
        ) : null}
      </div>
      <div className="note">{String(raw.doc ?? "") || "Component timeline."}</div>

      {!inline ? <InteractivePreviewGroup document={document} /> : null}

      {track && key ? (
        <Group title={`Keyframe · ${String(track.part)}.${String(track.field)}`}>
          {track.doc ? <div className="note">{String(track.doc)}</div> : null}
          <ValueField label="at (frame)" value={key[0]} onPreview={(v) => previewKey(0, v)} onCommit={(value) => setKey(0, value)} hint="Frame, or an expression like 44*0.5" />
          <ValueField
            label="value"
            value={key[1]}
            onPreview={(v) => previewKey(1, v)}
            onCommit={(value) => setKey(1, value)}
            hint={String(track.field) === "d" ? "SVG path data starting with M" : "Number or expression over props and params"}
          />
          <EasingPicker value={String(key[2] ?? "")} onCommit={(easing) => setKey(2, easing)} />
        </Group>
      ) : null}

      {cue ? (
        <Group title="Cue Event" action="Delete" onAction={() => void run("component.removeCue", { ...base, cue: selection.cue! }).then(() => select({ cue: null }))}>
          <ValueField label="emit" value={cue.emit} onCommit={(value) => void run("component.setCue", { ...base, cue: selection.cue!, emit: String(value) })} />
          <ValueField label="at (frame)" value={cue.at} onCommit={(value) => void run("component.setCue", { ...base, cue: selection.cue!, at: value })} />
          <ValueField label="value" value={cue.value ?? null} onCommit={(value) => void run("component.setCue", { ...base, cue: selection.cue!, value })} hint="Number passed to host, e.g. haptic intensity" />
        </Group>
      ) : null}

      <Group title="Timeline Settings" action="+ Param" onAction={() => openPalette("component.setTimeline", { ...base })}>
        <ValueField label="duration" value={raw.duration} evaluated={durEval} onCommit={(value) => void run("component.setTimeline", { ...base, duration: value })} hint="Frames, or an expression like 0.9 * fps" />
        {Object.entries(params).map(([param, spec]) => (
          <ValueField
            key={param}
            label={param}
            value={spec.default}
            onCommit={(value) => void run("component.setTimeline", { ...base, param, default: value })}
            hint={String(spec.doc ?? "Param passed by host when played")}
          />
        ))}
      </Group>

      {!track && !cue ? <div className="note">Select a key or cue in the timeline below to inspect its value and motion curve.</div> : null}
    </>
  );
}
