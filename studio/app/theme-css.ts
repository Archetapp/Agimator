import { themeColor, themeTextStyle, type Appearance, type RGBA, type TextStyle, type Theme } from "../../web/src/index.js";

/** CSS for a 0–1 RGBA color. */
export function cssColor([r, g, b, a]: RGBA): string {
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`;
}

/**
 * Puts every theme color on the page as a CSS variable (`shared.text.primary`
 * becomes `--shared-text-primary`) for one appearance, so the editor's own
 * chrome uses the same tokens as the app.
 */
export function applyThemeVariables(theme: Theme, appearance: Appearance): void {
  const root = document.documentElement;
  for (const token of Object.keys(theme.colors)) {
    const color = themeColor(theme, token, appearance);
    if (color) root.style.setProperty(`--${token.replace(/\./g, "-")}`, cssColor(color));
  }
  root.dataset.appearance = appearance;
}

/** A text style token as the DOM runtime takes it. */
export function webTextStyle(theme: Theme, token: string): TextStyle {
  const style = themeTextStyle(theme, token, "web");
  return style
    ? { fontFamily: style.family, fontSize: style.size, fontWeight: style.weight, lineHeight: style.lineHeight, ...(style.tracking ? { letterSpacing: style.tracking } : {}) }
    : { fontFamily: "system-ui, sans-serif", fontSize: 15, fontWeight: 400, lineHeight: 20 };
}
