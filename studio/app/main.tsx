import { useEffect, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import "../../web/generated/images.js";
import { Bottom } from "./Bottom.js";
import { Canvas, togglePlay } from "./Canvas.js";
import { ContextMenu, NavRail, Toolbar } from "./Chrome.js";
import { Dock } from "./Dock.js";
import { Inspector } from "./Inspector.js";
import { Palette } from "./Palette.js";
import { stepFrame } from "./playback.js";
import { Sidebar } from "./Sidebar.js";
import { SourceDrawer } from "./SourceDrawer.js";
import { current, load, openPalette, redo, run, save, select, toast, undo, update, updateDock, useStudio } from "./store.js";
import { applyThemeVariables } from "./theme-css.js";

function typing(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

/** Delete removes what is selected: a key, a cue, a part or a state. */
function deleteSelection(): void {
  const { selection, documents } = current();
  const document = selection.doc ? documents[selection.doc] : undefined;
  if (!document) return;
  const timeline = selection.timeline ?? Object.keys((document.raw.timelines as Record<string, unknown> | undefined) ?? {})[0] ?? "main";
  if (selection.key !== null && selection.track !== null) void run("key.delete", { doc: document.name, timeline, track: selection.track, key: selection.key }).then(() => select({ key: null }));
  else if (selection.cue !== null) void run("cue.delete", { doc: document.name, timeline, cue: selection.cue }).then(() => select({ cue: null }));
  else if (selection.part && document.kind === "component") void run("component.removePart", { doc: document.name, part: selection.part }).then(() => select({ part: null }));
}

function onKey(event: KeyboardEvent): void {
  const command = event.metaKey || event.ctrlKey;
  if (command && event.key.toLowerCase() === "j") {
    event.preventDefault();
    const opening = !current().dock.open;
    updateDock({ open: opening });
    update({ rightTab: opening ? "agent" : "design" });
  } else if (command && event.key.toLowerCase() === "k") {
    event.preventDefault();
    openPalette();
  } else if (command && event.key.toLowerCase() === "e") {
    event.preventDefault();
    update({ sourceOpen: !current().sourceOpen });
  } else if (command && event.key.toLowerCase() === "s") {
    event.preventDefault();
    void save();
  } else if (typing(event.target) || current().palette.open || current().sourceOpen) {
    return;
  } else if (command && event.key.toLowerCase() === "z") {
    event.preventDefault();
    void (event.shiftKey ? redo() : undo());
  } else if (event.key === " ") {
    event.preventDefault();
    togglePlay();
  } else if (event.key === ",") {
    event.preventDefault();
    stepFrame(-1);
  } else if (event.key === ".") {
    event.preventDefault();
    stepFrame(1);
  } else if (event.key === "Delete" || event.key === "Backspace") {
    deleteSelection();
  } else if (event.key === "Escape") {
    const { selection } = current();
    if (selection.key !== null || selection.cue !== null) select({ key: null, cue: null });
    else if (selection.node) select({ node: null });
    else if (selection.part) select({ part: null });
    else select({ state: null });
  } else if (command && event.key.toLowerCase() === "n") {
    event.preventDefault();
    openPalette("document.create", { kind: current().area === "animations" ? "animation" : "component" });
  }
}

function App(): ReactElement {
  const { loaded, theme, appearance, toast: message, dock, rightTab } = useStudio();
  useEffect(() => {
    load().catch((error: unknown) => toast(`Couldn't reach the editor server: ${String(error)}`, "error"));
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", (event) => {
      if (current().status.dirty.length > 0) event.preventDefault();
    });
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.appearance = appearance;
    if (theme) applyThemeVariables(theme, appearance);
  }, [theme, appearance]);
  return (
    <div className="studio">
      <Toolbar />
      <div className={`body${dock.open ? ` docked right-${rightTab}` : ""}`}>
        <NavRail />
        <Sidebar />
        <div className="center">
          <Canvas />
          <Bottom />
        </div>
        <Inspector />
        <Dock />
      </div>
      <SourceDrawer />
      <Palette />
      <ContextMenu />
      <datalist id="bba-tokens">
        {theme ? [...Object.keys(theme.colors), ...Object.keys(theme.textStyles)].map((token) => <option key={token} value={`token:${token}`} />) : null}
      </datalist>
      {message ? (
        <div className={`toast ${message.kind}`} onClick={() => update({ toast: null })}>
          {message.text}
        </div>
      ) : null}
      {!loaded ? <div className="toast">Loading workspace…</div> : null}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
