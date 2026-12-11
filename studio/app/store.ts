import { useSyncExternalStore } from "react";
import packageJson from "../../package.json" with { type: "json" };
import { checkDocument, checkTheme, type Appearance, type Theme } from "../../web/src/index.js";
import { findPart, isObject, Workspace, type AgentWidget, type ArgSpec, type Json, type JsonObject, type StagedSummary, type WorkspaceDocument } from "../core/index.js";
import { agentBriefForDocument, agentBriefForWorkspace } from "../../tools/bba/agent-export.js";
import { reactWrapperSource } from "../../tools/bba/codegen-react.js";
import { vueWrapperSource } from "../../tools/bba/codegen-vue.js";
import { swiftUIWrapperSource } from "../../tools/bba/codegen-swiftui.js";
import { formatDocumentText } from "../../tools/bba/format.js";
import { BrowserAgentSession } from "./browser-agent.js";
import { BrowserSandbox } from "./browser-sandbox.js";
import { propDrivesMachineState, revealPartProps } from "./component-preview.js";
import {
  buildShareUrl,
  createShortShareUrl,
  decodeSharePayload,
  encodeSharePayload,
  extractShareId,
  extractShareToken,
  fetchShortSharePayload,
  HOSTED_ORIGIN,
  HOSTED_STUDIO_URL,
  pruneThemeForDocument,
  type SharePayload,
} from "./share-link.js";

/** Where Studio's workspace & MCP bridge live: same-origin local server, connected loopback bridge (from agimator.com/studio), or in-browser sandbox. */
export interface BridgeConnection {
  mode: "local-server" | "bridge" | "sandbox";
  url: string;
  connecting: boolean;
  error: string | null;
}

export const STUDIO_UI_VERSION: string = String((packageJson as { version?: string }).version ?? "0.0.0");

export interface StudioUpdateInfo {
  current: string;
  latest: string;
  updateAvailable: boolean;
  releaseUrl?: string;
  upgradeCommand?: string;
  installMode?: "repo" | "npx" | "global" | "local";
  /** True when hosted Studio UI is newer than the connected local bridge. */
  bridgeMismatch?: boolean;
}

/** A command as the server describes it (everything but `run`). */
export interface CommandSpec {
  name: string;
  title: string;
  doc: string;
  area: "document" | "component" | "timeline" | "scene3d";
  args: Record<string, ArgSpec>;
  shortcut?: string;
}

/** Undo, redo and unsaved documents, as the server reports them. */
export interface Status {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  dirty: string[];
  staged: StagedSummary;
}

/** The editor's main areas, matching the nav rail. */
export type Area = "components" | "animations" | "theme" | "explore";

/** Filter pill in the Animations library sidebar. */
export type AnimFilter = "all" | "standalone" | "3d" | "component";

/** Which sidebar list owns ↑ / ↓ (and J / K) keyboard navigation. */
export type SidebarFocus = "library" | "outline";

/** Categories inside the Theme & Design System Studio. */
export type ThemeSection = "colors" | "fonts" | "textStyles" | "radii" | "spacing" | "shadows" | "motion";

/** What is selected. Fields that don't apply are null. */
export interface Selection {
  doc: string | null;
  part: string | null;
  /** Selected 2D animation scene node (emitter, shape, strokes) or target. */
  node: string | null;
  state: string | null;
  timeline: string | null;
  track: number | null;
  key: number | null;
  cue: number | null;
}

/** One row of a context menu. A row with `items` opens a submenu. */
export interface MenuItem {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  run?: () => void;
  items?: MenuItem[];
}

/** A reference image attached to a user chat message. */
export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
}

/** Summary of a persisted Agent Dock chat thread. */
export interface ChatThreadSummary {
  id: string;
  title: string;
  scope: ChatScope;
  messageCount: number;
  updatedAt: number;
}

/** One row of the dock's conversation. */
export type ChatItem =
  | { kind: "user"; text: string; context: string; steer?: boolean; attachments?: ChatAttachment[]; clientId?: string; pending?: boolean }
  | { kind: "assistant"; text: string }
  | { kind: "tool"; id: string; name: string; input: Json; status: "running" | "ok" | "error"; text?: string; image?: string }
  | { kind: "widget"; id: string; widget: AgentWidget }
  | { kind: "error"; text: string };

export type ProviderId = "claude" | "chatgpt" | "google";
export type AuthMethod = "account" | "api_key";

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  vendor: string;
  connected: boolean;
  activeMethod: AuthMethod | null;
  preferredMethod: AuthMethod | null;
  model: string;
  models: Array<{ id: string; label: string }>;
  account: {
    cliInstalled: boolean;
    loggedIn: boolean;
    detail: string | null;
    installHint: string;
  };
  apiKey: {
    configured: boolean;
    source: "stored" | "env" | null;
    masked: string | null;
    keyUrl: string;
    placeholder: string;
  };
  extra: {
    googleCloudProject?: string;
  };
}

export interface LoginSession {
  id: string;
  provider: ProviderId;
  status: "pending" | "success" | "error" | "cancelled";
  message: string;
  url?: string;
  code?: string;
  startedAt: number;
}

export interface ProvidersSnapshot {
  activeProvider: ProviderId | null;
  providers: ProviderStatus[];
  login: LoginSession | null;
}

/** Whether the Agent Dock targets the active editor selection or chats freely / creates something new. */
export type ChatScope = "selection" | "workspace";

/** What kind of new document the Create with Agent popup can generate. */
export type CreateKind = "component" | "animation" | "scene3d";

/** The agent dock: whether it is open, active provider auth, and the conversation. */
export interface DockState {
  open: boolean;
  available: boolean;
  reason: string;
  provider: ProviderId | null;
  providerLabel: string | null;
  method: AuthMethod | null;
  model: string | null;
  providers: ProviderStatus[];
  providersLoading: boolean;
  providersError: string | null;
  login: LoginSession | null;
  authOpen: boolean;
  busy: boolean;
  items: ChatItem[];
  unticked: number[];
  draft: string;
  /** "selection" attaches the active canvas document; "workspace" detaches so you can describe new components freely. */
  scope: ChatScope;
  activeThreadId: string | null;
  threads: ChatThreadSummary[];
}

/** Live inline playback state for previewing a component's timeline directly on the Components canvas. */
export interface ComponentTimelinePreview {
  doc: string;
  timeline: string;
  playing: boolean;
  loop: boolean;
  /** Monotonic trigger id so clicking Play again immediately restarts from frame 0. */
  runId: number;
  /** When set, plays only on the matching variant tile in Group view; null plays on every visible surface. */
  targetKey: string | null;
}

/** One-shot live trigger test fired from the Inspector Triggers editor onto mounted DomComponent instances. */
export interface ComponentTriggerRun {
  doc: string;
  timeline: string;
  params: Record<string, number>;
  blendIn?: number | string;
  blendOut?: number | string;
  then?: "resumeStateTimeline" | "stop";
  runId: number;
}

export interface StudioState {
  loaded: boolean;
  connection: BridgeConnection;
  bridgeVersion: string | null;
  bridgeUpdating: boolean;
  updateInfo: StudioUpdateInfo | null;
  documents: Record<string, WorkspaceDocument>;
  theme: Theme | null;
  themeRaw: JsonObject | null;
  themeSection: ThemeSection;
  themeSelection: string | null;
  themeNamespace: string | null;
  themePreviewText: string;
  commands: CommandSpec[];
  status: Status;
  area: Area;
  selection: Selection;
  hoveredPart: string | null;
  appearance: Appearance;
  previewProps: Record<string, Record<string, Json>>;
  /** Live interactive overrides for animation document params (not persisted until user commits as default). */
  paramOverrides: Record<string, Record<string, number>>;
  frame: number;
  playing: boolean;
  playbackSpeed: number;
  loop: boolean;
  canvasZoom: number;
  showGuides: boolean;
  bottomHeight: number;
  sourceOpen: boolean;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  palette: { open: boolean; command: string | null; args: Record<string, Json> };
  toast: { text: string; kind: "ok" | "error" } | null;
  dock: DockState;
  /** Which of the inspector and the dock shows when the window is too narrow for both. */
  rightTab: "design" | "agent";
  /** The width components are previewed at; null fills the panel up to 360. */
  previewWidth: number | null;
  /** A document as it would be mid-drag, shown live and committed as one command on release. */
  draft: { doc: string; raw: JsonObject } | null;
  /** When true, the Studio canvas automatically follows and spotlights documents as the Agent creates or edits them live. */
  followAgent: boolean;
  /** Most recent live edit made by an agent, shown as a subtle live spotlight pulse on the canvas. */
  agentActivity: { doc: string; label: string; command: string; at: number } | null;
  /** Interactive 3D stage mode: inspecting a Pose, scrubbing a From→To Transition, or scrubbing an Action. */
  scene3dStage: {
    mode: "pose" | "transition" | "action";
    fromState: string | null;
    toState: string | null;
    action: string | null;
  };
  /** Components canvas view: single Light+Dark artboards with drag handles, or Group grid showing all variants at once. */
  componentViewMode: "single" | "group";
  /** Per-component selected axis key (`prop:<name>` or `state`) when in Group view. */
  componentGroupAxis: Record<string, string>;
  /** Surface appearance in Group view: Light, Dark, or split Light+Dark tiles. */
  componentGroupAppearance: "both" | "light" | "dark";
  /** Zoom multiplier on Components canvas (`null` = Auto: 2× for small icons <=48pt, 1× otherwise). */
  componentZoom: number | null;
  /** Which tab is shown in the bottom panel when editing a component in the Components workspace. */
  componentBottomTab: "states" | "timeline";
  /** Active in-place timeline preview on the Components canvas (without leaving Components). */
  componentPreview: ComponentTimelinePreview | null;
  /** Most recent one-shot trigger test fired from the Triggers inspector. */
  componentTriggerRun: ComponentTriggerRun | null;
  /** Active library sidebar search query (shared with keyboard navigation). */
  sidebarQuery: string;
  /** Which list owns ↑ / ↓ (and J / K) keyboard navigation: the top library or the layers/outline pane. */
  sidebarFocus: SidebarFocus;
  /** Active filter pill in the Animations library sidebar. */
  animFilter: AnimFilter;
  /** Active Theme gallery filter query (shared with keyboard navigation). */
  themeQuery: string;
  /** Whether the Keyboard Shortcuts overlay (`?`) is open. */
  shortcutsOpen: boolean;
  /** Whether the public Roadmap modal is open. */
  roadmapOpen: boolean;
}

const EMPTY_SELECTION: Selection = { doc: null, part: null, node: null, state: null, timeline: null, track: null, key: null, cue: null };
const DEFAULT_SCENE3D_STAGE: StudioState["scene3dStage"] = { mode: "pose", fromState: null, toState: null, action: null };
export const VIEW_STORAGE_KEY = "agimator.studio.view.v1";

const VALID_AREAS = new Set<Area>(["components", "animations", "theme", "explore"]);
const VALID_THEME_SECTIONS = new Set<ThemeSection>(["colors", "fonts", "textStyles", "radii", "spacing", "shadows", "motion"]);

export interface PersistedStudioView {
  appearance?: Appearance;
  area?: Area;
  selection?: Selection;
  themeSection?: ThemeSection;
  themeSelection?: string | null;
  themeNamespace?: string | null;
  dockOpen?: boolean;
  rightTab?: "design" | "agent";
  previewWidth?: number | null;
  showGuides?: boolean;
  canvasZoom?: number;
  bottomHeight?: number;
  loop?: boolean;
  playbackSpeed?: number;
  followAgent?: boolean;
  scene3dStage?: StudioState["scene3dStage"];
  componentViewMode?: "single" | "group";
  componentGroupAppearance?: "both" | "light" | "dark";
  componentZoom?: number | null;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Parses persisted Studio view preferences from a storage object (defaults to window.localStorage). */
export function readPersistedView(storage?: Pick<Storage, "getItem"> | null): PersistedStudioView {
  try {
    const target = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!target) return {};
    const raw = target.getItem(VIEW_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: PersistedStudioView = {};
    if (parsed.appearance === "light" || parsed.appearance === "dark") out.appearance = parsed.appearance;
    if (typeof parsed.area === "string" && VALID_AREAS.has(parsed.area as Area)) out.area = parsed.area as Area;
    if (typeof parsed.themeSection === "string" && VALID_THEME_SECTIONS.has(parsed.themeSection as ThemeSection)) {
      out.themeSection = parsed.themeSection as ThemeSection;
    }
    if (parsed.themeSelection === null || typeof parsed.themeSelection === "string") out.themeSelection = parsed.themeSelection;
    if (parsed.themeNamespace === null || typeof parsed.themeNamespace === "string") out.themeNamespace = parsed.themeNamespace;
    if (typeof parsed.dockOpen === "boolean") out.dockOpen = parsed.dockOpen;
    if (parsed.rightTab === "design" || parsed.rightTab === "agent") out.rightTab = parsed.rightTab;
    if (parsed.previewWidth === null || (typeof parsed.previewWidth === "number" && Number.isFinite(parsed.previewWidth))) {
      out.previewWidth = parsed.previewWidth;
    }
    if (typeof parsed.showGuides === "boolean") out.showGuides = parsed.showGuides;
    if (typeof parsed.canvasZoom === "number" && Number.isFinite(parsed.canvasZoom) && parsed.canvasZoom > 0) {
      out.canvasZoom = parsed.canvasZoom;
    }
    if (typeof parsed.bottomHeight === "number" && Number.isFinite(parsed.bottomHeight) && parsed.bottomHeight >= 100) {
      out.bottomHeight = parsed.bottomHeight;
    }
    if (typeof parsed.loop === "boolean") out.loop = parsed.loop;
    if (typeof parsed.playbackSpeed === "number" && Number.isFinite(parsed.playbackSpeed) && parsed.playbackSpeed > 0) {
      out.playbackSpeed = parsed.playbackSpeed;
    }
    if (typeof parsed.followAgent === "boolean") out.followAgent = parsed.followAgent;
    if (parsed.componentViewMode === "single" || parsed.componentViewMode === "group") out.componentViewMode = parsed.componentViewMode;
    if (parsed.componentGroupAppearance === "both" || parsed.componentGroupAppearance === "light" || parsed.componentGroupAppearance === "dark") {
      out.componentGroupAppearance = parsed.componentGroupAppearance;
    }
    if (parsed.componentZoom === null || (typeof parsed.componentZoom === "number" && Number.isFinite(parsed.componentZoom) && parsed.componentZoom > 0)) {
      out.componentZoom = parsed.componentZoom;
    }
    if (parsed.selection && typeof parsed.selection === "object") {
      const s = parsed.selection as Record<string, unknown>;
      out.selection = {
        doc: asNullableString(s.doc),
        part: asNullableString(s.part),
        node: asNullableString(s.node),
        state: asNullableString(s.state),
        timeline: asNullableString(s.timeline),
        track: asNullableNumber(s.track),
        key: asNullableNumber(s.key),
        cue: asNullableNumber(s.cue),
      };
    }
    if (parsed.scene3dStage && typeof parsed.scene3dStage === "object") {
      const st = parsed.scene3dStage as Record<string, unknown>;
      const mode = st.mode === "transition" || st.mode === "action" ? st.mode : "pose";
      out.scene3dStage = {
        mode,
        fromState: asNullableString(st.fromState),
        toState: asNullableString(st.toState),
        action: asNullableString(st.action),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function extractPersistedView(s: Pick<
  StudioState,
  | "appearance"
  | "area"
  | "selection"
  | "themeSection"
  | "themeSelection"
  | "themeNamespace"
  | "rightTab"
  | "previewWidth"
  | "showGuides"
  | "canvasZoom"
  | "bottomHeight"
  | "loop"
  | "playbackSpeed"
  | "followAgent"
  | "scene3dStage"
> &
  Partial<Pick<StudioState, "componentViewMode" | "componentGroupAppearance" | "componentZoom">> & { dock: Pick<DockState, "open"> }): PersistedStudioView {
  return {
    appearance: s.appearance,
    area: s.area,
    selection: s.selection,
    themeSection: s.themeSection,
    themeSelection: s.themeSelection,
    themeNamespace: s.themeNamespace,
    dockOpen: s.dock.open,
    rightTab: s.rightTab,
    previewWidth: s.previewWidth,
    showGuides: s.showGuides,
    canvasZoom: s.canvasZoom,
    bottomHeight: s.bottomHeight,
    loop: s.loop,
    playbackSpeed: s.playbackSpeed,
    followAgent: s.followAgent,
    scene3dStage: s.scene3dStage,
    ...(s.componentViewMode !== undefined ? { componentViewMode: s.componentViewMode } : {}),
    ...(s.componentGroupAppearance !== undefined ? { componentGroupAppearance: s.componentGroupAppearance } : {}),
    ...(s.componentZoom !== undefined ? { componentZoom: s.componentZoom } : {}),
  };
}

let lastPersistedJson = "";

function persistView(next: StudioState): void {
  if (typeof localStorage === "undefined") return;
  try {
    const serialized = JSON.stringify(extractPersistedView(next));
    if (serialized === lastPersistedJson) return;
    lastPersistedJson = serialized;
    localStorage.setItem(VIEW_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

const initialView = readPersistedView();

const BRIDGE_STORAGE_KEY = "agimator.studio.bridge.v1";
const DEFAULT_BRIDGE_URL = "http://127.0.0.1:4142";

function normalizeBridgeUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function readInitialBridgeUrl(): string {
  try {
    if (typeof window !== "undefined") {
      const fromQuery = new URLSearchParams(window.location.search).get("bridge");
      if (fromQuery && /^https?:\/\//i.test(fromQuery.trim())) {
        const clean = normalizeBridgeUrl(fromQuery);
        localStorage.setItem(BRIDGE_STORAGE_KEY, clean);
        return clean;
      }
      const stored = localStorage.getItem(BRIDGE_STORAGE_KEY);
      if (stored && /^https?:\/\//i.test(stored.trim())) return normalizeBridgeUrl(stored);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_BRIDGE_URL;
}

let apiBase = "";
let activeEvents: EventSource | null = null;
let lastBootId: string | null = null;
let sandbox: BrowserSandbox | null = null;
let browserAgent: BrowserAgentSession | null = null;

function isNewerSemver(latest: string, current: string): boolean {
  if (!latest || !current || latest.includes("-")) return false;
  const parse = (v: string) => v.replace(/^v/, "").split("-")[0]!.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(latest);
  const b = parse(current);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

function hotSwapStylesheet(filename: string): void {
  if (typeof document === "undefined") return;
  const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
  let matched = false;
  for (const link of links) {
    const rawHref = link.getAttribute("href") ?? "";
    const base = rawHref.split("?")[0] ?? "";
    if (base.endsWith(filename)) {
      link.href = `${base}?v=${Date.now()}`;
      matched = true;
    }
  }
  if (!matched && typeof window !== "undefined") window.location.reload();
}

function getSandbox(): BrowserSandbox {
  sandbox ??= new BrowserSandbox();
  return sandbox;
}

function getBrowserAgent(): BrowserAgentSession {
  browserAgent ??= new BrowserAgentSession();
  return browserAgent;
}

function applyBrowserAgentSnapshot(): void {
  const snap = getBrowserAgent().snapshot();
  const items = snap.transcript.reduce<ChatItem[]>((list, event) => chatItems(list, event), []);
  applyProviderPayload(snap);
  updateDock({
    busy: snap.busy,
    items,
    activeThreadId: snap.activeThreadId,
    scope: snap.scope,
    threads: snap.threads,
  });
}

/** Resolves an `/api/...` path against either same-origin Studio or a connected local bridge. */
export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return apiBase ? `${apiBase}${path}` : path;
}

const initialBridgeUrl = readInitialBridgeUrl();

let state: StudioState = {
  loaded: false,
  connection: { mode: "local-server", url: initialBridgeUrl, connecting: true, error: null },
  bridgeVersion: null,
  bridgeUpdating: false,
  updateInfo: null,
  documents: {},
  theme: null,
  themeRaw: null,
  themeSection: initialView.themeSection ?? "colors",
  themeSelection: initialView.themeSelection ?? null,
  themeNamespace: initialView.themeNamespace ?? null,
  themePreviewText: "The quick brown fox jumps over 123",
  commands: [],
  status: { canUndo: false, canRedo: false, undoLabel: null, dirty: [], staged: { count: 0, documents: [], changes: [], personEdited: [] } },
  area: initialView.area ?? "components",
  selection: initialView.selection ?? EMPTY_SELECTION,
  hoveredPart: null,
  appearance: initialView.appearance ?? "light",
  previewProps: {},
  paramOverrides: {},
  frame: 0,
  playing: false,
  playbackSpeed: initialView.playbackSpeed ?? 1,
  loop: initialView.loop ?? false,
  canvasZoom: initialView.canvasZoom ?? 1,
  showGuides: initialView.showGuides ?? true,
  bottomHeight: initialView.bottomHeight ?? 268,
  sourceOpen: false,
  menu: null,
  palette: { open: false, command: null, args: {} },
  toast: null,
  dock: {
    open: initialView.dockOpen ?? false,
    available: false,
    reason: "",
    provider: null,
    providerLabel: null,
    method: null,
    model: null,
    providers: [],
    providersLoading: true,
    providersError: null,
    login: null,
    authOpen: false,
    busy: false,
    items: [],
    unticked: [],
    draft: "",
    scope: "selection",
    activeThreadId: null,
    threads: [],
  },
  rightTab: initialView.rightTab ?? "design",
  previewWidth: initialView.previewWidth ?? null,
  draft: null,
  followAgent: initialView.followAgent ?? true,
  agentActivity: null,
  scene3dStage: initialView.scene3dStage ?? DEFAULT_SCENE3D_STAGE,
  componentViewMode: initialView.componentViewMode ?? "single",
  componentGroupAxis: {},
  componentGroupAppearance: initialView.componentGroupAppearance ?? "both",
  componentZoom: initialView.componentZoom ?? null,
  componentBottomTab: "states",
  componentPreview: null,
  componentTriggerRun: null,
  sidebarQuery: "",
  sidebarFocus: initialView.selection?.part || initialView.selection?.node ? "outline" : "library",
  animFilter: "all",
  themeQuery: "",
  shortcutsOpen: false,
  roadmapOpen: false,
};
const listeners = new Set<() => void>();
let toastTimer = 0;
let agentActivityTimer = 0;

/** The current state, for event handlers. */
export function current(): StudioState {
  return state;
}

/** Changes the state and re-renders subscribers. */
export function update(change: Partial<StudioState> | ((previous: StudioState) => Partial<StudioState>)): void {
  state = { ...state, ...(typeof change === "function" ? change(state) : change) };
  persistView(state);
  for (const listener of listeners) listener();
}

/** Switches which sidebar list receives ↑ / ↓ keyboard navigation, avoiding redundant updates. */
export function setSidebarFocus(sidebarFocus: SidebarFocus): void {
  if (state.sidebarFocus === sidebarFocus) return;
  update({ sidebarFocus });
}

/** The whole editor state, re-rendering on every change. */
export function useStudio(): StudioState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export function toast(text: string, kind: "ok" | "error" = "ok"): void {
  window.clearTimeout(toastTimer);
  update({ toast: { text, kind } });
  toastTimer = window.setTimeout(() => update({ toast: null }), kind === "error" ? 6000 : 2500);
}

/** Returns the most useful default bottom tab for a component: `timeline` when it has animations but no multi-state transitions. */
export function defaultComponentBottomTab(doc: WorkspaceDocument | undefined): "states" | "timeline" {
  if (!doc || doc.kind !== "component" || !isObject(doc.raw.component)) return "states";
  const comp = doc.raw.component as JsonObject;
  const timelines = isObject(comp.timelines) ? Object.keys(comp.timelines) : [];
  if (timelines.length === 0) return "states";
  const states = isObject(comp.states) ? Object.keys(comp.states) : [];
  const transitions = Array.isArray(comp.transitions) ? comp.transitions : [];
  if (states.length <= 1 && transitions.length === 0) return "timeline";
  return "states";
}

/** True when a document has a playable timeline in the Animations workspace. */
function hasPlayableTimeline(doc: WorkspaceDocument | undefined): boolean {
  if (!doc) return false;
  if (doc.kind === "animation") return true;
  if (doc.kind === "component" && isObject(doc.raw.component) && isObject(doc.raw.component.timelines)) {
    return Object.keys(doc.raw.component.timelines as JsonObject).length > 0;
  }
  return false;
}

/** Changes the selection; picking a different document resets the rest. Selecting a hidden variant layer automatically reveals its variant. */
export function select(change: Partial<Selection>): void {
  update((previous) => {
    const docChanged = change.doc !== undefined && change.doc !== previous.selection.doc;
    const base = docChanged ? { ...EMPTY_SELECTION } : previous.selection;
    const nextSelection = { ...base, ...change };

    let nextPreviewProps = previous.previewProps;
    if (change.part && nextSelection.doc) {
      const targetDoc = previous.documents[nextSelection.doc];
      if (targetDoc?.kind === "component" && isObject(targetDoc.raw.component)) {
        const docPreview = previous.previewProps[nextSelection.doc] ?? {};
        const reveal = revealPartProps(targetDoc.raw.component, change.part, docPreview);
        if (reveal) {
          nextPreviewProps = {
            ...previous.previewProps,
            [nextSelection.doc]: { ...docPreview, ...reveal },
          };
        }
      }
    }

    const nextDocObj = docChanged && nextSelection.doc ? previous.documents[nextSelection.doc] : undefined;
    const timelineChanged = !docChanged && change.timeline !== undefined && change.timeline !== previous.selection.timeline;
    const keepPlayingOnDocSwitch =
      docChanged &&
      previous.area === "animations" &&
      previous.playing &&
      hasPlayableTimeline(nextDocObj);
    const keepPlayingOnTimelineSwitch = timelineChanged && previous.playing;
    const nextBottomTab = docChanged
      ? change.timeline
        ? "timeline"
        : defaultComponentBottomTab(nextDocObj)
      : previous.componentBottomTab;

    const nextSidebarFocus: SidebarFocus =
      (change.part !== undefined && change.part !== null) || (change.node !== undefined && change.node !== null)
        ? "outline"
        : docChanged
          ? "library"
          : previous.sidebarFocus;

    return {
      selection: nextSelection,
      sidebarFocus: nextSidebarFocus,
      previewProps: nextPreviewProps,
      menu: null,
      ...(docChanged
        ? {
            frame: 0,
            playing: keepPlayingOnDocSwitch,
            hoveredPart: null,
            componentPreview: null,
            componentBottomTab: nextBottomTab,
            scene3dStage: { mode: "pose", fromState: null, toState: null, action: null },
          }
        : timelineChanged
          ? { frame: 0, playing: keepPlayingOnTimelineSwitch }
          : {}),
    };
  });
}

/** Switches between Components, Animations, Theme, and Explore workspaces while preserving relevant context. */
export function switchArea(targetArea: Area): void {
  if (targetArea === "explore") {
    update({ area: "explore", playing: false, componentPreview: null, sidebarQuery: "", sidebarFocus: "library" });
    return;
  }
  const { documents, selection } = state;
  const currentDoc = selection.doc ? documents[selection.doc] : undefined;
  const currentCompTimelines =
    currentDoc?.kind === "component" && isObject(currentDoc.raw.component) && isObject(currentDoc.raw.component.timelines)
      ? Object.keys(currentDoc.raw.component.timelines)
      : [];
  if (targetArea === "animations" && currentDoc?.kind === "component" && currentCompTimelines.length > 0) {
    update({ area: "animations", frame: 0, playing: false, componentPreview: null, sidebarQuery: "", sidebarFocus: "library" });
    select({ timeline: selection.timeline ?? currentCompTimelines[0]!, track: null, key: null, cue: null });
    return;
  }
  if (targetArea === "components" && currentDoc?.kind === "component") {
    update({ area: "components", playing: false, sidebarQuery: "", sidebarFocus: "library" });
    return;
  }
  const kind = targetArea === "components" ? "component" : targetArea === "animations" ? "animation" : null;
  const first = kind
    ? Object.values(documents)
        .filter((document) => document.kind === kind)
        .map((document) => document.name)
        .sort()[0] ?? null
    : null;
  update({ area: targetArea, sidebarQuery: "", sidebarFocus: "library" });
  if (targetArea !== "theme") select({ doc: first });
}

let previewRunSeq = 1;

/** Plays (or replays) a component timeline directly on the live Components canvas without navigating away. */
export function previewComponentTimeline(
  doc: string,
  timeline: string,
  opts?: { targetKey?: string | null; loop?: boolean; toggleIfPlaying?: boolean },
): void {
  update((previous) => {
    const cur = previous.componentPreview;
    const targetKey = opts?.targetKey ?? null;
    if (
      opts?.toggleIfPlaying &&
      cur &&
      cur.doc === doc &&
      cur.timeline === timeline &&
      cur.playing &&
      cur.targetKey === targetKey
    ) {
      return { componentPreview: { ...cur, playing: false } };
    }
    const loop = opts?.loop ?? previous.loop;
    return {
      componentPreview: {
        doc,
        timeline,
        playing: true,
        loop,
        runId: ++previewRunSeq,
        targetKey,
      },
      // Keep selection.timeline synced so the active timeline pill stays highlighted.
      selection: previous.selection.doc === doc ? { ...previous.selection, timeline } : previous.selection,
    };
  });
}

/** Stops any running in-place component timeline preview and returns surfaces to their live state. */
export function stopComponentTimelinePreview(): void {
  update((previous) => (previous.componentPreview ? { componentPreview: null } : {}));
}

/** Marks the active in-place timeline preview as finished when a one-shot completes. */
export function finishComponentTimelinePreview(runId: number): void {
  update((previous) => {
    if (!previous.componentPreview || previous.componentPreview.runId !== runId || !previous.componentPreview.playing) return {};
    return { componentPreview: { ...previous.componentPreview, playing: false } };
  });
}

/** Fires a trigger live on mounted DomComponent instances on the canvas with its resolved params & blend options. */
export function triggerComponentTest(
  doc: string,
  payload: Omit<ComponentTriggerRun, "doc" | "runId">,
): void {
  update((previous) => ({
    componentPreview: null,
    playing: false,
    selection: previous.selection.doc === doc ? { ...previous.selection, state: null } : previous.selection,
    componentTriggerRun: {
      doc,
      ...payload,
      runId: ++previewRunSeq,
    },
  }));
}

/** Opens a component's timeline in the inline Bottom Timeline tab right inside Components. */
export function openComponentTimelineEditor(doc: string, timeline: string): void {
  update((previous) => ({
    area: "components",
    componentBottomTab: "timeline",
    componentPreview: null,
    frame: 0,
    playing: false,
    selection: {
      ...(previous.selection.doc === doc ? previous.selection : EMPTY_SELECTION),
      doc,
      timeline,
      track: null,
      key: null,
      cue: null,
    },
  }));
}

function findScene3DNode(nodes: Json | undefined, target: string): boolean {
  if (!Array.isArray(nodes)) return false;
  for (const node of nodes) {
    if (!isObject(node)) continue;
    if (node.name === target) return true;
    if (findScene3DNode(node.children, target)) return true;
  }
  return false;
}

/** The selection with anything that no longer exists (after an undo, a delete or an agent's change) dropped. */
function validSelection(selection: Selection, documents: Record<string, WorkspaceDocument>): Selection {
  const document = selection.doc ? documents[selection.doc] : undefined;
  if (!document) return EMPTY_SELECTION;
  const next = { ...selection };
  const component = document.raw.component as JsonObject | undefined;
  if (component) {
    const states = (component.states ?? {}) as JsonObject;
    if (next.state && !(next.state in states)) next.state = null;
    if (next.part && !findPart(component, next.part)) next.part = null;
  }
  const scene3d = isObject(document.raw.scene3d) ? (document.raw.scene3d as JsonObject) : undefined;
  if (scene3d) {
    const states = isObject(scene3d.states) ? (scene3d.states as JsonObject) : {};
    if (next.state && !(next.state in states)) next.state = null;
    if (next.part && !findScene3DNode(scene3d.nodes, next.part)) next.part = null;
  }
  const nodes = isObject(document.raw.nodes) ? (document.raw.nodes as JsonObject) : {};
  const targets = isObject(document.raw.targets) ? (document.raw.targets as JsonObject) : {};
  if (next.node && !(next.node in nodes) && !(next.node in targets)) next.node = null;
  const timelines = ((component ? component.timelines : document.raw.timelines) ?? {}) as Record<string, JsonObject>;
  if (next.timeline && !timelines[next.timeline]) next.timeline = null;
  const timeline = timelines[next.timeline ?? Object.keys(timelines)[0] ?? ""];
  const tracks = (timeline?.tracks ?? []) as JsonObject[];
  if (next.track !== null && !tracks[next.track]) Object.assign(next, { track: null, key: null });
  if (next.track !== null && next.key !== null && !(tracks[next.track]!.keys as Json[])[next.key]) next.key = null;
  if (next.cue !== null && !((timeline?.cues ?? []) as Json[])[next.cue]) next.cue = null;
  return next;
}

/** Resolves the restored area, selection, and 3D stage against the loaded workspace documents. */
export function resolveRestoredView(
  saved: Pick<StudioState, "area" | "selection" | "scene3dStage">,
  documents: Record<string, WorkspaceDocument>,
): Pick<StudioState, "area" | "selection" | "scene3dStage"> {
  const area = saved.area;
  let selection: Selection;
  if (area === "theme" || area === "explore") {
    selection = saved.selection.doc && documents[saved.selection.doc] ? validSelection(saved.selection, documents) : EMPTY_SELECTION;
  } else if (saved.selection.doc && documents[saved.selection.doc]) {
    selection = validSelection(saved.selection, documents);
  } else {
    const preferredKind = area === "animations" ? "animation" : "component";
    const first =
      Object.values(documents)
        .filter((document) => document.kind === preferredKind)
        .sort((a, b) => a.name.localeCompare(b.name))[0]?.name ??
      Object.keys(documents).sort()[0] ??
      null;
    selection = { ...EMPTY_SELECTION, doc: first };
  }

  let scene3dStage = DEFAULT_SCENE3D_STAGE;
  const activeDoc = selection.doc ? documents[selection.doc] : undefined;
  const scene3d = activeDoc && isObject(activeDoc.raw.scene3d) ? (activeDoc.raw.scene3d as JsonObject) : undefined;
  if (scene3d) {
    const states = isObject(scene3d.states) ? scene3d.states : {};
    const actions = isObject(scene3d.actions) ? scene3d.actions : {};
    const fromState = saved.scene3dStage.fromState && saved.scene3dStage.fromState in states ? saved.scene3dStage.fromState : null;
    const toState = saved.scene3dStage.toState && saved.scene3dStage.toState in states ? saved.scene3dStage.toState : null;
    const action = saved.scene3dStage.action && saved.scene3dStage.action in actions ? saved.scene3dStage.action : null;
    const mode =
      saved.scene3dStage.mode === "transition" && fromState && toState
        ? "transition"
        : saved.scene3dStage.mode === "action" && action
          ? "action"
          : "pose";
    scene3dStage = { mode, fromState, toState, action };
  }

  return { area, selection, scene3dStage };
}

/** Computes how the Studio canvas should focus so the user watches an agent build live. */
export function agentFollowUpdate(
  previous: Pick<StudioState, "area" | "selection" | "frame" | "followAgent">,
  documents: Record<string, WorkspaceDocument>,
  status: Status,
  changedNames: string[],
): Partial<StudioState> {
  const latest = status.staged.changes.at(-1);
  const cmd = latest?.command ?? "";
  const args = latest?.args ?? {};
  const targetDocName =
    (typeof args.doc === "string" && documents[args.doc] ? args.doc : null) ??
    (typeof args.name === "string" && documents[args.name] ? args.name : null) ??
    (typeof args.as === "string" && documents[args.as] ? args.as : null) ??
    changedNames.find((name) => Boolean(documents[name])) ??
    null;

  if (!targetDocName) return {};
  const docObj = documents[targetDocName]!;
  const activity = {
    doc: targetDocName,
    label: latest?.label ?? `Updated ${targetDocName}`,
    command: cmd || "agent.edit",
    at: Date.now(),
  };

  if (!previous.followAgent) return { agentActivity: activity };

  const isComponentTimelineCmd =
    docObj.kind === "component" &&
    /Timeline|Track|Cue/.test(cmd);
  const nextArea: Area =
    docObj.kind === "component"
      ? isComponentTimelineCmd
        ? "animations"
        : "components"
      : "animations";

  const docChanged = previous.selection.doc !== targetDocName;
  const baseSel: Selection = docChanged ? { ...EMPTY_SELECTION, doc: targetDocName } : { ...previous.selection, doc: targetDocName };

  if (typeof args.part === "string") baseSel.part = args.part;
  else if (cmd.startsWith("scene3d.") && cmd !== "scene3d.create" && typeof args.name === "string") baseSel.part = args.name;

  if (typeof args.state === "string") baseSel.state = args.state;
  else if (typeof args.to === "string" && cmd === "component.renameState") baseSel.state = args.to;

  if (typeof args.timeline === "string") baseSel.timeline = args.timeline;
  else if (isComponentTimelineCmd && !baseSel.timeline) {
    const tls = isObject(docObj.raw.component) && isObject(docObj.raw.component.timelines) ? Object.keys(docObj.raw.component.timelines) : [];
    baseSel.timeline = tls[0] ?? null;
  }

  let nextFrame = docChanged ? 0 : previous.frame;
  if (typeof args.at === "number" && Number.isFinite(args.at)) {
    nextFrame = args.at;
  } else if (Array.isArray(args.keys) && args.keys.length > 0) {
    const lastKey = args.keys[args.keys.length - 1];
    if (Array.isArray(lastKey) && typeof lastKey[0] === "number" && Number.isFinite(lastKey[0])) {
      nextFrame = lastKey[0];
    }
  }

  return {
    area: nextArea,
    selection: validSelection(baseSel, documents),
    frame: nextFrame,
    playing: false,
    agentActivity: activity,
    ...(docChanged ? { hoveredPart: null, scene3dStage: { mode: "pose", fromState: null, toState: null, action: null } } : {}),
  };
}

function applyDocuments(documents: Record<string, WorkspaceDocument | null>, status: Status, source?: string): void {
  const changedNames = Object.keys(documents);
  update((previous) => {
    const next = { ...previous.documents };
    for (const [name, document] of Object.entries(documents)) {
      if (document) next[name] = document;
      else delete next[name];
    }
    const clearDraft = previous.draft && changedNames.includes(previous.draft.doc) ? { draft: null } : {};
    const baseStatus = { canUndo: status.canUndo, canRedo: status.canRedo, undoLabel: status.undoLabel, dirty: status.dirty, staged: status.staged };
    if (source === "agent" && changedNames.length > 0) {
      const follow = agentFollowUpdate(previous, next, status, changedNames);
      return {
        documents: next,
        status: baseStatus,
        selection: follow.selection ?? validSelection(previous.selection, next),
        ...follow,
        ...clearDraft,
      };
    }
    const selection = validSelection(previous.selection, next);
    return { documents: next, status: baseStatus, selection, ...clearDraft };
  });
  if (source === "agent" && changedNames.length > 0 && typeof window !== "undefined") {
    window.clearTimeout(agentActivityTimer);
    agentActivityTimer = window.setTimeout(() => update({ agentActivity: null }), 4500);
  }
}

async function post(path: string, body?: unknown): Promise<{ ok: boolean; json: Record<string, unknown> }> {
  const response = await fetch(apiUrl(path), { method: "POST", cache: "no-store", body: body === undefined ? null : JSON.stringify(body) });
  return { ok: response.ok, json: (await response.json()) as Record<string, unknown> };
}

type WorkspaceSnapshot = Status & {
  version?: string;
  bootId?: string;
  installMode?: "repo" | "npx" | "global" | "local";
  devReload?: boolean;
  documents: WorkspaceDocument[];
  theme: JsonObject | null;
  commands: CommandSpec[];
  update?: StudioUpdateInfo | null;
};

function resolveEffectiveUpdate(snapshot: WorkspaceSnapshot): StudioUpdateInfo | null {
  if (snapshot.update?.updateAvailable) return snapshot.update;
  if (snapshot.version && isNewerSemver(STUDIO_UI_VERSION, snapshot.version)) {
    return {
      current: snapshot.version,
      latest: STUDIO_UI_VERSION,
      updateAvailable: true,
      upgradeCommand: "npx -y agimator@latest studio",
      ...(snapshot.installMode ? { installMode: snapshot.installMode } : {}),
      bridgeMismatch: true,
    };
  }
  return null;
}

function applyLoadedSnapshot(snapshot: WorkspaceSnapshot, connection: BridgeConnection): void {
  const documents = Object.fromEntries(snapshot.documents.map((document) => [document.name, document]));
  const theme = snapshot.theme ? (checkTheme(snapshot.theme).theme ?? null) : null;
  const restored = resolveRestoredView(state, documents);
  const restoredDoc = restored.selection.doc ? documents[restored.selection.doc] : undefined;
  if (snapshot.bootId) lastBootId = snapshot.bootId;
  update({
    loaded: true,
    connection,
    bridgeVersion: snapshot.version ?? null,
    bridgeUpdating: false,
    updateInfo: resolveEffectiveUpdate(snapshot),
    documents,
    theme,
    themeRaw: snapshot.theme,
    commands: snapshot.commands,
    status: snapshot,
    area: restored.area,
    selection: restored.selection,
    scene3dStage: restored.scene3dStage,
    componentBottomTab: defaultComponentBottomTab(restoredDoc),
  });
}

function detachEvents(): void {
  activeEvents?.close();
  activeEvents = null;
}

function attachEvents(): void {
  detachEvents();
  const events = new EventSource(apiUrl("/api/events"));
  activeEvents = events;
  events.addEventListener("hello", (message) => {
    try {
      const payload = JSON.parse((message as MessageEvent<string>).data) as {
        bootId?: string;
        version?: string;
        devReload?: boolean;
      };
      if (payload.version && payload.version !== state.bridgeVersion) {
        update({ bridgeVersion: payload.version });
      }
      if (payload.bootId) {
        const restarted = lastBootId !== null && lastBootId !== payload.bootId;
        lastBootId = payload.bootId;
        if (restarted) {
          if (state.connection.mode === "local-server" && typeof window !== "undefined") {
            window.location.reload();
            return;
          }
          update({ bridgeUpdating: false });
          void load();
          toast(`Reconnected to Agimator bridge${payload.version ? ` v${payload.version}` : ""}`);
        }
      }
    } catch {
      // ignore malformed hello payload
    }
  });
  events.addEventListener("reload", (message) => {
    if (state.connection.mode !== "local-server") return;
    try {
      const payload = JSON.parse((message as MessageEvent<string>).data) as { file?: string; cssOnly?: boolean };
      if (payload.cssOnly && payload.file) {
        hotSwapStylesheet(payload.file);
        return;
      }
    } catch {
      // fall through to full reload
    }
    if (typeof window !== "undefined") window.location.reload();
  });
  events.addEventListener("chat", (message) => chatEvent(JSON.parse((message as MessageEvent<string>).data) as { type: string } & Record<string, unknown>));
  events.addEventListener("providers", (message) => {
    const payload = JSON.parse((message as MessageEvent<string>).data) as ProviderPayload;
    applyProviderPayload(payload);
  });
  events.addEventListener("threads", (message) => {
    const payload = JSON.parse((message as MessageEvent<string>).data) as {
      activeThreadId?: string;
      threads?: ChatThreadSummary[];
    };
    if (Array.isArray(payload.threads)) {
      updateDock({
        threads: payload.threads,
        ...(payload.activeThreadId ? { activeThreadId: payload.activeThreadId } : {}),
      });
    }
  });
  events.addEventListener("theme", (message) => {
    const payload = JSON.parse((message as MessageEvent<string>).data) as Status & { theme: JsonObject | null };
    const nextTheme = payload.theme ? (checkTheme(payload.theme).theme ?? null) : null;
    update({
      theme: nextTheme,
      themeRaw: payload.theme,
      status: { canUndo: payload.canUndo, canRedo: payload.canRedo, undoLabel: payload.undoLabel, dirty: payload.dirty, staged: payload.staged },
    });
  });
  events.addEventListener("update", (message) => {
    const payload = JSON.parse((message as MessageEvent<string>).data) as StudioUpdateInfo;
    if (payload.updateAvailable) update({ updateInfo: payload });
  });
  events.addEventListener("workspace", (message) => {
    const payload = JSON.parse((message as MessageEvent<string>).data) as Status & { source?: string; documents: Record<string, WorkspaceDocument | null>; theme?: JsonObject | null };
    applyDocuments(payload.documents, payload, payload.source);
    if (payload.theme !== undefined) {
      const nextTheme = payload.theme ? (checkTheme(payload.theme).theme ?? null) : null;
      update({ theme: nextTheme, themeRaw: payload.theme });
    }
  });
}

async function fetchWorkspaceSnapshot(baseUrl: string, timeoutMs: number): Promise<WorkspaceSnapshot | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${baseUrl}/api/workspace`, { cache: "no-store", signal: controller.signal });
    if (!response.ok) return null;
    const ct = response.headers.get("content-type") ?? "";
    if (!ct.includes("application/json")) return null;
    return (await response.json()) as WorkspaceSnapshot;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function enterSandboxMode(bridgeUrl: string, error: string | null = null): void {
  detachEvents();
  apiBase = "";
  const snap = getSandbox().snapshot();
  applyLoadedSnapshot(snap, { mode: "sandbox", url: bridgeUrl, connecting: false, error });
  applyBrowserAgentSnapshot();
}

/** Forces a fresh npm update check against the connected local bridge. */
export async function checkBridgeUpdate(): Promise<StudioUpdateInfo | null> {
  if (state.connection.mode === "sandbox") return null;
  try {
    const { ok, json } = await post("/api/update/check");
    if (!ok) return null;
    const info = (json.update ?? null) as StudioUpdateInfo | null;
    const version = typeof json.version === "string" ? json.version : state.bridgeVersion;
    const effective =
      info?.updateAvailable
        ? info
        : version && isNewerSemver(STUDIO_UI_VERSION, version)
          ? { current: version, latest: STUDIO_UI_VERSION, updateAvailable: true, upgradeCommand: "npx -y agimator@latest studio", bridgeMismatch: true }
          : null;
    update({ bridgeVersion: version, updateInfo: effective });
    if (!effective) toast(`Agimator bridge is up to date${version ? ` (v${version})` : ""}`);
    return effective;
  } catch {
    return null;
  }
}

/** Upgrades and restarts the connected local Agimator bridge in place, then reconnects automatically. */
export async function applyBridgeUpdate(options: { force?: boolean } = {}): Promise<boolean> {
  if (state.connection.mode === "sandbox" || state.bridgeUpdating) return false;
  const fallbackCmd = state.updateInfo?.upgradeCommand ?? "npx -y agimator@latest studio";
  const previousBootId = lastBootId;
  const targetVersion = state.updateInfo?.latest ?? null;
  update({ bridgeUpdating: true });
  try {
    const response = await fetch(apiUrl("/api/update/apply"), {
      method: "POST",
      cache: "no-store",
      body: JSON.stringify({ force: options.force === true }),
    });
    const json = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      restarting?: boolean;
      rebuilt?: boolean;
      error?: string;
      dirty?: string[];
      command?: string;
      to?: string | null;
    };
    if (response.status === 409 && Array.isArray(json.dirty) && json.dirty.length > 0) {
      update({ bridgeUpdating: false });
      toast(`Save unsaved changes (⌘S) before updating (${json.dirty.join(", ")})`, "error");
      return false;
    }
    if (!response.ok || !json.ok) {
      update({ bridgeUpdating: false });
      const cmd = json.command || fallbackCmd;
      void copyTextToClipboard(cmd);
      toast(`${json.error ?? "Could not auto-update bridge"} — copied "${cmd}"`, "error");
      return false;
    }
    if (json.rebuilt && !json.restarting) {
      update({ bridgeUpdating: false });
      toast("Rebuilt Studio — reloading…");
      return true;
    }
    toast(`Updating bridge${targetVersion ? ` to v${targetVersion}` : ""} & restarting…`);
    // Poll until the newly spawned bridge answers with a fresh bootId (up to 30s)
    const base = apiBase;
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 600));
      const snap = await fetchWorkspaceSnapshot(base, 1500);
      if (snap && (!previousBootId || snap.bootId !== previousBootId)) {
        if (state.connection.mode === "local-server" && typeof window !== "undefined") {
          window.location.reload();
          return true;
        }
        applyLoadedSnapshot(snap, { ...state.connection, connecting: false, error: null });
        attachEvents();
        toast(`Agimator bridge updated${snap.version ? ` to v${snap.version}` : ""}`);
        return true;
      }
    }
    update({ bridgeUpdating: false });
    toast("Bridge is still restarting — refresh in a moment if it doesn't reconnect.", "error");
    return false;
  } catch (error) {
    update({ bridgeUpdating: false });
    void copyTextToClipboard(fallbackCmd);
    toast(`Update failed: ${(error as Error).message} — copied "${fallbackCmd}"`, "error");
    return false;
  }
}

/** Loads the workspace: checks `#share=` playground links first, then local server, loopback bridge, or Browser Sandbox. */
export async function load(): Promise<void> {
  const bridgeUrl = state.connection.url || DEFAULT_BRIDGE_URL;

  // 0. If a shared playground link (`/s/<id>`, `?id=...`, `#share=...`, or `?share=...`) is present, boot straight into it
  if (typeof window !== "undefined") {
    const shareId = extractShareId(window.location);
    const shareToken = shareId ? null : extractShareToken(window.location);
    if (shareId || shareToken) {
      try {
        const shared = shareId
          ? await fetchShortSharePayload(shareId)
          : await decodeSharePayload(shareToken!);
        apiBase = "";
        const snap = getSandbox().loadSharedDocument(shared.doc, shared.theme);
        applyLoadedSnapshot(snap, { mode: "sandbox", url: bridgeUrl, connecting: false, error: null });
        const targetArea: Area = shared.doc.kind === "component" ? "components" : "animations";
        update({
          area: targetArea,
          ...(shared.appearance ? { appearance: shared.appearance } : {}),
        });
        select({
          doc: shared.doc.name,
          ...(shared.state ? { state: shared.state } : {}),
          ...(shared.timeline ? { timeline: shared.timeline } : {}),
        });
        applyBrowserAgentSnapshot();
        toast(`Opened shared playground "${shared.doc.name}"`);
        return;
      } catch (error) {
        toast(`Couldn't open share link: ${(error as Error).message}`, "error");
      }
    }
  }

  const requestedArea =
    typeof window !== "undefined"
      ? window.location.pathname === "/explore" ||
        window.location.pathname === "/explore/" ||
        new URLSearchParams(window.location.search).get("area") === "explore"
        ? "explore"
        : null
      : null;

  const queryBridge = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("bridge") : null;

  // 1. If explicit ?bridge= was passed, try that first
  if (queryBridge) {
    const clean = normalizeBridgeUrl(queryBridge);
    const bridged = await fetchWorkspaceSnapshot(clean, 1500);
    if (bridged) {
      apiBase = clean;
      applyLoadedSnapshot(bridged, { mode: "bridge", url: clean, connecting: false, error: null });
      if (requestedArea) update({ area: requestedArea });
      void loadChat();
      attachEvents();
      return;
    }
  }

  // 2. Try same-origin local Studio server (http://127.0.0.1:4142/)
  const sameOrigin = await fetchWorkspaceSnapshot("", 1200);
  if (sameOrigin) {
    apiBase = "";
    applyLoadedSnapshot(sameOrigin, { mode: "local-server", url: window.location.origin, connecting: false, error: null });
    if (requestedArea) update({ area: requestedArea });
    void loadChat();
    attachEvents();
    return;
  }

  // 3. Hosted mode (e.g. https://agimator.com/studio): probe local loopback bridge automatically
  const loopback = await fetchWorkspaceSnapshot(bridgeUrl, 900);
  if (loopback) {
    apiBase = bridgeUrl;
    applyLoadedSnapshot(loopback, { mode: "bridge", url: bridgeUrl, connecting: false, error: null });
    if (requestedArea) update({ area: requestedArea });
    void loadChat();
    attachEvents();
    return;
  }

  // 4. No local bridge running yet -> boot cleanly in Browser Sandbox mode!
  enterSandboxMode(bridgeUrl, null);
  if (requestedArea) update({ area: requestedArea });
}

/**
 * Imports a creation from Explore into the active workspace (Browser Sandbox or connected local Studio server)
 * and opens it directly in Components or Animations for inspection and editing.
 */
export async function importExploreCreation(
  payload: SharePayload,
  opts?: { label?: string; asCopy?: boolean },
): Promise<boolean> {
  const targetArea: Area = payload.doc.kind === "component" ? "components" : "animations";
  if (state.connection.mode === "sandbox") {
    const { docName, reused, snapshot } = getSandbox().importSharedDocument(payload.doc, payload.theme, {
      asCopy: opts?.asCopy,
    });
    applyLoadedSnapshot(snapshot, state.connection);
    update({
      area: targetArea,
      ...(payload.appearance ? { appearance: payload.appearance } : {}),
    });
    select({
      doc: docName,
      ...(payload.state ? { state: payload.state } : {}),
      ...(payload.timeline ? { timeline: payload.timeline } : {}),
    });
    toast(
      reused
        ? `Opened "${docName}" from your library`
        : `Added "${docName}" to your library — ready to edit`,
    );
    return true;
  }

  try {
    const { ok, json } = await post("/api/import", {
      doc: payload.doc,
      ...(payload.theme ? { theme: payload.theme } : {}),
      ...(opts?.asCopy ? { asCopy: true } : {}),
    });
    if (!ok) {
      toast(String(json.error ?? "Couldn't add creation to your library"), "error");
      return false;
    }
    const docName = typeof json.name === "string" ? json.name : payload.doc.name;
    const reused = Boolean(json.reused);
    const docsPatch = (json.documents ?? {}) as Record<string, WorkspaceDocument | null>;
    if (json.theme) {
      const checked = checkTheme(json.theme);
      update({ themeRaw: json.theme as JsonObject, ...(checked.theme ? { theme: checked.theme } : {}) });
    }
    applyDocuments(docsPatch, json as unknown as Status, "import");
    update({
      area: targetArea,
      ...(payload.appearance ? { appearance: payload.appearance } : {}),
    });
    select({
      doc: docName,
      ...(payload.state ? { state: payload.state } : {}),
      ...(payload.timeline ? { timeline: payload.timeline } : {}),
    });
    toast(
      reused
        ? `Opened "${docName}" from your library`
        : `Added "${docName}" to your library — ready to edit (⌘S to save)`,
    );
    return true;
  } catch (error) {
    toast(`Couldn't add to library: ${(error as Error).message}`, "error");
    return false;
  }
}

/** Connects hosted Studio (e.g. agimator.com/studio) to a running local `npx agimator studio` bridge. */
export async function connectBridge(rawUrl: string): Promise<boolean> {
  const clean = normalizeBridgeUrl(rawUrl || DEFAULT_BRIDGE_URL);
  if (!/^https?:\/\//i.test(clean)) {
    update({ connection: { ...state.connection, error: "Enter an http:// or https:// URL (e.g. http://127.0.0.1:4142)" } });
    return false;
  }
  update({ connection: { ...state.connection, url: clean, connecting: true, error: null } });
  const snap = await fetchWorkspaceSnapshot(clean, 2500);
  if (!snap) {
    update({
      connection: {
        ...state.connection,
        url: clean,
        connecting: false,
        error: `Couldn't reach ${clean}. Start the bridge with "npx agimator studio" first.`,
      },
    });
    return false;
  }
  try {
    localStorage.setItem(BRIDGE_STORAGE_KEY, clean);
  } catch {
    // ignore
  }
  apiBase = clean;
  applyLoadedSnapshot(snap, { mode: "bridge", url: clean, connecting: false, error: null });
  void loadChat();
  attachEvents();
  toast(`Connected to local bridge (${clean})`);
  return true;
}

/** Disconnects from a local bridge and returns to Browser Sandbox mode. */
export function disconnectBridge(): void {
  enterSandboxMode(state.connection.url || DEFAULT_BRIDGE_URL, null);
  toast("Switched to Browser Sandbox");
}

/** Resets Browser Sandbox starter documents & theme back to defaults. */
export function resetSandbox(): void {
  if (state.connection.mode !== "sandbox") return;
  const snap = getSandbox().reset();
  applyLoadedSnapshot(snap, state.connection);
  toast("Reset Browser Sandbox to starter demos");
}

/** Runs a command on the server (or in Browser Sandbox). Returns its result, or undefined when refused. */
export async function run(command: string, args: Record<string, Json>): Promise<{ result?: Json } | undefined> {
  if (state.connection.mode === "sandbox") {
    const outcome = getSandbox().run(command, args);
    if (!outcome.ok) {
      toast(outcome.error, "error");
      return undefined;
    }
    applyDocuments(outcome.documents, outcome.status);
    return { result: outcome.result };
  }
  const { ok, json } = await post("/api/run", { command, args });
  if (!ok) {
    toast(String(json.error ?? "Refused"), "error");
    return undefined;
  }
  applyDocuments(json.documents as Record<string, WorkspaceDocument | null>, json as unknown as Status);
  return { result: json.result as Json | undefined };
}

export async function undo(): Promise<void> {
  if (state.connection.mode === "sandbox") {
    const outcome = getSandbox().undo();
    applyDocuments(outcome.documents, outcome.status);
    update({ themeRaw: outcome.theme, theme: outcome.theme ? (checkTheme(outcome.theme).theme ?? null) : null });
    return;
  }
  const { json } = await post("/api/undo");
  applyDocuments(json.documents as Record<string, WorkspaceDocument | null>, json as unknown as Status);
  if (json.theme !== undefined) {
    const rawTheme = json.theme as JsonObject | null;
    update({ themeRaw: rawTheme, theme: rawTheme ? (checkTheme(rawTheme).theme ?? null) : null });
  }
}

export async function redo(): Promise<void> {
  if (state.connection.mode === "sandbox") {
    const outcome = getSandbox().redo();
    applyDocuments(outcome.documents, outcome.status);
    update({ themeRaw: outcome.theme, theme: outcome.theme ? (checkTheme(outcome.theme).theme ?? null) : null });
    return;
  }
  const { json } = await post("/api/redo");
  applyDocuments(json.documents as Record<string, WorkspaceDocument | null>, json as unknown as Status);
  if (json.theme !== undefined) {
    const rawTheme = json.theme as JsonObject | null;
    update({ themeRaw: rawTheme, theme: rawTheme ? (checkTheme(rawTheme).theme ?? null) : null });
  }
}

/** Validates and commits a full theme mutation to the server (or Browser Sandbox). */
export async function updateTheme(mutate: (draft: JsonObject) => void, label = "Edit theme"): Promise<boolean> {
  const base = state.themeRaw;
  if (!base) {
    toast("No theme loaded", "error");
    return false;
  }
  const next = JSON.parse(JSON.stringify(base)) as JsonObject;
  mutate(next);
  const checked = checkTheme(next);
  if (checked.issues.length > 0 || !checked.theme) {
    const first = checked.issues[0];
    toast(first ? `${first.path || "Theme"}: ${first.message}` : "Invalid theme change", "error");
    return false;
  }
  update({ theme: checked.theme, themeRaw: next });
  if (state.connection.mode === "sandbox") {
    const outcome = getSandbox().setTheme(next, label);
    if (!outcome.ok) {
      toast(outcome.error, "error");
      update({ theme: checkTheme(base).theme ?? null, themeRaw: base });
      return false;
    }
    update({ theme: checked.theme, themeRaw: outcome.theme ?? next, status: outcome.status });
    return true;
  }
  const { ok, json } = await post("/api/theme", { theme: next, label });
  if (!ok) {
    toast(String(json.error ?? "Theme update refused"), "error");
    const revert = checkTheme(base).theme ?? null;
    update({ theme: revert, themeRaw: base });
    return false;
  }
  const rawTheme = (json.theme as JsonObject | null) ?? next;
  const confirmed = checkTheme(rawTheme).theme ?? checked.theme;
  update({
    theme: confirmed,
    themeRaw: rawTheme,
    status: {
      canUndo: Boolean(json.canUndo),
      canRedo: Boolean(json.canRedo),
      undoLabel: (json.undoLabel as string | null) ?? null,
      dirty: (json.dirty as string[]) ?? state.status.dirty,
      staged: (json.staged as StagedSummary) ?? state.status.staged,
    },
  });
  return true;
}

/** Keeps the ticked staged changes (all of them when `keep` is true) or drops them all. Keeping is one undo step. */
export async function settleAgent(keep: boolean): Promise<void> {
  const { staged } = state.status;
  const ids = keep ? staged.changes.map((change) => change.id).filter((id) => !state.dock.unticked.includes(id)) : [];
  const { ok, json } = await post("/api/agent/settle", { keep: ids });
  if (!ok) return toast(String(json.error ?? "Couldn't settle the changes"), "error");
  applyDocuments(json.documents as Record<string, WorkspaceDocument | null>, json as unknown as Status);
  updateDock({ unticked: [] });
  toast(ids.length === 0 ? "Discarded the agent's changes" : `Applied ${ids.length} change${ids.length === 1 ? "" : "s"}`);
}

export function updateDock(change: Partial<DockState>): void {
  update((previous) => ({ dock: { ...previous.dock, ...change } }));
}

/** Opens the Agent dock and optionally prefills a prompt (or sends immediately if requested). */
export function askAgent(prompt: string, autoSend = false, opts?: { scope?: ChatScope }): void {
  const trimmed = prompt.trim();
  const nextScope = opts?.scope ?? state.dock.scope;
  updateDock({ open: true, scope: nextScope, draft: autoSend && state.dock.available ? "" : trimmed });
  update({ rightTab: "agent" });
  if (autoSend && trimmed) {
    if (state.dock.available) {
      void sendChat(trimmed, { scope: nextScope });
    } else if (!state.dock.available) {
      const withContext = `[${selectionContext(nextScope)}] ${trimmed}`;
      void navigator.clipboard?.writeText(withContext).then(
        () => toast("Copied prompt for Claude Code — paste it in your MCP session!"),
        () => toast("Prefilled in Agent Dock"),
      );
    }
  }
}

/** Builds a clean, natural creation prompt from the New Document popup. */
export function buildCreatePrompt(options: { kind: CreateKind; description: string; name?: string }): string {
  const description = options.description.trim();
  const name = options.name?.trim();
  const kindLabel =
    options.kind === "scene3d"
      ? "3D scene"
      : options.kind === "animation"
        ? "2D animation"
        : "component";
  if (name) return `Create a new ${kindLabel} named "${name}": ${description}`;
  return `Create a new ${kindLabel}: ${description}`;
}

/** Starts a detached workspace chat to build a brand new component, 2D animation, or 3D scene via the Agent. */
export async function createWithAgent(options: {
  kind: CreateKind;
  description: string;
  name?: string;
  freshChat?: boolean;
  attachments?: ChatAttachment[];
}): Promise<boolean> {
  const description = options.description.trim();
  const attachments = options.attachments ?? [];
  if (!description && attachments.length === 0) return false;
  const prompt = buildCreatePrompt({
    kind: options.kind,
    description: description || "Match the attached reference image(s).",
    name: options.name,
  });
  const freshChat = options.freshChat ?? true;

  if (!state.dock.available) {
    updateDock({ open: true, scope: "workspace", authOpen: true, draft: prompt });
    update({ rightTab: "agent" });
    toast("Sign in to Claude, ChatGPT, or Google to create with the agent");
    return false;
  }

  if (freshChat && (state.dock.items.length > 0 || state.dock.busy)) {
    await createChatThread({ scope: "workspace" });
  } else {
    updateDock({ scope: "workspace" });
  }
  updateDock({ open: true, draft: "" });
  update({ rightTab: "agent" });
  await sendChat(prompt, { scope: "workspace", attachments });
  return true;
}

/** Runs an ordered batch of editor commands as undoable edits, stopping on the first refusal. */
export async function runSteps(steps: Array<{ command: string; args?: Record<string, Json> }>): Promise<boolean> {
  for (const step of steps) {
    const outcome = await run(step.command, step.args ?? {});
    if (!outcome) return false;
  }
  return true;
}

/** Presents a live interactive widget in the Agent Dock (synced via server when available). */
export async function presentLocalWidget(widget: AgentWidget): Promise<void> {
  updateDock({ open: true });
  update({ rightTab: "agent" });
  if (state.connection.mode === "sandbox") {
    chatEvent({ type: "widget", id: `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, widget });
    return;
  }
  try {
    const { ok, json } = await post("/api/agent/widget", { widget });
    if (ok) return;
    toast(String(json.error ?? "Couldn't present widget"), "error");
  } catch {
    chatEvent({ type: "widget", id: `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, widget });
  }
}

/** Dismisses a widget from the Agent Dock and removes it from the persisted thread transcript. */
export async function dismissWidget(id: string): Promise<void> {
  if (!id) return;
  chatEvent({ type: "widget-removed", id });
  if (state.connection.mode === "sandbox") {
    getBrowserAgent().removeWidget(id);
    return;
  }
  if (id.startsWith("local_")) return;
  try {
    await post("/api/agent/widget/remove", { id });
  } catch {
    // Already dismissed locally; ignore transient network errors.
  }
}

/** Sends a document to any connected iOS/Android live preview devices. */
export async function sendToDevice(doc: string): Promise<void> {
  const { ok, json } = await post("/api/devices/send", { doc });
  if (!ok) return toast(String(json.error ?? "Couldn't send to device"), "error");
  const listeners = Number(json.listeners ?? 0);
  toast(listeners > 0 ? `Sent ${doc} to ${listeners} device${listeners === 1 ? "" : "s"}` : `Sent ${doc} (no live devices listening)`);
}

export type ExportFormat = "agim" | "agent" | "bundle" | "swift" | "swiftui" | "typescript" | "react" | "vue" | "kotlin";

/** Copies text to the clipboard using Clipboard API with a synchronous textarea fallback. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback (e.g. Safari gesture expiry or non-HTTPS)
  }
  try {
    if (typeof document !== "undefined") {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok) return true;
    }
  } catch {
    // ignore
  }
  return false;
}

/** Encodes the active `.agim` document (and optionally theme) into a shareable Studio playground URL. */
export async function createShareLink(opts?: {
  doc?: string | null;
  includeTheme?: boolean;
  hosted?: boolean;
  copy?: boolean;
}): Promise<{ url: string; length: number; copied: boolean; payload: SharePayload; short: boolean } | null> {
  const docName = opts?.doc === undefined ? state.selection.doc : opts.doc;
  const docObj = docName ? state.documents[docName] : undefined;
  if (!docObj) {
    toast("Select a component, animation, or 3D scene to share", "error");
    return null;
  }
  try {
    const prunedTheme = opts?.includeTheme ? pruneThemeForDocument(docObj.raw, state.themeRaw) : null;
    const payload: SharePayload = {
      v: 1,
      doc: docObj,
      ...(prunedTheme ? { theme: prunedTheme } : {}),
      appearance: state.appearance,
      ...(state.selection.state ? { state: state.selection.state } : {}),
      ...(state.selection.timeline ? { timeline: state.selection.timeline } : {}),
    };

    const hosted = opts?.hosted !== false || typeof window === "undefined";
    let url: string | null = null;
    let short = false;

    if (hosted) {
      const apiOrigin =
        typeof window !== "undefined" &&
        (window.location.hostname === "agimator.com" || window.location.hostname.endsWith(".agimator.com"))
          ? window.location.origin
          : HOSTED_ORIGIN;
      const minted = await createShortShareUrl(payload, apiOrigin);
      if (minted) {
        url = minted.url;
        short = true;
      }
    }

    if (!url) {
      const token = await encodeSharePayload(payload);
      const base = hosted
        ? HOSTED_STUDIO_URL
        : `${window.location.origin}${window.location.pathname}`;
      url = buildShareUrl(token, base);
    }

    let copied = false;
    if (opts?.copy !== false) {
      copied = await copyTextToClipboard(url);
      if (copied) {
        toast(
          short
            ? `Copied short link for ${docObj.name}`
            : `Copied share link for ${docObj.name} (${url.length.toLocaleString()} chars)`,
        );
      } else {
        toast("Couldn't access clipboard — copy the link from the Share box", "error");
      }
    }
    return { url, length: url.length, copied, payload, short };
  } catch (error) {
    toast(`Couldn't build share link: ${(error as Error).message}`, "error");
    return null;
  }
}

/** Downloads or copies a `.agim` file, an agent handoff prompt, a portable `.agim.bundle`, or generated Swift/TypeScript/Kotlin bindings. */
export async function exportDocument(
  format: ExportFormat,
  opts?: { doc?: string | null; copy?: boolean },
): Promise<void> {
  const doc = opts?.doc === undefined ? state.selection.doc : opts.doc;
  if (format !== "bundle" && format !== "agent" && !doc) {
    toast("Select a component or animation to export", "error");
    return;
  }
  if (format === "agent") {
    try {
      let text: string;
      let filename: string;
      if (doc) {
        const docObj = state.documents[doc];
        if (!docObj) {
          toast(`No document named "${doc}"`, "error");
          return;
        }
        const sourceText = formatDocumentText(JSON.stringify(docObj.raw));
        const sourcePath = `${docObj.kind === "component" ? "components" : "animations"}/${docObj.name}.agim`;
        text = agentBriefForDocument(docObj, { sourceText, sourcePath, theme: state.themeRaw });
        filename = `${docObj.name}.agent.md`;
      } else {
        const ws = new Workspace(Object.values(state.documents), state.themeRaw);
        text = agentBriefForWorkspace(ws);
        filename = "agimator.agent.md";
      }
      if (opts?.copy) {
        await navigator.clipboard.writeText(text);
        toast(doc ? `Copied ${doc} for agent` : "Copied workspace for agent");
        return;
      }
      const blob = new Blob([text], { type: "text/markdown; charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement("a");
      link.href = url;
      link.download = filename;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast(`Exported ${filename}`);
    } catch (error) {
      toast(`Export failed: ${(error as Error).message}`, "error");
    }
    return;
  }

  if (state.connection.mode === "sandbox") {
    if (format === "agim" || format === "bundle" || format === "react" || format === "vue" || format === "swiftui") {
      try {
        let text: string;
        let filename: string;
        if (format === "bundle") {
          const docs = doc ? { [doc]: state.documents[doc]!.raw } : Object.fromEntries(Object.values(state.documents).map((d) => [d.name, d.raw]));
          text = `${JSON.stringify({ bbaBundle: 0, version: "0.1.0", theme: state.themeRaw, documents: docs })}\n`;
          filename = doc ? `${doc}.agim.bundle` : "agimator.agim.bundle";
        } else {
          const docObj = doc ? state.documents[doc] : undefined;
          if (!docObj) {
            toast(`No document named "${String(doc)}"`, "error");
            return;
          }
          const sourceText = formatDocumentText(JSON.stringify(docObj.raw));
          if (format === "agim") {
            text = sourceText;
            filename = `${docObj.name}.agim`;
          } else {
            const checked = checkDocument(docObj.raw);
            if (!checked.doc) {
              toast(`Document "${docObj.name}" has validation issues`, "error");
              return;
            }
            const src = `${docObj.kind === "component" ? "components" : "animations"}/${docObj.name}.agim`;
            const pascal = docObj.name.replace(/(^|[-_])([a-zA-Z0-9])/g, (_, __, ch: string) => ch.toUpperCase());
            if (format === "react") {
              text = reactWrapperSource(checked.doc, src, sourceText);
              filename = `${pascal}.tsx`;
            } else if (format === "vue") {
              text = vueWrapperSource(checked.doc, src, sourceText);
              filename = `${pascal}.vue`;
            } else {
              text = swiftUIWrapperSource(checked.doc, src, sourceText);
              filename = `${pascal}View.swift`;
            }
          }
        }
        if (opts?.copy) {
          await navigator.clipboard.writeText(text);
          toast(`Copied ${filename}`);
          return;
        }
        const blob = new Blob([text], { type: "text/plain; charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = window.document.createElement("a");
        link.href = url;
        link.download = filename;
        window.document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        toast(`Exported ${filename}`);
      } catch (error) {
        toast(`Export failed: ${(error as Error).message}`, "error");
      }
      return;
    }
    toast("Connect a local bridge (`npx agimator studio`) for Swift / TypeScript / Kotlin codegen export", "error");
    return;
  }
  const params = new URLSearchParams({ format });
  if (doc) params.set("doc", doc);
  try {
    const response = await fetch(apiUrl(`/api/export?${params.toString()}`), { cache: "no-store" });
    const text = await response.text();
    if (!response.ok) {
      let message = "Export failed";
      try {
        message = String((JSON.parse(text) as { error?: string }).error ?? message);
      } catch {
        // non-JSON error
      }
      toast(message, "error");
      return;
    }
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disposition);
    const filename =
      match?.[1] ??
      (format === "bundle" ? (doc ? `${doc}.agim.bundle` : "agimator.agim.bundle") : `${doc}.${format}`);

    if (opts?.copy) {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${filename}`);
      return;
    }

    const blob = new Blob([text], { type: response.headers.get("Content-Type") ?? "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement("a");
    link.href = url;
    link.download = filename;
    window.document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast(`Exported ${filename}`);
  } catch (error) {
    toast(`Export failed: ${(error as Error).message}`, "error");
  }
}

/** Updates a live preview parameter override for an animation document. */
export function setParamOverride(docName: string, param: string, value: number): void {
  update((previous) => ({
    paramOverrides: {
      ...previous.paramOverrides,
      [docName]: { ...(previous.paramOverrides[docName] ?? {}), [param]: value },
    },
  }));
}

/** Resets live preview parameter overrides for an animation document. */
export function resetParamOverrides(docName: string): void {
  update((previous) => {
    const next = { ...previous.paramOverrides };
    delete next[docName];
    return { paramOverrides: next };
  });
}

/**
 * Sets one live preview prop override for a component. If the prop drives the component's
 * state machine (e.g. `mood` or `tint`) and a fixed state is currently forced in `selection.state`,
 * hands state control back to `Live (Machine)` (`state: null`) so the prop change is immediately visible.
 */
export function setComponentPreviewProp(docName: string, propName: string, value: Json): void {
  update((previous) => {
    const nextDocPreview = { ...(previous.previewProps[docName] ?? {}), [propName]: value };
    const doc = previous.documents[docName];
    const shouldReleaseForcedState =
      previous.selection.doc === docName &&
      previous.selection.state !== null &&
      doc?.kind === "component" &&
      isObject(doc.raw.component) &&
      propDrivesMachineState(doc.raw.component, propName, nextDocPreview as Record<string, string | number | boolean | string[]>);
    return {
      previewProps: {
        ...previous.previewProps,
        [docName]: nextDocPreview,
      },
      ...(shouldReleaseForcedState
        ? { selection: { ...previous.selection, state: null } }
        : {}),
    };
  });
}

/** Resets all live preview prop overrides for a component back to their declared defaults. */
export function resetComponentPreviewProps(docName: string): void {
  update((previous) => {
    if (!previous.previewProps[docName]) return {};
    const next = { ...previous.previewProps };
    delete next[docName];
    return { previewProps: next };
  });
}

/** Folds one streamed chat event into the dock's rows: text deltas join the last reply, a tool result fills in its call. */
export function chatItems(items: ChatItem[], event: { type: string } & Record<string, unknown>): ChatItem[] {
  const next = [...items];
  const trailingInsertIndex = () => {
    let index = next.length;
    while (index > 0) {
      const candidate = next[index - 1];
      if (candidate?.kind === "user" && candidate.pending) index--;
      else break;
    }
    return index;
  };
  if (event.type === "user") {
    const attachments = Array.isArray(event.attachments) ? (event.attachments as ChatAttachment[]) : undefined;
    const clientId = typeof event.clientId === "string" ? event.clientId : undefined;
    const confirmed: Extract<ChatItem, { kind: "user" }> = {
      kind: "user",
      text: String(event.text),
      context: String(event.context),
      ...(event.steer ? { steer: true } : {}),
      ...(attachments && attachments.length > 0 ? { attachments } : {}),
      ...(clientId ? { clientId } : {}),
    };
    const pendingIndex = next.findIndex(
      (item) =>
        item.kind === "user" &&
        item.pending &&
        (clientId ? item.clientId === clientId : item.text === confirmed.text),
    );
    if (pendingIndex >= 0) next[pendingIndex] = confirmed;
    else next.push(confirmed);
  } else if (event.type === "text") {
    const insertAt = trailingInsertIndex();
    const prev = insertAt > 0 ? next[insertAt - 1] : undefined;
    if (prev?.kind === "assistant") next[insertAt - 1] = { kind: "assistant", text: prev.text + String(event.delta) };
    else next.splice(insertAt, 0, { kind: "assistant", text: String(event.delta) });
  } else if (event.type === "tool") {
    const insertAt = trailingInsertIndex();
    next.splice(insertAt, 0, { kind: "tool", id: String(event.id), name: String(event.name), input: event.input as Json, status: "running" });
  } else if (event.type === "result") {
    const index = next.findIndex((item) => item.kind === "tool" && item.id === event.id);
    if (index >= 0) next[index] = { ...(next[index] as Extract<ChatItem, { kind: "tool" }>), status: event.ok ? "ok" : "error", text: String(event.text ?? ""), ...(event.image ? { image: String(event.image) } : {}) };
  } else if (event.type === "widget" && event.widget) {
    const id = String(event.id ?? `w_${next.length}`);
    if (!next.some((item) => item.kind === "widget" && item.id === id)) {
      next.push({ kind: "widget", id, widget: event.widget as AgentWidget });
    }
  } else if (event.type === "widget-removed" && typeof event.id === "string") {
    return next.filter((item) => !(item.kind === "widget" && item.id === event.id));
  } else if (event.type === "error") next.push({ kind: "error", text: String(event.message) });
  return next;
}

/** Applies one streamed chat event to the dock. */
export function chatEvent(event: { type: string } & Record<string, unknown>): void {
  update((previous) => {
    const items = chatItems(previous.dock.items, event);
    const hasPendingUser = items.some((item) => item.kind === "user" && item.pending);
    const busy =
      event.type === "done" || event.type === "error"
        ? hasPendingUser
        : previous.dock.busy || event.type === "user";
    return { dock: { ...previous.dock, items, busy } };
  });
}

interface ProviderPayload {
  available: boolean;
  reason: string;
  provider?: ProviderId | null;
  providerLabel?: string | null;
  method?: AuthMethod | null;
  model?: string | null;
  providers?: ProvidersSnapshot;
}

function applyProviderPayload(payload: ProviderPayload): void {
  const prevLogin = state.dock.login;
  const nextLogin = payload.providers?.login ?? null;
  if (nextLogin && nextLogin.id === prevLogin?.id && prevLogin?.status === "pending" && nextLogin.status === "success") {
    toast(nextLogin.message);
  }
  updateDock({
    available: payload.available,
    reason: payload.reason,
    provider: payload.provider ?? null,
    providerLabel: payload.providerLabel ?? null,
    method: payload.method ?? null,
    model: payload.model ?? null,
    ...(payload.providers
      ? { providers: payload.providers.providers, login: payload.providers.login, providersLoading: false, providersError: null }
      : {}),
  });
}

/** Loads active provider auth status, threads, and the active conversation so far. */
export async function loadChat(): Promise<void> {
  if (state.connection.mode === "sandbox") {
    applyBrowserAgentSnapshot();
    return;
  }
  const json = (await (await fetch(apiUrl("/api/agent/chat"), { cache: "no-store" })).json()) as ProviderPayload & {
    busy: boolean;
    transcript: Array<{ type: string } & Record<string, unknown>>;
    activeThreadId?: string;
    scope?: ChatScope;
    threads?: ChatThreadSummary[];
  };
  const items = json.transcript.reduce<ChatItem[]>((list, event) => chatItems(list, event), []);
  applyProviderPayload(json);
  updateDock({
    busy: json.busy,
    items,
    ...(json.activeThreadId ? { activeThreadId: json.activeThreadId } : {}),
    ...(json.scope ? { scope: json.scope } : {}),
    ...(Array.isArray(json.threads) ? { threads: json.threads } : {}),
  });
  if (!json.providers) {
    void refreshProviders(false);
  }
}

export async function createChatThread(opts?: { title?: string; scope?: ChatScope }): Promise<void> {
  if (state.connection.mode === "sandbox") {
    getBrowserAgent().createThread(opts);
    applyBrowserAgentSnapshot();
    return;
  }
  const { ok, json } = await post("/api/agent/threads", {
    ...(opts?.title ? { title: opts.title } : {}),
    ...(opts?.scope ? { scope: opts.scope } : {}),
  });
  if (!ok) {
    toast(String(json.error ?? "Couldn't create chat thread"), "error");
    return;
  }
  const transcript = Array.isArray(json.transcript)
    ? (json.transcript as Array<{ type: string } & Record<string, unknown>>)
    : [];
  const items = transcript.reduce<ChatItem[]>((list, event) => chatItems(list, event), []);
  updateDock({
    items,
    busy: Boolean(json.busy),
    activeThreadId: typeof json.activeThreadId === "string" ? json.activeThreadId : state.dock.activeThreadId,
    scope: (json.scope as ChatScope | undefined) ?? opts?.scope ?? state.dock.scope,
    ...(Array.isArray(json.threads) ? { threads: json.threads as ChatThreadSummary[] } : {}),
  });
}

export async function selectChatThread(id: string): Promise<void> {
  if (state.connection.mode === "sandbox") {
    getBrowserAgent().selectThread(id);
    applyBrowserAgentSnapshot();
    return;
  }
  const { ok, json } = await post("/api/agent/threads/select", { id });
  if (!ok) {
    toast(String(json.error ?? "Couldn't open chat thread"), "error");
    return;
  }
  const transcript = Array.isArray(json.transcript)
    ? (json.transcript as Array<{ type: string } & Record<string, unknown>>)
    : [];
  const items = transcript.reduce<ChatItem[]>((list, event) => chatItems(list, event), []);
  updateDock({
    items,
    busy: Boolean(json.busy),
    activeThreadId: typeof json.activeThreadId === "string" ? json.activeThreadId : id,
    scope: (json.scope as ChatScope | undefined) ?? state.dock.scope,
    ...(Array.isArray(json.threads) ? { threads: json.threads as ChatThreadSummary[] } : {}),
  });
}

export async function deleteChatThread(id: string): Promise<void> {
  if (state.connection.mode === "sandbox") {
    getBrowserAgent().deleteThread(id);
    applyBrowserAgentSnapshot();
    return;
  }
  const { ok, json } = await post("/api/agent/threads/delete", { id });
  if (!ok) {
    toast(String(json.error ?? "Couldn't delete chat thread"), "error");
    return;
  }
  const transcript = Array.isArray(json.transcript)
    ? (json.transcript as Array<{ type: string } & Record<string, unknown>>)
    : [];
  const items = transcript.reduce<ChatItem[]>((list, event) => chatItems(list, event), []);
  updateDock({
    items,
    busy: Boolean(json.busy),
    activeThreadId: typeof json.activeThreadId === "string" ? json.activeThreadId : null,
    scope: (json.scope as ChatScope | undefined) ?? state.dock.scope,
    ...(Array.isArray(json.threads) ? { threads: json.threads as ChatThreadSummary[] } : {}),
  });
}

export async function refreshProviders(force = false): Promise<void> {
  if (state.connection.mode === "sandbox") {
    applyProviderPayload(getBrowserAgent().auth.snapshot());
    return;
  }
  updateDock({ providersLoading: true });
  try {
    const response = await fetch(apiUrl(`/api/agent/providers${force ? "?refresh=1" : ""}`), { cache: "no-store" });
    if (response.status === 404) {
      updateDock({
        providersLoading: false,
        providersError: "The running Studio server is from an older build. Restart `npm run studio` (or `npm run editor`) to enable provider sign-in.",
      });
      return;
    }
    if (!response.ok) {
      updateDock({ providersLoading: false, providersError: `Couldn't load providers (${response.status}).` });
      return;
    }
    applyProviderPayload((await response.json()) as ProviderPayload);
  } catch {
    updateDock({ providersLoading: false, providersError: "Couldn't reach Studio server." });
  }
}

export async function selectProvider(
  provider: ProviderId,
  options: { model?: string; preferredMethod?: AuthMethod; googleCloudProject?: string } = {},
): Promise<boolean> {
  if (state.connection.mode === "sandbox") {
    applyProviderPayload(getBrowserAgent().auth.select(provider, options));
    return true;
  }
  const { ok, json } = await post("/api/agent/providers/select", { provider, ...options });
  if (!ok) {
    toast(String(json.error ?? "Couldn't switch provider"), "error");
    return false;
  }
  applyProviderPayload(json as unknown as ProviderPayload);
  return true;
}

export async function saveProviderKey(provider: ProviderId, apiKey: string, model?: string): Promise<boolean> {
  if (state.connection.mode === "sandbox") {
    applyProviderPayload(getBrowserAgent().auth.saveKey(provider, apiKey, model));
    const label = state.dock.providers.find((p) => p.id === provider)?.label ?? provider;
    toast(`Connected ${label} (saved in this browser only)`);
    return true;
  }
  const { ok, json } = await post("/api/agent/providers/key", { provider, apiKey, ...(model ? { model } : {}) });
  if (!ok) {
    toast(String(json.error ?? "Couldn't save API key"), "error");
    return false;
  }
  applyProviderPayload(json as unknown as ProviderPayload);
  const label = state.dock.providers.find((p) => p.id === provider)?.label ?? provider;
  toast(`Connected ${label} with API key`);
  return true;
}

export async function removeProviderKey(provider: ProviderId): Promise<void> {
  if (state.connection.mode === "sandbox") {
    applyProviderPayload(getBrowserAgent().auth.removeKey(provider));
    toast("Removed saved API key");
    return;
  }
  const { ok, json } = await post("/api/agent/providers/key/remove", { provider });
  if (!ok) return toast(String(json.error ?? "Couldn't remove API key"), "error");
  applyProviderPayload(json as unknown as ProviderPayload);
  toast("Removed saved API key");
}

export async function startProviderLogin(provider: ProviderId, forceSwitch = false): Promise<void> {
  const { ok, json } = await post("/api/agent/providers/login", { provider, forceSwitch });
  if (!ok) return toast(String(json.error ?? "Couldn't start sign-in"), "error");
  applyProviderPayload(json as unknown as ProviderPayload);
}

export async function cancelProviderLogin(): Promise<void> {
  const { ok, json } = await post("/api/agent/providers/login/cancel");
  if (!ok) return;
  applyProviderPayload(json as unknown as ProviderPayload);
}

export async function logoutProviderAccount(provider: ProviderId): Promise<void> {
  const { ok, json } = await post("/api/agent/providers/logout", { provider });
  if (!ok) return toast(String(json.error ?? "Couldn't sign out"), "error");
  applyProviderPayload(json as unknown as ProviderPayload);
  const label = state.dock.providers.find((p) => p.id === provider)?.label ?? provider;
  toast(`Signed out of ${label}`);
}

/** Formats the context header sent to the agent for either the active selection or detached workspace mode. */
export function formatChatContext(
  s: Pick<StudioState, "area" | "selection" | "appearance" | "frame" | "documents" | "scene3dStage"> & { dock: Pick<DockState, "scope"> },
  scopeOverride?: ChatScope,
): string {
  const scope = scopeOverride ?? s.dock.scope;
  const { selection, appearance, frame, documents, scene3dStage } = s;
  if (scope === "workspace") {
    return `new / workspace (no document attached), ${appearance} appearance`;
  }
  if (!selection.doc) return "nothing selected";
  const docObj = documents[selection.doc];
  const isScene3D = Boolean(docObj && typeof docObj.raw.scene3d === "object" && docObj.raw.scene3d !== null);
  const kind = isScene3D ? "scene3d" : (docObj?.kind ?? "document");
  const parts = [`${kind} ${selection.doc}`];
  if (selection.part) parts.push(`${isScene3D ? "3D node" : "part"} ${selection.part}`);
  if (selection.node) parts.push(`node ${selection.node}`);
  if (isScene3D) {
    if (scene3dStage.mode === "transition") {
      parts.push(`transition ${scene3dStage.fromState ?? "?"}→${scene3dStage.toState ?? "?"}, timeline ${selection.timeline ?? "auto"}, frame ${frame.toFixed(1)}`);
    } else if (scene3dStage.mode === "action") {
      parts.push(`action ${scene3dStage.action ?? "?"}, frame ${frame.toFixed(1)}`);
    } else if (selection.state) {
      parts.push(`pose state ${selection.state}`);
    }
  } else {
    if (selection.state) parts.push(`state ${selection.state}`);
    if (kind === "animation") parts.push(`timeline ${selection.timeline ?? "first"}, frame ${frame.toFixed(1)}`);
    if (kind === "component" && s.area === "animations") parts.push(`its timeline ${selection.timeline ?? "first"}, frame ${frame.toFixed(1)}`);
  }
  parts.push(`${appearance} appearance`);
  return parts.join(", ");
}

/** What the agent is told is selected (or workspace-level when detached). */
export function selectionContext(scopeOverride?: ChatScope): string {
  return formatChatContext(state, scopeOverride);
}

export async function sendChat(
  text: string,
  opts?: { scope?: ChatScope; context?: string; attachments?: ChatAttachment[] },
): Promise<void> {
  const trimmed = text.trim();
  const sentAttachments = opts?.attachments ?? [];
  if (!trimmed && sentAttachments.length === 0) return;
  const messageText = trimmed || "Use the attached reference image(s) to guide your design.";
  const context = opts?.context ?? selectionContext(opts?.scope);
  const clientId = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const wasBusy = state.dock.busy;

  // Render the user's message and working indicator immediately without waiting for the server round-trip.
  update((previous) => ({
    dock: {
      ...previous.dock,
      busy: true,
      items: [
        ...previous.dock.items,
        {
          kind: "user",
          text: messageText,
          context,
          ...(previous.dock.busy ? { steer: true } : {}),
          ...(sentAttachments.length > 0 ? { attachments: sentAttachments } : {}),
          clientId,
          pending: true,
        },
      ],
    },
  }));

  const rollback = () => {
    update((previous) => {
      const remaining = previous.dock.items.filter(
        (item) => !(item.kind === "user" && item.clientId === clientId && item.pending),
      );
      const hasOtherPending = remaining.some((item) => item.kind === "user" && item.pending);
      return {
        dock: {
          ...previous.dock,
          items: remaining,
          busy: wasBusy || hasOtherPending ? previous.dock.busy : false,
        },
      };
    });
  };

  if (state.connection.mode === "sandbox") {
    const agent = getBrowserAgent();
    const outcome = await agent.send(
      {
        text: messageText,
        context,
        clientId,
        ...(sentAttachments.length > 0 ? { attachments: sentAttachments } : {}),
      },
      getSandbox(),
      {
        onWorkspaceChange: (documents, status) => {
          applyDocuments(documents, status, "agent");
        },
        onThemeChange: (themeRaw, status) => {
          const nextTheme = themeRaw ? (checkTheme(themeRaw).theme ?? null) : null;
          update({ theme: nextTheme, themeRaw, status });
        },
        onWidget: () => {
          // Widget event is already emitted into chatEvent via onEvent.
        },
      },
      (event) => {
        chatEvent(event);
      },
    );
    if (!outcome.ok) {
      rollback();
      toast(outcome.error, "error");
      return;
    }
    updateDock({ threads: agent.summaries() });
    return;
  }

  let ok = false;
  let json: Record<string, unknown> = {};
  try {
    ({ ok, json } = await post("/api/agent/chat", {
      text: messageText,
      context,
      clientId,
      ...(sentAttachments.length > 0 ? { attachments: sentAttachments } : {}),
    }));
  } catch (error) {
    rollback();
    toast(`Couldn't reach the agent server: ${String(error)}`, "error");
    return;
  }

  if (!ok) {
    rollback();
    toast(String(json.error ?? "The agent couldn't start"), "error");
    return;
  }
  if (sentAttachments.length > 0) {
    if (typeof json.attachmentsCount !== "number") {
      toast("Running Studio server is from an older build and dropped your attached image(s). Save your work and restart `npm run studio`.", "error");
    } else if (json.attachmentsCount < sentAttachments.length) {
      toast(
        json.attachmentsCount === 0
          ? "Attached image(s) couldn't be processed by the Studio server."
          : `Only ${json.attachmentsCount} of ${sentAttachments.length} attached images were accepted.`,
        "error",
      );
    }
  }
}

export async function stopChat(): Promise<void> {
  if (state.connection.mode === "sandbox") {
    getBrowserAgent().stop();
    updateDock({ busy: false });
    return;
  }
  await post("/api/agent/chat/stop");
  updateDock({ busy: false });
}

export async function resetChat(opts?: { scope?: ChatScope }): Promise<void> {
  if (state.connection.mode === "sandbox") {
    getBrowserAgent().reset(opts?.scope);
    applyBrowserAgentSnapshot();
    return;
  }
  await post("/api/agent/chat/reset");
  updateDock({ items: [], busy: false, ...(opts?.scope ? { scope: opts.scope } : {}) });
}

export async function save(): Promise<void> {
  if (state.connection.mode === "sandbox") {
    const outcome = getSandbox().save();
    update({ status: outcome.status });
    toast("Saved to browser sandbox");
    return;
  }
  if (state.status.dirty.length === 0) return toast("All changes saved");
  const { json } = await post("/api/save");
  update({ status: json as unknown as Status });
  toast(`Saved ${(json.saved as string[]).join(", ")}`);
}

export function openMenu(event: { clientX: number; clientY: number; preventDefault(): void }, items: MenuItem[]): void {
  event.preventDefault();
  update({ menu: { x: event.clientX, y: event.clientY, items } });
}

/** Opens ⌘K, optionally straight at one command's arguments, prefilled. */
export function openPalette(command: string | null = null, args: Record<string, Json> = {}): void {
  update({ palette: { open: true, command, args }, menu: null });
}
