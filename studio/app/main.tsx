import { useEffect, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import "../../web/generated/images.js";
import { Bottom } from "./Bottom.js";
import { Canvas } from "./Canvas.js";
import { ContextMenu, NavRail, RoadmapModal, ShortcutsModal, Toolbar } from "./Chrome.js";
import { Dock } from "./Dock.js";
import { ExploreView } from "./ExploreView.js";
import { Inspector } from "./Inspector.js";
import { handleStudioKeyDown } from "./keyboard.js";
import { Palette } from "./Palette.js";
import { Sidebar } from "./Sidebar.js";
import { SourceDrawer } from "./SourceDrawer.js";
import { current, load, toast, update, useStudio } from "./store.js";
import { applyThemeVariables } from "./theme-css.js";

function App(): ReactElement {
  const { loaded, theme, appearance, toast: message, dock, rightTab, area } = useStudio();
  useEffect(() => {
    load().catch((error: unknown) => toast(`Couldn't reach the editor server: ${String(error)}`, "error"));
    window.addEventListener("keydown", handleStudioKeyDown);
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (current().status.dirty.length > 0) event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("keydown", handleStudioKeyDown);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.appearance = appearance;
    if (theme) applyThemeVariables(theme, appearance);
  }, [theme, appearance]);
  return (
    <div className="studio">
      <div className="dev-banner" role="note">
        <strong>Currently in development — not production ready.</strong> Test and use at your own risk/frustration, and{" "}
        <a href="https://github.com/Archetapp/Agimator/issues" target="_blank" rel="noopener noreferrer">
          submit issues
        </a>{" "}
        as they come up. Thanks! — Jared
      </div>
      <Toolbar />
      <div className={`body${area === "explore" ? " explore-mode" : ""}${dock.open ? ` docked right-${rightTab}` : ""}`}>
        <NavRail />
        {area === "explore" ? (
          <ExploreView />
        ) : (
          <>
            <Sidebar />
            <div className="center">
              <Canvas />
              <Bottom />
            </div>
            <Inspector />
          </>
        )}
        <Dock />
      </div>
      <SourceDrawer />
      <Palette />
      <ShortcutsModal />
      <RoadmapModal />
      <ContextMenu />
      <datalist id="bba-tokens">
        {theme ? [...Object.keys(theme.colors ?? {}), ...Object.keys(theme.textStyles ?? {})].map((token) => <option key={token} value={`token:${token}`} />) : null}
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
