import { useEffect, useRef, useState, type ReactElement } from "react";
import { Icon } from "./icons.js";
import { activeDuration, seekFrame, stepFrame, togglePlay } from "./playback.js";
import { exportDocument, openPalette, redo, save, select, undo, update, updateDock, useStudio, type Area, type MenuItem } from "./store.js";

const AREAS: Array<{ area: Area; label: string; shortcut: string }> = [
  { area: "components", label: "Components", shortcut: "1" },
  { area: "animations", label: "Animations", shortcut: "2" },
  { area: "theme", label: "Theme", shortcut: "3" },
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
  const { area, documents } = useStudio();
  return (
    <nav className="rail" aria-label="Studio workspaces">
      <div className="rail-brand" title="Agimator Studio">
        <span className="brand-mark">A</span>
      </div>
      <div className="rail-group">
        {AREAS.map((item) => (
          <button
            key={item.area}
            className={`rail-btn${item.area === area ? " on" : ""}`}
            title={`${item.label} (${item.shortcut})`}
            onClick={() => {
              const kind = item.area === "components" ? "component" : item.area === "animations" ? "animation" : null;
              const first = kind
                ? Object.values(documents)
                    .filter((document) => document.kind === kind)
                    .map((document) => document.name)
                    .sort()[0] ?? null
                : null;
              update({ area: item.area });
              select({ doc: first });
            }}
          >
            <Icon name={item.area} size={18} />
            <span className="rail-label">{item.label}</span>
          </button>
        ))}
      </div>
      <span className="grow" />
    </nav>
  );
}

function formatTime(frame: number, fps = 60): string {
  const seconds = Math.max(0, frame) / fps;
  const mins = Math.floor(seconds / 60);
  const secs = (seconds % 60).toFixed(2).padStart(5, "0");
  return `${mins}:${secs}`;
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

  const runExport = (format: "agim" | "agent" | "bundle" | "swift" | "typescript" | "kotlin", opts?: { doc?: string | null; copy?: boolean }) => {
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
  const { area, selection, documents, status, appearance, frame, playing, loop, dock, sourceOpen } = useStudio();
  const document = selection.doc ? documents[selection.doc] : undefined;
  const areaLabel = area === "components" ? "Components" : area === "animations" ? "Animations" : "Theme";
  const componentTimeline =
    area === "animations" && document?.kind === "component"
      ? (selection.timeline ?? Object.keys(((document.raw.component as { timelines?: object }).timelines) ?? {})[0] ?? null)
      : null;
  const isAnimation = area === "animations" && (document?.kind === "animation" || componentTimeline !== null);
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
          {document && area !== "theme" ? (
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
              {selection.part && (area === "components" || typeof document.raw.scene3d === "object") ? (
                <>
                  <span className="sep">/</span>
                  <span className="crumb-sub">{selection.part}</span>
                </>
              ) : null}
              {selection.node && area === "animations" ? (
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
            <button className="t-btn" onClick={() => seekFrame(0)} title="Jump to start">
              <Icon name="skipStart" size={12} />
            </button>
            <button className="t-btn" onClick={() => stepFrame(-1)} title="Previous frame (,)">
              <Icon name="stepBack" size={12} />
            </button>
            <button className={`t-btn primary${playing ? " active" : ""}`} onClick={togglePlay} title="Play / Pause (Space)">
              <Icon name={playing ? "pause" : "play"} size={12} />
            </button>
            <button className="t-btn" onClick={() => stepFrame(1)} title="Next frame (.)">
              <Icon name="stepForward" size={12} />
            </button>
            <button
              className={`t-btn${loop ? " active" : ""}`}
              onClick={() => update({ loop: !loop })}
              title={loop ? "Looping on" : "Loop playback"}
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

        <ExportMenu docName={document?.name ?? null} />

        <div className="seg" title="Studio & preview appearance">
          <button className={appearance === "light" ? "on" : ""} onClick={() => update({ appearance: "light" })}>
            <Icon name="sun" size={12} />
            <span>Light</span>
          </button>
          <button className={appearance === "dark" ? "on" : ""} onClick={() => update({ appearance: "dark" })}>
            <Icon name="moon" size={12} />
            <span>Dark</span>
          </button>
        </div>

        <button
          className={`agent${dock.open ? " on" : ""}`}
          title="Toggle Agent Co-pilot (⌘J)"
          onClick={() => {
            const next = !dock.open;
            updateDock({ open: next });
            update({ rightTab: next ? "agent" : "design" });
          }}
        >
          <Icon name="sparkles" size={13} />
          <span>Agent</span>
          {status.staged.count > 0 ? <span className="agent-badge">{status.staged.count}</span> : <kbd className="agent-kbd">⌘J</kbd>}
        </button>
      </div>
    </header>
  );
}

function MenuRows({ items, onDone }: { items: MenuItem[]; onDone: () => void }): ReactElement {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      {items.map((item, index) => (
        <div
          key={item.label}
          className={`item${item.disabled ? " disabled" : ""}${item.danger ? " danger" : ""}`}
          style={{ position: "relative" }}
          onMouseEnter={() => setOpen(item.items ? index : null)}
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

/** The open context menu, if any. Submenus open on hover. */
export function ContextMenu(): ReactElement | null {
  const { menu } = useStudio();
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
        style={{
          left: Math.min(menu.x, window.innerWidth - 240),
          top: Math.min(menu.y, window.innerHeight - menu.items.length * 30 - 16),
        }}
      >
        <MenuRows items={menu.items} onDone={done} />
      </div>
    </>
  );
}
