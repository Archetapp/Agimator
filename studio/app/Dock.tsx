import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import type { Json, StagedChange, WorkspaceDocument } from "../core/index.js";
import {
  AgentWidgetCard,
  buildCompareWidget,
  buildPaletteWidget,
  buildPreviewWidget,
  buildSuggestionsWidget,
  buildTweakWidget,
  focusInStudio,
} from "./AgentWidgets.js";
import { imageFilesFromClipboard, MAX_ATTACHMENTS, readImageFiles } from "./attachments.js";
import { RightTabs } from "./Chrome.js";
import { Icon } from "./icons.js";
import { MarkdownView } from "./markdown.js";
import { ProviderAuthPanel, ProviderQuickConnect, ProviderTrigger } from "./ProviderAuthPanel.js";
import {
  createChatThread,
  deleteChatThread,
  exportDocument,
  openPalette,
  presentLocalWidget,
  resetChat,
  select,
  selectChatThread,
  selectionContext,
  sendChat,
  settleAgent,
  stopChat,
  toast,
  update,
  updateDock,
  useStudio,
  type Area,
  type ChatAttachment,
  type ChatItem,
  type ProviderId,
} from "./store.js";

interface StarterCard {
  label: string;
  desc: string;
  icon: string;
  accent: "purple" | "blue" | "green" | "orange" | "pink";
  prompt: string;
}

const STARTERS: Record<string, StarterCard[]> = {
  component: [
    {
      label: "Make the press feel juicier",
      desc: "Dial in spring rebound + send a live feel tuner",
      icon: "zap",
      accent: "purple",
      prompt: "Make the press interaction feel more tactile and springy, then present a live preview and tweak widget so I can dial it in.",
    },
    {
      label: "Add a loading state",
      desc: "Design a clean theme-tokenized loading variant",
      icon: "sparkles",
      accent: "blue",
      prompt: "Add a polished loading state using workspace theme tokens and present a side-by-side compare widget.",
    },
    {
      label: "Audit Light & Dark",
      desc: "Inspect both appearances and suggest contrast tweaks",
      icon: "palette",
      accent: "orange",
      prompt: "Check this component in Light and Dark appearance, present a compare widget and palette widget with any improvements.",
    },
    {
      label: "Suggest 3 upgrades",
      desc: "Get interactive 1-click polish ideas",
      icon: "wand",
      accent: "pink",
      prompt: "Inspect this component and present a suggestions widget with 3 high-impact micro-interaction or visual upgrades.",
    },
  ],
  animation: [
    {
      label: "Heavier spring landing",
      desc: "Add anticipation, overshoot, and a live feel tuner",
      icon: "curve",
      accent: "purple",
      prompt: "Give this animation a heavier, more satisfying spring landing, then present a live preview and tweak widget.",
    },
    {
      label: "Add a haptic cue at peak",
      desc: "Sync a tactile hit right where the motion lands",
      icon: "zap",
      accent: "green",
      prompt: "Find the peak impact frame, add a haptic cue there, and present a live playable preview widget.",
    },
    {
      label: "Compare key frames",
      desc: "Inspect start, peak, and settle side by side",
      icon: "compare",
      accent: "pink",
      prompt: "Present a compare widget showing the key motion beats of this animation, plus suggestions to elevate it.",
    },
    {
      label: "Tune timing & params",
      desc: "Open interactive sliders and easing curves",
      icon: "sliders",
      accent: "blue",
      prompt: "Present an interactive tweak widget with sliders and easing curve options so I can dial in the feel of this animation.",
    },
  ],
  scene3d: [
    {
      label: "Add a tilted showcase pose",
      desc: "Dramatic 3/4 hero angle with spring transition",
      icon: "cube",
      accent: "purple",
      prompt: "Add a dramatic 3/4 showcase pose state with a spring transition, then present an orbitable live 3D preview widget.",
    },
    {
      label: "Compare all 3D poses",
      desc: "Inspect every state side-by-side in WebGL",
      icon: "compare",
      accent: "pink",
      prompt: "Render all 3D states side by side and present an interactive compare widget.",
    },
    {
      label: "Polish lighting & shadow",
      desc: "Enhance PBR depth and lift-reactive ground shadow",
      icon: "sparkles",
      accent: "orange",
      prompt: "Inspect the lighting, materials, and contact shadow on this 3D scene and suggest upgrades via a suggestions widget.",
    },
    {
      label: "Preview Swift bindings",
      desc: "Inspect generated SceneKit host integration",
      icon: "code",
      accent: "blue",
      prompt: "Preview the generated Swift bindings for this 3D scene and summarize how to wire it in an app.",
    },
  ],
  none: [
    {
      label: "Create a springy card component",
      desc: "Build a tactile interactive card with states",
      icon: "components",
      accent: "purple",
      prompt: "Create a fun, tactile card component with default and pressed states using theme tokens, and present a live preview widget.",
    },
    {
      label: "Design a notification toast pill",
      desc: "Floating status pill with theme tokens & entrance motion",
      icon: "sparkles",
      accent: "pink",
      prompt: "Create a polished notification toast pill component with success and warning variants, spring entrance motion, and theme tokens, then present a live preview widget.",
    },
    {
      label: "Build a 2D celebration burst",
      desc: "Confetti or sparkle animation with haptic cues",
      icon: "zap",
      accent: "orange",
      prompt: "Create a celebratory 2D confetti burst animation with energetic arcs and a haptic cue at peak, then present a live playable preview widget.",
    },
    {
      label: "Build a 3D showcase scene",
      desc: "Create an orbitable 3D object with spring poses",
      icon: "cube",
      accent: "blue",
      prompt: "Create a new 3D showcase scene with two contrasting poses and a spring transition, then present an interactive 3D preview widget.",
    },
    {
      label: "Explore the library",
      desc: "Survey components, animations, and 3D scenes",
      icon: "search",
      accent: "green",
      prompt: "What's in the workspace library? Summarize the highlights and suggest fun things we could polish next with a suggestions widget.",
    },
  ],
  theme: [
    {
      label: "Explore & customize palettes",
      desc: "Pick a prefilled Brainblast palette or build your own",
      icon: "palette",
      accent: "orange",
      prompt: "Present an interactive palette widget with 4 prefilled Brainblast design-system palettes (including radii, shadows, and motion) and allowCustom enabled so I can pick one, customize colors/scales, or make my own.",
    },
    {
      label: "Create a component from this theme",
      desc: "Prompt me on color & shape choices first, then build it",
      icon: "components",
      accent: "purple",
      prompt: "Let's design a new reusable Brainblast UI component together! Start by presenting a palette widget with 3–4 prefilled directions (using our theme colors, radii, shadows, and motion) so I can pick or customize the look first.",
    },
    {
      label: "Add a custom accent palette",
      desc: "Create new Light & Dark color tokens in brainblast.theme.json",
      icon: "sparkles",
      accent: "pink",
      prompt: "Help me craft a brand-new Light & Dark accent color palette for our design system. Present a customizable palette widget so I can pick or tweak the exact colors before saving them to the theme.",
    },
    {
      label: "Audit design system tokens",
      desc: "Check token coverage across colors, radii, spacing, shadows & motion",
      icon: "check",
      accent: "green",
      prompt: "Audit our workspace design system tokens (colors, text styles, radii, spacing, shadows, and motion) and suggest any gaps or refinements via a suggestions widget.",
    },
  ],
};

interface SlashCommand {
  cmd: string;
  label: string;
  desc: string;
  icon: string;
  local?: boolean;
}

const SLASH_COMMANDS: SlashCommand[] = [
  { cmd: "/new", label: "New with Agent", desc: "Open popup to create a new component, animation, or 3D scene", icon: "plus", local: true },
  { cmd: "/preview", label: "Live Preview Widget", desc: "Interactive mini-stage with playable timelines & states", icon: "eye", local: true },
  { cmd: "/tweak", label: "Feel & Param Tuner", desc: "Open live sliders & animated easing curve picker", icon: "sliders", local: true },
  { cmd: "/compare", label: "Compare Variants", desc: "Compare states, Light/Dark, or animation keyframes", icon: "compare", local: true },
  { cmd: "/suggest", label: "Interactive Ideas", desc: "Show clickable polish suggestions for this doc", icon: "wand", local: true },
  { cmd: "/palette", label: "Theme Palette", desc: "Inspect Light & Dark theme color tokens", icon: "palette", local: true },
  { cmd: "/export", label: "Export .agim", desc: "Download the selected document as a .agim file", icon: "download", local: true },
  { cmd: "/dark", label: "Toggle Light / Dark", desc: "Switch Studio appearance instantly", icon: "moon", local: true },
  { cmd: "/render", label: "Render & Audit", desc: "Ask Agent to render and visually critique selection", icon: "sparkles" },
  { cmd: "/health", label: "Workspace Health", desc: "Ask Agent to validate every document in workspace", icon: "check" },
];

const WORKING_PHRASES = [
  "Sculpting motion…",
  "Dialing in spring physics…",
  "Checking Light & Dark…",
  "Crafting interactive preview…",
  "Polishing keyframes…",
];

function argSummary(input: Json): string {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return "";
  const args = (input as Record<string, Json>).args ?? input;
  if (typeof args !== "object" || args === null || Array.isArray(args)) return "";
  return Object.entries(args as Record<string, Json>)
    .filter(([key]) => !["doc", "controls", "items", "variants", "changes", "nextSteps", "actions", "highlights"].includes(key))
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(" · ")
    .slice(0, 100);
}

function friendlyToolName(item: Extract<ChatItem, { kind: "tool" }>): string {
  if (item.name === "run_command" && typeof item.input === "object" && item.input && !Array.isArray(item.input)) {
    return String((item.input as Record<string, Json>).command ?? "run_command");
  }
  const labels: Record<string, string> = {
    list_documents: "List documents",
    describe: "Inspect document",
    read_document: "Read source",
    list_commands: "Check commands",
    get_spec: "Read spec",
    list_theme: "Inspect theme",
    inspect_scene3d: "Evaluate 3D scene",
    codegen_preview: "Generate code",
    workspace_health: "Health check",
    validate: "Validate",
    run_batch: "Run atomic batch",
    apply_patch: "Apply patch",
    render_frame: "Render preview",
    present_widget: "Present widget",
    play_on_device: "Send to device",
    run_fixtures: "Run tests",
  };
  return labels[item.name] ?? item.name;
}

/** Rich GitHub-Flavored Markdown renderer with clickable workspace document pills. */
function RichText({ text, docNames }: { text: string; docNames: Set<string> }): ReactElement {
  return <MarkdownView text={text} docNames={docNames} onSelectDoc={(name) => focusInStudio(name)} />;
}

type ToolItem = Extract<ChatItem, { kind: "tool" }>;
type GroupedEntry =
  | { kind: "single"; item: Exclude<ChatItem, ToolItem>; index: number }
  | { kind: "tools"; tools: ToolItem[]; index: number };

function groupChatItems(items: ChatItem[]): GroupedEntry[] {
  const out: GroupedEntry[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.kind === "tool") {
      // Hide completed present_widget tool chrome when the live widget card itself is displayed
      if (item.name === "present_widget" && item.status === "ok" && !item.image) continue;
      const prev = out.at(-1);
      if (prev && prev.kind === "tools") prev.tools.push(item);
      else out.push({ kind: "tools", tools: [item], index: i });
    } else {
      out.push({ kind: "single", item, index: i });
    }
  }
  return out;
}

/** Collapsible animated activity group for consecutive tool calls, with clickable render previews. */
function ToolGroupRow({
  tools,
  onZoomImage,
}: {
  tools: ToolItem[];
  onZoomImage: (src: string, label: string) => void;
}): ReactElement {
  const anyRunning = tools.some((t) => t.status === "running");
  const anyError = tools.some((t) => t.status === "error");
  const [expanded, setExpanded] = useState(anyError);
  const renders = tools.filter((t) => Boolean(t.image));
  const latest = tools.at(-1)!;

  return (
    <div className={`dock-activity${anyRunning ? " running" : ""}${anyError ? " has-error" : ""}`}>
      <button
        type="button"
        className="dock-activity-head"
        onClick={() => setExpanded((e) => !e)}
      >
        <span className={`dock-act-dot ${anyRunning ? "running" : anyError ? "error" : "ok"}`} />
        <span className="dock-act-title">
          {anyRunning
            ? `${friendlyToolName(latest)}…`
            : tools.length === 1
              ? friendlyToolName(latest)
              : `${tools.length} actions · ${friendlyToolName(latest)}`}
        </span>
        <span className="spacer" />
        <Icon name={expanded ? "chevronDown" : "chevronRight"} size={12} />
      </button>

      {expanded ? (
        <div className="dock-activity-steps">
          {tools.map((tool) => (
            <div key={tool.id} className="dock-step-row" title={tool.text}>
              <span className={`dock-step-dot ${tool.status}`} />
              <code className="dock-step-name">{friendlyToolName(tool)}</code>
              <span className="dock-step-args">{argSummary(tool.input)}</span>
              {tool.status === "error" && tool.text ? (
                <div className="dock-step-err">{tool.text}</div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {renders.length > 0 ? (
        <div className="dock-renders-grid">
          {renders.map((tool) => {
            const src = `data:image/png;base64,${tool.image!}`;
            const label = tool.text || friendlyToolName(tool);
            return (
              <button
                key={tool.id}
                type="button"
                className="dock-render-card"
                title="Click to inspect full render"
                onClick={() => onZoomImage(src, label)}
              >
                <img src={src} alt={label} />
                <span className="dock-render-cap">
                  <Icon name="eye" size={11} />
                  <span>{label}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** Shows where a staged change is: its document, and its part or state when it names one. */
function reveal(change: StagedChange, area: Area): void {
  const doc =
    typeof change.args.doc === "string"
      ? change.args.doc
      : change.command === "scene3d.create" && typeof change.args.name === "string"
        ? change.args.name
        : null;
  if (!doc) return;
  const kind = change.command.startsWith("component.") ? "components" : change.command.startsWith("document.") ? area : "animations";
  update({ area: kind });
  select({ doc });
  const part =
    typeof change.args.part === "string"
      ? change.args.part
      : change.command.startsWith("scene3d.") && change.command !== "scene3d.create" && typeof change.args.name === "string"
        ? change.args.name
        : null;
  select({ part, state: typeof change.args.state === "string" ? change.args.state : null });
}

function changeVerb(command: string): "added" | "removed" | "updated" {
  if (/create|add|duplicate/i.test(command)) return "added";
  if (/delete|remove/i.test(command)) return "removed";
  return "updated";
}

function StagedTray({ onApplied }: { onApplied: () => void }): ReactElement | null {
  const { status, dock, area } = useStudio();
  const staged = status.staged;
  const [open, setOpen] = useState(true);
  const [burst, setBurst] = useState(false);

  if (staged.count === 0) return null;
  const ticked = staged.changes.filter((change) => !dock.unticked.includes(change.id)).length;
  const toggle = (id: number) =>
    updateDock({
      unticked: dock.unticked.includes(id) ? dock.unticked.filter((other) => other !== id) : [...dock.unticked, id],
    });

  const handleApply = async () => {
    setBurst(true);
    onApplied();
    await settleAgent(true);
    window.setTimeout(() => setBurst(false), 750);
  };

  return (
    <div className="dock-staged-tray">
      <div className="dock-staged-head">
        <button type="button" className="dock-staged-toggle" onClick={() => setOpen((o) => !o)}>
          <span className="dock-staged-count">{staged.count}</span>
          <span>
            <b>Staged change{staged.count === 1 ? "" : "s"}</b>
            <span className="muted"> · {staged.documents.join(", ")}</span>
          </span>
          <Icon name={open ? "chevronDown" : "chevronRight"} size={12} />
        </button>
        <div className="dock-staged-actions">
          <button type="button" className="dock-btn-ghost" onClick={() => void settleAgent(false)}>
            Discard
          </button>
          <button
            type="button"
            className="dock-btn-apply"
            disabled={ticked === 0}
            onClick={() => void handleApply()}
          >
            <Icon name="check" size={12} />
            {ticked === staged.count ? "Apply" : `Apply ${ticked}/${staged.count}`}
            {burst ? (
              <span className="dock-confetti" aria-hidden="true">
                {Array.from({ length: 10 }, (_, i) => (
                  <span key={i} className="dock-confetti-bit" style={{ "--i": i } as CSSProperties} />
                ))}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {open ? (
        <div className="dock-staged-list">
          {staged.changes.map((change) => {
            const verb = changeVerb(change.command);
            return (
              <label key={change.id} className="dock-change" onMouseEnter={() => reveal(change, area)}>
                <input
                  type="checkbox"
                  checked={!dock.unticked.includes(change.id)}
                  onChange={() => toggle(change.id)}
                />
                <span className={`w-diff-pill ${verb}`}>
                  {verb === "added" ? "+" : verb === "removed" ? "−" : "~"}
                </span>
                <span className="dock-change-copy">
                  <b>{change.label}</b>
                  {argSummary(change.args) ? <span className="muted"> {argSummary(change.args)}</span> : null}
                </span>
              </label>
            );
          })}
          {staged.personEdited.length > 0 ? (
            <div className="dock-staged-note">
              Your edits on {staged.personEdited.join(", ")} are preserved whichever you choose.
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Living animated Agimator Orb avatar in the Dock header. */
function AgentOrb({ state }: { state: "idle" | "working" | "celebrate" }): ReactElement {
  return (
    <div className={`dock-orb ${state}`} aria-hidden="true">
      <span className="dock-orb-ring r1" />
      <span className="dock-orb-ring r2" />
      <span className="dock-orb-core">
        <Icon name="sparkles" size={13} />
      </span>
    </div>
  );
}

/** Interactive context bar showing target scope (selected doc vs freeform/new), live selection chips & appearance toggle. */
function ContextStrip({
  docObj,
  kind,
  onFocusComposer,
}: {
  docObj: WorkspaceDocument | undefined;
  kind: string;
  onFocusComposer: () => void;
}): ReactElement {
  const { selection, appearance, frame, dock } = useStudio();
  const detached = dock.scope === "workspace" || !docObj;
  return (
    <div className="dock-context-bar">
      {docObj ? (
        <div className="dock-scope-seg" role="group" aria-label="Chat target">
          <button
            type="button"
            className={`dock-scope-btn${!detached ? " on" : ""}`}
            title={`Target ${docObj.name} (${selectionContext("selection")})`}
            onClick={() => updateDock({ scope: "selection" })}
          >
            <Icon name={kind === "scene3d" ? "cube" : kind === "component" ? "components" : "animations"} size={11} />
            <span>{docObj.name}</span>
          </button>
          <button
            type="button"
            className={`dock-scope-btn${detached ? " on new-mode" : ""}`}
            title="Detach from current document — describe a new component or chat freely"
            onClick={() => {
              updateDock({ scope: "workspace" });
              onFocusComposer();
            }}
          >
            <Icon name="sparkles" size={11} />
            <span>New</span>
          </button>
        </div>
      ) : (
        <span className="dock-ctx-chip primary" title={selectionContext("workspace")}>
          <Icon name="sparkles" size={11} />
          <span>New / Freeform</span>
        </span>
      )}
      {!detached && selection.part ? <span className="dock-ctx-chip">part · {selection.part}</span> : null}
      {!detached && selection.node ? <span className="dock-ctx-chip">node · {selection.node}</span> : null}
      {!detached && selection.state ? <span className="dock-ctx-chip">state · {selection.state}</span> : null}
      {!detached && docObj && kind === "animation" ? <span className="dock-ctx-chip">f {frame.toFixed(0)}</span> : null}
      <span className="spacer" />
      <button
        type="button"
        className="dock-ctx-toggle"
        title="Toggle Light / Dark appearance"
        onClick={() => update({ appearance: appearance === "light" ? "dark" : "light" })}
      >
        <Icon name={appearance === "light" ? "sun" : "moon"} size={11} />
        {appearance === "light" ? "Light" : "Dark"}
      </button>
    </div>
  );
}

/** The Agimator Studio Agent Co-pilot Dock (⌘J): multi-provider auth, animated chat, live playable widgets & staged review. */
export function Dock(): ReactElement | null {
  const { dock, selection, documents, theme, appearance, rightTab, area } = useStudio();
  const [pickedProvider, setPickedProvider] = useState<ProviderId | null>(null);
  const [width, setWidth] = useState(416);
  const [slashIndex, setSlashIndex] = useState(0);
  const [celebrating, setCelebrating] = useState(false);
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [lightbox, setLightbox] = useState<{ src: string; label: string } | null>(null);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [threadsOpen, setThreadsOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);
  const prevItemCountRef = useRef(dock.items.length);

  const addImages = async (files: Iterable<File>) => {
    const { attachments: added, skipped } = await readImageFiles(files, attachments.length);
    if (added.length > 0) setAttachments((prev) => [...prev, ...added].slice(0, MAX_ATTACHMENTS));
    if (skipped > 0 && added.length === 0) toast(`Only up to ${MAX_ATTACHMENTS} image references can be attached`, "error");
  };

  const draft = dock.draft;
  const setDraft = (next: string) => updateDock({ draft: next });

  // Open already anchored at the bottom (dock-body uses column-reverse so scrollTop = 0 IS the bottom on frame 0)
  useLayoutEffect(() => {
    if (!dock.open) {
      wasOpenRef.current = false;
      return;
    }
    const el = scroller.current;
    if (el) el.scrollTop = 0;
    wasOpenRef.current = true;
    prevItemCountRef.current = dock.items.length;
  }, [dock.open, rightTab]);

  // Smoothly follow only when new messages/widgets arrive while the dock is already open
  useEffect(() => {
    if (!dock.open) return;
    const prevCount = prevItemCountRef.current;
    prevItemCountRef.current = dock.items.length;
    if (!wasOpenRef.current) return;
    const el = scroller.current;
    if (!el) return;
    const addedItem = dock.items.length > prevCount;
    const nearBottom = Math.abs(el.scrollTop) < 120;
    if (addedItem || nearBottom) {
      el.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [dock.items.length, dock.items.at(-1), dock.busy]);

  useEffect(() => {
    if (dock.open && dock.draft) textareaRef.current?.focus();
  }, [dock.open, dock.draft]);

  useEffect(() => {
    if (!dock.busy) return;
    const id = window.setInterval(() => setPhraseIdx((i) => (i + 1) % WORKING_PHRASES.length), 2400);
    return () => window.clearInterval(id);
  }, [dock.busy]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(140, Math.max(38, el.scrollHeight))}px`;
  }, [draft]);

  const docNames = useMemo(() => new Set(Object.keys(documents)), [documents]);
  const grouped = useMemo(() => groupChatItems(dock.items), [dock.items]);

  const docObj = selection.doc ? documents[selection.doc] : undefined;
  const kind = !docObj
    ? "none"
    : typeof docObj.raw.scene3d === "object" && docObj.raw.scene3d !== null
      ? "scene3d"
      : docObj.kind;
  const isDetached = dock.scope === "workspace" || !docObj;
  const effectiveKind = area === "theme" ? "theme" : isDetached ? "none" : kind;

  const slashQuery = draft.startsWith("/") && !draft.includes(" ") ? draft.toLowerCase() : null;
  const slashMatches = useMemo(
    () =>
      slashQuery !== null
        ? SLASH_COMMANDS.filter((c) => c.cmd.startsWith(slashQuery) || c.label.toLowerCase().includes(slashQuery.slice(1)))
        : [],
    [slashQuery],
  );

  useEffect(() => setSlashIndex(0), [slashQuery]);

  if (!dock.open) return null;

  const spawnWidget = async (which: "preview" | "tweak" | "compare" | "suggest" | "palette") => {
    if (which === "palette") {
      await presentLocalWidget(buildPaletteWidget(theme, docObj));
      return;
    }
    const target = docObj ?? Object.values(documents)[0];
    if (!target) {
      toast("Select a component or animation first", "error");
      return;
    }
    if (which === "preview") await presentLocalWidget(buildPreviewWidget(target));
    else if (which === "tweak") await presentLocalWidget(buildTweakWidget(target, theme));
    else if (which === "compare") await presentLocalWidget(buildCompareWidget(target));
    else if (which === "suggest") await presentLocalWidget(buildSuggestionsWidget(target));
  };

  const runSlash = (cmd: string): boolean => {
    const clean = cmd.trim().toLowerCase();
    if (clean === "/new") {
      openPalette("document.create", { kind: area === "animations" ? "animation" : "component" });
      return true;
    }
    if (clean === "/preview") { void spawnWidget("preview"); return true; }
    if (clean === "/tweak") { void spawnWidget("tweak"); return true; }
    if (clean === "/compare") { void spawnWidget("compare"); return true; }
    if (clean === "/suggest") { void spawnWidget("suggest"); return true; }
    if (clean === "/palette") { void spawnWidget("palette"); return true; }
    if (clean === "/export") { void exportDocument("agim", { doc: docObj?.name ?? null }); return true; }
    if (clean === "/dark") {
      update({ appearance: appearance === "light" ? "dark" : "light" });
      toast(`Switched to ${appearance === "light" ? "Dark" : "Light"} mode`);
      return true;
    }
    if (clean === "/render") {
      dispatchPrompt("Render the current selection in Light and Dark mode, critique what you see, and send a preview + suggestions widget.");
      return true;
    }
    if (clean === "/health") {
      dispatchPrompt("Run workspace_health across every document and send a summary widget with the findings.");
      return true;
    }
    return false;
  };

  const dispatchPrompt = (text: string, customAttachments?: ChatAttachment[]) => {
    const trimmed = text.trim();
    const attached = customAttachments ?? attachments;
    if (!trimmed && attached.length === 0) return;
    if (trimmed.startsWith("/") && attached.length === 0 && runSlash(trimmed)) {
      setDraft("");
      return;
    }
    if (dock.available) {
      void sendChat(trimmed, { attachments: attached });
      setDraft("");
      if (!customAttachments) setAttachments([]);
      return;
    }
    updateDock({ authOpen: true });
    toast("Sign in to Claude, ChatGPT, or Google to send messages");
  };

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startW = width;
    const move = (e: PointerEvent) => {
      const next = Math.max(350, Math.min(640, startW + (startX - e.clientX)));
      setWidth(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const triggerCelebrate = () => {
    setCelebrating(true);
    window.setTimeout(() => setCelebrating(false), 1100);
  };

  const orbState = dock.busy ? "working" : celebrating ? "celebrate" : "idle";
  const starters = STARTERS[effectiveKind] ?? STARTERS.none!;

  return (
    <aside className="dock dock-v2" style={{ "--dock-w": `${width}px` } as CSSProperties}>
      <div className="dock-resize-handle" title="Drag to resize Agent Dock" onPointerDown={startResize} />
      <RightTabs />

      {/* Living Animated Header */}
      <div className="dock-head">
        <AgentOrb state={orbState} />
        <div className="dock-title">
          <div className="dock-title-row">
            <b>Agent Co-pilot</b>
            <span className={`dock-status-pill${dock.busy ? " busy" : dock.available ? " live" : " mcp"}`}>
              <span className="dock-status-dot" />
              {dock.busy ? "Creating" : dock.available ? (dock.providerLabel ?? "Ready") : "Sign in"}
            </span>
          </div>
          <span className="dock-subtitle">
            {dock.available
              ? `${dock.providerLabel ?? "Agent"} · ${dock.method === "account" ? "Account" : "API key"}`
              : "Connect Claude, ChatGPT, or Google"}
          </span>
        </div>
        <span className="spacer" />
        <button
          type="button"
          className="dock-head-btn"
          title="Drop a live interactive preview widget"
          onClick={() => void spawnWidget("preview")}
        >
          <Icon name="eye" size={13} />
        </button>
        <button
          type="button"
          className="dock-head-btn"
          title="Open Feel & Param Tuner widget"
          onClick={() => void spawnWidget("tweak")}
        >
          <Icon name="sliders" size={13} />
        </button>
        <button
          type="button"
          className="dock-head-btn"
          title="New component or animation with Agent (⌘N)"
          onClick={() => openPalette("document.create", { kind: area === "animations" ? "animation" : "component" })}
        >
          <Icon name="plus" size={13} />
        </button>
        <button
          type="button"
          className={`dock-head-btn${threadsOpen ? " on" : ""}`}
          title="Saved chat threads"
          onClick={() => setThreadsOpen((open) => !open)}
        >
          <Icon name="messages" size={13} />
        </button>
        <button
          type="button"
          className="dock-head-btn"
          title="Start a new chat thread (keeps previous chats)"
          onClick={() => {
            setThreadsOpen(false);
            void createChatThread();
          }}
        >
          <Icon name="refresh" size={13} />
        </button>
        <button
          type="button"
          className="dock-head-btn"
          title="Close Agent Dock (⌘J)"
          onClick={() => updateDock({ open: false })}
        >
          <Icon name="close" size={13} />
        </button>
      </div>

      {threadsOpen ? (
        <div className="dock-threads-panel">
          <div className="dock-threads-head">
            <b>Chat threads</b>
            <span className="dock-threads-count">{dock.threads.length}</span>
            <span className="spacer" />
            <button
              type="button"
              className="dock-threads-new"
              onClick={() => {
                setThreadsOpen(false);
                void createChatThread({ scope: "workspace" });
              }}
            >
              <Icon name="plus" size={11} />
              <span>New chat</span>
            </button>
          </div>
          <div className="dock-threads-list">
            {dock.threads.length === 0 ? (
              <div className="dock-threads-empty">No saved threads yet</div>
            ) : (
              dock.threads.map((thread) => {
                const active = thread.id === dock.activeThreadId;
                return (
                  <div key={thread.id} className={`dock-thread-row${active ? " active" : ""}`}>
                    <button
                      type="button"
                      className="dock-thread-pick"
                      onClick={() => {
                        setThreadsOpen(false);
                        void selectChatThread(thread.id);
                      }}
                    >
                      <span className={`dock-thread-dot${active ? " on" : ""}`} />
                      <span className="dock-thread-meta">
                        <span className="dock-thread-title">{thread.title}</span>
                        <span className="dock-thread-sub">
                          {thread.scope === "workspace" ? "Freeform" : "Canvas"}
                          {" · "}
                          {thread.messageCount === 0
                            ? "Empty"
                            : `${thread.messageCount} msg${thread.messageCount === 1 ? "" : "s"}`}
                        </span>
                      </span>
                    </button>
                    {active && thread.messageCount > 0 ? (
                      <button
                        type="button"
                        className="dock-thread-action"
                        title="Clear this thread"
                        onClick={() => void resetChat()}
                      >
                        <Icon name="refresh" size={11} />
                      </button>
                    ) : null}
                    {dock.threads.length > 1 || thread.messageCount > 0 ? (
                      <button
                        type="button"
                        className="dock-thread-action danger"
                        title="Delete thread"
                        onClick={() => void deleteChatThread(thread.id)}
                      >
                        <Icon name="trash" size={11} />
                      </button>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      {/* Multi-Provider Switcher Bar */}
      <div className="dock-provider-bar">
        <ProviderTrigger />
      </div>

      {dock.authOpen ? (
        <ProviderAuthPanel
          initialProvider={pickedProvider}
          onClose={() => {
            setPickedProvider(null);
            updateDock({ authOpen: false });
          }}
        />
      ) : null}

      {/* Live Context Strip */}
      <ContextStrip docObj={docObj} kind={kind} onFocusComposer={() => textareaRef.current?.focus()} />

      {/* Scrollable Chat & Interactive Widget Stream */}
      <div className="dock-body" ref={scroller}>
        <div className="dock-stream">
        {dock.items.length === 0 ? (
          <div className="dock-empty">
            <div className="dock-hero">
              <div className="dock-hero-emblem" aria-hidden="true">
                <span className="hero-ring h1" />
                <span className="hero-ring h2" />
                <span className="hero-dot d1" />
                <span className="hero-dot d2" />
                <span className="hero-core"><Icon name="sparkles" size={19} /></span>
              </div>
              <h3>{isDetached ? "Build something new" : `Co-create on ${docObj!.name}`}</h3>
              <p>
                {isDetached
                  ? "Describe any component, 2D animation, or 3D scene from scratch — not tied to what's currently open on the canvas."
                  : "Trigger animations right in chat, tune springs with live sliders, compare variants, and apply staged changes in one click."}
              </p>

              {/* 1-Click Live Widget / Creation Launcher */}
              {isDetached ? (
                <div className="dock-widget-pills">
                  <button
                    type="button"
                    className="dock-wpill purple"
                    onClick={() => openPalette("document.create", { kind: "component" })}
                  >
                    <Icon name="components" size={10} /> New Component
                  </button>
                  <button
                    type="button"
                    className="dock-wpill blue"
                    onClick={() => openPalette("document.create", { kind: "animation" })}
                  >
                    <Icon name="animations" size={10} /> 2D Animation
                  </button>
                  <button
                    type="button"
                    className="dock-wpill pink"
                    onClick={() => openPalette("document.create", { kind: "scene3d" })}
                  >
                    <Icon name="cube" size={10} /> 3D Scene
                  </button>
                  <button type="button" className="dock-wpill orange" onClick={() => void spawnWidget("palette")}>
                    <Icon name="palette" size={10} /> Palette
                  </button>
                </div>
              ) : (
                <div className="dock-widget-pills">
                  <button type="button" className="dock-wpill purple" onClick={() => void spawnWidget("preview")}>
                    <Icon name="play" size={10} /> Live Preview
                  </button>
                  <button type="button" className="dock-wpill blue" onClick={() => void spawnWidget("tweak")}>
                    <Icon name="sliders" size={10} /> Feel Tuner
                  </button>
                  <button type="button" className="dock-wpill pink" onClick={() => void spawnWidget("compare")}>
                    <Icon name="compare" size={10} /> Compare
                  </button>
                  <button type="button" className="dock-wpill orange" onClick={() => void spawnWidget("palette")}>
                    <Icon name="palette" size={10} /> Palette
                  </button>
                </div>
              )}
            </div>

            <div className="dock-starters">
              <div className="dock-section-label">TRY ASKING</div>
              {starters.map((card, idx) => (
                <button
                  key={card.label}
                  type="button"
                  className={`dock-starter accent-${card.accent}`}
                  style={{ "--stagger": idx } as CSSProperties}
                  onClick={() => dispatchPrompt(card.prompt)}
                >
                  <span className="dock-starter-icon"><Icon name={card.icon} size={14} /></span>
                  <span className="dock-starter-copy">
                    <b>{card.label}</b>
                    <span>{card.desc}</span>
                  </span>
                  <Icon name="chevronRight" size={13} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {grouped.map((entry) => {
              if (entry.kind === "tools") {
                return (
                  <ToolGroupRow
                    key={`tg-${entry.index}`}
                    tools={entry.tools}
                    onZoomImage={(src, label) => setLightbox({ src, label })}
                  />
                );
              }
              const item = entry.item;
              if (item.kind === "user") {
                return (
                  <div key={`u-${entry.index}`} className={`dock-user dock-slide-user${item.steer ? " steered" : ""}`}>
                    {item.steer ? (
                      <span className="dock-steer-tag">
                        <Icon name="zap" size={9} /> Steered live
                      </span>
                    ) : null}
                    <div className="bubble" title={`Context: ${item.context}`}>
                      {item.attachments && item.attachments.length > 0 ? (
                        <div className="dock-user-attachments">
                          {item.attachments.map((att) => (
                            <button
                              key={att.id}
                              type="button"
                              className="dock-user-att-thumb"
                              title={`Inspect ${att.name}`}
                              onClick={() => setLightbox({ src: att.dataUrl, label: att.name })}
                            >
                              <img src={att.dataUrl} alt={att.name} />
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <span>{item.text}</span>
                      <svg className="bubble-tail" viewBox="0 0 12 16" aria-hidden="true">
                        <path d="M0 0 L0 12.2 C3.2 14.8 7.5 16 11.6 15.6 C8.1 13.7 6.5 10.6 6.5 6.4 L6.5 0 Z" fill="currentColor" />
                      </svg>
                    </div>
                  </div>
                );
              }
              if (item.kind === "assistant") {
                return (
                  <div key={`a-${entry.index}`} className="dock-assistant dock-slide-agent">
                    <div className="dock-assistant-badge"><Icon name="sparkles" size={10} /></div>
                    <RichText text={item.text} docNames={docNames} />
                  </div>
                );
              }
              if (item.kind === "widget") {
                return (
                  <div key={item.id} className="dock-widget-slot dock-widget-pop">
                    <AgentWidgetCard widget={item.widget} />
                  </div>
                );
              }
              return (
                <div key={`e-${entry.index}`} className="dock-error dock-animate-in">
                  {item.text}
                </div>
              );
            })}

            {dock.busy ? (
              <div className="dock-thinking dock-animate-in">
                <div className="dock-wave" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
                <span>{WORKING_PHRASES[phraseIdx]}</span>
              </div>
            ) : null}
          </>
        )}
        </div>
      </div>

      {/* Floating Staged Changes Tray */}
      <StagedTray onApplied={triggerCelebrate} />

      {/* Contextual Quick Widget Strip when conversation is active */}
      {dock.items.length > 0 && !dock.busy ? (
        <div className="dock-quick-strip">
          <button type="button" className="dock-qchip" onClick={() => void spawnWidget("preview")}>
            <Icon name="play" size={10} /> Live preview
          </button>
          <button type="button" className="dock-qchip" onClick={() => void spawnWidget("tweak")}>
            <Icon name="sliders" size={10} /> Tune feel
          </button>
          <button type="button" className="dock-qchip" onClick={() => void spawnWidget("suggest")}>
            <Icon name="wand" size={10} /> Ideas
          </button>
          <button type="button" className="dock-qchip" onClick={() => void spawnWidget("compare")}>
            <Icon name="compare" size={10} /> Compare
          </button>
        </div>
      ) : null}

      {/* Composer or Multi-Provider Quick Connect */}
      {dock.available ? (
        <div className="dock-composer-wrap">
          {slashMatches.length > 0 ? (
            <div className="dock-slash-menu">
              {slashMatches.map((item, idx) => (
                <button
                  key={item.cmd}
                  type="button"
                  className={`dock-slash-item${idx === slashIndex ? " on" : ""}`}
                  onMouseEnter={() => setSlashIndex(idx)}
                  onClick={() => {
                    setDraft("");
                    runSlash(item.cmd);
                  }}
                >
                  <span className="dock-slash-icon"><Icon name={item.icon} size={13} /></span>
                  <span className="dock-slash-copy">
                    <b>{item.cmd}</b> <span className="muted">· {item.label}</span>
                    <span className="dock-slash-desc">{item.desc}</span>
                  </span>
                  {item.local ? <span className="dock-slash-badge">Instant</span> : null}
                </button>
              ))}
            </div>
          ) : null}

          <div
            className={`dock-composer${dock.busy ? " busy" : ""}${dragOver ? " drag-over" : ""}`}
            onDragOver={(event) => {
              if (Array.from(event.dataTransfer.types).includes("Files")) {
                event.preventDefault();
                setDragOver(true);
              }
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragOver(false);
              if (event.dataTransfer.files?.length) void addImages(Array.from(event.dataTransfer.files));
            }}
          >
            {attachments.length > 0 ? (
              <div className="dock-composer-attachments">
                {attachments.map((att) => (
                  <div key={att.id} className="attach-thumb" title={att.name}>
                    <img src={att.dataUrl} alt={att.name} />
                    <button
                      type="button"
                      className="attach-remove"
                      title="Remove reference"
                      onClick={() => setAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                    >
                      <Icon name="close" size={10} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              placeholder={
                dock.busy
                  ? "Steer the agent while it works… (Enter to redirect)"
                  : isDetached
                    ? "Describe a new component, animation, or 3D scene… (paste ⌘V or drop image)"
                    : `Describe a change for ${docObj?.name ?? "anything"}, paste a ref, or type /…`
              }
              onChange={(event) => setDraft(event.target.value)}
              onPaste={(event) => {
                const imgs = imageFilesFromClipboard(event.clipboardData);
                if (imgs.length > 0) {
                  event.preventDefault();
                  void addImages(imgs);
                }
              }}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (slashMatches.length > 0) {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setSlashIndex((i) => (i + 1) % slashMatches.length);
                    return;
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                    return;
                  }
                  if (event.key === "Enter" || event.key === "Tab") {
                    event.preventDefault();
                    const chosen = slashMatches[slashIndex];
                    if (chosen) {
                      setDraft("");
                      runSlash(chosen.cmd);
                    }
                    return;
                  }
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setDraft("");
                    return;
                  }
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  dispatchPrompt(draft);
                }
              }}
            />
            <div className="dock-composer-bar">
              <button
                type="button"
                className="dock-bar-pill"
                title="Open slash commands"
                onClick={() => {
                  setDraft("/");
                  textareaRef.current?.focus();
                }}
              >
                <span>/</span> Widgets
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(event) => {
                  const files = event.target.files ? Array.from(event.target.files) : [];
                  if (files.length > 0) void addImages(files);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                className={`dock-bar-pill${attachments.length > 0 ? " on" : ""}`}
                title="Attach reference image (or paste ⌘V / drag & drop)"
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="image" size={11} />
                <span>{attachments.length > 0 ? `Ref (${attachments.length})` : "Image"}</span>
              </button>
              <span className="spacer" />
              {dock.busy ? (
                <div className="dock-composer-actions">
                  {draft.trim() || attachments.length > 0 ? (
                    <button
                      type="button"
                      className="dock-steer-btn"
                      title="Steer the agent now (Enter)"
                      onClick={() => dispatchPrompt(draft)}
                    >
                      <Icon name="zap" size={11} />
                      <span>Steer</span>
                    </button>
                  ) : null}
                  <button type="button" className="dock-send-btn stop" title="Stop generation" onClick={() => void stopChat()}>
                    <Icon name="stop" size={11} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="dock-send-btn"
                  disabled={!draft.trim() && attachments.length === 0}
                  title="Send (Enter)"
                  onClick={() => dispatchPrompt(draft)}
                >
                  <Icon name="arrowUp" size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="dock-off">
          <ProviderQuickConnect onPick={(provider) => setPickedProvider(provider)} />
        </div>
      )}

      {/* Render Image Lightbox */}
      {lightbox ? (
        <div className="dock-lightbox" onClick={() => setLightbox(null)}>
          <div className="dock-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="dock-lightbox-head">
              <b>{lightbox.label}</b>
              <button type="button" className="dock-head-btn" onClick={() => setLightbox(null)}>
                <Icon name="close" size={14} />
              </button>
            </div>
            <img src={lightbox.src} alt={lightbox.label} />
          </div>
        </div>
      ) : null}
    </aside>
  );
}
