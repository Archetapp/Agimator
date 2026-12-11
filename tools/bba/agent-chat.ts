import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { checkTheme, type Theme } from "../../web/src/index.js";
import type { AgentWidget, Json } from "../../studio/core/index.js";
import { AgentBackend } from "./mcp-backend.js";
import { INSTRUCTIONS } from "./mcp-tools.js";
import {
  ProviderAuthManager,
  type AuthMethod,
  type ProviderId,
  type ProvidersSnapshot,
} from "./provider-auth.js";
import {
  runAntigravityCli,
  runClaudeApi,
  runClaudeCli,
  runCodexCli,
  runGeminiApi,
  runGeminiCli,
  runOpenAiApi,
  type CliSessionRef,
  type GeminiContent,
  type OpenAiMessage,
  type RunnerCallbacks,
} from "./provider-runners.js";

/** Default Claude model when none is selected. */
export const DOCK_MODEL = "claude-opus-5-5";

/** A reference image attached to a user chat message. */
export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
}

/** Lightweight metadata for a persisted Agent Dock chat thread. */
export interface ChatThreadSummary {
  id: string;
  title: string;
  scope: "selection" | "workspace";
  messageCount: number;
  updatedAt: number;
}

export interface ThreadsSnapshot {
  activeThreadId: string;
  threads: ChatThreadSummary[];
}

/** What the editor sees of a chat, streamed over /api/events. */
export type ChatEvent =
  | { type: "user"; text: string; context: string; steer?: boolean; attachments?: ChatAttachment[]; clientId?: string }
  | { type: "text"; delta: string }
  | { type: "tool"; id: string; name: string; input: Json }
  | { type: "result"; id: string; ok: boolean; text: string; image?: string }
  | { type: "widget"; id: string; widget: AgentWidget }
  | { type: "widget-removed"; id: string }
  | { type: "done"; stop: string }
  | { type: "error"; message: string };

interface StoredThread {
  id: string;
  title: string;
  scope: "selection" | "workspace";
  updatedAt: number;
  transcript: ChatEvent[];
  cliSessions: Record<ProviderId, string | null>;
}

interface PersistedThreadsFile {
  version: 1;
  activeThreadId: string;
  threads: StoredThread[];
}

const MAX_STORED_THREADS = 25;
const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_DATA_LEN = 6_000_000;

/** Validates and normalizes incoming user image attachments. */
export function sanitizeAttachments(raw: unknown): ChatAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatAttachment[] = [];
  for (const item of raw) {
    if (out.length >= MAX_ATTACHMENTS) break;
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const dataUrl = typeof obj.dataUrl === "string" ? obj.dataUrl : "";
    if (!dataUrl || dataUrl.length > MAX_ATTACHMENT_DATA_LEN) continue;
    const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) continue;
    const mimeType = match[1] === "image/jpg" ? "image/jpeg" : match[1]!;
    const id = typeof obj.id === "string" && obj.id.trim()
      ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)
      : `img_${Date.now().toString(36)}_${out.length}`;
    const name = typeof obj.name === "string" && obj.name.trim()
      ? obj.name.trim().slice(0, 120)
      : `reference-${out.length + 1}.${mimeType.split("/")[1] ?? "png"}`;
    out.push({ id, name, mimeType, dataUrl });
  }
  return out;
}

function parseAttachmentBase64(att: ChatAttachment): { mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; data: string } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(att.dataUrl);
  if (!match) return null;
  const mimeType = (match[1] === "image/jpg" ? "image/jpeg" : match[1]) as "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  return { mimeType, data: match[2]! };
}

function writeAttachmentsToTmp(attachments: ChatAttachment[]): Array<{ name: string; path: string }> {
  if (attachments.length === 0) return [];
  const dir = join(tmpdir(), "agimator-attachments");
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    return [];
  }
  const saved: Array<{ name: string; path: string }> = [];
  for (const att of attachments) {
    const parsed = parseAttachmentBase64(att);
    if (!parsed) continue;
    const ext = parsed.mimeType === "image/jpeg" ? "jpg" : parsed.mimeType.split("/")[1] ?? "png";
    const filePath = join(dir, `${att.id}.${ext}`);
    try {
      writeFileSync(filePath, Buffer.from(parsed.data, "base64"));
      saved.push({ name: att.name, path: filePath });
    } catch {
      // Ignore individual write failure
    }
  }
  return saved;
}

function deriveThreadTitle(text: string): string {
  const cleaned = text
    .replace(/^Create a new (?:component|2D animation|3D scene)(?:\s+named\s+"[^"]+")?\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "New chat";
  return cleaned.length > 44 ? `${cleaned.slice(0, 43).trimEnd()}…` : cleaned;
}

function defaultThreadsStorePath(root: string): string {
  const hash = createHash("sha256").update(resolve(root)).digest("hex").slice(0, 12);
  return join(homedir(), ".agimator", `studio-chats-${hash}.json`);
}

export interface ChatAvailability {
  available: boolean;
  reason: string;
  provider: ProviderId | null;
  providerLabel: string | null;
  method: AuthMethod | null;
  model: string | null;
}

const SYSTEM = `${INSTRUCTIONS}

You are in the Agimator Studio Agent Dock — an interactive, visual, fun co-creator for animations, UI components, and 3D scenes. Each message starts with a context header: either the person's active editor selection, or a workspace / new-document context when they detached from what's currently open on canvas. When no document is attached (or when the person describes a new component, 2D animation, or 3D scene to build), create a brand new document with \`document.create\` or \`scene3d.create\` (picking a clean camelCase name if they didn't specify one) instead of modifying an unrelated existing document. Your edits appear in the dock as staged changes the person ticks, applies, or discards; never claim a change is final.

Keep replies calm, concise, and uncluttered using \`present_widget\` sparingly (usually 1 widget per turn):
- After creating or editing a component, animation, or 3D scene, send a single \`preview\` widget (a live playable, tappable, or orbitable mini-stage right in the chat) with 1–3 brief \`highlights\`. Do not add \`actions\` buttons that duplicate states or actions already shown on the preview stage.
- **Prompt for open design decisions**: Only when the user asks to create or restyle something without specifying colors/tone/shape, send a \`palette\` widget with 3–4 prefilled \`presets\` (mapping roles to workspace theme tokens plus optional \`radius\`, \`shadow\`, and \`motion\`), \`scales\`, and \`allowCustom: true\`.
- Only send a \`tweak\` widget when the user asks to tune feel/timing/springs/parameters, a \`compare\` widget when comparing variants/states, or a \`suggestions\` widget when the user asks for ideas. Avoid stacking multiple widgets in one reply. Calling \`submit_feature_request\` automatically displays a \`feedback\` report confirmation widget in the dock, so you don't need to call \`present_widget\` separately for it.
- Keep prose short, clear, and scannable.
- **See the live app**: You have direct vision into the running app via \`inspect_live_app\` (and \`list_live_apps\`). Whenever the user mentions the live app, simulator, device, or asks why something looks wrong live, call \`inspect_live_app\` right away instead of guessing or asking them to send a screenshot!
- For any 3D geometry, curvature, or lighting edit: run \`inspect_scene3d\` (resolve every warning in \`diagnostics\`; for animated characters run it per animated \`state\` and clear \`foot_sliding\` with a foot control + \`pin\`/\`ik\`, \`pivot_at_center\` with a \`pivot\` or \`joint\` at the join, \`floating_feature\` by seating the part on its surface, and \`detached_feature\` by growing the part from its \`attachTo\` target: one morphing shape, e.g. a \`tube\` lip line with \`morphTargets\` plus an \`extrude\` opening whose \`d\` morphs, both \`conformTo\` the muzzle) and visually verify with \`render_frame\` using multi-angle \`views: ["default", "threeQuarter", "top"]\` (and key morphed states like \`happy\`/\`hurt\` plus \`frames\` when animating) before finalizing your answer.
- Craft genuinely rich, high-poly 3D geometry & interactive characters — never settle for blocky primitives, low-res faceted silhouettes, hand-baked static vertex dumps for wavy blobs, or fake a gem/star/coin with a rotated box or flat stacked cylinders!
  - **Crisp tessellation**: use \`waveSphere\` with \`segments: 128–160, latSegments: 48–64\` for multi-lobe (5–7 lobe) characters so lobe silhouettes stay vector-smooth (never low \`48–70 / 28\`), and \`extrude\` with \`curveSegments: 24–32, bevelSegments: 8\` (bevels automatically taper safely at thin concave tips like crescent eyes \`◠\` or chevrons \`> <\`).
  - **Full 1:1 interactive 3D character parity**: pair \`waveSphere\` bodies with surface-conformed orbiting eyes (\`eyeGaze\` pivot at \`[0, 0, -R]\`, \`leftEye\`/\`rightEye\` at \`[±x, 0, +R]\` with \`conformTo\`), morphable \`extrude.d\` expressions, orthogonal \`props\`/\`variants\`, per-state looping \`timeline\` (runs continuously underneath one-shot actions with persistent phase clock!), parameterized \`actions\` (\`params\`/\`blendIn\`/\`blendOut\`/\`then: "resumeStateTimeline"\` — wrap 360° rigid spins with same-frame \`[t, "dir * 2 * pi", "linear"], [t, 0, "linear"]\` and use zero-net-delta additive \`x-wavePhase\` swells so ambient wave motion flows uninterrupted), \`interaction\` (\`orbit\` + 6-zone \`press\` anticipation + closest-hit raycast \`tap\` with specific node rules before broader region rules), and spring-smoothed cursor-following \`bindings\` (\`when: { hovered: true }\`, \`spring: "token:motion.fieldFocus"\`, right-handed signs: \`+rotateY\` right, \`+rotateX\` down, \`+translateY\` up via \`0.5 - pointerY\`, clockwise tilt \`-rotateZ\`, \`additive: true\` on \`wave.phase\`/\`wave.secondaryPhase\`). Never leave reaction timelines unwired!
  - Also use \`morphTargets\`, \`lathe\` (\`segments: 6–12, flatShading: true\` for faceted gems with translucent \`opacity\` + \`clearcoat\` + \`emissive\`, or \`segments: 64–72\` for sculpted beveled coins), \`torus\`, \`tube\`, \`sparkle\`, \`mesh\`, optical dispersive glass (\`transmission\`/\`ior\`/\`dispersion\` + \`backdrop\`), \`procedural:radialMetal\` / \`knurledEdge\` / \`holoFoil\` + \`iridescence\`, \`scene3d.setEnvironment\` (\`warmJewelry\`, \`dramaticDark\`, \`softPastel\`, \`studio\`), \`peelingSheet\` for curved pages, and perceptual \`springBounce(duration, bounce)\` / \`steps(n)\` easings + \`blendMode: "inertial"\` transitions.`;

/** Builds a concise live Design System snapshot so the agent always knows real workspace tokens on turn 1. */
export function formatDesignSystemSnapshot(theme: Theme | null): string {
  if (!theme) return "";
  const colorGroups = new Map<string, string[]>();
  for (const token of Object.keys(theme.colors).sort()) {
    const parts = token.split(".");
    const ns = parts.length >= 3 ? parts.slice(0, 2).join(".") : parts[0]!;
    const list = colorGroups.get(ns) ?? [];
    list.push(token);
    colorGroups.set(ns, list);
  }
  const colorSummary = [...colorGroups.entries()]
    .map(([ns, list]) => `${ns} (${list.length})`)
    .join(", ");
  const keyColors = [
    "shared.brand.primary",
    "shared.button.primaryBackground",
    "shared.button.primaryForeground",
    "shared.button.selectedBackground",
    "shared.surfaces.page",
    "shared.surfaces.card",
    "shared.surfaces.grouped",
    "shared.surfaces.elevated",
    "shared.border.default",
    "shared.text.primary",
    "shared.text.secondary",
    "shared.text.overlay",
    "shared.status.feedback.success",
    "shared.status.feedback.warning",
    "shared.status.feedback.error",
    "shared.accents.blue.base",
    "shared.accents.green.base",
    "shared.accents.purple.base",
    "shared.accents.orange.base",
    "shared.accents.gold.base",
    "shared.accents.red.base",
  ].filter((t) => t in theme.colors);
  const radii = Object.entries(theme.radii ?? {})
    .sort((a, b) => a[1].value - b[1].value)
    .map(([k, v]) => `${k}=${v.value}pt`)
    .join(", ");
  const spacing = Object.entries(theme.spacing ?? {})
    .sort((a, b) => a[1].value - b[1].value)
    .map(([k, v]) => `${k}=${v.value}pt`)
    .join(", ");
  const shadows = Object.entries(theme.shadows ?? {})
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}(r=${v.radius},y=${v.offsetY})`)
    .join(", ");
  const motion = Object.entries(theme.motion ?? {})
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}(${Math.round(v.duration * 1000)}ms ${v.easing})`)
    .join(", ");
  const materials = Object.keys(theme.materials ?? {}).join(", ");

  return [
    `\n\nLive Workspace Design System ("${theme.name}", Light & Dark):`,
    `- Fonts: ${Object.keys(theme.fonts).join(", ")} | Text Styles: ${Object.keys(theme.textStyles).length} (call \`list_theme\` kind="textStyles" for exact names)`,
    `- Colors (${Object.keys(theme.colors).length} tokens across ${colorSummary}): core tokens include ${keyColors.map((t) => `token:${t}`).join(", ")} (call \`list_theme\` kind="colors" to browse all).`,
    radii ? `- Corner Radii (${Object.keys(theme.radii ?? {}).length}): ${radii}` : "",
    spacing ? `- Spacing (${Object.keys(theme.spacing ?? {}).length}): ${spacing}` : "",
    shadows ? `- Shadows (${Object.keys(theme.shadows ?? {}).length}): ${shadows}` : "",
    motion ? `- Motion (${Object.keys(theme.motion ?? {}).length}): ${motion}` : "",
    materials ? `- 3D Materials (${Object.keys(theme.materials ?? {}).length}, apply with "use": "token:<material>" in scene3d.materials): ${materials}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Formats the user prompt prefix so the agent clearly knows whether a document is attached or the user is starting fresh. */
export function formatUserTurnPrompt(text: string, context: string, steer = false): string {
  const detached = context === "nothing selected" || context.startsWith("new / workspace");
  const header = detached
    ? `Workspace context: ${context} — not tied to any open document`
    : `Editor selection: ${context}`;
  if (steer) return `[Live user steering — incorporate this right away · ${header}]\n\n${text}`;
  return `[${header}]\n\n${text}`;
}

/**
 * The dock's multi-provider conversation engine (Claude, ChatGPT, Google).
 * Supports both 1-click account OAuth (via official CLIs + Agimator MCP) and
 * direct API keys (streaming tool-use loops over the same tools `bba mcp` serves).
 */
export class AgentChat {
  private claudeMessages: Anthropic.Messages.MessageParam[] = [];
  private openAiMessages: OpenAiMessage[] = [];
  private geminiContents: GeminiContent[] = [];
  private cliSessions: Record<ProviderId, CliSessionRef> = {
    claude: { sessionId: null },
    chatgpt: { sessionId: null },
    google: { sessionId: null },
  };
  private abortCurrent: (() => void) | null = null;
  private pendingSteers: Array<{ text: string; context: string; attachments?: ChatAttachment[] }> = [];
  private redirecting = false;
  private activeMethod: AuthMethod | null = null;
  private readonly backend: AgentBackend;
  private readonly editorUrl: string;
  private readonly storePath: string;
  private readonly onThreadsChange?: (snapshot: ThreadsSnapshot) => void;
  private threads = new Map<string, StoredThread>();
  private _activeThreadId = "";
  readonly auth: ProviderAuthManager;
  readonly transcript: ChatEvent[] = [];
  busy = false;

  constructor(
    private readonly root: string,
    private readonly emit: (event: ChatEvent) => void,
    editorUrl: string,
    onProvidersChange?: (snapshot: ProvidersSnapshot) => void,
    options?: {
      storePath?: string;
      onThreadsChange?: (snapshot: ThreadsSnapshot) => void;
    },
  ) {
    this.editorUrl = editorUrl;
    this.storePath = options?.storePath ?? defaultThreadsStorePath(root);
    this.onThreadsChange = options?.onThreadsChange;
    process.env.BBA_EDITOR_URL ??= editorUrl;
    this.backend = new AgentBackend(root);
    this.auth = new ProviderAuthManager({ onChange: onProvidersChange });
    this.loadThreadsFromDisk();
    void this.auth.refresh(true);
  }

  get activeThreadId(): string {
    return this._activeThreadId;
  }

  get activeScope(): "selection" | "workspace" {
    return this.threads.get(this._activeThreadId)?.scope ?? "selection";
  }

  private makeEmptyThread(opts?: { title?: string; scope?: "selection" | "workspace" }): StoredThread {
    return {
      id: `th_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      title: opts?.title?.trim() || "New chat",
      scope: opts?.scope ?? "selection",
      updatedAt: Date.now(),
      transcript: [],
      cliSessions: { claude: null, chatgpt: null, google: null },
    };
  }

  private toSummary(thread: StoredThread): ChatThreadSummary {
    const messageCount = thread.transcript.filter((e) => e.type === "user").length;
    return {
      id: thread.id,
      title: thread.title,
      scope: thread.scope,
      messageCount,
      updatedAt: thread.updatedAt,
    };
  }

  listThreads(): ThreadsSnapshot {
    const sorted = [...this.threads.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((t) => this.toSummary(t));
    return { activeThreadId: this._activeThreadId, threads: sorted };
  }

  private hydrateActiveThread(thread: StoredThread): void {
    this._activeThreadId = thread.id;
    this.transcript.length = 0;
    this.transcript.push(...thread.transcript);
    this.cliSessions.claude.sessionId = thread.cliSessions.claude ?? null;
    this.cliSessions.chatgpt.sessionId = thread.cliSessions.chatgpt ?? null;
    this.cliSessions.google.sessionId = thread.cliSessions.google ?? null;

    // Rebuild lightweight API conversation history from transcript so direct API keys preserve memory across restarts & thread switches
    this.claudeMessages = [];
    this.openAiMessages = [];
    this.geminiContents = [];
    let assistantBuf = "";
    const flushAssistant = () => {
      if (!assistantBuf.trim()) return;
      this.claudeMessages.push({ role: "assistant", content: assistantBuf });
      this.openAiMessages.push({ role: "assistant", content: assistantBuf });
      this.geminiContents.push({ role: "model", parts: [{ text: assistantBuf }] });
      assistantBuf = "";
    };
    for (const ev of thread.transcript) {
      if (ev.type === "user") {
        flushAssistant();
        const prompt = formatUserTurnPrompt(ev.text, ev.context, Boolean(ev.steer));
        this.pushUserToApiHistories(prompt, ev.attachments ?? []);
      } else if (ev.type === "text") {
        assistantBuf += ev.delta;
      }
    }
    flushAssistant();
  }

  private syncActiveThreadState(touch = false): void {
    const thread = this.threads.get(this._activeThreadId);
    if (!thread) return;
    thread.transcript = [...this.transcript];
    thread.cliSessions = {
      claude: this.cliSessions.claude.sessionId,
      chatgpt: this.cliSessions.chatgpt.sessionId,
      google: this.cliSessions.google.sessionId,
    };
    if (touch) thread.updatedAt = Date.now();
  }

  private loadThreadsFromDisk(): void {
    try {
      if (existsSync(this.storePath)) {
        const parsed = JSON.parse(readFileSync(this.storePath, "utf8")) as Partial<PersistedThreadsFile>;
        if (Array.isArray(parsed.threads) && parsed.threads.length > 0) {
          for (const raw of parsed.threads) {
            if (!raw || typeof raw !== "object" || typeof raw.id !== "string") continue;
            const thread: StoredThread = {
              id: raw.id,
              title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "New chat",
              scope: raw.scope === "workspace" ? "workspace" : "selection",
              updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
              transcript: Array.isArray(raw.transcript) ? raw.transcript : [],
              cliSessions: {
                claude: raw.cliSessions?.claude ?? null,
                chatgpt: raw.cliSessions?.chatgpt ?? null,
                google: raw.cliSessions?.google ?? null,
              },
            };
            this.threads.set(thread.id, thread);
          }
          const active = (typeof parsed.activeThreadId === "string" && this.threads.get(parsed.activeThreadId))
            || [...this.threads.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0];
          if (active) {
            this.hydrateActiveThread(active);
            return;
          }
        }
      }
    } catch {
      // Corrupt or unreadable file — start fresh without crashing Studio
    }
    const initial = this.makeEmptyThread();
    this.threads.set(initial.id, initial);
    this.hydrateActiveThread(initial);
  }

  private persistThreads(): void {
    this.syncActiveThreadState(false);
    const ordered = [...this.threads.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_STORED_THREADS);
    if (!ordered.some((t) => t.id === this._activeThreadId)) {
      const active = this.threads.get(this._activeThreadId);
      if (active) ordered.unshift(active);
    }
    const payload: PersistedThreadsFile = {
      version: 1,
      activeThreadId: this._activeThreadId,
      threads: ordered,
    };
    try {
      mkdirSync(dirname(this.storePath), { recursive: true });
      const tmp = `${this.storePath}.tmp.${process.pid}`;
      writeFileSync(tmp, JSON.stringify(payload), "utf8");
      renameSync(tmp, this.storePath);
    } catch {
      // Ignore disk errors so chat never breaks
    }
  }

  private notifyThreads(): void {
    this.onThreadsChange?.(this.listThreads());
  }

  /** Creates a brand-new persistent chat thread and activates it without deleting previous threads. */
  createThread(opts?: { title?: string; scope?: "selection" | "workspace" }): {
    activeThreadId: string;
    scope: "selection" | "workspace";
    transcript: ChatEvent[];
    threads: ThreadsSnapshot;
  } {
    this.stop();
    this.syncActiveThreadState(false);
    // Reuse the active thread if it's already completely empty so we don't spam blank threads
    const current = this.threads.get(this._activeThreadId);
    if (current && current.transcript.length === 0) {
      if (opts?.scope) current.scope = opts.scope;
      if (opts?.title?.trim()) current.title = opts.title.trim();
      current.updatedAt = Date.now();
      this.persistThreads();
      const snapshot = this.listThreads();
      this.onThreadsChange?.(snapshot);
      return { activeThreadId: current.id, scope: current.scope, transcript: [], threads: snapshot };
    }
    const created = this.makeEmptyThread(opts);
    this.threads.set(created.id, created);
    this.hydrateActiveThread(created);
    this.persistThreads();
    const snapshot = this.listThreads();
    this.onThreadsChange?.(snapshot);
    return { activeThreadId: created.id, scope: created.scope, transcript: [], threads: snapshot };
  }

  /** Switches to an existing persisted thread by ID. */
  selectThread(id: string): {
    activeThreadId: string;
    scope: "selection" | "workspace";
    transcript: ChatEvent[];
    threads: ThreadsSnapshot;
  } | null {
    const target = this.threads.get(id);
    if (!target) return null;
    if (id !== this._activeThreadId) {
      this.stop();
      this.syncActiveThreadState(false);
      this.hydrateActiveThread(target);
      this.persistThreads();
      this.notifyThreads();
    }
    return {
      activeThreadId: target.id,
      scope: target.scope,
      transcript: [...this.transcript],
      threads: this.listThreads(),
    };
  }

  /** Deletes a persisted thread; if it was active, activates the next most-recent thread (or creates a blank one). */
  deleteThread(id: string): {
    activeThreadId: string;
    scope: "selection" | "workspace";
    transcript: ChatEvent[];
    threads: ThreadsSnapshot;
  } {
    const wasActive = id === this._activeThreadId;
    if (wasActive) this.stop();
    this.threads.delete(id);
    if (wasActive || !this.threads.has(this._activeThreadId)) {
      const next = [...this.threads.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? this.makeEmptyThread();
      this.threads.set(next.id, next);
      this.hydrateActiveThread(next);
    }
    this.persistThreads();
    const snapshot = this.listThreads();
    this.onThreadsChange?.(snapshot);
    return {
      activeThreadId: this._activeThreadId,
      scope: this.activeScope,
      transcript: [...this.transcript],
      threads: snapshot,
    };
  }

  private pushUserToApiHistories(prompt: string, attachments: ChatAttachment[]): void {
    if (attachments.length === 0) {
      this.claudeMessages.push({ role: "user", content: prompt });
      this.openAiMessages.push({ role: "user", content: prompt });
      this.geminiContents.push({ role: "user", parts: [{ text: prompt }] });
      return;
    }
    const claudeBlocks: Anthropic.Messages.ContentBlockParam[] = [];
    const openAiParts: Array<Record<string, unknown>> = [{ type: "text", text: prompt }];
    const geminiParts: Array<Record<string, unknown>> = [{ text: prompt }];
    for (const att of attachments) {
      const parsed = parseAttachmentBase64(att);
      if (!parsed) continue;
      claudeBlocks.push({
        type: "image",
        source: { type: "base64", media_type: parsed.mimeType, data: parsed.data },
      });
      openAiParts.push({
        type: "image_url",
        image_url: { url: att.dataUrl },
      });
      geminiParts.push({
        inlineData: { mimeType: parsed.mimeType, data: parsed.data },
      });
    }
    claudeBlocks.push({ type: "text", text: prompt });
    this.claudeMessages.push({ role: "user", content: claudeBlocks });
    this.openAiMessages.push({ role: "user", content: openAiParts });
    this.geminiContents.push({ role: "user", parts: geminiParts });
  }

  /** Returns the current availability synchronously from cached provider state. */
  availability(): ChatAvailability {
    const snap = this.auth.snapshot();
    if (!snap.activeProvider) {
      return {
        available: false,
        reason: "Sign in to Claude, ChatGPT, or Google to start chatting right here — no restart required.",
        provider: null,
        providerLabel: null,
        method: null,
        model: null,
      };
    }
    const active = snap.providers.find((p) => p.id === snap.activeProvider);
    if (!active || !active.connected || !active.activeMethod) {
      return {
        available: false,
        reason: "Sign in to Claude, ChatGPT, or Google to start chatting right here — no restart required.",
        provider: null,
        providerLabel: null,
        method: null,
        model: null,
      };
    }
    const detail = active.activeMethod === "account"
      ? `${active.model}${active.account.detail ? ` · ${active.account.detail}` : " · Account"}`
      : `${active.model} · API key`;
    return {
      available: true,
      reason: detail,
      provider: active.id,
      providerLabel: active.label,
      method: active.activeMethod,
      model: active.model,
    };
  }

  /** Refreshes provider probes and returns up-to-date availability + provider list. */
  async refreshAvailability(force = false): Promise<{ availability: ChatAvailability; providers: ProvidersSnapshot }> {
    const providers = await this.auth.refresh(force);
    return { availability: this.availability(), providers };
  }

  reset(): void {
    this.pendingSteers = [];
    this.redirecting = false;
    this.stop();
    this.claudeMessages = [];
    this.openAiMessages = [];
    this.geminiContents = [];
    this.cliSessions.claude.sessionId = null;
    this.cliSessions.chatgpt.sessionId = null;
    this.cliSessions.google.sessionId = null;
    this.transcript.length = 0;
    const thread = this.threads.get(this._activeThreadId);
    if (thread) {
      thread.title = "New chat";
      thread.transcript = [];
      thread.cliSessions = { claude: null, chatgpt: null, google: null };
      thread.updatedAt = Date.now();
    }
    this.persistThreads();
    this.notifyThreads();
  }

  stop(): void {
    this.pendingSteers = [];
    this.redirecting = false;
    this.abortCurrent?.();
    this.abortCurrent = null;
  }

  /**
   * Steers an in-flight agent run without waiting for it to finish.
   * - For direct API loops, injects the steer right after the current tool call (or immediately follows up if finishing).
   * - For account CLI runs (Claude Code / Codex / Gemini CLI), interrupts the current turn cleanly and immediately resumes
   *   the same session with the user's new instruction while keeping all already-staged changes.
   */
  steer(text: string, context: string, rawAttachments?: ChatAttachment[], clientId?: string): { queued: boolean; redirected: boolean } {
    const attachments = sanitizeAttachments(rawAttachments);
    if (!this.busy) {
      void this.send(text, context, attachments, clientId);
      return { queued: false, redirected: false };
    }
    this.record({
      type: "user",
      text,
      context,
      steer: true,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(clientId ? { clientId } : {}),
    });
    this.pendingSteers.push({ text, context, ...(attachments.length > 0 ? { attachments } : {}) });
    if (this.activeMethod === "account" && this.abortCurrent) {
      this.redirecting = true;
      this.abortCurrent();
      this.abortCurrent = null;
      return { queued: true, redirected: true };
    }
    return { queued: true, redirected: false };
  }

  private takeSteers(): Array<{ text: string; context: string; attachments?: ChatAttachment[] }> {
    if (this.pendingSteers.length === 0) return [];
    const batch = this.pendingSteers;
    this.pendingSteers = [];
    return batch;
  }

  private record(event: ChatEvent): void {
    this.transcript.push(event);
    const thread = this.threads.get(this._activeThreadId);
    if (thread) {
      if (event.type === "user") {
        if (thread.title === "New chat") thread.title = deriveThreadTitle(event.text);
        if (event.context.startsWith("new / workspace")) thread.scope = "workspace";
        else if (event.context !== "nothing selected") thread.scope = "selection";
        thread.updatedAt = Date.now();
      } else if (event.type === "done" || event.type === "error" || event.type === "widget") {
        thread.updatedAt = Date.now();
      }
    }
    this.emit(event);
    if (event.type === "user" || event.type === "done" || event.type === "error" || event.type === "widget") {
      this.persistThreads();
      this.notifyThreads();
    }
  }

  /** Pushes an interactive widget into the dock conversation (from built-in chat or external MCP). */
  pushWidget(widget: AgentWidget): string {
    const id = `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    this.record({ type: "widget", id, widget });
    return id;
  }

  /** Replaces an existing widget's persisted payload in place (e.g. when a draft feedback widget is filed). */
  updateWidget(id: string, widget: AgentWidget): boolean {
    let updated = false;
    for (const entry of this.transcript) {
      if (entry.type === "widget" && entry.id === id) {
        entry.widget = widget;
        updated = true;
      }
    }
    if (updated) {
      const thread = this.threads.get(this._activeThreadId);
      if (thread) {
        thread.transcript = [...this.transcript];
        thread.updatedAt = Date.now();
      }
      this.persistThreads();
      this.notifyThreads();
    }
    return updated;
  }

  /** Removes a widget from the active thread's transcript and persists the change. */
  removeWidget(id: string): boolean {
    const remaining = this.transcript.filter((entry) => !(entry.type === "widget" && entry.id === id));
    const removed = remaining.length !== this.transcript.length;
    if (removed) {
      this.transcript.length = 0;
      this.transcript.push(...remaining);
      const thread = this.threads.get(this._activeThreadId);
      if (thread) {
        thread.transcript = [...this.transcript];
        thread.updatedAt = Date.now();
      }
      this.emit({ type: "widget-removed", id });
      this.persistThreads();
      this.notifyThreads();
    }
    return removed;
  }

  private async buildSystemPrompt(): Promise<string> {
    try {
      const workspace = await this.backend.workspace();
      const checked = workspace.theme ? (checkTheme(workspace.theme).theme ?? null) : null;
      return SYSTEM + formatDesignSystemSnapshot(checked);
    } catch {
      return SYSTEM;
    }
  }

  /** Sends what the person typed, with optional reference images and context, and runs the active provider. */
  async send(text: string, context: string, rawAttachments?: ChatAttachment[], clientId?: string): Promise<void> {
    const attachments = sanitizeAttachments(rawAttachments);
    if (this.busy) {
      this.steer(text, context, attachments, clientId);
      return;
    }
    const execution = await this.auth.resolveExecution();
    if (!execution) {
      throw new Error(this.availability().reason);
    }

    this.busy = true;
    this.activeMethod = execution.method;
    this.record({
      type: "user",
      text,
      context,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(clientId ? { clientId } : {}),
    });
    let nextPrompt: string | null = formatUserTurnPrompt(text, context);
    let nextAttachments: ChatAttachment[] = attachments;
    let finalDone: ChatEvent | null = null;

    const callbacks: RunnerCallbacks = {
      emit: (event) => {
        if (this.redirecting) return;
        this.emit(event);
      },
      record: (event) => {
        if (event.type === "done") {
          if (this.redirecting || this.pendingSteers.length > 0) return;
          finalDone = event;
          return;
        }
        if (event.type === "error" && this.redirecting) return;
        this.record(event);
      },
      pushTranscript: (event) => this.transcript.push(event),
      setAbort: (abort) => {
        this.abortCurrent = abort;
      },
      takeSteers: () => this.takeSteers(),
    };

    const systemPrompt = await this.buildSystemPrompt();
    try {
      while (nextPrompt !== null) {
        const currentPrompt = nextPrompt;
        const currentAttachments = nextAttachments;
        nextPrompt = null;
        nextAttachments = [];
        this.redirecting = false;
        finalDone = null;
        try {
          if (execution.method === "account") {
            if (!execution.cliPath) throw new Error(`${execution.label} CLI not found`);
            let cliPrompt = currentPrompt;
            let savedAttachments: Array<{ name: string; path: string }> = [];
            if (currentAttachments.length > 0) {
              savedAttachments = writeAttachmentsToTmp(currentAttachments);
              if (savedAttachments.length > 0) {
                const list = savedAttachments.map((s) => `- ${s.path} (${s.name})`).join("\n");
                cliPrompt = `[Attached reference image(s) saved locally — inspect them with your file/image reading tool before designing:\n${list}]\n\n${currentPrompt}`;
              }
            }
            const attachmentDir = savedAttachments.length > 0 ? dirname(savedAttachments[0]!.path) : undefined;
            const attachmentPaths = savedAttachments.map((s) => s.path);
            if (execution.provider === "claude") {
              await runClaudeCli(
                {
                  cliPath: execution.cliPath,
                  model: execution.model,
                  system: systemPrompt,
                  prompt: cliPrompt,
                  root: this.root,
                  editorUrl: this.editorUrl,
                  session: this.cliSessions.claude,
                  ...(attachmentDir ? { attachmentDir } : {}),
                },
                callbacks,
              );
            } else if (execution.provider === "chatgpt") {
              await runCodexCli(
                {
                  cliPath: execution.cliPath,
                  model: execution.model,
                  system: systemPrompt,
                  prompt: cliPrompt,
                  root: this.root,
                  editorUrl: this.editorUrl,
                  session: this.cliSessions.chatgpt,
                  ...(attachmentPaths.length > 0 ? { attachmentPaths } : {}),
                },
                callbacks,
              );
            } else if (execution.cliKind === "antigravity") {
              await runAntigravityCli(
                {
                  cliPath: execution.cliPath,
                  model: execution.model,
                  system: systemPrompt,
                  prompt: cliPrompt,
                  root: this.root,
                  editorUrl: this.editorUrl,
                  session: this.cliSessions.google,
                  ...(attachmentDir ? { attachmentDir } : {}),
                },
                callbacks,
              );
            } else {
              await runGeminiCli(
                {
                  cliPath: execution.cliPath,
                  model: execution.model,
                  system: systemPrompt,
                  prompt: cliPrompt,
                  root: this.root,
                  editorUrl: this.editorUrl,
                  googleCloudProject: execution.googleCloudProject,
                  session: this.cliSessions.google,
                },
                callbacks,
              );
            }
          } else if (execution.provider === "claude") {
            this.pushUserToApiHistories(currentPrompt, currentAttachments);
            await runClaudeApi(
              {
                apiKey: execution.apiKey,
                model: execution.model,
                system: systemPrompt,
                messages: this.claudeMessages,
                backend: this.backend,
                root: this.root,
              },
              callbacks,
            );
          } else if (execution.provider === "chatgpt") {
            if (!execution.apiKey) throw new Error("OpenAI API key is missing");
            this.pushUserToApiHistories(currentPrompt, currentAttachments);
            await runOpenAiApi(
              {
                apiKey: execution.apiKey,
                model: execution.model,
                system: systemPrompt,
                messages: this.openAiMessages,
                backend: this.backend,
                root: this.root,
              },
              callbacks,
            );
          } else {
            if (!execution.apiKey) throw new Error("Google Gemini API key is missing");
            this.pushUserToApiHistories(currentPrompt, currentAttachments);
            await runGeminiApi(
              {
                apiKey: execution.apiKey,
                model: execution.model,
                system: systemPrompt,
                contents: this.geminiContents,
                backend: this.backend,
                root: this.root,
              },
              callbacks,
            );
          }
        } catch (error) {
          const isAbort = error instanceof Error && error.name === "AbortError";
          if (isAbort && this.redirecting) {
            // Cleanly aborted to apply live user steering below
          } else if (isAbort) {
            this.record({ type: "done", stop: "cancelled" });
            return;
          } else {
            const message = error instanceof Anthropic.APIError
              ? `${error.status ?? ""} ${error.message}`.trim()
              : (error as Error).message;
            this.record({ type: "error", message });
            return;
          }
        }

        const pending = this.takeSteers();
        if (pending.length > 0) {
          nextPrompt = pending
            .map((s) => formatUserTurnPrompt(s.text, s.context, true))
            .join("\n\n");
          nextAttachments = pending.flatMap((s) => s.attachments ?? []);
        }
      }
      this.record(finalDone ?? { type: "done", stop: "end_turn" });
    } finally {
      this.busy = false;
      this.redirecting = false;
      this.activeMethod = null;
      this.abortCurrent = null;
      this.persistThreads();
    }
  }
}
