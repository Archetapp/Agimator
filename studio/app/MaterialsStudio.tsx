// Theme ▸ Materials: a gallery of theme material tokens rendered on a sample shape, and an inspector that edits a
// token's fields, showing values it inherits through `use`. See spec/bundle.md §1.1.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  checkDocument,
  MATERIAL_FIELDS,
  materialUseToken,
  PROCEDURAL_TEXTURES,
  STARTER_MATERIALS,
  themeColor,
  themeColorResolver,
  themeMaterial,
  WebScene3DController,
  type Appearance,
  type MaterialFieldGroup,
  type MaterialFieldInfo,
  type Theme,
} from "../../web/src/index.js";
import { isObject, type JsonObject } from "../core/index.js";
import { Group } from "./fields.js";
import { Icon } from "./icons.js";
import { groupThemeMaterials } from "./keyboard.js";
import {
  MATERIAL_PREVIEW_BACKDROP_SLOT,
  MATERIAL_PREVIEW_SHAPES,
  materialPreviewBackdrop,
  materialPreviewBackdropCss,
  materialPreviewDocument,
  renderMaterialPreview,
  type MaterialPreviewShape,
} from "./material-preview.js";
import { current, run, select, toast, update, updateTheme, useStudio } from "./store.js";

const GROUP_LABELS: Record<MaterialFieldGroup, string> = {
  base: "Base",
  specular: "Anisotropy",
  sheen: "Sheen (Fuzz)",
  fur: "Fur",
  emission: "Emission",
  opacity: "Opacity",
  coat: "Clearcoat",
  thinFilm: "Thin Film",
  transmission: "Transmission & Volume",
  texture: "Texture",
};
const GROUP_ORDER: MaterialFieldGroup[] = ["base", "specular", "coat", "sheen", "fur", "transmission", "thinFilm", "emission", "opacity", "texture"];

/* ---------- Progressive preview rendering (one WebGL draw per frame) ---------- */

/** A queued preview render; returns false when it was cancelled before it drew, so the queue moves on at once. */
type PreviewJob = () => boolean;
const queue: PreviewJob[] = [];
let pumping = false;
function schedule(job: PreviewJob): void {
  queue.push(job);
  if (pumping) return;
  pumping = true;
  const pump = () => {
    // Skip cancelled jobs (superseded while a slider moves) without spending a frame on each.
    for (let job = queue.shift(); job && !job(); job = queue.shift());
    if (queue.length === 0) {
      pumping = false;
      return;
    }
    requestAnimationFrame(pump);
  };
  requestAnimationFrame(pump);
}

export function MaterialThumb({
  theme,
  token,
  shape,
  appearance,
  size,
  className,
}: {
  theme: Theme;
  token: string;
  shape: MaterialPreviewShape;
  appearance: Appearance;
  size: number;
  className?: string;
}): ReactElement {
  const [url, setUrl] = useState<string | null>(null);
  const flatKey = JSON.stringify(themeMaterial(theme, token) ?? null);
  useEffect(() => {
    let cancelled = false;
    schedule(() => {
      if (cancelled) return false;
      setUrl(renderMaterialPreview(theme, token, shape, appearance, size));
      return true;
    });
    return () => {
      cancelled = true;
    };
    // `theme` changes identity on every edit; flatKey captures what this preview actually depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, shape, appearance, size, flatKey]);
  return (
    <div className={`material-thumb ${className ?? ""}`} style={{ background: materialPreviewBackdropCss(appearance) }}>
      {url ? <img src={url} alt={token} draggable={false} /> : <span className="material-thumb-loading" />}
    </div>
  );
}

/** The one canvas gallery cards share while hovered, so the gallery holds a single WebGL context. */
let galleryCanvas: HTMLCanvasElement | null = null;
/** Ends the live view currently drawing into the gallery canvas, so the next card can take it over. */
let releaseGalleryCanvas: (() => void) | null = null;

/**
 * A live preview: a scene whose probe the user drags to turn under the fixed lights (double-click resets it), so
 * highlights, reflections, anisotropy and thin film can be seen moving. Edits re-render it in place, at most once a
 * frame, keeping the angle. `shared` draws into the gallery's one canvas instead of a canvas of its own. Falls
 * back to the still image when WebGL is unavailable.
 */
function MaterialLivePreview({
  theme,
  token,
  shape,
  appearance,
  className,
  shared = false,
}: {
  theme: Theme;
  token: string;
  shape: MaterialPreviewShape;
  appearance: Appearance;
  className?: string;
  shared?: boolean;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const ownCanvas = useRef<HTMLCanvasElement | null>(null);
  const controller = useRef<WebScene3DController | null>(null);
  const shownKey = useRef("");
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const frame = useRef(0);
  const [failed, setFailed] = useState(false);
  const flatKey = JSON.stringify(themeMaterial(theme, token) ?? null);

  // Before paint, so a card going live never shows a frame without its probe.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let canvas: HTMLCanvasElement;
    if (shared) {
      releaseGalleryCanvas?.();
      canvas = galleryCanvas ??= document.createElement("canvas");
    } else {
      canvas = ownCanvas.current ??= document.createElement("canvas");
    }
    host.appendChild(canvas);
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round((host.clientWidth || 360) * scale));
    canvas.height = Math.max(1, Math.round((host.clientHeight || 360) * scale));
    let made: WebScene3DController | null = null;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      made?.destroy();
      if (controller.current === made) controller.current = null;
      if (canvas.parentElement === host) host.removeChild(canvas);
      if (shared && releaseGalleryCanvas === release) releaseGalleryCanvas = null;
    };
    if (shared) releaseGalleryCanvas = release;
    try {
      const { doc } = checkDocument(materialPreviewDocument(token, shape, appearance, "slot", { orbit: true }));
      if (!doc?.scene3d) throw new Error("No preview scene");
      const current = themeRef.current;
      made = new WebScene3DController(doc, canvas, { theme: current, resolveColor: themeColorResolver(current, appearance) });
      made.setSlotTexture(MATERIAL_PREVIEW_BACKDROP_SLOT, materialPreviewBackdrop(appearance));
      controller.current = made;
      shownKey.current = JSON.stringify(themeMaterial(current, token) ?? null);
      setFailed(false);
    } catch {
      release();
      setFailed(true);
    }
    return release;
  }, [token, shape, appearance, shared]);

  useEffect(() => {
    if (!controller.current || shownKey.current === flatKey || frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const live = controller.current;
      if (!live) return;
      const latest = themeRef.current;
      shownKey.current = JSON.stringify(themeMaterial(latest, token) ?? null);
      live.setTheme(latest, themeColorResolver(latest, appearance));
    });
  }, [flatKey, token, appearance]);

  if (failed) return <MaterialThumb theme={theme} token={token} shape={shape} appearance={appearance} size={360} className={className} />;
  return (
    <div
      ref={hostRef}
      className={`material-thumb live ${className ?? ""}`}
      style={{ background: materialPreviewBackdropCss(appearance) }}
      title="Drag to turn · double-click to reset"
      onDoubleClick={(e) => {
        e.stopPropagation();
        const live = controller.current;
        if (live) live.snap(live.scene.initialState);
      }}
    />
  );
}

/** How long the pointer rests on a gallery card before it goes live, so sweeping across the grid stays cheap. */
const HOVER_LIVE_MS = 120;

/**
 * A gallery card's preview: the still image, turned live (draggable) while the pointer is on it. A drag that leaves
 * the card keeps it live until release, and does not count as a click that selects the card.
 */
function GalleryThumb({ theme, token, appearance }: { theme: Theme; token: string; appearance: Appearance }): ReactElement {
  const [live, setLive] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hovering = useRef(false);
  const pressed = useRef(false);
  const dragged = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div
      onPointerEnter={() => {
        hovering.current = true;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setLive(true), HOVER_LIVE_MS);
      }}
      onPointerLeave={() => {
        hovering.current = false;
        clearTimeout(timer.current);
        if (!pressed.current) setLive(false);
      }}
      onPointerDown={(e) => {
        pressed.current = true;
        dragged.current = false;
        const [x, y] = [e.clientX, e.clientY];
        const done = new AbortController();
        window.addEventListener(
          "pointermove",
          (move) => {
            if (Math.hypot(move.clientX - x, move.clientY - y) > 4) dragged.current = true;
          },
          { signal: done.signal },
        );
        const end = () => {
          done.abort();
          pressed.current = false;
          if (!hovering.current) setLive(false);
        };
        window.addEventListener("pointerup", end, { signal: done.signal });
        window.addEventListener("pointercancel", end, { signal: done.signal });
      }}
      onClickCapture={(e) => {
        if (!dragged.current) return;
        dragged.current = false;
        e.stopPropagation();
      }}
    >
      {live ? (
        <MaterialLivePreview theme={theme} token={token} shape="sphere" appearance={appearance} shared />
      ) : (
        <MaterialThumb theme={theme} token={token} shape="sphere" appearance={appearance} size={220} />
      )}
    </div>
  );
}

/* ---------- Gallery (center canvas) ---------- */

export function MaterialGallery({ theme, needle, onCreate }: { theme: Theme; needle: string; onCreate: () => void }): ReactElement {
  const { appearance, themeSelection } = useStudio();
  const groups = useMemo(() => groupThemeMaterials(theme, needle), [theme, needle]);
  if (Object.keys(theme.materials ?? {}).length === 0) {
    return (
      <div className="theme-empty">
        <b>No materials yet</b>
        <div className="note">
          Materials are reusable 3D surfaces (glass, chrome, glossy plastic, car paint…) that any scene applies with{" "}
          <code>{'"use": "token:material.glass.clear"'}</code> and tweaks per scene.
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="button sm" onClick={seedStarterMaterials}>
            Seed Starter Materials
          </button>
          <button className="button quiet sm" onClick={onCreate}>
            + Custom Material
          </button>
        </div>
      </div>
    );
  }
  return (
    <>
      {groups.map(([family, tokens]) => (
        <div key={family}>
          <div className="theme-group-title">
            {family} ({tokens.length})
          </div>
          <div className="theme-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(176px, 1fr))" }}>
            {tokens.map((token) => {
              const entry = theme.materials![token]!;
              const base = materialUseToken(entry.use);
              return (
                <div key={token} className={`theme-card${themeSelection === token ? " on" : ""}`} onClick={() => update({ themeSelection: token })}>
                  <GalleryThumb theme={theme} token={token} appearance={appearance} />
                  <div className="theme-card-name">{token}</div>
                  {base ? <div className="note material-uses">↳ {base}</div> : null}
                  {entry.doc ? <div className="note">{entry.doc}</div> : null}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}

export function seedStarterMaterials(): void {
  void updateTheme((draft) => {
    const map = isObject(draft.materials) ? (draft.materials as JsonObject) : (draft.materials = {});
    for (const [token, entry] of Object.entries(STARTER_MATERIALS)) if (!(token in map)) map[token] = JSON.parse(JSON.stringify(entry)) as JsonObject;
  }, "Seed starter materials").then((ok) => ok && toast(`Added ${Object.keys(STARTER_MATERIALS).length} starter materials`));
}

/** Adds material `name`, empty or starting from `base`; returns whether the theme accepted it. */
export async function createMaterial(theme: Theme, name: string, base: string | null): Promise<boolean> {
  if (theme.materials?.[name]) {
    toast(`Material "${name}" already exists`, "error");
    return false;
  }
  return updateTheme((draft) => {
    const map = isObject(draft.materials) ? (draft.materials as JsonObject) : (draft.materials = {});
    map[name] = base ? { use: `token:${base}` } : { color: "#E9EAEE", roughness: 0.5, metalness: 0 };
  }, `Add material ${name}`);
}

/* ---------- Inspector (right panel) ---------- */

/** Materials whose `use` chain reaches `token` (they would break if it were deleted, and cannot be its base). */
function dependentsOf(theme: Theme, token: string): string[] {
  return Object.keys(theme.materials ?? {}).filter((name) => {
    if (name === token) return false;
    const seen = new Set<string>();
    let current: string | undefined = name;
    while (current && !seen.has(current)) {
      seen.add(current);
      current = materialUseToken(theme.materials?.[current]?.use);
      if (current === token) return true;
    }
    return false;
  });
}

function hexOf(value: unknown, theme: Theme, appearance: Appearance): string {
  if (typeof value !== "string") return "#ffffff";
  const head = value.split(/\s+/)[0]!;
  if (/^#[0-9a-fA-F]{6}/.test(head)) return head.slice(0, 7).toLowerCase();
  if (head.startsWith("token:")) {
    const rgba = themeColor(theme, head.slice(6), appearance);
    if (rgba) return `#${rgba.slice(0, 3).map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}`;
  }
  return "#ffffff";
}

/** Field edits not yet in the theme, for one material; `undefined` removes the field. */
interface PendingEdits {
  token: string;
  fields: Record<string, unknown>;
}

/** How long a slider (by keyboard), number or color input rests before its edit reaches the theme. */
const SETTLE_MS = 350;

/**
 * The field editor both material inspectors share: a live preview, the `use` base, and every material field grouped
 * by layer, showing inherited values dimmed. Edits show here at once and reach `commit` (one change, one undo step)
 * when a drag ends or an input rests.
 */
function MaterialEditor({
  theme,
  editKey,
  label,
  entry,
  baseChoices,
  previewOf,
  commit,
  header,
  snippet,
  children,
}: {
  theme: Theme;
  /** Which material is being edited; pending edits belong to it and are committed when it changes. */
  editKey: string;
  /** The material's name in undo labels. */
  label: string;
  /** The material's own fields, as stored. */
  entry: Record<string, unknown>;
  /** Theme materials this one may start from. */
  baseChoices: string[];
  /** The theme and token the preview draws, given the material's own fields with pending edits applied. */
  previewOf: (own: Record<string, unknown>) => { theme: Theme; token: string };
  /** Saves `fields` as one change; `undefined` removes a field. */
  commit: (fields: Record<string, unknown>, label: string) => Promise<unknown>;
  header: ReactElement;
  snippet: string;
  children?: ReactNode;
}): ReactElement {
  const { appearance } = useStudio();
  const [shape, setShape] = useState<MaterialPreviewShape>("sphere");

  // Edits show in this inspector and its preview at once, and reach the document (one request, one undo step) when
  // a drag ends or an input rests. Committing every slider tick sent the whole theme to the server, added an undo
  // step per tick, and the late echoes of earlier ticks pulled the slider and preview back to older values.
  const [pending, setPending] = useState<PendingEdits>({ token: editKey, fields: {} });
  const pendingRef = useRef(pending);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dragging = useRef(false);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const labelRef = useRef(label);
  labelRef.current = label;
  const live = pending.token === editKey ? pending.fields : {};

  const own: Record<string, unknown> = { ...entry };
  for (const [field, value] of Object.entries(live)) {
    if (value === undefined) delete own[field];
    else own[field] = value;
  }
  const baseToken = materialUseToken(own.use as string | undefined);
  const inherited = (baseToken ? themeMaterial(theme, baseToken) : undefined) as Record<string, unknown> | undefined;
  const preview = useMemo(
    () => previewOf(own),
    // `own` is derived from exactly these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [theme, editKey, JSON.stringify(entry), live],
  );

  /** Sends the pending edits as one change. Reads only refs, so any render's copy will do. */
  const flush = (): void => {
    clearTimeout(settleTimer.current);
    settleTimer.current = undefined;
    const { token: target, fields } = pendingRef.current;
    const names = Object.keys(fields);
    if (names.length === 0) return;
    const batch = { ...fields };
    const only = names.length === 1 ? names[0]! : null;
    const name = labelRef.current;
    const undoLabel = only ? `${batch[only] === undefined ? "Reset" : "Set"} ${name}.${only}` : `Edit ${name}`;
    void commitRef.current(batch, undoLabel).finally(() => {
      // The document has these values now (or refused them); keep only edits made since.
      const current = pendingRef.current;
      if (current.token !== target) return;
      const rest = { ...current.fields };
      for (const field of names) if (field in rest && Object.is(rest[field], batch[field])) delete rest[field];
      pendingRef.current = { token: target, fields: rest };
      setPending(pendingRef.current);
    });
  };

  // Commit what is pending when the selection moves to another material or the inspector closes.
  useEffect(() => {
    pendingRef.current = { token: editKey, fields: {} };
    setPending(pendingRef.current);
    return () => {
      dragging.current = false;
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editKey]);

  /** Edits `field`: "now" commits at once, "settle" once the input rests (or, mid-drag, when the drag ends). */
  const setField = (field: string, value: unknown, when: "now" | "settle" = "now"): void => {
    pendingRef.current = { token: editKey, fields: { ...(pendingRef.current.token === editKey ? pendingRef.current.fields : {}), [field]: value } };
    setPending(pendingRef.current);
    clearTimeout(settleTimer.current);
    if (when === "now") flush();
    else if (!dragging.current) settleTimer.current = setTimeout(flush, SETTLE_MS);
  };

  /** A slider drag commits once, when the pointer is released anywhere. */
  const beginDrag = (): void => {
    dragging.current = true;
    clearTimeout(settleTimer.current);
    const done = new AbortController();
    const end = () => {
      done.abort();
      dragging.current = false;
      flush();
    };
    window.addEventListener("pointerup", end, { signal: done.signal });
    window.addEventListener("pointercancel", end, { signal: done.signal });
  };

  const renderField = (field: MaterialFieldInfo): ReactElement => {
    const isOwn = own[field.name] !== undefined;
    const effective = isOwn ? own[field.name] : (inherited?.[field.name] ?? field.default);
    const source = isOwn ? null : inherited?.[field.name] !== undefined ? `from ${baseToken}` : "default";
    const reset = isOwn ? (
      <button className="clear-search" title={baseToken ? `Inherit from ${baseToken}` : "Reset to default"} onClick={() => setField(field.name, undefined)}>
        <Icon name="close" size={11} />
      </button>
    ) : null;
    let control: ReactElement;
    if (field.kind === "scalar") {
      const max = field.max ?? field.uiMax ?? 1;
      const min = field.min ?? field.uiMin ?? 0;
      const value = typeof effective === "number" ? effective : Number(field.default);
      const step = max - min > 5 ? 0.1 : 0.01;
      control = (
        <span className="field-input-wrap" style={{ gap: 8, opacity: isOwn ? 1 : 0.6 }}>
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={Math.min(max, Math.max(min, value))}
            style={{ flex: 1, minWidth: 40 }}
            onPointerDown={beginDrag}
            onChange={(e) => setField(field.name, Number(e.target.value), "settle")}
          />
          <input
            type="number"
            value={value}
            step={step}
            {...(field.min !== undefined ? { min: field.min } : {})}
            {...(field.max !== undefined ? { max: field.max } : {})}
            style={{ width: 62, flex: "none" }}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) setField(field.name, Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, n)), "settle");
            }}
            onBlur={flush}
            onKeyDown={(e) => e.stopPropagation()}
          />
          {reset}
        </span>
      );
    } else if (field.kind === "color") {
      const text = typeof effective === "string" ? effective : String(field.default);
      control = (
        <span className="field-input-wrap" style={{ gap: 6, opacity: isOwn ? 1 : 0.6 }}>
          <input type="color" style={{ flex: "none", width: 56, padding: 2 }} value={hexOf(text, theme, appearance)} onChange={(e) => setField(field.name, e.target.value.toUpperCase(), "settle")} onBlur={flush} />
          <input
            key={`${editKey}.${field.name}.${text}`}
            defaultValue={text}
            style={{ flex: 1, fontFamily: "var(--s-mono)", fontSize: 11 }}
            title="#rrggbb, #rrggbbaa, token:<color> or slot:<name>"
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v && v !== text) setField(field.name, v);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
          />
          {reset}
        </span>
      );
    } else if (field.kind === "texture") {
      const value = typeof effective === "string" ? effective : "";
      const options = ["", ...PROCEDURAL_TEXTURES.map((t) => `procedural:${t}`)];
      if (value && !options.includes(value)) options.push(value);
      control = (
        <span className="field-input-wrap" style={{ gap: 6, opacity: isOwn ? 1 : 0.6 }}>
          <select value={value} onChange={(e) => setField(field.name, e.target.value || undefined)}>
            {options.map((o) => (
              <option key={o} value={o}>
                {o ? o.replace("procedural:", "") : "None"}
              </option>
            ))}
          </select>
          {reset}
        </span>
      );
    } else if (field.kind === "wrap") {
      control = (
        <span className="field-input-wrap" style={{ gap: 6, opacity: isOwn ? 1 : 0.6 }}>
          <select value={String(effective)} onChange={(e) => setField(field.name, e.target.value)}>
            <option value="clamp">clamp</option>
            <option value="repeat">repeat</option>
          </select>
          {reset}
        </span>
      );
    } else {
      control = (
        <span className="field-input-wrap" style={{ gap: 6, opacity: isOwn ? 1 : 0.6 }}>
          <input type="checkbox" checked={Boolean(effective)} onChange={(e) => setField(field.name, e.target.checked)} />
          {reset}
        </span>
      );
    }
    return (
      <div className="field" key={field.name} title={field.doc}>
        <label className="static material-field-label">
          {field.name}
          {source ? (
            <span className="material-source" title={source}>
              {source}
            </span>
          ) : null}
        </label>
        {control}
      </div>
    );
  };

  return (
    <>
      {header}

      <div className="inspector-card" style={{ alignItems: "stretch", padding: 10, gap: 8 }}>
        <MaterialLivePreview theme={preview.theme} token={preview.token} shape={shape} appearance={appearance} className="large" />
        <div className="chips" style={{ justifyContent: "center" }}>
          {MATERIAL_PREVIEW_SHAPES.map((s) => (
            <button key={s.id} className={`chip${shape === s.id ? " on" : ""}`} onClick={() => setShape(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="note" style={{ fontFamily: "var(--s-mono)", fontSize: 10.5 }}>
          {snippet}
        </div>
      </div>

      <Group title="Start From">
        <div className="field">
          <label className="static">use</label>
          <span className="field-input-wrap">
            <select value={baseToken ?? ""} onChange={(e) => setField("use", e.target.value ? `token:${e.target.value}` : undefined)}>
              <option value="">None (standalone)</option>
              {baseToken && !baseChoices.includes(baseToken) ? <option value={baseToken}>{baseToken} (missing)</option> : null}
              {baseChoices.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </span>
        </div>
        <div className="note">Fields this material doesn't set come from its base. Dimmed fields are inherited; ✕ removes an override.</div>
      </Group>

      {GROUP_ORDER.map((group) => {
        const fields = MATERIAL_FIELDS.filter((f) => f.group === group);
        const anyOwn = fields.some((f) => own[f.name] !== undefined || inherited?.[f.name] !== undefined);
        return (
          <Group key={group} title={GROUP_LABELS[group]} collapsible defaultOpen={group === "base" || anyOwn}>
            {fields.map(renderField)}
          </Group>
        );
      })}

      {children}
    </>
  );
}

/** Theme ▸ Materials inspector: edits one theme material token. */
export function MaterialInspector({ theme, token, usedBy }: { theme: Theme; token: string; usedBy: Array<{ name: string; kind: string }> }): ReactElement {
  const entry = theme.materials![token]!;
  const dependents = useMemo(() => dependentsOf(theme, token), [theme, token]);
  const baseChoices = Object.keys(theme.materials ?? {}).filter((name) => name !== token && !dependents.includes(name));

  return (
    <MaterialEditor
      theme={theme}
      editKey={token}
      label={token}
      entry={entry as Record<string, unknown>}
      baseChoices={baseChoices}
      previewOf={(own) => ({ theme: { ...theme, materials: { ...theme.materials, [token]: own as NonNullable<Theme["materials"]>[string] } }, token })}
      commit={(fields, label) =>
        updateTheme((draft) => {
          const obj = (draft.materials as JsonObject | undefined)?.[token];
          if (!isObject(obj)) return;
          for (const [name, value] of Object.entries(fields)) {
            if (value === undefined) delete obj[name];
            else obj[name] = value as JsonObject[string];
          }
        }, label)
      }
      header={
        <div className="title-row">
          <span className="title-icon">
            <Icon name="cube" size={14} />
          </span>
          <b style={{ wordBreak: "break-all" }}>{token}</b>
          <span className="title-badge">material</span>
        </div>
      }
      snippet={`"materials": { "body": { "use": "token:${token}" } }`}
    >
      <Group title="Description">
        <textarea
          className="code"
          style={{ minHeight: 52, fontFamily: "var(--s-sans)" }}
          key={token}
          defaultValue={entry.doc ?? ""}
          placeholder="What this surface is for…"
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v === (entry.doc ?? "")) return;
            void updateTheme((draft) => {
              const obj = (draft.materials as JsonObject | undefined)?.[token];
              if (!isObject(obj)) return;
              if (v) obj.doc = v;
              else delete obj.doc;
            }, `Set ${token}.doc`);
          }}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </Group>

      <Group title={`Used In (${usedBy.length + dependents.length})`} collapsible>
        {usedBy.length + dependents.length === 0 ? (
          <div className="note">No scene or material uses this yet.</div>
        ) : (
          <div className="chips">
            {dependents.map((name) => (
              <button key={name} className="chip" title={`Material based on ${token}`} onClick={() => update({ themeSelection: name })}>
                ↳ {name}
              </button>
            ))}
            {usedBy.map((doc) => (
              <button
                key={doc.name}
                className="chip"
                title={`Open ${doc.name}`}
                onClick={() => {
                  update({ area: "library" });
                  select({ doc: doc.name, part: null, state: null, timeline: null });
                }}
              >
                {doc.name}
              </button>
            ))}
          </div>
        )}
      </Group>

      <div style={{ display: "flex", gap: 8 }}>
        <button
          className="chip"
          onClick={() => {
            const stem = token.replace(/\d+$/, "");
            let n = 2;
            while (theme.materials?.[`${stem}${n}`]) n += 1;
            const name = `${stem}${n}`;
            void createMaterial(theme, name, token).then((ok) => ok && update({ themeSelection: name }));
          }}
          title="New material that starts from this one"
        >
          Derive
        </button>
        <button
          className="chip danger"
          onClick={() => {
            if (dependents.length > 0) {
              toast(`${dependents.join(", ")} ${dependents.length === 1 ? "uses" : "use"} this material; change their base first`, "error");
              return;
            }
            void updateTheme((draft) => {
              delete (draft.materials as JsonObject)[token];
            }, `Delete ${token}`).then((ok) => ok && update({ themeSelection: null }));
          }}
        >
          Delete Material
        </button>
      </div>
    </MaterialEditor>
  );
}

/** The theme token a scene material's preview is drawn under (a scene material is not a theme token itself). */
const SCENE_PREVIEW_TOKEN = "material.studio.scenePreview";

/** A JSON Pointer path segment (RFC 6901). */
const pointer = (segment: string): string => segment.replace(/~/g, "~0").replace(/\//g, "~1");

/**
 * Scene ▸ Materials inspector: edits one material in a `scene3d` document's `materials`, with the same controls as
 * a theme material. Its base (`use`) is a theme material token.
 */
export function SceneMaterialInspector({
  theme,
  docName,
  name,
  entry,
  usedBy,
  onBack,
  onSelectNode,
}: {
  theme: Theme;
  docName: string;
  name: string;
  entry: JsonObject;
  /** Nodes that draw with this material. */
  usedBy: string[];
  onBack: () => void;
  onSelectNode: (node: string) => void;
}): ReactElement {
  const baseChoices = Object.keys(theme.materials ?? {});
  return (
    <MaterialEditor
      theme={theme}
      editKey={`${docName}/${name}`}
      label={name}
      entry={entry as Record<string, unknown>}
      baseChoices={baseChoices}
      previewOf={(own) => {
        // Only material fields reach the preview: scene-only keys (componentSync) mean nothing on a theme token.
        const probe: Record<string, unknown> = {};
        if (own.use !== undefined) probe.use = own.use;
        for (const field of MATERIAL_FIELDS) if (own[field.name] !== undefined) probe[field.name] = own[field.name];
        return {
          theme: { ...theme, materials: { ...theme.materials, [SCENE_PREVIEW_TOKEN]: probe as NonNullable<Theme["materials"]>[string] } },
          token: SCENE_PREVIEW_TOKEN,
        };
      }}
      commit={async (fields, label) => {
        // Merge into the material as the workspace holds it now, so edits that landed meanwhile are kept.
        const doc = current().documents[docName];
        const scene = doc && isObject(doc.raw.scene3d) ? doc.raw.scene3d : null;
        const mats = scene && isObject(scene.materials) ? scene.materials : null;
        const mat = mats && isObject(mats[name]) ? (mats[name] as JsonObject) : null;
        if (!mat) return;
        const next: JsonObject = { ...mat };
        for (const [field, value] of Object.entries(fields)) {
          if (value === undefined) delete next[field];
          else next[field] = value as JsonObject[string];
        }
        await run("patch.apply", {
          doc: docName,
          label,
          patch: [{ op: "replace", path: `/scene3d/materials/${pointer(name)}`, value: next }],
        });
      }}
      header={
        <div className="title-row">
          <button className="icon-button" style={{ width: 22, height: 22 }} title={`Back to ${docName}`} onClick={onBack}>
            <Icon name="chevronLeft" size={13} />
          </button>
          <span className="title-icon">
            <Icon name="cube" size={14} />
          </span>
          <b style={{ wordBreak: "break-all" }}>{name}</b>
          <span className="title-badge">material</span>
        </div>
      }
      snippet={`${docName} ▸ scene3d.materials.${name}`}
    >
      <Group title={`Used By (${usedBy.length})`} collapsible>
        {usedBy.length === 0 ? (
          <div className="note">No node in this scene uses this material yet.</div>
        ) : (
          <div className="chips">
            {usedBy.map((node) => (
              <button key={node} className="chip" title={`Select ${node}`} onClick={() => onSelectNode(node)}>
                {node}
              </button>
            ))}
          </div>
        )}
      </Group>

      <div style={{ display: "flex", gap: 8 }}>
        <button
          className="chip danger"
          onClick={() => {
            if (usedBy.length > 0) {
              toast(`${usedBy.join(", ")} ${usedBy.length === 1 ? "uses" : "use"} this material; change their materials first`, "error");
              return;
            }
            void run("scene3d.removeMaterial", { doc: docName, name }).then((ok) => ok && onBack());
          }}
        >
          Delete Material
        </button>
      </div>
    </MaterialEditor>
  );
}
