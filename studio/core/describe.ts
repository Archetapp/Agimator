import { isObject, type Json, type JsonObject } from "./json.js";
import type { WorkspaceDocument } from "./workspace.js";

function show(value: Json | undefined): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function partLines(parts: Json | undefined, depth: number, lines: string[]): void {
  if (!isObject(parts)) return;
  for (const [name, part] of Object.entries(parts)) {
    if (!isObject(part)) continue;
    const fields = Object.entries(part).filter(([key]) => key !== "type" && key !== "children" && key !== "doc").map(([key, value]) => `${key} ${show(value)}`);
    lines.push(`${"  ".repeat(depth)}- ${name} (${String(part.type)})${fields.length ? `: ${fields.join(", ")}` : ""}`);
    partLines(part.children, depth + 1, lines);
  }
}

function describeComponent(component: JsonObject, lines: string[]): void {
  const props = isObject(component.props) ? Object.entries(component.props) : [];
  lines.push("", "Props:");
  if (props.length === 0) lines.push("- none");
  for (const [name, prop] of props) {
    if (!isObject(prop)) continue;
    lines.push(`- ${name}: ${String(prop.type)}${prop.values ? ` (${(prop.values as string[]).join(", ")})` : ""}${prop.default !== undefined ? `, default ${show(prop.default)}` : ""}`);
  }
  lines.push("", `Size: width ${show(component.width ?? "hug")}, height ${show(component.height ?? "hug")}`, "", "Parts (later siblings draw above earlier ones):");
  partLines(component.parts, 0, lines);
  lines.push("", "States (overrides on top of the base look):");
  for (const [name, overrides] of Object.entries(isObject(component.states) ? component.states : {})) {
    const entries = isObject(overrides) ? Object.entries(overrides) : [];
    lines.push(`- ${name}: ${entries.length ? entries.map(([key, value]) => `${key} ${show(value)}`).join(", ") : "no overrides"}`);
  }
  if (isObject(component.variants)) {
    lines.push("", "Variants (by prop value):");
    for (const [prop, byValue] of Object.entries(component.variants)) {
      for (const [value, entry] of Object.entries(isObject(byValue) ? byValue : {})) {
        const entries = isObject(entry) ? Object.entries(entry).filter(([key]) => key !== "states") : [];
        lines.push(`- ${prop} = ${value}: ${entries.map(([key, override]) => `${key} ${show(override)}`).join(", ") || "state overrides only"}`);
      }
    }
  }
  lines.push("", "Machine (first match wins; inputs are pressed, hovered, focused):");
  for (const rule of Array.isArray(component.machine) ? component.machine : []) {
    if (!isObject(rule)) continue;
    const when = isObject(rule.when) ? Object.entries(rule.when).map(([key, value]) => `${key} ${show(value)}`).join(" and ") : "otherwise";
    lines.push(`- ${when} → ${String(rule.state)}`);
  }
  const transitions = Array.isArray(component.transitions) ? component.transitions : [];
  lines.push("", "Transitions:");
  if (transitions.length === 0) lines.push("- none (state changes are instant)");
  transitions.forEach((entry, index) => {
    if (isObject(entry)) lines.push(`- [${index}] ${String(entry.from ?? "any")} → ${String(entry.to ?? "any")}: ${show(entry.duration)} frames, ${String(entry.easing ?? "linear")}`);
  });
  describeComponentTimelines(component, lines);
  const triggers = Array.isArray(component.triggers) ? component.triggers : [];
  if (triggers.length > 0) {
    lines.push("", "Triggers (declarative event → timeline rules; first match wins):");
    triggers.forEach((entry, index) => {
      if (!isObject(entry)) return;
      const when = isObject(entry.when) ? ` when ${Object.entries(entry.when).map(([k, v]) => `${k}=${show(v)}`).join(" and ")}` : "";
      const space = entry.space === "part" ? " [part space]" : "";
      const params = isObject(entry.params) ? ` (${Object.entries(entry.params).map(([k, v]) => `${k}=${show(v)}`).join(", ")})` : "";
      const blend = [
        entry.blendIn !== undefined ? `blendIn ${show(entry.blendIn)}` : "",
        entry.blendOut !== undefined ? `blendOut ${show(entry.blendOut)}` : "",
        entry.then !== undefined ? `then ${String(entry.then)}` : "",
      ].filter(Boolean);
      const blendStr = blend.length > 0 ? ` [${blend.join(", ")}]` : "";
      lines.push(`- [${index}] on ${String(entry.on)}${when} → play ${String(entry.play)}${space}${params}${blendStr}`);
    });
  }
  const bindings = Array.isArray(component.bindings) ? component.bindings : [];
  if (bindings.length > 0) {
    lines.push("", "Bindings (continuous reactive expressions over pointerX/pointerY, inputs, and props):");
    bindings.forEach((entry, index) => {
      if (!isObject(entry)) return;
      const when = isObject(entry.when) ? ` when ${Object.entries(entry.when).map(([k, v]) => `${k}=${show(v)}`).join(" and ")}` : "";
      const spring = entry.spring !== undefined ? ` spring ${show(entry.spring)}` : "";
      lines.push(`- [${index}] ${String(entry.part)}.${String(entry.field)} = ${show(entry.expr)}${when}${spring}`);
    });
  }
  if (isObject(component.events)) lines.push("", `Events: ${Object.keys(component.events).join(", ")}`);
}

function keyList(keys: Json | undefined): string {
  return (Array.isArray(keys) ? keys : []).map((key) => (Array.isArray(key) ? `${show(key[0])}→${show(key[1])}${key[2] ? ` (${String(key[2])})` : ""}` : "?")).join(", ");
}

/** The component's own timelines: what the host plays on it by name, the tracks on its parts, and the cues it fires. */
function describeComponentTimelines(component: JsonObject, lines: string[]): void {
  const all = isObject(component.timelines) ? Object.entries(component.timelines) : [];
  lines.push("", "Timelines (animations of this component, played by name; each frame overrides its parts' fields on top of the current state):");
  if (all.length === 0) lines.push("- none");
  for (const [name, timeline] of all) {
    if (!isObject(timeline)) continue;
    const params = isObject(timeline.params) ? Object.entries(timeline.params).map(([param, spec]) => `${param} = ${show(isObject(spec) ? spec.default : spec)}`).join(", ") : "";
    lines.push(`- ${name}: ${show(timeline.duration)} frames${params ? `, params ${params}` : ""}${timeline.doc ? `. ${String(timeline.doc)}` : ""}`);
    (Array.isArray(timeline.tracks) ? timeline.tracks : []).forEach((track, index) => {
      if (isObject(track)) lines.push(`  - track [${index}] ${String(track.part)}.${String(track.field)}: ${keyList(track.keys)}`);
    });
    (Array.isArray(timeline.cues) ? timeline.cues : []).forEach((cue, index) => {
      if (isObject(cue)) lines.push(`  - cue [${index}] ${String(cue.emit)} at ${show(cue.at)}${cue.value !== undefined ? ` (${show(cue.value)})` : ""}`);
    });
  }
}

function scene3dNodeLines(nodes: Json | undefined, depth: number, lines: string[]): void {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!isObject(node)) continue;
    const fields = Object.entries(node)
      .filter(([key]) => key !== "name" && key !== "type" && key !== "children")
      .map(([key, value]) => `${key} ${show(value)}`);
    lines.push(`${"  ".repeat(depth)}- ${String(node.name)} (${String(node.type)})${fields.length ? `: ${fields.join(", ")}` : ""}`);
    scene3dNodeLines(node.children, depth + 1, lines);
  }
}

function describeScene3D(scene: JsonObject, lines: string[]): void {
  if (isObject(scene.let)) {
    lines.push("", `3D Locals (let): ${Object.entries(scene.let).map(([k, v]) => `${k} = ${show(v)}`).join(", ")}`);
  }
  if (isObject(scene.camera)) {
    lines.push("", `Camera: fov ${show(scene.camera.fov ?? 36)}, pos ${show(scene.camera.position ?? [0, 0, 5])}, lookAt ${show(scene.camera.lookAt ?? [0, 0, 0])}`);
  }
  if (Array.isArray(scene.lights) && scene.lights.length > 0) {
    lines.push("", "Lights:");
    for (const light of scene.lights) {
      if (!isObject(light)) continue;
      lines.push(`- ${String(light.name ?? "light")} (${String(light.type)}): color ${show(light.color ?? "#ffffff")}, intensity ${show(light.intensity ?? 800)}${light.rotation ? `, rot ${show(light.rotation)}` : ""}${light.position ? `, pos ${show(light.position)}` : ""}`);
    }
  }
  if (isObject(scene.materials)) {
    lines.push("", "Materials:");
    for (const [name, mat] of Object.entries(scene.materials)) {
      if (!isObject(mat)) continue;
      const parts = [
        mat.color !== undefined ? `color ${show(mat.color)}` : "",
        mat.texture !== undefined ? `texture ${show(mat.texture)}` : "",
        mat.roughness !== undefined ? `roughness ${show(mat.roughness)}` : "",
        mat.metalness !== undefined ? `metalness ${show(mat.metalness)}` : "",
        mat.doubleSided ? "doubleSided" : "",
      ].filter(Boolean);
      lines.push(`- ${name}: ${parts.join(", ")}`);
    }
  }
  if (isObject(scene.props)) {
    lines.push("", `3D Props: ${Object.entries(scene.props).map(([k, v]) => `${k} ${show(v)}`).join(", ")}`);
  }
  if (isObject(scene.variants)) {
    lines.push("", `3D Variants: ${Object.keys(scene.variants).join(", ")}`);
  }
  lines.push("", "3D Nodes:");
  scene3dNodeLines(scene.nodes, 0, lines);

  if (isObject(scene.states)) {
    lines.push("", `3D States (initial: ${String(scene.initialState ?? Object.keys(scene.states)[0] ?? "none")}):`);
    for (const [name, st] of Object.entries(scene.states)) {
      if (!isObject(st)) continue;
      const nodeOverrides = isObject(st.nodes)
        ? Object.entries(st.nodes).map(([nName, ov]) => `${nName} ${show(ov)}`).join("; ")
        : "base";
      const tlStr = typeof st.timeline === "string" ? `, timeline "${st.timeline}"` : "";
      const camStr = isObject(st.camera) ? `, camera ${show(st.camera)}` : "";
      lines.push(`- ${name}: ${nodeOverrides || "base"}${tlStr}${camStr}`);
    }
  }
  if (Array.isArray(scene.bindings) && scene.bindings.length > 0) {
    lines.push("", "3D Bindings:");
    scene.bindings.forEach((b, i) => {
      if (isObject(b)) lines.push(`- [${i}] ${String(b.target ?? b.node)}.${String(b.prop ?? b.field)} = ${show(b.expr)}`);
    });
  }
  if (Array.isArray(scene.transitions) && scene.transitions.length > 0) {
    lines.push("", "3D Transitions:");
    scene.transitions.forEach((tr, i) => {
      if (isObject(tr)) lines.push(`- [${i}] ${String(tr.from ?? "*")} → ${String(tr.to ?? "*")}: timeline "${String(tr.timeline)}"${tr.target ? ` (target ${String(tr.target)})` : ""}`);
    });
  }
  if (Array.isArray(scene.constraints) && scene.constraints.length > 0) {
    lines.push("", "3D Constraints:");
    scene.constraints.forEach((c, i) => {
      if (isObject(c)) lines.push(`- [${i}] ${String(c.type)}: ${show(c)}`);
    });
  }
  if (isObject(scene.actions)) {
    lines.push("", "3D Actions:");
    for (const [name, action] of Object.entries(scene.actions)) {
      if (!isObject(action)) continue;
      const sheet = typeof action.sheetNode === "string" ? `, sheetNode "${action.sheetNode}"` : "";
      const dir = action.forward === false ? " (reverse)" : "";
      const prog = typeof action.progressProp === "string" ? `, progress ${action.progressProp}` : "";
      lines.push(`- ${name}: timeline "${String(action.timeline)}"${sheet}${dir}${prog}${action.requireState ? ` (requires ${String(action.requireState)})` : ""}`);
    }
  }
  if (isObject(scene.interaction)) lines.push("", `Interaction: ${show(scene.interaction)}`);
  if (isObject(scene.flight)) lines.push("", `Flight: ${show(scene.flight)}`);
  if (isObject(scene.shadow)) lines.push("", `Shadow: ${show(scene.shadow)}`);
}

function describeAnimation(raw: JsonObject, lines: string[]): void {
  if (isObject(raw.params)) lines.push("", `Params: ${Object.entries(raw.params).map(([name, param]) => `${name} = ${show(isObject(param) ? param.default : param)}`).join(", ")}`);
  if (isObject(raw.targets)) lines.push("", `Host targets: ${Object.keys(raw.targets).join(", ")}`);
  if (isObject(raw.nodes)) lines.push("", `Scene nodes: ${Object.entries(raw.nodes).map(([name, node]) => `${name} (${isObject(node) ? String(node.type) : "?"})`).join(", ")}`);
  if (isObject(raw.scene3d)) describeScene3D(raw.scene3d, lines);
  for (const [name, timeline] of Object.entries(isObject(raw.timelines) ? raw.timelines : {})) {
    if (!isObject(timeline)) continue;
    lines.push("", `Timeline "${name}", duration ${show(timeline.duration)} frames:`);
    (Array.isArray(timeline.tracks) ? timeline.tracks : []).forEach((track, index) => {
      if (!isObject(track)) return;
      const keys = (track.keys as Json[][]).map((key) => `${show(key[0])}→${show(key[1])}${key[2] ? ` (${String(key[2])})` : ""}`).join(", ");
      lines.push(`- track [${index}] ${String(track.target)}.${String(track.prop)}: ${keys}`);
    });
    (Array.isArray(timeline.cues) ? timeline.cues : []).forEach((cue, index) => {
      if (isObject(cue)) lines.push(`- cue [${index}] ${String(cue.emit)} at ${show(cue.at)}`);
    });
  }
  if (isObject(raw.sequences)) lines.push("", `Sequences: ${Object.keys(raw.sequences).join(", ")}`);
}

/** A readable summary of a document, for agents and people: what it is, its parts or timelines, and their values. */
export function describeDocument(document: WorkspaceDocument): string {
  const kindLabel = isObject(document.raw.scene3d) ? "scene3d" : document.kind;
  const lines = [`${document.name} (${kindLabel}, ${String(document.raw.fps ?? 60)} fps)`, String(document.raw.doc ?? "") || "No description."];
  if (document.kind === "component" && isObject(document.raw.component)) describeComponent(document.raw.component, lines);
  else describeAnimation(document.raw, lines);
  return lines.join("\n");
}
