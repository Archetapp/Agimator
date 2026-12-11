import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { Json } from "../core/index.js";
import { imageFilesFromClipboard, MAX_ATTACHMENTS, readImageFiles } from "./attachments.js";
import { formatValue, parseValue } from "./fields.js";
import { Icon } from "./icons.js";
import { askAgent, createWithAgent, current, exportDocument, redo, run, save, select, switchArea, toast, undo, update, useStudio, type Area, type ChatAttachment, type CommandSpec, type CreateKind } from "./store.js";

interface Result {
  section: string;
  label: string;
  detail?: string;
  shortcut?: string;
  icon: string;
  disabled?: boolean;
  choose: () => void;
}

function close(): void {
  update({ palette: { open: false, command: null, args: {} } });
}

/** Arguments the selection already answers, so a command opens filled in. */
function fromSelection(spec: CommandSpec): Record<string, Json> {
  const { selection } = current();
  const known: Record<string, Json | null> = {
    doc: selection.doc,
    part: selection.part,
    state: selection.state,
    timeline: selection.timeline,
    track: selection.track,
    key: selection.key,
    cue: selection.cue,
  };
  const args: Record<string, Json> = {};
  for (const name of Object.keys(spec.args)) if (known[name] !== null && known[name] !== undefined) args[name] = known[name]!;
  if (spec.name === "document.create" || spec.name === "scene3d.create") delete args.doc;
  return args;
}

/** What to select after a command that made something. */
function afterRun(command: string, args: Record<string, Json>, result: Json | undefined): void {
  if (command === "document.create" || command === "document.duplicate") {
    const kind = command === "document.create" ? args.kind : current().documents[String(args.doc)]?.kind;
    const area: Area = kind === "animation" ? "animations" : "components";
    update({ area });
    select({ doc: String(command === "document.create" ? args.name : args.as) });
  } else if (command === "scene3d.create") {
    update({ area: "animations" });
    select({ doc: String(args.name) });
  } else if (command === "component.addPart") select({ part: String(args.part) });
  else if (command === "component.renamePart") select({ part: String(args.to) });
  else if (command === "component.addState") select({ state: String(args.state) });
  else if (command === "component.renameState") select({ state: String(args.to) });
  else if (command === "track.add" && typeof result === "number") select({ track: result, key: 0 });
  else if (command === "timeline.add") select({ timeline: String(args.timeline) });
}

const CREATE_KIND_META: Record<CreateKind, { label: string; icon: string; placeholder: string; ideas: Array<{ label: string; prompt: string }> }> = {
  component: {
    label: "Component",
    icon: "components",
    placeholder: "Describe the UI component — layout, states (pressed/loading/active), motion feel, and theme tokens…",
    ideas: [
      { label: "Springy button", prompt: "A tactile depth button with an icon, label, and springy pressed state using theme tokens" },
      { label: "Toast pill", prompt: "A floating notification toast pill with success/warning variants and a snappy entrance" },
      { label: "Toggle switch", prompt: "A pill-shaped toggle switch with a bouncy sliding thumb and active highlight" },
      { label: "Streak card", prompt: "A compact streak badge card with a flame accent, count label, and pressed rebound" },
    ],
  },
  animation: {
    label: "2D Animation",
    icon: "animations",
    placeholder: "Describe the 2D motion — shapes or particles, timing beats, spring feel, and any haptic cues…",
    ideas: [
      { label: "Confetti burst", prompt: "A celebratory burst of colorful confetti ribbons arcing upward with a haptic cue at peak" },
      { label: "Checkmark pop", prompt: "A crisp success badge that scales in with spring overshoot and draws a checkmark stroke" },
      { label: "Pulse halo", prompt: "A glowing concentric pulse halo that expands smoothly with staggered rings" },
    ],
  },
  scene3d: {
    label: "3D Scene",
    icon: "cube",
    placeholder: "Describe the 3D object, poses/states, lighting, and spring transitions…",
    ideas: [
      { label: "Reward coin", prompt: "A metallic 3D reward coin that spins and settles at a 3/4 hero angle with soft ground shadow" },
      { label: "Floating card", prompt: "A glossy 3D gift card with resting and tilted hero poses connected by a spring transition" },
      { label: "Hardcover book", prompt: "A 3D hardcover book with curved peeling pages that opens from closed to reading pose" },
    ],
  },
};

function NewDocumentForm({ spec, initial }: { spec: CommandSpec; initial: Record<string, Json> }): ReactElement {
  const { dock, documents } = useStudio();
  const [mode, setMode] = useState<"agent" | "blank">(() => (initial.mode === "blank" ? "blank" : "agent"));
  const [kind, setKind] = useState<CreateKind>(() =>
    initial.kind === "scene3d" ? "scene3d" : initial.kind === "animation" ? "animation" : "component",
  );
  const [description, setDescription] = useState(() => (typeof initial.prompt === "string" ? initial.prompt : ""));
  const [name, setName] = useState(() => (typeof initial.name === "string" ? initial.name : ""));
  const [about, setAbout] = useState(() => (typeof initial.about === "string" ? initial.about : ""));
  const [freshChat, setFreshChat] = useState(true);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const addImages = async (files: Iterable<File>) => {
    const { attachments: added, skipped } = await readImageFiles(files, attachments.length);
    if (added.length > 0) setAttachments((prev) => [...prev, ...added].slice(0, MAX_ATTACHMENTS));
    if (skipped > 0 && added.length === 0) toast(`Only up to ${MAX_ATTACHMENTS} image references can be attached`, "error");
  };

  useEffect(() => {
    if (mode === "agent") {
      promptRef.current?.focus();
    }
  }, [mode, kind]);

  const trimmedName = name.trim();
  const nameTaken = Boolean(trimmedName && documents[trimmedName]);
  const meta = CREATE_KIND_META[kind];

  const submitAgent = async () => {
    if (submitting || (!description.trim() && attachments.length === 0) || nameTaken) return;
    setSubmitting(true);
    try {
      close();
      await createWithAgent({
        kind,
        description: description.trim(),
        ...(trimmedName ? { name: trimmedName } : {}),
        freshChat,
        ...(attachments.length > 0 ? { attachments } : {}),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const submitBlank = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const blankKind = kind === "animation" || kind === "scene3d" ? "animation" : "component";
      const args: Record<string, Json> = {
        name: trimmedName,
        kind: blankKind,
        ...(about.trim() ? { about: about.trim() } : {}),
      };
      const outcome = await run(spec.name, args);
      if (!outcome) return;
      close();
      afterRun(spec.name, args, outcome.result);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="form new-doc-form">
      <div className="palette-form-head new-doc-head">
        <div className="title-row">
          <b>{mode === "agent" ? "Create with Agent" : spec.title}</b>
          <code className="code-pill">{mode === "agent" ? "new chat" : spec.name}</code>
          <span className="spacer" />
          <div className="new-doc-mode-seg" role="tablist" aria-label="Creation mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "agent"}
              className={`new-doc-mode-btn${mode === "agent" ? " on" : ""}`}
              onClick={() => setMode("agent")}
            >
              <Icon name="sparkles" size={11} />
              <span>Agent</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "blank"}
              className={`new-doc-mode-btn${mode === "blank" ? " on" : ""}`}
              onClick={() => setMode("blank")}
            >
              <Icon name="plus" size={11} />
              <span>Blank</span>
            </button>
          </div>
        </div>
        <div className="note">
          {mode === "agent"
            ? "Start a fresh chat to build from a description — not tied to what you're currently viewing."
            : spec.doc}
        </div>
      </div>

      {mode === "agent" ? (
        <form
          className="new-doc-body"
          onSubmit={(event) => {
            event.preventDefault();
            void submitAgent();
          }}
        >
          <div className="new-doc-kinds" role="group" aria-label="Document type">
            {(["component", "animation", "scene3d"] as CreateKind[]).map((k) => {
              const item = CREATE_KIND_META[k];
              return (
                <button
                  key={k}
                  type="button"
                  className={`new-doc-kind-pill${kind === k ? " on" : ""}`}
                  onClick={() => setKind(k)}
                >
                  <Icon name={item.icon} size={13} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div
            className={`new-doc-prompt-wrap${dragOver ? " drag-over" : ""}`}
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
              <div className="attach-strip">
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
              ref={promptRef}
              autoFocus
              rows={3}
              className="new-doc-textarea"
              placeholder={`${meta.placeholder} (paste ⌘V or drop a reference screenshot)`}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              onPaste={(event) => {
                const imgs = imageFilesFromClipboard(event.clipboardData);
                if (imgs.length > 0) {
                  event.preventDefault();
                  void addImages(imgs);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void submitAgent();
                }
              }}
            />
            <div className="new-doc-ideas">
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
                className="new-doc-idea-chip attach-btn"
                title="Attach reference image (or paste ⌘V / drag & drop)"
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="image" size={11} />
                <span>{attachments.length > 0 ? `Ref (${attachments.length}/${MAX_ATTACHMENTS})` : "Add reference"}</span>
              </button>
              {meta.ideas.map((idea) => (
                <button
                  key={idea.label}
                  type="button"
                  className="new-doc-idea-chip"
                  onClick={() => {
                    setDescription(idea.prompt);
                    promptRef.current?.focus();
                  }}
                >
                  {idea.label}
                </button>
              ))}
            </div>
          </div>

          <div className="palette-form-fields">
            <div className="field">
              <label className="static">
                name <span className="opt-tag">opt</span>
              </label>
              <input
                placeholder="camelCase name (optional — agent will pick one)"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {nameTaken ? (
              <div className="new-doc-warn">
                A document named <code>{trimmedName}</code> already exists — pick another name or leave blank.
              </div>
            ) : null}
          </div>

          {dock.items.length > 0 ? (
            <label className="new-doc-fresh">
              <input
                type="checkbox"
                checked={freshChat}
                onChange={(event) => setFreshChat(event.target.checked)}
              />
              <span>Start a new chat thread (preserves previous chats)</span>
            </label>
          ) : null}

          <div className="palette-form-actions new-doc-footer">
            <span className="new-doc-provider-hint">
              {dock.available ? (
                <>
                  <span className="new-doc-dot live" />
                  <span>
                    {dock.providerLabel ?? "Agent"}
                    {dock.model ? ` · ${dock.model}` : ""}
                  </span>
                </>
              ) : (
                <>
                  <span className="new-doc-dot" />
                  <span>Opens Agent Dock to connect a provider</span>
                </>
              )}
            </span>
            <span className="spacer" />
            <button type="button" className="button quiet" onClick={close}>
              Cancel
            </button>
            <button
              type="submit"
              className="button new-doc-submit"
              disabled={(!description.trim() && attachments.length === 0) || nameTaken || submitting}
            >
              <Icon name="sparkles" size={12} />
              <span>Create with Agent</span>
            </button>
          </div>
        </form>
      ) : (
        <form
          className="new-doc-body"
          onSubmit={(event) => {
            event.preventDefault();
            void submitBlank();
          }}
        >
          <div className="palette-form-fields">
            <div className="field" title={spec.args.name?.doc}>
              <label className="static">
                name <span className="req-dot">*</span>
              </label>
              <input
                autoFocus
                placeholder={spec.args.name?.doc ?? "camelCase name; also the file name"}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="field" title={spec.args.kind?.doc}>
              <label className="static">
                kind <span className="req-dot">*</span>
              </label>
              <select
                value={kind === "scene3d" ? "animation" : kind}
                onChange={(event) => setKind(event.target.value as CreateKind)}
              >
                <option value="component">component</option>
                <option value="animation">animation</option>
              </select>
            </div>
            <div className="field" title={spec.args.about?.doc}>
              <label className="static">
                about <span className="opt-tag">opt</span>
              </label>
              <input
                placeholder={spec.args.about?.doc ?? "What it is, for the file's doc line"}
                value={about}
                onChange={(event) => setAbout(event.target.value)}
              />
            </div>
          </div>
          <div className="palette-form-actions">
            <button type="button" className="button quiet" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="button" disabled={!trimmedName || submitting}>
              {spec.title}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function ArgsForm({ spec, initial }: { spec: CommandSpec; initial: Record<string, Json> }): ReactElement {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries({ ...fromSelection(spec), ...initial }).map(([key, value]) => [key, formatValue(value)])),
  );
  const submit = async () => {
    const args: Record<string, Json> = {};
    for (const [name, arg] of Object.entries(spec.args)) {
      const text = values[name] ?? "";
      if (text === "" && arg.optional) continue;
      args[name] = arg.type === "string" ? text : arg.type === "boolean" ? text === "true" : parseValue(text);
    }
    const outcome = await run(spec.name, args);
    if (!outcome) return;
    close();
    afterRun(spec.name, args, outcome.result);
  };
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="palette-form-head">
        <div className="title-row">
          <b>{spec.title}</b>
          <code className="code-pill">{spec.name}</code>
        </div>
        <div className="note">{spec.doc}</div>
      </div>
      <div className="palette-form-fields">
        {Object.entries(spec.args).map(([name, arg], index) => (
          <div key={name} className="field" title={arg.doc}>
            <label className="static">
              {name}
              {arg.optional ? <span className="opt-tag">opt</span> : <span className="req-dot">*</span>}
            </label>
            {arg.values || arg.type === "boolean" ? (
              <select
                autoFocus={index === 0}
                value={values[name] ?? ""}
                onChange={(event) => setValues({ ...values, [name]: event.target.value })}
              >
                {arg.optional || !values[name] ? <option value="">{arg.optional ? "—" : "Choose…"}</option> : null}
                {(arg.values ?? ["true", "false"]).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            ) : (
              <input
                autoFocus={index === Object.keys(spec.args).findIndex((key) => !values[key])}
                placeholder={arg.doc}
                value={values[name] ?? ""}
                onChange={(event) => setValues({ ...values, [name]: event.target.value })}
              />
            )}
          </div>
        ))}
      </div>
      <div className="palette-form-actions">
        <button type="button" className="button quiet" onClick={close}>
          Cancel
        </button>
        <button type="submit" className="button">
          {spec.title}
        </button>
      </div>
    </form>
  );
}

/** ⌘K: one box for commands, documents, editor actions, and handing prompts straight to the Agent dock. */
export function Palette(): ReactElement | null {
  const { palette, commands, documents } = useStudio();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setQuery("");
    setActive(0);
  }, [palette.open, palette.command]);
  useEffect(() => {
    resultsRef.current?.querySelector<HTMLElement>(".result.on")?.scrollIntoView({ block: "nearest" });
  }, [active, query]);
  const results = useMemo<Result[]>(() => {
    const text = query.trim().toLowerCase();
    const match = (...parts: string[]) => !text || parts.some((part) => part.toLowerCase().includes(text));
    const list: Result[] = [];
    if (text) {
      list.push({
        section: "Agent",
        label: `Ask agent: “${query.trim()}”`,
        detail: "Open Agent Dock",
        shortcut: "⌘J",
        icon: "sparkles",
        choose: () => {
          close();
          askAgent(query.trim(), false);
        },
      });
    }
    for (const document of Object.values(documents).sort((a, b) => a.name.localeCompare(b.name))) {
      const is3d = typeof document.raw.scene3d === "object" && document.raw.scene3d !== null;
      const detail = is3d ? "3D scene" : document.kind;
      if (match(document.name, detail)) {
        list.push({
          section: "Open Document",
          label: document.name,
          detail,
          icon: is3d ? "cube" : document.kind === "component" ? "components" : "animations",
          choose: () => {
            update({ area: document.kind === "component" ? "components" : "animations" });
            select({ doc: document.name });
            close();
          },
        });
      }
    }
    for (const spec of commands) {
      if (match(spec.title, spec.name, spec.doc)) {
        list.push({
          section: "Commands",
          label: spec.title,
          detail: spec.name,
          shortcut: spec.shortcut,
          icon: spec.area === "timeline" ? "timeline" : spec.area === "scene3d" ? "cube" : spec.area === "component" ? "components" : "plus",
          choose: () => update({ palette: { open: true, command: spec.name, args: {} } }),
        });
      }
    }
    const currentDoc = current().selection.doc;
    const actions: Array<[string, string, string, () => void]> = [
      ["Undo", "⌘Z", "undo", () => void undo()],
      ["Redo", "⇧⌘Z", "redo", () => void redo()],
      ["Save all changes", "⌘S", "save", () => void save()],
      ...(currentDoc
        ? ([
            [`Copy ${currentDoc} for agent`, "", "sparkles", () => void exportDocument("agent", { doc: currentDoc, copy: true })],
            [`Export ${currentDoc}.agim`, "", "download", () => void exportDocument("agim", { doc: currentDoc })],
            [`Export ${currentDoc}.agim.bundle (portable with theme)`, "", "bundle", () => void exportDocument("bundle", { doc: currentDoc })],
            [`Export ${currentDoc} as Swift (.swift)`, "", "code", () => void exportDocument("swift", { doc: currentDoc })],
            [`Export ${currentDoc} as TypeScript (.ts)`, "", "code", () => void exportDocument("typescript", { doc: currentDoc })],
            [`Export ${currentDoc} as Kotlin (.kt)`, "", "code", () => void exportDocument("kotlin", { doc: currentDoc })],
          ] as Array<[string, string, string, () => void]>)
        : ([
            ["Copy workspace for agent", "", "sparkles", () => void exportDocument("agent", { doc: null, copy: true })],
          ] as Array<[string, string, string, () => void]>)),
      ["Export full workspace .agim.bundle", "", "bundle", () => void exportDocument("bundle", { doc: null })],
      ["Go to Components", "1", "components", () => switchArea("components")],
      ["Go to Animations", "2", "animations", () => switchArea("animations")],
      ["Go to Theme", "3", "theme", () => switchArea("theme")],
      ["Go to Explore", "4", "explore", () => switchArea("explore")],
      ["Keyboard shortcuts", "?", "keyboard", () => update({ shortcutsOpen: true, roadmapOpen: false })],
      ["Open Roadmap", "", "roadmap", () => update({ roadmapOpen: true, shortcutsOpen: false })],
      ["Toggle JSON source inspector", "⌘E", "code", () => update((s) => ({ sourceOpen: !s.sourceOpen }))],
      ["Switch Light / Dark appearance", "D", "sun", () => update((s) => ({ appearance: s.appearance === "light" ? "dark" : "light" }))],
    ];
    for (const [label, shortcut, icon, act] of actions) {
      if (match(label)) list.push({ section: "Studio", label, shortcut, icon, choose: () => { act(); close(); } });
    }
    return list;
  }, [query, commands, documents]);
  if (!palette.open) return null;
  const spec = palette.command ? commands.find((command) => command.name === palette.command) : undefined;
  return (
    <div
      className="palette-scrim"
      onPointerDown={(event) => event.target === event.currentTarget && close()}
      onKeyDown={(event) => event.key === "Escape" && close()}
    >
      <div className="palette">
        {spec ? (
          spec.name === "document.create" ? (
            <NewDocumentForm key={`${spec.name}${JSON.stringify(palette.args)}`} spec={spec} initial={palette.args} />
          ) : (
            <ArgsForm key={`${spec.name}${JSON.stringify(palette.args)}`} spec={spec} initial={palette.args} />
          )
        ) : (
          <>
            <div className="palette-search-wrap">
              <Icon name="search" size={15} />
              <input
                ref={input}
                autoFocus
                className="query"
                placeholder="Search documents, commands, or ask the agent…"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setActive(Math.min(active + 1, results.length - 1));
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActive(Math.max(active - 1, 0));
                  } else if (event.key === "Home") {
                    event.preventDefault();
                    setActive(0);
                  } else if (event.key === "End" && results.length > 0) {
                    event.preventDefault();
                    setActive(results.length - 1);
                  } else if (event.key === "Enter" && results[active] && !results[active].disabled) {
                    event.preventDefault();
                    const chosen = results[active];
                    window.setTimeout(() => chosen.choose(), 0);
                  }
                }}
              />
              <kbd className="kbd">ESC</kbd>
            </div>
            <div className="results" ref={resultsRef}>
              {results.length === 0 ? <div className="note" style={{ padding: "18px 12px", textAlign: "center" }}>No matches found.</div> : null}
              {results.map((result, index) => (
                <div key={`${result.section}-${result.label}-${index}`}>
                  {index === 0 || results[index - 1]!.section !== result.section ? (
                    <div className="section">{result.section.toUpperCase()}</div>
                  ) : null}
                  <div
                    className={`result${index === active ? " on" : ""}`}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => !result.disabled && result.choose()}
                  >
                    <Icon name={result.icon} size={14} />
                    <span className="result-label">{result.label}</span>
                    {result.detail ? <span className="result-detail">{result.detail}</span> : null}
                    {result.shortcut ? <span className="kbd">{result.shortcut}</span> : null}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
