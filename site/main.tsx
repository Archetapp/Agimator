import { useEffect, useRef, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import {
  DomComponent,
  WebAnimationsPlayer,
  WebScene3DController,
  checkDocument,
  themeColorResolver,
  themeTextStyle,
  type Appearance,
  type Document,
  type TextStyle,
} from "../web/src/index.js";
import {
  CONFETTI_BURST_DOC,
  CONFETTI_BURST_RAW,
  DEMO_THEME,
  HARDCOVER_BOOK_DOC,
  HARDCOVER_BOOK_RAW,
  HERO_MEDALLION_DOC,
  HERO_MEDALLION_RAW,
  TACTILE_BUTTON_DOC,
  TACTILE_BUTTON_RAW,
  createBookTextures,
} from "./demos.js";
import { AgimatorLogo } from "../studio/app/AgimatorLogo.js";
import {
  FALLBACK_ROADMAP,
  GITHUB_ISSUES_URL,
  GITHUB_NEW_ISSUE_URL,
  GITHUB_REPO,
  GITHUB_URL,
  ROADMAP_PRIORITY_LABELS,
  ROADMAP_PRIORITY_ORDER,
  ROADMAP_PRIORITY_TITLES,
  fetchGitHubRoadmap,
  sortRoadmapItems,
  type RoadmapItem,
  type RoadmapPriority,
  type RoadmapStatus,
} from "./roadmap.js";

function resolveDemoTextStyle(token: string): TextStyle {
  const style = themeTextStyle(DEMO_THEME, token, "web");
  return style
    ? {
        fontFamily: style.family,
        fontSize: style.size,
        fontWeight: style.weight,
        lineHeight: style.lineHeight,
      }
    : {
        fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif',
        fontSize: 16,
        fontWeight: 700,
        lineHeight: 20,
      };
}

function CopyButton({ text, className = "copy-btn" }: { text: string; className?: string }): ReactElement {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/* ==========================================================================
   Live Editable .agim JSON Hook & Editor Pane
   ========================================================================== */
function useLiveDoc(initialRaw: Record<string, unknown>, initialDoc: Document, key?: string) {
  const baseline = JSON.stringify(initialRaw, null, 2);
  const [text, setText] = useState(baseline);
  const [doc, setDoc] = useState<Document>(initialDoc);
  const [error, setError] = useState<string | null>(null);
  const [rev, setRev] = useState(0);

  useEffect(() => {
    setText(JSON.stringify(initialRaw, null, 2));
    setDoc(initialDoc);
    setError(null);
    setRev((r) => r + 1);
  }, [key]);

  const onChange = (next: string) => {
    setText(next);
    let parsed: unknown;
    try {
      parsed = JSON.parse(next);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    const checked = checkDocument(parsed);
    if (!checked.doc) {
      const first = checked.issues[0];
      setError(first ? `${first.path || "(root)"}: ${first.message}` : "Invalid .agim document");
      return;
    }
    setError(null);
    setDoc(checked.doc);
    setRev((r) => r + 1);
  };

  return {
    text,
    doc,
    error,
    rev,
    dirty: text !== baseline,
    onChange,
    reset: () => onChange(baseline),
  };
}

function formatSize(text: string): string {
  try {
    const minified = JSON.stringify(JSON.parse(text));
    const bytes = new TextEncoder().encode(minified).length;
    return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
  } catch {
    const bytes = new TextEncoder().encode(text).length;
    return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
  }
}

function JsonPane({
  filename,
  text,
  dirty,
  error,
  onChange,
  onReset,
}: {
  filename: string;
  text: string;
  dirty: boolean;
  error: string | null;
  onChange: (next: string) => void;
  onReset: () => void;
}): ReactElement {
  return (
    <div className="wb-right">
      <div className="editor-head">
        <div>
          <span>{filename}</span>{" "}
          <span title="Minified .agim size">· {formatSize(text)}</span>{" "}
          <span className={`editor-status ${error ? "err" : "ok"}`}>
            {error ? "· invalid" : "· valid"}
          </span>
        </div>
        <div className="editor-actions">
          {dirty && (
            <button type="button" className="editor-btn" onClick={onReset}>
              Reset
            </button>
          )}
          <CopyButton text={text} className="editor-btn" />
        </div>
      </div>
      <textarea
        className="editor-textarea"
        spellCheck={false}
        aria-label={`Edit ${filename}`}
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && <div className="editor-error">{error}</div>}
    </div>
  );
}

/* ==========================================================================
   Demo 1: Declarative 3D Scene (Book & Medallion)
   ========================================================================== */
function Scene3DDemo({ trigger }: { trigger: number }): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<WebScene3DController | null>(null);
  const [preset, setPreset] = useState<"book" | "medallion">("book");
  const [bookState, setBookState] = useState<"closed" | "opened">("closed");
  const [medState, setMedState] = useState<"resting" | "showcase" | "exploded">("resting");
  const [pages, setPages] = useState(18);
  const [note, setNote] = useState("drag to orbit · click to open");

  useEffect(() => {
    if (trigger === 0) return;
    if (preset === "book") {
      if (bookState !== "opened") {
        setBookState("opened");
        controllerRef.current?.transition("opened");
      } else {
        controllerRef.current?.runAction("turnPage");
      }
    } else {
      controllerRef.current?.runAction("spin");
    }
  }, [trigger]);

  const baseRaw = preset === "book" ? HARDCOVER_BOOK_RAW : HERO_MEDALLION_RAW;
  const baseDoc = preset === "book" ? HARDCOVER_BOOK_DOC : HERO_MEDALLION_DOC;
  const live = useLiveDoc(baseRaw, baseDoc, preset);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !live.doc.scene3d) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
    };
    resize();

    const textures = preset === "book" ? createBookTextures() : null;
    const params: Record<string, number> = preset === "book" ? { pages } : {};

    const controller = new WebScene3DController(live.doc, canvas, {
      params,
      colorSlots: textures ? { clothColor: textures.clothColor } : undefined,
      interactive: true,
      onEvent: (emit) => setNote(emit),
      onStateChange: (next) => {
        if (preset === "book" && (next === "closed" || next === "opened")) setBookState(next);
        if (preset === "medallion" && (next === "resting" || next === "showcase" || next === "exploded")) {
          setMedState(next);
        }
      },
    });

    if (textures) {
      controller.setSlotTexture("frontCover", textures.frontCover);
      controller.setSlotTexture("spine", textures.spine);
      controller.setSlotTexture("leftPage", textures.leftPage);
      controller.setSlotTexture("rightPage", textures.rightPage);
      controller.render();
    }

    controllerRef.current = controller;
    setNote(preset === "book" ? "drag to orbit · click book to open or turn page" : "drag to orbit · click to spin");

    const observer = new ResizeObserver(() => {
      resize();
      controller.render();
    });
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      controller.destroy();
      controllerRef.current = null;
    };
  }, [preset, live.rev]);

  useEffect(() => {
    if (preset === "book") controllerRef.current?.updateParams({ pages });
  }, [pages, preset]);

  return (
    <div className="wb-grid">
      <div className="wb-left">
        <div className="wb-stage flush">
          <canvas ref={canvasRef} aria-label="Interactive 3D scene" />
          <span className="stage-note">{note}</span>
        </div>

        <div className="wb-controls">
          <label className="ctl">
            Scene
            <select value={preset} onChange={(e) => setPreset(e.target.value as "book" | "medallion")}>
              <option value="book">Book (peelingSheet)</option>
              <option value="medallion">Medallion (lathe + PBR)</option>
            </select>
          </label>

          {preset === "book" ? (
            <>
              <div className="seg">
                {(["closed", "opened"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={bookState === s ? "active" : ""}
                    onClick={() => {
                      setBookState(s);
                      controllerRef.current?.transition(s);
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  if (bookState !== "opened") {
                    setBookState("opened");
                    controllerRef.current?.transition("opened");
                  } else {
                    controllerRef.current?.runAction("turnPage");
                  }
                }}
              >
                {bookState === "opened" ? "Turn page" : "Open"}
              </button>
              <label className="ctl">
                Thickness
                <input
                  type="range"
                  min={6}
                  max={32}
                  value={pages}
                  onChange={(e) => setPages(Number(e.target.value))}
                />
              </label>
            </>
          ) : (
            <>
              <div className="seg">
                {(["resting", "showcase", "exploded"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={medState === s ? "active" : ""}
                    onClick={() => {
                      setMedState(s);
                      controllerRef.current?.transition(s);
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => controllerRef.current?.runAction("spin")}
              >
                Spin
              </button>
            </>
          )}
        </div>
      </div>

      <JsonPane
        filename={preset === "book" ? "fieldGuide.agim" : "medallion.agim"}
        text={live.text}
        dirty={live.dirty}
        error={live.error}
        onChange={live.onChange}
        onReset={live.reset}
      />
    </div>
  );
}

/* ==========================================================================
   Demo 2: 2.5D Interactive Component (DomComponent)
   ========================================================================== */
function ComponentDemo({ appearance, trigger }: { appearance: Appearance; trigger: number }): ReactElement {
  const mountRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<DomComponent | null>(null);
  const live = useLiveDoc(TACTILE_BUTTON_RAW, TACTILE_BUTTON_DOC);

  const [title, setTitle] = useState("GET STARTED");
  const [role, setRole] = useState<"primary" | "agent" | "success" | "secondary">("primary");
  const [enabled, setEnabled] = useState(true);
  const [forcedState, setForcedState] = useState<string | null>(null);
  const [liveState, setLiveState] = useState("idle");
  const [taps, setTaps] = useState(0);

  useEffect(() => {
    if (trigger === 0) return;
    const states: Array<string | null> = [null, "hovered", "pressed", "disabled"];
    setForcedState((cur) => states[(states.indexOf(cur) + 1) % states.length] ?? null);
  }, [trigger]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !live.doc.component) return;
    mount.replaceChildren();

    const instance = new DomComponent(live.doc, {
      props: { title, subtitle: "Swift · Web · Android", role, size: "hero", showSubtitle: false, enabled },
      theme: DEMO_THEME,
      resolveColor: themeColorResolver(DEMO_THEME, appearance),
      resolveTextStyle: resolveDemoTextStyle,
    });
    instance.on("tap", () => setTaps((n) => n + 1));
    instance.onState((next) => setLiveState(next));
    if (forcedState) instance.showState(forcedState);
    instance.mount(mount);
    instanceRef.current = instance;

    return () => {
      instance.destroy();
      instanceRef.current = null;
    };
  }, [appearance, live.rev]);

  useEffect(() => {
    instanceRef.current?.setProps({ title, role, enabled });
  }, [title, role, enabled]);

  useEffect(() => {
    instanceRef.current?.showState(forcedState);
  }, [forcedState]);

  return (
    <div className="wb-grid">
      <div className="wb-left">
        <div className="wb-stage">
          <div ref={mountRef} />
          <span className="stage-note">
            state: {forcedState ?? liveState} · taps: {taps} · theme: {appearance}
          </span>
        </div>

        <div className="wb-controls">
          <label className="ctl">
            Label
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} style={{ width: 132 }} />
          </label>
          <label className="ctl">
            Role
            <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
              <option value="primary">primary</option>
              <option value="agent">agent</option>
              <option value="success">success</option>
              <option value="secondary">secondary</option>
            </select>
          </label>
          <div className="seg">
            {([null, "hovered", "pressed", "disabled"] as const).map((s) => (
              <button
                key={s ?? "live"}
                type="button"
                className={forcedState === s ? "active" : ""}
                onClick={() => setForcedState(s)}
              >
                {s ?? "live"}
              </button>
            ))}
          </div>
          <label className="ctl">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Enabled
          </label>
        </div>
      </div>

      <JsonPane
        filename="tactileButton.agim"
        text={live.text}
        dirty={live.dirty}
        error={live.error}
        onChange={live.onChange}
        onReset={live.reset}
      />
    </div>
  );
}

/* ==========================================================================
   Demo 3: 120Hz Particle & Cue Timeline (WebAnimationsPlayer)
   ========================================================================== */
function ParticlesDemo({ appearance, trigger }: { appearance: Appearance; trigger: number }): ReactElement {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<WebAnimationsPlayer | null>(null);
  const live = useLiveDoc(CONFETTI_BURST_RAW, CONFETTI_BURST_DOC);

  const [seed, setSeed] = useState(7);
  const [frame, setFrame] = useState<number | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [lastCue, setLastCue] = useState("ready");

  useEffect(() => {
    if (trigger === 0) return;
    setSeed((s) => (s % 98) + 1);
  }, [trigger]);

  const play = (nextSeed = seed) => {
    const target = triggerRef.current;
    const scene = sceneRef.current;
    if (!target || !scene || !live.doc.timelines.burst) return;
    playerRef.current?.stop();
    scene.replaceChildren();
    setFrame(null);

    const player = new WebAnimationsPlayer(
      live.doc,
      "burst",
      { badge: target },
      {
        scene,
        params: { burstSeed: nextSeed, spread: 185 },
        resolveColor: themeColorResolver(DEMO_THEME, appearance),
        reduceMotion,
      },
    );
    player.on("*", (cue) => setLastCue(`cue: ${cue.emit}`));
    playerRef.current = player;
    player.play();
  };

  useEffect(() => {
    play(seed);
    return () => {
      playerRef.current?.stop();
      playerRef.current = null;
    };
  }, [seed, reduceMotion, appearance, live.rev]);

  return (
    <div className="wb-grid">
      <div className="wb-left">
        <div className="wb-stage flush">
          <div className="confetti-stage">
            <div ref={sceneRef} className="confetti-layer" aria-hidden="true" />
            <button
              ref={triggerRef}
              type="button"
              className="confetti-trigger"
              onClick={() => setSeed((s) => (s % 98) + 1)}
            >
              Play burst
            </button>
          </div>
          <span className="stage-note">
            seed: {seed} · {lastCue}
          </span>
        </div>

        <div className="wb-controls">
          <button type="button" className="btn btn-sm" onClick={() => play(seed)}>
            Replay
          </button>
          <label className="ctl">
            Scrub ({frame === null ? "live" : `${frame}f`})
            <input
              type="range"
              min={0}
              max={100}
              value={frame ?? 0}
              onChange={(e) => {
                const f = Number(e.target.value);
                setFrame(f);
                playerRef.current?.seek(f);
              }}
            />
          </label>
          <label className="ctl">
            <input
              type="checkbox"
              checked={reduceMotion}
              onChange={(e) => setReduceMotion(e.target.checked)}
            />
            Reduce Motion
          </label>
        </div>
      </div>

      <JsonPane
        filename="celebrationBurst.agim"
        text={live.text}
        dirty={live.dirty}
        error={live.error}
        onChange={live.onChange}
        onReset={live.reset}
      />
    </div>
  );
}

/* ==========================================================================
   Studio in Browser + Live MCP Staging Preview (real Light & Dark DomComponents)
   ========================================================================== */
function StudioMcpPreview(): ReactElement {
  const lightRef = useRef<HTMLDivElement>(null);
  const darkRef = useRef<HTMLDivElement>(null);

  const [staged, setStaged] = useState(true);
  const [keepPill, setKeepPill] = useState(true);
  const [keepDepth, setKeepDepth] = useState(true);
  const [applied, setApplied] = useState<{ pill: boolean; depth: boolean }>({ pill: false, depth: false });
  const [status, setStatus] = useState("2 edits staged from MCP (⌘J)");

  const effectivePill = staged ? keepPill : applied.pill;
  const effectiveDepth = staged ? keepDepth : applied.depth;

  useEffect(() => {
    const raw = JSON.parse(JSON.stringify(TACTILE_BUTTON_RAW)) as Record<string, any>;
    if (effectivePill) {
      raw.component.parts.body.children.face.cornerRadius = 27;
      raw.component.parts.body.children.face.children.gloss.cornerRadius = 27;
    }
    if (effectiveDepth) {
      raw.component.parts.body.children.face.extrude = 10;
      raw.component.states.hovered["face.extrude"] = 12;
    }
    const checked = checkDocument(raw);
    if (!checked.doc) return;

    const mountPair = (el: HTMLDivElement | null, mode: Appearance) => {
      if (!el) return null;
      el.replaceChildren();
      const instance = new DomComponent(checked.doc!, {
        props: {
          title: effectiveDepth ? "UPGRADE" : "GET STARTED",
          subtitle: "",
          role: effectiveDepth ? "agent" : "primary",
          size: "hero",
          showSubtitle: false,
          enabled: true,
        },
        theme: DEMO_THEME,
        resolveColor: themeColorResolver(DEMO_THEME, mode),
        resolveTextStyle: resolveDemoTextStyle,
      });
      instance.mount(el);
      return instance;
    };

    const a = mountPair(lightRef.current, "light");
    const b = mountPair(darkRef.current, "dark");
    return () => {
      a?.destroy();
      b?.destroy();
    };
  }, [effectivePill, effectiveDepth]);

  const applyStaged = () => {
    setApplied({ pill: keepPill, depth: keepDepth });
    setStaged(false);
    setStatus("Applied as 1 undo step (⌘Z)");
  };

  const discardStaged = () => {
    setApplied({ pill: false, depth: false });
    setKeepPill(false);
    setKeepDepth(false);
    setStaged(false);
    setStatus("Discarded · reverted to original");
  };

  const stageNew = () => {
    setApplied({ pill: false, depth: false });
    setKeepPill(true);
    setKeepDepth(true);
    setStaged(true);
    setStatus("2 edits staged from MCP (⌘J)");
  };

  return (
    <div className="studio-box">
      <div className="studio-bar">
        <span>agimator.com/studio · connected to 127.0.0.1:4142</span>
        <span>{status}</span>
      </div>
      <div className="studio-grid">
        <div className="studio-canvases">
          <div className="studio-surface light">
            <div ref={lightRef} />
            <span className="studio-surface-tag">Light canvas</span>
          </div>
          <div className="studio-surface dark">
            <div ref={darkRef} />
            <span className="studio-surface-tag">Dark canvas</span>
          </div>
        </div>

        <div className="studio-dock">
          <div className="studio-dock-head">
            <span>Agent Dock (⌘J)</span>
            <span className="muted">MCP → Studio</span>
          </div>

          {staged ? (
            <>
              <div className="staged-list">
                <label className="staged-item">
                  <input
                    type="checkbox"
                    checked={keepDepth}
                    onChange={(e) => setKeepDepth(e.target.checked)}
                  />
                  <div>
                    <code>component.setLook</code>
                    <span>face.extrude → 10, role → agent</span>
                  </div>
                </label>
                <label className="staged-item">
                  <input
                    type="checkbox"
                    checked={keepPill}
                    onChange={(e) => setKeepPill(e.target.checked)}
                  />
                  <div>
                    <code>component.setPart</code>
                    <span>face.cornerRadius → 27 (pill)</span>
                  </div>
                </label>
              </div>
              <div className="studio-dock-actions">
                <button type="button" className="btn btn-sm btn-primary" onClick={applyStaged}>
                  Apply ticked
                </button>
                <button type="button" className="btn btn-sm" onClick={discardStaged}>
                  Discard
                </button>
              </div>
            </>
          ) : (
            <>
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-2)" }}>
                When Studio is open in your browser, edits from Claude Code or Cursor appear here for visual
                Light &amp; Dark review before saving.
              </p>
              <div className="studio-dock-actions">
                <button type="button" className="btn btn-sm" onClick={stageNew}>
                  Stage sample MCP edit
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ==========================================================================
   Public Roadmap (auto-syncs with GitHub Issues when public)
   ========================================================================== */
const STATUS_LABELS: Record<RoadmapStatus, string> = {
  shipped: "Shipped",
  "in-progress": "In progress",
  planned: "Up next",
};

function RoadmapSection(): ReactElement {
  const [items, setItems] = useState<RoadmapItem[]>(FALLBACK_ROADMAP);
  const [source, setSource] = useState<"github" | "fallback">("fallback");
  const [filter, setFilter] = useState<"all" | RoadmapStatus>("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | RoadmapPriority>("all");

  useEffect(() => {
    let active = true;
    void fetchGitHubRoadmap().then((res) => {
      if (!active) return;
      setItems(res.items);
      setSource(res.source);
    });
    return () => {
      active = false;
    };
  }, []);

  const ordered = sortRoadmapItems(items);
  const statusScoped = filter === "all" ? ordered : ordered.filter((item) => item.status === filter);
  const visible = priorityFilter === "all" ? statusScoped : statusScoped.filter((item) => item.priority === priorityFilter);
  const counts = {
    all: ordered.length,
    shipped: ordered.filter((i) => i.status === "shipped").length,
    "in-progress": ordered.filter((i) => i.status === "in-progress").length,
    planned: ordered.filter((i) => i.status === "planned").length,
  };
  const priorityCounts: Record<RoadmapPriority, number> = {
    p0: statusScoped.filter((i) => i.priority === "p0").length,
    p1: statusScoped.filter((i) => i.priority === "p1").length,
    p2: statusScoped.filter((i) => i.priority === "p2").length,
    p3: statusScoped.filter((i) => i.priority === "p3").length,
  };
  const hasAnyPriority = ordered.some((i) => i.priority !== undefined);

  return (
    <section id="roadmap" className="section">
      <div className="wrap">
        <div className="roadmap-top">
          <div>
            <h2>Roadmap</h2>
            <p className="section-desc">
              Tracked openly via GitHub Issues and sorted by priority. Label an issue <code>roadmap</code>,{" "}
              <code>p0</code>–<code>p3</code>, <code>in-progress</code>, or close it to update this list automatically.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a href={GITHUB_ISSUES_URL} target="_blank" rel="noreferrer" className="btn btn-sm">
              GitHub Issues ↗
            </a>
            <a href={GITHUB_NEW_ISSUE_URL} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary">
              Request feature ↗
            </a>
          </div>
        </div>

        <div className="roadmap-bar">
          <div className="roadmap-filters">
            <div
              className="seg"
              role="group"
              aria-label="Filter roadmap by status"
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const order = ["all", "in-progress", "planned", "shipped"] as const;
                const idx = order.indexOf(filter);
                const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + order.length) % order.length;
                setFilter(order[nextIdx]!);
                e.currentTarget.querySelectorAll<HTMLButtonElement>("button")[nextIdx]?.focus();
              }}
            >
              {(["all", "in-progress", "planned", "shipped"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  className={filter === key ? "active" : ""}
                  onClick={() => setFilter(key)}
                >
                  {key === "all" ? "All" : STATUS_LABELS[key]} ({counts[key]})
                </button>
              ))}
            </div>
            {hasAnyPriority ? (
              <div
                className="seg roadmap-priority-seg"
                role="group"
                aria-label="Filter roadmap by priority"
                onKeyDown={(e) => {
                  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                  e.preventDefault();
                  const order = ["all", ...ROADMAP_PRIORITY_ORDER] as const;
                  const idx = order.indexOf(priorityFilter);
                  const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + order.length) % order.length;
                  setPriorityFilter(order[nextIdx]!);
                  e.currentTarget.querySelectorAll<HTMLButtonElement>("button")[nextIdx]?.focus();
                }}
              >
                <button
                  type="button"
                  aria-pressed={priorityFilter === "all"}
                  className={priorityFilter === "all" ? "active" : ""}
                  onClick={() => setPriorityFilter("all")}
                >
                  All priorities
                </button>
                {ROADMAP_PRIORITY_ORDER.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={priorityFilter === p}
                    title={ROADMAP_PRIORITY_TITLES[p]}
                    className={priorityFilter === p ? "active" : ""}
                    onClick={() => setPriorityFilter(p)}
                  >
                    {ROADMAP_PRIORITY_LABELS[p]} ({priorityCounts[p]})
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <span className="roadmap-meta">
            {source === "github" ? `live from github.com/${GITHUB_REPO}` : `github.com/${GITHUB_REPO}`}
          </span>
        </div>

        <ul className="roadmap-list">
          {visible.length === 0 ? (
            <li className="roadmap-empty">No roadmap items match the current status &amp; priority filter.</li>
          ) : (
            visible.map((item) => (
              <li key={item.id} className="roadmap-row">
                <span className="roadmap-status">
                  <span className={`status-dot ${item.status}`} />
                  {STATUS_LABELS[item.status]}
                </span>
                <div>
                  <div className="roadmap-title">
                    {item.priority ? (
                      <span
                        className={`roadmap-priority ${item.priority}`}
                        title={ROADMAP_PRIORITY_TITLES[item.priority]}
                      >
                        {ROADMAP_PRIORITY_LABELS[item.priority]}
                      </span>
                    ) : null}
                    {item.url ? (
                      <a href={item.url} target="_blank" rel="noreferrer">
                        {item.title}
                      </a>
                    ) : (
                      item.title
                    )}
                  </div>
                  {item.detail ? <p className="roadmap-detail">{item.detail}</p> : null}
                </div>
                <div className="roadmap-right">
                  <span>{item.area}</span>
                  {item.issueNumber ? (
                    <a href={item.url} target="_blank" rel="noreferrer" className="roadmap-issue">
                      #{item.issueNumber}
                      {item.votes ? ` · 👍 ${item.votes}` : ""}
                    </a>
                  ) : null}
                </div>
              </li>
            ))
          )}
        </ul>
      </div>
    </section>
  );
}

/* ==========================================================================
   Tabbed Code Block
   ========================================================================== */
function CodeTabs({ tabs }: { tabs: Array<{ id: string; label: string; code: string }> }): ReactElement {
  const [active, setActive] = useState(tabs[0]!.id);
  const current = tabs.find((t) => t.id === active) ?? tabs[0]!;
  return (
    <div className="code-box">
      <div className="code-head">
        <div
          className="code-tabs"
          role="tablist"
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const idx = tabs.findIndex((t) => t.id === current.id);
            const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
            setActive(tabs[nextIdx]!.id);
            const btns = e.currentTarget.querySelectorAll<HTMLButtonElement>("button");
            btns[nextIdx]?.focus();
          }}
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={tab.id === current.id}
              className={`code-tab ${tab.id === current.id ? "active" : ""}`}
              onClick={() => setActive(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <CopyButton text={current.code} className="editor-btn" />
      </div>
      <pre>{current.code}</pre>
    </div>
  );
}

/* ==========================================================================
   Page Keyboard Shortcuts & Navigation
   ========================================================================== */
const WORKBENCH_TABS = ["scene3d", "component", "particles"] as const;
const PAGE_SECTIONS = ["top", "why", "studio", "start", "roadmap"] as const;

const SITE_SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: ["1", "2", "3"], label: "Switch Workbench demo (3D / 2.5D / Particles)" },
  { keys: ["[", "]"], label: "Cycle Workbench demo tabs" },
  { keys: ["R"], label: "Trigger / replay active Workbench demo" },
  { keys: ["J", "K"], label: "Jump to next / previous page section" },
  { keys: ["←", "→"], label: "Switch focused tablists & segmented controls" },
  { keys: ["D"], label: "Toggle Light / Dark theme" },
  { keys: ["?"], label: "Toggle this shortcuts overlay" },
  { keys: ["Esc"], label: "Close overlay or leave focused editor" },
];

function isSiteEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function jumpSection(delta: number): void {
  const els = PAGE_SECTIONS.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
  if (els.length === 0) return;
  const scrollY = window.scrollY + 96;
  let currentIdx = 0;
  for (let i = 0; i < els.length; i++) {
    if (els[i]!.offsetTop <= scrollY) currentIdx = i;
  }
  const nextIdx = Math.max(0, Math.min(els.length - 1, currentIdx + delta));
  const target = els[nextIdx]!;
  if (target.id === "top") window.scrollTo({ top: 0, behavior: "smooth" });
  else target.scrollIntoView({ behavior: "smooth", block: "start" });
}

function App(): ReactElement {
  const [appearance, setAppearance] = useState<Appearance>("light");
  const [tab, setTab] = useState<(typeof WORKBENCH_TABS)[number]>("scene3d");
  const [demoTrigger, setDemoTrigger] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = appearance;
  }, [appearance]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;

      if (event.key === "Escape") {
        if (shortcutsOpen) {
          event.preventDefault();
          setShortcutsOpen(false);
        } else if (isSiteEditable(event.target) && event.target instanceof HTMLElement) {
          event.target.blur();
        }
        return;
      }

      if (shortcutsOpen) {
        if (event.key === "?") {
          event.preventDefault();
          setShortcutsOpen(false);
        }
        return;
      }

      if (isSiteEditable(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;

      const lower = event.key.toLowerCase();
      if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen(true);
      } else if (event.key === "1" || event.key === "2" || event.key === "3") {
        event.preventDefault();
        setTab(WORKBENCH_TABS[Number(event.key) - 1]!);
      } else if (event.key === "[" || event.key === "]") {
        event.preventDefault();
        const dir = event.key === "]" ? 1 : -1;
        setTab((cur) => WORKBENCH_TABS[(WORKBENCH_TABS.indexOf(cur) + dir + WORKBENCH_TABS.length) % WORKBENCH_TABS.length]!);
      } else if (lower === "j") {
        event.preventDefault();
        jumpSection(1);
      } else if (lower === "k") {
        event.preventDefault();
        jumpSection(-1);
      } else if (lower === "r") {
        event.preventDefault();
        setDemoTrigger((n) => n + 1);
      } else if (lower === "d") {
        event.preventDefault();
        setAppearance((a) => (a === "light" ? "dark" : "light"));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shortcutsOpen]);

  return (
    <>
      <div className="dev-banner" role="note">
        <div className="wrap">
          <strong>Currently in development — not production ready.</strong> Test and use at your own
          risk/frustration, and{" "}
          <a href="https://github.com/Archetapp/Agimator/issues" target="_blank" rel="noopener noreferrer">
            submit issues
          </a>{" "}
          as they come up. Thanks! — Jared
        </div>
      </div>
      <header className="nav">
        <div className="wrap nav-inner">
          <a href="#" className="brand">
            <AgimatorLogo size={24} decorative={true} />
            <span>Agimator</span>
          </a>
          <nav className="nav-links" aria-label="Main">
            <a href="#why">Why</a>
            <a href="#studio">Studio &amp; MCP</a>
            <a href="/explore">Explore</a>
            <a href="/docs">Docs</a>
            <a href="#start">Quickstart</a>
            <a href="#roadmap">Roadmap</a>
          </nav>
          <div className="nav-right">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              title="Toggle Light / Dark theme (D)"
              onClick={() => setAppearance((a) => (a === "light" ? "dark" : "light"))}
            >
              {appearance === "light" ? "Dark" : "Light"}
            </button>
            <a href="/studio/" className="btn btn-sm btn-primary">
              Open Studio
            </a>
          </div>
        </div>
      </header>

      <main>
        {/* Hero + Live Workbench */}
        <section id="top" className="hero">
          <div className="wrap">
            <div className="hero-top">
              <h1>Rich UI &amp; 3D, authored once in plain JSON.</h1>
              <p className="hero-sub">
                Stop rebuilding springs and 3D interactions separately in Swift, Web, and Kotlin—and stop
                hiding UI inside binary files your coding agent can&apos;t read. One tiny <code>.agim</code>{" "}
                file runs natively everywhere.
              </p>
              <div className="hero-actions">
                <a href="/studio/" className="btn btn-primary">
                  Open Studio in browser
                </a>
                <a href="#start" className="btn">
                  Quickstart
                </a>
                <div className="cmd-box">
                  <span>npx agimator init</span>
                  <CopyButton text="npx agimator init" />
                </div>
              </div>
            </div>

            <div className="workbench">
              <div className="wb-bar">
                <div
                  className="tabs"
                  role="tablist"
                  aria-label="Live runtime demos"
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    e.preventDefault();
                    const idx = WORKBENCH_TABS.indexOf(tab);
                    const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + WORKBENCH_TABS.length) % WORKBENCH_TABS.length;
                    setTab(WORKBENCH_TABS[nextIdx]!);
                    e.currentTarget.querySelectorAll<HTMLButtonElement>("button")[nextIdx]?.focus();
                  }}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "scene3d"}
                    className={`tab ${tab === "scene3d" ? "active" : ""}`}
                    title="3D Scene (1)"
                    onClick={() => setTab("scene3d")}
                  >
                    3D Scene
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "component"}
                    className={`tab ${tab === "component" ? "active" : ""}`}
                    title="2.5D Component (2)"
                    onClick={() => setTab("component")}
                  >
                    2.5D Component
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "particles"}
                    className={`tab ${tab === "particles" ? "active" : ""}`}
                    title="Particles (3)"
                    onClick={() => setTab("particles")}
                  >
                    Particles
                  </button>
                </div>
                <span className="wb-meta">live runtime · editable .agim JSON · press ? for keys</span>
              </div>

              {tab === "scene3d" && <Scene3DDemo trigger={demoTrigger} />}
              {tab === "component" && <ComponentDemo appearance={appearance} trigger={demoTrigger} />}
              {tab === "particles" && <ParticlesDemo appearance={appearance} trigger={demoTrigger} />}
            </div>
          </div>
        </section>

        {/* Why this exists */}
        <section id="why" className="section">
          <div className="wrap">
            <h2>Why this exists</h2>
            <p className="section-desc">
              Shipping tactile, animated UI across iOS, Web, and Android forces an ugly trade-off today.
            </p>
            <div className="cols-3">
              <div className="col-item">
                <h3>Three platforms always drift</h3>
                <p>
                  Rebuilding a tactile button, confetti burst, or 3D card in UIKit, React, and Compose means
                  mismatched springs, triple the code, and three PRs for every polish pass.
                </p>
                <span className="col-mono">1 .agim file → Swift · Web · Kotlin</span>
              </div>
              <div className="col-item">
                <h3>Binary formats fight UI &amp; AI</h3>
                <p>
                  Opaque animation blobs can&apos;t be diffed in Git or written by Claude or Cursor. Text,
                  Dynamic Type, VoiceOver, and Light/Dark tokens belong in native views, not a black-box
                  canvas.
                </p>
                <span className="col-mono">1–7 KB JSON · ~22–63 KB gzip runtime</span>
              </div>
              <div className="col-item">
                <h3>Agents need a verifiable loop</h3>
                <p>
                  Asking an LLM to hand-write Core Animation, WebGL shaders, and Compose breaks constantly.
                  Over MCP, an agent edits one schema, renders real Light &amp; Dark PNGs to inspect its work,
                  and stages diffs for review.
                </p>
                <span className="col-mono">agimator mcp · render_frame · fixtures</span>
              </div>
            </div>
          </div>
        </section>

        {/* Studio in the Browser + MCP */}
        <section id="studio" className="section">
          <div className="wrap">
            <h2>Open agimator.com/studio and connect your agent</h2>
            <p className="section-desc">
              Start building immediately in{" "}
              <a href="/studio/" style={{ textDecoration: "underline" }}>
                agimator.com/studio
              </a>{" "}
              with zero install. When you&apos;re ready to work on a real repo, run{" "}
              <code>npx agimator studio</code> once—<code>agimator.com/studio</code> connects straight to your
              local project over loopback so Claude Code or Cursor can stage MCP edits live in your browser.
            </p>

            <StudioMcpPreview />

            <div className="split-2">
              <CodeTabs
                tabs={[
                  {
                    id: "mcp-json",
                    label: ".mcp.json (agimator.com/studio + MCP)",
                    code: `// 1. Open https://agimator.com/studio in your browser
// 2. Start the local bridge in your project:
//      npx agimator studio
// 3. Register MCP in .mcp.json:
{
  "mcpServers": {
    "agimator": {
      "command": "npx",
      "args": ["-y", "agimator", "mcp"],
      "env": {
        "BBA_EDITOR_URL": "http://127.0.0.1:4142"
      }
    }
  }
}`,
                  },
                  {
                    id: "cli",
                    label: "Claude Code",
                    code: `# Register the MCP server
claude mcp add agimator -e BBA_EDITOR_URL=http://127.0.0.1:4142 -- npx -y agimator mcp

# First prompt to try on an existing repo:
# "Run audit_components on this repo and plan what to convert"`,
                  },
                  {
                    id: "in-browser",
                    label: "In-Browser Co-pilot",
                    code: `# Optional: chat directly inside agimator.com/studio's ⌘J dock
export ANTHROPIC_API_KEY="sk-ant-..."
npx agimator studio`,
                  },
                ]}
              />

              <ul className="tool-list">
                <li>
                  <code>audit_components</code>
                  <span>
                    Scans your repo (Web, Swift, Kotlin, Lottie/Rive) and builds a tiered conversion plan
                    with benefits.
                  </span>
                </li>
                <li>
                  <code>list_theme</code>
                  <span>Reads your Light &amp; Dark colors, typography, radii, and spring tokens.</span>
                </li>
                <li>
                  <code>run_batch</code>
                  <span>Executes atomic Studio commands—staged in ⌘J when Studio is open.</span>
                </li>
                <li>
                  <code>render_frame</code>
                  <span>Captures real Light &amp; Dark PNGs in headless Chrome for visual checks.</span>
                </li>
                <li>
                  <code>play_on_device</code>
                  <span>Streams live edits over SSE to iOS and Android playgrounds.</span>
                </li>
                <li>
                  <code>submit_feature_request</code>
                  <span>Files a missing primitive or feature idea straight to the GitHub Roadmap.</span>
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* Quickstart / Onboarding */}
        <section id="start" className="section">
          <div className="wrap">
            <h2>Quickstart</h2>
            <p className="section-desc">Drop Agimator into an existing project in three steps.</p>

            <div className="steps">
              <div className="step-row">
                <div>
                  <h3>1. Install and scaffold</h3>
                  <p>
                    Creates <code>agimator.config.json</code>, a starter Light/Dark theme, sample components,
                    and <code>.mcp.json</code>.
                  </p>
                </div>
                <CodeTabs
                  tabs={[
                    {
                      id: "init",
                      label: "Shell",
                      code: `npm install agimator
npx agimator init
npx agimator studio`,
                    },
                  ]}
                />
              </div>

              <div className="step-row">
                <div>
                  <h3>2. Validate and generate bindings</h3>
                  <p>Check your files and emit typed Swift, TypeScript, or Kotlin modules.</p>
                </div>
                <CodeTabs
                  tabs={[
                    {
                      id: "codegen",
                      label: "Shell",
                      code: `npx agimator validate
npx agimator codegen-file components/primaryButton.agim --lang ts --out src/primaryButton.ts
npx agimator build`,
                    },
                  ]}
                />
              </div>

              <div className="step-row">
                <div>
                  <h3>3. Mount in your app</h3>
                  <p>Pass your theme resolvers so components inherit your colors, fonts, and Dark Mode.</p>
                </div>
                <CodeTabs
                  tabs={[
                    {
                      id: "web",
                      label: "Web",
                      code: `import { DomComponent, themeColorResolver } from "agimator";

const button = new DomComponent(doc, {
  props: { title: "GET STARTED", role: "primary" },
  theme,
  resolveColor: themeColorResolver(theme, "dark"),
  resolveTextStyle,
});
button.on("tap", handleTap);
button.mount(container);`,
                    },
                    {
                      id: "swift",
                      label: "Swift",
                      code: `import Agimator

let button = try PrimaryButton.makeView(
  .init(title: "GET STARTED", role: .primary),
  resolveColor: { theme.rgba($0) },
  resolveFont: { theme.font($0) }
)
button.on(PrimaryButton.Event.tap.rawValue) { handleTap() }`,
                    },
                    {
                      id: "kotlin",
                      label: "Kotlin",
                      code: `PrimaryButton.Content(
  PrimaryButton.Props(title = "GET STARTED", role = PrimaryButton.Role.Primary),
  resolveColor = theme::rgba,
  resolveTextStyle = theme::textStyle,
) { event ->
  if (event == PrimaryButton.EventName.Tap) handleTap()
}`,
                    },
                  ]}
                />
              </div>
            </div>
          </div>
        </section>

        <RoadmapSection />
      </main>

      <footer className="footer">
        <div className="wrap footer-inner">
          <span>Agimator · MIT License</span>
          <div className="footer-links">
            <button
              type="button"
              className="footer-key-btn"
              onClick={() => setShortcutsOpen(true)}
              title="Keyboard shortcuts (?)"
            >
              Shortcuts <kbd className="site-kbd">?</kbd>
            </button>
            <a href="#why">Why</a>
            <a href="#studio">Studio &amp; MCP</a>
            <a href="#start">Quickstart</a>
            <a href="#roadmap">Roadmap</a>
            <a href="/docs">Docs</a>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              GitHub ↗
            </a>
          </div>
        </div>
      </footer>

      {shortcutsOpen ? (
        <div
          className="site-modal-scrim"
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts"
          onPointerDown={(e) => e.target === e.currentTarget && setShortcutsOpen(false)}
        >
          <div className="site-modal">
            <div className="site-modal-head">
              <b>Keyboard Navigation</b>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setShortcutsOpen(false)}
              >
                Close <kbd className="site-kbd">Esc</kbd>
              </button>
            </div>
            <div className="site-modal-list">
              {SITE_SHORTCUTS.map((item) => (
                <div key={item.label} className="site-modal-row">
                  <span>{item.label}</span>
                  <span className="site-modal-keys">
                    {item.keys.map((k) => (
                      <kbd key={k} className="site-kbd">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<App />);
}
