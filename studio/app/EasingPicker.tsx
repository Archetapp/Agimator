import { useMemo, useState, type ReactElement } from "react";

const PRESETS: Array<{ value: string; label: string; short: string }> = [
  { value: "", label: "Linear", short: "Lin" },
  { value: "easeIn", label: "Ease In", short: "In" },
  { value: "easeOut", label: "Ease Out", short: "Out" },
  { value: "easeInOut", label: "Ease In-Out", short: "InOut" },
  { value: "quadOut", label: "Quad Out", short: "Quad" },
  { value: "spring(0.55)", label: "Bouncy", short: "Spr.55" },
  { value: "spring(0.8)", label: "Snappy", short: "Spr.8" },
  { value: "hold", label: "Hold", short: "Hold" },
];

function cubicY(t: number, x1: number, y1: number, x2: number, y2: number): number {
  // Simple Newton-Raphson solve for cubic bezier x(u) = t, then evaluate y(u)
  let u = t;
  for (let i = 0; i < 6; i += 1) {
    const inv = 1 - u;
    const x = 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u;
    const dx = 3 * inv * inv * x1 + 6 * inv * u * (x2 - x1) + 3 * u * u * (1 - x2);
    if (Math.abs(dx) < 1e-5) break;
    u = Math.max(0, Math.min(1, u - (x - t) / dx));
  }
  const inv = 1 - u;
  return 3 * inv * inv * u * y1 + 3 * inv * u * u * y2 + u * u * u;
}

function sampleEasing(spec: string, t: number): number {
  const s = spec.trim();
  if (!s || s === "linear") return t;
  if (s === "hold") return t >= 1 ? 1 : 0;
  if (s === "easeIn") return cubicY(t, 0.42, 0, 1, 1);
  if (s === "easeOut") return cubicY(t, 0, 0, 0.58, 1);
  if (s === "easeInOut") return cubicY(t, 0.42, 0, 0.58, 1);
  if (s === "quadIn") return t * t;
  if (s === "quadOut") return 1 - (1 - t) * (1 - t);
  if (s === "quadInOut") return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const cubic = /^cubic\(([^)]+)\)$/.exec(s);
  if (cubic) {
    const nums = cubic[1]!.split(",").map((n) => Number(n.trim()));
    if (nums.length === 4 && nums.every((n) => Number.isFinite(n))) {
      return cubicY(t, nums[0]!, nums[1]!, nums[2]!, nums[3]!);
    }
  }
  const spring = /^spring\(([^)]+)\)$/.exec(s);
  if (spring) {
    const nums = spring[1]!.split(",").map((n) => Number(n.trim()));
    const damping = Math.max(0.15, Math.min(1.5, nums[0] || 0.7));
    const omega = 10.5;
    if (damping < 1) {
      const wd = omega * Math.sqrt(1 - damping * damping);
      return 1 - Math.exp(-damping * omega * t) * (Math.cos(wd * t) + ((damping * omega) / wd) * Math.sin(wd * t));
    }
    return 1 - Math.exp(-omega * t) * (1 + omega * t);
  }
  return t;
}

export function EasingCurveSvg({ easing, width = 58, height = 44 }: { easing: string; width?: number; height?: number }): ReactElement {
  const path = useMemo(() => {
    const padX = 6;
    const padY = 8;
    const w = width - padX * 2;
    const h = height - padY * 2;
    const steps = 28;
    const pts: string[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const v = Math.max(-0.22, Math.min(1.22, sampleEasing(easing, t)));
      const px = padX + t * w;
      const py = height - padY - v * h;
      pts.push(`${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`);
    }
    return pts.join(" ");
  }, [easing, width, height]);

  return (
    <svg className="easing-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <line x1="6" y1={height - 8} x2={width - 6} y2={height - 8} stroke="var(--s-border)" strokeDasharray="2 2" strokeWidth="1" />
      <line x1="6" y1="8" x2={width - 6} y2="8" stroke="var(--s-border)" strokeDasharray="2 2" strokeWidth="1" />
      <path d={path} fill="none" stroke="var(--s-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Interactive easing selector with live curve preview, one-click presets, and custom cubic/spring input. */
export function EasingPicker({ value, onCommit }: { value: string; onCommit: (next: string) => void }): ReactElement {
  const normalized = value === "linear" ? "" : value;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (normalized || "linear");

  const commit = () => {
    if (draft === null) return;
    const trimmed = draft.trim();
    setDraft(null);
    onCommit(trimmed === "linear" ? "" : trimmed);
  };

  return (
    <div className="easing-picker">
      <div className="easing-preview-card">
        <EasingCurveSvg easing={draft ?? normalized} />
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="note" style={{ fontSize: 10 }}>Motion curve</span>
          <input
            value={shown}
            placeholder="linear, easeOut, spring(0.6), cubic(…)"
            style={{
              width: "100%",
              padding: "4px 7px",
              borderRadius: 5,
              border: "1px solid var(--s-border)",
              background: "var(--s-bg-surface)",
              font: "600 11px var(--s-mono)",
              outline: "none",
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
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
      </div>
      <div className="easing-presets">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className={`easing-preset-btn${normalized === preset.value ? " on" : ""}`}
            title={preset.value || "linear"}
            onClick={() => onCommit(preset.value)}
          >
            <EasingCurveSvg easing={preset.value} width={34} height={22} />
            <span>{preset.short}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
