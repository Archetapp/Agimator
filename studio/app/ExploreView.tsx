import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import {
  DomComponent,
  WebScene3DController,
  checkDocument,
  checkTheme,
  themeColorResolver,
  type Appearance,
  type ColorResolver,
  type PropValue,
  type Theme,
} from "../../web/src/index.js";
import { createBookTextures, DEMO_THEME } from "../../site/demos.js";
import { isObject, type JsonObject } from "../core/index.js";
import {
  fetchExploreFeed,
  getFeaturedExploreItems,
  getSavedExploreAuthor,
  loadExploreItemPayload,
  parseExploreAuthor,
  publishToExplore,
  renderStagePreviewDataUrl,
  resolveExploreShareUrl,
  subscribeExplore,
  type ExploreFeedItem,
  type ExploreKind,
} from "./explore-client.js";
import { Icon } from "./icons.js";
import type { SharePayload } from "./share-link.js";
import { EditorStage } from "./stage.js";
import {
  copyTextToClipboard,
  createShareLink,
  importExploreCreation,
  switchArea,
  toast,
  useStudio,
} from "./store.js";

type KindFilter = "all" | ExploreKind;

function relativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 45) return "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function kindBadgeLabel(kind: ExploreKind): string {
  if (kind === "scene3d") return "3D Scene";
  if (kind === "component") return "Component";
  return "2D Animation";
}

function resolvePayloadTheme(payload: SharePayload, fallbackTheme: Theme | null): Theme {
  if (payload.theme) {
    const checked = checkTheme(payload.theme);
    if (checked.theme) return checked.theme;
  }
  return fallbackTheme ?? DEMO_THEME;
}

function makeFallbackColorResolver(primary: Theme, appearance: Appearance): ColorResolver {
  const resolvePrimary = themeColorResolver(primary, appearance);
  const resolveDemo = themeColorResolver(DEMO_THEME, appearance);
  return (token: string) => resolvePrimary(token) ?? resolveDemo(token);
}

/** Real live interactive runtime stage for any Explore creation (Component, 3D Scene, or 2D Animation). */
function ExploreLiveStage({
  payload,
  appearance,
}: {
  payload: SharePayload;
  appearance: Appearance;
}): ReactElement {
  const { theme: workspaceTheme } = useStudio();
  const checked = useMemo(() => checkDocument(payload.doc.raw), [payload.doc.raw]);
  const doc = checked.doc;
  const resolvedTheme = useMemo(
    () => resolvePayloadTheme(payload, workspaceTheme),
    [payload, workspaceTheme],
  );
  const [replayCount, setReplayCount] = useState(0);
  const [activeState, setActiveState] = useState<string | null>(payload.state ?? null);
  const [propOverrides, setPropOverrides] = useState<Record<string, PropValue>>({});
  const compHostRef = useRef<HTMLDivElement>(null);
  const compRef = useRef<DomComponent | null>(null);
  const canvas3dRef = useRef<HTMLCanvasElement>(null);
  const ctrl3dRef = useRef<WebScene3DController | null>(null);
  const animSceneRef = useRef<HTMLDivElement>(null);

  const scene3dStates = useMemo(() => {
    if (!doc?.scene3d?.states) return [];
    return Object.keys(doc.scene3d.states);
  }, [doc]);

  const scene3dActions = useMemo(() => {
    if (!doc?.scene3d?.actions) return [];
    return Object.keys(doc.scene3d.actions);
  }, [doc]);

  const compPropsMeta = useMemo(() => {
    const rawComp = isObject(payload.doc.raw.component) ? (payload.doc.raw.component as JsonObject) : null;
    return rawComp && isObject(rawComp.props) ? (rawComp.props as Record<string, JsonObject>) : {};
  }, [payload.doc.raw]);

  const compTimelines = useMemo(() => {
    const rawComp = isObject(payload.doc.raw.component) ? (payload.doc.raw.component as JsonObject) : null;
    return rawComp && isObject(rawComp.timelines) ? Object.keys(rawComp.timelines) : [];
  }, [payload.doc.raw]);
  const [activeCompTimeline, setActiveCompTimeline] = useState<string>("");

  // Mount live DomComponent
  useEffect(() => {
    if (!doc?.component || !compHostRef.current) return;
    const host = compHostRef.current;
    host.innerHTML = "";
    const comp = new DomComponent(doc, {
      props: propOverrides,
      theme: resolvedTheme,
      resolveColor: makeFallbackColorResolver(resolvedTheme, appearance),
    });
    comp.mount(host);
    compRef.current = comp;
    setActiveCompTimeline("");
    return () => {
      comp.destroy();
      compRef.current = null;
    };
  }, [doc, resolvedTheme]);

  useEffect(() => {
    compRef.current?.setProps(propOverrides);
  }, [propOverrides]);

  useEffect(() => {
    compRef.current?.setColorResolver(makeFallbackColorResolver(resolvedTheme, appearance));
  }, [resolvedTheme, appearance]);

  // Mount live WebScene3DController
  useEffect(() => {
    if (!doc?.scene3d || !canvas3dRef.current) return;
    const canvas = canvas3dRef.current;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
    };
    resize();

    const textures = doc.name === "agimatorFieldGuide" ? createBookTextures() : null;
    const controller = new WebScene3DController(doc, canvas, {
      theme: resolvedTheme,
      resolveColor: makeFallbackColorResolver(resolvedTheme, appearance),
      colorSlots: textures ? { clothColor: textures.clothColor } : undefined,
      interactive: true,
      onStateChange: (next) => setActiveState(next),
    });
    if (textures) {
      controller.setSlotTexture("frontCover", textures.frontCover);
      controller.setSlotTexture("spine", textures.spine);
      controller.setSlotTexture("leftPage", textures.leftPage);
      controller.setSlotTexture("rightPage", textures.rightPage);
    }
    const statesMap = doc.scene3d.states ?? {};
    if (payload.state && payload.state in statesMap) {
      controller.snap(payload.state);
      setActiveState(payload.state);
    } else {
      setActiveState(doc.scene3d.initialState ?? Object.keys(statesMap)[0] ?? null);
    }
    controller.render();
    ctrl3dRef.current = controller;

    const ro = new ResizeObserver(() => {
      resize();
      controller.render();
    });
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      controller.destroy();
      ctrl3dRef.current = null;
    };
  }, [doc, payload.state]);

  // Mount live 2D animation using Studio's EditorStage (handles centered origin, box/origin stages, particles & targets)
  useEffect(() => {
    if (!doc || doc.component || doc.scene3d) return;
    const scene = animSceneRef.current;
    if (!scene) return;
    const timelineNames = Object.keys(doc.timelines ?? {});
    const tlName =
      payload.timeline && timelineNames.includes(payload.timeline)
        ? payload.timeline
        : timelineNames[0];
    if (!tlName) return;

    const stage = new EditorStage(scene, () => {}, makeFallbackColorResolver(resolvedTheme, appearance));
    const paramOverrides: Record<string, number> = {};
    if ("burstSeed" in doc.params) {
      paramOverrides.burstSeed = ((7 + replayCount * 11) % 97) + 1;
    }

    let cancelled = false;
    let loopTimer = 0;

    try {
      stage.load(doc, tlName, 0, paramOverrides, false);
      const runPlay = () => {
        if (cancelled) return;
        stage.play(0, () => {
          if (cancelled) return;
          loopTimer = window.setTimeout(() => runPlay(), 550);
        });
      };
      runPlay();
    } catch {
      // Ignore malformed timeline previews
    }

    return () => {
      cancelled = true;
      window.clearTimeout(loopTimer);
      stage.pause();
      scene.replaceChildren();
    };
  }, [doc, payload.timeline, resolvedTheme, appearance, replayCount]);

  if (!doc) {
    return (
      <div className={`explore-live-stage ${appearance}`}>
        <span className="note">Couldn&apos;t parse this .agim document for live preview.</span>
      </div>
    );
  }

  if (doc.scene3d) {
    return (
      <div className={`explore-live-stage scene3d ${appearance}`}>
        <canvas ref={canvas3dRef} className="explore-live-canvas3d" />
        <div className="explore-live-controls">
          <span className="explore-live-hint">Drag to orbit · Scroll to zoom</span>
          <div className="explore-live-pills">
            {scene3dStates.map((st) => (
              <button
                key={st}
                type="button"
                className={`explore-pill-btn${activeState === st ? " on" : ""}`}
                onClick={() => {
                  ctrl3dRef.current?.transition(st);
                  setActiveState(st);
                }}
              >
                {st}
              </button>
            ))}
            {scene3dActions.map((act) => (
              <button
                key={act}
                type="button"
                className="explore-pill-btn"
                onClick={() => ctrl3dRef.current?.runAction(act)}
              >
                ▶ {act}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (doc.component) {
    const interactiveProps = Object.entries(compPropsMeta).filter(
      ([, p]) => p.type === "bool" || p.type === "enum",
    );
    return (
      <div className={`explore-live-stage component ${appearance}`}>
        <div className="explore-live-comp-center">
          <div ref={compHostRef} />
        </div>
        <div className="explore-live-controls">
          <span className="explore-live-hint">Interactive component — hover &amp; click directly</span>
          {interactiveProps.length > 0 || compTimelines.length > 0 ? (
            <div className="explore-live-pills">
              {compTimelines.length > 0 ? (
                <label className="explore-pill-select" title="Play a component timeline">
                  <span className="explore-pill-select-label">animate</span>
                  <select
                    value={activeCompTimeline}
                    aria-label="Play component timeline"
                    onChange={(e) => {
                      const next = e.target.value;
                      setActiveCompTimeline(next);
                      if (next) compRef.current?.play(next);
                      else compRef.current?.stop();
                    }}
                  >
                    <option value="">idle</option>
                    {compTimelines.map((tl) => (
                      <option key={tl} value={tl}>
                        ▶ {tl}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevronDown" size={11} />
                </label>
              ) : null}
              {interactiveProps.map(([name, prop]) => {
                if (prop.type === "bool") {
                  const val = Boolean(propOverrides[name] ?? prop.default ?? false);
                  return (
                    <button
                      key={name}
                      type="button"
                      className={`explore-pill-btn${val ? " on" : ""}`}
                      onClick={() => setPropOverrides((prev) => ({ ...prev, [name]: !val }))}
                    >
                      {name}: {val ? "on" : "off"}
                    </button>
                  );
                }
                const values = Array.isArray(prop.values) ? (prop.values as string[]) : [];
                const cur = String(propOverrides[name] ?? prop.default ?? values[0] ?? "");
                return (
                  <label key={name} className="explore-pill-select" title={String(prop.doc ?? `Choose ${name}`)}>
                    <span className="explore-pill-select-label">{name}</span>
                    <select
                      value={cur}
                      aria-label={name}
                      onChange={(e) => setPropOverrides((prev) => ({ ...prev, [name]: e.target.value }))}
                    >
                      {values.map((val) => (
                        <option key={val} value={val}>
                          {val}
                        </option>
                      ))}
                    </select>
                    <Icon name="chevronDown" size={11} />
                  </label>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`explore-live-stage animation ${appearance}`}
      onClick={() => setReplayCount((n) => n + 1)}
      title="Click anywhere to replay"
    >
      <div ref={animSceneRef} className="explore-live-anim-scene" />
      <div className="explore-live-controls">
        <span className="explore-live-hint">Live 2D .agim timeline · click to replay</span>
        <button
          type="button"
          className="explore-pill-btn"
          onClick={(e) => {
            e.stopPropagation();
            setReplayCount((n) => n + 1);
          }}
        >
          <Icon name="refresh" size={12} /> Replay
        </button>
      </div>
    </div>
  );
}

/** Interactive preview modal for trying an Explore creation live before importing/opening it. */
function ExplorePreviewModal({
  item,
  inLibrary,
  onClose,
}: {
  item: ExploreFeedItem;
  inLibrary: boolean;
  onClose: () => void;
}): ReactElement {
  const [payload, setPayload] = useState<SharePayload | null>(item.payload ?? null);
  const [loading, setLoading] = useState(!item.payload);
  const [error, setError] = useState<string | null>(null);
  const [stageAppearance, setStageAppearance] = useState<Appearance>(item.appearance);
  const [opening, setOpening] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (item.payload) {
      setPayload(item.payload);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void loadExploreItemPayload(item)
      .then((loaded) => {
        if (!cancelled) {
          setPayload(loaded);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError((err as Error).message || "Couldn't load creation");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [item]);

  const handleAddToLibrary = async (asCopy = false) => {
    if (opening) return;
    setOpening(true);
    try {
      const resolved = payload ?? (await loadExploreItemPayload(item));
      const ok = await importExploreCreation(resolved, { label: item.title, asCopy });
      if (ok) onClose();
    } catch (err) {
      toast((err as Error).message || "Couldn't add creation to library", "error");
    } finally {
      setOpening(false);
    }
  };

  const handleCopyLink = async () => {
    try {
      const url = await resolveExploreShareUrl(item);
      const ok = await copyTextToClipboard(url);
      if (ok) {
        setCopied(true);
        toast(`Copied link for "${item.title}"`);
        window.setTimeout(() => setCopied(false), 2000);
      }
    } catch (err) {
      toast((err as Error).message || "Couldn't copy link", "error");
    }
  };

  return (
    <div
      className="explore-modal-scrim"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${item.title}`}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="explore-modal">
        <div className="explore-modal-head">
          <div className="explore-modal-title-row">
            <h2>{item.title}</h2>
            <span className={`explore-kind-pill kind-${item.kind}`}>{kindBadgeLabel(item.kind)}</span>
            <span className="explore-size-pill">{item.sizeLabel}</span>
          </div>
          <div className="explore-modal-head-actions">
            <button
              type="button"
              className="icon-button"
              title={`Switch preview to ${stageAppearance === "light" ? "dark" : "light"} backdrop`}
              onClick={() => setStageAppearance((a) => (a === "light" ? "dark" : "light"))}
            >
              <Icon name={stageAppearance === "light" ? "sun" : "moon"} size={14} />
            </button>
            <button type="button" className="icon-button" title="Close (Esc)" onClick={onClose}>
              <Icon name="close" size={14} />
            </button>
          </div>
        </div>

        <div className="explore-modal-stage-wrap">
          {loading ? (
            <div className={`explore-live-stage ${stageAppearance}`}>
              <span className="note">Loading live .agim runtime…</span>
            </div>
          ) : error ? (
            <div className={`explore-live-stage ${stageAppearance}`}>
              <span className="note">{error}</span>
            </div>
          ) : payload ? (
            <ExploreLiveStage payload={payload} appearance={stageAppearance} />
          ) : null}
        </div>

        <div className="explore-modal-foot">
          <div className="explore-modal-meta">
            <p className="explore-modal-desc">{item.description}</p>
            <span className="explore-modal-byline">
              Shared by{" "}
              {(() => {
                const author = parseExploreAuthor(item.author);
                return author.href ? (
                  <a href={author.href} target="_blank" rel="noreferrer noopener" className="explore-author-link">
                    {author.label}
                  </a>
                ) : (
                  <b>{author.label}</b>
                );
              })()}
              {!item.featured ? ` · ${relativeTime(item.publishedAt)}` : " · Featured Showcase"}
            </span>
          </div>
          <div className="explore-modal-actions">
            <button type="button" className="bridge-mini" onClick={() => void handleCopyLink()}>
              <Icon name={copied ? "check" : "link"} size={13} />
              <span>{copied ? "Copied!" : "Copy Link"}</span>
            </button>
            {!item.featured && item.url ? (
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer"
                className="bridge-mini"
                style={{ textDecoration: "none" }}
              >
                Playground ↗
              </a>
            ) : null}
            {inLibrary ? (
              <button
                type="button"
                className="bridge-mini"
                disabled={opening || loading}
                onClick={() => void handleAddToLibrary(true)}
                title="Import as a fresh copy in your library so your existing version stays untouched"
              >
                <Icon name="copy" size={13} />
                <span>Remix Copy</span>
              </button>
            ) : null}
            <button
              type="button"
              className="bridge-btn primary"
              disabled={opening || loading}
              onClick={() => void handleAddToLibrary(false)}
            >
              <Icon name={inLibrary ? "components" : "plus"} size={13} />
              <span>{opening ? "Adding…" : inLibrary ? "Edit in Library" : "Add to Library & Edit"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Spacious popup modal for publishing any creation from the workspace to the Explore community gallery. */
export function ExplorePublishModal({
  initialDoc: initialDocProp,
  initialIncludeTheme = true,
  onClose,
  onPublished,
}: {
  initialDoc?: string | null;
  initialIncludeTheme?: boolean;
  onClose: () => void;
  onPublished?: (entry: ExploreFeedItem) => void;
}): ReactElement {
  const { documents, selection } = useStudio();
  const docList = useMemo(
    () => Object.values(documents).sort((a, b) => a.name.localeCompare(b.name)),
    [documents],
  );
  const initialDoc =
    (initialDocProp && documents[initialDocProp]
      ? initialDocProp
      : selection.doc && documents[selection.doc]
        ? selection.doc
        : docList[0]?.name) ?? "";
  const [selectedDoc, setSelectedDoc] = useState(initialDoc);
  const [includeTheme, setIncludeTheme] = useState(initialIncludeTheme);
  const [title, setTitle] = useState(initialDoc);
  const [description, setDescription] = useState(() => {
    const raw = initialDoc ? documents[initialDoc]?.raw.doc : "";
    return typeof raw === "string" ? raw : "";
  });
  const [author, setAuthor] = useState(() => getSavedExploreAuthor());
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [payload, setPayload] = useState<SharePayload | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publishedEntry, setPublishedEntry] = useState<ExploreFeedItem | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!selectedDoc) {
      setPreviewSrc(null);
      setPayload(null);
      return;
    }
    let cancelled = false;
    void createShareLink({ doc: selectedDoc, includeTheme, hosted: false, copy: false }).then((res) => {
      if (cancelled || !res) return;
      setPayload(res.payload);
      setPreviewSrc(renderStagePreviewDataUrl(res.payload));
    });
    return () => {
      cancelled = true;
    };
  }, [selectedDoc, includeTheme]);

  const handleSelectDoc = (nextName: string) => {
    setSelectedDoc(nextName);
    setTitle(nextName);
    const rawDoc = documents[nextName]?.raw.doc;
    setDescription(typeof rawDoc === "string" ? rawDoc : "");
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDoc || publishing) return;
    setPublishing(true);
    setError(null);
    let activePayload = payload;
    if (!activePayload) {
      const res = await createShareLink({ doc: selectedDoc, includeTheme, hosted: false, copy: false });
      activePayload = res?.payload ?? null;
    }
    if (!activePayload) {
      setPublishing(false);
      setError("Couldn't prepare this document for Explore.");
      return;
    }
    const outcome = await publishToExplore({
      payload: activePayload,
      title: title || selectedDoc,
      description,
      author,
    });
    setPublishing(false);
    if (!outcome.ok) {
      setError(outcome.error);
      toast(outcome.error, "error");
      return;
    }
    setPublishedEntry(outcome.entry);
    toast(`Shared "${outcome.entry.title}" to Explore!`);
    onPublished?.(outcome.entry);
  };

  const handleCopyPublishedUrl = async () => {
    if (!publishedEntry?.url) return;
    const ok = await copyTextToClipboard(publishedEntry.url);
    if (ok) {
      setCopiedUrl(true);
      toast(`Copied link for "${publishedEntry.title}"`);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    }
  };

  const modalContent = (
    <div
      className="explore-modal-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Share a creation to Explore"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="explore-modal explore-publish-modal">
        <div className="explore-modal-head">
          <div className="explore-modal-title-row">
            <span className="explore-publish-head-icon">
              <Icon name="explore" size={16} />
            </span>
            <div>
              <h2>Share to Explore</h2>
              <p className="explore-publish-sub">
                Publish to the community gallery so anyone can try it live and add it to their library.
              </p>
            </div>
          </div>
          <button type="button" className="icon-button" title="Close (Esc)" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>

        {publishedEntry ? (
          <div className="explore-publish-body">
            {previewSrc ? (
              <div className="explore-publish-preview">
                <img src={previewSrc} alt={`Preview of ${publishedEntry.title}`} />
              </div>
            ) : null}

            <div className="explore-publish-success">
              <div className="explore-publish-success-head">
                <Icon name="check" size={15} />
                <strong>{publishedEntry.title} is live on Explore!</strong>
              </div>
              <p>Anyone can now interact with it live, share its link, or import it into their Studio library.</p>
              <div className="explore-publish-url-row">
                <input
                  type="text"
                  readOnly
                  className="explore-field-input mono"
                  value={publishedEntry.url}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Published share link"
                />
                <button
                  type="button"
                  className="explore-modal-btn secondary"
                  onClick={() => void handleCopyPublishedUrl()}
                >
                  <Icon name={copiedUrl ? "check" : "link"} size={13} />
                  <span>{copiedUrl ? "Copied!" : "Copy Link"}</span>
                </button>
              </div>
            </div>

            <div className="explore-publish-foot">
              <button type="button" className="explore-modal-btn secondary" onClick={onClose}>
                Done
              </button>
              <button
                type="button"
                className="explore-modal-btn primary"
                onClick={() => {
                  onClose();
                  switchArea("explore");
                }}
              >
                <Icon name="explore" size={14} />
                <span>View in Explore →</span>
              </button>
            </div>
          </div>
        ) : (
          <form className="explore-publish-body" onSubmit={(e) => void handleSubmit(e)}>
            {docList.length === 0 ? (
              <p className="note">Your workspace doesn&apos;t have any .agim documents yet. Create one first to share it!</p>
            ) : (
              <>
                {previewSrc ? (
                  <div className="explore-publish-preview">
                    <img src={previewSrc} alt={`Preview of ${selectedDoc}`} />
                  </div>
                ) : null}

                <label className="explore-field">
                  <span className="explore-field-label">Creation from workspace</span>
                  <select
                    className="explore-field-input"
                    value={selectedDoc}
                    onChange={(e) => handleSelectDoc(e.target.value)}
                  >
                    {docList.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name} ({d.kind === "component" ? "Component" : isObject(d.raw.scene3d) ? "3D Scene" : "Animation"})
                      </option>
                    ))}
                  </select>
                </label>

                <div className="explore-field-row">
                  <label className="explore-field">
                    <span className="explore-field-label">Title</span>
                    <input
                      type="text"
                      className="explore-field-input"
                      maxLength={64}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={selectedDoc}
                    />
                  </label>

                  <label className="explore-field">
                    <span className="explore-field-label">
                      Social handle or link <span className="muted">(optional)</span>
                    </span>
                    <input
                      type="text"
                      className="explore-field-input"
                      maxLength={80}
                      value={author}
                      onChange={(e) => setAuthor(e.target.value)}
                      placeholder="@handle, x.com/you, or github.com/you"
                    />
                  </label>
                </div>

                <label className="explore-field">
                  <span className="explore-field-label-row">
                    <span className="explore-field-label">Description</span>
                    <span className="explore-field-count">{description.length}/220</span>
                  </span>
                  <textarea
                    className="explore-field-input explore-field-textarea"
                    rows={3}
                    maxLength={220}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Describe what makes this creation fun or useful…"
                  />
                </label>

                <label className="explore-checkbox">
                  <input
                    type="checkbox"
                    checked={includeTheme}
                    onChange={(e) => setIncludeTheme(e.target.checked)}
                  />
                  <span>Include active theme tokens (keeps your exact colors &amp; typography)</span>
                </label>

                {error ? <div className="bridge-error">{error}</div> : null}

                <div className="explore-publish-foot">
                  <button type="button" className="explore-modal-btn secondary" onClick={onClose}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="explore-modal-btn primary"
                    disabled={publishing || !selectedDoc}
                  >
                    <Icon name="explore" size={14} />
                    <span>{publishing ? "Publishing to Explore…" : "Publish to Explore"}</span>
                  </button>
                </div>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
}

function ExploreCard({
  item,
  inLibrary,
  onPreview,
  onAddToLibrary,
  onCopyLink,
  busy,
}: {
  item: ExploreFeedItem;
  inLibrary: boolean;
  onPreview: (item: ExploreFeedItem) => void;
  onAddToLibrary: (item: ExploreFeedItem) => void;
  onCopyLink: (item: ExploreFeedItem) => void;
  busy: boolean;
}): ReactElement {
  const [imgFailed, setImgFailed] = useState(false);
  const inlineThumb = useMemo(() => {
    if (!item.payload) return null;
    return renderStagePreviewDataUrl(item.payload, item.id);
  }, [item.id, item.payload]);
  const thumbSrc = inlineThumb || (!imgFailed ? item.previewUrl : null);

  return (
    <article className="explore-card">
      <button
        type="button"
        className={`explore-card-stage ${item.appearance}`}
        onClick={() => onPreview(item)}
        title={`Try "${item.title}" live`}
      >
        {thumbSrc ? (
          <img
            src={thumbSrc}
            alt={item.title}
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div className="explore-card-fallback">
            <Icon name={item.kind === "scene3d" ? "cube" : item.kind === "component" ? "components" : "animations"} size={24} />
          </div>
        )}
        <div className="explore-card-badges">
          <span className={`explore-kind-pill kind-${item.kind}`}>{kindBadgeLabel(item.kind)}</span>
          {item.featured ? <span className="explore-featured-pill">Featured</span> : null}
        </div>
        <span className="explore-card-try">Try Live</span>
      </button>

      <div className="explore-card-body">
        <div className="explore-card-top">
          <button type="button" className="explore-card-title" onClick={() => onPreview(item)}>
            {item.title}
          </button>
          <span className="explore-size-pill">{item.sizeLabel}</span>
        </div>
        <p className="explore-card-desc">{item.description}</p>
        <div className="explore-card-foot">
          <span className="explore-card-author" title={`Shared by ${item.author}`}>
            {(() => {
              const author = parseExploreAuthor(item.author);
              return author.href ? (
                <a
                  href={author.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="explore-author-link"
                  onClick={(e) => e.stopPropagation()}
                >
                  {author.label}
                </a>
              ) : (
                author.label
              );
            })()}
            {!item.featured ? <span className="explore-card-dot">· {relativeTime(item.publishedAt)}</span> : null}
          </span>
          <div className="explore-card-actions">
            <button
              type="button"
              className="explore-card-icon-btn"
              title="Copy share link"
              aria-label={`Copy share link for ${item.title}`}
              onClick={() => onCopyLink(item)}
            >
              <Icon name="link" size={13} />
            </button>
            <button
              type="button"
              className="explore-card-open-btn"
              disabled={busy}
              title={inLibrary ? `Open ${item.name} in your Studio library to edit` : `Bring ${item.name} into your Studio library and open it for editing`}
              onClick={() => onAddToLibrary(item)}
            >
              {busy ? "Adding…" : inLibrary ? "Edit in Library" : "+ Add to Library"}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

/** Full-width Explore gallery for browsing, testing live, and remixing community `.agim` creations. */
export function ExploreView(): ReactElement {
  const { documents } = useStudio();
  const [community, setCommunity] = useState<ExploreFeedItem[]>([]);
  const [featured, setFeatured] = useState<ExploreFeedItem[]>(() => getFeaturedExploreItems());
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(true);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [previewItem, setPreviewItem] = useState<ExploreFeedItem | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const refresh = () => {
    setLoading(true);
    void fetchExploreFeed().then((res) => {
      setCommunity(res.community);
      setFeatured(res.featured);
      setOnline(res.online);
      setLoading(false);
    });
  };

  useEffect(() => {
    refresh();
    return subscribeExplore(() => refresh());
  }, []);

  const allItems = useMemo(() => [...community, ...featured], [community, featured]);

  const counts = useMemo(() => {
    const c = { all: allItems.length, component: 0, scene3d: 0, animation: 0 };
    for (const item of allItems) c[item.kind] += 1;
    return c;
  }, [allItems]);

  const matches = (item: ExploreFeedItem) => {
    if (kindFilter !== "all" && item.kind !== kindFilter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.author.toLowerCase().includes(q)
    );
  };

  const filteredCommunity = useMemo(() => community.filter(matches), [community, kindFilter, query]);
  const filteredFeatured = useMemo(() => featured.filter(matches), [featured, kindFilter, query]);

  const handleOpenInStudio = async (item: ExploreFeedItem) => {
    if (openingId) return;
    setOpeningId(item.id);
    try {
      const payload = await loadExploreItemPayload(item);
      await importExploreCreation(payload, { label: item.title });
    } catch (err) {
      toast((err as Error).message || "Couldn't open creation in Studio", "error");
    } finally {
      setOpeningId(null);
    }
  };

  const handleCopyLink = async (item: ExploreFeedItem) => {
    try {
      const url = await resolveExploreShareUrl(item);
      const ok = await copyTextToClipboard(url);
      if (ok) toast(`Copied share link for "${item.title}"`);
      else toast("Clipboard blocked by browser", "error");
    } catch (err) {
      toast((err as Error).message || "Couldn't copy share link", "error");
    }
  };

  const hasWorkspaceDocs = Object.keys(documents).length > 0;

  return (
    <main className="explore-view" aria-label="Explore community creations">
      <div className="explore-inner">
        <header className="explore-hero">
          <div className="explore-hero-copy">
            <div className="explore-hero-eyebrow">
              <Icon name="explore" size={13} />
              <span>Community Gallery</span>
            </div>
            <h1>Explore Creations</h1>
            <p>
              Try interactive 2D components, particle animations, and real-time 3D scenes built in plain{" "}
              <code>.agim</code> JSON — or open any creation straight into Studio to remix it.
            </p>
          </div>
          <div className="explore-hero-actions">
            <button
              type="button"
              className="bridge-btn primary explore-share-cta"
              disabled={!hasWorkspaceDocs}
              onClick={() => setPublishOpen(true)}
            >
              <Icon name="plus" size={14} />
              <span>Share Creation</span>
            </button>
          </div>
        </header>

        <div className="explore-toolbar">
          <div className="explore-search">
            <Icon name="search" size={14} />
            <input
              type="text"
              data-studio-search="explore"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search creations, authors, or 3D scenes… (/)"
            />
            {query ? (
              <button type="button" className="clear-search" onClick={() => setQuery("")} title="Clear search">
                <Icon name="close" size={12} />
              </button>
            ) : (
              <kbd className="kbd search-kbd">/</kbd>
            )}
          </div>

          <div className="explore-filters" role="tablist" aria-label="Filter creations by type">
            {([
              ["all", `All (${counts.all})`],
              ["component", `Components (${counts.component})`],
              ["scene3d", `3D Scenes (${counts.scene3d})`],
              ["animation", `2D Animations (${counts.animation})`],
            ] as Array<[KindFilter, string]>).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={kindFilter === key}
                className={`explore-filter-pill${kindFilter === key ? " on" : ""}`}
                onClick={() => setKindFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="icon-button"
            title="Refresh community creations"
            aria-label="Refresh community creations"
            onClick={refresh}
          >
            <Icon name="refresh" size={14} />
          </button>
        </div>

        {/* Community section */}
        <section className="explore-section">
          <div className="explore-section-head">
            <h2>
              Community Shares
              {community.length > 0 ? <span className="explore-section-count">{filteredCommunity.length}</span> : null}
            </h2>
            {!online && !loading ? (
              <span className="explore-status-note">Offline — showing cached &amp; featured creations</span>
            ) : loading ? (
              <span className="explore-status-note">Loading latest creations…</span>
            ) : null}
          </div>

          {filteredCommunity.length > 0 ? (
            <div className="explore-grid">
              {filteredCommunity.map((item) => (
                <ExploreCard
                  key={item.id}
                  item={item}
                  inLibrary={Boolean(documents[item.name])}
                  busy={openingId === item.id}
                  onPreview={setPreviewItem}
                  onAddToLibrary={(it) => void handleOpenInStudio(it)}
                  onCopyLink={(it) => void handleCopyLink(it)}
                />
              ))}
            </div>
          ) : !loading && community.length === 0 ? (
            <div className="explore-empty-banner">
              <div className="explore-empty-copy">
                <strong>Be the first to share a creation!</strong>
                <span>
                  Open any component, animation, or 3D scene and click <b>Share → Share to Explore</b> (or press{" "}
                  <b>Share Creation</b> above) to publish it here.
                </span>
              </div>
              {hasWorkspaceDocs ? (
                <button
                  type="button"
                  className="bridge-btn primary"
                  onClick={() => setPublishOpen(true)}
                >
                  Share to Explore
                </button>
              ) : null}
            </div>
          ) : !loading ? (
            <p className="note">No community shares match &ldquo;{query}&rdquo;.</p>
          ) : null}
        </section>

        {/* Featured Showcases section */}
        {filteredFeatured.length > 0 ? (
          <section className="explore-section">
            <div className="explore-section-head">
              <h2>
                Featured Showcases
                <span className="explore-section-count">{filteredFeatured.length}</span>
              </h2>
              <span className="explore-status-note">Click any card to interact live</span>
            </div>
            <div className="explore-grid">
              {filteredFeatured.map((item) => (
                <ExploreCard
                  key={item.id}
                  item={item}
                  inLibrary={Boolean(documents[item.name])}
                  busy={openingId === item.id}
                  onPreview={setPreviewItem}
                  onAddToLibrary={(it) => void handleOpenInStudio(it)}
                  onCopyLink={(it) => void handleCopyLink(it)}
                />
              ))}
            </div>
          </section>
        ) : null}
      </div>

      {previewItem ? (
        <ExplorePreviewModal
          item={previewItem}
          inLibrary={Boolean(documents[previewItem.name])}
          onClose={() => setPreviewItem(null)}
        />
      ) : null}

      {publishOpen ? (
        <ExplorePublishModal onClose={() => setPublishOpen(false)} onPublished={refresh} />
      ) : null}
    </main>
  );
}
