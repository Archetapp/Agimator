import { useEffect, useRef, type ReactElement } from "react";
import { DomComponent, themeColorResolver } from "../../web/src/index.js";
import { AGIMATOR_LOGO_DOC, AGIMATOR_LOGO_THEME } from "./agimator-logo-doc.js";

export type AgimatorLogoMode = "idle" | "thinking" | "playhead" | "flow";

export interface AgimatorLogoProps {
  /** Rendered pixel width and height. Defaults to 28. */
  size?: number;
  /** Visual finish: Studio blue-to-violet gradient or monochrome dark ink. */
  variant?: "gradient" | "ink";
  /** Continuous timeline driven by app state (e.g. Agent Dock thinking or bridge connecting). */
  mode?: AgimatorLogoMode;
  /** Play the Echo Cascade `intro` timeline on mount. Defaults to true. */
  intro?: boolean;
  /** Enable hover `snap` timeline and Tactile Stack press state. Defaults to true. */
  interactive?: boolean;
  /** Mark inner element decorative (useful when nested inside a parent `<a href>`). */
  decorative?: boolean;
  /** Optional extra CSS class on the outer wrapper. */
  className?: string;
  /** Accessible title / tooltip. */
  title?: string;
}

/**
 * Dogfooded Agimator "Motion Echo" brand mark.
 * Mounted directly through Agimator's own `DomComponent` runtime using `agimatorLogo.agim`:
 * - Mount: plays `intro` (Echo Cascade)
 * - Hover: plays `snap` (Spring Snap)
 * - Press / Release: native `pressed` state (Tactile Stack) with `springResponse` release
 * - Busy modes: loops `thinking` (Agent Dock), `playhead` (connecting/rendering), or `flow`
 */
export function AgimatorLogo({
  size = 28,
  variant = "gradient",
  mode = "idle",
  intro = true,
  interactive = true,
  decorative = false,
  className,
  title,
}: AgimatorLogoProps): ReactElement {
  const hostRef = useRef<HTMLSpanElement>(null);
  const compRef = useRef<DomComponent | null>(null);
  const modeRef = useRef<AgimatorLogoMode>(mode);
  modeRef.current = mode;

  // Mount the Agimator DomComponent once and clean up on unmount
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const comp = new DomComponent(AGIMATOR_LOGO_DOC, {
      props: { size, variant },
      theme: AGIMATOR_LOGO_THEME,
      resolveColor: themeColorResolver(AGIMATOR_LOGO_THEME, "light"),
    });
    if (decorative || !interactive) {
      comp.element.tabIndex = -1;
      comp.element.setAttribute("aria-hidden", "true");
    }
    if (!interactive) {
      comp.element.style.pointerEvents = "none";
    }
    comp.mount(host);
    compRef.current = comp;

    if (modeRef.current !== "idle") {
      comp.play(modeRef.current);
    } else if (intro) {
      comp.play("intro");
    }

    return () => {
      comp.destroy();
      compRef.current = null;
    };
  }, [decorative, interactive, intro]);

  // Keep props synced without remounting
  useEffect(() => {
    compRef.current?.setProps({ size, variant });
  }, [size, variant]);

  // Sync continuous app-state timeline (`thinking` | `playhead` | `flow` | `idle`)
  const mountedModeRef = useRef(false);
  useEffect(() => {
    const comp = compRef.current;
    if (!comp) return;
    if (!mountedModeRef.current) {
      mountedModeRef.current = true;
      return;
    }
    if (mode === "idle") {
      comp.stop();
    } else {
      comp.play(mode);
    }
  }, [mode]);

  const handleMouseEnter = () => {
    if (!interactive || modeRef.current !== "idle") return;
    const comp = compRef.current;
    if (!comp || comp.state === "pressed") return;
    comp.play("snap");
  };

  return (
    <span
      ref={hostRef}
      className={className ? `agimator-logo ${className}` : "agimator-logo"}
      title={title}
      onMouseEnter={handleMouseEnter}
      style={{
        display: "inline-block",
        width: size,
        height: size,
        flexShrink: 0,
        lineHeight: 0,
        cursor: interactive ? "pointer" : undefined,
      }}
    />
  );
}
