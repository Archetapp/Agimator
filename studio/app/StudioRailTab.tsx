import { useEffect, useRef, type ReactElement } from "react";
import { DomComponent, themeColorResolver, type Appearance } from "../../web/src/index.js";
import { STUDIO_RAIL_TAB_DOC, STUDIO_RAIL_THEME } from "./studio-rail-tab-doc.js";

export type RailTabIcon = "components" | "animations" | "theme" | "explore";

export interface StudioRailTabProps {
  icon: RailTabIcon;
  label: string;
  selected: boolean;
  appearance: Appearance;
  /** When true on the `animations` icon, loops the subtle Motion Echo `playing` pulse. */
  playing?: boolean;
  title?: string;
  onSelect: () => void;
}

/**
 * Dogfooded Studio left-rail navigation tab (`Components`, `Animations`, `Theme`).
 * Mounted directly through Agimator's own `DomComponent` runtime using `studioRailTab.agim`.
 * All hover, press, and selection transitions are driven purely by the component's settled
 * spring state machine so interruptions glide smoothly with zero snaps.
 */
export function StudioRailTab({
  icon,
  label,
  selected,
  appearance,
  playing = false,
  title,
  onSelect,
}: StudioRailTabProps): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const compRef = useRef<DomComponent | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // Mount DomComponent once per tab
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const comp = new DomComponent(STUDIO_RAIL_TAB_DOC, {
      props: { icon, label, selected },
      theme: STUDIO_RAIL_THEME,
      resolveColor: themeColorResolver(STUDIO_RAIL_THEME, appearance),
    });
    comp.element.style.cursor = "pointer";
    comp.element.style.borderRadius = "8px";
    if (selected) comp.element.setAttribute("aria-current", "page");
    comp.on("tap", () => onSelectRef.current());
    comp.mount(host);
    compRef.current = comp;

    return () => {
      comp.destroy();
      compRef.current = null;
    };
  }, [icon]);

  // Sync props so DomComponent's own spring state machine eases smoothly to/from selected
  useEffect(() => {
    const comp = compRef.current;
    if (!comp) return;
    comp.setProps({ icon, label, selected });
    if (selected) {
      comp.element.setAttribute("aria-current", "page");
    } else {
      comp.element.removeAttribute("aria-current");
    }
  }, [icon, label, selected]);

  // Sync Light/Dark appearance cleanly
  useEffect(() => {
    compRef.current?.setColorResolver(themeColorResolver(STUDIO_RAIL_THEME, appearance));
  }, [appearance]);

  // Loop subtle Motion Echo playback pulse on Animations tab while playing
  useEffect(() => {
    const comp = compRef.current;
    if (!comp || icon !== "animations") return;
    if (playing) {
      comp.play("playing");
    } else {
      comp.stop();
    }
  }, [icon, playing]);

  return (
    <div
      ref={hostRef}
      className="rail-tab-host"
      title={title}
      style={{ width: 64, lineHeight: 0 }}
    />
  );
}
