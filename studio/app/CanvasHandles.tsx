import type { PointerEvent as ReactPointerEvent, ReactElement } from "react";
import { Workspace, clone, componentOf, createRegistry, findPart, isObject, type Json, type JsonObject } from "../core/index.js";
import { current, run, toast, update } from "./store.js";

const registry = createRegistry();

/** A box in the surface's coordinates. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Edit = { command: "component.setPart" | "component.setLook"; field: string; value: Json };

const STATIC = new Set(["width", "height", "minWidth", "minHeight", "padding", "anchorX", "anchorY"]);

/** The document as it would be after `edits`, checked by the same commands; null when an edit is refused. */
function preview(docName: string, part: string, state: string | null, edits: Edit[]): JsonObject | null {
  const document = current().documents[docName];
  if (!document) return null;
  const workspace = new Workspace([clone(document)], null);
  try {
    for (const edit of edits) {
      const args: Record<string, Json> = { doc: docName, part, field: edit.field, value: edit.value };
      if (edit.command === "component.setLook") args.state = state;
      registry.run(workspace, null, edit.command, args);
    }
    return workspace.get(docName)!.raw;
  } catch {
    return null;
  }
}

/**
 * Shows the document on the canvas as it would be after one field change,
 * checked by the same command, without committing it; `undefined` stops
 * showing it. The inspector calls this while a value is scrubbed or typed.
 */
export function showPreview(docName: string, part: string, state: string | null, command: Edit["command"], field: string, value: Json | undefined): void {
  if (value === undefined) return update({ draft: null });
  const raw = preview(docName, part, state, [{ command, field, value }]);
  if (raw) update({ draft: { doc: docName, raw } });
}

/** Applies several field changes as one checked, labelled undo step. */
export function commitEdits(docName: string, part: string, state: string | null, label: string, changes: Array<[string, Json]>): void {
  const latest = preview(docName, part, state, changes.map(([field, value]) => edit(field, value, state)));
  if (!latest) return toast("That change isn't allowed here", "error");
  void run("patch.apply", { doc: docName, label: `${label} ${part}`, patch: [{ op: "replace", path: "/component", value: latest.component ?? null }] });
}

/** Look fields go to the picked state; layout always to the base. */
function edit(field: string, value: Json, state: string | null): Edit {
  return { command: state && !STATIC.has(field) ? "component.setLook" : "component.setPart", field, value };
}

/** The value a field shows in the picked state: its override there, else the base. */
function effective(docName: string, part: string, state: string | null, field: string): Json | undefined {
  const component = componentOf(current().documents[docName]!.raw);
  const overrides = state && isObject(component.states) ? (component.states[state] as JsonObject | undefined) : undefined;
  if (state && !STATIC.has(field) && overrides?.[`${part}.${field}`] !== undefined) return overrides[`${part}.${field}`];
  return findPart(component, part)?.part[field];
}

/**
 * Drags with a live preview: every move rebuilds the document with the same
 * commands (shown at once, transitions off), and releasing commits the
 * finished component as one checked command, so the whole drag is one undo step.
 */
function drag(event: ReactPointerEvent, docName: string, part: string, state: string | null, label: string, edits: (dx: number, dy: number, shift: boolean) => Edit[], onClick?: () => void): void {
  event.preventDefault();
  event.stopPropagation();
  const startX = event.clientX;
  const startY = event.clientY;
  let moved = false;
  let latest: JsonObject | null = null;
  const move = (moveEvent: PointerEvent) => {
    const dx = moveEvent.clientX - startX;
    const dy = moveEvent.clientY - startY;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    moved = true;
    latest = preview(docName, part, state, edits(dx, dy, moveEvent.shiftKey)) ?? latest;
    if (latest) update({ draft: { doc: docName, raw: latest } });
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    update({ draft: null });
    if (!moved) return onClick?.();
    if (!latest) return toast("That change isn't allowed here", "error");
    const start = preview(docName, part, state, edits(0, 0, false));
    if (JSON.stringify(start?.component) === JSON.stringify(latest.component)) return;
    void run("patch.apply", { doc: docName, label: `${label} ${part}${state ? ` (${state})` : ""}`, patch: [{ op: "replace", path: "/component", value: latest.component ?? null }] });
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function radiusOf(value: Json | undefined): number {
  if (typeof value === "number") return value;
  if (Array.isArray(value) && typeof value[0] === "number") return value[0];
  return 0;
}

/** A pivot fraction, snapped to the edges and the center within 4% (Option turns snapping off). */
function snapPivot(value: number, free: boolean): number {
  const rounded = Math.round(value * 100) / 100;
  if (free) return rounded;
  return [0, 0.5, 1].find((stop) => Math.abs(stop - value) < 0.04) ?? rounded;
}

interface HandlesProps {
  box: Box;
  /** The part's pivot (its anchor) on the surface, and its laid-out size, for the pivot handle. */
  pivot: { x: number; y: number; width: number; height: number } | null;
  docName: string;
  part: string;
  type: string;
  state: string | null;
  /** Visual zoom factor of the surface so drag deltas map accurately to logical points. */
  zoom?: number;
  /** Called on a click that didn't drag, to select whatever part is under the pointer. */
  onClick: (clientX: number, clientY: number) => void;
}

/**
 * Handles on the selected part: drag the part to move it (translate; in the
 * picked state when there is one; Shift keeps one axis), the right, bottom and
 * corner handles to size it (fixed width and height, the same in every state),
 * the dot near the top-left corner to round its corners, the bar under a
 * rect to set its extrusion, and the ring above a rect to tilt it (left and
 * right turn it, up and down tip it; Shift keeps one axis).
 */
export function PartHandles({ box, pivot, docName, part, type, state, zoom = 1, onClick }: HandlesProps): ReactElement {
  const z = zoom > 0 ? zoom : 1;
  const anchorX = Number(effective(docName, part, state, "anchorX") ?? 0.5);
  const anchorY = Number(effective(docName, part, state, "anchorY") ?? 0.5);
  const startX = Number(effective(docName, part, state, "translateX") ?? 0) || 0;
  const startY = Number(effective(docName, part, state, "translateY") ?? 0) || 0;
  const radius = radiusOf(effective(docName, part, state, "cornerRadius"));
  const depth = Math.max(0, Number(effective(docName, part, state, "extrude") ?? 0) || 0);
  const tiltX = Number(effective(docName, part, state, "tiltX") ?? 0) || 0;
  const tiltY = Number(effective(docName, part, state, "tiltY") ?? 0) || 0;
  const radians = (base: number, pixels: number) => Math.round((base + ((pixels / z) * Math.PI) / 360) * 100000) / 100000;
  const dot = Math.min(radius * z, box.width / 2, box.height / 2);
  const size = (axis: "width" | "height" | "both") => (event: ReactPointerEvent) =>
    drag(event, docName, part, state, "Resize", (dx, dy) => [
      ...(axis !== "height" ? [edit("width", Math.max(1, Math.round((box.width + dx) / z)), state)] : []),
      ...(axis !== "width" ? [edit("height", Math.max(1, Math.round((box.height + dy) / z)), state)] : []),
    ]);
  return (
    <div className="handles" style={box}>
      <div
        className="handle-move"
        title="Drag to move · Shift keeps one axis"
        onPointerDown={(event) => {
          const { clientX, clientY } = event;
          drag(event, docName, part, state, "Move", (dx, dy, shift) => {
            const lockY = shift && Math.abs(dx) >= Math.abs(dy);
            const lockX = shift && Math.abs(dy) > Math.abs(dx);
            return [edit("translateX", lockX ? startX : Math.round(startX + dx / z), state), edit("translateY", lockY ? startY : Math.round(startY + dy / z), state)];
          }, () => onClick(clientX, clientY));
        }}
      />
      <div className="handle edge-right" title="Drag to set the width" onPointerDown={size("width")} />
      <div className="handle edge-bottom" title="Drag to set the height" onPointerDown={size("height")} />
      <div className="handle corner" title="Drag to set width and height" onPointerDown={size("both")} />
      {pivot ? (
        <div
          className="pivot"
          style={{ left: pivot.x - box.left, top: pivot.y - box.top }}
          title={`Pivot ${anchorX}, ${anchorY}: what it rotates, tilts and scales about · drag to move, snaps to edges and center (Option: no snapping)`}
          onPointerDown={(event) => drag(event, docName, part, state, "Pivot", (dx, dy, _shift) => [
            edit("anchorX", snapPivot(anchorX + dx / Math.max(1, pivot.width * z), event.altKey), state),
            edit("anchorY", snapPivot(anchorY + dy / Math.max(1, pivot.height * z), event.altKey), state),
          ])}
        />
      ) : null}
      {type === "rect" ? (
        <div
          className="handle tilt"
          title={`Tilt ${Math.round((tiltX * 180) / Math.PI)}°, ${Math.round((tiltY * 180) / Math.PI)}° · drag sideways to turn, up or down to tip · Shift keeps one axis`}
          onPointerDown={(event) => drag(event, docName, part, state, "Tilt", (dx, dy, shift) => {
            const turnOnly = shift && Math.abs(dx) >= Math.abs(dy);
            const tipOnly = shift && Math.abs(dy) > Math.abs(dx);
            return [edit("tiltY", tipOnly ? tiltY : radians(tiltY, dx), state), edit("tiltX", turnOnly ? tiltX : radians(tiltX, dy), state)];
          })}
        />
      ) : null}
      {type === "rect" ? (
        <div
          className="handle extrude"
          style={{ top: box.height + depth * z - 4 }}
          title={`Extrusion ${depth} · drag down to deepen, up to flatten`}
          onPointerDown={(event) => drag(event, docName, part, state, "Extrude", (_dx, dy) => [edit("extrude", Math.max(0, Math.round(depth + dy / z)), state)])}
        />
      ) : null}
      {type === "rect" ? (
        <div
          className="handle radius"
          style={{ left: Math.max(6, dot * 0.7) - 5, top: Math.max(6, dot * 0.7) - 5 }}
          title={`Corner radius ${radius} · drag to change`}
          onPointerDown={(event) => drag(event, docName, part, state, "Round", (dx, dy) => [edit("cornerRadius", Math.max(0, Math.min(Math.round(radius + (dx + dy) / (2 * z)), Math.floor(Math.min(box.width, box.height) / (2 * z)))), state)])}
        />
      ) : null}
    </div>
  );
}

/** Drag on the slot's edge to preview the component at another width (not saved). */
export function widthDrag(event: ReactPointerEvent, start: number): void {
  event.preventDefault();
  event.stopPropagation();
  const startX = event.clientX;
  const move = (moveEvent: PointerEvent) => update({ previewWidth: Math.max(120, Math.min(1200, Math.round(start + (moveEvent.clientX - startX) * 2))) });
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}
