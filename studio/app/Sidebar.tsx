import { useEffect, useMemo, useRef, type ReactElement } from "react";
import { componentParts, type RawComponent } from "../../web/src/index.js";
import { isObject, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { Head } from "./fields.js";
import { Icon } from "./icons.js";
import { getLibraryList, stepPrimaryList } from "./keyboard.js";
import {
  askAgent,
  openComponentTimelineEditor,
  openMenu,
  openPalette,
  previewComponentTimeline,
  run,
  select,
  setSidebarFocus,
  update,
  useStudio,
  type LibraryFilter,
  type MenuItem,
} from "./store.js";
import { togglePlay } from "./playback.js";
import { componentTimelines } from "./ComponentTimeline.js";
import { ThemeSidebar } from "./ThemeStudio.js";

function partMenu(doc: string, part: string): MenuItem[] {
  return [
    { label: "Rename…", shortcut: "Return", run: () => openPalette("component.renamePart", { doc, part }) },
    {
      label: "Add child part",
      items: (["rect", "text", "ellipse", "path", "group"] as const).map((type) => ({
        label: type === "rect" ? "Rectangle" : type === "text" ? "Text" : type === "ellipse" ? "Ellipse" : type === "path" ? "Vector Path" : "Group",
        run: () => openPalette("component.addPart", { doc, parent: part, type }),
      })),
    },
    { label: "Ask agent about this…", shortcut: "⌘J", run: () => askAgent(`Update the "${part}" part in ${doc}: `) },
    { label: "Delete", shortcut: "⌫", danger: true, run: () => void run("component.removePart", { doc, part }).then(() => select({ part: null })) },
  ];
}

function documentMenu(document: WorkspaceDocument): MenuItem[] {
  return [
    { label: "Duplicate…", shortcut: "⌘D", run: () => openPalette("document.duplicate", { doc: document.name }) },
    { label: "Edit description…", run: () => openPalette("document.setDoc", { doc: document.name, text: String(document.raw.doc ?? "") }) },
    { label: "Inspect JSON source", shortcut: "⌘E", run: () => { select({ doc: document.name }); update({ sourceOpen: true }); } },
    { label: "Ask agent about this…", shortcut: "⌘J", run: () => { select({ doc: document.name }); askAgent(`Inspect ${document.name} and `); } },
    { label: "Delete", danger: true, run: () => void run("document.delete", { doc: document.name }) },
  ];
}

function timelineMenu(doc: string, timeline: string): MenuItem[] {
  return [
    { label: "Rename…", run: () => openPalette("component.renameTimeline", { doc, timeline }) },
    { label: "Set duration…", run: () => openPalette("component.setTimeline", { doc, timeline }) },
    { label: "Ask agent about this…", run: () => askAgent(`Refine the "${timeline}" timeline on ${doc}: `) },
    { label: "Delete", danger: true, run: () => void run("component.removeTimeline", { doc, timeline }).then(() => select({ timeline: null })) },
  ];
}

function libraryItemBadge(document: WorkspaceDocument): { label: string; cls: string; icon: string; title?: string } | null {
  if (document.kind === "component") {
    const tlCount = Object.keys(componentTimelines(document)).length;
    if (tlCount > 0) {
      return {
        label: `▶ ${tlCount}`,
        cls: "badge-anim",
        icon: "components",
        title: `${tlCount} animation timeline${tlCount === 1 ? "" : "s"}`,
      };
    }
    return null;
  }
  if (isObject(document.raw.scene3d)) return { label: "3D", cls: "badge-3d", icon: "cube" };
  const nodes = isObject(document.raw.nodes) ? Object.values(document.raw.nodes as JsonObject) : [];
  if (nodes.some((n) => isObject(n) && n.type === "emitter")) return { label: "Emitter", cls: "badge-emitter", icon: "emitter" };
  if (nodes.some((n) => isObject(n) && n.type === "strokes")) return { label: "Strokes", cls: "", icon: "strokes" };
  return { label: "FX", cls: "", icon: "animations" };
}

function nodeIcon(type: string): string {
  if (type === "emitter") return "emitter";
  if (type === "strokes") return "strokes";
  if (type === "rect" || type === "ellipse" || type === "path" || type === "text" || type === "group") return type;
  return "node";
}

function ComponentOutline({ document }: { document: WorkspaceDocument }): ReactElement {
  const { selection, hoveredPart, playing, componentBottomTab, sidebarFocus } = useStudio();
  const scrollRef = useRef<HTMLDivElement>(null);
  const parts = componentParts(document.raw.component as unknown as RawComponent);
  const timelinesMap = componentTimelines(document);
  const timelines = Object.keys(timelinesMap);
  const activeTl = selection.timeline ?? timelines[0];
  const depth = (name: string): number => {
    const parent = parts.get(name)?.parent;
    return parent ? depth(parent) + 1 : 0;
  };
  useEffect(() => {
    scrollRef.current?.querySelector<HTMLElement>(".row.on")?.scrollIntoView({ block: "nearest" });
  }, [selection.part, document.name]);
  return (
    <div
      className={`sidebar-outline${sidebarFocus === "outline" ? " focused" : ""}`}
      onMouseDown={() => setSidebarFocus("outline")}
      onFocus={() => setSidebarFocus("outline")}
    >
      <div className="outline-header">
        <span>Layers · <b>{document.name}</b></span>
        <button
          className="icon-button"
          style={{ width: 22, height: 22 }}
          title="Add part"
          onClick={() => openPalette("component.addPart", { doc: document.name, type: "rect" })}
        >
          <Icon name="plus" size={13} />
        </button>
      </div>
      <div className="outline-scroll" ref={scrollRef} tabIndex={0} role="listbox" aria-label={`Layers · ${document.name}`}>
        <div
          className={`row${selection.part === null ? " on" : ""}`}
          role="option"
          aria-selected={selection.part === null}
          onClick={() => select({ part: null })}
        >
          <Icon name="components" size={13} />
          <span className="row-name">{document.name}</span>
          <span className="meta">root</span>
        </div>
        {[...parts.values()].map((info) => (
          <div
            key={info.name}
            className={`row${selection.part === info.name ? " on" : ""}${hoveredPart === info.name ? " hovered" : ""}`}
            role="option"
            aria-selected={selection.part === info.name}
            style={{ paddingLeft: 10 + (depth(info.name) + 1) * 13 }}
            onClick={() => select({ part: info.name })}
            onMouseEnter={() => update({ hoveredPart: info.name })}
            onMouseLeave={() => update({ hoveredPart: null })}
            onContextMenu={(event) => {
              select({ part: info.name });
              openMenu(event, partMenu(document.name, info.name));
            }}
          >
            <Icon name={info.type} size={13} />
            <span className="row-name">{info.name}</span>
            <span className="meta">{info.type}</span>
          </div>
        ))}
        {timelines.length > 0 ? (
          <>
            <Head title="Timelines" action="+" onAction={() => openPalette("component.addTimeline", { doc: document.name, duration: 60 })} />
            {timelines.map((tl) => {
              const isPlaying = playing && activeTl === tl;
              const isEditing = componentBottomTab === "timeline" && activeTl === tl;
              return (
                <div
                  key={tl}
                  className={`row${isPlaying || isEditing ? " on" : ""}`}
                  title="Click to play animation right on canvas"
                  onClick={() => {
                    if (isPlaying) togglePlay();
                    else previewComponentTimeline(document.name, tl, { targetKey: null });
                  }}
                  onContextMenu={(event) => openMenu(event, timelineMenu(document.name, tl))}
                >
                  <Icon name={isPlaying ? "pause" : "play"} size={11} />
                  <span className="row-name">{tl}</span>
                  <button
                    type="button"
                    className="row-action-btn"
                    title="Scrub & edit keyframes in bottom timeline"
                    onClick={(event) => {
                      event.stopPropagation();
                      openComponentTimelineEditor(document.name, tl);
                    }}
                  >
                    edit
                  </button>
                </div>
              );
            })}
          </>
        ) : null}
      </div>
    </div>
  );
}

function AnimationOutline({ document }: { document: WorkspaceDocument }): ReactElement {
  const { selection, scene3dStage, sidebarFocus } = useStudio();
  const scrollRef = useRef<HTMLDivElement>(null);
  const targets = isObject(document.raw.targets) ? Object.keys(document.raw.targets) : [];
  const nodes = isObject(document.raw.nodes) ? Object.entries(document.raw.nodes as JsonObject) : [];
  const timelines = isObject(document.raw.timelines) ? Object.keys(document.raw.timelines) : [];
  const scene3d = isObject(document.raw.scene3d) ? document.raw.scene3d : null;
  const states3d = scene3d && isObject(scene3d.states) ? Object.keys(scene3d.states) : [];
  const collect3D = (list: unknown, depth = 0): Array<{ name: string; type: string; depth: number }> => {
    if (!Array.isArray(list)) return [];
    const out: Array<{ name: string; type: string; depth: number }> = [];
    for (const item of list) {
      if (!isObject(item)) continue;
      out.push({ name: String(item.name), type: String(item.type), depth });
      out.push(...collect3D(item.children, depth + 1));
    }
    return out;
  };
  const nodes3d = scene3d ? collect3D(scene3d.nodes) : [];

  useEffect(() => {
    scrollRef.current?.querySelector<HTMLElement>(".row.on")?.scrollIntoView({ block: "nearest" });
  }, [selection.state, selection.part, selection.timeline, selection.node, document.name]);

  return (
    <div
      className={`sidebar-outline${sidebarFocus === "outline" ? " focused" : ""}`}
      onMouseDown={() => setSidebarFocus("outline")}
      onFocus={() => setSidebarFocus("outline")}
    >
      <div className="outline-header">
        <span>Scene · <b>{document.name}</b></span>
        <button
          className="icon-button"
          style={{ width: 22, height: 22 }}
          title="Inspect document overview"
          onClick={() => select({ node: null, part: null, track: null, key: null, cue: null })}
        >
          <Icon name="sliders" size={12} />
        </button>
      </div>
      <div className="outline-scroll" ref={scrollRef} tabIndex={0} role="listbox" aria-label={`Scene · ${document.name}`}>
        {scene3d ? (
          <>
            <Head title="3D States" action="+" onAction={() => openPalette("scene3d.setState", { doc: document.name })} />
            {states3d.map((st) => (
              <div
                key={st}
                className={`row${selection.state === st ? " on" : ""}`}
                onClick={() => {
                  select({ state: st });
                  update({ scene3dStage: { ...scene3dStage, mode: "pose" } });
                }}
              >
                <Icon name="state" size={13} />
                <span className="row-name">{st}</span>
                {scene3d.initialState === st ? <span className="meta">init</span> : null}
              </div>
            ))}
            <Head title="3D Nodes" action="+" onAction={() => openPalette("scene3d.addNode", { doc: document.name, type: "box" })} />
            {nodes3d.map((n) => (
              <div
                key={n.name}
                className={`row${selection.part === n.name ? " on" : ""}`}
                style={{ paddingLeft: 10 + n.depth * 12 }}
                onClick={() => select({ part: n.name })}
              >
                <Icon name="cube" size={13} />
                <span className="row-name">{n.name}</span>
                <span className="meta">{n.type}</span>
              </div>
            ))}
          </>
        ) : null}

        <Head title="Timelines" action="+" onAction={() => openPalette("timeline.add", { doc: document.name, duration: 60 })} />
        {timelines.map((name) => (
          <div
            key={name}
            className={`row${(selection.timeline ?? timelines[0]) === name && !selection.node ? " on" : ""}`}
            onClick={() => {
              if (scene3d) {
                const actions = isObject(scene3d.actions) ? (scene3d.actions as Record<string, JsonObject>) : {};
                const matchedAction = Object.entries(actions).find(([, a]) => isObject(a) && a.timeline === name)?.[0];
                if (matchedAction) {
                  update({ frame: 0, playing: false, scene3dStage: { ...scene3dStage, mode: "action", action: matchedAction } });
                  select({ timeline: name, node: null, track: null, key: null, cue: null });
                  return;
                }
                const transitions = Array.isArray(scene3d.transitions) ? (scene3d.transitions as JsonObject[]) : [];
                const matchedTransition = transitions.find((tr) => isObject(tr) && tr.timeline === name);
                if (matchedTransition) {
                  const from =
                    typeof matchedTransition.from === "string" && matchedTransition.from !== "*" && states3d.includes(matchedTransition.from)
                      ? matchedTransition.from
                      : (scene3dStage.fromState ?? states3d[0] ?? null);
                  const to =
                    typeof matchedTransition.to === "string" && matchedTransition.to !== "*" && states3d.includes(matchedTransition.to)
                      ? matchedTransition.to
                      : (scene3dStage.toState ?? states3d.find((s) => s !== from) ?? states3d[0] ?? null);
                  update({ frame: 0, playing: false, scene3dStage: { ...scene3dStage, mode: "transition", fromState: from, toState: to } });
                  select({ timeline: name, node: null, track: null, key: null, cue: null });
                  return;
                }
                const statesObj = isObject(scene3d.states) ? (scene3d.states as Record<string, JsonObject>) : {};
                const currentStateUsesTimeline = Boolean(selection.state && isObject(statesObj[selection.state]) && statesObj[selection.state]!.timeline === name);
                const ownerState = currentStateUsesTimeline
                  ? selection.state
                  : Object.entries(statesObj).find(([, st]) => isObject(st) && st.timeline === name)?.[0];
                update({ frame: 0, playing: false, scene3dStage: { ...scene3dStage, mode: "pose" } });
                select({ timeline: name, ...(ownerState ? { state: ownerState } : {}), node: null, track: null, key: null, cue: null });
                return;
              }
              select({ timeline: name, node: null, track: null, key: null, cue: null });
            }}
            onContextMenu={(event) =>
              openMenu(event, [
                { label: "Set duration…", run: () => openPalette("timeline.setDuration", { doc: document.name, timeline: name }) },
                { label: "Ask agent about timeline…", run: () => askAgent(`Edit timeline "${name}" in ${document.name}: `) },
                { label: "Delete", danger: true, run: () => void run("timeline.remove", { doc: document.name, timeline: name }) },
              ])
            }
          >
            <Icon name="timeline" size={13} />
            <span className="row-name">{name}</span>
          </div>
        ))}

        {nodes.length > 0 ? (
          <>
            <Head title="Scene Nodes" />
            {nodes.map(([name, node]) => {
              const type = isObject(node) ? String(node.type ?? "node") : "node";
              return (
                <div
                  key={name}
                  className={`row${selection.node === name ? " on" : ""}`}
                  onClick={() => select({ node: name, track: null, key: null, cue: null })}
                  onContextMenu={(event) =>
                    openMenu(event, [
                      { label: "Ask agent about node…", run: () => askAgent(`Modify the "${name}" ${type} node in ${document.name}: `) },
                      {
                        label: "Delete node",
                        danger: true,
                        run: () =>
                          void run("patch.apply", {
                            doc: document.name,
                            label: `Remove node ${name}`,
                            patch: [{ op: "remove", path: `/nodes/${name}` }],
                          }).then(() => selection.node === name && select({ node: null })),
                      },
                    ])
                  }
                >
                  <Icon name={nodeIcon(type)} size={13} />
                  <span className="row-name">{name}</span>
                  <span className={`meta${type === "emitter" ? " badge-emitter" : ""}`}>{type}</span>
                </div>
              );
            })}
          </>
        ) : null}

        {targets.length > 0 ? (
          <>
            <Head title="Host Targets" />
            {targets.map((name) => (
              <div
                key={name}
                className={`row${selection.node === name ? " on" : ""}`}
                onClick={() => select({ node: name, track: null, key: null, cue: null })}
              >
                <Icon name="target" size={13} />
                <span className="row-name">{name}</span>
                <span className="meta">target</span>
              </div>
            ))}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** The left column: searchable Library (top) + pinned Outline for the active document (bottom). */
export function Sidebar(): ReactElement {
  const { documents, area, selection, status, sidebarQuery, libraryFilter, sidebarFocus } = useStudio();
  const libraryScrollRef = useRef<HTMLDivElement>(null);

  const libraryList = useMemo(
    () => getLibraryList(documents, sidebarQuery, libraryFilter),
    [documents, sidebarQuery, libraryFilter],
  );

  useEffect(() => {
    libraryScrollRef.current?.querySelector<HTMLElement>(".row.on")?.scrollIntoView({ block: "nearest" });
  }, [selection.doc, selection.timeline, area, libraryFilter, sidebarQuery]);

  if (area === "theme") {
    return <ThemeSidebar />;
  }

  const open = selection.doc ? documents[selection.doc] : undefined;
  const defaultCreateKind = libraryFilter === "3d" ? "scene3d" : libraryFilter === "effects" ? "animation" : "component";

  return (
    <aside className="panel left">
      <div
        className={`sidebar-library${sidebarFocus === "library" ? " focused" : ""}`}
        onMouseDown={() => setSidebarFocus("library")}
        onFocus={() => setSidebarFocus("library")}
      >
        <div className="sidebar-search">
          <Icon name="search" size={13} />
          <input
            data-studio-search="library"
            value={sidebarQuery}
            placeholder="Filter library… (/)"
            onChange={(e) => update({ sidebarQuery: e.target.value })}
            onKeyDown={(e) => {
              if (e.metaKey || e.ctrlKey) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                e.stopPropagation();
                stepPrimaryList(1);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                e.stopPropagation();
                stepPrimaryList(-1);
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                (e.target as HTMLInputElement).blur();
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (sidebarQuery) update({ sidebarQuery: "" });
                else (e.target as HTMLInputElement).blur();
                return;
              }
              e.stopPropagation();
            }}
          />
          {sidebarQuery ? (
            <button className="clear-search" onClick={() => update({ sidebarQuery: "" })} title="Clear filter (Esc)">
              <Icon name="close" size={12} />
            </button>
          ) : (
            <kbd className="kbd search-kbd" title="Press / to filter">/</kbd>
          )}
        </div>

        <div className="sidebar-filters" title="Cycle filter with F">
          {([
            ["all", "All"],
            ["2d", "2D"],
            ["3d", "3D"],
            ["effects", "Effects"],
          ] as Array<[LibraryFilter, string]>).map(([key, label]) => (
            <button
              key={key}
              className={`filter-pill${libraryFilter === key ? " on" : ""}`}
              onClick={() => update({ libraryFilter: key })}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="sidebar-scroll" ref={libraryScrollRef} tabIndex={0} role="listbox" aria-label="Library">
          <Head
            title={`Library (${libraryList.length})`}
            action="+ New"
            onAction={(event) =>
              openMenu(event ?? { clientX: 260, clientY: 96, preventDefault: () => undefined }, [
                { label: "Create with Agent…", run: () => openPalette("document.create", { kind: defaultCreateKind }) },
                { label: "New Blank 2D Component…", run: () => openPalette("document.create", { kind: "component", mode: "blank" }) },
                { label: "New 3D Scene Preset (Book/Card/Coin/Box)…", run: () => openPalette("scene3d.create", { preset: "book" }) },
                { label: "New Blank 2D Effect…", run: () => openPalette("document.create", { kind: "animation", mode: "blank" }) },
              ])
            }
          />
          {libraryList.map((document) => {
            const badge = libraryItemBadge(document);
            const icon = badge?.icon ?? (document.kind === "component" ? "components" : "animations");
            return (
              <div
                key={document.name}
                className={`row${document.name === selection.doc ? " on" : ""}`}
                onClick={() => select({ doc: document.name })}
                onContextMenu={(event) => openMenu(event, documentMenu(document))}
              >
                <Icon name={icon} size={13} />
                <span className="row-name">{document.name}</span>
                {badge ? (
                  <span className={`meta ${badge.cls}`} title={badge.title}>
                    {badge.label}
                  </span>
                ) : null}
                {status.dirty.includes(document.name) ? <span className="dirty-dot" title="Unsaved changes" /> : null}
              </div>
            );
          })}
          {libraryList.length === 0 ? <div className="note" style={{ padding: "10px 8px" }}>No matching items.</div> : null}
        </div>
      </div>

      {open && open.kind === "component" ? <ComponentOutline document={open} /> : null}
      {open && open.kind === "animation" ? <AnimationOutline document={open} /> : null}
    </aside>
  );
}
