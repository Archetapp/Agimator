import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import {
  clampHandleX,
  clampHandleY,
  evaluateCurveMetrics,
  formatCubicEasing,
  formatSpringEasing,
  formatSpringResponseEasing,
  parseCurveSpec,
  type CurveMode,
} from "./curve-editor.js";

const PRESETS: Array<{ value: string; label: string; short: string }> = [
  { value: "", label: "Linear", short: "Lin" },
  { value: "easeIn", label: "Ease In", short: "In" },
  { value: "easeOut", label: "Ease Out", short: "Out" },
  { value: "easeInOut", label: "Ease In-Out", short: "InOut" },
  { value: "quadOut", label: "Quad Out", short: "Quad" },
  { value: "spring(0.55)", label: "Bouncy", short: "Spr.55" },
  { value: "spring(0.8)", label: "Snappy", short: "Spr.8" },
  { value: "springResponse(0.32, 0.72)", label: "SwiftUI", short: "Resp" },
  { value: "hold", label: "Hold", short: "Hold" },
];

export function EasingCurveSvg({
  easing,
  width = 58,
  height = 44,
  segmentSeconds = 0.5,
}: {
  easing: string;
  width?: number;
  height?: number;
  segmentSeconds?: number;
}): ReactElement {
  const path = useMemo(() => {
    const padX = 6;
    const padY = 8;
    const w = width - padX * 2;
    const h = height - padY * 2;
    const { points } = evaluateCurveMetrics(easing, segmentSeconds, 32);
    return points
      .map(({ t, y }, i) => {
        const clamped = Math.max(-0.3, Math.min(1.3, y));
        const px = padX + t * w;
        const py = height - padY - clamped * h;
        return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
      })
      .join(" ");
  }, [easing, width, height, segmentSeconds]);

  return (
    <svg className="easing-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <line x1="6" y1={height - 8} x2={width - 6} y2={height - 8} stroke="var(--s-border)" strokeDasharray="2 2" strokeWidth="1" />
      <line x1="6" y1="8" x2={width - 6} y2="8" stroke="var(--s-border)" strokeDasharray="2 2" strokeWidth="1" />
      <path d={path} fill="none" stroke="var(--s-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface CurveGraphEditorProps {
  value: string;
  onCommit: (next: string) => void;
  /** Optional segment duration in seconds (used for live springResponse & spring plotting). */
  segmentSeconds?: number;
  /** Compact mode fits inside the right Inspector; expanded mode fills the Timeline Curve Graph panel. */
  compact?: boolean;
  /** Optional heading label (e.g. `face.scale · f0 → f24`). */
  title?: string;
}

/**
 * Interactive Bézier & spring curve graph editor:
 * - Direct pointer dragging of cubic Bézier P1/P2 handles with overshoot support
 * - Exact runtime spring & springResponse plotting with 1% settling band & overshoot badge
 * - Live animated motion preview bead along the curve
 */
export function CurveGraphEditor({
  value,
  onCommit,
  segmentSeconds = 0.5,
  compact = false,
  title,
}: CurveGraphEditorProps): ReactElement {
  const normalized = value === "linear" ? "" : value;
  const [liveSpec, setLiveSpec] = useState<string | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<1 | 2 | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewT, setPreviewT] = useState(0);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const activeSpec = liveSpec ?? normalized;
  const parsed = useMemo(() => parseCurveSpec(activeSpec), [activeSpec]);
  const metrics = useMemo(() => evaluateCurveMetrics(activeSpec, segmentSeconds, 96), [activeSpec, segmentSeconds]);

  useEffect(() => {
    if (!previewPlaying) return;
    let raf = 0;
    const durationMs = Math.max(250, Math.min(2400, segmentSeconds * 1000));
    const started = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - started) % (durationMs + 350);
      const t = Math.min(1, elapsed / durationMs);
      setPreviewT(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [previewPlaying, segmentSeconds]);

  const width = compact ? 228 : 380;
  const height = compact ? 148 : 178;
  const padL = 26;
  const padR = 14;
  const padT = 24;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const yMin = Math.min(-0.2, Math.floor((metrics.minY - 0.1) * 10) / 10);
  const yMax = Math.max(1.25, Math.ceil((metrics.maxY + 0.1) * 10) / 10);
  const ySpan = Math.max(0.5, yMax - yMin);

  const toSvgX = (t: number) => padL + t * plotW;
  const toSvgY = (y: number) => padT + ((yMax - y) / ySpan) * plotH;
  const fromSvg = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = svgRef.current!.getBoundingClientRect();
    const sx = ((clientX - rect.left) / Math.max(1, rect.width)) * width;
    const sy = ((clientY - rect.top) / Math.max(1, rect.height)) * height;
    const x = clampHandleX((sx - padL) / plotW);
    const y = clampHandleY(yMax - ((sy - padT) / plotH) * ySpan);
    return { x, y };
  };

  const curvePath = useMemo(() => {
    return metrics.points
      .map(({ t, y }, i) => `${i === 0 ? "M" : "L"}${toSvgX(t).toFixed(1)},${toSvgY(y).toFixed(1)}`)
      .join(" ");
  }, [metrics.points, width, height, yMin, yMax]);

  const startHandleDrag = (which: 1 | 2) => (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDraggingHandle(which);
    const currentCubic: [number, number, number, number] = [...parsed.cubic];
    let latestSpec = formatCubicEasing(...currentCubic);

    const onMove = (e: PointerEvent) => {
      const pt = fromSvg(e.clientX, e.clientY);
      if (which === 1) {
        currentCubic[0] = pt.x;
        currentCubic[1] = pt.y;
      } else {
        currentCubic[2] = pt.x;
        currentCubic[3] = pt.y;
      }
      latestSpec = formatCubicEasing(...currentCubic);
      setLiveSpec(latestSpec);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDraggingHandle(null);
      setLiveSpec(null);
      onCommit(latestSpec);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const switchMode = (nextMode: CurveMode) => {
    if (nextMode === parsed.mode) return;
    if (nextMode === "hold") onCommit("hold");
    else if (nextMode === "cubic") onCommit(formatCubicEasing(...parsed.cubic));
    else if (nextMode === "spring") onCommit(formatSpringEasing(parsed.spring.damping, parsed.spring.velocity));
    else onCommit(formatSpringResponseEasing(parsed.springResponse.response, parsed.springResponse.dampingFraction));
  };

  const previewPoint = useMemo(() => {
    const idx = Math.min(metrics.points.length - 1, Math.max(0, Math.round(previewT * (metrics.points.length - 1))));
    return metrics.points[idx]!;
  }, [metrics.points, previewT]);

  const [x1, y1, x2, y2] = parsed.cubic;
  const bandTop = toSvgY(1.015);
  const bandBottom = toSvgY(0.985);

  return (
    <div className={`curve-graph${compact ? " compact" : ""}`}>
      <div className="curve-graph-head">
        {title ? <span className="curve-graph-title">{title}</span> : null}
        <span className="seg small">
          {(
            [
              ["cubic", "Bézier"],
              ["spring", "Spring"],
              ["springResponse", "Response"],
              ["hold", "Hold"],
            ] as const
          ).map(([mode, label]) => (
            <button key={mode} type="button" className={parsed.mode === mode ? "on" : ""} onClick={() => switchMode(mode)}>
              {label}
            </button>
          ))}
        </span>
        <button
          type="button"
          className={`curve-play-btn${previewPlaying ? " on" : ""}`}
          title={previewPlaying ? "Stop curve preview" : "Animate motion preview"}
          onClick={() => setPreviewPlaying((p) => !p)}
        >
          {previewPlaying ? "■" : "▶"}
        </button>
      </div>

      <div className="curve-svg-wrap">
        <svg
          ref={svgRef}
          className="curve-graph-svg"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`Easing curve graph for ${activeSpec || "linear"}`}
        >
          {/* Subtle 4x4 grid inside [0..1] x [0..1] */}
          {[0.25, 0.5, 0.75].map((g) => (
            <g key={g}>
              <line x1={toSvgX(g)} y1={toSvgY(1)} x2={toSvgX(g)} y2={toSvgY(0)} stroke="var(--s-border)" strokeOpacity="0.45" strokeWidth="1" />
              <line x1={toSvgX(0)} y1={toSvgY(g)} x2={toSvgX(1)} y2={toSvgY(g)} stroke="var(--s-border)" strokeOpacity="0.45" strokeWidth="1" />
            </g>
          ))}

          {/* 1% settling envelope band for spring modes */}
          {parsed.mode === "spring" || parsed.mode === "springResponse" ? (
            <rect
              x={toSvgX(0)}
              y={bandTop}
              width={plotW}
              height={Math.max(2, bandBottom - bandTop)}
              fill="var(--s-accent)"
              fillOpacity="0.12"
            />
          ) : null}

          {/* Unit bounding box (0..1) and linear diagonal */}
          <rect
            x={toSvgX(0)}
            y={toSvgY(1)}
            width={plotW}
            height={toSvgY(0) - toSvgY(1)}
            fill="none"
            stroke="var(--s-border-strong)"
            strokeWidth="1"
          />
          <line
            x1={toSvgX(0)}
            y1={toSvgY(0)}
            x2={toSvgX(1)}
            y2={toSvgY(1)}
            stroke="var(--s-border)"
            strokeDasharray="3 3"
            strokeWidth="1"
          />

          {/* Axis labels */}
          <text x={padL - 5} y={toSvgY(1) + 3} textAnchor="end" className="curve-axis-label">1</text>
          <text x={padL - 5} y={toSvgY(0) + 3} textAnchor="end" className="curve-axis-label">0</text>
          <text x={toSvgX(1)} y={height - 6} textAnchor="end" className="curve-axis-label">{segmentSeconds.toFixed(2)}s</text>

          {/* Settling marker for springs */}
          {(parsed.mode === "spring" || parsed.mode === "springResponse") && metrics.settleProgress < 0.99 ? (
            <line
              x1={toSvgX(metrics.settleProgress)}
              y1={toSvgY(1) - 6}
              x2={toSvgX(metrics.settleProgress)}
              y2={toSvgY(0) + 4}
              stroke="#22c55e"
              strokeDasharray="2 2"
              strokeWidth="1"
            />
          ) : null}

          {/* Active curve */}
          <path d={curvePath} fill="none" stroke="var(--s-accent)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />

          {/* Cubic Bézier tangent arms & draggable handles */}
          {parsed.mode === "cubic" ? (
            <>
              <line x1={toSvgX(0)} y1={toSvgY(0)} x2={toSvgX(x1)} y2={toSvgY(y1)} stroke="var(--s-accent)" strokeOpacity="0.6" strokeWidth="1.4" />
              <line x1={toSvgX(1)} y1={toSvgY(1)} x2={toSvgX(x2)} y2={toSvgY(y2)} stroke="#f59e0b" strokeOpacity="0.7" strokeWidth="1.4" />
              <circle
                cx={toSvgX(x1)}
                cy={toSvgY(y1)}
                r={draggingHandle === 1 ? 7 : 5.5}
                className="curve-handle p1"
                onPointerDown={startHandleDrag(1)}
              >
                <title>P1 ({x1.toFixed(2)}, {y1.toFixed(2)}) — drag to reshape</title>
              </circle>
              <circle
                cx={toSvgX(x2)}
                cy={toSvgY(y2)}
                r={draggingHandle === 2 ? 7 : 5.5}
                className="curve-handle p2"
                onPointerDown={startHandleDrag(2)}
              >
                <title>P2 ({x2.toFixed(2)}, {y2.toFixed(2)}) — drag to reshape</title>
              </circle>
            </>
          ) : null}

          {/* Endpoints */}
          <circle cx={toSvgX(0)} cy={toSvgY(0)} r="3" fill="var(--s-text-muted)" />
          <circle cx={toSvgX(1)} cy={toSvgY(1)} r="3" fill="var(--s-text-muted)" />

          {/* Animated preview bead */}
          {previewPlaying ? (
            <circle cx={toSvgX(previewPoint.t)} cy={toSvgY(previewPoint.y)} r="4.5" fill="#22c55e" stroke="#ffffff" strokeWidth="1.5" />
          ) : null}
        </svg>

        {/* Live 1D motion preview strip */}
        {previewPlaying ? (
          <div className="curve-motion-strip" aria-hidden="true">
            <span className="curve-motion-dot" style={{ left: `${Math.max(4, Math.min(96, 12 + previewPoint.y * 76))}%` }} />
          </div>
        ) : null}
      </div>

      {/* Mode-specific precision controls */}
      {parsed.mode === "cubic" ? (
        <div className="curve-metrics-row">
          <span className="curve-chip p1">P1 ({x1.toFixed(2)}, {y1.toFixed(2)})</span>
          <span className="curve-chip p2">P2 ({x2.toFixed(2)}, {y2.toFixed(2)})</span>
          {metrics.overshootPercent > 0 ? <span className="curve-badge">+{metrics.overshootPercent}% overshoot</span> : null}
        </div>
      ) : null}

      {parsed.mode === "spring" ? (
        <div className="curve-sliders">
          <label className="curve-slider-row">
            <span>Damping</span>
            <input
              type="range"
              min={0.15}
              max={0.99}
              step={0.01}
              value={parsed.spring.damping}
              onChange={(e) => setLiveSpec(formatSpringEasing(Number(e.target.value), parsed.spring.velocity))}
              onPointerUp={(e) => {
                const next = formatSpringEasing(Number((e.target as HTMLInputElement).value), parsed.spring.velocity);
                setLiveSpec(null);
                onCommit(next);
              }}
            />
            <code>{parsed.spring.damping.toFixed(2)}</code>
          </label>
          <label className="curve-slider-row">
            <span>Velocity</span>
            <input
              type="range"
              min={-5}
              max={8}
              step={0.1}
              value={parsed.spring.velocity}
              onChange={(e) => setLiveSpec(formatSpringEasing(parsed.spring.damping, Number(e.target.value)))}
              onPointerUp={(e) => {
                const next = formatSpringEasing(parsed.spring.damping, Number((e.target as HTMLInputElement).value));
                setLiveSpec(null);
                onCommit(next);
              }}
            />
            <code>{parsed.spring.velocity.toFixed(1)}</code>
          </label>
          <div className="curve-metrics-row">
            <span className="curve-badge">Overshoot: {metrics.overshootPercent}%</span>
            <span className="curve-badge">Settles: ~{metrics.settleSeconds.toFixed(2)}s</span>
          </div>
        </div>
      ) : null}

      {parsed.mode === "springResponse" ? (
        <div className="curve-sliders">
          <label className="curve-slider-row">
            <span>Response (s)</span>
            <input
              type="range"
              min={0.08}
              max={1.2}
              step={0.01}
              value={parsed.springResponse.response}
              onChange={(e) => setLiveSpec(formatSpringResponseEasing(Number(e.target.value), parsed.springResponse.dampingFraction))}
              onPointerUp={(e) => {
                const next = formatSpringResponseEasing(Number((e.target as HTMLInputElement).value), parsed.springResponse.dampingFraction);
                setLiveSpec(null);
                onCommit(next);
              }}
            />
            <code>{parsed.springResponse.response.toFixed(2)}s</code>
          </label>
          <label className="curve-slider-row">
            <span>Damping</span>
            <input
              type="range"
              min={0.15}
              max={1.25}
              step={0.01}
              value={parsed.springResponse.dampingFraction}
              onChange={(e) => setLiveSpec(formatSpringResponseEasing(parsed.springResponse.response, Number(e.target.value)))}
              onPointerUp={(e) => {
                const next = formatSpringResponseEasing(parsed.springResponse.response, Number((e.target as HTMLInputElement).value));
                setLiveSpec(null);
                onCommit(next);
              }}
            />
            <code>{parsed.springResponse.dampingFraction.toFixed(2)}</code>
          </label>
          <div className="curve-metrics-row">
            <span className="curve-badge">Overshoot: {metrics.overshootPercent}%</span>
            <span className="curve-badge">Settles: ~{metrics.settleSeconds.toFixed(2)}s</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Interactive easing selector with direct Bézier/spring graph editing, presets, and raw expression input. */
export function EasingPicker({
  value,
  onCommit,
  segmentSeconds = 0.5,
}: {
  value: string;
  onCommit: (next: string) => void;
  segmentSeconds?: number;
}): ReactElement {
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
      <CurveGraphEditor value={draft ?? normalized} onCommit={onCommit} segmentSeconds={segmentSeconds} compact />
      <div className="easing-preview-card">
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="note" style={{ fontSize: 10 }}>Easing spec</span>
          <input
            value={shown}
            placeholder="linear, easeOut, spring(0.6), springResponse(0.3, 0.72), cubic(…)"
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
            <EasingCurveSvg easing={preset.value} width={34} height={22} segmentSeconds={segmentSeconds} />
            <span>{preset.short}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
