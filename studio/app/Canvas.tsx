import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { DomComponent, checkDocument, componentParts, themeColor, themeColorResolver, type Appearance, type Document, type RawComponent, type Theme } from "../../web/src/index.js";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { PartHandles, widthDrag } from "./CanvasHandles.js";
import { ComponentTimelineCanvas, componentTimelines } from "./ComponentTimeline.js";
import { Icon } from "./icons.js";
import { replay, setActivePlayable } from "./playback.js";
import { Scene3DCanvas } from "./Scene3DCanvas.js";
import { EditorStage } from "./stage.js";
import { current, resetParamOverrides, select, setParamOverride, settleAgent, toast, update, updateDock, useStudio } from "./store.js";
import { cssColor, webTextStyle } from "./theme-css.js";
import { ThemeCanvas } from "./ThemeStudio.js";

function surfaceColor(theme: Theme, token: string, appearance: Appearance): string {
  const color = themeColor(theme, token, appearance);
  return color ? cssColor(color) : "transparent";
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
  props: Record<string, Json>;
  state: string | null;
  part: string | null;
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
function Surface({ document, theme, appearance, props, state, part }: SurfaceProps): ReactElement {
  const { draft, previewWidth, hoveredPart, showGuides } = useStudio();
  const slot = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<DomComponent | null>(null);
  const [outline, setOutline] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [hoverOutline, setHoverOutline] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [pivot, setPivot] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const raw = draft?.doc === document.name ? draft.raw : document.raw;
  const dragging = draft?.doc === document.name;
  const source = JSON.stringify(raw);

  useEffect(() => {
    const { doc } = checkDocument(raw);
    if (!doc || !slot.current) return;
    const component = new DomComponent(doc as Document, {
      props: props as Record<string, string | number | boolean>,
      theme,
      resolveColor: themeColorResolver(theme, appearance),
      resolveTextStyle: (token) => webTextStyle(theme, token),
      reduceMotion: dragging,
    });
    component.mount(slot.current);
    component.showState(state);
    instance.current = component;
    return () => {
      component.destroy();
      instance.current = null;
    };
  }, [source, appearance, theme]);

  useEffect(() => instance.current?.setProps(props as Record<string, string | number | boolean>), [JSON.stringify(props)]);
  useEffect(() => instance.current?.showState(state), [state, source]);

  const measurePart = (name: string | null) => {
    const element = name ? slot.current?.querySelector<HTMLElement>(`[data-part="${name}"]`) : null;
    if (!element || !host.current) return null;
    const box = element.getBoundingClientRect();
    const frame = host.current.getBoundingClientRect();
    const left = frame.left + host.current.clientLeft;
    const top = frame.top + host.current.clientTop;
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
  }, [part, state, source, JSON.stringify(props), previewWidth]);

  useEffect(() => {
    if (!hoveredPart || hoveredPart === part) return setHoverOutline(null);
    const m = measurePart(hoveredPart);
    setHoverOutline(m ? m.box : null);
  }, [hoveredPart, part, state, source, previewWidth]);

  const type = part ? componentParts(raw.component as unknown as RawComponent).get(part)?.type : undefined;

  return (
    <div
      ref={host}
      className="surface"
      style={{ background: surfaceColor(theme, "shared.surfaces.page", appearance) }}
      onPointerMove={(event) => {
        if ((event.target as HTMLElement).closest(".handles, .width-handle")) return;
        const hit = partAt(slot.current, event.clientX, event.clientY) ?? null;
        if (hit !== current().hoveredPart) update({ hoveredPart: hit });
      }}
      onPointerLeave={() => {
        if (current().hoveredPart) update({ hoveredPart: null });
      }}
      onPointerDownCapture={(event) => {
        if ((event.target as HTMLElement).closest(".handles, .width-handle")) return;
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
          {state ? ` · ${state}` : " · Live"}
        </span>
        <span className="note" style={{ fontSize: 10, opacity: 0.75 }}>
          {previewWidth ? `${previewWidth}pt` : "auto"}
        </span>
      </div>
      <div className="slot-wrap" style={previewWidth ? { maxWidth: "none", width: previewWidth } : undefined}>
        <div className="slot" ref={slot} />
        <div
          className="width-handle"
          title="Drag to preview at another width (not saved)"
          onPointerDown={(event) => widthDrag(event, slot.current?.clientWidth ?? 360)}
        />
      </div>
      {showGuides && hoverOutline ? <div className="part-hover-outline" style={hoverOutline} /> : null}
      {showGuides && outline ? <div className="part-outline" style={outline} /> : null}
      {showGuides && outline && part ? (
        <div className="part-tag" style={{ left: outline.left, top: outline.top }}>
          {part} · {Math.round(outline.width)}×{Math.round(outline.height)}
          {dragging ? " · release to apply" : ""}
        </div>
      ) : null}
      {showGuides && outline && part && type ? (
        <PartHandles
          box={outline}
          pivot={pivot}
          docName={document.name}
          part={part}
          type={type}
          state={state}
          onClick={(x, y) => {
            const hit = partAt(slot.current, x, y);
            if (hit) select({ part: hit });
          }}
        />
      ) : null}
    </div>
  );
}

function ComponentCanvas({ document }: { document: WorkspaceDocument }): ReactElement {
  const { theme, selection, previewProps, previewWidth, showGuides } = useStudio();
  if (!theme) return <div className="note" style={{ padding: 24 }}>No theme loaded.</div>;
  const component = document.raw.component as JsonObject;
  const declared = (component.props ?? {}) as Record<string, JsonObject>;
  const states = isObject(component.states) ? Object.keys(component.states) : [];
  const samples: Record<string, Json> = {};
  for (const [name, prop] of Object.entries(declared)) {
    if (prop.type === "text" && prop.default === undefined) samples[name] = name === "title" || name === "label" ? "UNLOCK NOW" : "Text";
  }
  const props = { ...samples, ...(previewProps[document.name] ?? {}) };

  return (
    <>
      <div className="canvas-tools">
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
        <span className="tool-sep" />
        <span className="seg" title="Quick-switch active component state">
          <button className={selection.state === null ? "on" : ""} onClick={() => select({ state: null })}>
            Live
          </button>
          {states.slice(0, 6).map((st) => (
            <button key={st} className={selection.state === st ? "on" : ""} onClick={() => select({ state: st })}>
              {st}
            </button>
          ))}
        </span>
        <span className="spacer" />
        <button
          className={`chip${showGuides ? " on" : ""}`}
          title="Toggle selection outlines and drag handles"
          onClick={() => update({ showGuides: !showGuides })}
        >
          <Icon name="guide" size={12} /> Handles
        </button>
      </div>
      <div
        className="canvas-scroll"
        onPointerDown={(event) => {
          if (!(event.target as HTMLElement).closest(".surface")) {
            select({ part: null });
          }
        }}
      >
        <div className="surfaces" style={previewWidth ? ({ "--surface-min": `${previewWidth + 50}px` } as CSSProperties) : undefined}>
          {(["light", "dark"] as const).map((appearance) => (
            <Surface key={appearance} document={document} theme={theme} appearance={appearance} props={props} state={selection.state} part={selection.part} />
          ))}
        </div>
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

/** Floating live banner shown whenever the agent is actively building or just pushed a live edit. */
function AgentLiveBar(): ReactElement | null {
  const { agentActivity, followAgent, dock } = useStudio();
  if (!agentActivity && !dock.busy) return null;
  return (
    <div className="agent-live-bar" key={agentActivity?.at ?? "busy"}>
      <span className="agent-live-dot" />
      <Icon name="sparkles" size={12} />
      <span className="agent-live-text">
        {agentActivity ? (
          <>
            <b>Agent live</b> · <code>{agentActivity.doc}</code> · {agentActivity.label}
          </>
        ) : (
          <b>Agent building…</b>
        )}
      </span>
      <span className="spacer" />
      <button
        type="button"
        className={`agent-follow-btn${followAgent ? " on" : ""}`}
        title={followAgent ? "Canvas automatically jumps to what the agent is editing. Click to unfollow." : "Click to follow the agent's live edits automatically."}
        onClick={() => update({ followAgent: !followAgent })}
      >
        {followAgent ? "Following Live" : "Follow Agent"}
      </button>
    </div>
  );
}

/** The center workspace: component artboards, framed animation stage, 3D WebGL stage, or Theme token browser. */
export function Canvas(): ReactElement {
  const { documents, selection, area, agentActivity } = useStudio();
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
  const pulsing = Boolean(agentActivity && document && agentActivity.doc === document.name);
  return (
    <main className={`canvas${pulsing ? " agent-live-pulse" : ""}`}>
      <AgentLiveBar />
      <StagedBar />
      {body}
    </main>
  );
}
