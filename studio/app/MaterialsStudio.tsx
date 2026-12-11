// Theme ▸ Materials: a gallery of theme material tokens rendered on a sample shape, and an inspector that edits a
// token's fields, showing values it inherits through `use`. See spec/bundle.md §1.1.
import { useEffect, useMemo, useState, type ReactElement } from "react";
import {
  MATERIAL_FIELDS,
  materialUseToken,
  PROCEDURAL_TEXTURES,
  STARTER_MATERIALS,
  themeColor,
  themeMaterial,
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
  MATERIAL_PREVIEW_SHAPES,
  materialPreviewBackdropCss,
  renderMaterialPreview,
  type MaterialPreviewShape,
} from "./material-preview.js";
import { select, toast, update, updateTheme, useStudio } from "./store.js";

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

const queue: Array<() => void> = [];
let pumping = false;
function schedule(job: () => void): void {
  queue.push(job);
  if (pumping) return;
  pumping = true;
  const pump = () => {
    const next = queue.shift();
    if (!next) {
      pumping = false;
      return;
    }
    next();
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
      if (!cancelled) setUrl(renderMaterialPreview(theme, token, shape, appearance, size));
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
                  <MaterialThumb theme={theme} token={token} shape="sphere" appearance={appearance} size={220} />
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

export function MaterialInspector({ theme, token, usedBy }: { theme: Theme; token: string; usedBy: Array<{ name: string; kind: string }> }): ReactElement {
  const { appearance } = useStudio();
  const [shape, setShape] = useState<MaterialPreviewShape>("sphere");
  const entry = theme.materials![token]!;
  const own = entry as Record<string, unknown>;
  const baseToken = materialUseToken(entry.use);
  const inherited = (baseToken ? themeMaterial(theme, baseToken) : undefined) as Record<string, unknown> | undefined;
  const dependents = useMemo(() => dependentsOf(theme, token), [theme, token]);
  const baseChoices = Object.keys(theme.materials ?? {}).filter((name) => name !== token && !dependents.includes(name));

  const setField = (field: string, value: unknown) =>
    void updateTheme((draft) => {
      const obj = (draft.materials as JsonObject)[token] as JsonObject;
      if (value === undefined) delete obj[field];
      else obj[field] = value as JsonObject[string];
    }, value === undefined ? `Reset ${token}.${field}` : `Set ${token}.${field}`);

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
          <input type="range" min={min} max={max} step={step} value={Math.min(max, Math.max(min, value))} style={{ flex: 1 }} onChange={(e) => setField(field.name, Number(e.target.value))} />
          <input
            type="number"
            value={value}
            step={step}
            {...(field.min !== undefined ? { min: field.min } : {})}
            {...(field.max !== undefined ? { max: field.max } : {})}
            style={{ width: 62 }}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) setField(field.name, Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, n)));
            }}
            onKeyDown={(e) => e.stopPropagation()}
          />
          {reset}
        </span>
      );
    } else if (field.kind === "color") {
      const text = typeof effective === "string" ? effective : String(field.default);
      control = (
        <span className="field-input-wrap" style={{ gap: 6, opacity: isOwn ? 1 : 0.6 }}>
          <input type="color" value={hexOf(text, theme, appearance)} onChange={(e) => setField(field.name, e.target.value.toUpperCase())} />
          <input
            key={`${token}.${field.name}.${text}`}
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
        <label className="static">
          {field.name}
          {source ? <span className="material-source">{source}</span> : null}
        </label>
        {control}
      </div>
    );
  };

  return (
    <>
      <div className="title-row">
        <span className="title-icon">
          <Icon name="cube" size={14} />
        </span>
        <b style={{ wordBreak: "break-all" }}>{token}</b>
        <span className="title-badge">material</span>
      </div>

      <div className="inspector-card" style={{ alignItems: "stretch", padding: 10, gap: 8 }}>
        <MaterialThumb theme={theme} token={token} shape={shape} appearance={appearance} size={360} className="large" />
        <div className="chips" style={{ justifyContent: "center" }}>
          {MATERIAL_PREVIEW_SHAPES.map((s) => (
            <button key={s.id} className={`chip${shape === s.id ? " on" : ""}`} onClick={() => setShape(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="note" style={{ fontFamily: "var(--s-mono)", fontSize: 10.5 }}>
          {'"materials": { "body": { "use": "token:'}
          {token}
          {'" } }'}
        </div>
      </div>

      <Group title="Start From">
        <div className="field">
          <label className="static">use</label>
          <span className="field-input-wrap">
            <select value={baseToken ?? ""} onChange={(e) => setField("use", e.target.value ? `token:${e.target.value}` : undefined)}>
              <option value="">None (standalone)</option>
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

      <Group title="Description">
        <textarea
          className="code"
          style={{ minHeight: 52, fontFamily: "var(--s-sans)" }}
          key={token}
          defaultValue={entry.doc ?? ""}
          placeholder="What this surface is for…"
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v !== (entry.doc ?? "")) setField("doc", v || undefined);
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
    </>
  );
}
