import { useEffect, useRef, type ReactElement } from "react";
import { DomComponent, themeColorResolver, type Appearance } from "../../web/src/index.js";
import { STUDIO_RAIL_THEME } from "./studio-rail-tab-doc.js";
import { STUDIO_UTILITY_TAB_DOCS, type StudioUtilityKind } from "./studio-utility-tabs-doc.js";

export interface StudioUtilityTabProps {
  kind: StudioUtilityKind;
  label: string;
  selected?: boolean;
  appearance: Appearance;
  title?: string;
  ariaLabel?: string;
  onSelect: () => void;
}

/**
 * Dogfooded Studio bottom-rail utility button (`Docs`, `Keys`, `Roadmap`, `Support`).
 * Mounted directly through Agimator's own `DomComponent` runtime using its dedicated
 * `.agim` component (`studioDocsTab.agim`, `studioKeysTab.agim`, `studioRoadmapTab.agim`, `studioSupportTab.agim`).
 * All hover, press, selection transitions, looping hover timelines, and tap triggers are
 * driven declaratively by each component's `.agim` definition.
 */
export function StudioUtilityTab({
  kind,
  label,
  selected = false,
  appearance,
  title,
  ariaLabel,
  onSelect,
}: StudioUtilityTabProps): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const compRef = useRef<DomComponent | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const doc = STUDIO_UTILITY_TAB_DOCS[kind];
    const comp = new DomComponent(doc, {
      props: { label, selected },
      theme: STUDIO_RAIL_THEME,
      resolveColor: themeColorResolver(STUDIO_RAIL_THEME, appearance),
    });
    comp.element.style.cursor = "pointer";
    comp.element.style.borderRadius = "8px";
    if (ariaLabel) comp.element.setAttribute("aria-label", ariaLabel);
    if (selected) comp.element.setAttribute("aria-pressed", "true");
    comp.on("tap", () => onSelectRef.current());
    comp.mount(host);
    compRef.current = comp;

    return () => {
      comp.destroy();
      compRef.current = null;
    };
  }, [kind]);

  useEffect(() => {
    const comp = compRef.current;
    if (!comp) return;
    comp.setProps({ label, selected });
    if (ariaLabel) comp.element.setAttribute("aria-label", ariaLabel);
    if (selected) {
      comp.element.setAttribute("aria-pressed", "true");
    } else {
      comp.element.removeAttribute("aria-pressed");
    }
  }, [label, selected, ariaLabel]);

  useEffect(() => {
    compRef.current?.setColorResolver(themeColorResolver(STUDIO_RAIL_THEME, appearance));
  }, [appearance]);

  return (
    <div
      ref={hostRef}
      className="rail-tab-host"
      title={title}
      style={{ width: 64, lineHeight: 0 }}
    />
  );
}
