import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import type { Json } from "../core/index.js";
import { formatValue, parseValue, tokenSwatch } from "./fields.js";
import { useStudio } from "./store.js";

/** Drag horizontally on an element to change a number: Shift ×10, Option ×0.1. Calls `onChange` while dragging and `onDone` once at the end. */
export function scrubNumber(
  event: ReactPointerEvent,
  start: number,
  onChange: (value: number) => void,
  onDone: (value: number) => void,
): void {
  event.preventDefault();
  const startX = event.clientX;
  let latest = start;
  const move = (moveEvent: PointerEvent) => {
    const step = moveEvent.shiftKey ? 10 : moveEvent.altKey ? 0.1 : 1;
    latest = Math.round((start + Math.round((moveEvent.clientX - startX) / 2) * step) * 100) / 100;
    onChange(latest);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    onDone(latest);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

interface NumberProps {
  label: string;
  value: Json | undefined;
  fallback: number;
  onCommit: (value: Json) => void;
  /** Shows a value on the canvas while it is being scrubbed or typed; `undefined` stops showing it. */
  onPreview?: (value: Json | undefined) => void;
  overridden?: boolean;
  suffix?: string;
}

/** A compact number box whose label scrubs. Shows the default greyed when unset; accepts expressions and `+12`. */
export function NumberBox({ label, value, fallback, onCommit, onPreview, overridden, suffix }: NumberProps): ReactElement {
  const [draft, setDraftState] = useState<string | null>(null);
  const typed = useRef<string | null>(null);
  const setDraft = (next: string | null) => {
    typed.current = next;
    setDraftState(next);
  };
  const shown = draft ?? (value === undefined ? "" : formatValue(value));
  const numeric = typeof value === "number" ? value : fallback;
  const finish = (next: Json) => {
    setDraft(null);
    if (JSON.stringify(next) !== JSON.stringify(value ?? null)) onCommit(next);
    else onPreview?.(undefined);
  };
  const commit = () => {
    if (typed.current !== null) finish(parseValue(typed.current, numeric));
  };
  const type = (text: string) => {
    setDraft(text);
    const next = parseValue(text, numeric);
    if (typeof next === "number" && Number.isFinite(next)) onPreview?.(next);
  };
  return (
    <label className={`numbox${overridden ? " overridden" : ""}`} title={`${label || "Value"}: drag letter to scrub · Shift ×10 · Option ×0.1`}>
      {label ? (
        <span
          className="numbox-label"
          onPointerDown={(event) =>
            scrubNumber(
              event,
              numeric,
              (next) => {
                setDraft(String(next));
                onPreview?.(next);
              },
              (next) => (next === numeric ? finish(value ?? null) : finish(next)),
            )
          }
        >
          {label}
        </span>
      ) : null}
      <input
        value={shown}
        placeholder={String(fallback)}
        onChange={(event) => type(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
          if (event.key === "Escape") {
            setDraft(null);
            onPreview?.(undefined);
            (event.target as HTMLInputElement).blur();
          }
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            onCommit(Math.round((numeric + (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1)) * 100) / 100);
          }
        }}
      />
      {suffix ? <span className="numbox-suffix">{suffix}</span> : null}
    </label>
  );
}

/** One row: a label on the left and controls on the right. A dot marks a value overridden in the selected state; × removes it. */
export function Row({
  label,
  children,
  overridden,
  onClear,
  hint,
}: {
  label: string;
  children: ReactElement | ReactElement[];
  overridden?: boolean;
  onClear?: () => void;
  hint?: string;
}): ReactElement {
  return (
    <div className={`prop-row${overridden ? " overridden" : ""}`} title={hint}>
      <span className="prop-label">{label}</span>
      <span className="prop-controls">{children}</span>
      {onClear ? (
        <button className="clear" title="Reset this value" onClick={onClear}>
          ×
        </button>
      ) : (
        <span className="clear-space" />
      )}
    </div>
  );
}

/** Buttons for a small set of values, with the current one on. */
export function Choice({
  options,
  value,
  onChange,
}: {
  options: Array<[string, string]>;
  value: string;
  onChange: (value: string) => void;
}): ReactElement {
  return (
    <span className="seg small">
      {options.map(([key, label]) => (
        <button key={key} className={key === value ? "on" : ""} onClick={() => key !== value && onChange(key)} title={key}>
          {label}
        </button>
      ))}
    </span>
  );
}

/** A size: Fill, Hug, or a fixed number. */
export function SizeField({
  value,
  fallback,
  onCommit,
  onPreview,
}: {
  value: Json | undefined;
  fallback: string;
  onCommit: (value: Json) => void;
  onPreview?: (value: Json | undefined) => void;
}): ReactElement {
  const mode = typeof value === "number" ? "fixed" : String(value ?? fallback);
  return (
    <span className="size-field">
      <Choice options={[["fill", "Fill"], ["hug", "Hug"], ["fixed", "Fixed"]]} value={mode} onChange={(next) => onCommit(next === "fixed" ? 48 : next)} />
      {mode === "fixed" ? <NumberBox label="" value={value} fallback={48} onCommit={onCommit} onPreview={onPreview} /> : null}
    </span>
  );
}

/** Four sides (padding, top right bottom left) or four corners, with one number standing for all four. */
export function FourField({
  value,
  labels,
  onCommit,
  onPreview,
}: {
  value: Json | undefined;
  labels: [string, string, string, string];
  onCommit: (value: Json) => void;
  onPreview?: (value: Json | undefined) => void;
}): ReactElement {
  const parts = Array.isArray(value) ? (value as number[]) : [Number(value ?? 0), Number(value ?? 0), Number(value ?? 0), Number(value ?? 0)];
  const same = parts.every((part) => part === parts[0]);
  const [split, setSplit] = useState(!same);
  useEffect(() => setSplit(!same), [same]);
  const whole = (index: number, next: Json): Json => {
    if (typeof next !== "number") return next;
    const all = [...parts];
    all[index] = next;
    return all.every((part) => part === all[0]) ? all[0]! : all;
  };
  const showing = (index: number) => (next: Json | undefined) => onPreview?.(next === undefined ? undefined : whole(index, next));
  return split ? (
    <span className="four split">
      {labels.map((label, index) => (
        <NumberBox key={label} label={label} value={parts[index]} fallback={0} onCommit={(next) => onCommit(whole(index, next))} onPreview={showing(index)} />
      ))}
      <button className="link-toggle" title="Link all four sides" onClick={() => onCommit(parts[0] ?? 0)}>
        ⇆
      </button>
    </span>
  ) : (
    <span className="four">
      <NumberBox label="all" value={parts[0]} fallback={0} onCommit={onCommit} onPreview={onPreview} />
      <button className="link-toggle" title="Edit each side individually" onClick={() => setSplit(true)}>
        ⇆
      </button>
    </span>
  );
}

/**
 * A theme color token picker: shows a swatch and short token name; opens a searchable
 * list with both Light and Dark swatches. Hovering previews live on the canvas.
 */
export function TokenField({
  value,
  onCommit,
  onPreview,
}: {
  value: Json | undefined;
  onCommit: (value: Json) => void;
  onPreview?: (value: Json | undefined) => void;
}): ReactElement {
  const { theme } = useStudio();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (box.current?.contains(event.target as Node)) return;
      setOpen(false);
      onPreview?.(undefined);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  const str = typeof value === "string" ? value : null;
  const token = str && str.startsWith("token:") ? str.slice(6).split(/\s+/)[0]! : null;
  const tokens = theme ? Object.keys(theme.colors).filter((name) => name.toLowerCase().includes(query.toLowerCase())).sort() : [];
  const currentSwatch = tokenSwatch(str);

  return (
    <span className="token-field" ref={box}>
      <button
        className="token-button"
        onClick={() => {
          if (open) onPreview?.(undefined);
          setOpen(!open);
        }}
        title={str ?? "No color"}
      >
        <span className="swatch">
          <span className="swatch-fill" style={{ background: currentSwatch ?? "transparent" }} />
        </span>
        <span className="token-name">{token ? token.replace(/^shared\./, "") : (str ?? "none")}</span>
      </button>
      {open ? (
        <div className="token-pop">
          <input
            autoFocus
            placeholder="Search color tokens…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
          />
          <div className="token-list" onMouseLeave={() => onPreview?.(undefined)}>
            <div
              className={`token-row${!str ? " on" : ""}`}
              onMouseEnter={() => onPreview?.(null)}
              onClick={() => {
                onCommit(null);
                setOpen(false);
              }}
            >
              <span className="swatch" />
              <span>none</span>
            </div>
            {tokens.map((name) => (
              <div
                key={name}
                className={`token-row${name === token ? " on" : ""}`}
                onMouseEnter={() => onPreview?.(`token:${name}`)}
                onClick={() => {
                  onCommit(`token:${name}`);
                  setOpen(false);
                }}
              >
                <span className="token-swatches">
                  <span className="swatch" title="Light">
                    <span className="swatch-fill" style={{ background: tokenSwatch(`token:${name}`, "light") ?? "transparent" }} />
                  </span>
                  <span className="swatch" title="Dark">
                    <span className="swatch-fill" style={{ background: tokenSwatch(`token:${name}`, "dark") ?? "transparent" }} />
                  </span>
                </span>
                <span className="row-name">{name.replace(/^shared\./, "")}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </span>
  );
}
