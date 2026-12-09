import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import {
  evaluateExpression,
  parseColorRef,
  resolveColorRef,
  themeColorResolver,
  type ColorAdjust,
  type Theme,
} from "../../web/src/index.js";
import { isObject, type Json, type JsonObject } from "../core/index.js";
import { TokenField } from "./controls.js";
import { Icon } from "./icons.js";
import { useStudio } from "./store.js";
import { cssColor } from "./theme-css.js";

/* ==========================================================================
   1. Visual Color Palette Widget (True HSB + Alpha Adjusted Swatches)
   ========================================================================== */

function formatColorRef(token: string, adjust: ColorAdjust): string {
  const parts = [`token:${token}`];
  const r2 = (n: number) => Math.round(n * 100) / 100;
  if (Math.abs(adjust.alpha - 1) > 0.005) parts.push(`alpha(${r2(adjust.alpha)})`);
  if (Math.abs(adjust.brightness) > 0.005) parts.push(`brightness(${r2(adjust.brightness)})`);
  if (Math.abs(adjust.saturation) > 0.005) parts.push(`saturation(${r2(adjust.saturation)})`);
  return parts.join(" ");
}

function resolvePaletteCss(raw: string, theme: Theme | null, appearance: "light" | "dark"): string {
  if (!theme) return "#888888";
  if (raw.startsWith("#") || raw.startsWith("rgb")) return raw;
  try {
    const rgba = resolveColorRef(raw, themeColorResolver(theme, appearance), "palette");
    return cssColor(rgba as [number, number, number, number]);
  } catch {
    return "#888888";
  }
}

export function ColorPaletteWidget({
  fill,
  onCommit,
}: {
  fill: Json | undefined;
  onCommit: (next: Json, label: string) => void;
}): ReactElement {
  const { theme, appearance } = useStudio();
  const list = Array.isArray(fill) ? (fill as Json[]).map(String) : fill !== undefined ? [String(fill)] : [];
  const [selectedIdx, setSelectedIdx] = useState<number | null>(list.length > 0 ? 0 : null);
  const safeIdx = selectedIdx !== null && selectedIdx < list.length ? selectedIdx : list.length > 0 ? 0 : null;
  const activeRaw = safeIdx !== null ? list[safeIdx]! : null;
  const parsed = activeRaw ? parseColorRef(activeRaw) : null;

  const commitList = (next: string[], label: string) => {
    const value: Json = next.length === 1 ? next[0]! : next;
    onCommit(value, label);
  };

  const updateActive = (nextToken: string, nextAdjust: ColorAdjust, label = "Adjust palette color") => {
    if (safeIdx === null) return;
    const next = [...list];
    next[safeIdx] = formatColorRef(nextToken, nextAdjust);
    commitList(next, label);
  };

  const addSwatch = () => {
    const base = activeRaw ?? "token:shared.button.primaryBackground";
    const ref = parseColorRef(base);
    const nextEntry = ref
      ? formatColorRef(ref.token, {
          ...ref.adjust,
          brightness: Math.max(-0.4, Math.min(0.4, (ref.adjust.brightness || 0) + 0.08)),
        })
      : base;
    const next = [...list, nextEntry];
    commitList(next, "Add palette color");
    setSelectedIdx(next.length - 1);
  };

  const removeActive = () => {
    if (safeIdx === null || list.length <= 1) return;
    const next = list.filter((_, i) => i !== safeIdx);
    commitList(next, "Remove palette color");
    setSelectedIdx(Math.min(safeIdx, next.length - 1));
  };

  const duplicateActive = () => {
    if (safeIdx === null || !activeRaw) return;
    const next = [...list];
    next.splice(safeIdx + 1, 0, activeRaw);
    commitList(next, "Duplicate palette color");
    setSelectedIdx(safeIdx + 1);
  };

  return (
    <div className="fw-palette">
      {/* Visual tile strip showing exact adjusted colors */}
      <div className="fw-swatch-strip">
        {list.map((entry, idx) => {
          const css = resolvePaletteCss(entry, theme, appearance);
          const ref = parseColorRef(entry);
          const hasMod = Boolean(ref && (ref.adjust.alpha !== 1 || ref.adjust.brightness !== 0 || ref.adjust.saturation !== 0));
          return (
            <button
              key={idx}
              type="button"
              className={`fw-swatch-tile${safeIdx === idx ? " on" : ""}`}
              title={entry}
              onClick={() => setSelectedIdx(idx)}
            >
              <span className="fw-swatch-checker">
                <span className="fw-swatch-paint" style={{ background: css }} />
              </span>
              {hasMod ? <span className="fw-swatch-mod-dot" title="Has HSB/Alpha adjustment" /> : null}
            </button>
          );
        })}
        <button type="button" className="fw-swatch-add" title="Add color to palette" onClick={addSwatch}>
          <Icon name="plus" size={13} />
        </button>
      </div>

      {/* Selected Swatch Visual Adjuster */}
      {safeIdx !== null && activeRaw ? (
        <div className="fw-swatch-editor">
          <div className="fw-swatch-editor-head">
            <span className="fw-swatch-preview-lg">
              <span className="fw-swatch-paint" style={{ background: resolvePaletteCss(activeRaw, theme, appearance) }} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              {parsed ? (
                <TokenField
                  value={`token:${parsed.token}`}
                  onCommit={(val) => {
                    if (typeof val === "string" && val.startsWith("token:")) {
                      updateActive(val.slice(6), parsed.adjust, "Change palette token");
                    }
                  }}
                />
              ) : (
                <input
                  defaultValue={activeRaw}
                  key={`${safeIdx}-${activeRaw}`}
                  style={{ width: "100%", fontSize: 11 }}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== activeRaw) {
                      const next = [...list];
                      next[safeIdx] = v;
                      commitList(next, "Edit palette color");
                    }
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                />
              )}
            </div>
            <button type="button" className="icon-button" style={{ width: 22, height: 22 }} title="Duplicate swatch" onClick={duplicateActive}>
              <Icon name="copy" size={11} />
            </button>
            {list.length > 1 ? (
              <button type="button" className="clear" title="Remove swatch" onClick={removeActive}>
                ×
              </button>
            ) : null}
          </div>

          {parsed ? (
            <div className="fw-sliders">
              <div className="fw-slider-row">
                <span className="fw-slider-label">Opacity</span>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={parsed.adjust.alpha}
                  onChange={(e) => updateActive(parsed.token, { ...parsed.adjust, alpha: Number(e.target.value) }, "Adjust swatch opacity")}
                />
                <span className="fw-slider-val">{Math.round(parsed.adjust.alpha * 100)}%</span>
              </div>
              <div className="fw-slider-row">
                <span className="fw-slider-label">Bright</span>
                <input
                  type="range"
                  min={-0.5}
                  max={0.5}
                  step={0.02}
                  value={parsed.adjust.brightness}
                  onChange={(e) => updateActive(parsed.token, { ...parsed.adjust, brightness: Number(e.target.value) }, "Adjust swatch brightness")}
                />
                <span className="fw-slider-val">
                  {parsed.adjust.brightness > 0 ? "+" : ""}
                  {Math.round(parsed.adjust.brightness * 100)}%
                </span>
              </div>
              <div className="fw-slider-row">
                <span className="fw-slider-label">Saturate</span>
                <input
                  type="range"
                  min={-0.5}
                  max={0.5}
                  step={0.02}
                  value={parsed.adjust.saturation}
                  onChange={(e) => updateActive(parsed.token, { ...parsed.adjust, saturation: Number(e.target.value) }, "Adjust swatch saturation")}
                />
                <span className="fw-slider-val">
                  {parsed.adjust.saturation > 0 ? "+" : ""}
                  {Math.round(parsed.adjust.saturation * 100)}%
                </span>
              </div>
              {parsed.adjust.alpha !== 1 || parsed.adjust.brightness !== 0 || parsed.adjust.saturation !== 0 ? (
                <button
                  type="button"
                  className="chip"
                  style={{ alignSelf: "flex-start", padding: "2px 7px", fontSize: 10 }}
                  onClick={() => updateActive(parsed.token, { alpha: 1, brightness: 0, saturation: 0 }, "Reset swatch adjustments")}
                >
                  Reset adjustments
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ==========================================================================
   2. Scrubbable Inline Formula Number Pill
   ========================================================================== */

interface FormulaToken {
  kind: "text" | "number";
  text: string;
  start: number;
  end: number;
  value?: number;
  /** True for structural numbers like `rand(3)` seed index or `clamp(..., 0, 1)` bounds. */
  muted?: boolean;
}

const NUMBER_RE = /-?\d+(?:\.\d+)?/g;

/** Splits an expression string into text chunks and interactive scrubbable number pills. */
export function tokenizeFormula(expr: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let cursor = 0;
  NUMBER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NUMBER_RE.exec(expr)) !== null) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;
    // Skip digits that are part of an identifier like `x0`, `y0`, `v2`
    if (start > 0 && /[A-Za-z_]/.test(expr[start - 1]!)) continue;
    // If '-' is preceded by an identifier/number/')', it's a subtraction operator, not a negative sign!
    const before = expr.slice(0, start);
    let actualStart = start;
    let actualRaw = raw;
    if (actualRaw.startsWith("-") && /[A-Za-z0-9_)]\s*$/.test(before)) {
      actualStart = start + 1;
      actualRaw = raw.slice(1);
    }
    if (actualStart > cursor) {
      tokens.push({ kind: "text", text: expr.slice(cursor, actualStart), start: cursor, end: actualStart });
    }
    // Mute structural constants like `rand(N)` seed indices or `clamp(..., 0, 1)` unit bounds
    const isRandSeed = /rand\(\s*$/.test(expr.slice(0, actualStart));
    const isUnitBound =
      (actualRaw === "0" && /,\s*$/.test(expr.slice(0, actualStart)) && /^\s*,\s*1\s*\)/.test(expr.slice(end))) ||
      (actualRaw === "1" && /,\s*0\s*,\s*$/.test(expr.slice(0, actualStart)) && /^\s*\)/.test(expr.slice(end)));
    tokens.push({
      kind: "number",
      text: actualRaw,
      start: actualStart,
      end,
      value: Number(actualRaw),
      muted: isRandSeed || isUnitBound,
    });
    cursor = end;
  }
  if (cursor < expr.length) {
    tokens.push({ kind: "text", text: expr.slice(cursor), start: cursor, end: expr.length });
  }
  return tokens;
}

function cleanNum(n: number): string {
  const rounded = Math.round(n * 1000) / 1000;
  return String(rounded);
}

function smartStep(value: number): number {
  const abs = Math.abs(value);
  if (abs === 0) return 0.1;
  if (abs < 2) return 0.05;
  if (abs < 15) return 0.25;
  if (abs < 100) return 1;
  return 5;
}

function InlineNumberChip({
  value,
  muted,
  onPreview,
  onCommit,
}: {
  value: number;
  muted?: boolean;
  onPreview?: (next: number) => void;
  onCommit: (next: number) => void;
}): ReactElement {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(cleanNum(value));
  const [scrubVal, setScrubVal] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  if (editing) {
    return (
      <input
        ref={inputRef}
        autoFocus
        className="fw-num-edit"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setEditing(false);
          const parsed = Number(text.trim());
          if (Number.isFinite(parsed) && parsed !== value) onCommit(parsed);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setEditing(false);
            setText(cleanNum(value));
          }
        }}
      />
    );
  }

  const onDown = (event: ReactPointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const baseStep = smartStep(value);
    let moved = false;
    let latest = value;

    const move = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      moved = true;
      const mult = e.shiftKey ? 5 : e.altKey ? 0.2 : 1;
      const delta = Math.round(dx / 3) * baseStep * mult;
      latest = Math.round((value + delta) * 1000) / 1000;
      setScrubVal(latest);
      onPreview?.(latest);
    };

    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setScrubVal(null);
      if (!moved) {
        setText(cleanNum(value));
        setEditing(true);
      } else if (latest !== value) {
        onCommit(latest);
      }
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <span
      className={`fw-num-chip${muted ? " muted" : ""}${scrubVal !== null ? " scrubbing" : ""}`}
      title={muted ? `Random seed index ${value} (click to edit)` : `Drag horizontally to scrub (${cleanNum(value)}) · Shift faster · Option finer · Click to type`}
      onPointerDown={onDown}
    >
      {cleanNum(scrubVal ?? value)}
    </span>
  );
}

/* ==========================================================================
   3. Automatic Emitter Range & Physics Controls (`mix(a, b, rand(k))`)
   ========================================================================== */

interface DetectedControl {
  varName: string;
  label: string;
  unit: string;
  kind: "range" | "max";
  min: number;
  max: number;
  matchStart: number;
  matchEnd: number;
  expr: string;
  /** Preserves the `rand(...)` argument when rewriting `mix(a, b, rand(k))`. */
  randArg: string;
}

const FRIENDLY_NAMES: Record<string, { label: string; unit: string }> = {
  w: { label: "Particle Width", unit: "pt" },
  size: { label: "Scale / Size", unit: "×" },
  aspect: { label: "Aspect Ratio", unit: "×" },
  reach: { label: "Burst Reach", unit: "pt" },
  fall: { label: "Gravity Fall", unit: "pt" },
  spin: { label: "Spin", unit: "°" },
  dur: { label: "Duration", unit: "s" },
  wait: { label: "Stagger Delay", unit: "s" },
  speed: { label: "Speed", unit: "pt/s" },
  angle: { label: "Angle Spread", unit: "rad" },
};

const MIX_RAND_RE = /mix\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(rand\([^)]*\))\s*\)/;
const RAND_MUL_RE = /^(rand\([^)]*\))\s*\*\s*(-?\d+(?:\.\d+)?)$/;

function detectEmitterControls(lets: JsonObject): DetectedControl[] {
  const out: DetectedControl[] = [];
  for (const [varName, raw] of Object.entries(lets)) {
    if (typeof raw !== "string") continue;
    const expr = raw.trim();
    const meta = FRIENDLY_NAMES[varName] ?? { label: varName, unit: "" };

    const mix = MIX_RAND_RE.exec(expr);
    if (mix) {
      out.push({
        varName,
        label: meta.label,
        unit: meta.unit,
        kind: "range",
        min: Number(mix[1]),
        max: Number(mix[2]),
        matchStart: mix.index,
        matchEnd: mix.index + mix[0].length,
        expr,
        randArg: mix[3]!,
      });
      continue;
    }

    const mul = RAND_MUL_RE.exec(expr);
    if (mul) {
      out.push({
        varName,
        label: meta.label,
        unit: meta.unit,
        kind: "max",
        min: 0,
        max: Number(mul[2]),
        matchStart: 0,
        matchEnd: expr.length,
        expr,
        randArg: mul[1]!,
      });
    }
  }
  return out;
}

export function EmitterQuickControls({
  lets,
  onCommitVar,
}: {
  lets: JsonObject;
  onCommitVar: (varName: string, nextExpr: string, label: string) => void;
}): ReactElement | null {
  const controls = useMemo(() => detectEmitterControls(lets), [lets]);
  if (controls.length === 0) return null;

  return (
    <div className="fw-quick-grid">
      {controls.map((ctrl) => {
        if (ctrl.kind === "max") {
          const sliderMax = Math.max(ctrl.max * 2.5, 0.5);
          return (
            <div key={ctrl.varName} className="fw-range-card">
              <div className="fw-range-head">
                <span className="fw-range-label">{ctrl.label}</span>
                <span className="fw-range-readout">
                  0 → {cleanNum(ctrl.max)}
                  {ctrl.unit}
                </span>
              </div>
              <div className="fw-slider-row">
                <input
                  type="range"
                  min={0}
                  max={sliderMax}
                  step={sliderMax <= 1 ? 0.01 : 0.5}
                  value={ctrl.max}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onCommitVar(ctrl.varName, `${ctrl.randArg} * ${cleanNum(next)}`, `Set ${ctrl.label}`);
                  }}
                />
              </div>
            </div>
          );
        }

        const rewriteRange = (nextMin: number, nextMax: number) => {
          const replacement = `mix(${cleanNum(nextMin)}, ${cleanNum(nextMax)}, ${ctrl.randArg})`;
          const nextExpr = ctrl.expr.slice(0, ctrl.matchStart) + replacement + ctrl.expr.slice(ctrl.matchEnd);
          onCommitVar(ctrl.varName, nextExpr, `Set ${ctrl.label}`);
        };

        return (
          <div key={ctrl.varName} className="fw-range-card">
            <div className="fw-range-head">
              <span className="fw-range-label">{ctrl.label}</span>
              <span className="fw-range-var">{ctrl.varName}</span>
            </div>
            <div className="fw-range-pair">
              <div className="fw-range-end">
                <span className="fw-range-tag">Min</span>
                <InlineNumberChip value={ctrl.min} onCommit={(v) => rewriteRange(v, ctrl.max)} />
              </div>
              <span className="fw-range-arrow">→</span>
              <div className="fw-range-end">
                <span className="fw-range-tag">Max</span>
                <InlineNumberChip value={ctrl.max} onCommit={(v) => rewriteRange(ctrl.min, v)} />
              </div>
              {ctrl.unit ? <span className="fw-range-unit">{ctrl.unit}</span> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ==========================================================================
   4. Live Sparkline + Interactive Tokenized Formula Card
   ========================================================================== */

function evaluateCurvePoints(
  expr: string,
  lets: JsonObject,
  params: Record<string, JsonObject>,
  fps: number,
  durationFrames: number,
): number[] | null {
  try {
    const baseScope: Record<string, number> = {
      fps,
      pi: Math.PI,
      i: 0,
      seed: 1,
      count: 10,
      unit: 1,
    };
    for (const [k, spec] of Object.entries(params)) {
      if (isObject(spec) && typeof spec.default === "number") baseScope[k] = spec.default;
    }

    const scope: Record<string, number> = { ...baseScope };
    for (const [k, v] of Object.entries(lets)) {
      if (typeof v === "number") scope[k] = v;
      else if (typeof v === "string") {
        try {
          scope[k] = evaluateExpression(v, scope);
        } catch {
          scope[k] = 1;
        }
      }
    }

    const totalSeconds = Math.max(0.2, scope.dur ?? durationFrames / fps);
    const steps = 28;
    const ys: number[] = [];
    for (let s = 0; s <= steps; s += 1) {
      const t = (s / steps) * totalSeconds;
      const val = evaluateExpression(expr, { ...scope, t });
      if (!Number.isFinite(val)) return null;
      ys.push(val);
    }
    return ys;
  } catch {
    return null;
  }
}

function FormulaSparkline({
  points,
  progress,
}: {
  points: number[];
  progress: number;
}): ReactElement {
  const width = 92;
  const height = 24;
  const padX = 4;
  const padY = 4;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(1e-4, max - min);

  const d = points
    .map((v, i) => {
      const x = padX + (i / (points.length - 1)) * (width - padX * 2);
      const norm = max === min ? 0.5 : (v - min) / span;
      const y = height - padY - norm * (height - padY * 2);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const clampedP = Math.max(0, Math.min(1, progress));
  const idx = Math.round(clampedP * (points.length - 1));
  const curV = points[idx] ?? points[0]!;
  const curX = padX + clampedP * (width - padX * 2);
  const curY = height - padY - (max === min ? 0.5 : (curV - min) / span) * (height - padY * 2);

  return (
    <svg className="fw-sparkline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={d} fill="none" stroke="var(--s-accent)" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={curX} cy={curY} r="2.6" fill="var(--s-red)" />
    </svg>
  );
}

/**
 * Interactive Formula Card: renders a live motion sparkline + scrubbable blue pills for every
 * number inside the formula, plus a 1-click toggle to edit the raw expression text.
 */
export function FormulaWidgetCard({
  name,
  value,
  lets,
  params,
  fps,
  durationFrames,
  showSparkline = true,
  onCommit,
  onRemove,
}: {
  name: string;
  value: Json;
  lets: JsonObject;
  params: Record<string, JsonObject>;
  fps: number;
  durationFrames: number;
  showSparkline?: boolean;
  onCommit: (next: Json) => void;
  onRemove?: () => void;
}): ReactElement {
  const { frame } = useStudio();
  const [rawMode, setRawMode] = useState(false);
  const expr = typeof value === "string" ? value : String(value);
  const tokens = useMemo(() => tokenizeFormula(expr), [expr]);
  const curve = useMemo(
    () => (showSparkline ? evaluateCurvePoints(expr, lets, params, fps, durationFrames) : null),
    [showSparkline, expr, lets, params, fps, durationFrames],
  );
  const progress = durationFrames > 0 ? frame / durationFrames : 0;

  const replaceToken = (tok: FormulaToken, nextNum: number) => {
    const nextStr = expr.slice(0, tok.start) + cleanNum(nextNum) + expr.slice(tok.end);
    const parsed = /^-?\d+(?:\.\d+)?$/.test(nextStr.trim()) ? Number(nextStr.trim()) : nextStr;
    onCommit(parsed);
  };

  return (
    <div className="fw-formula-card">
      <div className="fw-formula-head">
        <span className="fw-formula-name">{name}</span>
        {curve ? <FormulaSparkline points={curve} progress={progress} /> : null}
        <button
          type="button"
          className={`fw-code-toggle${rawMode ? " on" : ""}`}
          title={rawMode ? "Switch to interactive number pills" : "Edit raw formula text"}
          onClick={() => setRawMode(!rawMode)}
        >
          <Icon name="code" size={11} />
        </button>
        {onRemove ? (
          <button type="button" className="clear" title={`Remove ${name}`} onClick={onRemove}>
            ×
          </button>
        ) : null}
      </div>

      {rawMode ? (
        <input
          className="fw-raw-input"
          autoFocus
          defaultValue={expr}
          key={`${name}-${expr}`}
          onBlur={(e) => {
            const next = e.target.value.trim();
            if (!next || next === expr) return;
            const parsed = /^-?\d+(?:\.\d+)?$/.test(next) ? Number(next) : next;
            onCommit(parsed);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setRawMode(false);
          }}
        />
      ) : (
        <div className="fw-token-flow" title="Drag any blue number to adjust live, or click to type">
          {tokens.map((tok, i) =>
            tok.kind === "number" && tok.value !== undefined ? (
              <InlineNumberChip
                key={`${i}-${tok.start}`}
                value={tok.value}
                muted={tok.muted}
                onCommit={(nextVal) => replaceToken(tok, nextVal)}
              />
            ) : (
              <span key={i} className="fw-expr-text">
                {tok.text}
              </span>
            ),
          )}
        </div>
      )}
    </div>
  );
}
