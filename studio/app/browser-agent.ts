import { checkDocument } from "../../web/src/index.js";
import {
  describeDocument,
  validateWidget,
  type AgentWidget,
  type Json,
  type JsonObject,
  type WorkspaceDocument,
} from "../core/index.js";
import { formatDocumentText } from "../../tools/bba/format.js";
import { readSpecTopic } from "../../tools/bba/agent-reference.js";
import { SPEC_DOCS } from "./generated/spec-docs.js";
import type { BrowserSandbox } from "./browser-sandbox.js";
import type {
  AuthMethod,
  ChatAttachment,
  ChatScope,
  ChatThreadSummary,
  ProviderId,
  ProvidersSnapshot,
  ProviderStatus,
  Status,
} from "./store.js";

const BROWSER_AUTH_KEY = "agimator.studio.browserAuth.v1";
const BROWSER_THREADS_KEY = "agimator.studio.browserThreads.v1";
const MAX_TURNS = 16;
const MAX_THREADS = 20;

interface BrowserProviderSpec {
  id: ProviderId;
  label: string;
  vendor: string;
  keyPlaceholder: string;
  keyUrl: string;
  defaultModel: string;
  models: Array<{ id: string; label: string }>;
}

export const BROWSER_PROVIDER_CATALOG: Record<ProviderId, BrowserProviderSpec> = {
  claude: {
    id: "claude",
    label: "Claude",
    vendor: "Anthropic",
    keyPlaceholder: "sk-ant-api03-...",
    keyUrl: "https://console.anthropic.com/settings/keys",
    defaultModel: "claude-sonnet-4-6",
    models: [
      { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" },
      { id: "claude-opus-4-6", label: "Claude Opus 4.6" },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
    ],
  },
  chatgpt: {
    id: "chatgpt",
    label: "ChatGPT",
    vendor: "OpenAI",
    keyPlaceholder: "sk-proj-...",
    keyUrl: "https://platform.openai.com/api-keys",
    defaultModel: "gpt-4.1",
    models: [
      { id: "gpt-4.1", label: "GPT-4.1" },
      { id: "gpt-5.4", label: "GPT-5.4" },
      { id: "gpt-5.4-mini", label: "GPT-5.4 Mini" },
      { id: "o3", label: "o3" },
    ],
  },
  google: {
    id: "google",
    label: "Google",
    vendor: "Gemini",
    keyPlaceholder: "AIzaSy...",
    keyUrl: "https://aistudio.google.com/apikey",
    defaultModel: "gemini-2.5-flash",
    models: [
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
      { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite" },
    ],
  },
};

interface StoredBrowserProvider {
  apiKey?: string;
  model?: string;
}

interface StoredBrowserAuth {
  activeProvider?: ProviderId;
  providers?: Partial<Record<ProviderId, StoredBrowserProvider>>;
}

export interface BrowserProviderPayload {
  available: boolean;
  reason: string;
  provider: ProviderId | null;
  providerLabel: string | null;
  method: AuthMethod | null;
  model: string | null;
  providers: ProvidersSnapshot;
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 10) return "••••••";
  return `${trimmed.slice(0, 7)}…${trimmed.slice(-4)}`;
}

/** Browser-local BYOK credential store (`localStorage` only; keys never leave the user's browser). */
export class BrowserAuthStore {
  private data: StoredBrowserAuth;

  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage !== "undefined" ? localStorage : null) {
    this.data = this.load();
  }

  private load(): StoredBrowserAuth {
    try {
      const raw = this.storage?.getItem(BROWSER_AUTH_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredBrowserAuth;
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch {
      // ignore corrupt storage
    }
    return {};
  }

  private persist(): void {
    try {
      this.storage?.setItem(BROWSER_AUTH_KEY, JSON.stringify(this.data));
    } catch {
      // ignore storage quota errors
    }
  }

  saveKey(provider: ProviderId, apiKey: string, model?: string): BrowserProviderPayload {
    const clean = apiKey.trim();
    const providers = { ...(this.data.providers ?? {}) };
    const prev = providers[provider] ?? {};
    providers[provider] = {
      ...prev,
      apiKey: clean,
      ...(model ? { model } : {}),
    };
    this.data = { activeProvider: provider, providers };
    this.persist();
    return this.snapshot();
  }

  removeKey(provider: ProviderId): BrowserProviderPayload {
    const providers = { ...(this.data.providers ?? {}) };
    const prev = providers[provider];
    if (prev) {
      const { apiKey: _removed, ...rest } = prev;
      providers[provider] = rest;
    }
    let nextActive = this.data.activeProvider;
    if (nextActive === provider) {
      const fallback = (["claude", "chatgpt", "google"] as const).find((id) => Boolean(providers[id]?.apiKey));
      nextActive = fallback;
    }
    this.data = { ...(nextActive ? { activeProvider: nextActive } : {}), providers };
    this.persist();
    return this.snapshot();
  }

  select(provider: ProviderId, opts: { model?: string } = {}): BrowserProviderPayload {
    const providers = { ...(this.data.providers ?? {}) };
    const prev = providers[provider] ?? {};
    if (opts.model) {
      providers[provider] = { ...prev, model: opts.model };
    }
    const nextActive = providers[provider]?.apiKey ? provider : this.data.activeProvider;
    this.data = { ...(nextActive ? { activeProvider: nextActive } : {}), providers };
    this.persist();
    return this.snapshot();
  }

  activeCredentials(): { provider: ProviderId; label: string; apiKey: string; model: string } | null {
    const order: ProviderId[] = this.data.activeProvider
      ? [this.data.activeProvider, ...(["claude", "chatgpt", "google"] as const).filter((id) => id !== this.data.activeProvider)]
      : ["claude", "chatgpt", "google"];
    for (const id of order) {
      const entry = this.data.providers?.[id];
      if (entry?.apiKey) {
        const spec = BROWSER_PROVIDER_CATALOG[id];
        return {
          provider: id,
          label: spec.label,
          apiKey: entry.apiKey,
          model: entry.model || spec.defaultModel,
        };
      }
    }
    return null;
  }

  snapshot(): BrowserProviderPayload {
    const active = this.activeCredentials();
    const providers: ProviderStatus[] = (["claude", "chatgpt", "google"] as const).map((id) => {
      const spec = BROWSER_PROVIDER_CATALOG[id];
      const stored = this.data.providers?.[id];
      const hasKey = Boolean(stored?.apiKey);
      return {
        id,
        label: spec.label,
        vendor: spec.vendor,
        connected: hasKey,
        activeMethod: hasKey ? "api_key" : null,
        preferredMethod: hasKey ? "api_key" : null,
        model: stored?.model || spec.defaultModel,
        models: spec.models,
        account: {
          cliInstalled: false,
          loggedIn: false,
          detail: "Account sign-in requires the local bridge. Paste an API key below to run directly in your browser.",
          installHint: "npx -y agimator@latest studio",
        },
        apiKey: {
          configured: hasKey,
          source: hasKey ? "stored" : null,
          masked: hasKey ? maskApiKey(stored!.apiKey!) : null,
          keyUrl: spec.keyUrl,
          placeholder: spec.keyPlaceholder,
        },
        extra: {},
      };
    });
    return {
      available: active !== null,
      reason: active ? "" : "Paste a Claude, OpenAI, or Gemini API key to chat directly in your browser (stored only in localStorage).",
      provider: active?.provider ?? null,
      providerLabel: active?.label ?? null,
      method: active ? "api_key" : null,
      model: active?.model ?? null,
      providers: {
        activeProvider: active?.provider ?? null,
        providers,
        login: null,
      },
    };
  }
}

/* ==========================================================================
   Browser Sandbox Tool Definitions & Executor
   ========================================================================== */

interface BrowserToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const BROWSER_AGENT_TOOLS: BrowserToolDef[] = [
  {
    name: "list_documents",
    description: "List every document in the browser Studio workspace (name, kind, part/timeline summary).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "describe",
    description: "Return a concise structured overview of one document (parts, states, transitions, timelines, triggers, bindings, or 3D nodes).",
    inputSchema: {
      type: "object",
      properties: { doc: { type: "string", description: "Document name" } },
      required: ["doc"],
    },
  },
  {
    name: "read_document",
    description: "Read the complete JSON source of a document.",
    inputSchema: {
      type: "object",
      properties: { doc: { type: "string", description: "Document name" } },
      required: ["doc"],
    },
  },
  {
    name: "get_spec",
    description: "Read Agimator's capabilities cheat sheet (shipped vs planned, with validated copy-ready examples for rigs, fur, wind and more) or one spec document. Long documents answer with their outline: then ask for a `section` (a number like \"6.3.1\" or heading words like \"rig constraints\"). Read the section for a feature before using it, and before retrying an edit validation rejected.",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", enum: ["capabilities", "scene3d", "components", "format", "bundle", "schema"], description: "Default: capabilities" },
        section: { type: "string", description: "A section number (\"6.3.1\"), heading words (\"layers\", \"fur\"), a schema definition name for topic schema, or \"all\". Omit for a long document's outline." },
      },
    },
  },
  {
    name: "list_commands",
    description: "List available Studio editing commands and their arguments (filter optionally by area or search).",
    inputSchema: {
      type: "object",
      properties: {
        area: { type: "string", description: "Optional area filter: document, component, timeline, scene3d" },
        search: { type: "string", description: "Optional substring filter" },
      },
    },
  },
  {
    name: "list_theme",
    description: "Inspect the workspace theme tokens (colors, textStyles, radii, spacing, shadows, motion, and 3D materials scenes apply with \"use\": \"token:material...\").",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "validate",
    description: "Validate a document against the Agimator schema and return any issues.",
    inputSchema: {
      type: "object",
      properties: { doc: { type: "string", description: "Document name" } },
      required: ["doc"],
    },
  },
  {
    name: "run_command",
    description: "Run one Studio command (e.g. component.setLook, component.setPart, component.addState, component.addTimeline, document.create). Changes apply immediately and are undoable.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Command name from list_commands" },
        args: { type: "object", description: "Command arguments object" },
      },
      required: ["command", "args"],
    },
  },
  {
    name: "run_batch",
    description: "Run multiple Studio commands atomically in one turn (rolls back if any step fails).",
    inputSchema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              command: { type: "string" },
              args: { type: "object" },
            },
            required: ["command", "args"],
          },
        },
      },
      required: ["steps"],
    },
  },
  {
    name: "apply_patch",
    description: "Create or replace a full .agim document JSON after validating it. Prefer this when authoring a rich new component, path morphing, wave contours, bindings, or multi-part edits cleanly in one shot.",
    inputSchema: {
      type: "object",
      properties: {
        doc: { type: "string", description: "camelCase document name" },
        raw: { type: "object", description: "Complete valid .agim JSON object (must include bba: 0, name, fps, and component/timelines/scene3d)" },
      },
      required: ["doc", "raw"],
    },
  },
  {
    name: "set_theme_token",
    description: "Add or update a color, scalar (radii/spacing), shadow, motion, or 3D material token in the workspace theme.",
    inputSchema: {
      type: "object",
      properties: {
        section: { type: "string", description: "colors | radii | spacing | shadows | motion | materials" },
        token: { type: "string", description: "Dot-separated token path, e.g. shared.accents.mint.base or material.glass.tinted" },
        value: { description: "Token value object (e.g. { light: '#34d399', dark: '#10b981' } for colors, { value: 12 } for radii/spacing, { duration: 0.25, easing: 'springResponse(0.25, 0.8)' } for motion, { use: 'token:material.glass.clear', attenuationColor: '#1A1F2A', attenuationDistance: 0.8, doc: '...' } for materials with literal PBR values)" },
        merge: { type: "boolean", description: "materials only: merge these fields into the existing token instead of replacing it (null removes a field)" },
      },
      required: ["section", "token", "value"],
    },
  },
  {
    name: "present_widget",
    description: "Render a live interactive widget in the Agent Dock (preview, compare, tweak, palette, or suggestions).",
    inputSchema: {
      type: "object",
      properties: {
        widget: { type: "object", description: 'Valid AgentWidget object (type: "preview" | "compare" | "tweak" | "palette" | "suggestions")' },
      },
      required: ["widget"],
    },
  },
];

export const BROWSER_SYSTEM_PROMPT = `You are Agimator Studio's in-browser motion, UI component, and 3D scene designer.
You edit live .agim documents directly in the user's browser workspace using your tools (including atomic run_batch, which validates touched documents once at batch end).

Before you build anything, call get_spec (topic "capabilities"). It lists everything that has shipped, with copy-ready examples the validator accepts, including features newer than the summary below: fur (fur, furDensity, furComb, furCurl, furStrands, furSeam, furClump, furStiffness) and scene wind, character rigs (joint nodes, pivot, skin, two-bone ik with poles, pin, springFollow, masked animation layers), trim paths and liquid goo, perceptual color spaces, and tone mapping. For exact syntax call get_spec with a topic and a section (e.g. topic "scene3d", section "6.3.1" for rig constraints or "layers"); never guess field names. When validation rejects an edit, read the section for that feature before retrying. Some tools the cheat sheet names (import_gltf, export_gltf, retarget_animation, inspect_scene3d, render_frame, codegen) exist only in the desktop Studio agent; tell the user when a task needs them.

Key .agim rules:
- Document root: { "agim": 0, "name": "<camelCase>", "fps": 60, "component": { ... } } (also accepts "bba": 0; or "timelines"/"nodes" for 2D animations, or "scene3d" for 3D scenes).
- Component parts: group, rect, ellipse, path, text, image. Colors MUST use theme tokens like "token:shared.button.primaryBackground" (optionally with brightness(x), saturation(x), alpha(x)) — call list_theme first so you only reference real tokens (or add new ones with set_theme_token).
- Path parts support:
  - SVG path data ("d" starting with M, plus "viewBox": [x, y, w, h]) — and "d" is animatable across states, transitions, and timelines (auto-morphs normalized cubic Bézier curves!).
  - Procedural harmonic wave contours ("wave": { lobes, baseRadius, amplitude, phase, secondaryLobes, secondaryAmplitude, secondaryPhase }) with animatable wave.* sub-fields.
- Interactive 2D features:
  - "states.<name>.timeline" binds a looping ambient timeline to a state (with optional blendIn/blendOut ms or motion token).
  - "triggers": [{ "on": "tap" | "<event>", "play": "<timeline>", "params"?: {...}, "blendIn"?, "blendOut"?, "then"?: "resumeStateTimeline" | "stop" }].
  - "bindings": [{ "part", "field", "expr" (over pointerX, pointerY, hovered, pressed, props), "when"?, "spring"? }] for continuous hover/cursor tracking.
- Interactive 3D (scene3d) features:
  - Rich primitives: group, joint (rig bones), box, roundedBoard, plane (subdivided cols/rows), cylinder, sphere, waveSphere (organic animated 2-harmonic wavy bodies with wave.* channels; use segments: 128–160, latSegments: 48–64 for multi-lobe silhouettes so edges stay vector-smooth), torus, lathe, extrude (points or compound SVG d with holes; d is morphable; use curveSegments: 24–32, bevelSegments: 8 — bevels safely taper at thin concave tips like crescent eyes), tube, sparkle, mesh, peelingSheet (curved sheets with peel/arch/curl/cornerCurl).
  - Surface conforming & morphs: conformTo + conformOffset projects facial features or subdivided plane decals onto waveSphere/sphere/mesh (for orbiting eyes, place eyeGaze pivot at [0, 0, -R] and leftEye/rightEye at [±x, 0, +R]); morphTargets/morphWeights/morph.<name> on mesh & lathe.
  - Materials: #hex, token:, slot: (all support brightness()/saturation()/alpha() modifiers), PBR + optical glass (transmission, ior, dispersion, backdrop), procedural textures, and component:<name> with componentSync ({ syncState, syncProps, syncPointer, syncTimeline, resolution }).
  - Interactivity (wire completely — never leave reaction timelines orphaned!): orthogonal props & variants, per-state timeline/materials/blendIn/blendOut (runs continuously underneath actions with persistent phase clock & shortest-arc mod-2π wave phase crossfades), parameterized actions (params, blendIn/blendOut, then: "resumeStateTimeline"; wrap 360° rigid spins via same-frame [t, "dir * 2 * pi", "linear"], [t, 0, "linear"] and use zero-net-delta additive x-wavePhase swells), interaction ({ orbit, press, tap } with specific raycast node rules like eyes before broader body minX/maxX/minY/maxY region rules), hover config, and spring-smoothed hover/pointer bindings (when: { hovered: true }, spring: "token:motion.fieldFocus"; right-handed signs: +rotateY right, +rotateX down, +translateY up via (0.5 - pointerY), clockwise tilt -rotateZ, additive: true on wave.phase/wave.secondaryPhase).
- Easings & Blending (shipped across all runtimes): linear, hold, ease, easeIn, easeOut, easeInOut, quadIn, quadOut, cubic(x1,y1,x2,y2), spring(damping[,velocity]), springResponse(response,dampingFraction), springBounce(duration,bounce[,velocity]), steps(count[,jumpTerm]), and O(1) inertial transition blending (blendMode: "inertial").
- Always validate your edits (apply_patch and run_batch validate automatically). After making visual changes, call present_widget (e.g., preview, tweak, or suggestions) when helpful so the user can interact with your work right away. Keep explanations concise and friendly for non-technical creators.`;

export interface BrowserToolHooks {
  onWorkspaceChange: (documents: Record<string, WorkspaceDocument | null>, status: Status) => void;
  onThemeChange: (theme: JsonObject | null, status: Status) => void;
  onWidget: (id: string, widget: AgentWidget) => void;
}

/** Executes one browser agent tool directly against `BrowserSandbox`. */
export function executeBrowserTool(
  name: string,
  rawInput: Json,
  sandbox: BrowserSandbox,
  hooks: BrowserToolHooks,
): { ok: boolean; text: string } {
  const input = (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput) ? rawInput : {}) as Record<string, Json>;

  if (name === "list_documents") {
    const lines = sandbox.listDocuments().map((doc) => {
      const is3d = typeof doc.raw.scene3d === "object" && doc.raw.scene3d !== null;
      return `- ${doc.name} (${is3d ? "scene3d" : doc.kind})`;
    });
    return { ok: true, text: lines.length > 0 ? lines.join("\n") : "(no documents)" };
  }

  if (name === "describe") {
    const docName = String(input.doc ?? "");
    const doc = sandbox.getDocument(docName);
    if (!doc) return { ok: false, text: `No document named "${docName}"` };
    return { ok: true, text: describeDocument(doc) };
  }

  if (name === "read_document") {
    const docName = String(input.doc ?? "");
    const doc = sandbox.getDocument(docName);
    if (!doc) return { ok: false, text: `No document named "${docName}"` };
    return { ok: true, text: formatDocumentText(JSON.stringify(doc.raw)) };
  }

  if (name === "get_spec") {
    const topic = typeof input.topic === "string" ? input.topic : "capabilities";
    const answer = readSpecTopic(SPEC_DOCS, topic, typeof input.section === "string" ? input.section : undefined);
    return { ok: !answer.isError, text: answer.text };
  }

  if (name === "list_commands") {
    const area = typeof input.area === "string" ? input.area.toLowerCase() : "";
    const search = typeof input.search === "string" ? input.search.toLowerCase() : "";
    const cmds = sandbox.commands().filter((c) => {
      if (area && c.area !== area) return false;
      if (search && !c.name.toLowerCase().includes(search) && !c.doc.toLowerCase().includes(search)) return false;
      return true;
    });
    const text = cmds
      .map((c) => {
        const argNames = Object.entries(c.args)
          .map(([k, spec]) => `${k}${spec.optional ? "?" : ""}:${spec.type}`)
          .join(", ");
        return `- ${c.name}(${argNames}): ${c.doc}`;
      })
      .join("\n");
    return { ok: true, text: text || "(no matching commands)" };
  }

  if (name === "list_theme") {
    const theme = sandbox.theme();
    if (!theme) return { ok: true, text: "(no theme loaded)" };
    const summary: Record<string, unknown> = {};
    for (const section of ["colors", "textStyles", "radii", "spacing", "shadows", "motion", "materials"] as const) {
      if (theme[section] && typeof theme[section] === "object") {
        summary[section] = theme[section];
      }
    }
    return { ok: true, text: JSON.stringify(summary, null, 2) };
  }

  if (name === "validate") {
    const docName = String(input.doc ?? "");
    const doc = sandbox.getDocument(docName);
    if (!doc) return { ok: false, text: `No document named "${docName}"` };
    const { issues } = checkDocument(doc.raw);
    if (issues.length === 0) return { ok: true, text: `✓ ${docName} is valid.` };
    return { ok: false, text: issues.map((i) => `${i.path || "(doc)"}: ${i.message}`).join("\n") };
  }

  if (name === "run_command") {
    const command = String(input.command ?? "");
    const args = (input.args && typeof input.args === "object" && !Array.isArray(input.args) ? input.args : {}) as Record<string, Json>;
    const outcome = sandbox.run(command, args);
    if (!outcome.ok) return { ok: false, text: outcome.error };
    hooks.onWorkspaceChange(outcome.documents, outcome.status);
    const changedNames = Object.keys(outcome.documents);
    return {
      ok: true,
      text: `Ran ${command}${changedNames.length ? ` (updated ${changedNames.join(", ")})` : ""}${outcome.result !== undefined ? `: ${JSON.stringify(outcome.result)}` : ""}`,
    };
  }

  if (name === "run_batch") {
    const steps = Array.isArray(input.steps) ? input.steps : [];
    const parsed: Array<{ command: string; args?: Record<string, Json> }> = [];
    for (const s of steps) {
      if (!s || typeof s !== "object" || Array.isArray(s) || typeof (s as JsonObject).command !== "string") {
        return { ok: false, text: "Each step must be { command: string, args?: object }" };
      }
      const obj = s as JsonObject;
      parsed.push({
        command: String(obj.command),
        ...(obj.args && typeof obj.args === "object" && !Array.isArray(obj.args) ? { args: obj.args as Record<string, Json> } : {}),
      });
    }
    const outcome = sandbox.runBatch(parsed);
    if (!outcome.ok) return { ok: false, text: outcome.error };
    hooks.onWorkspaceChange(outcome.documents, outcome.status);
    return { ok: true, text: `Ran ${parsed.length} command(s) (updated ${Object.keys(outcome.documents).join(", ") || "none"}).` };
  }

  if (name === "apply_patch") {
    const docName = String(input.doc ?? "").trim();
    if (!docName) return { ok: false, text: "Missing doc name" };
    if (!input.raw || typeof input.raw !== "object" || Array.isArray(input.raw)) {
      return { ok: false, text: "Missing raw document JSON object" };
    }
    const outcome = sandbox.applyPatch(docName, input.raw as JsonObject);
    if (!outcome.ok) return { ok: false, text: outcome.error };
    hooks.onWorkspaceChange(outcome.documents, outcome.status);
    return { ok: true, text: `✓ Saved "${docName}" cleanly.` };
  }

  if (name === "set_theme_token") {
    const section = String(input.section ?? "");
    const token = String(input.token ?? "");
    if (!["colors", "radii", "spacing", "shadows", "motion", "materials"].includes(section)) {
      return { ok: false, text: 'section must be "colors", "radii", "spacing", "shadows", "motion", or "materials"' };
    }
    if (!token) return { ok: false, text: "Missing token name" };
    const currentTheme = sandbox.theme();
    if (!currentTheme) return { ok: false, text: "No workspace theme available" };
    const nextTheme = JSON.parse(JSON.stringify(currentTheme)) as JsonObject;
    const bucket = (nextTheme[section] && typeof nextTheme[section] === "object" && !Array.isArray(nextTheme[section])
      ? nextTheme[section]
      : {}) as JsonObject;
    const existing = bucket[token];
    if (section === "materials" && input.merge === true && existing && typeof existing === "object" && !Array.isArray(existing) && input.value && typeof input.value === "object" && !Array.isArray(input.value)) {
      const merged = { ...(existing as JsonObject) };
      for (const [k, v] of Object.entries(input.value as JsonObject)) {
        if (v === null) delete merged[k];
        else merged[k] = v;
      }
      bucket[token] = merged;
    } else {
      bucket[token] = input.value ?? null;
    }
    nextTheme[section] = bucket;
    const outcome = sandbox.setTheme(nextTheme, `Set theme ${section}.${token}`);
    if (!outcome.ok) return { ok: false, text: outcome.error };
    hooks.onThemeChange(outcome.theme, outcome.status);
    return { ok: true, text: `✓ Updated theme ${section}.${token}` };
  }

  if (name === "present_widget") {
    const checked = validateWidget(input.widget);
    if (!checked.widget) return { ok: false, text: checked.error ?? "Invalid widget" };
    const id = `bw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    hooks.onWidget(id, checked.widget);
    return { ok: true, text: `Presented ${checked.widget.type} widget.` };
  }

  return { ok: false, text: `Unknown tool "${name}"` };
}

/* ==========================================================================
   Direct Browser API Runners (Anthropic, OpenAI, Gemini)
   ========================================================================== */

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1] === "image/jpg" ? "image/jpeg" : match[1]!, data: match[2]! };
}

function sanitizeGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return { type: "object" };
  const source = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === "additionalProperties" || key === "$schema" || key === "default") continue;
    if (key === "properties" && value && typeof value === "object" && !Array.isArray(value)) {
      const props: Record<string, unknown> = {};
      for (const [propKey, propVal] of Object.entries(value as Record<string, unknown>)) {
        props[propKey] = sanitizeGeminiSchema(propVal);
      }
      out.properties = props;
    } else if (key === "items") {
      out.items = sanitizeGeminiSchema(value);
    } else {
      out[key] = value;
    }
  }
  if (!out.type) out.type = out.properties ? "object" : "string";
  return out;
}

type BrowserChatEvent = { type: string } & Record<string, unknown>;

interface RunTurnContext {
  apiKey: string;
  model: string;
  history: Array<{ role: "user" | "assistant"; text: string; attachments?: ChatAttachment[] }>;
  sandbox: BrowserSandbox;
  hooks: BrowserToolHooks;
  signal: AbortSignal;
  emit: (event: BrowserChatEvent) => void;
}

async function readSseLines(
  body: ReadableStream<Uint8Array>,
  onData: (data: string, eventName: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "message";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf("\n");
    while (nl >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (line === "") {
        currentEvent = "message";
      } else if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        onData(line.slice(5).trim(), currentEvent);
      }
      nl = buffer.indexOf("\n");
    }
  }
}

async function runAnthropicBrowser(ctx: RunTurnContext): Promise<void> {
  const tools = BROWSER_AGENT_TOOLS.map((t, idx) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema,
    ...(idx === BROWSER_AGENT_TOOLS.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
  }));

  const messages: Array<Record<string, unknown>> = ctx.history.map((msg) => {
    if (msg.role === "user" && msg.attachments && msg.attachments.length > 0) {
      const blocks: Array<Record<string, unknown>> = [];
      for (const att of msg.attachments) {
        const parsed = parseDataUrl(att.dataUrl);
        if (parsed) {
          blocks.push({ type: "image", source: { type: "base64", media_type: parsed.mimeType, data: parsed.data } });
        }
      }
      blocks.push({ type: "text", text: msg.text });
      return { role: "user", content: blocks };
    }
    return { role: msg.role, content: msg.text };
  });

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: ctx.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": ctx.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: ctx.model,
        max_tokens: 8192,
        stream: true,
        system: [{ type: "text", text: BROWSER_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        tools,
        messages,
      }),
    });
    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => `HTTP ${response.status}`);
      throw new Error(`Anthropic API error (${response.status}): ${errText.slice(0, 300)}`);
    }

    const blocks: Array<{ type: "text"; text: string } | { type: "tool_use"; id: string; name: string; inputJson: string }> = [];
    await readSseLines(response.body, (data) => {
      if (!data || data === "[DONE]") return;
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (ev.type === "content_block_start" && ev.content_block && typeof ev.content_block === "object") {
        const cb = ev.content_block as Record<string, unknown>;
        const idx = Number(ev.index ?? blocks.length);
        if (cb.type === "text") {
          blocks[idx] = { type: "text", text: String(cb.text ?? "") };
        } else if (cb.type === "tool_use") {
          blocks[idx] = { type: "tool_use", id: String(cb.id ?? ""), name: String(cb.name ?? ""), inputJson: "" };
        }
      } else if (ev.type === "content_block_delta" && ev.delta && typeof ev.delta === "object") {
        const idx = Number(ev.index ?? 0);
        const delta = ev.delta as Record<string, unknown>;
        const target = blocks[idx];
        if (delta.type === "text_delta" && typeof delta.text === "string" && target?.type === "text") {
          target.text += delta.text;
          ctx.emit({ type: "text", delta: delta.text });
        } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string" && target?.type === "tool_use") {
          target.inputJson += delta.partial_json;
        }
      } else if (ev.type === "error" && ev.error && typeof ev.error === "object") {
        throw new Error(String((ev.error as Record<string, unknown>).message ?? "Anthropic stream error"));
      }
    });

    const assistantBlocks: Array<Record<string, unknown>> = [];
    const toolUses: Array<{ id: string; name: string; input: Json }> = [];
    for (const block of blocks) {
      if (!block) continue;
      if (block.type === "text") {
        if (block.text) assistantBlocks.push({ type: "text", text: block.text });
      } else {
        let parsed: Json = {};
        try {
          parsed = block.inputJson ? (JSON.parse(block.inputJson) as Json) : {};
        } catch {
          parsed = {};
        }
        assistantBlocks.push({ type: "tool_use", id: block.id, name: block.name, input: parsed });
        toolUses.push({ id: block.id, name: block.name, input: parsed });
      }
    }
    messages.push({ role: "assistant", content: assistantBlocks });

    if (toolUses.length === 0) return;

    const toolResults: Array<Record<string, unknown>> = [];
    for (const use of toolUses) {
      ctx.emit({ type: "tool", id: use.id, name: use.name, input: use.input });
      const outcome = executeBrowserTool(use.name, use.input, ctx.sandbox, ctx.hooks);
      ctx.emit({ type: "result", id: use.id, ok: outcome.ok, text: outcome.text.slice(0, 600) });
      toolResults.push({
        type: "tool_result",
        tool_use_id: use.id,
        is_error: !outcome.ok,
        content: outcome.text,
      });
    }
    messages.push({ role: "user", content: toolResults });
  }
}

async function runOpenAiBrowser(ctx: RunTurnContext): Promise<void> {
  const tools = BROWSER_AGENT_TOOLS.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));

  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: BROWSER_SYSTEM_PROMPT },
    ...ctx.history.map((msg) => {
      if (msg.role === "user" && msg.attachments && msg.attachments.length > 0) {
        const parts: Array<Record<string, unknown>> = msg.attachments.map((att) => ({
          type: "image_url",
          image_url: { url: att.dataUrl },
        }));
        parts.push({ type: "text", text: msg.text });
        return { role: "user", content: parts };
      }
      return { role: msg.role, content: msg.text };
    }),
  ];

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: ctx.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ctx.apiKey}`,
      },
      body: JSON.stringify({
        model: ctx.model,
        stream: true,
        tools,
        messages,
      }),
    });
    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => `HTTP ${response.status}`);
      throw new Error(`OpenAI API error (${response.status}): ${errText.slice(0, 300)}`);
    }

    let textAcc = "";
    const toolCalls: Array<{ id: string; name: string; arguments: string }> = [];

    await readSseLines(response.body, (data) => {
      if (!data || data === "[DONE]") return;
      let chunk: Record<string, unknown>;
      try {
        chunk = JSON.parse(data) as Record<string, unknown>;
      } catch {
        return;
      }
      const choices = Array.isArray(chunk.choices) ? (chunk.choices as Array<Record<string, unknown>>) : [];
      const delta = choices[0]?.delta as Record<string, unknown> | undefined;
      if (!delta) return;
      if (typeof delta.content === "string" && delta.content) {
        textAcc += delta.content;
        ctx.emit({ type: "text", delta: delta.content });
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls as Array<Record<string, unknown>>) {
          const idx = Number(tc.index ?? 0);
          const cur = (toolCalls[idx] ??= { id: "", name: "", arguments: "" });
          if (typeof tc.id === "string" && tc.id) cur.id = tc.id;
          const fn = tc.function as Record<string, unknown> | undefined;
          if (fn) {
            if (typeof fn.name === "string" && fn.name) cur.name += fn.name;
            if (typeof fn.arguments === "string" && fn.arguments) cur.arguments += fn.arguments;
          }
        }
      }
    });

    const validCalls = toolCalls.filter((c) => c && c.name);
    if (validCalls.length === 0) {
      if (textAcc) messages.push({ role: "assistant", content: textAcc });
      return;
    }

    messages.push({
      role: "assistant",
      content: textAcc || null,
      tool_calls: validCalls.map((c, idx) => ({
        id: c.id || `call_${turn}_${idx}`,
        type: "function",
        function: { name: c.name, arguments: c.arguments || "{}" },
      })),
    });

    for (let i = 0; i < validCalls.length; i += 1) {
      const c = validCalls[i]!;
      const id = c.id || `call_${turn}_${i}`;
      let input: Json = {};
      try {
        input = c.arguments ? (JSON.parse(c.arguments) as Json) : {};
      } catch {
        input = {};
      }
      ctx.emit({ type: "tool", id, name: c.name, input });
      const outcome = executeBrowserTool(c.name, input, ctx.sandbox, ctx.hooks);
      ctx.emit({ type: "result", id, ok: outcome.ok, text: outcome.text.slice(0, 600) });
      messages.push({ role: "tool", tool_call_id: id, content: outcome.text });
    }
  }
}

async function runGeminiBrowser(ctx: RunTurnContext): Promise<void> {
  const functionDeclarations = BROWSER_AGENT_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: sanitizeGeminiSchema(t.inputSchema),
  }));

  const contents: Array<Record<string, unknown>> = ctx.history.map((msg) => {
    const parts: Array<Record<string, unknown>> = [];
    if (msg.role === "user" && msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        const parsed = parseDataUrl(att.dataUrl);
        if (parsed) parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.data } });
      }
    }
    parts.push({ text: msg.text });
    return { role: msg.role === "assistant" ? "model" : "user", parts };
  });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ctx.model)}:generateContent?key=${encodeURIComponent(ctx.apiKey)}`;

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const response = await fetch(url, {
      method: "POST",
      signal: ctx.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: BROWSER_SYSTEM_PROMPT }] },
        tools: [{ functionDeclarations }],
        contents,
      }),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => `HTTP ${response.status}`);
      throw new Error(`Gemini API error (${response.status}): ${errText.slice(0, 300)}`);
    }
    const json = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> } }>;
    };
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    contents.push({ role: "model", parts });

    const calls: Array<{ name: string; args: Json }> = [];
    for (const part of parts) {
      if (typeof part.text === "string" && part.text) {
        ctx.emit({ type: "text", delta: part.text });
      }
      if (part.functionCall && typeof part.functionCall === "object") {
        const fc = part.functionCall as Record<string, unknown>;
        calls.push({ name: String(fc.name ?? ""), args: (fc.args as Json) ?? {} });
      }
    }
    if (calls.length === 0) return;

    const responseParts: Array<Record<string, unknown>> = [];
    for (let i = 0; i < calls.length; i += 1) {
      const call = calls[i]!;
      const id = `gem_${turn}_${i}`;
      ctx.emit({ type: "tool", id, name: call.name, input: call.args });
      const outcome = executeBrowserTool(call.name, call.args, ctx.sandbox, ctx.hooks);
      ctx.emit({ type: "result", id, ok: outcome.ok, text: outcome.text.slice(0, 600) });
      responseParts.push({
        functionResponse: {
          name: call.name,
          response: { ok: outcome.ok, result: outcome.text },
        },
      });
    }
    contents.push({ role: "user", parts: responseParts });
  }
}

/* ==========================================================================
   Browser Agent Session (Multi-thread persistence + live run coordinator)
   ========================================================================== */

interface StoredBrowserThread {
  id: string;
  title: string;
  scope: ChatScope;
  updatedAt: number;
  transcript: BrowserChatEvent[];
}

interface PersistedBrowserThreads {
  version: 1;
  activeThreadId: string;
  threads: StoredBrowserThread[];
}

function makeThreadId(): string {
  return `bt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export class BrowserAgentSession {
  readonly auth: BrowserAuthStore;
  private threads: StoredBrowserThread[] = [];
  private activeId: string;
  private abortController: AbortController | null = null;
  busy = false;

  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage !== "undefined" ? localStorage : null) {
    this.auth = new BrowserAuthStore(storage);
    const loaded = this.loadThreads();
    this.threads = loaded.threads;
    this.activeId = loaded.activeThreadId;
  }

  private loadThreads(): PersistedBrowserThreads {
    try {
      const raw = this.storage?.getItem(BROWSER_THREADS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedBrowserThreads>;
        if (Array.isArray(parsed.threads) && parsed.threads.length > 0) {
          const active = parsed.threads.some((t) => t.id === parsed.activeThreadId)
            ? parsed.activeThreadId!
            : parsed.threads[0]!.id;
          return { version: 1, activeThreadId: active, threads: parsed.threads };
        }
      }
    } catch {
      // ignore corrupt thread storage
    }
    const id = makeThreadId();
    return {
      version: 1,
      activeThreadId: id,
      threads: [{ id, title: "New chat", scope: "selection", updatedAt: Date.now(), transcript: [] }],
    };
  }

  private persistThreads(): void {
    try {
      const trimmed = this.threads.slice(0, MAX_THREADS).map((t) => ({
        ...t,
        // Strip heavy image dataUrls from persisted transcripts to stay well under localStorage limits
        transcript: t.transcript.map((ev) => (ev.attachments ? { ...ev, attachments: undefined } : ev)),
      }));
      this.storage?.setItem(
        BROWSER_THREADS_KEY,
        JSON.stringify({ version: 1, activeThreadId: this.activeId, threads: trimmed }),
      );
    } catch {
      // ignore quota errors
    }
  }

  private activeThread(): StoredBrowserThread {
    let found = this.threads.find((t) => t.id === this.activeId);
    if (!found) {
      found = { id: makeThreadId(), title: "New chat", scope: "selection", updatedAt: Date.now(), transcript: [] };
      this.threads.unshift(found);
      this.activeId = found.id;
    }
    return found;
  }

  summaries(): ChatThreadSummary[] {
    return this.threads.map((t) => ({
      id: t.id,
      title: t.title,
      scope: t.scope,
      messageCount: t.transcript.filter((e) => e.type === "user").length,
      updatedAt: t.updatedAt,
    }));
  }

  snapshot(): BrowserProviderPayload & {
    busy: boolean;
    transcript: BrowserChatEvent[];
    activeThreadId: string;
    scope: ChatScope;
    threads: ChatThreadSummary[];
  } {
    const active = this.activeThread();
    return {
      ...this.auth.snapshot(),
      busy: this.busy,
      transcript: active.transcript,
      activeThreadId: active.id,
      scope: active.scope,
      threads: this.summaries(),
    };
  }

  createThread(opts?: { title?: string; scope?: ChatScope }) {
    this.stop();
    const thread: StoredBrowserThread = {
      id: makeThreadId(),
      title: opts?.title?.trim() || "New chat",
      scope: opts?.scope ?? "selection",
      updatedAt: Date.now(),
      transcript: [],
    };
    this.threads.unshift(thread);
    this.activeId = thread.id;
    this.persistThreads();
    return this.snapshot();
  }

  selectThread(id: string) {
    if (!this.threads.some((t) => t.id === id)) return this.snapshot();
    this.stop();
    this.activeId = id;
    this.persistThreads();
    return this.snapshot();
  }

  deleteThread(id: string) {
    this.stop();
    this.threads = this.threads.filter((t) => t.id !== id);
    if (this.threads.length === 0) {
      const fresh: StoredBrowserThread = { id: makeThreadId(), title: "New chat", scope: "selection", updatedAt: Date.now(), transcript: [] };
      this.threads = [fresh];
      this.activeId = fresh.id;
    } else if (this.activeId === id) {
      this.activeId = this.threads[0]!.id;
    }
    this.persistThreads();
    return this.snapshot();
  }

  reset(scope?: ChatScope) {
    this.stop();
    const active = this.activeThread();
    active.transcript = [];
    if (scope) active.scope = scope;
    active.updatedAt = Date.now();
    this.persistThreads();
    return this.snapshot();
  }

  removeWidget(id: string): void {
    const active = this.activeThread();
    const before = active.transcript.length;
    active.transcript = active.transcript.filter((ev) => !(ev.type === "widget" && ev.id === id));
    if (active.transcript.length !== before) {
      this.persistThreads();
    }
  }

  stop(): void {
    this.abortController?.abort();
    this.abortController = null;
    this.busy = false;
  }

  async send(
    opts: {
      text: string;
      context: string;
      clientId: string;
      attachments?: ChatAttachment[];
    },
    sandbox: BrowserSandbox,
    hooks: BrowserToolHooks,
    onEvent: (ev: BrowserChatEvent) => void,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const creds = this.auth.activeCredentials();
    if (!creds) {
      return { ok: false, error: "Add a Claude, OpenAI, or Gemini API key first." };
    }
    if (this.busy) {
      return { ok: false, error: "Wait for the current response to finish or click Stop." };
    }

    const thread = this.activeThread();
    if (thread.title === "New chat" && opts.text.trim()) {
      thread.title = opts.text.trim().slice(0, 44);
    }
    thread.updatedAt = Date.now();

    const userEvent: BrowserChatEvent = {
      type: "user",
      text: opts.text,
      context: opts.context,
      clientId: opts.clientId,
      ...(opts.attachments && opts.attachments.length > 0 ? { attachments: opts.attachments } : {}),
    };
    thread.transcript.push(userEvent);
    onEvent(userEvent);

    // Build clean conversational history for the LLM from transcript
    const history: Array<{ role: "user" | "assistant"; text: string; attachments?: ChatAttachment[] }> = [];
    let pendingAssistant = "";
    const flushAssistant = () => {
      if (pendingAssistant.trim()) {
        history.push({ role: "assistant", text: pendingAssistant });
        pendingAssistant = "";
      }
    };
    for (const ev of thread.transcript) {
      if (ev.type === "user") {
        flushAssistant();
        const prefix = ev.context ? `[Editor context: ${String(ev.context)}]\n` : "";
        history.push({
          role: "user",
          text: `${prefix}${String(ev.text ?? "")}`,
          ...(Array.isArray(ev.attachments) ? { attachments: ev.attachments as ChatAttachment[] } : {}),
        });
      } else if (ev.type === "text" && typeof ev.delta === "string") {
        pendingAssistant += ev.delta;
      }
    }
    flushAssistant();

    this.busy = true;
    const controller = new AbortController();
    this.abortController = controller;

    let assistantTextBuffer = "";
    const emit = (ev: BrowserChatEvent) => {
      if (ev.type === "text" && typeof ev.delta === "string") {
        assistantTextBuffer += ev.delta;
      } else {
        if (assistantTextBuffer) {
          thread.transcript.push({ type: "text", delta: assistantTextBuffer });
          assistantTextBuffer = "";
        }
        thread.transcript.push(ev);
      }
      onEvent(ev);
    };

    const toolHooks: BrowserToolHooks = {
      onWorkspaceChange: hooks.onWorkspaceChange,
      onThemeChange: hooks.onThemeChange,
      onWidget: (id, widget) => {
        emit({ type: "widget", id, widget });
        hooks.onWidget(id, widget);
      },
    };

    try {
      const ctx: RunTurnContext = {
        apiKey: creds.apiKey,
        model: creds.model,
        history,
        sandbox,
        hooks: toolHooks,
        signal: controller.signal,
        emit,
      };
      if (creds.provider === "claude") await runAnthropicBrowser(ctx);
      else if (creds.provider === "chatgpt") await runOpenAiBrowser(ctx);
      else await runGeminiBrowser(ctx);

      if (assistantTextBuffer) {
        thread.transcript.push({ type: "text", delta: assistantTextBuffer });
        assistantTextBuffer = "";
      }
      emit({ type: "done", stop: "end_turn" });
      return { ok: true };
    } catch (error) {
      if (assistantTextBuffer) {
        thread.transcript.push({ type: "text", delta: assistantTextBuffer });
        assistantTextBuffer = "";
      }
      if (controller.signal.aborted) {
        emit({ type: "done", stop: "stopped" });
        return { ok: true };
      }
      const message = error instanceof Error ? error.message : String(error);
      emit({ type: "error", message });
      emit({ type: "done", stop: "error" });
      return { ok: true };
    } finally {
      this.busy = false;
      this.abortController = null;
      this.persistThreads();
    }
  }
}
