import type { ReactElement } from "react";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { AnimationInspectorView } from "./AnimationNodeInspector.js";
import { RightTabs } from "./Chrome.js";
import { BindingsGroup, StateMachineGroup, TriggersGroup } from "./ComponentRulesEditors.js";
import { ComponentTimelineInspector, componentTimelines } from "./ComponentTimeline.js";
import { Group, ValueField } from "./fields.js";
import { Icon } from "./icons.js";
import { PartInspector } from "./PartInspector.js";
import { Scene3DInspector } from "./Scene3DInspector.js";
import { ThemeInspector } from "./ThemeStudio.js";
import {
  askAgent,
  openComponentTimelineEditor,
  openMenu,
  openPalette,
  previewComponentTimeline,
  resetComponentPreviewProps,
  run,
  select,
  setComponentPreviewProp,
  update,
  useStudio,
} from "./store.js";
import { togglePlay } from "./playback.js";

/** Reusable Interactive Preview controls for a component's declared props (used in both Component and Component Timeline inspectors). */
export function InteractivePreviewGroup({ document }: { document: WorkspaceDocument }): ReactElement | null {
  const { previewProps } = useStudio();
  const component = document.raw.component as JsonObject;
  const props = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const preview = previewProps[document.name] ?? {};

  if (Object.keys(props).length === 0) return null;

  const setPreview = (name: string, value: Json) => setComponentPreviewProp(document.name, name, value);

  const hasCustomPreview = Object.keys(preview).length > 0;
  const resetPreview = () => resetComponentPreviewProps(document.name);

  return (
    <Group
      title="Interactive Preview"
      action={hasCustomPreview ? "Reset" : undefined}
      onAction={resetPreview}
      collapsible
    >
      {Object.entries(props).map(([name, prop]) => {
        if (prop.type === "bool") {
          const checked = Boolean(preview[name] ?? prop.default ?? false);
          return (
            <div key={name} className="field" title={String(prop.doc ?? "")}>
              <label className="static">{name}</label>
              <button
                type="button"
                className={`toggle-btn${checked ? " on" : ""}`}
                aria-pressed={checked}
                onClick={() => setPreview(name, !checked)}
              />
            </div>
          );
        }
        if (prop.type === "list") {
          const values = (prop.values as string[]) ?? [];
          const rawList = preview[name] ?? prop.default;
          const items = Array.isArray(rawList) ? rawList.map(String) : [];
          const cycle = (index: number) => {
            if (values.length === 0) return;
            const next = [...items];
            const cur = values.indexOf(next[index] ?? values[0]!);
            next[index] = values[(cur + 1) % values.length]!;
            setPreview(name, next as unknown as Json);
          };
          const add = () => {
            if (values.length === 0) return;
            setPreview(name, [...items, values[1] ?? values[0]!] as unknown as Json);
          };
          const pop = () => {
            if (items.length === 0) return;
            setPreview(name, items.slice(0, -1) as unknown as Json);
          };
          return (
            <div key={name} className="field" style={{ alignItems: "flex-start" }} title={String(prop.doc ?? "")}>
              <label className="static">{name}</label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center", flex: 1 }}>
                {items.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="chip"
                    style={{ padding: "2px 6px", fontSize: 11 }}
                    title={`#${idx + 1}: click to cycle (${values.join(" / ")})`}
                    onClick={() => cycle(idx)}
                  >
                    {idx + 1}:{item}
                  </button>
                ))}
                <button type="button" className="chip" style={{ padding: "2px 6px", fontSize: 11 }} title="Add item" onClick={add}>
                  +
                </button>
                {items.length > 0 ? (
                  <button type="button" className="chip" style={{ padding: "2px 6px", fontSize: 11 }} title="Remove last item" onClick={pop}>
                    −
                  </button>
                ) : null}
              </div>
            </div>
          );
        }
        if (prop.type === "enum") {
          const val = String(preview[name] ?? prop.default ?? (prop.values as string[])[0]);
          return (
            <div key={name} className="field" title={String(prop.doc ?? "")}>
              <label className="static">{name}</label>
              <select value={val} onChange={(event) => setPreview(name, event.target.value)}>
                {(prop.values as string[]).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          );
        }
        return (
          <ValueField
            key={name}
            label={name}
            hint={String(prop.doc ?? "")}
            value={preview[name] ?? prop.default ?? (prop.type === "text" ? "UNLOCK NOW" : 0)}
            onPreview={(value) => {
              if (value !== undefined) setPreview(name, value);
            }}
            onCommit={(value) => setPreview(name, value)}
          />
        );
      })}
      <div className="note">Live preview controls — values are temporary; defaults live in Props below.</div>
    </Group>
  );
}

function ComponentInspector({ document }: { document: WorkspaceDocument }): ReactElement {
  const { componentBottomTab, selection, playing } = useStudio();
  const component = document.raw.component as JsonObject;
  const props = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const timelines = componentTimelines(document);
  const fps = Number(document.raw.fps ?? 60);

  return (
    <>
      <div className="title-row">
        <span className="title-icon">
          <Icon name="components" size={14} />
        </span>
        <b>{document.name}</b>
        <span className="title-badge">component</span>
        <button
          className="icon-button"
          style={{ width: 22, height: 22 }}
          title="Ask agent about this component"
          onClick={() => askAgent(`In component ${document.name}, `)}
        >
          <Icon name="sparkles" size={12} />
        </button>
      </div>

      <div className="note">
        {String(document.raw.doc ?? "") || "No description yet."}{" "}
        <a
          href="#"
          onClick={(event) => {
            event.preventDefault();
            openPalette("document.setDoc", { doc: document.name, text: String(document.raw.doc ?? "") });
          }}
        >
          Edit
        </a>
      </div>

      <InteractivePreviewGroup document={document} />

      <Group title={`Component Timelines (${Object.keys(timelines).length})`} action="+ Timeline" onAction={() => openPalette("component.addTimeline", { doc: document.name, duration: 60 })} collapsible>
        {Object.entries(timelines).map(([name, timeline]) => {
          const activeTl = selection.timeline ?? Object.keys(timelines)[0];
          const isScrubActive = componentBottomTab === "timeline" && activeTl === name;
          const isRunning = playing && activeTl === name;
          const isLooping = Boolean(timeline.loop);
          const durNum = typeof timeline.duration === "number" ? timeline.duration : null;
          const durText = durNum !== null ? `${durNum}f` : String(timeline.duration ?? "");
          const secText = durNum !== null ? ` · ${(durNum / fps).toFixed(2)}s` : "";

          const handlePreview = () => {
            if (isRunning) {
              togglePlay();
            } else {
              previewComponentTimeline(document.name, name, { targetKey: null });
            }
          };

          return (
            <div
              key={name}
              className={`timeline-preview-row${isRunning ? " playing" : isScrubActive ? " editing" : ""}`}
              title={String(timeline.doc ?? "Click to play animation right on the canvas")}
              onClick={handlePreview}
              onContextMenu={(event) =>
                openMenu(event, [
                  { label: isRunning ? "Pause preview" : "Play animation", run: handlePreview },
                  { label: "Edit keyframes here", run: () => openComponentTimelineEditor(document.name, name) },
                  {
                    label: "Open in Animations workspace",
                    run: () => {
                      update({ area: "animations", frame: 0, componentPreview: null });
                      select({ timeline: name, track: null, key: null, cue: null });
                    },
                  },
                  { label: "Rename…", run: () => openPalette("component.renameTimeline", { doc: document.name, timeline: name }) },
                  { label: "Delete", danger: true, run: () => void run("component.removeTimeline", { doc: document.name, timeline: name }).then(() => select({ timeline: null })) },
                ])
              }
            >
              <button
                type="button"
                className={`timeline-play-btn${isRunning ? " on" : ""}`}
                title={isRunning ? `Pause "${name}"` : `Play "${name}" on canvas`}
                onClick={(event) => {
                  event.stopPropagation();
                  handlePreview();
                }}
              >
                <Icon name={isRunning ? "pause" : "play"} size={10} />
              </button>
              <div className="timeline-row-copy">
                <span className="row-name">
                  {name}
                  {isLooping ? <span className="timeline-loop-badge" title="Loops">↻</span> : null}
                </span>
                <span className="timeline-row-sub">
                  {durText}
                  {secText}
                </span>
              </div>
              <button
                type="button"
                className={`timeline-edit-btn${isScrubActive ? " on" : ""}`}
                title="Scrub & edit keyframes in bottom timeline"
                onClick={(event) => {
                  event.stopPropagation();
                  if (isScrubActive) update({ componentBottomTab: "states", playing: false });
                  else openComponentTimelineEditor(document.name, name);
                }}
              >
                <Icon name="timeline" size={11} />
                <span>{isScrubActive ? "Done" : "Edit"}</span>
              </button>
            </div>
          );
        })}
        {Object.keys(timelines).length === 0 ? (
          <div className="note">No timelines yet. Add one for bounces, shakes, or entrance animations.</div>
        ) : (
          <div className="note">Click any timeline to preview it live on the canvas, or Edit to scrub keyframes below.</div>
        )}
      </Group>

      <TriggersGroup document={document} />

      <BindingsGroup document={document} />

      <StateMachineGroup document={document} />

      <Group title={`Props Schema (${Object.keys(props).length})`} action="+ Prop" onAction={() => openPalette("component.addProp", { doc: document.name })} collapsible defaultOpen={false}>
        {Object.entries(props).map(([name, prop]) => (
          <div
            key={name}
            className="field"
            title={String(prop.doc ?? "")}
            onContextMenu={(event) => openMenu(event, [{ label: "Remove prop", danger: true, run: () => void run("component.removeProp", { doc: document.name, prop: name }) }])}
          >
            <label className="static">{name}</label>
            <span className="code-pill">
              {String(prop.type)}
              {prop.values ? ` (${(prop.values as string[]).length})` : ""}
            </span>
          </div>
        ))}
      </Group>
    </>
  );
}

/** The right column: context-sensitive visual inspector for whatever is selected. */
export function Inspector(): ReactElement {
  const { documents, selection, area, componentBottomTab } = useStudio();
  const document = selection.doc ? documents[selection.doc] : undefined;
  let body: ReactElement;
  if (area === "theme") {
    body = <ThemeInspector />;
  } else if (!document) {
    body = <div className="note">Select a document from the library on the left, or press ⌘K to create one.</div>;
  } else if (area === "animations" && document.kind === "component") {
    const name = selection.timeline ?? Object.keys(componentTimelines(document))[0];
    body = name ? <ComponentTimelineInspector document={document} name={name} /> : <div className="note">{document.name} has no timelines yet.</div>;
  } else if (document.kind === "component") {
    const inlineTimelineEditing =
      componentBottomTab === "timeline" &&
      (selection.key !== null || selection.cue !== null || selection.track !== null);
    const activeTimeline = selection.timeline ?? Object.keys(componentTimelines(document))[0];
    if (inlineTimelineEditing && activeTimeline) {
      body = <ComponentTimelineInspector document={document} name={activeTimeline} inline />;
    } else {
      body = selection.part ? <PartInspector document={document} part={selection.part} /> : <ComponentInspector document={document} />;
    }
  } else if (isObject(document.raw.scene3d)) {
    body = <Scene3DInspector document={document} />;
  } else {
    body = <AnimationInspectorView document={document} />;
  }
  return (
    <aside className="panel right">
      <RightTabs />
      {body}
    </aside>
  );
}
