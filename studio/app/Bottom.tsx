import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { checkDocument, sampleTrack, tryPrepareTimeline, type Timeline } from "../../web/src/index.js";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { ComponentTimelinePanel, componentTimelines } from "./ComponentTimeline.js";
import { CurveGraphEditor } from "./EasingPicker.js";
import { formatValue, parseValue } from "./fields.js";
import { Icon } from "./icons.js";
import { seekFrame, stopPlayback, togglePlay } from "./playback.js";
import { current, openMenu, openPalette, run, select, update, useStudio, type MenuItem } from "./store.js";

const EASINGS = ["linear", "easeIn", "easeOut", "easeInOut", "quadOut", "spring(0.55)", "spring(0.8)", "hold"];
const SPEEDS = [0.25, 0.5, 1, 2];

function round(value: unknown): Json {
  if (typeof value === "number") return Math.round(value * 1000) / 1000;
  if (Array.isArray(value)) return value.map(round);
  return value as Json;
}

/** Drags along a lane: reports the frame under the pointer while moving, then once on release. */
export function dragFrames(
  event: ReactPointerEvent,
  toFrame: (x: number) => number,
  onMove: (frame: number) => void,
  onDone: (frame: number, moved: boolean) => void,
  options?: { immediate?: boolean; preventDefault?: boolean },
): void {
  if (options?.preventDefault !== false) event.preventDefault();
  event.stopPropagation();
  const startX = event.clientX;
  let latest = toFrame(event.clientX);
  if (options?.immediate) onMove(latest);
  const move = (moveEvent: PointerEvent) => {
    latest = toFrame(moveEvent.clientX);
    onMove(latest);
  };
  const up = (upEvent: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    onDone(latest, Math.abs(upEvent.clientX - startX) > 2);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

function startResizeBottom(event: ReactPointerEvent, startHeight: number): void {
  event.preventDefault();
  const startY = event.clientY;
  const move = (e: PointerEvent) => {
    const next = Math.max(150, Math.min(Math.round(window.innerHeight * 0.55), startHeight + (startY - e.clientY)));
    update({ bottomHeight: next });
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function AnimationTimeline({ document }: { document: WorkspaceDocument }): ReactElement {
  const { selection, frame } = useStudio();
  const lane = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [dragging, setDragging] = useState<{ kind: "key" | "cue"; track: number; index: number; frame: number } | null>(null);

  const timelines = (document.raw.timelines ?? {}) as Record<string, JsonObject>;
  const name = selection.timeline ?? Object.keys(timelines)[0] ?? "main";
  const raw = timelines[name];
  const hasRaw = Boolean(raw);
  useEffect(() => {
    const el = lane.current;
    if (!el) return;
    setWidth(el.clientWidth || 600);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth || 600));
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasRaw]);

  const { doc } = checkDocument(document.raw);
  const prepared: Timeline | undefined = doc ? tryPrepareTimeline(doc, name).timeline : undefined;
  const duration = Math.max(prepared?.duration ?? (typeof raw?.duration === "number" ? raw.duration : 60), 1);
  const fps = Number(document.raw.fps ?? 60);
  const x = (at: number) => 14 + (at / duration) * (width - 28);
  const toFrame = (clientX: number) => {
    const box = lane.current!.getBoundingClientRect();
    const laneWidth = box.width || width;
    return Math.max(0, Math.min(duration, Math.round(((clientX - box.left - 14) / Math.max(1, laneWidth - 28)) * duration)));
  };

  const scrubTo = (at: number) => {
    if (isObject(document.raw.scene3d)) {
      const stage = current().scene3dStage;
      if (stage.mode === "pose") {
        const sc = document.raw.scene3d;
        const actions = isObject(sc.actions) ? (sc.actions as Record<string, JsonObject>) : {};
        const matchedAction = Object.entries(actions).find(([, a]) => isObject(a) && a.timeline === name)?.[0];
        if (matchedAction) {
          stopPlayback();
          update({ playing: false, frame: at, scene3dStage: { ...stage, mode: "action", action: matchedAction } });
          return;
        }
        const transitions = Array.isArray(sc.transitions) ? (sc.transitions as JsonObject[]) : [];
        const isTransitionTimeline = transitions.some((tr) => isObject(tr) && tr.timeline === name);
        if (isTransitionTimeline) {
          const states = isObject(sc.states) ? Object.keys(sc.states) : [];
          const from = stage.fromState ?? states[0] ?? null;
          const to = stage.toState ?? states[1] ?? states[0] ?? null;
          stopPlayback();
          update({ playing: false, frame: at, scene3dStage: { ...stage, mode: "transition", fromState: from, toState: to } });
          return;
        }
      }
    }
    seekFrame(at);
  };

  const scrubLanePointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest(".key, .cue, .emitter-bar")) return;
    dragFrames(event, toFrame, scrubTo, scrubTo, { immediate: true, preventDefault: false });
  };

  const base = { doc: document.name, timeline: name };
  if (!raw) return <div className="note" style={{ padding: 14 }}>No timeline named {name}.</div>;
  const tracks = (raw.tracks ?? []) as JsonObject[];
  const cues = (raw.cues ?? []) as JsonObject[];
  const nodes = isObject(document.raw.nodes) ? Object.entries(document.raw.nodes as Record<string, JsonObject>) : [];
  const emitters = nodes.filter(([, node]) => isObject(node) && node.type === "emitter");

  const step = duration > 160 ? 25 : duration > 90 ? 15 : duration > 45 ? 10 : 5;
  const keyMenu = (track: number, key: number): MenuItem[] => [
    { label: "Easing", items: EASINGS.map((easing) => ({ label: easing, run: () => void run("key.setEase", { ...base, track, key, easing: easing === "linear" ? "" : easing }) })) },
    { label: "Delete key", shortcut: "⌫", danger: true, run: () => void run("key.delete", { ...base, track, key }).then(() => select({ key: null })) },
  ];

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
            if (event.button === 0) dragFrames(event, toFrame, scrubTo, scrubTo, { immediate: true });
          }}
        >
          {Array.from({ length: Math.floor(duration / step) + 1 }, (_, index) => index * step).map((at) => (
            <span key={at} className="tick" style={{ left: x(at) }}>
              {at}
            </span>
          ))}
        </div>
      </div>

      {/* Show particle emitters directly on the timeline so emitter-driven animations are immediately visible & clickable! */}
      {emitters.map(([nodeName, node]) => {
        const count = typeof node.count === "number" ? node.count : 0;
        const shape = isObject(node.shape) ? String(node.shape.type ?? "shape") : "particle";
        const on = selection.node === nodeName;
        return (
          <div className="track-row" key={`em-${nodeName}`}>
            <div
              className={`lab${on ? " on" : ""}`}
              onClick={() => select({ node: nodeName, track: null, key: null, cue: null })}
            >
              <Icon name="emitter" size={12} />
              <b>{nodeName}</b>
              <span className="muted" style={{ marginLeft: "auto", fontSize: 10 }}>
                {count} {shape}s
              </span>
            </div>
            <div className="lane" onPointerDown={scrubLanePointerDown}>
              <div
                className={`emitter-bar${on ? " on" : ""}`}
                style={{ left: x(0), width: Math.max(24, x(duration) - x(0)) }}
                title={`Click to edit ${nodeName} emitter (${count} particles)`}
                onClick={() => select({ node: nodeName, track: null, key: null, cue: null })}
              >
                {nodeName} · {count} {shape}s · click to edit
              </div>
            </div>
          </div>
        );
      })}

      {tracks.map((track, trackIndex) => {
        const preparedTrack = prepared?.tracks[trackIndex];
        const frames = (track.keys as Json[][]).map((key, keyIndex) =>
          dragging?.kind === "key" && dragging.track === trackIndex && dragging.index === keyIndex
            ? dragging.frame
            : (preparedTrack?.keys[keyIndex]?.frame ?? (typeof key[0] === "number" ? key[0] : 0)),
        );
        return (
          <div className="track-row" key={trackIndex}>
            <div
              className={`lab${selection.track === trackIndex && selection.key === null ? " on" : ""}`}
              onClick={() => select({ node: null, track: trackIndex, key: null, cue: null })}
              onContextMenu={(event) =>
                openMenu(event, [{ label: "Delete track", danger: true, run: () => void run("track.remove", { ...base, track: trackIndex }).then(() => select({ track: null, key: null })) }])
              }
            >
              <span className="muted">{String(track.target)}</span>
              <b>{String(track.prop)}</b>
            </div>
            <div
              className="lane"
              onPointerDown={scrubLanePointerDown}
              onDoubleClick={(event) => {
                const at = toFrame(event.clientX);
                const value = preparedTrack && prepared ? round(sampleTrack(preparedTrack, at, prepared.fps)) : (track.keys as Json[][])[0]![1]!;
                void run("key.add", { ...base, track: trackIndex, at, value }).then((outcome) => outcome && select({ node: null, track: trackIndex, key: outcome.result as number }));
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
                  title={`${formatValue((track.keys as Json[][])[keyIndex]![1])} at f${at}${(track.keys as Json[][])[keyIndex]![2] ? ` (${String((track.keys as Json[][])[keyIndex]![2])})` : ""}`}
                  onContextMenu={(event) => openMenu(event, keyMenu(trackIndex, keyIndex))}
                  onPointerDown={(event) => {
                    select({ node: null, track: trackIndex, key: keyIndex, cue: null });
                    dragFrames(
                      event,
                      toFrame,
                      (next) => {
                        setDragging({ kind: "key", track: trackIndex, index: keyIndex, frame: next });
                        const cloned = structuredClone(document.raw) as JsonObject;
                        const tls = cloned.timelines as Record<string, JsonObject>;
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
                        void run("key.move", { ...base, track: trackIndex, key: keyIndex, at: next }).then((outcome) => {
                          if (outcome) select({ key: outcome.result as number });
                          else update({ draft: null });
                        });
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
        <div className="lane" onPointerDown={scrubLanePointerDown} onDoubleClick={(event) => openPalette("cue.add", { ...base, at: toFrame(event.clientX) })}>
          {cues.map((cue, index) => {
            const at = dragging?.kind === "cue" && dragging.index === index ? dragging.frame : (prepared?.cues.find((item) => item.order === index)?.frame ?? (typeof cue.at === "number" ? cue.at : 0));
            return (
              <span
                key={index}
                className={`cue${selection.cue === index ? " on" : ""}`}
                style={{ left: x(at) }}
                title={`${String(cue.emit)} at f${at}`}
                onContextMenu={(event) =>
                  openMenu(event, [{ label: "Delete cue", danger: true, run: () => void run("cue.delete", { ...base, cue: index }).then(() => select({ cue: null })) }])
                }
                onPointerDown={(event) => {
                  select({ node: null, cue: index, track: null, key: null });
                  dragFrames(
                    event,
                    toFrame,
                    (next) => setDragging({ kind: "cue", track: -1, index, frame: next }),
                    (next, moved) => {
                      setDragging(null);
                      if (moved) void run("cue.move", { ...base, cue: index, at: next });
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

function stateMenu(doc: string, state: string): MenuItem[] {
  return [
    { label: "Rename…", run: () => openPalette("component.renameState", { doc, state }) },
    { label: "Duplicate…", run: () => openPalette("component.addState", { doc, copyFrom: state }) },
    { label: "Delete", danger: true, run: () => void run("component.removeState", { doc, state }).then(() => select({ state: null })) },
  ];
}

function StatesPanel({ document }: { document: WorkspaceDocument }): ReactElement {
  const { selection } = useStudio();
  const component = document.raw.component as JsonObject;
  const statesObj = isObject(component.states) ? (component.states as Record<string, JsonObject>) : {};
  const states = Object.keys(statesObj);
  const transitions = (Array.isArray(component.transitions) ? component.transitions : []) as JsonObject[];
  const commit = (index: number, field: "duration" | "easing", text: string) =>
    void run("component.setTransition", { doc: document.name, index, [field]: field === "duration" ? parseValue(text) : text });

  return (
    <div className="states-panel">
      <div className="state-card-strip">
        <button
          className={`state-pill${selection.state === null ? " on" : ""}`}
          onClick={() => {
            stopPlayback();
            update({ componentPreview: null, frame: 0, playing: false });
            select({ state: null });
          }}
        >
          Live (Machine)
        </button>
        {states.map((state) => {
          const count = isObject(statesObj[state]) ? Object.keys(statesObj[state]!).length : 0;
          return (
            <button
              key={state}
              className={`state-pill${selection.state === state ? " on" : ""}`}
              onClick={() => select({ state })}
              onContextMenu={(event) => openMenu(event, stateMenu(document.name, state))}
            >
              <span>{state}</span>
              <span className="count">{count}</span>
            </button>
          );
        })}
        <button className="chip" onClick={() => openPalette("component.addState", { doc: document.name })}>
          + State
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div className="head">
          <span>Transitions ({transitions.length})</span>
          <span className="head-actions">
            <button onClick={() => openPalette("component.addTransition", { doc: document.name, duration: "0.15 * fps", easing: "easeOut" })}>
              + Transition
            </button>
          </span>
        </div>
        {transitions.length === 0 ? (
          <div className="note">No transitions yet — state changes snap immediately.</div>
        ) : (
          transitions.map((entry, index) => (
            <div key={index} className="transition-row">
              <span className="code-pill" style={{ textAlign: "center" }}>
                {String(entry.from ?? "any")}
              </span>
              <span className="muted" style={{ textAlign: "center" }}>
                →
              </span>
              <span className="code-pill" style={{ textAlign: "center" }}>
                {String(entry.to ?? "any")}
              </span>
              <input
                defaultValue={formatValue(entry.duration)}
                key={`d${JSON.stringify(entry.duration)}`}
                title="Duration in frames or expression"
                onBlur={(event) => commit(index, "duration", event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                }}
              />
              <input
                defaultValue={String(entry.easing ?? "")}
                key={`e${String(entry.easing)}`}
                placeholder="linear"
                title="Easing curve (easeOut, spring(0.6), cubic(…))"
                onBlur={(event) => commit(index, "easing", event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                }}
              />
              <button
                className="icon-button"
                style={{ width: 24, height: 24 }}
                title="Remove transition"
                onClick={() => void run("component.removeTransition", { doc: document.name, index })}
              >
                <Icon name="trash" size={12} />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/** Interactive Bézier & spring curve graph panel embedded directly inside Studio timelines. */
function TimelineCurveGraphPanel({
  document,
  timelineName,
  isCompTimeline,
}: {
  document: WorkspaceDocument;
  timelineName: string;
  isCompTimeline: boolean;
}): ReactElement {
  const { selection } = useStudio();
  const fps = Math.max(1, Number(document.raw.fps ?? 60));
  const raw = isCompTimeline
    ? componentTimelines(document)[timelineName]
    : ((document.raw.timelines as Record<string, JsonObject> | undefined)?.[timelineName]);
  const tracks = (raw?.tracks ?? []) as JsonObject[];

  if (!raw || tracks.length === 0) {
    return (
      <div className="note" style={{ padding: 16 }}>
        Add a track with at least two keyframes to edit Bézier &amp; spring curves directly.
      </div>
    );
  }

  const activeTrackIndex =
    selection.track !== null && tracks[selection.track] ? selection.track : 0;
  const activeTrack = tracks[activeTrackIndex]!;
  const keys = (activeTrack.keys ?? []) as Json[][];
  const activeKeyIndex =
    selection.key !== null && keys[selection.key]
      ? Math.min(selection.key, Math.max(0, keys.length - 2))
      : 0;
  const key = keys[activeKeyIndex];
  const nextKey = keys[activeKeyIndex + 1];

  const startFrame = typeof key?.[0] === "number" ? key[0] : 0;
  const endFrame = typeof nextKey?.[0] === "number" ? nextKey[0] : startFrame + 30;
  const segmentSeconds = Math.max(0.05, (endFrame - startFrame) / fps);
  const currentEasing = String(key?.[2] ?? "");

  const trackLabel = (t: JsonObject) =>
    isCompTimeline ? `${String(t.part)}.${String(t.field)}` : `${String(t.target)}.${String(t.prop)}`;

  const commitEasing = (nextEasing: string) => {
    const base = { doc: document.name, timeline: timelineName };
    if (isCompTimeline) {
      const nextKeys = keys.map((entry) => [...entry]);
      if (!nextKeys[activeKeyIndex]) return;
      if (nextEasing === "" || nextEasing === "linear") {
        nextKeys[activeKeyIndex] = nextKeys[activeKeyIndex]!.slice(0, 2);
      } else {
        nextKeys[activeKeyIndex]![2] = nextEasing;
      }
      void run("component.setTrack", { ...base, track: activeTrackIndex, keys: nextKeys });
    } else {
      void run("key.setEase", {
        ...base,
        track: activeTrackIndex,
        key: activeKeyIndex,
        easing: nextEasing === "linear" ? "" : nextEasing,
      });
    }
  };

  return (
    <div className="timeline-curve-panel">
      <div className="timeline-curve-sidebar">
        <div className="timeline-curve-section-title">Segments</div>
        {tracks.map((tr, tIdx) => {
          const tKeys = (tr.keys ?? []) as Json[][];
          return (
            <div key={tIdx} className="timeline-curve-track-group">
              <div className="timeline-curve-track-name">{trackLabel(tr)}</div>
              <div className="timeline-curve-seg-list">
                {tKeys.slice(0, -1).map((k, kIdx) => {
                  const isSelected = tIdx === activeTrackIndex && kIdx === activeKeyIndex;
                  const fA = k[0];
                  const fB = tKeys[kIdx + 1]?.[0];
                  return (
                    <button
                      key={kIdx}
                      type="button"
                      className={`timeline-curve-seg-btn${isSelected ? " on" : ""}`}
                      onClick={() => select({ track: tIdx, key: kIdx, cue: null })}
                    >
                      <span>f{String(fA)} → f{String(fB)}</span>
                      <code>{String(k[2] ?? "linear")}</code>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="timeline-curve-main">
        {key ? (
          <CurveGraphEditor
            value={currentEasing}
            onCommit={commitEasing}
            segmentSeconds={segmentSeconds}
            title={`${trackLabel(activeTrack)} · f${String(key[0])} → f${String(nextKey?.[0] ?? "end")} (${segmentSeconds.toFixed(2)}s)`}
          />
        ) : (
          <div className="note" style={{ padding: 14 }}>Select a keyframe segment to edit its curve.</div>
        )}
      </div>
    </div>
  );
}

/** The resizable bottom panel: an animation's timeline (tracks + emitters + cues) or a component's states, transitions & inline timelines. */
export function Bottom(): ReactElement | null {
  const { documents, selection, area, bottomHeight, playbackSpeed, frame, playing, loop, componentBottomTab } = useStudio();
  const [timelineView, setTimelineView] = useState<"tracks" | "curves">("tracks");
  const document = selection.doc ? documents[selection.doc] : undefined;
  if (area === "theme") return null;
  if (!document) return <section className="bottom" style={{ height: 140 }} />;

  const compTimelineNames = document.kind === "component" ? Object.keys(componentTimelines(document)) : [];
  const stateCount =
    document.kind === "component" && isObject(document.raw.component) && isObject(document.raw.component.states)
      ? Object.keys(document.raw.component.states).length
      : 0;
  const isInlineCompTimeline = area === "library" && document.kind === "component" && componentBottomTab === "timeline";
  const isCompTimeline = isInlineCompTimeline;
  const isComponent = document.kind === "component" && !isCompTimeline;
  const timeline = isCompTimeline
    ? (selection.timeline && compTimelineNames.includes(selection.timeline) ? selection.timeline : compTimelineNames[0])
    : (selection.timeline ?? Object.keys((document.raw.timelines as JsonObject | undefined) ?? {})[0] ?? "main");

  return (
    <section className="bottom" style={{ height: bottomHeight }}>
      <div className="bottom-resize" title="Drag to resize panel" onPointerDown={(e) => startResizeBottom(e, bottomHeight)} />
      <div className="bottom-head">
        {area === "library" && document.kind === "component" ? (
          <span className="seg small">
            <button
              className={componentBottomTab === "states" ? "on" : ""}
              onClick={() => update({ componentBottomTab: "states", playing: false })}
            >
              <Icon name="state" size={11} /> States ({stateCount})
            </button>
            <button
              className={componentBottomTab === "timeline" ? "on" : ""}
              onClick={() => {
                update({ componentBottomTab: "timeline", componentPreview: null, frame: 0, playing: false });
                if (!selection.timeline && compTimelineNames[0]) {
                  select({ timeline: compTimelineNames[0], track: null, key: null, cue: null });
                }
              }}
            >
              <Icon name="timeline" size={11} /> Timelines ({compTimelineNames.length})
            </button>
          </span>
        ) : (
          <>
            <Icon name={isComponent ? "state" : "timeline"} size={14} />
            <b>{isComponent ? "States & Transitions" : "Timeline"}</b>
          </>
        )}

        {isInlineCompTimeline && compTimelineNames.length > 1 ? (
          <span className="seg small" title="Switch active component timeline">
            {compTimelineNames.slice(0, 5).map((tl) => (
              <button
                key={tl}
                className={timeline === tl ? "on" : ""}
                onClick={() => {
                  update({ frame: 0, playing: false });
                  select({ timeline: tl, track: null, key: null, cue: null });
                }}
              >
                {tl}
              </button>
            ))}
            {compTimelineNames.length > 5 ? (
              <select
                className="prop-select"
                style={{ padding: "2px 6px", fontSize: 10.5 }}
                value={timeline ?? ""}
                onChange={(e) => {
                  update({ frame: 0, playing: false });
                  select({ timeline: e.target.value, track: null, key: null, cue: null });
                }}
              >
                {compTimelineNames.map((tl) => (
                  <option key={tl} value={tl}>
                    {tl}
                  </option>
                ))}
              </select>
            ) : null}
          </span>
        ) : (
          <span className="hint">
            {isComponent
              ? "Pick a state to edit overrides. Right-click a state to rename or duplicate."
              : "Scrub timeline · Drag keys · Double-click a track to insert key"}
          </span>
        )}

        <span className="spacer" />

        {!isComponent ? (
          <>
            {timeline ? (
              <span className="seg small" title="Switch between Tracks dope sheet and interactive Curve Graph editor">
                <button className={timelineView === "tracks" ? "on" : ""} onClick={() => setTimelineView("tracks")}>
                  Tracks
                </button>
                <button className={timelineView === "curves" ? "on" : ""} onClick={() => setTimelineView("curves")}>
                  Curves
                </button>
              </span>
            ) : null}
            {isInlineCompTimeline && timeline ? (
              <span className="bottom-transport">
                <button className="t-btn" onClick={() => seekFrame(0)} title="Jump to start">
                  <Icon name="skipStart" size={11} />
                </button>
                <button className={`t-btn primary${playing ? " active" : ""}`} onClick={togglePlay} title="Play / Pause (Space)">
                  <Icon name={playing ? "pause" : "play"} size={11} />
                </button>
                <button className={`t-btn${loop ? " active" : ""}`} onClick={() => update({ loop: !loop })} title="Loop playback">
                  <Icon name="loop" size={11} />
                </button>
              </span>
            ) : null}
            <span className="seg small" title="Playback speed">
              {SPEEDS.map((spd) => (
                <button key={spd} className={playbackSpeed === spd ? "on" : ""} onClick={() => update({ playbackSpeed: spd })}>
                  {spd}×
                </button>
              ))}
            </span>
            {timeline ? (
              <>
                <button
                  className="chip"
                  onClick={() => openPalette(isCompTimeline ? "component.addCue" : "cue.add", { doc: document.name, timeline, at: Math.round(frame) })}
                >
                  + Cue
                </button>
                <button
                  className="chip"
                  onClick={() => openPalette(isCompTimeline ? "component.addTrack" : "track.add", { doc: document.name, timeline })}
                >
                  + Track
                </button>
              </>
            ) : isInlineCompTimeline ? (
              <button className="chip" onClick={() => openPalette("component.addTimeline", { doc: document.name, duration: 60 })}>
                + Timeline
              </button>
            ) : null}
          </>
        ) : null}
      </div>

      {isCompTimeline ? (
        timeline ? (
          timelineView === "curves" ? (
            <TimelineCurveGraphPanel document={document} timelineName={timeline} isCompTimeline />
          ) : (
            <ComponentTimelinePanel document={document} name={timeline} />
          )
        ) : (
          <div className="note" style={{ padding: 16 }}>
            No timelines yet. Click <b>+ Timeline</b> to add one for pops, shakes, or reveal animations.
          </div>
        )
      ) : isComponent ? (
        <StatesPanel document={document} />
      ) : timelineView === "curves" && timeline ? (
        <TimelineCurveGraphPanel document={document} timelineName={timeline} isCompTimeline={false} />
      ) : (
        <AnimationTimeline document={document} />
      )}
    </section>
  );
}
