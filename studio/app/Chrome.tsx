import { useEffect, useRef, useState, type ReactElement } from "react";
import {
  FALLBACK_ROADMAP,
  GITHUB_ISSUES_URL,
  GITHUB_NEW_ISSUE_URL,
  GITHUB_REPO,
  ROADMAP_PRIORITY_LABELS,
  ROADMAP_PRIORITY_ORDER,
  ROADMAP_PRIORITY_TITLES,
  fetchGitHubRoadmap,
  sortRoadmapItems,
  type RoadmapItem,
  type RoadmapPriority,
  type RoadmapStatus,
} from "../../site/roadmap.js";
import { renderShareOgSvg } from "../../tools/bba/og-render.js";
import { AgimatorLogo } from "./AgimatorLogo.js";
import { ExplorePublishModal } from "./ExploreView.js";
import { StudioRailTab, type RailTabIcon } from "./StudioRailTab.js";
import { StudioUtilityTab } from "./StudioUtilityTab.js";
import { Icon } from "./icons.js";
import { STUDIO_SHORTCUT_GROUPS } from "./keyboard.js";
import { activeDuration, seekFrame, stepFrame, togglePlay } from "./playback.js";
import type { SharePayload } from "./share-link.js";
import { applyBridgeUpdate, checkBridgeUpdate, connectBridge, copyTextToClipboard, createShareLink, disconnectBridge, exportDocument, openPalette, redo, resetSandbox, save, select, switchArea, toast, undo, update, updateDock, useStudio, type Area, type MenuItem } from "./store.js";

const AREAS: Array<{ area: Area; icon: RailTabIcon; label: string; shortcut: string }> = [
  { area: "library", icon: "components", label: "Library", shortcut: "1" },
  { area: "theme", icon: "theme", label: "Theme", shortcut: "2" },
  { area: "explore", icon: "explore", label: "Explore", shortcut: "3" },
];

/** Design and Agent tabs, shown when the dock is open on narrower viewports. */
export function RightTabs(): ReactElement {
  const { rightTab, status } = useStudio();
  return (
    <div className="right-tabs">
      <button className={rightTab === "design" ? "on" : ""} onClick={() => update({ rightTab: "design" })}>
        Inspect
      </button>
      <button className={rightTab === "agent" ? "on" : ""} onClick={() => update({ rightTab: "agent" })}>
        Agent{status.staged.count > 0 ? <span className="pill-count">{status.staged.count}</span> : null}
      </button>
    </div>
  );
}

/** Compact left navigation rail: workspaces at top, utility toggles at bottom. */
export function NavRail(): ReactElement {
  const { area, shortcutsOpen, roadmapOpen, dock, connection, appearance } = useStudio();
  const logoMode = dock.busy ? "thinking" : connection.connecting ? "playhead" : "idle";
  return (
    <nav className="rail" aria-label="Studio workspaces">
      <div className="rail-brand" title={dock.busy ? "Agimator Studio — Agent working" : connection.connecting ? "Agimator Studio — Connecting bridge" : "Agimator Studio"}>
        <AgimatorLogo size={28} mode={logoMode} className="brand-mark-logo" />
      </div>
      <div className="rail-group">
        {AREAS.map((item) => (
          <StudioRailTab
            key={item.area}
            icon={item.icon}
            label={item.label}
            selected={item.area === area}
            appearance={appearance}
            title={`${item.label} (${item.shortcut})`}
            onSelect={() => switchArea(item.area)}
          />
        ))}
      </div>
      <span className="grow" />
      <div className="rail-group">
        <StudioUtilityTab
          kind="docs"
          label="Docs"
          selected={false}
          appearance={appearance}
          title="Docs: what Agimator supports on each platform, agent tools, and the roadmap"
          ariaLabel="Docs — open agimator.com/docs"
          onSelect={() => {
            window.open("https://agimator.com/docs", "_blank", "noopener,noreferrer");
          }}
        />
        <StudioUtilityTab
          kind="keys"
          label="Keys"
          selected={shortcutsOpen}
          appearance={appearance}
          title="Keyboard shortcuts (?)"
          ariaLabel="Keyboard shortcuts"
          onSelect={() => update({ shortcutsOpen: !shortcutsOpen, roadmapOpen: false })}
        />
        <StudioUtilityTab
          kind="roadmap"
          label="Roadmap"
          selected={roadmapOpen}
          appearance={appearance}
          title="Public Roadmap (live from GitHub Issues)"
          ariaLabel="Roadmap — view public roadmap"
          onSelect={() => update({ roadmapOpen: !roadmapOpen, shortcutsOpen: false })}
        />
        <StudioUtilityTab
          kind="support"
          label="Support"
          selected={false}
          appearance={appearance}
          title="Report a bug or request a feature on GitHub"
          ariaLabel="Support — open GitHub issue"
          onSelect={() => {
            window.open("https://github.com/Archetapp/Agimator/issues/new/choose", "_blank", "noopener,noreferrer");
          }}
        />
      </div>
    </nav>
  );
}

function formatTime(frame: number, fps = 60): string {
  const seconds = Math.max(0, frame) / fps;
  const mins = Math.floor(seconds / 60);
  const secs = (seconds % 60).toFixed(2).padStart(5, "0");
  return `${mins}:${secs}`;
}

function BridgeMenu(): ReactElement | null {
  const { connection, bridgeVersion, bridgeUpdating, updateInfo } = useStudio();
  const [open, setOpen] = useState(false);
  const [urlInput, setUrlInput] = useState(connection.url || "http://127.0.0.1:4142");
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setUrlInput(connection.url || "http://127.0.0.1:4142");
  }, [connection.url]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Hide clutter when served directly from local `npx agimator studio`
  if (connection.mode === "local-server") return null;

  const isConnected = connection.mode === "bridge";
  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        agimator: {
          command: "npx",
          args: ["-y", "agimator", "mcp"],
          env: { BBA_EDITOR_URL: urlInput || "http://127.0.0.1:4142" },
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="export-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`icon-button wide bridge-trigger${open ? " on" : ""}${isConnected ? " connected" : ""}`}
        title={isConnected ? `Connected to local bridge (${connection.url})` : "Running in Browser Sandbox — click to connect your local repo & MCP"}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={`bridge-dot${isConnected ? " live" : ""}`} />
        <span>{isConnected ? "Connected" : "Connect MCP"}</span>
      </button>
      {open ? (
        <div className="export-pop bridge-pop" role="dialog" aria-label="Connect local repo and MCP">
          <div className="export-section">
            {isConnected ? `Local Repo Bridge · Connected${bridgeVersion ? ` (v${bridgeVersion})` : ""}` : "Browser Sandbox · Connect Local Repo"}
          </div>
          <p className="bridge-copy">
            {isConnected
              ? "Synced directly with your local project over loopback. Edits from MCP clients stage in the ⌘J Agent Dock."
              : "You are editing in a browser sandbox (saved to localStorage). Run the bridge in your project to sync files & MCP agents:"}
          </p>
          <div className="bridge-cmd">
            <code>npx -y agimator@latest studio</code>
            <button
              type="button"
              className="bridge-mini"
              onClick={() => {
                void navigator.clipboard?.writeText("npx -y agimator@latest studio");
                toast("Copied npx -y agimator@latest studio");
              }}
            >
              Copy
            </button>
          </div>
          {isConnected ? (
            <div className="bridge-cmd" style={{ justifyContent: "space-between" }}>
              <span>{updateInfo?.updateAvailable ? `Update ready: v${updateInfo.latest}` : `Bridge v${bridgeVersion ?? "local"}`}</span>
              {updateInfo?.updateAvailable ? (
                <button
                  type="button"
                  className="bridge-mini"
                  disabled={bridgeUpdating}
                  onClick={() => {
                    setOpen(false);
                    void applyBridgeUpdate();
                  }}
                >
                  {bridgeUpdating ? "Updating…" : "Update & Restart"}
                </button>
              ) : (
                <button
                  type="button"
                  className="bridge-mini"
                  onClick={() => void checkBridgeUpdate()}
                >
                  Check updates
                </button>
              )}
            </div>
          ) : null}
          <form
            className="bridge-form"
            onSubmit={(e) => {
              e.preventDefault();
              void connectBridge(urlInput).then((ok) => {
                if (ok) setOpen(false);
              });
            }}
          >
            <input
              type="url"
              className="bridge-input"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="http://127.0.0.1:4142"
            />
            <button type="submit" className="bridge-btn primary" disabled={connection.connecting}>
              {connection.connecting ? "…" : isConnected ? "Reconnect" : "Connect"}
            </button>
          </form>
          {connection.error ? <div className="bridge-error">{connection.error}</div> : null}
          <div className="bridge-footer">
            <button
              type="button"
              className="bridge-mini"
              onClick={() => {
                void navigator.clipboard?.writeText(mcpSnippet);
                toast("Copied .mcp.json config");
              }}
            >
              Copy .mcp.json
            </button>
            {isConnected ? (
              <button
                type="button"
                className="bridge-mini"
                onClick={() => {
                  disconnectBridge();
                  setOpen(false);
                }}
              >
                Use Sandbox
              </button>
            ) : (
              <button
                type="button"
                className="bridge-mini"
                onClick={() => {
                  resetSandbox();
                  setOpen(false);
                }}
              >
                Reset Demos
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ShareMenu({ docName }: { docName: string | null }): ReactElement {
  const [open, setOpen] = useState(false);
  const [includeTheme, setIncludeTheme] = useState(true);
  const [prepared, setPrepared] = useState<{
    hostedUrl: string;
    hostedShort: boolean;
    localUrl: string;
    previewSrc: string | null;
    payload: SharePayload;
  } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<"hosted" | "local" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const copiedTimerRef = useRef<number>(0);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Pre-encode the share link when the popover opens or options change so clicking Copy runs
  // immediately within the user gesture (avoiding Safari/Chrome clipboard permission loss).
  useEffect(() => {
    if (!open || !docName) {
      setPrepared(null);
      setCopiedTarget(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setError(null);
    setCopiedTarget(null);
    setPreparing(true);
    // Build local inline link + thumbnail preview first so the preview appears instantly while short URL mints
    void createShareLink({ doc: docName, includeTheme, hosted: false, copy: false }).then((localRes) => {
      if (cancelled || !localRes) return;
      let previewSrc: string | null = null;
      try {
        const svg = renderShareOgSvg(localRes.payload, { rasterScale: 0.5 });
        previewSrc = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      } catch {
        previewSrc = null;
      }
      setPrepared((prev) => ({
        hostedUrl: prev?.hostedUrl ?? "",
        hostedShort: prev?.hostedShort ?? false,
        localUrl: localRes.url,
        previewSrc,
        payload: localRes.payload,
      }));
      void createShareLink({ doc: docName, includeTheme, hosted: true, copy: false }).then((hostedRes) => {
        if (cancelled) return;
        setPreparing(false);
        if (hostedRes) {
          setPrepared({
            hostedUrl: hostedRes.url,
            hostedShort: hostedRes.short,
            localUrl: localRes.url,
            previewSrc,
            payload: hostedRes.payload,
          });
        } else {
          setError("Couldn't encode this document into a share link.");
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [open, docName, includeTheme]);

  useEffect(() => () => window.clearTimeout(copiedTimerRef.current), []);

  const copyLink = async (hosted: boolean) => {
    const target = hosted ? "hosted" : "local";
    let url = hosted ? prepared?.hostedUrl : prepared?.localUrl;
    if (!url) {
      const res = await createShareLink({ doc: docName, includeTheme, hosted, copy: false });
      if (!res) {
        setError("Couldn't build share link.");
        return;
      }
      url = res.url;
      setPrepared((prev) => ({
        hostedUrl: hosted ? res.url : (prev?.hostedUrl ?? res.url),
        hostedShort: hosted ? res.short : (prev?.hostedShort ?? false),
        localUrl: hosted ? (prev?.localUrl ?? res.url) : res.url,
        previewSrc: prev?.previewSrc ?? null,
        payload: res.payload,
      }));
    }
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setError(null);
      setCopiedTarget(target);
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopiedTarget(null), 2500);
      toast(`Copied share link for ${docName} (${url.length.toLocaleString()} chars)`);
    } else {
      setError("Clipboard blocked by browser — select and copy the URL below.");
      toast("Clipboard blocked — copy the link from the box", "error");
    }
  };

  const activeUrl = copiedTarget === "local" ? prepared?.localUrl : prepared?.hostedUrl;

  return (
    <div className="export-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`icon-button wide${open ? " on" : ""}`}
        disabled={!docName}
        title="Create a shareable Studio playground link or publish to Explore"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={copiedTarget ? "check" : "link"} size={14} />
        <span>{copiedTarget ? "Copied" : "Share"}</span>
      </button>
      {open ? (
        <div className="export-pop bridge-pop share-pop" role="dialog" aria-label="Share Studio playground link">
          <div className="export-section">Shareable Playground Link</div>
          <p className="bridge-copy">
            Shares <b>{docName}</b> with a live thumbnail preview and instant browser playground at <code>agimator.com</code>.
          </p>
          {prepared?.previewSrc ? (
            <div
              style={{
                margin: "2px 0 8px",
                borderRadius: 8,
                overflow: "hidden",
                border: "1px solid var(--s-border)",
                background: "var(--s-bg-subtle)",
                aspectRatio: "1200 / 630",
              }}
            >
              <img
                src={prepared.previewSrc}
                alt={`Share thumbnail preview for ${docName}`}
                style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }}
              />
            </div>
          ) : null}
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, padding: "4px 2px 8px", cursor: "pointer" }}>
            <input type="checkbox" checked={includeTheme} onChange={(e) => setIncludeTheme(e.target.checked)} />
            <span>Include active theme tokens</span>
          </label>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="bridge-btn primary"
              style={{
                flex: 1,
                ...(copiedTarget === "hosted" ? { background: "#16a34a", borderColor: "#16a34a" } : {}),
              }}
              onClick={() => void copyLink(true)}
            >
              {copiedTarget === "hosted" ? "✓ Copied!" : "Copy agimator.com Link"}
            </button>
            <button
              type="button"
              className="bridge-mini"
              style={copiedTarget === "local" ? { color: "#16a34a", borderColor: "#16a34a" } : undefined}
              onClick={() => void copyLink(false)}
            >
              {copiedTarget === "local" ? "✓ Copied!" : "This Origin"}
            </button>
          </div>
          {error ? <div className="bridge-error" style={{ marginTop: 8 }}>{error}</div> : null}
          {activeUrl ? (
            <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="text"
                  readOnly
                  className="bridge-input"
                  value={activeUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Shareable Studio URL"
                  style={{ fontSize: 10.5, fontFamily: "var(--s-mono)" }}
                />
                <a
                  href={activeUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="bridge-mini"
                  style={{ textDecoration: "none", whiteSpace: "nowrap" }}
                  title="Open shared playground link in a new tab"
                >
                  Open ↗
                </a>
              </div>
              <span className="note" style={{ fontSize: 10 }}>
                {copiedTarget ? "Copied to clipboard · " : ""}
                {copiedTarget !== "local" && prepared?.hostedShort
                  ? `Short link · ${activeUrl.length} chars · X & iMessage ready`
                  : `${activeUrl.length.toLocaleString()} chars compressed`}
              </span>
            </div>
          ) : preparing ? (
            <span className="note" style={{ fontSize: 10, marginTop: 8, display: "block" }}>
              Creating short link…
            </span>
          ) : null}

          <div className="share-explore-divider" />

          <button
            type="button"
            className="share-explore-trigger"
            onClick={() => {
              setOpen(false);
              setPublishModalOpen(true);
            }}
          >
            <span className="share-explore-trigger-icon">
              <Icon name="explore" size={15} />
            </span>
            <span className="share-explore-trigger-copy">
              <strong>Share to Explore</strong>
              <span>Publish to the community gallery so anyone can try &amp; remix it</span>
            </span>
            <Icon name="chevronRight" size={13} />
          </button>
        </div>
      ) : null}

      {publishModalOpen ? (
        <ExplorePublishModal
          initialDoc={docName}
          initialIncludeTheme={includeTheme}
          onClose={() => setPublishModalOpen(false)}
        />
      ) : null}
    </div>
  );
}

function ExportMenu({ docName }: { docName: string | null }): ReactElement {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const runExport = (format: "agim" | "agent" | "bundle" | "swift" | "swiftui" | "typescript" | "react" | "vue" | "kotlin", opts?: { doc?: string | null; copy?: boolean }) => {
    setOpen(false);
    void exportDocument(format, opts);
  };

  return (
    <div className="export-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`icon-button wide${open ? " on" : ""}`}
        title="Export .agim, copy for agent, portable bundle, or Swift / TypeScript / Kotlin bindings"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="download" size={14} />
        <span>Export</span>
      </button>
      {open ? (
        <div className="export-pop" role="menu">
          <div className="export-section">Agimator File</div>
          <button
            type="button"
            className="export-row"
            disabled={!docName}
            onClick={() => runExport("agim", { doc: docName })}
          >
            <Icon name="download" size={13} />
            <span className="export-row-copy">
              <span>{docName ? `Download ${docName}.agim` : "Download .agim"}</span>
              <span className="export-row-sub">Canonical Agimator document</span>
            </span>
            <span className="export-ext">.agim</span>
          </button>
          <button
            type="button"
            className="export-row"
            disabled={!docName}
            onClick={() => runExport("agim", { doc: docName, copy: true })}
          >
            <Icon name="copy" size={13} />
            <span className="export-row-copy">
              <span>Copy .agim source</span>
              <span className="export-row-sub">Formatted JSON to clipboard</span>
            </span>
          </button>
          <button
            type="button"
            className="export-row export-row-agent"
            onClick={() => runExport("agent", { doc: docName, copy: true })}
          >
            <Icon name="sparkles" size={13} />
            <span className="export-row-copy">
              <span>Copy for agent</span>
              <span className="export-row-sub">
                {docName ? "Spec, tokens, usage & .agim source" : "Workspace index & theme tokens"}
              </span>
            </span>
            <span className="export-ext">.md</span>
          </button>

          <div className="export-sep" />
          <div className="export-section">Portable Bundle (with Theme)</div>
          <button
            type="button"
            className="export-row"
            disabled={!docName}
            onClick={() => runExport("bundle", { doc: docName })}
          >
            <Icon name="bundle" size={13} />
            <span className="export-row-copy">
              <span>{docName ? `${docName}.agim.bundle` : "Document bundle"}</span>
              <span className="export-row-sub">Self-contained with theme tokens</span>
            </span>
          </button>
          <button
            type="button"
            className="export-row"
            onClick={() => runExport("bundle", { doc: null })}
          >
            <Icon name="bundle" size={13} />
            <span className="export-row-copy">
              <span>Full workspace bundle</span>
              <span className="export-row-sub">All docs + theme (agimator.agim.bundle)</span>
            </span>
          </button>

          <div className="export-sep" />
          <div className="export-section">Framework Wrappers</div>
          <div className="export-code-grid">
            <button type="button" className="export-code-btn" disabled={!docName} onClick={() => runExport("react", { doc: docName })}>
              React
              <span>.tsx</span>
            </button>
            <button type="button" className="export-code-btn" disabled={!docName} onClick={() => runExport("vue", { doc: docName })}>
              Vue
              <span>.vue</span>
            </button>
            <button type="button" className="export-code-btn" disabled={!docName} onClick={() => runExport("swiftui", { doc: docName })}>
              SwiftUI
              <span>.swift</span>
            </button>
          </div>

          <div className="export-sep" />
          <div className="export-section">Platform Bindings</div>
          <div className="export-code-grid">
            <button type="button" className="export-code-btn" disabled={!docName} onClick={() => runExport("swift", { doc: docName })}>
              Swift
              <span>.swift</span>
            </button>
            <button type="button" className="export-code-btn" disabled={!docName} onClick={() => runExport("typescript", { doc: docName })}>
              Web
              <span>.ts</span>
            </button>
            <button type="button" className="export-code-btn" disabled={!docName} onClick={() => runExport("kotlin", { doc: docName })}>
              Android
              <span>.kt</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The top studio bar: breadcrumb, save status, playback transport, ⌘K command bar, undo/redo, JSON source, Export, and Agent dock. */
export function Toolbar(): ReactElement {
  const { area, selection, documents, status, appearance, layoutDirection, frame, playing, loop, dock, sourceOpen, componentBottomTab, updateInfo, bridgeUpdating } = useStudio();
  const document = selection.doc ? documents[selection.doc] : undefined;
  const areaLabel = area === "library" ? "Library" : area === "theme" ? "Theme" : "Explore";
  const compTimelines =
    document?.kind === "component"
      ? Object.keys(((document.raw.component as { timelines?: object }).timelines) ?? {})
      : [];
  const componentTimeline =
    area === "library" && componentBottomTab === "timeline" && document?.kind === "component"
      ? (selection.timeline && compTimelines.includes(selection.timeline) ? selection.timeline : compTimelines[0] ?? null)
      : null;
  const isAnimation =
    area === "library" && (document?.kind === "animation" || componentTimeline !== null);
  const fps = Number(document?.raw.fps ?? 60);
  const durInfo = activeDuration();
  const dirtyCount = status.dirty.length;

  return (
    <header className="toolbar">
      <div className="toolbar-left">
        <div className="crumb">
          <button
            className="crumb-area"
            onClick={() => {
              if (selection.part || selection.node) select({ part: null, node: null });
            }}
          >
            {areaLabel}
          </button>
          {document && area !== "theme" && area !== "explore" ? (
            <>
              <span className="sep">/</span>
              <button
                className={`crumb-doc${!selection.part && !selection.node && !componentTimeline ? " current" : ""}`}
                onClick={() => select({ part: null, node: null, track: null, key: null, cue: null })}
              >
                {document.name}
              </button>
              {componentTimeline ? (
                <>
                  <span className="sep">/</span>
                  <span className="crumb-sub">{componentTimeline}</span>
                </>
              ) : null}
              {selection.part && (document.kind === "component" || typeof document.raw.scene3d === "object") ? (
                <>
                  <span className="sep">/</span>
                  <span className="crumb-sub">{selection.part}</span>
                </>
              ) : null}
              {selection.node && document.kind === "animation" ? (
                <>
                  <span className="sep">/</span>
                  <span className="crumb-sub">{selection.node}</span>
                </>
              ) : null}
            </>
          ) : null}
        </div>
        <button
          className={`save-btn${dirtyCount > 0 ? " dirty" : ""}`}
          disabled={dirtyCount === 0}
          title={dirtyCount > 0 ? `Save ${dirtyCount} unsaved document${dirtyCount === 1 ? "" : "s"} (⌘S)` : "All changes saved"}
          onClick={() => void save()}
        >
          <Icon name={dirtyCount > 0 ? "save" : "check"} size={12} />
          <span>{dirtyCount > 0 ? `Save (${dirtyCount})` : "Saved"}</span>
        </button>
      </div>

      <div className="toolbar-center">
        {isAnimation ? (
          <div className="transport" aria-label="Playback transport">
            <button className="t-btn" onClick={() => seekFrame(0)} title="Jump to start (0 / Home)">
              <Icon name="skipStart" size={12} />
            </button>
            <button className="t-btn" onClick={() => stepFrame(-1)} title="Previous frame (← or ,)">
              <Icon name="stepBack" size={12} />
            </button>
            <button className={`t-btn primary${playing ? " active" : ""}`} onClick={togglePlay} title="Play / Pause (Space)">
              <Icon name={playing ? "pause" : "play"} size={12} />
            </button>
            <button className="t-btn" onClick={() => stepFrame(1)} title="Next frame (→ or .)">
              <Icon name="stepForward" size={12} />
            </button>
            <button
              className={`t-btn${loop ? " active" : ""}`}
              onClick={() => update({ loop: !loop })}
              title={loop ? "Looping on (L)" : "Loop playback (L)"}
            >
              <Icon name="loop" size={12} />
            </button>
            <span className="transport-sep" />
            <span className="timecode" title="Current time / total">
              {formatTime(frame, fps)}
              {durInfo ? <span className="total"> · {Math.round(frame)}/{Math.round(durInfo.duration)}f</span> : null}
            </span>
          </div>
        ) : null}
        <button className="command" onClick={() => openPalette()} title="Open Command Palette (⌘K)">
          <Icon name="search" size={13} />
          <span>Search commands, docs…</span>
          <kbd>⌘K</kbd>
        </button>
      </div>

      <div className="toolbar-right">
        <div className="tool-group">
          <button
            className="icon-button"
            disabled={!status.canUndo}
            title={status.undoLabel ? `Undo ${status.undoLabel} (⌘Z)` : "Undo (⌘Z)"}
            onClick={() => void undo()}
          >
            <Icon name="undo" size={14} />
          </button>
          <button className="icon-button" disabled={!status.canRedo} title="Redo (⇧⌘Z)" onClick={() => void redo()}>
            <Icon name="redo" size={14} />
          </button>
        </div>

        <button
          className={`icon-button wide${sourceOpen ? " on" : ""}`}
          title="Inspect & edit raw JSON source (⌘E)"
          onClick={() => update({ sourceOpen: !sourceOpen })}
        >
          <Icon name="code" size={14} />
          <span>JSON</span>
        </button>

        {updateInfo?.updateAvailable ? (
          <button
            type="button"
            className="icon-button wide"
            disabled={bridgeUpdating}
            title={
              bridgeUpdating
                ? "Updating and restarting local Agimator bridge…"
                : `${updateInfo.bridgeMismatch ? "Hosted Studio is newer than your local bridge" : `Agimator ${updateInfo.latest} is available`} (running v${updateInfo.current}). Click to update & restart.`
            }
            onClick={() => {
              void applyBridgeUpdate();
            }}
          >
            <span className="bridge-dot" />
            <span>{bridgeUpdating ? "Updating…" : `Update v${updateInfo.latest}`}</span>
          </button>
        ) : null}

        <BridgeMenu />

        <ShareMenu docName={document?.name ?? null} />

        <ExportMenu docName={document?.name ?? null} />

        <button
          type="button"
          className="icon-button"
          title={`Switch to ${appearance === "light" ? "Dark" : "Light"} appearance (D)`}
          onClick={() => update({ appearance: appearance === "light" ? "dark" : "light" })}
        >
          <Icon name={appearance === "light" ? "sun" : "moon"} size={14} />
        </button>

        {area === "library" ? (
          <button
            type="button"
            className={`icon-button${layoutDirection === "rtl" ? " on" : ""}`}
            title={`Preview components ${layoutDirection === "ltr" ? "right to left" : "left to right"}`}
            aria-pressed={layoutDirection === "rtl"}
            onClick={() => update({ layoutDirection: layoutDirection === "ltr" ? "rtl" : "ltr" })}
          >
            <span style={{ fontSize: 10, fontWeight: 600 }}>{layoutDirection === "ltr" ? "LTR" : "RTL"}</span>
          </button>
        ) : null}

        <button
          className={`agent${dock.open ? " on" : ""}`}
          title="Toggle Agent (⌘J)"
          onClick={() => {
            const next = !dock.open;
            updateDock({ open: next });
            update({ rightTab: next ? "agent" : "design" });
          }}
        >
          <span>Agent</span>
          {status.staged.count > 0 ? <span className="agent-badge">{status.staged.count}</span> : null}
        </button>
      </div>
    </header>
  );
}

function MenuRows({ items, activeIndex, onHover, onDone }: { items: MenuItem[]; activeIndex?: number; onHover?: (index: number) => void; onDone: () => void }): ReactElement {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      {items.map((item, index) => (
        <div
          key={item.label}
          className={`item${item.disabled ? " disabled" : ""}${item.danger ? " danger" : ""}${activeIndex === index ? " active" : ""}`}
          style={{ position: "relative" }}
          onMouseEnter={() => {
            setOpen(item.items ? index : null);
            onHover?.(index);
          }}
          onClick={() => {
            if (item.disabled || item.items) return;
            onDone();
            item.run?.();
          }}
        >
          <span>{item.label}</span>
          {item.shortcut ? <span className="sc">{item.shortcut}</span> : null}
          {item.items ? <span className="sc">›</span> : null}
          {item.items && open === index ? (
            <div className="menu" style={{ position: "absolute", left: "100%", top: -4 }}>
              <MenuRows items={item.items} onDone={onDone} />
            </div>
          ) : null}
        </div>
      ))}
    </>
  );
}

/** The open context menu, if any. Supports keyboard navigation (↑/↓/Enter/Esc) and hover submenus. */
export function ContextMenu(): ReactElement | null {
  const { menu } = useStudio();
  const [active, setActive] = useState(0);

  useEffect(() => {
    setActive(0);
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        update({ menu: null });
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setActive((prev) => (prev + 1) % menu.items.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActive((prev) => (prev - 1 + menu.items.length) % menu.items.length);
      } else if (event.key === "Enter") {
        const chosen = menu.items[active];
        if (chosen && !chosen.disabled && !chosen.items) {
          event.preventDefault();
          update({ menu: null });
          chosen.run?.();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, active]);

  if (!menu) return null;
  const done = () => update({ menu: null });
  return (
    <>
      <div
        style={{ position: "fixed", inset: 0, zIndex: 29 }}
        onPointerDown={done}
        onContextMenu={(event) => {
          event.preventDefault();
          done();
        }}
      />
      <div
        className="menu"
        role="menu"
        style={{
          left: Math.min(menu.x, window.innerWidth - 240),
          top: Math.min(menu.y, window.innerHeight - menu.items.length * 30 - 16),
        }}
      >
        <MenuRows items={menu.items} activeIndex={active} onHover={setActive} onDone={done} />
      </div>
    </>
  );
}

/** Keyboard Shortcuts cheat-sheet modal (`?`). */
export function ShortcutsModal(): ReactElement | null {
  const { shortcutsOpen } = useStudio();
  if (!shortcutsOpen) return null;
  const close = () => update({ shortcutsOpen: false });
  return (
    <div
      className="palette-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onPointerDown={(event) => event.target === event.currentTarget && close()}
    >
      <div className="shortcuts-modal">
        <div className="shortcuts-head">
          <span className="title-icon">
            <Icon name="keyboard" size={15} />
          </span>
          <div>
            <b>Keyboard Navigation &amp; Shortcuts</b>
            <div className="note">Navigate every panel, list, timeline, and theme token without leaving the keyboard.</div>
          </div>
          <span className="spacer" />
          <button type="button" className="icon-button" onClick={close} title="Close (Esc)">
            <Icon name="close" size={14} />
          </button>
        </div>
        <div className="shortcuts-grid">
          {STUDIO_SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="shortcuts-group">
              <div className="shortcuts-group-title">{group.title}</div>
              {group.items.map((item) => (
                <div key={item.label} className="shortcuts-row">
                  <span className="shortcuts-label">{item.label}</span>
                  <span className="shortcuts-keys">
                    {item.keys.map((k) => (
                      <kbd key={k} className="kbd">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="shortcuts-foot">
          <span className="note">Tip: Press <kbd className="kbd">/</kbd> to filter, then <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> right inside the filter box.</span>
          <span className="spacer" />
          <span className="note">Press <kbd className="kbd">?</kbd> or <kbd className="kbd">Esc</kbd> to close</span>
        </div>
      </div>
    </div>
  );
}

const ROADMAP_STATUS_LABELS: Record<RoadmapStatus, string> = {
  shipped: "Shipped",
  "in-progress": "In progress",
  planned: "Up next",
};

/** Public Roadmap modal synced live with GitHub Issues (`Archetapp/Agimator`). */
export function RoadmapModal(): ReactElement | null {
  const { roadmapOpen } = useStudio();
  const [items, setItems] = useState<RoadmapItem[]>(FALLBACK_ROADMAP);
  const [source, setSource] = useState<"github" | "fallback">("fallback");
  const [filter, setFilter] = useState<"all" | RoadmapStatus>("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | RoadmapPriority>("all");

  useEffect(() => {
    if (!roadmapOpen) return;
    let active = true;
    void fetchGitHubRoadmap().then((res) => {
      if (!active) return;
      setItems(res.items);
      setSource(res.source);
    });
    return () => {
      active = false;
    };
  }, [roadmapOpen]);

  if (!roadmapOpen) return null;
  const close = () => update({ roadmapOpen: false });
  const ordered = sortRoadmapItems(items);
  const statusScoped = filter === "all" ? ordered : ordered.filter((item) => item.status === filter);
  const visible = priorityFilter === "all" ? statusScoped : statusScoped.filter((item) => item.priority === priorityFilter);
  const counts = {
    all: ordered.length,
    "in-progress": ordered.filter((i) => i.status === "in-progress").length,
    planned: ordered.filter((i) => i.status === "planned").length,
    shipped: ordered.filter((i) => i.status === "shipped").length,
  };
  const priorityCounts: Record<RoadmapPriority, number> = {
    p0: statusScoped.filter((i) => i.priority === "p0").length,
    p1: statusScoped.filter((i) => i.priority === "p1").length,
    p2: statusScoped.filter((i) => i.priority === "p2").length,
    p3: statusScoped.filter((i) => i.priority === "p3").length,
  };
  const hasAnyPriority = ordered.some((i) => i.priority !== undefined);

  return (
    <div
      className="palette-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Agimator Roadmap"
      onPointerDown={(event) => event.target === event.currentTarget && close()}
    >
      <div className="shortcuts-modal roadmap-modal">
        <div className="shortcuts-head">
          <span className="title-icon">
            <Icon name="roadmap" size={15} />
          </span>
          <div>
            <b>Roadmap</b>
            <div className="note">
              {source === "github" ? `Live from github.com/${GITHUB_REPO} · sorted by priority` : `Tracked openly via github.com/${GITHUB_REPO}`}
            </div>
          </div>
          <span className="spacer" />
          <a href={GITHUB_ISSUES_URL} target="_blank" rel="noreferrer" className="roadmap-head-link">
            GitHub Issues ↗
          </a>
          <a href={GITHUB_NEW_ISSUE_URL} target="_blank" rel="noreferrer" className="roadmap-head-link primary">
            Request feature ↗
          </a>
          <button type="button" className="icon-button" onClick={close} title="Close (Esc)">
            <Icon name="close" size={14} />
          </button>
        </div>

        <div className="roadmap-modal-bar">
          <div
            className="roadmap-filter-group"
            role="group"
            aria-label="Filter roadmap by status"
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const order = ["all", "in-progress", "planned", "shipped"] as const;
              const idx = order.indexOf(filter);
              const nextIdx = (idx + (event.key === "ArrowRight" ? 1 : -1) + order.length) % order.length;
              setFilter(order[nextIdx]!);
              event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[nextIdx]?.focus();
            }}
          >
            {(["all", "in-progress", "planned", "shipped"] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                className={`roadmap-filter-btn${filter === key ? " on" : ""}`}
                onClick={() => setFilter(key)}
              >
                {key === "all" ? "All" : ROADMAP_STATUS_LABELS[key]} <span className="roadmap-filter-count">{counts[key]}</span>
              </button>
            ))}
          </div>
          {hasAnyPriority ? (
            <div
              className="roadmap-filter-group roadmap-priority-group"
              role="group"
              aria-label="Filter roadmap by priority"
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const order = ["all", ...ROADMAP_PRIORITY_ORDER] as const;
                const idx = order.indexOf(priorityFilter);
                const nextIdx = (idx + (event.key === "ArrowRight" ? 1 : -1) + order.length) % order.length;
                setPriorityFilter(order[nextIdx]!);
                event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[nextIdx]?.focus();
              }}
            >
              <button
                type="button"
                aria-pressed={priorityFilter === "all"}
                className={`roadmap-filter-btn${priorityFilter === "all" ? " on" : ""}`}
                onClick={() => setPriorityFilter("all")}
              >
                Any
              </button>
              {ROADMAP_PRIORITY_ORDER.map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={priorityFilter === p}
                  title={ROADMAP_PRIORITY_TITLES[p]}
                  className={`roadmap-filter-btn priority-${p}${priorityFilter === p ? " on" : ""}`}
                  onClick={() => setPriorityFilter(p)}
                >
                  {ROADMAP_PRIORITY_LABELS[p]} <span className="roadmap-filter-count">{priorityCounts[p]}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <ul className="roadmap-modal-list">
          {visible.length === 0 ? (
            <li className="roadmap-modal-empty">No roadmap items match the selected status and priority.</li>
          ) : (
            visible.map((item) => (
              <li key={item.id} className="roadmap-modal-row">
                <span className={`roadmap-modal-status ${item.status}`}>
                  <span className="roadmap-modal-dot" />
                  {ROADMAP_STATUS_LABELS[item.status]}
                </span>
                <div className="roadmap-modal-body">
                  <div className="roadmap-modal-title">
                    {item.priority ? (
                      <span
                        className={`roadmap-modal-priority ${item.priority}`}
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
                  {item.detail ? <p className="roadmap-modal-detail">{item.detail}</p> : null}
                </div>
                <div className="roadmap-modal-right">
                  <span className="roadmap-modal-area">{item.area}</span>
                  {item.issueNumber ? (
                    <a href={item.url} target="_blank" rel="noreferrer" className="roadmap-modal-issue">
                      #{item.issueNumber}
                      {item.votes ? ` · 👍 ${item.votes}` : ""}
                    </a>
                  ) : null}
                </div>
              </li>
            ))
          )}
        </ul>

        <div className="shortcuts-foot">
          <a href="https://agimator.com/#roadmap" target="_blank" rel="noreferrer" className="roadmap-foot-link">
            Open public roadmap on agimator.com ↗
          </a>
          <span className="spacer" />
          <span className="note">Press <kbd className="kbd">Esc</kbd> to close</span>
        </div>
      </div>
    </div>
  );
}
