import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  parseEasing,
  parseHexColor,
  resolveColorRef,
  themeColor,
  themeColorResolver,
  type Appearance,
  type FontPlatform,
  type Theme,
  type ThemeMotionToken,
  type ThemeScalarToken,
  type ThemeShadowToken,
  type ThemeTextStyle,
} from "../../web/src/index.js";
import { isObject, type JsonObject } from "../core/index.js";
import { EasingCurveSvg, EasingPicker } from "./EasingPicker.js";
import { Group, Head } from "./fields.js";
import { Icon } from "./icons.js";
import { stepPrimaryList } from "./keyboard.js";
import { createMaterial, MaterialGallery, MaterialInspector } from "./MaterialsStudio.js";
import { select, setSidebarFocus, toast, update, updateTheme, useStudio, type ThemeSection } from "./store.js";
import { cssColor, webTextStyle } from "./theme-css.js";

/* ==========================================================================
   Color & Hex Helpers
   ========================================================================== */

function splitHexAlpha(hex: string): { rgb: string; alpha: number } {
  const clean = hex.trim();
  if (/^#[0-9a-fA-F]{8}$/.test(clean)) {
    const alpha = Math.round((parseInt(clean.slice(7, 9), 16) / 255) * 100);
    return { rgb: clean.slice(0, 7).toLowerCase(), alpha };
  }
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
    return { rgb: clean.toLowerCase(), alpha: 100 };
  }
  return { rgb: "#6366f1", alpha: 100 };
}

function joinHexAlpha(rgb: string, alphaPercent: number): string {
  const base = /^#[0-9a-fA-F]{6}$/.test(rgb) ? rgb.toLowerCase() : "#6366f1";
  const clamped = Math.max(0, Math.min(100, Math.round(alphaPercent)));
  if (clamped >= 100) return base;
  const byte = Math.round((clamped / 100) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${base}${byte}`;
}

function adjustHexBrightness(hex: string, factor: number): string {
  const { rgb, alpha } = splitHexAlpha(hex);
  const [r, g, b] = parseHexColor(rgb);
  const clampByte = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n * 255)))
      .toString(16)
      .padStart(2, "0");
  const next =
    factor < 0
      ? `#${clampByte(r * (1 + factor))}${clampByte(g * (1 + factor))}${clampByte(b * (1 + factor))}`
      : `#${clampByte(r + (1 - r) * factor)}${clampByte(g + (1 - g) * factor)}${clampByte(b + (1 - b) * factor)}`;
  return joinHexAlpha(next, alpha);
}

function surfaceCss(theme: Theme, token: string, appearance: Appearance): string {
  const rgba = themeColor(theme, token, appearance);
  return rgba ? cssColor(rgba) : "transparent";
}

function resolveShadowCss(theme: Theme, shadow: ThemeShadowToken, appearance: Appearance): string {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 1;
  if (shadow.color.startsWith("token:")) {
    try {
      const resolved = resolveColorRef(shadow.color, themeColorResolver(theme, appearance), "shadow");
      r = Math.round(resolved[0]! * 255);
      g = Math.round(resolved[1]! * 255);
      b = Math.round(resolved[2]! * 255);
      a = resolved[3]!;
    } catch {
      const resolved = themeColor(theme, shadow.color.slice(6), appearance);
      if (resolved) {
        r = Math.round(resolved[0] * 255);
        g = Math.round(resolved[1] * 255);
        b = Math.round(resolved[2] * 255);
        a = resolved[3];
      }
    }
  } else if (/^#[0-9a-fA-F]{6,8}$/.test(shadow.color)) {
    const resolved = parseHexColor(shadow.color);
    r = Math.round(resolved[0] * 255);
    g = Math.round(resolved[1] * 255);
    b = Math.round(resolved[2] * 255);
    a = resolved[3];
  }
  const finalAlpha = Math.max(0, Math.min(1, a * shadow.opacity));
  return `${shadow.offsetX}px ${shadow.offsetY}px ${shadow.radius}px rgba(${r}, ${g}, ${b}, ${Number(finalAlpha.toFixed(3))})`;
}

const VALID_TOKEN_PATH = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;
const VALID_FONT_KEY = /^[a-z][A-Za-z0-9]*$/;

/* ==========================================================================
   Starter Global Scales (One-click Bootstrap for Designers)
   ========================================================================== */

const STARTER_RADII: Record<string, ThemeScalarToken> = {
  "radius.xs": { value: 4, doc: "Subtle tags and micro controls" },
  "radius.sm": { value: 8, doc: "Inputs, compact buttons, and chips" },
  "radius.md": { value: 12, doc: "Standard buttons and inner cards" },
  "radius.lg": { value: 18, doc: "Primary cards and sheets" },
  "radius.xl": { value: 24, doc: "Hero containers and modals" },
  "radius.pill": { value: 999, doc: "Full capsule / pill radius" },
};

const STARTER_SPACING: Record<string, ThemeScalarToken> = {
  "space.xxs": { value: 4, doc: "Tight icon-to-label gap" },
  "space.xs": { value: 8, doc: "Compact element spacing" },
  "space.sm": { value: 12, doc: "Default inline padding" },
  "space.md": { value: 16, doc: "Card inner padding & section gap" },
  "space.lg": { value: 24, doc: "Group separation" },
  "space.xl": { value: 32, doc: "Screen-level breathing room" },
};

const STARTER_SHADOWS: Record<string, ThemeShadowToken> = {
  "shadow.subtle": { color: "#000000", opacity: 0.08, radius: 4, offsetX: 0, offsetY: 2, doc: "Resting card elevation" },
  "shadow.button": { color: "#000000", opacity: 0.16, radius: 7, offsetX: 0, offsetY: 5, doc: "Depth button drop shadow" },
  "shadow.floating": { color: "#000000", opacity: 0.22, radius: 18, offsetX: 0, offsetY: 10, doc: "Popovers and floating sheets" },
};

const STARTER_MOTION: Record<string, ThemeMotionToken> = {
  "motion.press": { duration: 0.1, easing: "easeOut", doc: "Tactile button press down" },
  "motion.release": { duration: 0.18, easing: "easeOut", doc: "Button release rebound" },
  "motion.springSnappy": { duration: 0.35, easing: "spring(0.85)", doc: "Snappy UI state transition" },
  "motion.springPlayful": { duration: 0.5, easing: "spring(0.58)", doc: "Bouncy celebration settle" },
};

const SECTIONS: Array<{ id: ThemeSection; label: string; icon: string }> = [
  { id: "colors", label: "Colors", icon: "theme" },
  { id: "fonts", label: "Fonts", icon: "text" },
  { id: "textStyles", label: "Typography", icon: "sliders" },
  { id: "radii", label: "Corner Radii", icon: "rect" },
  { id: "spacing", label: "Spacing", icon: "grid" },
  { id: "shadows", label: "Shadows", icon: "components" },
  { id: "motion", label: "Motion", icon: "curve" },
  { id: "materials", label: "Materials", icon: "cube" },
];

const WEIGHTS: Array<[number, string]> = [
  [300, "300 · Light"],
  [400, "400 · Regular"],
  [500, "500 · Medium"],
  [600, "600 · Semibold"],
  [700, "700 · Bold"],
  [800, "800 · Heavy"],
  [900, "900 · Black"],
];

const DYNAMIC_SCALES = ["", "largeTitle", "title1", "title2", "title3", "headline", "body", "callout", "subheadline", "footnote", "caption1", "caption2"];

/* ==========================================================================
   Left Sidebar: Categories + Color Namespaces + Seed Global Tokens
   ========================================================================== */

export function ThemeSidebar(): ReactElement {
  const { theme, themeSection, themeNamespace } = useStudio();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const active = scrollRef.current?.querySelectorAll<HTMLElement>(".row.on");
    active?.[active.length - 1]?.scrollIntoView({ block: "nearest" });
  }, [themeSection, themeNamespace]);

  const counts: Record<ThemeSection, number> = {
    colors: theme ? Object.keys(theme.colors).length : 0,
    fonts: theme ? Object.keys(theme.fonts).length : 0,
    textStyles: theme ? Object.keys(theme.textStyles).length : 0,
    radii: theme?.radii ? Object.keys(theme.radii).length : 0,
    spacing: theme?.spacing ? Object.keys(theme.spacing).length : 0,
    shadows: theme?.shadows ? Object.keys(theme.shadows).length : 0,
    motion: theme?.motion ? Object.keys(theme.motion).length : 0,
    materials: theme?.materials ? Object.keys(theme.materials).length : 0,
  };

  const colorNamespaces = useMemo(() => {
    if (!theme) return [];
    const map = new Map<string, number>();
    for (const token of Object.keys(theme.colors)) {
      const parts = token.split(".");
      const ns = parts.length >= 3 ? parts.slice(0, 2).join(".") : parts[0]!;
      map.set(ns, (map.get(ns) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [theme]);

  const missingGlobals = counts.radii === 0 && counts.spacing === 0 && counts.shadows === 0 && counts.motion === 0;

  const seedAllGlobals = () => {
    void updateTheme((draft) => {
      if (!isObject(draft.radii)) draft.radii = STARTER_RADII as unknown as JsonObject;
      if (!isObject(draft.spacing)) draft.spacing = STARTER_SPACING as unknown as JsonObject;
      if (!isObject(draft.shadows)) draft.shadows = STARTER_SHADOWS as unknown as JsonObject;
      if (!isObject(draft.motion)) draft.motion = STARTER_MOTION as unknown as JsonObject;
    }, "Seed global design scales").then((ok) => {
      if (ok) toast("Added starter Radii, Spacing, Shadows & Motion scales");
    });
  };

  return (
    <aside className="panel left">
      <div className="sidebar-scroll" ref={scrollRef} style={{ paddingTop: 10 }}>
        <Head title="Design System" />
        {SECTIONS.map((sec) => (
          <div
            key={sec.id}
            className={`row${themeSection === sec.id ? " on" : ""}`}
            onClick={() => update({ themeSection: sec.id, themeSelection: null, sidebarFocus: "library" })}
          >
            <Icon name={sec.icon} size={13} />
            <span className="row-name">{sec.label}</span>
            <span className="meta">{counts[sec.id]}</span>
          </div>
        ))}

        {themeSection === "colors" && colorNamespaces.length > 0 ? (
          <>
            <Head title="Color Groups" />
            <div
              className={`row${themeNamespace === null ? " on" : ""}`}
              onClick={() => update({ themeNamespace: null, sidebarFocus: "outline" })}
            >
              <span className="row-name">All colors</span>
              <span className="meta">{counts.colors}</span>
            </div>
            {colorNamespaces.map(([ns, count]) => (
              <div
                key={ns}
                className={`row${themeNamespace === ns ? " on" : ""}`}
                onClick={() => update({ themeNamespace: ns, sidebarFocus: "outline" })}
              >
                <span className="row-name">{ns}</span>
                <span className="meta">{count}</span>
              </div>
            ))}
          </>
        ) : null}

        {missingGlobals ? (
          <div className="inspector-card" style={{ margin: "12px 4px 4px", gap: 6 }}>
            <b style={{ fontSize: 11.5 }}>Global Token Scales</b>
            <div className="note">Add starter Corner Radii, Spacing, Shadows, and Motion presets to your theme in one click.</div>
            <button className="button sm" onClick={seedAllGlobals}>
              + Seed Starter Scales
            </button>
          </div>
        ) : null}
      </div>
      <div style={{ padding: "8px 12px", borderTop: "1px solid var(--s-border-subtle)" }}>
        <div className="note" style={{ fontSize: 10 }}>
          <code>theme/agimator.theme.json</code>
        </div>
      </div>
    </aside>
  );
}

/* ==========================================================================
   Motion Preview Pill (Click to replay animated dot with real easing math!)
   ========================================================================== */

function MotionBallPreview({ duration, easing }: { duration: number; easing: string }): ReactElement {
  const [pos, setPos] = useState(0);
  const [runId, setRunId] = useState(0);

  useEffect(() => {
    if (runId === 0) return;
    let raf = 0;
    const ms = Math.max(80, duration * 1000);
    const start = performance.now();
    let fn = (t: number) => t;
    try {
      const parsed = parseEasing(easing || "linear");
      fn = (t: number) => parsed.progress(t, Math.max(0.05, duration));
    } catch {
      // fallback linear
    }
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      setPos(fn(t));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [runId, duration, easing]);

  return (
    <div
      className="motion-track"
      title="Click to feel this motion preset"
      onClick={(e) => {
        e.stopPropagation();
        setRunId((n) => n + 1);
      }}
    >
      <span className="motion-dot" style={{ left: `${Math.max(4, Math.min(96, 8 + pos * 84))}%` }} />
      <span className="motion-hint">▶ play</span>
    </div>
  );
}

/* ==========================================================================
   Center Canvas: Interactive Galleries + Inline Token Creator
   ========================================================================== */

export function ThemeCanvas(): ReactElement {
  const { theme, themeSection, themeSelection, themeNamespace, themePreviewText, themeQuery } = useStudio();
  const browserRef = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newLight, setNewLight] = useState("#2563eb");
  const [newDark, setNewDark] = useState("#60a5fa");
  const [newVal, setNewVal] = useState("12");
  const [newFontWeb, setNewFontWeb] = useState('"Inter", system-ui, sans-serif');
  const [newFontIos, setNewFontIos] = useState("default");
  const [newFontAndroid, setNewFontAndroid] = useState("sans-serif");
  const [newBase, setNewBase] = useState("");

  useEffect(() => {
    setCreating(false);
    setNewName("");
  }, [themeSection]);

  useEffect(() => {
    browserRef.current?.querySelector<HTMLElement>(".theme-card.on, .type-card.on")?.scrollIntoView({ block: "nearest" });
  }, [themeSelection, themeSection, themeNamespace]);

  const needle = themeQuery.trim().toLowerCase();

  const groupedColors = useMemo(() => {
    if (!theme) return [];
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
    return [...groups.entries()];
  }, [theme, needle, themeNamespace]);

  if (!theme) return <div className="note" style={{ padding: 24 }}>No theme loaded.</div>;

  const openCreator = () => {
    setCreating(true);
    if (themeSection === "colors") setNewName(themeNamespace ? `${themeNamespace}.newColor` : "brand.accent.newColor");
    else if (themeSection === "fonts") setNewName("display");
    else if (themeSection === "textStyles") setNewName("type.newStyle");
    else if (themeSection === "radii") { setNewName("radius.card"); setNewVal("14"); }
    else if (themeSection === "spacing") { setNewName("space.section"); setNewVal("20"); }
    else if (themeSection === "shadows") setNewName("shadow.card");
    else if (themeSection === "motion") setNewName("motion.snappy");
    else if (themeSection === "materials") {
      setNewName("material.custom.newMaterial");
      setNewBase("");
    }
  };

  const handleCreate = async () => {
    const name = newName.trim();
    if (themeSection === "fonts") {
      if (!VALID_FONT_KEY.test(name)) return toast("Font name must be camelCase (e.g. display, mono)", "error");
      if (theme.fonts[name]) return toast(`Font "${name}" already exists`, "error");
      const ok = await updateTheme((draft) => {
        const fonts = isObject(draft.fonts) ? draft.fonts : (draft.fonts = {});
        fonts[name] = { ios: newFontIos || "default", android: newFontAndroid || "sans-serif", web: newFontWeb || "system-ui, sans-serif" };
      }, `Add font ${name}`);
      if (ok) {
        setCreating(false);
        update({ themeSelection: name });
        toast(`Added font "${name}"`);
      }
      return;
    }

    if (!VALID_TOKEN_PATH.test(name)) {
      return toast('Token path must be dot-separated camelCase (e.g. "brand.accent.teal" or "radius.card")', "error");
    }

    if (themeSection === "colors") {
      if (theme.colors[name]) return toast(`Color "${name}" already exists`, "error");
      const ok = await updateTheme((draft) => {
        const colors = isObject(draft.colors) ? draft.colors : (draft.colors = {});
        colors[name] = { light: newLight, dark: newDark };
      }, `Add color ${name}`);
      if (ok) {
        setCreating(false);
        update({ themeSelection: name });
        toast(`Added color ${name}`);
      }
    } else if (themeSection === "textStyles") {
      if (theme.textStyles[name]) return toast(`Text style "${name}" already exists`, "error");
      const defaultFont = Object.keys(theme.fonts)[0] ?? "rounded";
      const ok = await updateTheme((draft) => {
        const fonts = isObject(draft.fonts) ? draft.fonts : (draft.fonts = {});
        if (!(defaultFont in fonts)) {
          fonts[defaultFont] = { ios: "default", android: "sans-serif", web: "system-ui, sans-serif" };
        }
        const textStyles = isObject(draft.textStyles) ? draft.textStyles : (draft.textStyles = {});
        textStyles[name] = { font: defaultFont, size: 16, weight: 700, lineHeight: 20 };
      }, `Add text style ${name}`);
      if (ok) {
        setCreating(false);
        update({ themeSelection: name });
        toast(`Added text style ${name}`);
      }
    } else if (themeSection === "radii" || themeSection === "spacing") {
      const num = Number(newVal);
      if (!Number.isFinite(num) || num < 0) return toast("Value must be a non-negative number", "error");
      const ok = await updateTheme((draft) => {
        const map = isObject(draft[themeSection]) ? (draft[themeSection] as JsonObject) : (draft[themeSection] = {});
        map[name] = { value: num };
      }, `Add ${themeSection} ${name}`);
      if (ok) {
        setCreating(false);
        update({ themeSelection: name });
        toast(`Added ${name}`);
      }
    } else if (themeSection === "shadows") {
      const ok = await updateTheme((draft) => {
        const map = isObject(draft.shadows) ? (draft.shadows as JsonObject) : (draft.shadows = {});
        map[name] = { color: "#000000", opacity: 0.16, radius: 10, offsetX: 0, offsetY: 4 };
      }, `Add shadow ${name}`);
      if (ok) {
        setCreating(false);
        update({ themeSelection: name });
        toast(`Added shadow ${name}`);
      }
    } else if (themeSection === "materials") {
      const ok = await createMaterial(theme, name, newBase || null);
      if (ok) {
        setCreating(false);
        update({ themeSelection: name });
        toast(`Added material ${name}`);
      }
    } else if (themeSection === "motion") {
      const ok = await updateTheme((draft) => {
        const map = isObject(draft.motion) ? (draft.motion as JsonObject) : (draft.motion = {});
        map[name] = { duration: 0.25, easing: "spring(0.8)" };
      }, `Add motion ${name}`);
      if (ok) {
        setCreating(false);
        update({ themeSelection: name });
        toast(`Added motion ${name}`);
      }
    }
  };

  const seedSection = (section: "radii" | "spacing" | "shadows" | "motion") => {
    const starter = section === "radii" ? STARTER_RADII : section === "spacing" ? STARTER_SPACING : section === "shadows" ? STARTER_SHADOWS : STARTER_MOTION;
    void updateTheme((draft) => {
      draft[section] = starter as unknown as JsonObject;
    }, `Seed starter ${section}`).then((ok) => ok && toast(`Added starter ${section} scale`));
  };

  const addLabel =
    themeSection === "colors"
      ? "+ Add Color"
      : themeSection === "fonts"
        ? "+ Add Font"
        : themeSection === "textStyles"
          ? "+ Add Text Style"
          : themeSection === "radii"
            ? "+ Add Radius"
            : themeSection === "spacing"
              ? "+ Add Space"
              : themeSection === "shadows"
                ? "+ Add Shadow"
                : themeSection === "materials"
                  ? "+ Add Material"
                  : "+ Add Motion";

  const radiiList = Object.entries(theme.radii ?? {}).filter(([k]) => !needle || k.toLowerCase().includes(needle)).sort((a, b) => a[1].value - b[1].value);
  const spacingList = Object.entries(theme.spacing ?? {}).filter(([k]) => !needle || k.toLowerCase().includes(needle)).sort((a, b) => a[1].value - b[1].value);
  const shadowList = Object.entries(theme.shadows ?? {}).filter(([k]) => !needle || k.toLowerCase().includes(needle)).sort((a, b) => a[0].localeCompare(b[0]));
  const motionList = Object.entries(theme.motion ?? {}).filter(([k]) => !needle || k.toLowerCase().includes(needle)).sort((a, b) => a[0].localeCompare(b[0]));
  const fontList = Object.entries(theme.fonts).filter(([k]) => !needle || k.toLowerCase().includes(needle)).sort((a, b) => a[0].localeCompare(b[0]));
  const textStyleList = Object.entries(theme.textStyles).filter(([k]) => !needle || k.toLowerCase().includes(needle)).sort((a, b) => a[0].localeCompare(b[0]));

  return (
    <>
      <div className="canvas-tools">
        <div className="sidebar-search" style={{ margin: 0, width: 220 }}>
          <Icon name="search" size={13} />
          <input
            data-studio-search="theme"
            value={themeQuery}
            placeholder={`Filter ${themeSection}… (/)`}
            onChange={(e) => update({ themeQuery: e.target.value })}
            onKeyDown={(e) => {
              if (e.metaKey || e.ctrlKey) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                e.stopPropagation();
                stepPrimaryList(1);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                e.stopPropagation();
                stepPrimaryList(-1);
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                (e.target as HTMLInputElement).blur();
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (themeQuery) update({ themeQuery: "" });
                else (e.target as HTMLInputElement).blur();
                return;
              }
              e.stopPropagation();
            }}
          />
          {themeQuery ? (
            <button className="clear-search" onClick={() => update({ themeQuery: "" })} title="Clear filter (Esc)">
              <Icon name="close" size={12} />
            </button>
          ) : (
            <kbd className="kbd search-kbd" title="Press / to filter">/</kbd>
          )}
        </div>

        {themeSection === "textStyles" ? (
          <input
            className="theme-preview-input"
            value={themePreviewText}
            placeholder="Type sample text to preview…"
            onChange={(e) => update({ themePreviewText: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          />
        ) : null}

        <span className="spacer" />
        <button className="button sm" onClick={openCreator}>
          {addLabel}
        </button>
      </div>

      {creating ? (
        <div className="theme-creator-bar">
          <input
            autoFocus
            value={newName}
            placeholder={themeSection === "fonts" ? "Font key (e.g. display)" : "Token path (e.g. brand.accent.teal)"}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") void handleCreate();
              if (e.key === "Escape") setCreating(false);
            }}
          />
          {themeSection === "colors" ? (
            <>
              <label className="creator-color-pick">
                <span>Light</span>
                <input type="color" value={newLight} onChange={(e) => setNewLight(e.target.value)} />
              </label>
              <label className="creator-color-pick">
                <span>Dark</span>
                <input type="color" value={newDark} onChange={(e) => setNewDark(e.target.value)} />
              </label>
            </>
          ) : null}
          {themeSection === "materials" ? (
            <label className="creator-color-pick">
              <span>Start from</span>
              <select value={newBase} onChange={(e) => setNewBase(e.target.value)}>
                <option value="">Blank</option>
                {Object.keys(theme.materials ?? {}).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {themeSection === "radii" || themeSection === "spacing" ? (
            <label className="creator-color-pick">
              <span>pt</span>
              <input
                type="number"
                value={newVal}
                style={{ width: 64 }}
                onChange={(e) => setNewVal(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
          ) : null}
          {themeSection === "fonts" ? (
            <>
              <input
                value={newFontIos}
                placeholder="iOS (rounded / default)"
                style={{ width: 120 }}
                onChange={(e) => setNewFontIos(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
              <input
                value={newFontAndroid}
                placeholder="Android"
                style={{ width: 110 }}
                onChange={(e) => setNewFontAndroid(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
              <input
                value={newFontWeb}
                placeholder="Web CSS font-family"
                style={{ width: 200 }}
                onChange={(e) => setNewFontWeb(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </>
          ) : null}
          <button className="button sm" onClick={() => void handleCreate()}>
            Create
          </button>
          <button className="button quiet sm" onClick={() => setCreating(false)}>
            Cancel
          </button>
        </div>
      ) : null}

      <div className="theme-browser" ref={browserRef} onMouseDown={() => setSidebarFocus("library")}>
        {themeSection === "colors" ? (
          groupedColors.map(([group, tokens]) => (
            <div key={group}>
              <div className="theme-group-title">
                {group} ({tokens.length})
              </div>
              <div className="theme-grid">
                {tokens.map((token) => {
                  const selected = themeSelection === token;
                  const entry = theme.colors[token]!;
                  const lSplit = splitHexAlpha(entry.light);
                  const dSplit = splitHexAlpha(entry.dark);
                  return (
                    <div
                      key={token}
                      className={`theme-card${selected ? " on" : ""}`}
                      onClick={() => update({ themeSelection: token })}
                    >
                      <div className="theme-card-swatches">
                        <span style={{ background: surfaceCss(theme, token, "light") }} title={`Light: ${entry.light}`} />
                        <span style={{ background: surfaceCss(theme, token, "dark") }} title={`Dark: ${entry.dark}`} />
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <div className="theme-card-name" style={{ flex: 1 }}>
                          {token}
                        </div>
                        <button
                          className="icon-button"
                          style={{ width: 22, height: 22 }}
                          title={`Copy token:${token}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void navigator.clipboard.writeText(`token:${token}`);
                            toast(`Copied token:${token}`);
                          }}
                        >
                          <Icon name="copy" size={11} />
                        </button>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--s-text-muted)", fontFamily: "var(--s-mono)" }}>
                        <span>
                          L {lSplit.rgb}
                          {lSplit.alpha < 100 ? ` · ${lSplit.alpha}%` : ""}
                        </span>
                        <span>
                          D {dSplit.rgb}
                          {dSplit.alpha < 100 ? ` · ${dSplit.alpha}%` : ""}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        ) : null}

        {themeSection === "fonts" ? (
          <div className="theme-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
            {fontList.map(([name, font]) => {
              const selected = themeSelection === name;
              const styleCount = Object.values(theme.textStyles).filter((s) => s.font === name).length;
              return (
                <div key={name} className={`theme-card${selected ? " on" : ""}`} onClick={() => update({ themeSelection: name })}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <b style={{ fontSize: 13 }}>{name}</b>
                    <span className="code-pill">{styleCount} styles</span>
                  </div>
                  <div style={{ fontFamily: font.web, fontSize: 28, fontWeight: 700, lineHeight: 1.2, padding: "6px 0" }}>
                    Aa Bb Cc 123
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 10.5, color: "var(--s-text-muted)", fontFamily: "var(--s-mono)" }}>
                    <span>iOS: {font.ios}</span>
                    <span>Android: {font.android}</span>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Web: {font.web}</span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {themeSection === "textStyles" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {textStyleList.map(([name, rawStyle]) => {
              const st = webTextStyle(theme, name);
              const selected = themeSelection === name;
              return (
                <div key={name} className={`type-card${selected ? " on" : ""}`} onClick={() => update({ themeSelection: name })}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 200 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span className="code-pill">{name}</span>
                      <span className="note">{rawStyle.font}</span>
                    </div>
                    <span className="note" style={{ fontFamily: "var(--s-mono)", fontSize: 10 }}>
                      {rawStyle.size}pt · w{rawStyle.weight} · lh {rawStyle.lineHeight}
                      {rawStyle.tracking ? ` · tr ${rawStyle.tracking}` : ""}
                    </span>
                  </div>
                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      fontFamily: st.fontFamily,
                      fontSize: st.fontSize,
                      fontWeight: st.fontWeight,
                      lineHeight: `${st.lineHeight}px`,
                      letterSpacing: st.letterSpacing,
                    }}
                  >
                    {themePreviewText || "The quick brown fox"}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {themeSection === "radii" ? (
          radiiList.length === 0 ? (
            <div className="theme-empty">
              <b>No corner radius tokens yet</b>
              <div className="note">Define reusable global corner radii (cards, buttons, pills) so components share one consistent shape language.</div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="button sm" onClick={() => seedSection("radii")}>
                  Seed Starter Radii Scale
                </button>
                <button className="button quiet sm" onClick={openCreator}>
                  + Custom Radius
                </button>
              </div>
            </div>
          ) : (
            <div className="theme-grid">
              {radiiList.map(([name, token]) => (
                <div
                  key={name}
                  className={`theme-card${themeSelection === name ? " on" : ""}`}
                  onClick={() => update({ themeSelection: name })}
                >
                  <div className="radius-preview-stage">
                    <div className="radius-preview-box" style={{ borderRadius: `${Math.min(token.value, 32)}px` }}>
                      {token.value}pt
                    </div>
                  </div>
                  <div className="theme-card-name">{name}</div>
                  {token.doc ? <div className="note">{token.doc}</div> : null}
                </div>
              ))}
            </div>
          )
        ) : null}

        {themeSection === "spacing" ? (
          spacingList.length === 0 ? (
            <div className="theme-empty">
              <b>No spacing tokens yet</b>
              <div className="note">Create a global spacing &amp; padding scale (`space.xs` → `space.xl`) to keep layouts crisp and consistent.</div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="button sm" onClick={() => seedSection("spacing")}>
                  Seed Starter Spacing Scale
                </button>
                <button className="button quiet sm" onClick={openCreator}>
                  + Custom Spacing
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {spacingList.map(([name, token]) => (
                <div
                  key={name}
                  className={`type-card${themeSelection === name ? " on" : ""}`}
                  onClick={() => update({ themeSelection: name })}
                >
                  <div style={{ width: 170, flex: "none" }}>
                    <div className="theme-card-name">{name}</div>
                    {token.doc ? <div className="note">{token.doc}</div> : null}
                  </div>
                  <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 10 }}>
                    <div className="spacing-bar" style={{ width: `${Math.min(Math.max(token.value * 4, 4), 320)}px` }} />
                    <span className="code-pill">{token.value}pt</span>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : null}

        {themeSection === "shadows" ? (
          shadowList.length === 0 ? (
            <div className="theme-empty">
              <b>No elevation / shadow presets yet</b>
              <div className="note">Define reusable drop shadows for buttons, cards, and floating sheets and preview them on Light &amp; Dark surfaces.</div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="button sm" onClick={() => seedSection("shadows")}>
                  Seed Starter Shadows
                </button>
                <button className="button quiet sm" onClick={openCreator}>
                  + Custom Shadow
                </button>
              </div>
            </div>
          ) : (
            <div className="theme-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}>
              {shadowList.map(([name, shadow]) => (
                <div
                  key={name}
                  className={`theme-card${themeSelection === name ? " on" : ""}`}
                  onClick={() => update({ themeSelection: name })}
                >
                  <div className="shadow-preview-split">
                    <div className="shadow-stage light">
                      <div className="shadow-box" style={{ boxShadow: resolveShadowCss(theme, shadow, "light") }} />
                    </div>
                    <div className="shadow-stage dark">
                      <div className="shadow-box" style={{ boxShadow: resolveShadowCss(theme, shadow, "dark") }} />
                    </div>
                  </div>
                  <div className="theme-card-name">{name}</div>
                  <div className="note" style={{ fontFamily: "var(--s-mono)", fontSize: 10 }}>
                    y={shadow.offsetY} · blur={shadow.radius} · op={shadow.opacity}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : null}

        {themeSection === "materials" ? <MaterialGallery theme={theme} needle={needle} onCreate={openCreator} /> : null}

        {themeSection === "motion" ? (
          motionList.length === 0 ? (
            <div className="theme-empty">
              <b>No motion presets yet</b>
              <div className="note">Define global timing &amp; spring curves so presses, cards, and modals feel cohesive across every screen.</div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="button sm" onClick={() => seedSection("motion")}>
                  Seed Starter Motion Presets
                </button>
                <button className="button quiet sm" onClick={openCreator}>
                  + Custom Motion
                </button>
              </div>
            </div>
          ) : (
            <div className="theme-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(270px, 1fr))" }}>
              {motionList.map(([name, motion]) => (
                <div
                  key={name}
                  className={`theme-card${themeSelection === name ? " on" : ""}`}
                  onClick={() => update({ themeSelection: name })}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <EasingCurveSvg easing={motion.easing} width={54} height={40} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="theme-card-name">{name}</div>
                      <div className="note" style={{ fontFamily: "var(--s-mono)", fontSize: 10 }}>
                        {Math.round(motion.duration * 1000)}ms ({Math.round(motion.duration * 60)}f) · {motion.easing}
                      </div>
                    </div>
                  </div>
                  <MotionBallPreview duration={motion.duration} easing={motion.easing} />
                </div>
              ))}
            </div>
          )
        ) : null}
      </div>
    </>
  );
}

/* ==========================================================================
   Right Inspector: Deep Interactive Editors for Every Token Kind
   ========================================================================== */

function ColorAppearanceCard({
  label,
  hex,
  onChange,
  extraAction,
}: {
  label: string;
  hex: string;
  onChange: (nextHex: string) => void;
  extraAction?: ReactElement;
}): ReactElement {
  const { rgb, alpha } = splitHexAlpha(hex);
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? hex;

  return (
    <div className="inspector-card" style={{ gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ fontWeight: 700, fontSize: 11 }}>{label}</span>
        {extraAction}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <input
          type="color"
          className="color-well"
          value={rgb}
          onChange={(e) => onChange(joinHexAlpha(e.target.value, alpha))}
        />
        <input
          value={shown}
          style={{
            flex: 1,
            padding: "5px 8px",
            borderRadius: 6,
            border: "1px solid var(--s-border)",
            background: "var(--s-bg-surface)",
            font: "600 11.5px var(--s-mono)",
            outline: "none",
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (draft === null) return;
            const trimmed = draft.trim();
            setDraft(null);
            if (/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed) && trimmed !== hex) {
              onChange(trimmed.toLowerCase());
            }
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") {
              setDraft(null);
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      </div>
      <div className="field" style={{ minHeight: 20 }}>
        <label className="static">Opacity</label>
        <span className="field-input-wrap" style={{ gap: 8 }}>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={alpha}
            style={{ flex: 1 }}
            onChange={(e) => onChange(joinHexAlpha(rgb, Number(e.target.value)))}
          />
          <span className="code-pill" style={{ minWidth: 40, textAlign: "right" }}>
            {alpha}%
          </span>
        </span>
      </div>
    </div>
  );
}

export function ThemeInspector(): ReactElement {
  const { theme, documents, themeSection, themeSelection } = useStudio();

  const usedBy = useMemo(() => {
    if (!themeSelection || themeSection === "fonts") return [];
    const needle = `"token:${themeSelection}`;
    return Object.values(documents)
      .filter((doc) => JSON.stringify(doc.raw).includes(needle))
      .map((doc) => ({ name: doc.name, kind: doc.kind }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [documents, themeSection, themeSelection]);

  if (!theme) return <div className="note">No theme loaded.</div>;

  if (!themeSelection) {
    return (
      <div className="inspector-card" style={{ gap: 8 }}>
        <div className="title-row">
          <span className="title-icon">
            <Icon name="theme" size={14} />
          </span>
          <b>{theme.name} Theme</b>
        </div>
        <div className="note">
          Click any color, font, text style, radius, spacing, shadow, motion preset, or material to edit it live. Changes immediately update every component preview and save to <code>theme/agimator.theme.json</code> on ⌘S.
        </div>
        <div className="chips">
          <span className="code-pill">{Object.keys(theme.colors).length} colors</span>
          <span className="code-pill">{Object.keys(theme.fonts).length} fonts</span>
          <span className="code-pill">{Object.keys(theme.textStyles).length} text styles</span>
          <span className="code-pill">{Object.keys(theme.radii ?? {}).length} radii</span>
          <span className="code-pill">{Object.keys(theme.spacing ?? {}).length} spacing</span>
          <span className="code-pill">{Object.keys(theme.shadows ?? {}).length} shadows</span>
          <span className="code-pill">{Object.keys(theme.motion ?? {}).length} motion</span>
          <span className="code-pill">{Object.keys(theme.materials ?? {}).length} materials</span>
        </div>
      </div>
    );
  }

  /* ---- Color Token Inspector ---- */
  if (themeSection === "colors" && theme.colors[themeSelection]) {
    const token = themeSelection;
    const entry = theme.colors[token]!;
    const setColor = (appearance: Appearance, hex: string) =>
      void updateTheme((draft) => {
        ((draft.colors as JsonObject)[token] as JsonObject)[appearance] = hex;
      }, `Set ${token} (${appearance})`);

    const duplicateColor = () => {
      const next = `${token}Copy`;
      void updateTheme((draft) => {
        (draft.colors as JsonObject)[next] = { ...entry };
      }, `Duplicate ${token}`).then((ok) => ok && update({ themeSelection: next }));
    };

    const deleteColor = () => {
      if (usedBy.length > 0) {
        toast(`Cannot delete: used by ${usedBy.length} document(s) (${usedBy[0]!.name}…)`, "error");
        return;
      }
      void updateTheme((draft) => {
        delete (draft.colors as JsonObject)[token];
      }, `Delete color ${token}`).then((ok) => ok && update({ themeSelection: null }));
    };

    return (
      <>
        <div className="title-row">
          <span className="swatch" style={{ width: 22, height: 22, borderRadius: 6 }}>
            <span className="swatch-fill" style={{ background: surfaceCss(theme, token, "light") }} />
          </span>
          <b title={token}>{token}</b>
        </div>

        <div className="chips">
          <button
            className="chip"
            onClick={() => {
              void navigator.clipboard.writeText(`token:${token}`);
              toast(`Copied token:${token}`);
            }}
          >
            <Icon name="copy" size={11} /> Copy token
          </button>
          <button className="chip" onClick={duplicateColor}>
            Duplicate
          </button>
          <button className="chip danger" onClick={deleteColor}>
            Delete
          </button>
        </div>

        <ColorAppearanceCard
          label="Light Appearance"
          hex={entry.light}
          onChange={(hex) => setColor("light", hex)}
        />

        <ColorAppearanceCard
          label="Dark Appearance"
          hex={entry.dark}
          onChange={(hex) => setColor("dark", hex)}
          extraAction={
            <div style={{ display: "flex", gap: 4 }}>
              <button className="chip" style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => setColor("dark", entry.light)}>
                = Light
              </button>
              <button className="chip" style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => setColor("dark", adjustHexBrightness(entry.light, -0.25))}>
                Darken
              </button>
            </div>
          }
        />

        <Group title="Description">
          <textarea
            className="code"
            style={{ minHeight: 56, fontFamily: "var(--s-sans)" }}
            key={token}
            defaultValue={entry.doc ?? ""}
            placeholder="Add usage notes for designers & agents…"
            onBlur={(e) => {
              const text = e.target.value.trim();
              if (text === (entry.doc ?? "")) return;
              void updateTheme((draft) => {
                const obj = (draft.colors as JsonObject)[token] as JsonObject;
                if (text) obj.doc = text;
                else delete obj.doc;
              }, `Describe ${token}`);
            }}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </Group>

        <Group title={`Used In (${usedBy.length})`} collapsible>
          {usedBy.length === 0 ? (
            <div className="note">Not referenced by any component or animation yet.</div>
          ) : (
            <div className="chips">
              {usedBy.map((doc) => (
                <button
                  key={doc.name}
                  className="chip"
                  title={`Open ${doc.name}`}
                  onClick={() => {
                    update({ area: "library" });
                    select({ doc: doc.name });
                  }}
                >
                  <Icon name={doc.kind === "component" ? "components" : "animations"} size={11} />
                  {doc.name}
                </button>
              ))}
            </div>
          )}
        </Group>
      </>
    );
  }

  /* ---- Font Family Inspector ---- */
  if (themeSection === "fonts" && theme.fonts[themeSelection]) {
    const key = themeSelection;
    const font = theme.fonts[key]!;
    const usingStyles = Object.entries(theme.textStyles).filter(([, s]) => s.font === key);
    const setPlatform = (platform: FontPlatform, value: string) =>
      void updateTheme((draft) => {
        ((draft.fonts as JsonObject)[key] as JsonObject)[platform] = value;
      }, `Set ${key} (${platform}) font`);

    return (
      <>
        <div className="title-row">
          <span className="title-icon">
            <Icon name="text" size={14} />
          </span>
          <b>{key}</b>
          <span className="title-badge">font family</span>
        </div>

        <div className="inspector-card">
          <div style={{ fontFamily: font.web, fontSize: 22, fontWeight: 700, lineHeight: 1.25 }}>Aa Bb Cc 0123456789</div>
          <div style={{ fontFamily: font.web, fontSize: 13, color: "var(--s-text-secondary)" }}>
            The quick brown fox jumps over the lazy dog.
          </div>
        </div>

        <Group title="Platform Font Stacks">
          {(["ios", "android", "web"] as const).map((plat) => (
            <div key={plat} className="field field-stacked">
              <div className="field-label-row">
                <label className="static">{plat.toUpperCase()}</label>
              </div>
              <input
                key={`${key}-${plat}-${font[plat]}`}
                defaultValue={font[plat]}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== font[plat]) setPlatform(plat, v);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
              />
            </div>
          ))}
        </Group>

        <Group title="Quick Web Presets">
          <div className="chips">
            {[
              ["Rounded", 'ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif'],
              ["System Sans", '-apple-system, "SF Pro Text", "Inter", system-ui, sans-serif'],
              ["Monospace", 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace'],
              ["Serif", 'ui-serif, "New York", Georgia, serif'],
            ].map(([label, stack]) => (
              <button key={label} className="chip" onClick={() => setPlatform("web", stack!)}>
                {label}
              </button>
            ))}
          </div>
        </Group>

        <Group title={`Used by ${usingStyles.length} text styles`}>
          {usingStyles.length === 0 ? (
            <button
              className="chip danger"
              style={{ alignSelf: "flex-start" }}
              onClick={() =>
                void updateTheme((draft) => {
                  delete (draft.fonts as JsonObject)[key];
                }, `Delete font ${key}`).then((ok) => ok && update({ themeSelection: null }))
              }
            >
              Delete Unused Font
            </button>
          ) : (
            <div className="note">Referenced by {usingStyles.length} text styles (e.g. {usingStyles.slice(0, 3).map(([n]) => n).join(", ")}).</div>
          )}
        </Group>
      </>
    );
  }

  /* ---- Typography (Text Style) Inspector ---- */
  if (themeSection === "textStyles" && theme.textStyles[themeSelection]) {
    const name = themeSelection;
    const style = theme.textStyles[name]!;
    const webSt = webTextStyle(theme, name);
    const setField = <K extends keyof ThemeTextStyle>(field: K, value: ThemeTextStyle[K] | undefined) =>
      void updateTheme((draft) => {
        const obj = (draft.textStyles as JsonObject)[name] as JsonObject;
        if (value === undefined || value === "") delete obj[field];
        else obj[field] = value as unknown as JsonObject[string];
      }, `Set ${name}.${field}`);

    return (
      <>
        <div className="title-row">
          <span className="title-icon">
            <Icon name="text" size={14} />
          </span>
          <b title={name}>{name}</b>
        </div>

        <div className="chips">
          <button
            className="chip"
            onClick={() => {
              void navigator.clipboard.writeText(`token:${name}`);
              toast(`Copied token:${name}`);
            }}
          >
            <Icon name="copy" size={11} /> Copy token
          </button>
          <button
            className="chip"
            onClick={() => {
              const next = `${name}Copy`;
              void updateTheme((draft) => {
                (draft.textStyles as JsonObject)[next] = { ...style } as unknown as JsonObject;
              }, `Duplicate ${name}`).then((ok) => ok && update({ themeSelection: next }));
            }}
          >
            Duplicate
          </button>
          <button
            className="chip danger"
            onClick={() => {
              if (usedBy.length > 0) return toast(`Cannot delete: used by ${usedBy.length} document(s)`, "error");
              void updateTheme((draft) => {
                delete (draft.textStyles as JsonObject)[name];
              }, `Delete ${name}`).then((ok) => ok && update({ themeSelection: null }));
            }}
          >
            Delete
          </button>
        </div>

        <div className="inspector-card" style={{ padding: "12px 14px" }}>
          <div
            style={{
              fontFamily: webSt.fontFamily,
              fontSize: webSt.fontSize,
              fontWeight: webSt.fontWeight,
              lineHeight: `${webSt.lineHeight}px`,
              letterSpacing: webSt.letterSpacing,
            }}
          >
            Aa Bb 123
          </div>
        </div>

        <Group title="Typeface & Metrics">
          <div className="field">
            <label className="static">Font</label>
            <select value={style.font} onChange={(e) => setField("font", e.target.value)}>
              {Object.keys(theme.fonts).map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="static">Weight</label>
            <select value={String(style.weight)} onChange={(e) => setField("weight", Number(e.target.value))}>
              {WEIGHTS.map(([w, label]) => (
                <option key={w} value={w}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="static">Size</label>
            <span className="field-input-wrap" style={{ gap: 8 }}>
              <input type="range" min={9} max={64} step={1} value={style.size} style={{ flex: 1 }} onChange={(e) => setField("size", Number(e.target.value))} />
              <span className="code-pill" style={{ minWidth: 40, textAlign: "right" }}>{style.size}pt</span>
            </span>
          </div>
          <div className="field">
            <label className="static">Line Height</label>
            <span className="field-input-wrap" style={{ gap: 8 }}>
              <input type="range" min={10} max={78} step={1} value={style.lineHeight} style={{ flex: 1 }} onChange={(e) => setField("lineHeight", Number(e.target.value))} />
              <span className="code-pill" style={{ minWidth: 40, textAlign: "right" }}>{style.lineHeight}pt</span>
            </span>
          </div>
          <div className="field">
            <label className="static">Tracking</label>
            <span className="field-input-wrap" style={{ gap: 8 }}>
              <input type="range" min={-2} max={4} step={0.1} value={style.tracking ?? 0} style={{ flex: 1 }} onChange={(e) => setField("tracking", Number(e.target.value) === 0 ? undefined : Number(e.target.value))} />
              <span className="code-pill" style={{ minWidth: 40, textAlign: "right" }}>{(style.tracking ?? 0).toFixed(1)}</span>
            </span>
          </div>
          <div className="field">
            <label className="static">Dynamic Type</label>
            <select value={style.scalesWith ?? ""} onChange={(e) => setField("scalesWith", e.target.value || undefined)}>
              {DYNAMIC_SCALES.map((s) => (
                <option key={s || "fixed"} value={s}>
                  {s || "Fixed (no scaling)"}
                </option>
              ))}
            </select>
          </div>
        </Group>

        <Group title="Description">
          <textarea
            className="code"
            style={{ minHeight: 52, fontFamily: "var(--s-sans)" }}
            key={name}
            defaultValue={style.doc ?? ""}
            placeholder="Where this text style is used…"
            onBlur={(e) => setField("doc", e.target.value.trim() || undefined)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </Group>
      </>
    );
  }

  /* ---- Corner Radius & Spacing Inspector ---- */
  if ((themeSection === "radii" && theme.radii?.[themeSelection]) || (themeSection === "spacing" && theme.spacing?.[themeSelection])) {
    const name = themeSelection;
    const entry = (themeSection === "radii" ? theme.radii : theme.spacing)![name]!;
    const isRadius = themeSection === "radii";
    const setVal = (value: number) =>
      void updateTheme((draft) => {
        ((draft[themeSection] as JsonObject)[name] as JsonObject).value = value;
      }, `Set ${name}`);

    return (
      <>
        <div className="title-row">
          <span className="title-icon">
            <Icon name={isRadius ? "rect" : "grid"} size={14} />
          </span>
          <b>{name}</b>
          <span className="title-badge">{isRadius ? "radius" : "spacing"}</span>
        </div>

        <div className="inspector-card" style={{ alignItems: "center", padding: 18 }}>
          {isRadius ? (
            <div className="radius-preview-box" style={{ width: 92, height: 64, borderRadius: `${Math.min(entry.value, 32)}px` }}>
              {entry.value}pt
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 10, width: "100%" }}>
              <div className="spacing-bar" style={{ width: `${Math.min(Math.max(entry.value * 4, 4), 220)}px` }} />
              <span className="code-pill">{entry.value}pt</span>
            </div>
          )}
        </div>

        <Group title="Value">
          <div className="field">
            <label className="static">Points</label>
            <span className="field-input-wrap" style={{ gap: 8 }}>
              <input
                type="range"
                min={0}
                max={isRadius ? 48 : 80}
                step={1}
                value={Math.min(entry.value, isRadius ? 48 : 80)}
                style={{ flex: 1 }}
                onChange={(e) => setVal(Number(e.target.value))}
              />
              <input
                type="number"
                value={entry.value}
                style={{ width: 64 }}
                onChange={(e) => setVal(Math.max(0, Number(e.target.value) || 0))}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </span>
          </div>
          <div className="chips">
            {(isRadius ? [0, 4, 8, 12, 16, 24, 999] : [4, 8, 12, 16, 20, 24, 32]).map((preset) => (
              <button key={preset} className={`chip${entry.value === preset ? " on" : ""}`} onClick={() => setVal(preset)}>
                {preset === 999 ? "Pill (999)" : `${preset}pt`}
              </button>
            ))}
          </div>
        </Group>

        <Group title="Description">
          <textarea
            className="code"
            style={{ minHeight: 52, fontFamily: "var(--s-sans)" }}
            key={name}
            defaultValue={entry.doc ?? ""}
            placeholder="Usage notes…"
            onBlur={(e) =>
              void updateTheme((draft) => {
                const obj = (draft[themeSection] as JsonObject)[name] as JsonObject;
                const v = e.target.value.trim();
                if (v) obj.doc = v;
                else delete obj.doc;
              }, `Describe ${name}`)
            }
            onKeyDown={(e) => e.stopPropagation()}
          />
        </Group>

        <Group title={`Used In (${usedBy.length})`} collapsible>
          {usedBy.length === 0 ? (
            <div className="note">Not referenced by any component yet.</div>
          ) : (
            <div className="chips">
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

        <button
          className="chip danger"
          style={{ alignSelf: "flex-start" }}
          onClick={() =>
            void updateTheme((draft) => {
              delete (draft[themeSection] as JsonObject)[name];
            }, `Delete ${name}`).then((ok) => ok && update({ themeSelection: null }))
          }
        >
          Delete Token
        </button>
      </>
    );
  }

  /* ---- Material Inspector ---- */
  if (themeSection === "materials" && theme.materials?.[themeSelection]) {
    return <MaterialInspector key={themeSelection} theme={theme} token={themeSelection} usedBy={usedBy} />;
  }

  /* ---- Shadow Inspector ---- */
  if (themeSection === "shadows" && theme.shadows?.[themeSelection]) {
    const name = themeSelection;
    const shadow = theme.shadows[name]!;
    const setField = <K extends keyof ThemeShadowToken>(field: K, value: ThemeShadowToken[K]) =>
      void updateTheme((draft) => {
        ((draft.shadows as JsonObject)[name] as JsonObject)[field] = value as unknown as JsonObject[string];
      }, `Set ${name}.${field}`);

    return (
      <>
        <div className="title-row">
          <span className="title-icon">
            <Icon name="components" size={14} />
          </span>
          <b>{name}</b>
          <span className="title-badge">shadow</span>
        </div>

        <div className="shadow-preview-split" style={{ height: 90 }}>
          <div className="shadow-stage light">
            <div className="shadow-box" style={{ boxShadow: resolveShadowCss(theme, shadow, "light") }} />
          </div>
          <div className="shadow-stage dark">
            <div className="shadow-box" style={{ boxShadow: resolveShadowCss(theme, shadow, "dark") }} />
          </div>
        </div>

        <Group title="Shadow Properties">
          <div className="field">
            <label className="static">Color</label>
            <span className="field-input-wrap">
              <input
                type="color"
                className="color-well"
                style={{ width: 28, height: 24 }}
                value={/^#[0-9a-fA-F]{6}/.test(shadow.color) ? shadow.color.slice(0, 7) : "#000000"}
                onChange={(e) => setField("color", e.target.value)}
              />
              <input
                value={shadow.color}
                style={{ width: 112 }}
                onChange={(e) => setField("color", e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </span>
          </div>
          <div className="field">
            <label className="static">Opacity</label>
            <span className="field-input-wrap" style={{ gap: 8 }}>
              <input type="range" min={0} max={1} step={0.02} value={shadow.opacity} style={{ flex: 1 }} onChange={(e) => setField("opacity", Number(e.target.value))} />
              <span className="code-pill" style={{ minWidth: 40, textAlign: "right" }}>{shadow.opacity.toFixed(2)}</span>
            </span>
          </div>
          <div className="field">
            <label className="static">Blur Radius</label>
            <span className="field-input-wrap" style={{ gap: 8 }}>
              <input type="range" min={0} max={48} step={1} value={shadow.radius} style={{ flex: 1 }} onChange={(e) => setField("radius", Number(e.target.value))} />
              <span className="code-pill" style={{ minWidth: 40, textAlign: "right" }}>{shadow.radius}pt</span>
            </span>
          </div>
          <div className="field">
            <label className="static">Offset X</label>
            <span className="field-input-wrap" style={{ gap: 8 }}>
              <input type="range" min={-24} max={24} step={1} value={shadow.offsetX} style={{ flex: 1 }} onChange={(e) => setField("offsetX", Number(e.target.value))} />
              <span className="code-pill" style={{ minWidth: 40, textAlign: "right" }}>{shadow.offsetX}pt</span>
            </span>
          </div>
          <div className="field">
            <label className="static">Offset Y</label>
            <span className="field-input-wrap" style={{ gap: 8 }}>
              <input type="range" min={-24} max={32} step={1} value={shadow.offsetY} style={{ flex: 1 }} onChange={(e) => setField("offsetY", Number(e.target.value))} />
              <span className="code-pill" style={{ minWidth: 40, textAlign: "right" }}>{shadow.offsetY}pt</span>
            </span>
          </div>
        </Group>

        <Group title={`Used In (${usedBy.length})`} collapsible>
          {usedBy.length === 0 ? (
            <div className="note">Not referenced by any component yet.</div>
          ) : (
            <div className="chips">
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

        <button
          className="chip danger"
          style={{ alignSelf: "flex-start" }}
          onClick={() =>
            void updateTheme((draft) => {
              delete (draft.shadows as JsonObject)[name];
            }, `Delete ${name}`).then((ok) => ok && update({ themeSelection: null }))
          }
        >
          Delete Shadow
        </button>
      </>
    );
  }

  /* ---- Motion Preset Inspector ---- */
  if (themeSection === "motion" && theme.motion?.[themeSelection]) {
    const name = themeSelection;
    const motion = theme.motion[name]!;
    const setField = <K extends keyof ThemeMotionToken>(field: K, value: ThemeMotionToken[K]) =>
      void updateTheme((draft) => {
        ((draft.motion as JsonObject)[name] as JsonObject)[field] = value as unknown as JsonObject[string];
      }, `Set ${name}.${field}`);

    return (
      <>
        <div className="title-row">
          <span className="title-icon agent">
            <Icon name="curve" size={14} />
          </span>
          <b>{name}</b>
          <span className="title-badge">motion</span>
        </div>

        <MotionBallPreview duration={motion.duration} easing={motion.easing} />

        <Group title="Timing">
          <div className="field">
            <label className="static">Duration</label>
            <span className="field-input-wrap" style={{ gap: 8 }}>
              <input type="range" min={0.05} max={1.2} step={0.01} value={motion.duration} style={{ flex: 1 }} onChange={(e) => setField("duration", Number(e.target.value))} />
              <span className="code-pill" style={{ minWidth: 64, textAlign: "right" }}>
                {Math.round(motion.duration * 1000)}ms
              </span>
            </span>
          </div>
          <div className="note" style={{ fontFamily: "var(--s-mono)", fontSize: 10.5 }}>
            ≈ {(motion.duration * 60).toFixed(1)} frames @ 60fps
          </div>
        </Group>

        <Group title="Easing Curve">
          <EasingPicker value={motion.easing} onCommit={(easing) => setField("easing", easing || "linear")} />
        </Group>

        <Group title={`Used In (${usedBy.length})`} collapsible>
          {usedBy.length === 0 ? (
            <div className="note">Not referenced by any component yet.</div>
          ) : (
            <div className="chips">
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

        <button
          className="chip danger"
          style={{ alignSelf: "flex-start" }}
          onClick={() =>
            void updateTheme((draft) => {
              delete (draft.motion as JsonObject)[name];
            }, `Delete ${name}`).then((ok) => ok && update({ themeSelection: null }))
          }
        >
          Delete Motion Preset
        </button>
      </>
    );
  }

  return <div className="note">Select a token to edit it.</div>;
}
