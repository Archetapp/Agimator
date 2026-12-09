import { useState, type ReactElement } from "react";
import { checkDocument, tryPrepareTimeline } from "../../web/src/index.js";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { Choice, Row, TokenField } from "./controls.js";
import { EasingPicker } from "./EasingPicker.js";
import { Group, ValueField, formatValue } from "./fields.js";
import { ColorPaletteWidget, EmitterQuickControls, FormulaWidgetCard } from "./FormulaWidgets.js";
import { Icon } from "./icons.js";
import { replay, seekFrame } from "./playback.js";
import { askAgent, openPalette, run, select, setParamOverride, toast, update, useStudio } from "./store.js";

function escapePtr(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function patchDoc(doc: string, label: string, path: string, value: Json | undefined, op: "add" | "replace" | "remove" = "replace"): void {
  void run("patch.apply", {
    doc,
    label,
    patch: [op === "remove" ? { op: "remove", path } : { op, path, value: value ?? null }],
  });
}

function EmitterInspector({
  document,
  nodeName,
  node,
  durationFrames,
}: {
  document: WorkspaceDocument;
  nodeName: string;
  node: JsonObject;
  durationFrames: number;
}): ReactElement {
  const { frame, draft } = useStudio();
  const activeRaw = draft?.doc === document.name ? draft.raw : document.raw;
  const activeNode = (isObject(activeRaw.nodes) && isObject((activeRaw.nodes as JsonObject)[nodeName]) ? (activeRaw.nodes as Record<string, JsonObject>)[nodeName]! : node);
  const docName = document.name;
  const base = `/nodes/${escapePtr(nodeName)}`;
  const shape = isObject(activeNode.shape) ? (activeNode.shape as JsonObject) : {};
  const lets = isObject(activeNode.let) ? (activeNode.let as JsonObject) : {};
  const props = isObject(activeNode.props) ? (activeNode.props as JsonObject) : {};
  const params = isObject(activeRaw.params) ? (activeRaw.params as Record<string, JsonObject>) : {};
  const fps = Number(activeRaw.fps ?? 60);
  const seedParam = Object.keys(params).find((k) => k.toLowerCase().includes("seed"));
  const [newLetKey, setNewLetKey] = useState("");

  const previewNodeField = (pathParts: string[], val: Json | undefined) => {
    if (val === undefined) {
      update({ draft: null });
      return;
    }
    const cloned = structuredClone(document.raw) as JsonObject;
    const nodesObj = cloned.nodes as Record<string, JsonObject>;
    let cursor: JsonObject = nodesObj[nodeName]!;
    for (let i = 0; i < pathParts.length - 1; i += 1) {
      const k = pathParts[i]!;
      if (!isObject(cursor[k])) cursor[k] = {};
      cursor = cursor[k] as JsonObject;
    }
    cursor[pathParts[pathParts.length - 1]!] = val;
    update({ draft: { doc: docName, raw: cloned } });
  };

  const setField = (subPath: string, value: Json, label: string, exists = true) => {
    if (value === null) patchDoc(docName, label, `${base}${subPath}`, undefined, "remove");
    else patchDoc(docName, label, `${base}${subPath}`, value, exists ? "replace" : "add");
  };

  const countVal = typeof activeNode.count === "number" ? activeNode.count : 12;

  return (
    <>
      <div className="title-row">
        <span className="title-icon amber">
          <Icon name="emitter" size={14} />
        </span>
        <b>{nodeName}</b>
        <span className="title-badge">emitter</span>
        <button className="icon-button" style={{ width: 22, height: 22 }} title="Back to animation overview" onClick={() => select({ node: null })}>
          <Icon name="close" size={12} />
        </button>
      </div>

      <div className="note">
        {String(node.doc ?? "Particle emitter node.")}{" "}
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            askAgent(`In ${docName}, update the "${nodeName}" emitter: `);
          }}
        >
          Ask Agent
        </a>
      </div>

      {/* Live Preview Strip so humans can scrub mid-burst while editing! */}
      <div className="fw-preview-strip">
        <button type="button" className="chip" style={{ padding: "3px 7px" }} onClick={() => replay()} title="Replay burst">
          <Icon name="play" size={10} /> Play
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(1, Math.round(durationFrames))}
          step={0.5}
          value={Math.min(durationFrames, frame)}
          style={{ flex: 1 }}
          title="Scrub frame while tuning emitter controls"
          onChange={(e) => seekFrame(Number(e.target.value))}
        />
        <span className="code-pill" style={{ minWidth: 34, textAlign: "right" }}>
          f{Math.round(frame)}
        </span>
        {seedParam ? (
          <button
            type="button"
            className="icon-button"
            style={{ width: 24, height: 24 }}
            title={`Randomize ${seedParam}`}
            onClick={() => setParamOverride(docName, seedParam, Math.floor(Math.random() * 999) + 1)}
          >
            <Icon name="dice" size={12} />
          </button>
        ) : null}
      </div>

      <Group title="Emission & Shape">
        <div className="field" title="Number of particles emitted">
          <label className="static">count</label>
          <span className="field-input-wrap" style={{ gap: 8 }}>
            <input
              type="range"
              className="studio-range"
              min={1}
              max={Math.max(80, countVal + 20)}
              step={1}
              value={countVal}
              style={{ flex: 1, maxWidth: 120 }}
              onChange={(e) => previewNodeField(["count"], Number(e.target.value))}
              onPointerUp={(e) => setField("/count", Number((e.target as HTMLInputElement).value), `Set ${nodeName} count`, "count" in node)}
              onKeyUp={(e) => setField("/count", Number((e.target as HTMLInputElement).value), `Set ${nodeName} count`, "count" in node)}
            />
            <span className="code-pill">{countVal}</span>
          </span>
        </div>
        <Row label="Shape">
          <Choice
            options={[
              ["rect", "Rect"],
              ["ellipse", "Ellipse"],
            ]}
            value={String(shape.type ?? "rect")}
            onChange={(v) => setField("/shape/type", v, `Set ${nodeName} shape`, "type" in shape)}
          />
        </Row>
        {shape.type === "rect" ? (
          <ValueField
            label="cornerRadius"
            value={shape.cornerRadius ?? 0}
            onPreview={(v) => previewNodeField(["shape", "cornerRadius"], v)}
            onCommit={(v) => setField("/shape/cornerRadius", v, `Set ${nodeName} radius`, "cornerRadius" in shape)}
          />
        ) : null}
        <ValueField label="seed" value={activeNode.seed} onPreview={(v) => previewNodeField(["seed"], v)} onCommit={(v) => setField("/seed", v, `Set ${nodeName} seed`, "seed" in node)} />
        <ValueField label="life" value={activeNode.life} onPreview={(v) => previewNodeField(["life"], v)} onCommit={(v) => setField("/life", v, `Set ${nodeName} life`, "life" in node)} hint="Lifespan in seconds (number or expression)" />
      </Group>

      <Group title={`Color Palette (${Array.isArray(shape.fill) ? shape.fill.length : shape.fill ? 1 : 0})`} collapsible>
        <ColorPaletteWidget
          fill={shape.fill}
          onCommit={(nextFill, label) => setField("/shape/fill", nextFill, `${label} (${nodeName})`, "fill" in shape)}
        />
      </Group>

      {Object.keys(lets).length > 0 ? (
        <Group title="Quick Physics Controls" collapsible>
          <EmitterQuickControls
            lets={lets}
            onCommitVar={(varName, nextExpr, label) => setField(`/let/${escapePtr(varName)}`, nextExpr, `${label} (${nodeName})`, true)}
          />
        </Group>
      ) : null}

      <Group title={`Motion Formulas (${Object.keys(props).length})`} collapsible>
        <div className="expr-list">
          {Object.entries(props).map(([propName, expr]) => (
            <FormulaWidgetCard
              key={propName}
              name={propName}
              value={expr}
              lets={lets}
              params={params}
              fps={fps}
              durationFrames={durationFrames}
              showSparkline
              onCommit={(next) => setField(`/props/${escapePtr(propName)}`, next, `Edit ${nodeName}.${propName}`, true)}
            />
          ))}
        </div>
      </Group>

      <Group title={`All Variables · let (${Object.keys(lets).length})`} collapsible defaultOpen={false}>
        <div className="expr-list">
          {Object.entries(lets).map(([varName, expr]) => (
            <FormulaWidgetCard
              key={varName}
              name={varName}
              value={expr}
              lets={lets}
              params={params}
              fps={fps}
              durationFrames={durationFrames}
              showSparkline={false}
              onCommit={(next) => setField(`/let/${escapePtr(varName)}`, next, `Edit ${nodeName}.let.${varName}`, true)}
              onRemove={() => patchDoc(docName, `Remove ${varName}`, `${base}/let/${escapePtr(varName)}`, undefined, "remove")}
            />
          ))}
          <div style={{ display: "flex", gap: 5, marginTop: 4 }}>
            <input
              placeholder="New variable name…"
              value={newLetKey}
              style={{
                flex: 1,
                padding: "4px 7px",
                borderRadius: 5,
                border: "1px solid var(--s-border)",
                background: "var(--s-bg-surface)",
                fontSize: 11,
              }}
              onChange={(e) => setNewLetKey(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
            <button
              className="chip"
              disabled={!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(newLetKey.trim())}
              onClick={() => {
                const k = newLetKey.trim();
                if (!isObject(node.let)) {
                  patchDoc(docName, `Add ${k}`, `${base}/let`, { [k]: 1 }, "add");
                } else {
                  patchDoc(docName, `Add ${k}`, `${base}/let/${escapePtr(k)}`, 1, "add");
                }
                setNewLetKey("");
              }}
            >
              + Add
            </button>
          </div>
        </div>
      </Group>
    </>
  );
}

function BasicNodeInspector({ docName, nodeName, node }: { docName: string; nodeName: string; node: JsonObject }): ReactElement {
  const base = `/nodes/${escapePtr(nodeName)}`;
  const type = String(node.type ?? "node");
  const setField = (field: string, value: Json) => {
    if (value === null) patchDoc(docName, `Clear ${nodeName}.${field}`, `${base}/${escapePtr(field)}`, undefined, "remove");
    else patchDoc(docName, `Set ${nodeName}.${field}`, `${base}/${escapePtr(field)}`, value, field in node ? "replace" : "add");
  };
  return (
    <>
      <div className="title-row">
        <span className="title-icon">
          <Icon name={type === "strokes" ? "strokes" : type} size={14} />
        </span>
        <b>{nodeName}</b>
        <span className="title-badge">{type}</span>
        <button className="icon-button" style={{ width: 22, height: 22 }} title="Back to animation overview" onClick={() => select({ node: null })}>
          <Icon name="close" size={12} />
        </button>
      </div>
      {node.doc ? <div className="note">{String(node.doc)}</div> : null}
      <Group title="Geometry">
        <ValueField label="x" value={node.x ?? 0} onCommit={(v) => setField("x", v)} />
        <ValueField label="y" value={node.y ?? 0} onCommit={(v) => setField("y", v)} />
        <ValueField label="width" value={node.width} onCommit={(v) => setField("width", v)} />
        <ValueField label="height" value={node.height} onCommit={(v) => setField("height", v)} />
        {type === "rect" ? <ValueField label="cornerRadius" value={node.cornerRadius ?? 0} onCommit={(v) => setField("cornerRadius", v)} /> : null}
        {type === "strokes" ? <ValueField label="widthScale" value={node.widthScale ?? 1} onCommit={(v) => setField("widthScale", v)} /> : null}
      </Group>
      <Group title="Style">
        <Row label="Fill" onClear={"fill" in node ? () => setField("fill", null) : undefined}>
          <TokenField value={node.fill} onCommit={(v) => setField("fill", v)} />
        </Row>
        {type !== "strokes" ? (
          <>
            <Row label="Stroke" onClear={"stroke" in node ? () => setField("stroke", null) : undefined}>
              <TokenField value={node.stroke} onCommit={(v) => setField("stroke", v)} />
            </Row>
            <ValueField label="strokeWidth" value={node.strokeWidth ?? 0} onCommit={(v) => setField("strokeWidth", v)} />
          </>
        ) : null}
      </Group>
    </>
  );
}

/** Full visual inspector for 2D animations: emitters, scene nodes, params, duration, keys with curve preview, and cues. */
export function AnimationInspectorView({ document }: { document: WorkspaceDocument }): ReactElement {
  const { selection } = useStudio();
  const nodes = isObject(document.raw.nodes) ? (document.raw.nodes as Record<string, JsonObject>) : {};
  const targets = isObject(document.raw.targets) ? (document.raw.targets as Record<string, JsonObject>) : {};
  const params = isObject(document.raw.params) ? (document.raw.params as Record<string, JsonObject>) : {};
  const timelines = isObject(document.raw.timelines) ? (document.raw.timelines as Record<string, JsonObject>) : {};
  const name = selection.timeline ?? Object.keys(timelines)[0] ?? "main";
  const timeline = timelines[name];
  const fps = Number(document.raw.fps ?? 60);

  const { doc } = checkDocument(document.raw);
  const prepared = doc && timeline ? tryPrepareTimeline(doc, name).timeline : undefined;
  const resolvedDuration = prepared?.duration ?? (typeof timeline?.duration === "number" ? timeline.duration : 60);

  // If a scene node is selected, inspect it directly!
  if (selection.node && nodes[selection.node]) {
    const node = nodes[selection.node]!;
    if (node.type === "emitter") {
      return <EmitterInspector document={document} nodeName={selection.node} node={node} durationFrames={resolvedDuration} />;
    }
    return <BasicNodeInspector docName={document.name} nodeName={selection.node} node={node} />;
  }

  if (selection.node && targets[selection.node]) {
    const target = targets[selection.node]!;
    const tracks = Array.isArray(timeline?.tracks) ? (timeline!.tracks as JsonObject[]) : [];
    const matching = tracks.map((t, i) => ({ t, i })).filter(({ t }) => t.target === selection.node);
    return (
      <>
        <div className="title-row">
          <span className="title-icon">
            <Icon name="target" size={14} />
          </span>
          <b>{selection.node}</b>
          <span className="title-badge">host target</span>
          <button className="icon-button" style={{ width: 22, height: 22 }} onClick={() => select({ node: null })}>
            <Icon name="close" size={12} />
          </button>
        </div>
        <div className="note">{String(target.doc ?? "Host element bound at runtime.")}</div>
        <Group
          title={`Tracks on ${selection.node} (${matching.length})`}
          action="+ Track"
          onAction={() => openPalette("track.add", { doc: document.name, timeline: name, target: selection.node })}
        >
          {matching.map(({ t, i }) => (
            <div key={i} className="row" onClick={() => select({ node: null, track: i, key: 0 })}>
              <Icon name="timeline" size={13} />
              <span className="row-name">{String(t.prop)}</span>
              <span className="meta">{(t.keys as Json[]).length} keys</span>
            </div>
          ))}
          {matching.length === 0 ? <div className="note">No tracks targeting this host element yet.</div> : null}
        </Group>
      </>
    );
  }

  const durationSummary = `${Math.round(resolvedDuration * 10) / 10}f · ${(resolvedDuration / fps).toFixed(2)}s`;
  const base = { doc: document.name, timeline: name };
  const tracks = (timeline?.tracks ?? []) as JsonObject[];
  const track = selection.track !== null ? tracks[selection.track] : undefined;
  const key = track && selection.key !== null ? (track.keys as Json[][])[selection.key] : undefined;
  const cue = selection.cue !== null ? ((timeline?.cues ?? []) as JsonObject[])[selection.cue] : undefined;

  return (
    <>
      <div className="title-row">
        <span className="title-icon">
          <Icon name="animations" size={14} />
        </span>
        <b>{document.name}</b>
        <span className="title-badge">animation</span>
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

      {key && track ? (
        <Group
          title={`Keyframe · ${String(track.target)}.${String(track.prop)}`}
          action="Delete"
          onAction={() => void run("key.delete", { ...base, track: selection.track!, key: selection.key! }).then(() => select({ key: null }))}
        >
          <ValueField
            label="at (frame)"
            value={key[0]}
            onPreview={(val) => {
              if (val === undefined) return update({ draft: null });
              const cloned = structuredClone(document.raw) as JsonObject;
              const tr = ((cloned.timelines as Record<string, JsonObject>)[name]!.tracks as JsonObject[])[selection.track!]!;
              const nextKeys = (tr.keys as Json[][]).map((k) => [...k]);
              nextKeys[selection.key!]![0] = val;
              tr.keys = nextKeys;
              update({ draft: { doc: document.name, raw: cloned } });
            }}
            onCommit={(value) =>
              void run("key.move", { ...base, track: selection.track!, key: selection.key!, at: value }).then((outcome) => {
                if (outcome) select({ key: outcome.result as number });
                else update({ draft: null });
              })
            }
          />
          <ValueField
            label="value"
            value={key[1]}
            onPreview={(val) => {
              if (val === undefined) return update({ draft: null });
              const cloned = structuredClone(document.raw) as JsonObject;
              const tr = ((cloned.timelines as Record<string, JsonObject>)[name]!.tracks as JsonObject[])[selection.track!]!;
              const nextKeys = (tr.keys as Json[][]).map((k) => [...k]);
              nextKeys[selection.key!]![1] = val;
              tr.keys = nextKeys;
              update({ draft: { doc: document.name, raw: cloned } });
            }}
            onCommit={(value) =>
              void run("key.setValue", { ...base, track: selection.track!, key: selection.key!, value }).then((ok) => {
                if (!ok) update({ draft: null });
              })
            }
          />
          <EasingPicker
            value={String(key[2] ?? "")}
            onCommit={(easing) => void run("key.setEase", { ...base, track: selection.track!, key: selection.key!, easing })}
          />
        </Group>
      ) : null}

      {cue ? (
        <Group
          title="Cue Event"
          action="Delete"
          onAction={() => void run("cue.delete", { ...base, cue: selection.cue! }).then(() => select({ cue: null }))}
        >
          <div className="field">
            <label className="static">emit</label>
            <span className="code-pill">{String(cue.emit)}</span>
          </div>
          <ValueField label="at (frame)" value={cue.at} onCommit={(value) => void run("cue.move", { ...base, cue: selection.cue!, at: value })} />
          {cue.value !== undefined ? (
            <div className="field">
              <label className="static">value</label>
              <span className="code-pill">{formatValue(cue.value)}</span>
            </div>
          ) : null}
        </Group>
      ) : null}

      {timeline ? (
        <Group title={`Timeline · ${name}`}>
          <ValueField
            label="duration"
            value={timeline.duration}
            evaluated={durationSummary}
            onCommit={(value) => void run("timeline.setDuration", { ...base, duration: value })}
            hint="Frames, or an expression like 0.85 * fps"
          />
          <div className="field">
            <label className="static">fps</label>
            <span className="field-input-wrap">
              <Choice
                options={[
                  ["30", "30"],
                  ["49", "49"],
                  ["60", "60"],
                  ["120", "120"],
                ]}
                value={String(fps)}
                onChange={(v) => patchDoc(document.name, "Set FPS", "/fps", Number(v))}
              />
            </span>
          </div>
          <div className="field">
            <label className="static">reduceMotion</label>
            <span className="field-input-wrap">
              <Choice
                options={[
                  ["skip", "Skip"],
                  ["skipToEnd", "End"],
                  ["none", "Play"],
                ]}
                value={String(document.raw.reduceMotion ?? "none")}
                onChange={(v) =>
                  patchDoc(
                    document.name,
                    "Set reduceMotion",
                    "/reduceMotion",
                    v === "none" ? undefined : v,
                    v === "none" ? ("reduceMotion" in document.raw ? "remove" : "add") : "reduceMotion" in document.raw ? "replace" : "add",
                  )
                }
              />
            </span>
          </div>
        </Group>
      ) : null}

      {Object.keys(nodes).length > 0 ? (
        <Group title={`Scene Nodes (${Object.keys(nodes).length})`}>
          {Object.entries(nodes).map(([nodeName, node]) => {
            const type = String(node.type ?? "node");
            const meta = type === "emitter" ? `${String(node.count ?? 0)} pcs` : type;
            return (
              <div
                key={nodeName}
                className="row"
                style={{ background: "var(--s-bg-subtle)", border: "1px solid var(--s-border-subtle)" }}
                onClick={() => select({ node: nodeName, track: null, key: null, cue: null })}
              >
                <Icon name={type === "emitter" ? "emitter" : type === "strokes" ? "strokes" : type} size={13} />
                <span className="row-name">{nodeName}</span>
                <span className={`meta${type === "emitter" ? " badge-emitter" : ""}`}>{meta}</span>
              </div>
            );
          })}
          <div className="note">Click any emitter or shape node to edit particle counts, colors, physics, and motion curves.</div>
        </Group>
      ) : null}

      {Object.keys(params).length > 0 ? (
        <Group title={`Parameters (${Object.keys(params).length})`} collapsible>
          {Object.entries(params).map(([paramName, spec]) => (
            <ValueField
              key={paramName}
              label={paramName}
              value={spec.default}
              hint={String(spec.doc ?? "Default value passed by host")}
              onCommit={(v) => {
                if (typeof v !== "number") return toast("Param default must be a number", "error");
                patchDoc(document.name, `Set param ${paramName}`, `/params/${escapePtr(paramName)}/default`, v);
              }}
            />
          ))}
        </Group>
      ) : null}
    </>
  );
}
