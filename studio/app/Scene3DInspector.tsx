import { useEffect, useState, type ReactElement } from "react";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { Group, ValueField, tokenSwatch } from "./fields.js";
import { Icon } from "./icons.js";
import { SceneMaterialInspector } from "./MaterialsStudio.js";
import { askAgent, openMenu, openPalette, run, select, update, useStudio } from "./store.js";

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function findNode(nodes: Json[], name: string): JsonObject | null {
  for (const entry of nodes) {
    if (!isObject(entry)) continue;
    if (entry.name === name) return entry;
    if (Array.isArray(entry.children)) {
      const hit = findNode(entry.children, name);
      if (hit) return hit;
    }
  }
  return null;
}

function flattenNodes(nodes: Json[], depth = 0): Array<{ node: JsonObject; depth: number }> {
  const out: Array<{ node: JsonObject; depth: number }> = [];
  for (const entry of nodes) {
    if (!isObject(entry)) continue;
    out.push({ node: entry, depth });
    if (Array.isArray(entry.children)) out.push(...flattenNodes(entry.children, depth + 1));
  }
  return out;
}

function PoseSliderRow({
  label,
  value,
  min,
  max,
  step,
  suffix = "",
  onPreview,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onPreview: (v: number) => void;
  onCommit: (v: number) => void;
}): ReactElement {
  return (
    <div className="field" style={{ gap: 8 }}>
      <label className="static" style={{ minWidth: 56 }}>
        {label}
      </label>
      <input
        type="range"
        className="studio-range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ flex: 1 }}
        onChange={(e) => onPreview(Number(e.target.value))}
        onPointerUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
      />
      <span className="code-pill" style={{ minWidth: 46, textAlign: "right" }}>
        {value.toFixed(suffix === "°" ? 0 : 2)}
        {suffix}
      </span>
    </div>
  );
}

/** Right-panel inspector for declarative `scene3d` documents, with live per-state pose sliders, materials, camera & shadow controls. */
export function Scene3DInspector({ document }: { document: WorkspaceDocument }): ReactElement {
  const { selection, draft, scene3dStage, theme } = useStudio();
  // The scene material open in the material editor, which takes over this panel until Back.
  const [editingMaterial, setEditingMaterial] = useState<string | null>(null);
  useEffect(() => setEditingMaterial(null), [document.name, selection.part]);
  const raw = draft?.doc === document.name ? draft.raw : document.raw;
  const scene = raw.scene3d as JsonObject;
  const nodes = Array.isArray(scene.nodes) ? scene.nodes : [];
  const flatNodes = flattenNodes(nodes);
  const selectedNode = selection.part ? findNode(nodes, selection.part) : null;
  const materials = isObject(scene.materials) ? (scene.materials as Record<string, JsonObject>) : {};
  const states = isObject(scene.states) ? (scene.states as Record<string, JsonObject>) : {};
  const stateNames = Object.keys(states);
  const initialState = typeof scene.initialState === "string" ? scene.initialState : (stateNames[0] ?? "");
  const activeState = selection.state && states[selection.state] ? selection.state : initialState;
  const transitions = Array.isArray(scene.transitions) ? (scene.transitions as JsonObject[]) : [];
  const camera = isObject(scene.camera) ? scene.camera : {};
  const shadow = isObject(scene.shadow) ? scene.shadow : null;
  const constraints = Array.isArray(scene.constraints) ? (scene.constraints as JsonObject[]) : [];
  const actions = isObject(scene.actions) ? (scene.actions as Record<string, JsonObject>) : {};

  if (editingMaterial && theme && isObject(materials[editingMaterial])) {
    const usedBy = flatNodes
      .filter(({ node }) => Array.isArray(node.materials) && node.materials.includes(editingMaterial))
      .map(({ node }) => String(node.name));
    return (
      <SceneMaterialInspector
        theme={theme}
        docName={document.name}
        name={editingMaterial}
        entry={materials[editingMaterial]!}
        usedBy={usedBy}
        onBack={() => setEditingMaterial(null)}
        onSelectNode={(node) => select({ part: node })}
      />
    );
  }
  /** Opens the material editor, or the command form when there is no theme to preview with. */
  const editMaterial = (name: string, mat: JsonObject) => {
    if (theme) setEditingMaterial(name);
    else openPalette("scene3d.setMaterial", { doc: document.name, name, color: mat.color ?? "#ffffff", roughness: mat.roughness ?? 0.5 });
  };

  const getStateChannel = (nodeName: string, channel: string, fallback = 0): number => {
    const st = states[activeState];
    const stNodes = st && isObject(st.nodes) ? (st.nodes as Record<string, JsonObject>) : undefined;
    const ov = stNodes?.[nodeName];
    if (ov && typeof ov[channel] === "number") return ov[channel] as number;
    const node = findNode(nodes, nodeName);
    if (node) {
      if (channel.startsWith("translate") && Array.isArray(node.position)) {
        const idx = channel === "translateX" ? 0 : channel === "translateY" ? 1 : 2;
        if (typeof node.position[idx] === "number") return node.position[idx] as number;
      }
      if (channel.startsWith("rotate") && Array.isArray(node.rotation)) {
        const idx = channel === "rotateX" ? 0 : channel === "rotateY" ? 1 : 2;
        if (typeof node.rotation[idx] === "number") return node.rotation[idx] as number;
      }
      if ((channel === "peel" || channel === "arch" || channel === "curl" || channel === "cornerCurl") && typeof node[channel] === "number") {
        return node[channel] as number;
      }
    }
    return fallback;
  };

  const previewStateChannel = (nodeName: string, channel: string, val: number) => {
    const cloned = structuredClone(raw) as JsonObject;
    const sc = cloned.scene3d as JsonObject;
    const sts = isObject(sc.states) ? (sc.states as JsonObject) : (sc.states = {});
    const st = isObject(sts[activeState]) ? (sts[activeState] as JsonObject) : (sts[activeState] = {});
    const stNodes = isObject(st.nodes) ? (st.nodes as JsonObject) : (st.nodes = {});
    const ov = isObject(stNodes[nodeName]) ? (stNodes[nodeName] as JsonObject) : (stNodes[nodeName] = {});
    ov[channel] = Number(val.toFixed(4));
    update({ draft: { doc: document.name, raw: cloned } });
  };

  const commitStateChannel = (nodeName: string, channel: string, val: number) => {
    update({ draft: null });
    void run("scene3d.setState", {
      doc: document.name,
      state: activeState,
      nodes: { [nodeName]: { [channel]: Number(val.toFixed(4)) } },
    });
  };

  return (
    <>
      <div className="title-row">
        <span className="title-icon agent">
          <Icon name="cube" size={14} />
        </span>
        <b>{document.name}</b>
        <span className="title-badge">3D Scene</span>
        <button className="icon-button" style={{ width: 22, height: 22 }} title="Ask agent about this 3D scene" onClick={() => askAgent(`In 3D scene ${document.name}, `)}>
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

      {selectedNode && activeState ? (
        <Group
          title={`Pose · ${activeState} · ${String(selectedNode.name)}`}
          action="Reset"
          onAction={() =>
            void run("scene3d.setState", {
              doc: document.name,
              state: activeState,
              nodes: { [String(selectedNode.name)]: null },
            })
          }
          collapsible
        >
          <PoseSliderRow
            label="Rotate X"
            value={getStateChannel(String(selectedNode.name), "rotateX", 0) * RAD_TO_DEG}
            min={-180}
            max={180}
            step={1}
            suffix="°"
            onPreview={(deg) => previewStateChannel(String(selectedNode.name), "rotateX", deg * DEG_TO_RAD)}
            onCommit={(deg) => commitStateChannel(String(selectedNode.name), "rotateX", deg * DEG_TO_RAD)}
          />
          <PoseSliderRow
            label="Rotate Y"
            value={getStateChannel(String(selectedNode.name), "rotateY", 0) * RAD_TO_DEG}
            min={-180}
            max={180}
            step={1}
            suffix="°"
            onPreview={(deg) => previewStateChannel(String(selectedNode.name), "rotateY", deg * DEG_TO_RAD)}
            onCommit={(deg) => commitStateChannel(String(selectedNode.name), "rotateY", deg * DEG_TO_RAD)}
          />
          <PoseSliderRow
            label="Rotate Z"
            value={getStateChannel(String(selectedNode.name), "rotateZ", 0) * RAD_TO_DEG}
            min={-180}
            max={180}
            step={1}
            suffix="°"
            onPreview={(deg) => previewStateChannel(String(selectedNode.name), "rotateZ", deg * DEG_TO_RAD)}
            onCommit={(deg) => commitStateChannel(String(selectedNode.name), "rotateZ", deg * DEG_TO_RAD)}
          />
          <PoseSliderRow
            label="Move X"
            value={getStateChannel(String(selectedNode.name), "translateX", 0)}
            min={-3}
            max={3}
            step={0.02}
            onPreview={(v) => previewStateChannel(String(selectedNode.name), "translateX", v)}
            onCommit={(v) => commitStateChannel(String(selectedNode.name), "translateX", v)}
          />
          <PoseSliderRow
            label="Move Y"
            value={getStateChannel(String(selectedNode.name), "translateY", 0)}
            min={-3}
            max={3}
            step={0.02}
            onPreview={(v) => previewStateChannel(String(selectedNode.name), "translateY", v)}
            onCommit={(v) => commitStateChannel(String(selectedNode.name), "translateY", v)}
          />
          <PoseSliderRow
            label="Move Z"
            value={getStateChannel(String(selectedNode.name), "translateZ", 0)}
            min={-3}
            max={3}
            step={0.02}
            onPreview={(v) => previewStateChannel(String(selectedNode.name), "translateZ", v)}
            onCommit={(v) => commitStateChannel(String(selectedNode.name), "translateZ", v)}
          />
          {selectedNode.type === "peelingSheet" ? (
            <>
              <PoseSliderRow
                label="Peel"
                value={getStateChannel(String(selectedNode.name), "peel", 0)}
                min={0}
                max={1}
                step={0.01}
                onPreview={(v) => previewStateChannel(String(selectedNode.name), "peel", v)}
                onCommit={(v) => commitStateChannel(String(selectedNode.name), "peel", v)}
              />
              <PoseSliderRow
                label="Arch"
                value={getStateChannel(String(selectedNode.name), "arch", 0)}
                min={-0.4}
                max={0.4}
                step={0.01}
                onPreview={(v) => previewStateChannel(String(selectedNode.name), "arch", v)}
                onCommit={(v) => commitStateChannel(String(selectedNode.name), "arch", v)}
              />
              <PoseSliderRow
                label="Curl"
                value={getStateChannel(String(selectedNode.name), "curl", 0) * RAD_TO_DEG}
                min={-120}
                max={120}
                step={1}
                suffix="°"
                onPreview={(deg) => previewStateChannel(String(selectedNode.name), "curl", deg * DEG_TO_RAD)}
                onCommit={(deg) => commitStateChannel(String(selectedNode.name), "curl", deg * DEG_TO_RAD)}
              />
              <PoseSliderRow
                label="Corner"
                value={getStateChannel(String(selectedNode.name), "cornerCurl", 0) * RAD_TO_DEG}
                min={-120}
                max={120}
                step={1}
                suffix="°"
                onPreview={(deg) => previewStateChannel(String(selectedNode.name), "cornerCurl", deg * DEG_TO_RAD)}
                onCommit={(deg) => commitStateChannel(String(selectedNode.name), "cornerCurl", deg * DEG_TO_RAD)}
              />
            </>
          ) : null}
        </Group>
      ) : null}

      {selectedNode ? (
        <Group
          title={`Geometry · ${String(selectedNode.name)}`}
          action="×"
          onAction={() => select({ part: null })}
          collapsible
        >
          {selectedNode.type === "box" || selectedNode.type === "roundedBoard" || selectedNode.type === "plane" || selectedNode.type === "peelingSheet" ? (
            <>
              <ValueField label="width" value={selectedNode.width ?? 1} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), width: value })} />
              <ValueField label="height" value={selectedNode.height ?? 1} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), height: value })} />
            </>
          ) : null}
          {selectedNode.type === "box" || selectedNode.type === "roundedBoard" || selectedNode.type === "extrude" ? (
            <ValueField label="depth" value={selectedNode.depth ?? 0.1} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), depth: value })} />
          ) : null}
          {selectedNode.type === "box" || selectedNode.type === "roundedBoard" || selectedNode.type === "cylinder" || selectedNode.type === "extrude" ? (
            <ValueField label="chamfer" value={selectedNode.chamferRadius ?? 0} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), chamferRadius: value })} />
          ) : null}
          {selectedNode.type === "cylinder" || selectedNode.type === "sphere" || selectedNode.type === "torus" ? (
            <ValueField label="radius" value={selectedNode.radius ?? 0.5} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), radius: value })} />
          ) : null}
          {selectedNode.type === "torus" || selectedNode.type === "tube" ? (
            <>
              <ValueField label="tubeRadius" value={selectedNode.tubeRadius ?? (selectedNode.type === "tube" ? 0.06 : 0.12)} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), tubeRadius: value })} />
              <ValueField label="tubeSegs" value={selectedNode.tubeSegments ?? (selectedNode.type === "tube" ? 20 : 28)} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), tubeSegments: Number(value) })} />
            </>
          ) : null}
          {selectedNode.type === "joint" ? (
            <ValueField label="length" value={selectedNode.length ?? 0} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), length: value })} />
          ) : null}
          {selectedNode.type === "sparkle" ? (
            <>
              <ValueField label="size" value={selectedNode.size ?? 0.16} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), size: value })} />
              <ValueField label="speed" value={selectedNode.speed ?? 1.4} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), speed: value })} />
            </>
          ) : null}
          {selectedNode.type === "cylinder" ? (
            <ValueField label="height" value={selectedNode.height ?? 0.2} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), height: value })} />
          ) : null}
          {selectedNode.type === "cylinder" || selectedNode.type === "sphere" || selectedNode.type === "torus" || selectedNode.type === "lathe" || selectedNode.type === "tube" ? (
            <ValueField label="segments" value={selectedNode.segments ?? (selectedNode.type === "sphere" || selectedNode.type === "tube" ? 48 : selectedNode.type === "cylinder" ? 72 : 64)} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), segments: Number(value) })} />
          ) : null}
          {selectedNode.type === "cylinder" || selectedNode.type === "sphere" || selectedNode.type === "torus" || selectedNode.type === "lathe" || selectedNode.type === "extrude" || selectedNode.type === "tube" || selectedNode.type === "mesh" ? (
            <ValueField
              label="flatShading"
              value={Boolean(selectedNode.flatShading ?? (selectedNode.type === "mesh"))}
              onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), flatShading: Boolean(value) })}
            />
          ) : null}
          {selectedNode.type === "peelingSheet" ? (
            <>
              <ValueField label="cols" value={selectedNode.cols ?? 22} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), cols: Number(value) })} />
              <ValueField label="rows" value={selectedNode.rows ?? 14} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), rows: Number(value) })} />
              <ValueField label="maxAngle" value={selectedNode.maxAngle ?? "140deg"} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), maxAngle: value })} />
              <ValueField label="curlBoost" value={selectedNode.curlBoost ?? 0.58} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), curlBoost: value })} />
            </>
          ) : null}
          <ValueField label="position" value={selectedNode.position ?? [0, 0, 0]} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), position: value })} />
          <ValueField label="rotation" value={selectedNode.rotation ?? [0, 0, 0]} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), rotation: value })} />
          <ValueField label="materials" value={selectedNode.materials ?? []} onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), materials: value })} />
          <ValueField
            label="blendTrack"
            value={selectedNode.blendTrack ?? "x-pose"}
            onCommit={(value) => void run("scene3d.setNode", { doc: document.name, name: String(selectedNode.name), blendTrack: value === "x-pose" || value === "" ? null : String(value) })}
          />
        </Group>
      ) : null}

      <Group title={`States (${stateNames.length})`} action="+ State" onAction={() => openPalette("scene3d.setState", { doc: document.name })} collapsible>
        {Object.entries(states).map(([name, st]) => (
          <div
            key={name}
            className={`row${activeState === name ? " on" : ""}`}
            onClick={() => {
              select({ state: name });
              update({ scene3dStage: { ...scene3dStage, mode: "pose" } });
            }}
            onContextMenu={(event) =>
              openMenu(event, [
                { label: "Set as initial", run: () => void run("scene3d.setState", { doc: document.name, state: name, setInitial: true }) },
                { label: "Delete state", danger: true, run: () => void run("scene3d.removeState", { doc: document.name, state: name }) },
              ])
            }
          >
            <Icon name="state" size={13} />
            <span className="row-name">
              {name}
              {scene.initialState === name ? " ★" : ""}
            </span>
            <span className="meta">{isObject(st.nodes) ? `${Object.keys(st.nodes).length} ov` : "base"}</span>
          </div>
        ))}
      </Group>

      <Group
        title={`Transitions (${transitions.length})`}
        action="+ Add"
        onAction={() => openPalette("scene3d.setTransition", { doc: document.name, from: stateNames[0] ?? "*", to: stateNames[1] ?? "*", timeline: "stateTransition" })}
        collapsible
      >
        {transitions.map((tr, idx) => {
          const from = String(tr.from ?? "*");
          const to = String(tr.to ?? "*");
          const previewFrom = from === "*" ? (stateNames[0] ?? "") : from;
          const previewTo = to === "*" ? (stateNames[1] ?? stateNames[0] ?? "") : to;
          return (
            <div
              key={idx}
              className="row"
              title="Click to scrub this transition on the 3D stage"
              onClick={() => {
                select({ timeline: String(tr.timeline) });
                update({ frame: 0, playing: false, scene3dStage: { ...scene3dStage, mode: "transition", fromState: previewFrom, toState: previewTo } });
              }}
            >
              <Icon name="timeline" size={13} />
              <span className="row-name">
                {from} → {to}
              </span>
              <span className="meta">{String(tr.timeline)} ▸</span>
            </div>
          );
        })}
      </Group>

      <Group title={`Materials (${Object.keys(materials).length})`} action="+ Material" onAction={() => openPalette("scene3d.setMaterial", { doc: document.name, color: "#6366f1", roughness: 0.45 })} collapsible>
        {Object.entries(materials).map(([name, mat]) => {
          const swatch = tokenSwatch(mat.color) ?? (typeof mat.color === "string" && mat.color.startsWith("#") ? mat.color : "#94a3b8");
          return (
            <div
              key={name}
              className="row"
              onClick={() => editMaterial(name, mat)}
              onContextMenu={(event) =>
                openMenu(event, [
                  { label: "Edit material…", run: () => editMaterial(name, mat) },
                  { label: "Remove material", danger: true, run: () => void run("scene3d.removeMaterial", { doc: document.name, name }) },
                ])
              }
            >
              <span className="swatch">
                <span className="swatch-fill" style={{ background: swatch }} />
              </span>
              <span className="row-name">{name}</span>
              <span className="meta">r={String(mat.roughness ?? 0.5)}</span>
            </div>
          );
        })}
      </Group>

      <Group title="Lighting Environment" collapsible defaultOpen={false}>
        <div className="field">
          <label className="static">preset</label>
          <select
            value={typeof scene.environment === "string" ? scene.environment : "studio"}
            onChange={(e) => void run("scene3d.setEnvironment", { doc: document.name, environment: e.target.value })}
          >
            <option value="studio">Studio</option>
            <option value="warmJewelry">Warm Jewelry</option>
            <option value="dramaticDark">Dramatic Dark</option>
            <option value="softPastel">Soft Pastel</option>
          </select>
        </div>
        <div className="field">
          <label className="static">tone map</label>
          <select
            value={typeof scene.toneMapping === "string" ? scene.toneMapping : "default"}
            onChange={(e) => void run("scene3d.setToneMapping", { doc: document.name, toneMapping: e.target.value })}
          >
            <option value="default">Default (PBR Neutral)</option>
            <option value="pbrNeutral">PBR Neutral (brand-exact)</option>
            <option value="agx">AgX (filmic)</option>
            <option value="aces2">ACES 2.0</option>
            <option value="none">None (clip)</option>
          </select>
        </div>
        <div className="field">
          <label className="static">dither</label>
          <input
            type="checkbox"
            checked={scene.dither !== false}
            onChange={(e) => void run("scene3d.setToneMapping", { doc: document.name, dither: e.target.checked })}
          />
        </div>
        <ValueField
          label="EDR max"
          value={typeof scene.edrHeadroomMax === "number" ? scene.edrHeadroomMax : 1}
          onCommit={(value) => void run("scene3d.setToneMapping", { doc: document.name, edrHeadroomMax: value })}
        />
      </Group>

      <Group title="Camera" collapsible defaultOpen={false}>
        <ValueField label="fov" value={camera.fov ?? 36} onCommit={(value) => void run("scene3d.setCamera", { doc: document.name, fov: value })} />
        <ValueField label="position" value={camera.position ?? [0, 0, 5]} onCommit={(value) => void run("scene3d.setCamera", { doc: document.name, position: value })} />
        <ValueField label="lookAt" value={camera.lookAt ?? [0, 0, 0]} onCommit={(value) => void run("scene3d.setCamera", { doc: document.name, lookAt: value })} />
      </Group>

      <Group
        title="Contact Shadow"
        action={shadow?.enabled ? "Disable" : "Enable"}
        onAction={() => void run("scene3d.setShadow", { doc: document.name, enabled: !shadow?.enabled })}
        collapsible
        defaultOpen={false}
      >
        {shadow ? (
          <>
            <ValueField label="opacity" value={shadow.opacity ?? 0.28} onCommit={(value) => void run("scene3d.setShadow", { doc: document.name, opacity: Number(value) })} />
            <ValueField label="radius" value={shadow.radius ?? 1.2} onCommit={(value) => void run("scene3d.setShadow", { doc: document.name, radius: Number(value) })} />
            <ValueField label="offsetY" value={shadow.offsetY ?? -1.1} onCommit={(value) => void run("scene3d.setShadow", { doc: document.name, offsetY: Number(value) })} />
          </>
        ) : (
          <div className="note">Click Enable to add a soft lift-reactive contact shadow.</div>
        )}
      </Group>

      {flatNodes.length > 0 && !selectedNode ? (
        <Group title={`3D Nodes (${flatNodes.length})`} action="+ Node" onAction={() => openPalette("scene3d.addNode", { doc: document.name, type: "box" })} collapsible defaultOpen={false}>
          {flatNodes.map(({ node, depth }) => {
            const name = String(node.name);
            return (
              <div
                key={name}
                className="row"
                style={{ paddingLeft: 8 + depth * 12 }}
                onClick={() => select({ part: name })}
                onContextMenu={(event) =>
                  openMenu(event, [
                    { label: "Add child node…", run: () => openPalette("scene3d.addNode", { doc: document.name, parent: name, type: "box" }) },
                    { label: "Delete node", danger: true, run: () => void run("scene3d.removeNode", { doc: document.name, name }).then(() => selection.part === name && select({ part: null })) },
                  ])
                }
              >
                <Icon name="cube" size={13} />
                <span className="row-name">{name}</span>
                <span className="meta">{String(node.type)}</span>
              </div>
            );
          })}
        </Group>
      ) : null}

      {constraints.length > 0 || Object.keys(actions).length > 0 ? (
        <Group title="Constraints & Actions" collapsible defaultOpen={false}>
          {constraints.map((c, idx) => (
            <div key={`c-${idx}`} className="field">
              <label className="static">
                [{idx}] {String(c.type)}
              </label>
              <span className="code-pill">{String(c.node ?? c.sourceNode ?? "")}</span>
            </div>
          ))}
          {Object.entries(actions).map(([name, a]) => (
            <div
              key={`a-${name}`}
              className="row"
              title="Click to scrub this action on the 3D stage"
              onClick={() => {
                select({ timeline: String(a.timeline) });
                update({ frame: 0, playing: false, scene3dStage: { ...scene3dStage, mode: "action", action: name } });
              }}
            >
              <Icon name="play" size={12} />
              <span className="row-name">{name}</span>
              <span className="meta">{String(a.timeline)}</span>
            </div>
          ))}
        </Group>
      ) : null}
    </>
  );
}
