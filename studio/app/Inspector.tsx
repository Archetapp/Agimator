import { useState, type ReactElement } from "react";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { AnimationInspectorView } from "./AnimationNodeInspector.js";
import { RightTabs } from "./Chrome.js";
import { ComponentTimelineInspector, componentTimelines } from "./ComponentTimeline.js";
import { Group, ValueField } from "./fields.js";
import { Icon } from "./icons.js";
import { PartInspector } from "./PartInspector.js";
import { Scene3DInspector } from "./Scene3DInspector.js";
import { ThemeInspector } from "./ThemeStudio.js";
import { askAgent, openMenu, openPalette, run, select, update, useStudio } from "./store.js";

function ComponentInspector({ document }: { document: WorkspaceDocument }): ReactElement {
  const { previewProps } = useStudio();
  const component = document.raw.component as JsonObject;
  const props = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const states = isObject(component.states) ? Object.keys(component.states) : [];
  const rules = Array.isArray(component.machine) ? (component.machine as JsonObject[]) : [];
  const preview = previewProps[document.name] ?? {};
  const [machineJson, setMachineJson] = useState<string | null>(null);
  const [addingRule, setAddingRule] = useState(false);
  const [newRuleWhen, setNewRuleWhen] = useState("pressed=true");
  const [newRuleState, setNewRuleState] = useState(states[0] ?? "idle");

  const setPreview = (name: string, value: Json) =>
    update((state) => ({ previewProps: { ...state.previewProps, [document.name]: { ...preview, [name]: value } } }));

  const hasCustomPreview = Object.keys(preview).length > 0;
  const resetPreview = () =>
    update((state) => {
      const next = { ...state.previewProps };
      delete next[document.name];
      return { previewProps: next };
    });

  const addVisualRule = () => {
    const cond: JsonObject = {};
    for (const pair of newRuleWhen.split(",").map((s) => s.trim()).filter(Boolean)) {
      const [k, rawV] = pair.split("=").map((s) => s.trim());
      if (!k || rawV === undefined) continue;
      cond[k] = rawV === "true" ? true : rawV === "false" ? false : /^-?\d+(\.\d+)?$/.test(rawV) ? Number(rawV) : rawV;
    }
    const nextRule: JsonObject = Object.keys(cond).length > 0 ? { when: cond, state: newRuleState } : { state: newRuleState };
    // Insert before the final fallback rule (if any)
    const next = [...rules];
    const fallbackIdx = next.findIndex((r) => !r.when);
    if (fallbackIdx >= 0 && Object.keys(cond).length > 0) next.splice(fallbackIdx, 0, nextRule);
    else next.push(nextRule);
    void run("component.setMachine", { doc: document.name, rules: next as unknown as Json }).then((ok) => ok && setAddingRule(false));
  };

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

      {Object.keys(props).length > 0 ? (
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
      ) : null}

      <Group title={`Component Timelines (${Object.keys(componentTimelines(document)).length})`} action="+ Timeline" onAction={() => openPalette("component.addTimeline", { doc: document.name, duration: 60 })} collapsible>
        {Object.entries(componentTimelines(document)).map(([name, timeline]) => (
          <div
            key={name}
            className="row"
            style={{ background: "var(--s-bg-subtle)", border: "1px solid var(--s-border-subtle)" }}
            title={String(timeline.doc ?? "")}
            onClick={() => {
              update({ area: "animations", frame: 0 });
              select({ timeline: name, track: null, key: null, cue: null });
            }}
          >
            <Icon name="timeline" size={13} />
            <span className="row-name">{name}</span>
            <span className="meta">{String(timeline.duration)}f ▸</span>
          </div>
        ))}
        {Object.keys(componentTimelines(document)).length === 0 ? (
          <div className="note">No timelines yet. Add one for bounces, shakes, or entrance animations.</div>
        ) : null}
      </Group>

      <Group
        title={`State Machine (${rules.length})`}
        action={machineJson === null ? "JSON" : "Apply"}
        onAction={() => {
          if (machineJson === null) return setMachineJson(JSON.stringify(component.machine, null, 2));
          try {
            void run("component.setMachine", { doc: document.name, rules: JSON.parse(machineJson) as Json }).then((ok) => ok && setMachineJson(null));
          } catch {
            setMachineJson(machineJson);
          }
        }}
        collapsible
      >
        {machineJson === null ? (
          <>
            {rules.map((rule, index) => (
              <div key={index} className="machine-rule">
                <span className="machine-cond">
                  {rule.when
                    ? Object.entries(rule.when as JsonObject)
                        .map(([key, value]) => `${key}=${String(value)}`)
                        .join(" · ")
                    : "otherwise"}
                </span>
                <span className="machine-arrow">→</span>
                <span className="machine-state">{String(rule.state)}</span>
                {rules.length > 1 ? (
                  <button
                    className="clear"
                    title="Remove rule"
                    onClick={() => {
                      const next = rules.filter((_, i) => i !== index);
                      void run("component.setMachine", { doc: document.name, rules: next as unknown as Json });
                    }}
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ))}
            {addingRule ? (
              <div className="inspector-card" style={{ gap: 6 }}>
                <input
                  value={newRuleWhen}
                  placeholder="e.g. pressed=true, enabled=true"
                  style={{ width: "100%", padding: "4px 7px", borderRadius: 5, border: "1px solid var(--s-border)", background: "var(--s-bg-surface)", fontSize: 11 }}
                  onChange={(e) => setNewRuleWhen(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                />
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <select
                    value={newRuleState}
                    className="prop-select"
                    style={{ flex: 1 }}
                    onChange={(e) => setNewRuleState(e.target.value)}
                  >
                    {states.map((st) => (
                      <option key={st} value={st}>
                        → {st}
                      </option>
                    ))}
                  </select>
                  <button className="button sm" onClick={addVisualRule}>
                    Add
                  </button>
                  <button className="button quiet sm" onClick={() => setAddingRule(false)}>
                    ×
                  </button>
                </div>
              </div>
            ) : (
              <button className="chip" style={{ alignSelf: "flex-start" }} onClick={() => setAddingRule(true)}>
                + Rule
              </button>
            )}
          </>
        ) : (
          <textarea className="code" value={machineJson} onChange={(event) => setMachineJson(event.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        )}
      </Group>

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
  const { documents, selection, area } = useStudio();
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
    body = selection.part ? <PartInspector document={document} part={selection.part} /> : <ComponentInspector document={document} />;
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
