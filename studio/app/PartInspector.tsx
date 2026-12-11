import type { ReactElement } from "react";
import { componentParts, type RawComponent } from "../../web/src/index.js";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { Choice, FourField, NumberBox, Row, SizeField, TokenField } from "./controls.js";
import { Group, ValueField } from "./fields.js";
import { Icon } from "./icons.js";
import { commitEdits, showPreview } from "./CanvasHandles.js";
import { askAgent, run, select, update, useStudio } from "./store.js";

/** Fields that are the same in every state (layout, anchors, text, viewBox, tap); spec/components.md §3.1. */
const STATIC = new Set(["width", "height", "minWidth", "minHeight", "alignX", "alignY", "padding", "stack", "gap", "anchorX", "anchorY", "text", "style", "viewBox", "tap"]);
const ALIGN: Array<[string, string]> = [["start", "Start"], ["center", "Center"], ["end", "End"]];

interface Access {
  value(field: string): Json | undefined;
  overridden(field: string): boolean;
  overrideCount: number;
  commit(field: string, value: Json): void;
  preview(field: string, value: Json | undefined): void;
  commitAll(label: string, changes: Array<[string, Json]>): void;
  clear(field: string): (() => void) | undefined;
}

function access(document: WorkspaceDocument, part: string, raw: JsonObject, state: string | null): Access {
  const component = document.raw.component as JsonObject;
  const overrides = state && isObject(component.states) && isObject(component.states[state]) ? (component.states[state] as JsonObject) : {};
  const key = (field: string) => `${part}.${field}`;
  const inState = (field: string) => state !== null && !STATIC.has(field);
  const overrideCount = state ? Object.keys(overrides).filter((k) => k.startsWith(`${part}.`)).length : 0;
  return {
    value: (field) => (inState(field) && overrides[key(field)] !== undefined ? overrides[key(field)] : raw[field]),
    overridden: (field) => inState(field) && overrides[key(field)] !== undefined,
    overrideCount,
    commit: (field, value) =>
      void (inState(field)
        ? run("component.setLook", { doc: document.name, state: state!, part, field, value })
        : run("component.setPart", { doc: document.name, part, field, value })
      ).finally(() => update({ draft: null })),
    commitAll: (label, changes) => commitEdits(document.name, part, state, label, changes),
    preview: (field, value) => showPreview(document.name, part, state, inState(field) ? "component.setLook" : "component.setPart", field, value),
    clear: (field) => {
      if (inState(field) && overrides[key(field)] !== undefined) return () => void run("component.setLook", { doc: document.name, state: state!, part, field, value: null });
      if (!inState(field) && raw[field] !== undefined) return () => void run("component.setPart", { doc: document.name, part, field, value: null });
      return undefined;
    },
  };
}

function Num({ a, field, label, fallback, suffix }: { a: Access; field: string; label: string; fallback: number; suffix?: string }): ReactElement {
  return (
    <NumberBox
      label={label}
      value={a.value(field)}
      fallback={fallback}
      suffix={suffix}
      overridden={a.overridden(field)}
      onCommit={(value) => a.commit(field, value)}
      onPreview={(value) => a.preview(field, value)}
    />
  );
}

function Layout({ a, type, state }: { a: Access; type: string; state: string | null }): ReactElement {
  const container = type !== "text" && type !== "path";
  return (
    <Group title={state ? "Layout · base" : "Layout"} collapsible>
      <Row label="Width" onClear={a.clear("width")}>
        <SizeField value={a.value("width")} fallback={type === "text" ? "hug" : "fill"} onCommit={(value) => a.commit("width", value)} onPreview={(value) => a.preview("width", value)} />
      </Row>
      <Row label="Height" onClear={a.clear("height")}>
        <SizeField value={a.value("height")} fallback={type === "text" ? "hug" : "fill"} onCommit={(value) => a.commit("height", value)} onPreview={(value) => a.preview("height", value)} />
      </Row>
      <Row label="Minimum">
        <Num a={a} field="minWidth" label="W" fallback={0} />
        <Num a={a} field="minHeight" label="H" fallback={0} />
      </Row>
      <Row label="Align X" onClear={a.clear("alignX")}>
        <Choice options={ALIGN} value={String(a.value("alignX") ?? "center")} onChange={(value) => a.commit("alignX", value)} />
      </Row>
      <Row label="Align Y" onClear={a.clear("alignY")}>
        <Choice options={ALIGN} value={String(a.value("alignY") ?? "center")} onChange={(value) => a.commit("alignY", value)} />
      </Row>
      {container ? (
        <>
          <Row label="Stack" onClear={a.clear("stack")}>
            <Choice options={[["overlay", "Overlay"], ["row", "Row"], ["column", "Column"]]} value={String(a.value("stack") ?? "overlay")} onChange={(value) => a.commit("stack", value)} />
          </Row>
          <Row label="Gap" onClear={a.clear("gap")}>
            <Num a={a} field="gap" label="" fallback={0} />
          </Row>
          <Row label="Padding" onClear={a.clear("padding")}>
            <FourField value={a.value("padding")} labels={["T", "R", "B", "L"]} onCommit={(value) => a.commit("padding", value)} onPreview={(value) => a.preview("padding", value)} />
          </Row>
          {type === "group" || type === "rect" ? (
            <Row label="Liquid goo" overridden={a.overridden("blendRadius")} onClear={a.clear("blendRadius")}>
              <Num a={a} field="blendRadius" label="" fallback={0} />
            </Row>
          ) : null}
        </>
      ) : null}
    </Group>
  );
}

function Appearance({ a, type }: { a: Access; type: string }): ReactElement {
  const { theme } = useStudio();
  const shadowTokens = Object.keys(theme?.shadows ?? {}).sort();
  const currentShadow = typeof a.value("shadow") === "string" ? String(a.value("shadow")).replace(/^token:/, "") : "";
  return (
    <>
      <Group title="Fill & Stroke" collapsible>
        <Row label="Fill" overridden={a.overridden("fill")} onClear={a.clear("fill")}>
          <TokenField value={a.value("fill")} onCommit={(value) => a.commit("fill", value)} onPreview={(value) => a.preview("fill", value)} />
        </Row>
        <Row label="Stroke" overridden={a.overridden("stroke")} onClear={a.clear("stroke")}>
          <TokenField value={a.value("stroke")} onCommit={(value) => a.commit("stroke", value)} onPreview={(value) => a.preview("stroke", value)} />
        </Row>
        <Row label="Stroke W" overridden={a.overridden("strokeWidth")} onClear={a.clear("strokeWidth")}>
          <Num a={a} field="strokeWidth" label="" fallback={0} />
        </Row>
        {type === "rect" ? (
          <Row label="Corners" overridden={a.overridden("cornerRadius")} onClear={a.clear("cornerRadius")}>
            <FourField value={a.value("cornerRadius")} labels={["TL", "TR", "BR", "BL"]} onCommit={(value) => a.commit("cornerRadius", value)} onPreview={(value) => a.preview("cornerRadius", value)} />
          </Row>
        ) : null}
      </Group>
      {type === "rect" || type === "ellipse" || type === "path" ? (
        <Group title="Trim" collapsible defaultOpen={["trim", "trimStart", "trimEnd", "trimOffset"].some((field) => a.value(field) !== undefined)}>
          <Row label="Start · End">
            <Num a={a} field="trimStart" label="S" fallback={0} />
            <Num a={a} field="trimEnd" label="E" fallback={1} />
          </Row>
          <Row label="Offset" overridden={a.overridden("trimOffset")} onClear={a.clear("trimOffset")}>
            <Num a={a} field="trimOffset" label="" fallback={0} />
          </Row>
        </Group>
      ) : null}
      {type === "rect" || type === "ellipse" ? (
        <Group title="Shadow" collapsible defaultOpen={Boolean(a.value("shadow") || a.value("shadowColor") || a.value("shadowOpacity"))}>
          {shadowTokens.length > 0 ? (
            <Row label="Preset" overridden={a.overridden("shadow")} onClear={a.clear("shadow")}>
              <select
                className="prop-select"
                value={currentShadow}
                onChange={(event) => a.commit("shadow", event.target.value ? `token:${event.target.value}` : null)}
              >
                <option value="">Custom</option>
                {shadowTokens.map((token) => (
                  <option key={token} value={token}>
                    {token}
                  </option>
                ))}
              </select>
            </Row>
          ) : null}
          <Row label="Color" overridden={a.overridden("shadowColor")} onClear={a.clear("shadowColor")}>
            <TokenField value={a.value("shadowColor")} onCommit={(value) => a.commit("shadowColor", value)} onPreview={(value) => a.preview("shadowColor", value)} />
          </Row>
          <Row label="Op · Blur">
            <Num a={a} field="shadowOpacity" label="O" fallback={0} />
            <Num a={a} field="shadowRadius" label="B" fallback={0} />
          </Row>
          <Row label="Offset">
            <Num a={a} field="shadowOffsetX" label="X" fallback={0} />
            <Num a={a} field="shadowOffsetY" label="Y" fallback={0} />
          </Row>
        </Group>
      ) : null}
      {type === "rect" ? (
        <Group title="3D Extrusion" collapsible defaultOpen={Boolean(a.value("extrude"))}>
          <Row label="Depth">
            <Num a={a} field="extrude" label="D" fallback={0} />
          </Row>
          <Row label="Ledge fill" overridden={a.overridden("extrudeFill")} onClear={a.clear("extrudeFill")}>
            <TokenField value={a.value("extrudeFill")} onCommit={(value) => a.commit("extrudeFill", value)} onPreview={(value) => a.preview("extrudeFill", value)} />
          </Row>
        </Group>
      ) : null}
    </>
  );
}

function PathGroup({ a }: { a: Access }): ReactElement {
  return (
    <Group title="Vector Path" collapsible>
      <ValueField label="d" value={a.value("d")} overridden={a.overridden("d")} onClear={a.clear("d")} onCommit={(v) => a.commit("d", v)} hint="SVG path data (morphs smoothly across states and timelines)" />
      <ValueField label="viewBox" value={a.value("viewBox")} onCommit={(v) => a.commit("viewBox", v)} hint="[minX, minY, width, height]" />
    </Group>
  );
}

function TextGroup({ document, a }: { document: WorkspaceDocument; a: Access }): ReactElement {
  const { theme, previewProps } = useStudio();
  const styles = theme ? Object.keys(theme.textStyles) : [];
  const currentStyle = String(a.value("style") ?? "").replace(/^token:/, "");
  const rawText = typeof a.value("text") === "string" ? String(a.value("text")) : "";
  const component = document.raw.component as JsonObject;
  const allProps = isObject(component.props) ? (component.props as Record<string, JsonObject>) : {};
  const textPropNames = Object.entries(allProps)
    .filter(([, spec]) => isObject(spec) && spec.type === "text")
    .map(([name]) => name);

  const boundMatch = rawText.match(/^=([a-z][A-Za-z0-9]*)$/);
  const boundProp = boundMatch ? boundMatch[1]! : null;
  const propSpec = boundProp && isObject(allProps[boundProp]) ? allProps[boundProp] : null;
  const docPreview = previewProps[document.name] ?? {};
  const previewVal = boundProp ? docPreview[boundProp] : undefined;
  const defaultVal = propSpec && typeof propSpec.default === "string" ? propSpec.default : "";
  const resolvedDisplay = typeof previewVal === "string" ? previewVal : defaultVal;

  const clearPropPreview = (propName: string) => {
    if (!(propName in docPreview)) return;
    update((state) => {
      const nextDoc = { ...(state.previewProps[document.name] ?? {}) };
      delete nextDoc[propName];
      const nextAll = { ...state.previewProps };
      if (Object.keys(nextDoc).length === 0) delete nextAll[document.name];
      else nextAll[document.name] = nextDoc;
      return { previewProps: nextAll };
    });
  };

  return (
    <Group title="Typography" collapsible>
      {boundProp ? (
        <div className="prop-binding-card">
          <div className="prop-binding-head">
            <span className="prop-bind-pill" title="This text part reads its value dynamically from a component prop">
              Prop
            </span>
            {textPropNames.length > 1 && propSpec ? (
              <select
                className="prop-select"
                style={{ flex: 1, minWidth: 0, fontWeight: 600 }}
                value={boundProp}
                title="Switch which component prop feeds this text"
                onChange={(event) => a.commit("text", `=${event.target.value}`)}
              >
                {textPropNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            ) : (
              <b className="prop-binding-name">{boundProp}</b>
            )}
            <button
              type="button"
              className="chip"
              title="Unlink from prop and convert to static text"
              onClick={() => a.commit("text", resolvedDisplay || boundProp)}
            >
              Unlink
            </button>
          </div>

          {propSpec ? (
            <>
              {typeof propSpec.doc === "string" && propSpec.doc.trim() ? (
                <div className="prop-binding-doc">{propSpec.doc}</div>
              ) : null}
              <ValueField
                label="Default"
                value={defaultVal}
                hint={`Default value of the "${boundProp}" prop (shown when the host app doesn't pass one)`}
                onCommit={(value) => {
                  clearPropPreview(boundProp);
                  void run("component.setProp", { doc: document.name, prop: boundProp, default: String(value ?? "") });
                }}
              />
              {typeof previewVal === "string" && previewVal !== defaultVal ? (
                <div className="prop-binding-foot">
                  <span>Preview override: “{previewVal}”</span>
                  <button type="button" className="link-btn" onClick={() => clearPropPreview(boundProp)}>
                    Reset
                  </button>
                </div>
              ) : (
                <div className="prop-binding-foot">
                  <span>Host passes <code>{boundProp}</code> at runtime.</span>
                  <button type="button" className="link-btn" onClick={() => select({ part: null })}>
                    All props →
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="prop-binding-warn">
              <span>Prop <code>{boundProp}</code> is not declared in this component.</span>
              <button
                type="button"
                className="chip"
                onClick={() => void run("component.addProp", { doc: document.name, prop: boundProp, type: "text", default: "Sample text" })}
              >
                + Declare
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <ValueField label="Text" value={a.value("text")} onCommit={(value) => a.commit("text", value)} hint="Static text shown on this part (or link to a component prop below)" />
          {textPropNames.length > 0 ? (
            <Row label="Link prop" hint="Bind this text to a dynamic prop passed by the host app">
              <select
                className="prop-select"
                value=""
                onChange={(event) => {
                  if (event.target.value) a.commit("text", `=${event.target.value}`);
                }}
              >
                <option value="">Static text (not linked)</option>
                {textPropNames.map((name) => (
                  <option key={name} value={name}>
                    ={name}{typeof allProps[name]?.default === "string" ? ` — "${String(allProps[name]!.default).slice(0, 26)}"` : ""}
                  </option>
                ))}
              </select>
            </Row>
          ) : null}
        </>
      )}
      <Row label="Style" onClear={a.clear("style")}>
        <select className="prop-select" value={currentStyle} onChange={(event) => a.commit("style", `token:${event.target.value}`)}>
          {styles.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Color" overridden={a.overridden("color")} onClear={a.clear("color")}>
        <TokenField value={a.value("color")} onCommit={(value) => a.commit("color", value)} onPreview={(value) => a.preview("color", value)} />
      </Row>
    </Group>
  );
}

/** An angle field shown in degrees and stored in radians. */
function Degrees({ a, field, label }: { a: Access; field: string; label: string }): ReactElement {
  const value = a.value(field);
  const degrees = typeof value === "number" ? Math.round(((value * 180) / Math.PI) * 100) / 100 : value;
  const radians = (next: Json) => (typeof next === "number" ? Math.round(((next * Math.PI) / 180) * 100000) / 100000 : next);
  return (
    <NumberBox
      label={label}
      value={degrees}
      fallback={0}
      overridden={a.overridden(field)}
      onCommit={(next) => a.commit(field, radians(next))}
      onPreview={(next) => a.preview(field, next === undefined ? undefined : radians(next))}
    />
  );
}

/** Nine pivot points: corners, edge middles and the center (the default). */
function PivotGrid({ a }: { a: Access }): ReactElement {
  const x = Number(a.value("anchorX") ?? 0.5);
  const y = Number(a.value("anchorY") ?? 0.5);
  const stops = [0, 0.5, 1];
  return (
    <span className="pivot-grid">
      {stops.flatMap((row) =>
        stops.map((column) => (
          <button
            key={`${column}-${row}`}
            className={x === column && y === row ? "on" : ""}
            title={`Pivot ${column}, ${row}`}
            onClick={() => a.commitAll("Pivot", [["anchorX", column], ["anchorY", row]])}
          />
        )),
      )}
    </span>
  );
}

function Transform({ a, solid }: { a: Access; solid: boolean }): ReactElement {
  return (
    <Group title="Transform" collapsible>
      <Row label="Move">
        <Num a={a} field="translateX" label="X" fallback={0} />
        <Num a={a} field="translateY" label="Y" fallback={0} />
      </Row>
      <Row label="Scale · Op">
        <Num a={a} field="scale" label="S" fallback={1} />
        <Num a={a} field="opacity" label="O" fallback={1} />
      </Row>
      <Row label="Rotate" overridden={a.overridden("rotate")} onClear={a.clear("rotate")}>
        <Degrees a={a} field="rotate" label="°" />
      </Row>
      {solid ? (
        <Row
          label="Tilt 3D"
          overridden={a.overridden("tiltX") || a.overridden("tiltY")}
          onClear={
            a.clear("tiltX") || a.clear("tiltY")
              ? () => {
                  a.clear("tiltX")?.();
                  a.clear("tiltY")?.();
                }
              : undefined
          }
        >
          <Degrees a={a} field="tiltX" label="X" />
          <Degrees a={a} field="tiltY" label="Y" />
        </Row>
      ) : null}
      <Row label="Pivot" hint="Origin for rotate, tilt and scale. Drag the crosshair on the canvas to move it.">
        <PivotGrid a={a} />
        <Num a={a} field="anchorX" label="X" fallback={0.5} />
        <Num a={a} field="anchorY" label="Y" fallback={0.5} />
      </Row>
    </Group>
  );
}

/** Everything about one part, grouped. With a state picked, look fields edit that state; layout always edits the base. */
export function PartInspector({ document, part }: { document: WorkspaceDocument; part: string }): ReactElement {
  const { selection } = useStudio();
  const info = componentParts(document.raw.component as unknown as RawComponent).get(part);
  if (!info) return <div className="note">No part named {part}.</div>;
  const state = selection.state;
  const a = access(document, part, info.raw as unknown as JsonObject, state);

  return (
    <>
      <button
        type="button"
        className="inspector-back-btn"
        title={`Back to ${document.name} component props, timelines, and state machine`}
        onClick={() => select({ part: null })}
      >
        <Icon name="chevronLeft" size={12} />
        <Icon name="components" size={12} />
        <span className="inspector-back-name">{document.name}</span>
        <span className="inspector-back-hint">Props &amp; Machine</span>
      </button>

      <div className="title-row">
        <span className="title-icon">
          <Icon name={info.type} size={14} />
        </span>
        <b>{part}</b>
        <span className="title-badge">{info.type}</span>
        <button className="icon-button" style={{ width: 22, height: 22 }} title="Ask agent about this part" onClick={() => askAgent(`Edit the "${part}" part of ${document.name}: `)}>
          <Icon name="sparkles" size={12} />
        </button>
      </div>

      <div className="inspector-card" style={{ gap: 6 }}>
        <div className="chips">
          <button className={`chip${state === null ? " on" : ""}`} onClick={() => select({ state: null })}>
            Base Look
          </button>
          {state ? (
            <span className="chip on">
              {state} · {a.overrideCount} override{a.overrideCount === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
        <div className="note">
          {state
            ? `Editing "${state}" state overrides (blue dot marks overridden fields). Layout stays shared.`
            : "Editing base properties. Pick a state below to author state overrides."}
        </div>
      </div>

      {info.type === "rect" || info.type === "ellipse" || info.type === "path" ? <Appearance a={a} type={info.type} /> : null}
      {info.type === "path" ? <PathGroup a={a} /> : null}
      {info.type === "text" ? <TextGroup document={document} a={a} /> : null}
      <Transform a={a} solid={info.type === "rect"} />
      <Layout a={a} type={info.type} state={state} />
      <PartInteractionGroup document={document} part={part} a={a} />
    </>
  );
}

function PartInteractionGroup({ document, part, a }: { document: WorkspaceDocument; part: string; a: Access }): ReactElement | null {
  const component = document.raw.component as JsonObject;
  const declaredEvents = isObject(component.events) ? Object.keys(component.events) : [];
  const currentTap = typeof a.value("tap") === "string" ? String(a.value("tap")) : "";
  const bindings = Array.isArray(component.bindings)
    ? (component.bindings as JsonObject[]).filter((b) => isObject(b) && b.part === part)
    : [];

  if (declaredEvents.length === 0 && !currentTap && bindings.length === 0) return null;

  return (
    <Group title="Interaction & Bindings" collapsible defaultOpen={Boolean(currentTap) || bindings.length > 0}>
      {declaredEvents.length > 0 || currentTap ? (
        <Row label="Tap event" onClear={currentTap ? () => a.commit("tap", null) : undefined} hint="Emits this component event when this part is tapped">
          <select
            className="prop-select"
            value={currentTap}
            onChange={(event) => a.commit("tap", event.target.value || null)}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <option value="">None</option>
            {currentTap && !declaredEvents.includes(currentTap) ? <option value={currentTap}>{currentTap}</option> : null}
            {declaredEvents.map((ev) => (
              <option key={ev} value={ev}>
                {ev}
              </option>
            ))}
          </select>
        </Row>
      ) : null}
      {bindings.length > 0 ? (
        <div className="part-binding-summary">
          {bindings.map((b, idx) => (
            <div key={idx} className="part-binding-row" onClick={() => select({ part: null })} title="Click to edit reactive bindings on component">
              <span className="binding-field">{String(b.field ?? "")}</span>
              <span className="binding-eq">=</span>
              <code className="binding-expr">{String(b.expr ?? "")}</code>
            </div>
          ))}
          <button type="button" className="link-btn" style={{ alignSelf: "flex-start" }} onClick={() => select({ part: null })}>
            Edit reactive bindings →
          </button>
        </div>
      ) : null}
    </Group>
  );
}
