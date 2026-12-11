import { parseColorRef } from "./component-color.js";
import { EasingError, parseEasing } from "./easing.js";
import { checkThemeMaterials, flattenThemeMaterial, type ThemeMaterialToken } from "./material.js";
import type { ColorResolver, Issue, RGBA } from "./types.js";

/** A light or dark rendering of the theme. */
export type Appearance = "light" | "dark";

/** A platform a font family is named for. */
export type FontPlatform = "ios" | "android" | "web";

/** A text style as the theme writes it. See `spec/bundle.md` §1. */
export interface ThemeTextStyle {
  font: string;
  size: number;
  weight: number;
  lineHeight: number;
  scalesWith?: string;
  /** Extra space after each character, in points (CSS `letter-spacing`, UIKit `kern`). */
  tracking?: number;
  doc?: string;
}

/** A color token with Light and Dark hex values and an optional doc note. */
export interface ThemeColorToken {
  light: string;
  dark: string;
  doc?: string;
}

/** A global numeric design token (corner radius, spacing, border width, etc.). */
export interface ThemeScalarToken {
  value: number;
  doc?: string;
}

/** A global elevation / shadow preset token. */
export interface ThemeShadowToken {
  color: string;
  opacity: number;
  radius: number;
  offsetX: number;
  offsetY: number;
  doc?: string;
}

/** A global motion / transition preset token. */
export interface ThemeMotionToken {
  /** Duration in seconds (e.g. 0.18). */
  duration: number;
  /** Easing specification (e.g. "easeOut", "spring(0.8)", "cubic(0.2,0,0,1)"). */
  easing: string;
  doc?: string;
}

/** The app's design system: colors, fonts, text styles, and optional global scales (radii, spacing, shadows, motion). */
export interface Theme {
  name: string;
  doc?: string;
  appearances: Appearance[];
  fonts: Record<string, Record<FontPlatform, string>>;
  textStyles: Record<string, ThemeTextStyle>;
  colors: Record<string, ThemeColorToken>;
  radii?: Record<string, ThemeScalarToken>;
  spacing?: Record<string, ThemeScalarToken>;
  shadows?: Record<string, ThemeShadowToken>;
  motion?: Record<string, ThemeMotionToken>;
  /** 3D surface presets `scene3d` materials start from with `"use": "token:material.<path>"`. See `spec/bundle.md` §1. */
  materials?: Record<string, ThemeMaterialToken>;
}

export type { ThemeMaterialToken } from "./material.js";

const HEX = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const TOKEN_PATH = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;

/** `#rrggbb` or `#rrggbbaa` as straight-alpha sRGB, 0 to 1. */
export function parseHexColor(hex: string): RGBA {
  const value = hex.slice(1);
  const channel = (index: number) => parseInt(value.slice(index * 2, index * 2 + 2), 16) / 255;
  return [channel(0), channel(1), channel(2), value.length === 8 ? channel(3) : 1];
}

/** Checks a parsed theme file and returns it with every problem found. */
export function checkTheme(json: unknown): { theme?: Theme; issues: Issue[] } {
  const issues: Issue[] = [];
  const fail = (path: string, message: string): void => {
    issues.push({ path, message });
  };
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isObject(json)) return { issues: [{ path: "", message: "A theme must be a JSON object" }] };
  if (json.bbaTheme !== 0) fail("bbaTheme", "This runtime reads theme version 0");
  if (typeof json.name !== "string") fail("name", "Needs a name");
  const appearances = Array.isArray(json.appearances) ? (json.appearances as unknown[]) : [];
  if (appearances.length === 0 || !appearances.every((value) => value === "light" || value === "dark")) fail("appearances", 'Needs "light" and/or "dark"');
  const fonts = isObject(json.fonts) ? json.fonts : {};
  for (const [name, font] of Object.entries(fonts)) {
    if (!isObject(font) || !["ios", "android", "web"].every((platform) => typeof font[platform] === "string")) {
      fail(`fonts.${name}`, "Needs an ios, android and web family");
    }
  }
  const textStyles = isObject(json.textStyles) ? json.textStyles : {};
  for (const [name, style] of Object.entries(textStyles)) {
    const path = `textStyles.${name}`;
    if (!TOKEN_PATH.test(name)) fail(path, `"${name}" is not a token path`);
    if (!isObject(style)) {
      fail(path, "Must be an object");
      continue;
    }
    if (typeof style.font !== "string" || !(style.font in fonts)) fail(`${path}.font`, `No font named ${JSON.stringify(style.font)}`);
    for (const field of ["size", "weight", "lineHeight"]) if (typeof style[field] !== "number") fail(`${path}.${field}`, "Needs a number");
    if (style.tracking !== undefined && typeof style.tracking !== "number") fail(`${path}.tracking`, "Must be a number");
  }
  const colors = isObject(json.colors) ? json.colors : {};
  if (Object.keys(colors).length === 0) fail("colors", "Needs at least one color");
  for (const [name, color] of Object.entries(colors)) {
    const path = `colors.${name}`;
    if (!TOKEN_PATH.test(name)) fail(path, `"${name}" is not a token path`);
    if (!isObject(color)) {
      fail(path, "Must be an object of appearances");
      continue;
    }
    for (const appearance of appearances) {
      if (typeof color[appearance as string] !== "string" || !HEX.test(color[appearance as string] as string)) {
        fail(`${path}.${appearance}`, "Needs a #rrggbb or #rrggbbaa color");
      }
    }
  }

  for (const group of ["radii", "spacing"] as const) {
    if (json[group] === undefined) continue;
    if (!isObject(json[group])) {
      fail(group, "Must be an object of tokens");
      continue;
    }
    for (const [name, entry] of Object.entries(json[group] as Record<string, unknown>)) {
      const path = `${group}.${name}`;
      if (!TOKEN_PATH.test(name)) fail(path, `"${name}" is not a token path`);
      if (!isObject(entry) || typeof entry.value !== "number" || !Number.isFinite(entry.value)) {
        fail(path, "Needs a numeric value");
      }
    }
  }

  if (json.shadows !== undefined) {
    if (!isObject(json.shadows)) {
      fail("shadows", "Must be an object of shadow tokens");
    } else {
      for (const [name, entry] of Object.entries(json.shadows)) {
        const path = `shadows.${name}`;
        if (!TOKEN_PATH.test(name)) fail(path, `"${name}" is not a token path`);
        if (!isObject(entry)) {
          fail(path, "Must be an object");
          continue;
        }
        if (typeof entry.color !== "string" || (!HEX.test(entry.color) && !parseColorRef(entry.color))) fail(`${path}.color`, "Needs a hex or token: color");
        for (const field of ["opacity", "radius", "offsetX", "offsetY"]) {
          if (typeof entry[field] !== "number") fail(`${path}.${field}`, "Needs a number");
        }
      }
    }
  }

  if (json.motion !== undefined) {
    if (!isObject(json.motion)) {
      fail("motion", "Must be an object of motion presets");
    } else {
      for (const [name, entry] of Object.entries(json.motion)) {
        const path = `motion.${name}`;
        if (!TOKEN_PATH.test(name)) fail(path, `"${name}" is not a token path`);
        if (!isObject(entry)) {
          fail(path, "Must be an object");
          continue;
        }
        if (typeof entry.duration !== "number" || entry.duration < 0) fail(`${path}.duration`, "Needs a non-negative number in seconds");
        if (typeof entry.easing !== "string") {
          fail(`${path}.easing`, "Needs an easing string");
        } else {
          try {
            parseEasing(entry.easing);
          } catch (error) {
            fail(`${path}.easing`, error instanceof EasingError ? error.message : String(error));
          }
        }
      }
    }
  }

  if (json.materials !== undefined) checkThemeMaterials(json.materials, colors, issues);

  return issues.length > 0
    ? { issues }
    : {
        theme: {
          ...(json as unknown as Theme),
          fonts: fonts as Theme["fonts"],
          textStyles: textStyles as Theme["textStyles"],
          colors: colors as Theme["colors"],
        },
        issues,
      };
}

/** The color for `token` (without `token:`) in `appearance`, or undefined when the theme has none. */
export function themeColor(theme: Theme, token: string, appearance: Appearance): RGBA | undefined {
  const color = theme.colors?.[token];
  const hex = color?.[appearance] ?? color?.[theme.appearances[0]!];
  return hex ? parseHexColor(hex) : undefined;
}

/** A color resolver for `appearance`. An unknown token resolves to clear. */
export function themeColorResolver(theme: Theme, appearance: Appearance): ColorResolver {
  return (token) => themeColor(theme, token, appearance) ?? [0, 0, 0, 0];
}

/** A text style with its font family for one platform, or undefined for an unknown token. */
export function themeTextStyle(
  theme: Theme,
  token: string,
  platform: FontPlatform,
): { family: string; size: number; weight: number; lineHeight: number; scalesWith?: string; tracking?: number } | undefined {
  const style = theme.textStyles?.[token];
  if (!style) return undefined;
  const family = theme.fonts?.[style.font]?.[platform] ?? "";
  return { family, size: style.size, weight: style.weight, lineHeight: style.lineHeight, ...(style.scalesWith ? { scalesWith: style.scalesWith } : {}), ...(style.tracking ? { tracking: style.tracking } : {}) };
}

/** A corner radius token's numeric value (without `token:`), or undefined. */
export function themeRadius(theme: Theme | undefined, token: string): number | undefined {
  return theme?.radii?.[token]?.value;
}

/** A spacing token's numeric value (without `token:`), or undefined. */
export function themeSpacing(theme: Theme | undefined, token: string): number | undefined {
  return theme?.spacing?.[token]?.value;
}

/** A scalar token's numeric value from `radii` or `spacing` (without `token:`), or undefined. */
export function themeScalar(theme: Theme | undefined, token: string): number | undefined {
  return theme?.radii?.[token]?.value ?? theme?.spacing?.[token]?.value;
}

/** A shadow preset token (without `token:`), or undefined. */
export function themeShadow(theme: Theme | undefined, token: string): ThemeShadowToken | undefined {
  return theme?.shadows?.[token];
}

/** A motion preset token (without `token:`), or undefined. */
export function themeMotion(theme: Theme | undefined, token: string): ThemeMotionToken | undefined {
  return theme?.motion?.[token];
}

/** A material token's fields with its `use` chain applied (without `token:`), or undefined. */
export function themeMaterial(theme: Theme | undefined, token: string): Omit<ThemeMaterialToken, "use" | "doc"> | undefined {
  return flattenThemeMaterial(theme?.materials, token);
}
