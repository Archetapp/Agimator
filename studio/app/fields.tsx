import { useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from "react";
import { themeColor } from "../../web/src/index.js";
import type { Json } from "../core/index.js";
import { Icon } from "./icons.js";
import { current } from "./store.js";
import { cssColor } from "./theme-css.js";

/** How a value is shown in a field: strings as they are, numbers cleanly rounded, everything else as JSON. */
export function formatValue(value: Json | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "number") {
    const clean = Math.round(value * 10000) / 10000;
    return String(clean);
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * Reads what was typed: JSON when it parses, else the text. `+12`, `*2`
 * and `/2` change a number relative to its current value. Empty is null.
 */
export function parseValue(text: string, previous?: Json): Json {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const relative = /^([+*/])\s*(-?\d+(?:\.\d+)?)$/.exec(trimmed);
  if (relative && typeof previous === "number") {
    const amount = Number(relative[2]);
    const result = relative[1] === "+" ? previous + amount : relative[1] === "*" ? previous * amount : previous / amount;
    return Math.round(result * 1000) / 1000;
  }
  try {
    return JSON.parse(trimmed) as Json;
  } catch {
    return trimmed;
  }
}

/** The swatch color of a `token:` or hex value in the requested appearance. */
export function tokenSwatch(value: Json | undefined, appearanceOverride?: "light" | "dark"): string | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("#") || value.startsWith("rgb")) return value;
  const state = current();
  if (!value.startsWith("token:") || !state.theme) return null;
  // Support modifier suffixes like `token:shared.accents.red.base alpha(0.8)`
  const tokenName = value.slice(6).split(/\s+/)[0]!;
  const color = themeColor(state.theme, tokenName, appearanceOverride ?? state.appearance);
  return color ? cssColor(color) : null;
}

/** True when a string looks like a math/formula expression rather than plain text or a token. */
export function isExpression(value: Json | undefined): boolean {
  if (typeof value !== "string") return false;
  if (value.startsWith("token:") || value.startsWith("slot:") || value.startsWith("#")) return false;
  return /[+\-*/()]|^\d+u$|^(fps|pi|t|i)$/.test(value.trim());
}

interface ValueFieldProps {
  label: string;
  value: Json | undefined;
  onCommit: (value: Json) => void;
  /** Optional live preview callback fired while scrubbing a numeric label or typing. `undefined` clears preview. */
  onPreview?: (value: Json | undefined) => void;
  overridden?: boolean;
  onClear?: () => void;
  placeholder?: string;
  hint?: string;
  evaluated?: string;
}

/**
 * One inspector row. Type and press Return (or leave the field) to commit;
 * Escape cancels. When the value is a number, dragging on the label scrubs
 * it live (Shift ×10, Option ×0.1) and commits once, when the drag ends.
 */
export function ValueField({ label, value, onCommit, onPreview, overridden, onClear, placeholder, hint, evaluated }: ValueFieldProps): ReactElement {
  const [draft, setDraftState] = useState<string | null>(null);
  const shown = draft ?? formatValue(value);
  const swatch = tokenSwatch(draft ?? value);
  const expr = isExpression(draft ?? value);

  const commit = () => {
    if (draft === null) return;
    const next = parseValue(draft, value);
    setDraftState(null);
    if (JSON.stringify(next) !== JSON.stringify(value ?? null)) onCommit(next);
    else onPreview?.(undefined);
  };

  const scrub = (event: ReactPointerEvent<HTMLLabelElement>) => {
    if (typeof value !== "number") return;
    event.preventDefault();
    const startX = event.clientX;
    const start = value;
    let latest = start;
    const move = (moveEvent: PointerEvent) => {
      const step = moveEvent.shiftKey ? 10 : moveEvent.altKey ? 0.1 : 1;
      latest = Math.round((start + Math.round((moveEvent.clientX - startX) / 3) * step) * 1000) / 1000;
      setDraftState(String(latest));
      onPreview?.(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDraftState(null);
      if (latest !== start) onCommit(latest);
      else onPreview?.(undefined);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className={`field${evaluated ? " field-stacked" : ""}${overridden ? " overridden" : ""}`} title={hint}>
      <div className="field-label-row">
        <label className={typeof value === "number" ? "" : "static"} onPointerDown={scrub}>
          {label}
          {expr ? <span className="fx-badge" title="Formula expression">fx</span> : null}
        </label>
        {evaluated ? <span className="expr-eval">{evaluated}</span> : null}
      </div>
      <span className="field-input-wrap">
        {swatch ? (
          <span className="swatch">
            <span className="swatch-fill" style={{ background: swatch }} />
          </span>
        ) : null}
        <input
          className={expr ? "expr" : undefined}
          value={shown}
          placeholder={placeholder}
          list={typeof (draft ?? value) === "string" && String(draft ?? value).startsWith("token:") ? "bba-tokens" : undefined}
          onChange={(event) => {
            const text = event.target.value;
            setDraftState(text);
            if (onPreview) {
              if (typeof value === "string") onPreview(text);
              else {
                const parsed = parseValue(text, value);
                if (typeof parsed === "number" && Number.isFinite(parsed)) onPreview(parsed);
              }
            }
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") (event.target as HTMLInputElement).blur();
            if (event.key === "Escape") {
              setDraftState(null);
              onPreview?.(undefined);
              (event.target as HTMLInputElement).blur();
            }
            event.stopPropagation();
          }}
        />
        {onClear ? (
          <button className="clear" title="Reset value" onClick={onClear}>
            ×
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** A section header with an optional action on the right. */
export function Head({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}): ReactElement {
  return (
    <div className="head">
      <span>{title}</span>
      {action ? (
        <span className="head-actions">
          <button onClick={(event) => onAction?.(event)} title={action}>
            {action}
          </button>
        </span>
      ) : null}
    </div>
  );
}

/** A segmented control. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<[T, string]>;
  value: T;
  onChange: (value: T) => void;
}): ReactElement {
  return (
    <div className="seg">
      {options.map(([key, label]) => (
        <button key={key} className={key === value ? "on" : ""} onClick={() => onChange(key)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** A titled, optionally collapsible block of inspector rows. */
export function Group({
  title,
  action,
  onAction,
  headerActions,
  collapsible = false,
  defaultOpen = true,
  children,
}: {
  title: string;
  action?: string;
  onAction?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  headerActions?: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="group">
      <div className="head">
        {collapsible ? (
          <button className="group-toggle" onClick={() => setOpen(!open)}>
            <Icon name={open ? "chevronDown" : "chevronRight"} size={11} />
            <span>{title}</span>
          </button>
        ) : (
          <span>{title}</span>
        )}
        {headerActions || action ? (
          <span className="head-actions">
            {headerActions}
            {action ? (
              <button onClick={(event) => onAction?.(event)} title={action}>
                {action}
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
      {open ? children : null}
    </div>
  );
}
