import { checkTheme, parseHexColor, type RGBA, type Theme } from "../../web/src/index.js";

const NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  red: "#ef4444",
  green: "#22c55e",
  blue: "#3b82f6",
  yellow: "#eab308",
  orange: "#f97316",
  purple: "#a855f7",
  pink: "#ec4899",
  cyan: "#06b6d4",
  teal: "#14b8a6",
  indigo: "#6366f1",
  gray: "#6b7280",
  grey: "#6b7280",
  slate: "#64748b",
  silver: "#cbd5e1",
  gold: "#f59e0b",
  navy: "#1e3a8a",
  transparent: "#00000000",
};

/** Parses CSS hex, rgb()/rgba(), or named colors into normalized `[r, g, b, a]` in `0..1`. */
export function parseCssColor(raw: string | undefined | null): RGBA | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s || s === "none" || s === "transparent" || s === "currentcolor") return null;
  if (NAMED_COLORS[s]) {
    if (s === "transparent") return [0, 0, 0, 0];
    return parseHexColor(NAMED_COLORS[s]!);
  }
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      const expanded = `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
      return parseHexColor(expanded);
    }
    if (hex.length === 4) {
      const expanded = `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
      return parseHexColor(expanded);
    }
    if (hex.length === 6 || hex.length === 8) return parseHexColor(s);
    return null;
  }
  const rgbMatch = /^rgba?\(([^)]+)\)$/.exec(s);
  if (rgbMatch) {
    const parts = rgbMatch[1]!.split(/[\s,/]+/).filter(Boolean);
    if (parts.length >= 3) {
      const channel = (v: string) => (v.endsWith("%") ? Number(v.slice(0, -1)) / 100 : Number(v) / 255);
      const r = Math.max(0, Math.min(1, channel(parts[0]!)));
      const g = Math.max(0, Math.min(1, channel(parts[1]!)));
      const b = Math.max(0, Math.min(1, channel(parts[2]!)));
      const a = parts[3] !== undefined ? Math.max(0, Math.min(1, parts[3]!.endsWith("%") ? Number(parts[3]!.slice(0, -1)) / 100 : Number(parts[3]!))) : 1;
      if ([r, g, b, a].every(Number.isFinite)) return [r, g, b, a];
    }
  }
  return null;
}

export function rgbaToHex(rgba: RGBA): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n * 255))).toString(16).padStart(2, "0");
  return `#${c(rgba[0])}${c(rgba[1])}${c(rgba[2])}`;
}

/** Converts an arbitrary string into a valid unique Agimator camelCase identifier. */
export function toCamelIdentifier(raw: string | undefined, fallback: string, used: Set<string>): string {
  const cleaned = (raw ?? "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  let base = cleaned
    .map((part, idx) => (idx === 0 ? part[0]!.toLowerCase() + part.slice(1) : part[0]!.toUpperCase() + part.slice(1)))
    .join("");
  if (!base || !/^[a-z]/.test(base)) base = `${fallback}${base ? base[0]!.toUpperCase() + base.slice(1) : ""}`;
  base = base.replace(/[^A-Za-z0-9]/g, "");
  if (!/^[a-z][A-Za-z0-9]*$/.test(base)) base = fallback;
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let n = 2;
  while (used.has(`${base}${n}`)) n += 1;
  const unique = `${base}${n}`;
  used.add(unique);
  return unique;
}

function colorDistance(a: RGBA, b: RGBA): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
}

export interface TokenMatchOptions {
  /** Parsed Theme or raw theme JSON object. */
  theme?: Theme | Record<string, unknown> | null;
  /** Maximum perceptual RGB distance (0..1) before minting a suggested `imported.*` token (default 0.14). */
  colorThreshold?: number;
  /** Prefix namespace for newly minted color tokens (default `"imported"`). */
  namespace?: string;
}

export interface TokenReport {
  matchedColors: Record<string, string>;
  suggestedColors: Record<string, { light: string; dark: string }>;
  matchedTextStyles: string[];
  matchedRadii: string[];
}

export class TokenMatcher {
  private readonly theme: Theme | null;
  private readonly colorEntries: Array<{ token: string; rgba: RGBA }> = [];
  private readonly threshold: number;
  private readonly namespace: string;
  private readonly mintedByHex = new Map<string, string>();
  private readonly matchedColors: Record<string, string> = {};
  private readonly suggestedColors: Record<string, { light: string; dark: string }> = {};
  private readonly matchedTextStyles = new Set<string>();
  private readonly matchedRadii = new Set<string>();
  private mintCounter = 0;

  constructor(options: TokenMatchOptions = {}) {
    this.threshold = options.colorThreshold ?? 0.14;
    this.namespace = (options.namespace ?? "imported").replace(/[^a-zA-Z0-9]/g, "") || "imported";
    if (!options.theme) {
      this.theme = null;
    } else if ("appearances" in options.theme && "colors" in options.theme && options.theme.colors instanceof Map) {
      this.theme = options.theme as Theme;
    } else {
      this.theme = checkTheme(options.theme).theme ?? null;
    }

    if (this.theme) {
      for (const [token, map] of Object.entries(this.theme.colors)) {
        const light = map.light ?? Object.values(map)[0];
        const parsed = typeof light === "string" ? parseHexColor(light) : Array.isArray(light) ? (light as RGBA) : null;
        if (parsed) this.colorEntries.push({ token, rgba: parsed });
      }
    }
  }

  /** Matches an RGBA color to a `token:...` color reference (preserving alpha when < 1). */
  matchColor(rgba: RGBA, hint = "color"): string {
    const hex = rgbaToHex(rgba);
    let bestToken: string | null = null;
    let bestDist = Infinity;

    for (const entry of this.colorEntries) {
      const d = colorDistance(rgba, entry.rgba);
      if (d < bestDist) {
        bestDist = d;
        bestToken = entry.token;
      }
    }

    let tokenPath: string;
    if (bestToken && bestDist <= this.threshold) {
      tokenPath = bestToken;
      this.matchedColors[hex] = `token:${tokenPath}`;
    } else if (this.mintedByHex.has(hex)) {
      tokenPath = this.mintedByHex.get(hex)!;
    } else if (bestToken && this.colorEntries.length > 0 && this.threshold >= 1) {
      tokenPath = bestToken;
      this.matchedColors[hex] = `token:${tokenPath}`;
    } else {
      this.mintCounter += 1;
      const slug = hint.replace(/[^A-Za-z0-9]+/g, "").replace(/^[^a-zA-Z]+/, "");
      const key = slug ? `${slug[0]!.toLowerCase()}${slug.slice(1)}${this.mintCounter > 1 ? this.mintCounter : ""}` : `color${this.mintCounter}`;
      tokenPath = `${this.namespace}.${key}`;
      this.mintedByHex.set(hex, tokenPath);
      this.suggestedColors[tokenPath] = { light: hex, dark: hex };
    }

    const alpha = Math.round(rgba[3] * 100) / 100;
    if (alpha < 0.995) {
      return `token:${tokenPath} alpha(${alpha})`;
    }
    return `token:${tokenPath}`;
  }

  /** Matches font size & weight to the closest theme text style token. */
  matchTextStyle(size = 15, weight = 500): string {
    if (this.theme?.textStyles) {
      let best: string | null = null;
      let bestScore = Infinity;
      for (const [name, style] of Object.entries(this.theme.textStyles)) {
        const sizeDiff = Math.abs(style.size - size);
        const weightDiff = Math.abs((style.weight ?? 400) - weight) / 150;
        const score = sizeDiff + weightDiff;
        if (score < bestScore) {
          bestScore = score;
          best = name;
        }
      }
      if (best) {
        this.matchedTextStyles.add(`token:${best}`);
        return `token:${best}`;
      }
    }
    return size >= 20 ? "token:type.title" : weight >= 650 ? "token:type.button" : "token:type.body";
  }

  /** Matches a corner radius against theme `radii` tokens when within 1pt, otherwise returns the number. */
  matchRadius(radius: number): number | string {
    const rounded = Math.round(radius * 100) / 100;
    if (this.theme?.radii && rounded > 0) {
      for (const [name, entry] of Object.entries(this.theme.radii)) {
        if (Math.abs(entry.value - rounded) <= 1) {
          this.matchedRadii.add(`token:${name}`);
          return `token:${name}`;
        }
      }
    }
    return rounded;
  }

  report(): TokenReport {
    return {
      matchedColors: { ...this.matchedColors },
      suggestedColors: { ...this.suggestedColors },
      matchedTextStyles: [...this.matchedTextStyles].sort(),
      matchedRadii: [...this.matchedRadii].sort(),
    };
  }
}
