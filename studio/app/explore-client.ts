import {
  checkTheme,
  evaluateScene3DState,
  loadDocument,
  prepareScene3D,
  Scene3DWebRenderer,
  themeColorResolver,
  type Appearance,
} from "../../web/src/index.js";
import type { JsonObject } from "../core/index.js";
import {
  CONFETTI_BURST_RAW,
  createBookTextures,
  DEMO_THEME,
  DEMO_THEME_RAW,
  HARDCOVER_BOOK_RAW,
  HERO_MEDALLION_RAW,
  PRISM_GLASS_MARK_RAW,
  TACTILE_BUTTON_RAW,
} from "../../site/demos.js";
import { extractShareMetadata, renderShareOgSvg, withOgRenderVersion } from "../../tools/bba/og-render.js";
import { AGIMATOR_LOGO_RAW, AGIMATOR_LOGO_THEME_RAW } from "./agimator-logo-doc.js";
import { STUDIO_RAIL_TAB_RAW, STUDIO_RAIL_THEME_RAW } from "./studio-rail-tab-doc.js";
import {
  buildShareUrl,
  encodeSharePayload,
  fetchShortSharePayload,
  HOSTED_ORIGIN,
  HOSTED_STUDIO_URL,
  pruneThemeForDocument,
  type SharePayload,
} from "./share-link.js";

export type ExploreKind = "component" | "scene3d" | "animation";

export interface ExploreFeedItem {
  id: string;
  name: string;
  title: string;
  description: string;
  author: string;
  kind: ExploreKind;
  kindLabel: string;
  sizeLabel: string;
  appearance: Appearance;
  publishedAt: number;
  url: string;
  ogUrl: string;
  previewUrl: string;
  /** True for built-in curated starter showcases. */
  featured?: boolean;
  /** Inline payload when already loaded in memory (featured items or freshly published). */
  payload?: SharePayload;
}

const AUTHOR_STORAGE_KEY = "agimator.explore.author.v1";
const RECENT_STORAGE_KEY = "agimator.explore.recent.v1";

const payloadCache = new Map<string, SharePayload>();
const previewSvgCache = new Map<string, string>();
let recentPublished: ExploreFeedItem[] = readRecentPublished();
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export function subscribeExplore(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function exploreApiOrigin(): string {
  if (typeof window === "undefined") return HOSTED_ORIGIN;
  const host = window.location.hostname;
  if (
    host === "agimator.com" ||
    host.endsWith(".agimator.com") ||
    host.endsWith(".vercel.app")
  ) {
    return window.location.origin;
  }
  return HOSTED_ORIGIN;
}

export function getSavedExploreAuthor(): string {
  try {
    if (typeof localStorage === "undefined") return "";
    return localStorage.getItem(AUTHOR_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveExploreAuthor(author: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    const clean = author.trim();
    if (clean) localStorage.setItem(AUTHOR_STORAGE_KEY, clean);
    else localStorage.removeItem(AUTHOR_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

const KNOWN_SOCIAL_HOSTS = /^(x\.com|twitter\.com|github\.com|bsky\.app|instagram\.com|threads\.net|youtube\.com|linkedin\.com)\//i;

/**
 * Parses an optional creator social handle or profile URL into a clean display label
 * and safe `https://` link (e.g. `@jared` -> X profile, `github.com/Archetapp` -> GitHub).
 */
export function parseExploreAuthor(raw: string): { label: string; href: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { label: "Community", href: null };

  // Bare @handle (e.g. @archetapp) -> X profile link
  const handleMatch = trimmed.match(/^@([a-zA-Z0-9_]{1,30})$/);
  if (handleMatch?.[1]) {
    return { label: `@${handleMatch[1]}`, href: `https://x.com/${handleMatch[1]}` };
  }

  // Explicit https:// URL or bare known social domain (x.com/foo, github.com/foo, etc.)
  const candidateUrl = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : KNOWN_SOCIAL_HOSTS.test(trimmed)
      ? `https://${trimmed}`
      : null;

  if (candidateUrl) {
    try {
      const parsed = new URL(candidateUrl);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        const safeHref = `https://${parsed.host}${parsed.pathname}${parsed.search}`.replace(/\/+$/, "");
        const segments = parsed.pathname.split("/").filter(Boolean);
        const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
        if (segments.length === 1 && (host === "x.com" || host === "twitter.com" || host === "github.com" || host === "instagram.com" || host === "threads.net")) {
          const handle = segments[0]!.replace(/^@/, "");
          return { label: `@${handle}`, href: safeHref };
        }
        return { label: `${host}${segments.length > 0 ? `/${segments[0]}` : ""}`, href: safeHref };
      }
    } catch {
      // Fall through to plain label
    }
  }

  return { label: trimmed, href: null };
}

function readRecentPublished(): ExploreFeedItem[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => x && typeof x === "object" && typeof x.id === "string") as ExploreFeedItem[];
  } catch {
    return [];
  }
}

function persistRecentPublished(items: ExploreFeedItem[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    // Strip heavy inline payloads before saving to localStorage
    const light = items.slice(0, 24).map(({ payload: _p, ...rest }) => rest);
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(light));
  } catch {
    // ignore storage errors
  }
}

function renderScene3DWebGLDataUrl(payload: SharePayload): string | null {
  if (typeof document === "undefined") return null;
  const rawDoc = (payload.doc as unknown as { raw?: Record<string, unknown> } | undefined)?.raw;
  if (!rawDoc || !rawDoc.scene3d) return null;
  try {
    const doc = loadDocument(JSON.stringify(rawDoc));
    if (!doc.scene3d) return null;
    const appearance: Appearance =
      payload.appearance ?? (doc.scene3d.environment === "dramaticDark" ? "dark" : "light");
    const theme = payload.theme ? (checkTheme(payload.theme).theme ?? doc.theme) : doc.theme;
    const primaryResolve = theme ? themeColorResolver(theme, appearance) : undefined;
    const demoResolve = themeColorResolver(DEMO_THEME, appearance);
    const resolveColor = (token: string) => primaryResolve?.(token) ?? demoResolve(token);
    const bookTextures = doc.name === "agimatorFieldGuide" ? createBookTextures() : null;
    const scene = prepareScene3D(doc.scene3d, {}, {
      resolveColor,
      colorSlots: bookTextures ? { clothColor: bookTextures.clothColor } : undefined,
      defaultParams: doc.params,
      theme,
    });
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 400;
    // Acquire context with preserveDrawingBuffer so toDataURL captures the rendered frame reliably
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!gl) return null;
    const renderer = new Scene3DWebRenderer(canvas, scene);
    if (bookTextures) {
      renderer.setSlotColor("clothColor", bookTextures.clothColor);
      renderer.setSlotTexture("frontCover", bookTextures.frontCover);
      renderer.setSlotTexture("spine", bookTextures.spine);
      renderer.setSlotTexture("rightPage", bookTextures.rightPage);
      renderer.setSlotTexture("leftPage", bookTextures.leftPage);
    }
    const stateName = payload.state && scene.states[payload.state] ? payload.state : scene.initialState;
    const pose = evaluateScene3DState(scene, stateName);
    renderer.render(pose, { timeSec: 0.35 });
    const dataUrl = canvas.toDataURL("image/png");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return dataUrl && dataUrl.length > 100 ? dataUrl : null;
  } catch {
    return null;
  }
}

export function renderStagePreviewDataUrl(payload: SharePayload, cacheKey?: string): string | null {
  if (cacheKey && previewSvgCache.has(cacheKey)) {
    return previewSvgCache.get(cacheKey)!;
  }
  const webglThumb = renderScene3DWebGLDataUrl(payload);
  if (webglThumb) {
    if (cacheKey) previewSvgCache.set(cacheKey, webglThumb);
    return webglThumb;
  }
  try {
    const svg = renderShareOgSvg(payload, { stageOnly: true, rasterScale: 0.45 });
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    if (cacheKey) previewSvgCache.set(cacheKey, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

let cachedFeatured: ExploreFeedItem[] | null = null;

/** Built-in curated creations rendered straight from the live `.agim` runtime. */
export function getFeaturedExploreItems(): ExploreFeedItem[] {
  if (cachedFeatured) return cachedFeatured;
  const specs: Array<{
    id: string;
    title: string;
    description: string;
    author: string;
    kind: "component" | "animation";
    name: string;
    raw: JsonObject;
    theme?: JsonObject | null;
    appearance: Appearance;
    state?: string;
    publishedAt: number;
  }> = [
    {
      id: "featured-prism-glass",
      title: "Dispersive Prism Glass Mark",
      description: "Compound SVG extrusion with circular cutout, beveled optical transmission, chromatic rainbow dispersion, and live starfield refraction.",
      author: "Agimator Team",
      kind: "animation",
      name: "prismGlassMark",
      raw: JSON.parse(JSON.stringify(PRISM_GLASS_MARK_RAW)) as JsonObject,
      appearance: "dark",
      publishedAt: Date.UTC(2026, 11, 10),
    },
    {
      id: "featured-tactile-button",
      title: "Tactile 2.5D Button",
      description: "Squircle extruded CTA button with spring depth compression, specular top bevel, and Light/Dark theme tokens.",
      author: "Agimator Team",
      kind: "component",
      name: "tactileButton",
      raw: JSON.parse(JSON.stringify(TACTILE_BUTTON_RAW)) as JsonObject,
      theme: pruneThemeForDocument(TACTILE_BUTTON_RAW as unknown as JsonObject, DEMO_THEME_RAW as unknown as JsonObject),
      appearance: "light",
      publishedAt: Date.UTC(2026, 11, 1),
    },
    {
      id: "featured-field-guide",
      title: "Interactive 3D Hardcover Book",
      description: "Real-time 3D articulated hardcover with cover flip state machine, glossy foil title, and interactive drag orbit.",
      author: "Agimator Team",
      kind: "animation",
      name: "agimatorFieldGuide",
      raw: JSON.parse(JSON.stringify(HARDCOVER_BOOK_RAW)) as JsonObject,
      appearance: "dark",
      publishedAt: Date.UTC(2026, 11, 2),
    },
    {
      id: "featured-medallion",
      title: "Hero 3D Medallion",
      description: "Metallic beveled 3D coin medallion with studio specular rim lighting and celebratory flip timeline.",
      author: "Agimator Team",
      kind: "animation",
      name: "agimatorMedallion",
      raw: JSON.parse(JSON.stringify(HERO_MEDALLION_RAW)) as JsonObject,
      appearance: "dark",
      publishedAt: Date.UTC(2026, 11, 3),
    },
    {
      id: "featured-agimator-logo",
      title: "Agimator Motion Mark",
      description: "Dogfooded Agimator brand mark with multi-layer motion echo trails, idle breathing, and agent thinking modes.",
      author: "Agimator Team",
      kind: "component",
      name: "agimatorLogo",
      raw: JSON.parse(JSON.stringify(AGIMATOR_LOGO_RAW)) as JsonObject,
      theme: JSON.parse(JSON.stringify(AGIMATOR_LOGO_THEME_RAW)) as JsonObject,
      appearance: "light",
      publishedAt: Date.UTC(2026, 11, 4),
    },
    {
      id: "featured-confetti",
      title: "Release Confetti Burst",
      description: "Physics-driven 2D particle emitter celebrating milestones with gravity, air drag, and tumbling ribbons.",
      author: "Agimator Team",
      kind: "animation",
      name: "releaseConfetti",
      raw: JSON.parse(JSON.stringify(CONFETTI_BURST_RAW)) as JsonObject,
      theme: pruneThemeForDocument(CONFETTI_BURST_RAW as unknown as JsonObject, DEMO_THEME_RAW as unknown as JsonObject),
      appearance: "light",
      publishedAt: Date.UTC(2026, 11, 5),
    },
    {
      id: "featured-rail-tab",
      title: "Studio Spring Rail Tab",
      description: "The interactive left-rail tab powering Agimator Studio itself — spring-driven icons with zero snap interruptions.",
      author: "Agimator Team",
      kind: "component",
      name: "studioRailTab",
      raw: JSON.parse(JSON.stringify(STUDIO_RAIL_TAB_RAW)) as JsonObject,
      theme: JSON.parse(JSON.stringify(STUDIO_RAIL_THEME_RAW)) as JsonObject,
      appearance: "light",
      publishedAt: Date.UTC(2026, 11, 6),
    },
  ];

  cachedFeatured = specs.map((spec) => {
    const payload: SharePayload = {
      v: 1,
      doc: { name: spec.name, kind: spec.kind, raw: spec.raw },
      ...(spec.theme ? { theme: spec.theme } : {}),
      appearance: spec.appearance,
      ...(spec.state ? { state: spec.state } : {}),
    };
    payloadCache.set(spec.id, payload);
    const meta = extractShareMetadata(payload);
    return {
      id: spec.id,
      name: spec.name,
      title: spec.title,
      description: spec.description,
      author: spec.author,
      kind: meta.kindKey,
      kindLabel: meta.kindLabel,
      sizeLabel: meta.sizeLabel,
      appearance: spec.appearance,
      publishedAt: spec.publishedAt,
      url: HOSTED_STUDIO_URL,
      ogUrl: "",
      previewUrl: "",
      featured: true,
      payload,
    };
  });
  return cachedFeatured;
}

/** Fetches the live community Explore feed and merges any locally-recent publications. */
export async function fetchExploreFeed(): Promise<{
  community: ExploreFeedItem[];
  featured: ExploreFeedItem[];
  online: boolean;
}> {
  const featured = getFeaturedExploreItems();
  const origin = exploreApiOrigin();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(`${origin}/api/explore`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) {
      return { community: [...recentPublished], featured, online: false };
    }
    const data = (await res.json()) as { items?: ExploreFeedItem[] };
    const remote = Array.isArray(data.items) ? data.items : [];
    const seen = new Set(remote.map((item) => item.id));
    // Keep very recently published items at the top while edge cache catches up
    const freshLocal = recentPublished.filter((item) => !seen.has(item.id));
    const merged = [...freshLocal, ...remote].map((item) => ({
      ...item,
      previewUrl: withOgRenderVersion(
        item.previewUrl || (item.ogUrl ? `${item.ogUrl}&view=stage` : `${origin}/api/og?id=${item.id}&view=stage`),
      ),
      ...(payloadCache.has(item.id) ? { payload: payloadCache.get(item.id) } : {}),
    }));
    return { community: merged, featured, online: true };
  } catch {
    return { community: [...recentPublished], featured, online: false };
  } finally {
    clearTimeout(timer);
  }
}

/** Publishes a `.agim` SharePayload to the public Explore gallery via `/api/explore`. */
export async function publishToExplore(opts: {
  payload: SharePayload;
  title?: string;
  description?: string;
  author?: string;
}): Promise<{ ok: true; entry: ExploreFeedItem; reused: boolean } | { ok: false; error: string }> {
  const origin = exploreApiOrigin();
  const authorClean = (opts.author ?? "").trim();
  if (authorClean) saveExploreAuthor(authorClean);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${origin}/api/explore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        payload: opts.payload,
        title: opts.title?.trim() || undefined,
        description: opts.description?.trim() || undefined,
        author: authorClean || undefined,
      }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      entry?: ExploreFeedItem;
      reused?: boolean;
      error?: string;
    };
    if (!res.ok || !data.entry) {
      return { ok: false, error: data.error || `Couldn't publish to Explore (${res.status})` };
    }
    const entry: ExploreFeedItem = {
      ...data.entry,
      previewUrl: withOgRenderVersion(data.entry.previewUrl || `${origin}/api/og?id=${data.entry.id}&view=stage`),
      payload: opts.payload,
    };
    payloadCache.set(entry.id, opts.payload);
    recentPublished = [entry, ...recentPublished.filter((x) => x.id !== entry.id)].slice(0, 24);
    persistRecentPublished(recentPublished);
    notify();
    return { ok: true, entry, reused: Boolean(data.reused) };
  } catch (error) {
    return {
      ok: false,
      error: (error as Error).name === "AbortError"
        ? "Publishing timed out — check your connection and try again."
        : (error as Error).message || "Couldn't reach Explore server",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves the full `.agim` SharePayload for an Explore item (cached after first load). */
export async function loadExploreItemPayload(item: ExploreFeedItem): Promise<SharePayload> {
  if (item.payload) {
    payloadCache.set(item.id, item.payload);
    return item.payload;
  }
  const cached = payloadCache.get(item.id);
  if (cached) return cached;
  const loaded = await fetchShortSharePayload(item.id, exploreApiOrigin());
  payloadCache.set(item.id, loaded);
  return loaded;
}

/** Builds a copyable share URL for any Explore item (short `/s/<id>` for community, encoded `#share=` for featured). */
export async function resolveExploreShareUrl(item: ExploreFeedItem): Promise<string> {
  if (!item.featured && item.url && item.url.includes("/s/")) {
    return item.url;
  }
  const payload = await loadExploreItemPayload(item);
  const token = await encodeSharePayload(payload);
  return buildShareUrl(token, HOSTED_STUDIO_URL);
}
