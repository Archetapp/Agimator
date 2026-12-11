import { componentParts, type RawComponent, type Theme } from "../../web/src/index.js";
import { isObject, type Json, type JsonObject, type WorkspaceDocument } from "../core/index.js";
import { componentAxes } from "./component-preview.js";
import { activeDuration, replay, seekFrame, stepFrame, stopPlayback, togglePlay } from "./playback.js";
import {
  current,
  openPalette,
  previewComponentTimeline,
  redo,
  run,
  save,
  select,
  setComponentPreviewProp,
  setSidebarFocus,
  switchArea,
  toast,
  undo,
  update,
  updateDock,
  type Area,
  type LibraryFilter,
  type Selection,
  type StudioState,
  type ThemeSection,
} from "./store.js";

export const THEME_SECTIONS: ThemeSection[] = ["colors", "fonts", "textStyles", "radii", "spacing", "shadows", "motion", "materials"];
export const LIBRARY_FILTERS: LibraryFilter[] = ["all", "2d", "3d", "effects"];
const COMPONENT_ZOOMS = [1, 2, 3, 4] as const;
const CANVAS_ZOOMS = [0.75, 1, 1.5, 2] as const;

export type LibraryItem =
  | { kind: "component"; doc: string; key: string }
  | { kind: "animation"; doc: string; key: string };

export type OutlineItem =
  | { kind: "part"; part: string | null }
  | { kind: "scene3d-state"; state: string }
  | { kind: "scene3d-node"; part: string }
  | { kind: "timeline"; timeline: string }
  | { kind: "node"; node: string };

export interface ShortcutEntry {
  keys: string[];
  label: string;
}

export interface ShortcutGroup {
  title: string;
  items: ShortcutEntry[];
}

export const STUDIO_SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "Navigation",
    items: [
      { keys: ["1", "2", "3"], label: "Switch Library / Theme / Explore" },
      { keys: ["↑", "↓"], label: "Previous / next item in active list (Library, Layers, or Tokens; also J / K)" },
      { keys: ["⇧↑", "⇧↓"], label: "Previous / next layer, outline item, or theme group" },
      { keys: ["[", "]"], label: "Cycle states, timelines, or theme sections" },
      { keys: ["/"], label: "Focus library / theme filter" },
      { keys: ["F"], label: "Cycle Library filter (All / 2D / 3D / Effects)" },
      { keys: ["T"], label: "Toggle States / Timelines tab on 2D components" },
    ],
  },
  {
    title: "Playback & Timeline",
    items: [
      { keys: ["Space"], label: "Play / pause animation" },
      { keys: ["R"], label: "Replay from frame 0" },
      { keys: ["←", "→"], label: "Step frame ±1 (or cycle state / variant)" },
      { keys: ["⇧←", "⇧→"], label: "Step frame ±10" },
      { keys: [",", "."], label: "Step frame −1 / +1" },
      { keys: ["0", "Home"], label: "Jump to frame 0 (End = last frame)" },
      { keys: ["L"], label: "Toggle loop playback" },
    ],
  },
  {
    title: "Canvas & View",
    items: [
      { keys: ["V"], label: "Toggle Single / Group view (Components)" },
      { keys: ["H"], label: "Toggle selection handles & guides" },
      { keys: ["+", "−"], label: "Zoom canvas in / out (⇧0 resets zoom)" },
      { keys: ["D"], label: "Toggle Light / Dark appearance" },
      { keys: ["C"], label: "Copy selected theme token reference" },
    ],
  },
  {
    title: "Studio & Editing",
    items: [
      { keys: ["⌘K"], label: "Open Command Palette" },
      { keys: ["⌘J"], label: "Toggle Agent Dock" },
      { keys: ["⌘E"], label: "Inspect & edit JSON source" },
      { keys: ["⌘S"], label: "Save all unsaved changes" },
      { keys: ["⌘Z", "⇧⌘Z"], label: "Undo / Redo" },
      { keys: ["⌘N", "⌘D"], label: "New document / Duplicate current document" },
      { keys: ["⌫"], label: "Delete selected keyframe, cue, or part" },
      { keys: ["Esc"], label: "Close overlay or step up selection" },
      { keys: ["?"], label: "Show / hide keyboard shortcuts" },
    ],
  },
];

function docComponentTimelines(document: WorkspaceDocument | undefined): Record<string, JsonObject> {
  const component = document?.raw.component;
  return isObject(component) && isObject(component.timelines) ? (component.timelines as Record<string, JsonObject>) : {};
}

export function getLibraryList(
  documents: Record<string, WorkspaceDocument>,
  query: string,
  libraryFilter: LibraryFilter,
): WorkspaceDocument[] {
  const needle = query.trim().toLowerCase();
  return Object.values(documents)
    .filter((d) => {
      if (needle && !d.name.toLowerCase().includes(needle)) return false;
      if (libraryFilter === "2d") return d.kind === "component";
      if (libraryFilter === "3d") return isObject(d.raw.scene3d);
      if (libraryFilter === "effects") return d.kind === "animation" && !isObject(d.raw.scene3d);
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Ordered visible rows in the active sidebar Library. */
export function getVisibleLibraryItems(
  state: Pick<StudioState, "area" | "documents" | "sidebarQuery" | "libraryFilter">,
): LibraryItem[] {
  if (state.area !== "library") return [];
  return getLibraryList(state.documents, state.sidebarQuery, state.libraryFilter).map((doc) => ({
    kind: doc.kind,
    doc: doc.name,
    key: `${doc.kind}:${doc.name}`,
  }));
}

/** Finds the index of the currently selected document in `items`, or -1 if absent. */
export function findActiveLibraryIndex(
  items: LibraryItem[],
  selection: Pick<Selection, "doc" | "timeline">,
  _documents?: Record<string, WorkspaceDocument>,
): number {
  if (!selection.doc) return -1;
  return items.findIndex((item) => item.doc === selection.doc);
}

/** Ordered visible token keys in the active Theme section, matching `ThemeCanvas`. */
export function getVisibleThemeItems(
  theme: Theme | null,
  themeSection: ThemeSection,
  themeNamespace: string | null,
  themeQuery: string,
): string[] {
  if (!theme) return [];
  const needle = themeQuery.trim().toLowerCase();
  if (themeSection === "colors") {
    const groups = new Map<string, string[]>();
    for (const token of Object.keys(theme.colors).sort()) {
      const parts = token.split(".");
      const ns = parts.length >= 3 ? parts.slice(0, 2).join(".") : parts[0]!;
      if (themeNamespace && ns !== themeNamespace) continue;
      if (needle && !token.toLowerCase().includes(needle)) continue;
      const list = groups.get(ns) ?? [];
      list.push(token);
      groups.set(ns, list);
    }
    return [...groups.values()].flat();
  }
  if (themeSection === "fonts") {
    return Object.keys(theme.fonts)
      .filter((k) => !needle || k.toLowerCase().includes(needle))
      .sort((a, b) => a.localeCompare(b));
  }
  if (themeSection === "textStyles") {
    return Object.keys(theme.textStyles)
      .filter((k) => !needle || k.toLowerCase().includes(needle))
      .sort((a, b) => a.localeCompare(b));
  }
  if (themeSection === "radii") {
    return Object.entries(theme.radii ?? {})
      .filter(([k]) => !needle || k.toLowerCase().includes(needle))
      .sort((a, b) => a[1].value - b[1].value)
      .map(([k]) => k);
  }
  if (themeSection === "spacing") {
    return Object.entries(theme.spacing ?? {})
      .filter(([k]) => !needle || k.toLowerCase().includes(needle))
      .sort((a, b) => a[1].value - b[1].value)
      .map(([k]) => k);
  }
  if (themeSection === "shadows") {
    return Object.keys(theme.shadows ?? {})
      .filter((k) => !needle || k.toLowerCase().includes(needle))
      .sort((a, b) => a.localeCompare(b));
  }
  if (themeSection === "materials") {
    return groupThemeMaterials(theme, needle).flatMap(([, tokens]) => tokens);
  }
  return Object.keys(theme.motion ?? {})
    .filter((k) => !needle || k.toLowerCase().includes(needle))
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Theme material tokens grouped by family (`material.glass.clear` → `glass`), families and tokens in theme-file order,
 * filtered by `needle` (lowercase) against the token path and its doc.
 */
export function groupThemeMaterials(theme: Theme, needle = ""): Array<[string, string[]]> {
  const groups = new Map<string, string[]>();
  for (const [token, entry] of Object.entries(theme.materials ?? {})) {
    if (needle && !token.toLowerCase().includes(needle) && !(entry.doc ?? "").toLowerCase().includes(needle)) continue;
    const parts = token.split(".");
    const family = parts.length >= 3 ? parts[1]! : parts[0]!;
    const list = groups.get(family) ?? [];
    list.push(token);
    groups.set(family, list);
  }
  return [...groups.entries()];
}

/** Ordered color namespaces shown in the Theme sidebar when in Colors. */
export function getThemeColorNamespaces(theme: Theme | null): Array<string | null> {
  if (!theme) return [null];
  const set = new Set<string>();
  for (const token of Object.keys(theme.colors)) {
    const parts = token.split(".");
    set.add(parts.length >= 3 ? parts.slice(0, 2).join(".") : parts[0]!);
  }
  return [null, ...[...set].sort((a, b) => a.localeCompare(b))];
}

function collect3DNodeNames(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    if (!isObject(item)) continue;
    out.push(String(item.name));
    out.push(...collect3DNodeNames(item.children));
  }
  return out;
}

/** Ordered outline rows for the currently open document (Layers, Scene nodes, or Timelines). */
export function getOutlineItems(
  state: Pick<StudioState, "area" | "documents" | "selection">,
): OutlineItem[] {
  if (state.area !== "library") return [];
  const doc = state.selection.doc ? state.documents[state.selection.doc] : undefined;
  if (!doc) return [];

  if (doc.kind === "component") {
    const parts = componentParts(doc.raw.component as unknown as RawComponent);
    return [{ kind: "part", part: null }, ...[...parts.values()].map((p) => ({ kind: "part" as const, part: p.name }))];
  }

  const items: OutlineItem[] = [];
  const scene3d = isObject(doc.raw.scene3d) ? doc.raw.scene3d : null;
  if (scene3d) {
    if (isObject(scene3d.states)) {
      for (const st of Object.keys(scene3d.states)) items.push({ kind: "scene3d-state", state: st });
    }
    for (const name of collect3DNodeNames(scene3d.nodes)) items.push({ kind: "scene3d-node", part: name });
  }
  const timelines = isObject(doc.raw.timelines) ? Object.keys(doc.raw.timelines) : [];
  for (const timeline of timelines) items.push({ kind: "timeline", timeline });
  const nodes = isObject(doc.raw.nodes) ? Object.keys(doc.raw.nodes) : [];
  for (const node of nodes) items.push({ kind: "node", node });
  const targets = isObject(doc.raw.targets) ? Object.keys(doc.raw.targets) : [];
  for (const node of targets) items.push({ kind: "node", node });
  return items;
}

/** Computes the next index in a list of length `len` moving by `delta` (`+1` or `-1`), clamped or wrapped. */
export function stepIndex(currentIndex: number, len: number, delta: number, wrap = false): number {
  if (len <= 0) return -1;
  if (currentIndex < 0) return delta >= 0 ? 0 : len - 1;
  const raw = currentIndex + delta;
  if (wrap) return ((raw % len) + len) % len;
  return Math.max(0, Math.min(len - 1, raw));
}

/** Steps through the active sidebar library (Components / Animations) or Theme tokens. */
export function stepPrimaryList(delta: number): boolean {
  const st = current();
  if (st.area === "explore") return false;
  if (st.area === "theme") {
    const items = getVisibleThemeItems(st.theme, st.themeSection, st.themeNamespace, st.themeQuery);
    if (items.length === 0) return false;
    const idx = st.themeSelection ? items.indexOf(st.themeSelection) : -1;
    const nextIdx = stepIndex(idx, items.length, delta, false);
    const nextToken = items[nextIdx];
    if (!nextToken || nextToken === st.themeSelection) return false;
    update({ themeSelection: nextToken });
    return true;
  }

  const items = getVisibleLibraryItems(st);
  if (items.length === 0) return false;
  const idx = findActiveLibraryIndex(items, st.selection, st.documents);
  const nextIdx = stepIndex(idx, items.length, delta, false);
  const next = items[nextIdx];
  if (!next) return false;

  if (st.selection.doc === next.doc && idx === nextIdx) return false;
  select({ doc: next.doc });
  return true;
}

/** Steps through the secondary Outline list (Layers / Scene outline / Theme color groups or sections). */
export function stepSecondaryList(delta: number): boolean {
  const st = current();
  if (st.area === "explore") return false;
  if (st.area === "theme") {
    if (st.themeSection === "colors") {
      const groups = getThemeColorNamespaces(st.theme);
      const idx = groups.indexOf(st.themeNamespace);
      const nextIdx = stepIndex(idx, groups.length, delta, false);
      const nextNs = groups[nextIdx] ?? null;
      if (nextNs === st.themeNamespace) return false;
      update({ themeNamespace: nextNs, themeSelection: null });
      return true;
    }
    return stepThemeSection(delta);
  }

  const items = getOutlineItems(st);
  if (items.length === 0) return false;
  const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
  const firstTl =
    doc?.kind === "component"
      ? Object.keys(docComponentTimelines(doc))[0] ?? null
      : doc && isObject(doc.raw.timelines)
        ? Object.keys(doc.raw.timelines)[0] ?? null
        : null;

  const idx = items.findIndex((item) => {
    if (item.kind === "part") return item.part === st.selection.part;
    if (item.kind === "scene3d-state") return st.selection.state === item.state && !st.selection.part && !st.selection.node;
    if (item.kind === "scene3d-node") return st.selection.part === item.part;
    if (item.kind === "timeline") return (st.selection.timeline ?? firstTl) === item.timeline && !st.selection.node && !st.selection.part;
    if (item.kind === "node") return st.selection.node === item.node;
    return false;
  });

  const nextIdx = stepIndex(idx, items.length, delta, false);
  const next = items[nextIdx];
  if (!next || nextIdx === idx) return false;

  if (next.kind === "part") {
    select({ part: next.part });
  } else if (next.kind === "scene3d-state") {
    select({ state: next.state, part: null, node: null });
    update({ scene3dStage: { ...st.scene3dStage, mode: "pose" } });
  } else if (next.kind === "scene3d-node") {
    select({ part: next.part, node: null });
  } else if (next.kind === "timeline") {
    select({ timeline: next.timeline, node: null, part: null, track: null, key: null, cue: null });
  } else if (next.kind === "node") {
    select({ node: next.node, part: null, track: null, key: null, cue: null });
  }
  return true;
}

export function stepThemeSection(delta: number): boolean {
  const st = current();
  const idx = THEME_SECTIONS.indexOf(st.themeSection);
  const nextIdx = stepIndex(idx, THEME_SECTIONS.length, delta, true);
  const next = THEME_SECTIONS[nextIdx];
  if (!next || next === st.themeSection) return false;
  update({ themeSection: next, themeSelection: null });
  return true;
}

/** Cycles states (Components), timelines/3D states (Animations), or sections (Theme) via `[` / `]`. */
export function stepContextTab(delta: number): boolean {
  const st = current();
  if (st.area === "explore") return false;
  if (st.area === "theme") return stepThemeSection(delta);

  const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
  if (!doc) return false;

  if (doc.kind === "component") {
    const comp = isObject(doc.raw.component) ? (doc.raw.component as JsonObject) : null;
    if (st.componentBottomTab === "timeline") {
      const tls = Object.keys(docComponentTimelines(doc));
      if (tls.length > 1) {
        const cur = st.selection.timeline ?? tls[0]!;
        const nextTl = tls[stepIndex(tls.indexOf(cur), tls.length, delta, true)]!;
        select({ timeline: nextTl, track: null, key: null, cue: null });
        return true;
      }
    }
    const states = comp && isObject(comp.states) ? Object.keys(comp.states) : [];
    if (states.length > 0) {
      const cycle: Array<string | null> = [null, ...states];
      const idx = cycle.indexOf(st.selection.state);
      const nextState = cycle[stepIndex(idx, cycle.length, delta, true)] ?? null;
      if (nextState === null) {
        stopPlayback();
        update({ componentPreview: null, frame: 0, playing: false });
      }
      select({ state: nextState });
      return true;
    }
    return false;
  }

  const scene3d = isObject(doc.raw.scene3d) ? (doc.raw.scene3d as JsonObject) : null;
  const states3d = scene3d && isObject(scene3d.states) ? Object.keys(scene3d.states) : [];
  if (scene3d && st.scene3dStage.mode === "pose" && states3d.length > 1) {
    const cur = st.selection.state ?? (typeof scene3d.initialState === "string" ? scene3d.initialState : states3d[0]!);
    const nextState = states3d[stepIndex(states3d.indexOf(cur), states3d.length, delta, true)]!;
    select({ state: nextState });
    return true;
  }
  const tls = isObject(doc.raw.timelines) ? Object.keys(doc.raw.timelines) : [];
  if (tls.length > 1) {
    const cur = st.selection.timeline ?? tls[0]!;
    const nextTl = tls[stepIndex(tls.indexOf(cur), tls.length, delta, true)]!;
    select({ timeline: nextTl, node: null, track: null, key: null, cue: null });
    return true;
  }
  return false;
}

/** Steps the active Group axis value in Component Group view (via ← / →). */
export function stepGroupAxisValue(delta: number): boolean {
  const st = current();
  if (st.area !== "library" || st.componentViewMode !== "group") return false;
  const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
  if (!doc || doc.kind !== "component" || !isObject(doc.raw.component)) return false;
  const comp = doc.raw.component as JsonObject;
  const axes = componentAxes(comp);
  if (axes.length === 0) return false;
  const chosenKey = st.componentGroupAxis[doc.name];
  const axis = axes.find((a) => a.key === chosenKey) ?? axes[0]!;
  if (axis.values.length <= 1) return false;

  if (axis.kind === "state") {
    const states = isObject(comp.states) ? Object.keys(comp.states) : [];
    const curId = st.selection.state ?? states[0] ?? "";
    const idx = axis.values.findIndex((v) => v.id === curId);
    const next = axis.values[stepIndex(idx, axis.values.length, delta, true)]!;
    select({ state: String(next.value) });
    return true;
  }

  if (axis.prop) {
    const userPreview = st.previewProps[doc.name] ?? {};
    const declared = isObject(comp.props) ? (comp.props as Record<string, JsonObject>)[axis.prop] : undefined;
    const curVal = userPreview[axis.prop] !== undefined ? userPreview[axis.prop] : (declared?.default ?? axis.values[0]?.value);
    const idx = axis.values.findIndex((v) => v.id === String(curVal));
    const next = axis.values[stepIndex(idx, axis.values.length, delta, true)]!;
    setComponentPreviewProp(doc.name, axis.prop, next.value as Json);
    return true;
  }
  return false;
}

export function isTimelineContext(st: StudioState): boolean {
  const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
  if (!doc || st.area !== "library") return false;
  if (doc.kind === "animation") return true;
  if (doc.kind === "component") {
    const tls = Object.keys(docComponentTimelines(doc));
    if (tls.length === 0) return false;
    return st.componentBottomTab === "timeline" || st.componentPreview?.doc === doc.name || st.playing || st.frame > 0;
  }
  return false;
}

export function cycleLibraryFilter(delta: number): void {
  const st = current();
  if (st.area !== "library") return;
  const idx = LIBRARY_FILTERS.indexOf(st.libraryFilter);
  const next = LIBRARY_FILTERS[stepIndex(idx, LIBRARY_FILTERS.length, delta, true)]!;
  update({ libraryFilter: next });
}

export function stepZoom(delta: number): void {
  const st = current();
  if (st.area === "theme" || st.area === "explore") return;
  const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
  if (doc?.kind === "component") {
    const cur = st.componentZoom ?? 1;
    const idx = COMPONENT_ZOOMS.indexOf(cur as (typeof COMPONENT_ZOOMS)[number]);
    const baseIdx = idx >= 0 ? idx : 0;
    const next = COMPONENT_ZOOMS[stepIndex(baseIdx, COMPONENT_ZOOMS.length, delta, false)]!;
    update({ componentZoom: next });
    return;
  }
  const idx = CANVAS_ZOOMS.indexOf(st.canvasZoom as (typeof CANVAS_ZOOMS)[number]);
  const baseIdx = idx >= 0 ? idx : 1;
  const next = CANVAS_ZOOMS[stepIndex(baseIdx, CANVAS_ZOOMS.length, delta, false)]!;
  update({ canvasZoom: next });
}

export function resetZoom(): void {
  const st = current();
  const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
  if (doc?.kind === "component") update({ componentZoom: null });
  else update({ canvasZoom: 1 });
}

function playOrToggleActive(): void {
  const st = current();
  const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
  if (st.area === "library" && doc?.kind === "component") {
    const tls = Object.keys(docComponentTimelines(doc));
    const activeTl = (st.selection.timeline && tls.includes(st.selection.timeline) ? st.selection.timeline : tls[0]) ?? null;
    if (activeTl && !st.playing && st.componentPreview?.doc !== doc.name && st.componentBottomTab !== "timeline") {
      previewComponentTimeline(doc.name, activeTl, { targetKey: null });
      return;
    }
  }
  togglePlay();
}

function replayActive(): void {
  const st = current();
  const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
  if (st.area === "library" && doc?.kind === "component") {
    const tls = Object.keys(docComponentTimelines(doc));
    const activeTl = (st.selection.timeline && tls.includes(st.selection.timeline) ? st.selection.timeline : tls[0]) ?? null;
    if (activeTl) {
      previewComponentTimeline(doc.name, activeTl, { targetKey: null });
      return;
    }
  }
  replay();
}

/** Delete removes what is selected: a key, a cue, or a part. */
export function deleteSelection(): void {
  const { selection, documents } = current();
  const document = selection.doc ? documents[selection.doc] : undefined;
  if (!document) return;
  const timeline = selection.timeline ?? Object.keys((document.raw.timelines as Record<string, unknown> | undefined) ?? {})[0] ?? "main";
  if (selection.key !== null && selection.track !== null) {
    void run("key.delete", { doc: document.name, timeline, track: selection.track, key: selection.key }).then(() => select({ key: null }));
  } else if (selection.cue !== null) {
    void run("cue.delete", { doc: document.name, timeline, cue: selection.cue }).then(() => select({ cue: null }));
  } else if (selection.part && document.kind === "component") {
    void run("component.removePart", { doc: document.name, part: selection.part }).then(() => select({ part: null }));
  }
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement) {
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target.isContentEditable
    ) {
      return true;
    }
  }
  return false;
}

export function focusSearchInput(): boolean {
  if (typeof document === "undefined") return false;
  const el = document.querySelector<HTMLInputElement>("[data-studio-search]");
  if (!el) return false;
  setSidebarFocus("library");
  el.focus();
  el.select();
  return true;
}

function shouldStepOutline(st: StudioState): boolean {
  if (st.sidebarFocus !== "outline") return false;
  if (st.area === "theme") return true;
  return getOutlineItems(st).length > 0;
}

/** Main global keydown handler for Agimator Studio. */
export function handleStudioKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing) return;

  const command = event.metaKey || event.ctrlKey;
  const key = event.key;
  const lower = key.toLowerCase();
  const st = current();

  // Global command chords (work even while typing)
  if (command && lower === "j") {
    event.preventDefault();
    const opening = !st.dock.open;
    updateDock({ open: opening });
    update({ rightTab: opening ? "agent" : "design" });
    return;
  }
  if (command && lower === "k") {
    event.preventDefault();
    update({ shortcutsOpen: false, roadmapOpen: false });
    openPalette();
    return;
  }
  if (command && lower === "e") {
    event.preventDefault();
    update({ sourceOpen: !st.sourceOpen, shortcutsOpen: false, roadmapOpen: false });
    return;
  }
  if (command && lower === "s") {
    event.preventDefault();
    void save();
    return;
  }

  // If the shortcuts or roadmap modal is open, Escape (or ? for shortcuts) closes it cleanly
  if (st.shortcutsOpen) {
    if (key === "Escape" || key === "?") {
      event.preventDefault();
      update({ shortcutsOpen: false });
    }
    return;
  }
  if (st.roadmapOpen) {
    if (key === "Escape") {
      event.preventDefault();
      update({ roadmapOpen: false });
    }
    return;
  }

  // Let inputs, Command Palette, JSON Source Drawer, and open Context Menus handle their own keys
  if (isEditableTarget(event.target) || st.palette.open || st.sourceOpen || st.menu) {
    return;
  }

  if (command && lower === "z") {
    event.preventDefault();
    void (event.shiftKey ? redo() : undo());
    return;
  }
  if (command && lower === "n") {
    event.preventDefault();
    const defaultKind = st.libraryFilter === "3d" ? "scene3d" : st.libraryFilter === "effects" ? "animation" : "component";
    openPalette("document.create", { kind: defaultKind });
    return;
  }
  if (command && lower === "d") {
    if (st.selection.doc) {
      event.preventDefault();
      openPalette("document.duplicate", { doc: st.selection.doc });
    }
    return;
  }

  // Do not hijack browser shortcuts with Cmd/Ctrl/Alt modifiers below this line
  if (command || event.altKey) return;

  // Help / Keyboard Shortcuts sheet
  if (key === "?") {
    event.preventDefault();
    update({ shortcutsOpen: true, roadmapOpen: false });
    return;
  }

  // Workspace switching (matches NavRail tooltips: 1 / 2 / 3)
  if (key === "1" || key === "2" || key === "3") {
    event.preventDefault();
    const areas: Record<string, Area> = { "1": "library", "2": "theme", "3": "explore" };
    switchArea(areas[key]!);
    return;
  }

  // Quick-focus library or theme filter
  if (key === "/") {
    if (focusSearchInput()) event.preventDefault();
    return;
  }

  // Primary & secondary list navigation (↑/↓ or j/k follows focused list; Shift+↑/↓ always steps layers/outline)
  if (key === "ArrowDown" || (!event.shiftKey && lower === "j")) {
    event.preventDefault();
    if (event.shiftKey || shouldStepOutline(st)) stepSecondaryList(1);
    else stepPrimaryList(1);
    return;
  }
  if (key === "ArrowUp" || (!event.shiftKey && lower === "k")) {
    event.preventDefault();
    if (event.shiftKey || shouldStepOutline(st)) stepSecondaryList(-1);
    else stepPrimaryList(-1);
    return;
  }

  // Context tab cycling: states (Components), timelines/3D states (Animations), sections (Theme)
  if (key === "[" || key === "]") {
    event.preventDefault();
    stepContextTab(key === "]" ? 1 : -1);
    return;
  }

  // Horizontal arrows: scrub frames in timeline context, or cycle variants/states/tokens
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const dir = key === "ArrowRight" ? 1 : -1;
    if (isTimelineContext(st)) {
      event.preventDefault();
      stepFrame(dir * (event.shiftKey ? 10 : 1));
      return;
    }
    if (st.area === "theme") {
      event.preventDefault();
      stepPrimaryList(dir);
      return;
    }
    if (st.area === "library") {
      event.preventDefault();
      if (!stepGroupAxisValue(dir)) stepContextTab(dir);
      return;
    }
  }

  // Playback & timeline transport
  if (key === " ") {
    event.preventDefault();
    playOrToggleActive();
    return;
  }
  if (lower === "r") {
    if (isTimelineContext(st) || (st.area === "library" && st.selection.doc && Object.keys(docComponentTimelines(st.documents[st.selection.doc])).length > 0)) {
      event.preventDefault();
      replayActive();
    }
    return;
  }
  if (key === "," || key === "<") {
    event.preventDefault();
    stepFrame(event.shiftKey ? -10 : -1);
    return;
  }
  if (key === "." || key === ">") {
    event.preventDefault();
    stepFrame(event.shiftKey ? 10 : 1);
    return;
  }
  if (key === "Home" || (key === "0" && !event.shiftKey)) {
    if (isTimelineContext(st)) {
      event.preventDefault();
      seekFrame(0);
    }
    return;
  }
  if (key === "End") {
    if (isTimelineContext(st)) {
      event.preventDefault();
      const dur = activeDuration();
      if (dur) seekFrame(dur.duration);
    }
    return;
  }
  if (lower === "l") {
    event.preventDefault();
    update({ loop: !st.loop });
    return;
  }

  // Library filter pill cycling
  if (lower === "f" && st.area === "library") {
    event.preventDefault();
    cycleLibraryFilter(event.shiftKey ? -1 : 1);
    return;
  }

  // Toggle Single / Group view (2D Components)
  if (lower === "v" && st.area === "library") {
    const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
    if (doc?.kind === "component" && isObject(doc.raw.component) && componentAxes(doc.raw.component as JsonObject).length > 0) {
      event.preventDefault();
      update({ componentViewMode: st.componentViewMode === "single" ? "group" : "single" });
    }
    return;
  }

  // Toggle Guides / Handles
  if (lower === "h" && st.area !== "theme") {
    event.preventDefault();
    update({ showGuides: !st.showGuides });
    return;
  }

  // Toggle between Component States & Timelines bottom tabs
  if (lower === "t" && st.area === "library") {
    const doc = st.selection.doc ? st.documents[st.selection.doc] : undefined;
    if (doc?.kind === "component") {
      event.preventDefault();
      const nextTab = st.componentBottomTab === "timeline" ? "states" : "timeline";
      const tls = Object.keys(docComponentTimelines(doc));
      update({ componentBottomTab: nextTab, componentPreview: null, frame: 0, playing: false });
      if (nextTab === "timeline" && !st.selection.timeline && tls[0]) {
        select({ timeline: tls[0], track: null, key: null, cue: null });
      }
      return;
    }
  }

  // Toggle Light / Dark Studio appearance
  if (lower === "d") {
    event.preventDefault();
    update({ appearance: st.appearance === "light" ? "dark" : "light" });
    return;
  }

  // Copy selected theme token reference (`token:<name>`)
  if (lower === "c" && st.area === "theme" && st.themeSelection) {
    event.preventDefault();
    void navigator.clipboard?.writeText(`token:${st.themeSelection}`);
    toast(`Copied token:${st.themeSelection}`);
    return;
  }

  // Canvas Zoom (+ / = / - / Shift+0)
  if (key === "+" || key === "=") {
    event.preventDefault();
    stepZoom(1);
    return;
  }
  if (key === "-" || key === "_") {
    event.preventDefault();
    stepZoom(-1);
    return;
  }
  if (key === ")" || (event.shiftKey && key === "0")) {
    event.preventDefault();
    resetZoom();
    return;
  }

  // Delete selection
  if (key === "Delete" || key === "Backspace") {
    event.preventDefault();
    deleteSelection();
    return;
  }

  // Step up / clear selection
  if (key === "Escape") {
    const { selection } = st;
    if (st.area === "theme" && st.themeSelection) {
      update({ themeSelection: null });
    } else if (selection.key !== null || selection.cue !== null) {
      select({ key: null, cue: null });
    } else if (selection.node) {
      select({ node: null });
    } else if (selection.part) {
      select({ part: null });
    } else if (selection.state) {
      select({ state: null });
    } else if (st.sidebarFocus === "outline") {
      setSidebarFocus("library");
    }
  }
}
