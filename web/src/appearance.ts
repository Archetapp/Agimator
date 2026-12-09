import type { Appearance } from "./theme.js";

let setting: Appearance | "system" = "system";
const listeners = new Set<() => void>();
let systemQuery: MediaQueryList | null = null;

function systemAppearance(): Appearance {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
  systemQuery ??= window.matchMedia("(prefers-color-scheme: dark)");
  return systemQuery.matches ? "dark" : "light";
}

/** Sets the one appearance every component and animation uses: `light`, `dark`, or follow the system (the default). */
export function setAppearance(appearance: Appearance | "system"): void {
  if (appearance === setting) return;
  setting = appearance;
  for (const listener of listeners) listener();
}

/** The appearance in effect now. */
export function currentAppearance(): Appearance {
  return setting === "system" ? systemAppearance() : setting;
}

/** Calls `listener` whenever the appearance in effect changes. Returns a function that stops it. */
export function onAppearanceChange(listener: () => void): () => void {
  listeners.add(listener);
  systemAppearance();
  const onSystem = () => {
    if (setting === "system") listener();
  };
  systemQuery?.addEventListener?.("change", onSystem);
  return () => {
    listeners.delete(listener);
    systemQuery?.removeEventListener?.("change", onSystem);
  };
}
