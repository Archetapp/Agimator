import { useEffect, useRef, type ReactElement } from "react";
import { DomComponent, themeColorResolver, type Appearance } from "../../web/src/index.js";
import { STUDIO_RAIL_TAB_DOC, STUDIO_RAIL_THEME } from "./studio-rail-tab-doc.js";
import type { Area } from "./store.js";

export interface StudioRailTabProps {
  icon: Area;
  label: string;
  selected: boolean;
  appearance: Appearance;
  /** When true on the `animations` tab, loops the subtle Motion Echo `playing` pulse. */
  playing?: boolean;
  title?: string;
  onSelect: () => void;
}

function selectionTimelineFor(icon: Area): string {
  if (icon === "animations") return "selectAnimations";
  if (icon === "theme") return "selectTheme";
  return "selectComponents";
}

/**
 * Dogfooded Studio left-rail navigation tab (`Components`, `Animations`, `Theme`).
 * Mounted directly through Agimator's own `DomComponent` runtime using `studioRailTab.agim`.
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
  const prevSelectedRef = useRef(selected);
  const prevAppearanceRef = useRef(appearance);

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

  // Sync props + play bespoke selection timeline when becoming selected
  useEffect(() => {
    const comp = compRef.current;
    if (!comp) return;
    comp.setProps({ icon, label, selected });
    if (selected) {
      comp.element.setAttribute("aria-current", "page");
    } else {
      comp.element.removeAttribute("aria-current");
    }

    if (selected && !prevSelectedRef.current) {
      comp.play(selectionTimelineFor(icon));
    }
    prevSelectedRef.current = selected;
  }, [icon, label, selected]);

  // Sync Light/Dark appearance cleanly + spin Theme icon on appearance flip
  useEffect(() => {
    const comp = compRef.current;
    if (!comp) return;
    comp.setColorResolver(themeColorResolver(STUDIO_RAIL_THEME, appearance));
    if (icon === "theme" && prevAppearanceRef.current !== appearance) {
      comp.play("selectTheme");
    }
    prevAppearanceRef.current = appearance;
  }, [appearance, icon]);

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
