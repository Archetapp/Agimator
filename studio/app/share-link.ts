import { checkDocument, checkTheme, type Appearance } from "../../web/src/index.js";
import type { JsonObject, WorkspaceDocument } from "../core/index.js";

export const HOSTED_ORIGIN = "https://www.agimator.com";
export const HOSTED_STUDIO_URL = `${HOSTED_ORIGIN}/studio`;
export const SHARE_ID_PATTERN = /^[a-zA-Z0-9_-]{6,24}$/;

export interface SharePayload {
  v: 1;
  doc: WorkspaceDocument;
  theme?: JsonObject | null;
  appearance?: Appearance;
  state?: string | null;
  timeline?: string | null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(padded, "base64"));
  }
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function runTransformStream(
  stream: CompressionStream | DecompressionStream,
  data: Uint8Array,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // Drain readable concurrently with writing to avoid backpressure deadlock on payloads >16KB.
  const writePromise = (async () => {
    try {
      await writer.write(new Uint8Array(data));
      await writer.close();
    } catch (error) {
      await writer.abort(error).catch(() => {});
      throw error;
    }
  })();
  const readPromise = (async () => {
    const chunks: Uint8Array[] = [];
    const reader = stream.readable.getReader();
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  })();
  const [, out] = await Promise.all([writePromise, readPromise]);
  return out;
}

async function compressDeflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  return runTransformStream(new CompressionStream("deflate-raw"), data);
}

async function decompressDeflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser does not support DecompressionStream for compressed share links");
  }
  return runTransformStream(new DecompressionStream("deflate-raw"), data);
}

/**
 * Encodes a `.agim` document (component, animation, or 3D scene) and optional theme/view state
 * into a compact URL-safe token using deflate-raw compression (`z.<b64url>`).
 */
export async function encodeSharePayload(payload: SharePayload): Promise<string> {
  const json = JSON.stringify(payload);
  const rawBytes = new TextEncoder().encode(json);
  try {
    const compressed = await compressDeflateRaw(rawBytes);
    if (compressed && compressed.byteLength < rawBytes.byteLength) {
      return `z.${bytesToBase64Url(compressed)}`;
    }
  } catch {
    // Fall back to uncompressed base64url
  }
  return `u.${bytesToBase64Url(rawBytes)}`;
}

/**
 * Decodes and validates a share token (`z.<b64url>` or `u.<b64url>`) back into a `SharePayload`.
 * Throws if the payload is corrupted or fails Agimator document validation.
 */
export async function decodeSharePayload(token: string): Promise<SharePayload> {
  const trimmed = token.trim();
  let bytes: Uint8Array;
  if (trimmed.startsWith("z.")) {
    bytes = await decompressDeflateRaw(base64UrlToBytes(trimmed.slice(2)));
  } else if (trimmed.startsWith("u.")) {
    bytes = base64UrlToBytes(trimmed.slice(2));
  } else {
    throw new Error("Unrecognized share link encoding");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("Shared link contains invalid JSON");
  }

  if (!parsed || typeof parsed !== "object" || (parsed as { v?: unknown }).v !== 1) {
    throw new Error("Unsupported share link version");
  }
  const obj = parsed as SharePayload;
  if (!obj.doc || typeof obj.doc.name !== "string" || (obj.doc.kind !== "component" && obj.doc.kind !== "animation") || !obj.doc.raw || typeof obj.doc.raw !== "object") {
    throw new Error("Shared link is missing a valid .agim document");
  }

  const docCheck = checkDocument(obj.doc.raw);
  if (docCheck.issues.length > 0) {
    throw new Error(`Shared document "${obj.doc.name}" failed validation: ${docCheck.issues[0]!.message}`);
  }

  if (obj.theme) {
    const themeCheck = checkTheme(obj.theme);
    if (themeCheck.issues.length > 0) {
      throw new Error(`Shared theme failed validation: ${themeCheck.issues[0]!.message}`);
    }
  }

  return obj;
}

/** Extracts a short share ID from `/s/<id>` or `?id=<id>`. */
export function extractShareId(locationLike: { pathname?: string; search?: string }): string | null {
  const pathname = locationLike.pathname ?? "";
  const pathMatch = pathname.match(/^\/s\/([a-zA-Z0-9_-]{6,24})\/?$/);
  if (pathMatch?.[1]) return pathMatch[1];
  const search = locationLike.search ?? "";
  if (search) {
    const id = new URLSearchParams(search).get("id")?.trim() ?? "";
    if (SHARE_ID_PATTERN.test(id)) return id;
  }
  return null;
}

/** Validates an untrusted object as a SharePayload. */
export function assertValidSharePayload(parsed: unknown): SharePayload {
  if (!parsed || typeof parsed !== "object" || (parsed as { v?: unknown }).v !== 1) {
    throw new Error("Unsupported share link version");
  }
  const obj = parsed as SharePayload;
  if (!obj.doc || typeof obj.doc.name !== "string" || (obj.doc.kind !== "component" && obj.doc.kind !== "animation") || !obj.doc.raw || typeof obj.doc.raw !== "object") {
    throw new Error("Shared link is missing a valid .agim document");
  }
  const docCheck = checkDocument(obj.doc.raw);
  if (docCheck.issues.length > 0) {
    throw new Error(`Shared document "${obj.doc.name}" failed validation: ${docCheck.issues[0]!.message}`);
  }
  if (obj.theme) {
    const themeCheck = checkTheme(obj.theme);
    if (themeCheck.issues.length > 0) {
      throw new Error(`Shared theme failed validation: ${themeCheck.issues[0]!.message}`);
    }
  }
  return obj;
}

/**
 * Mints a short hosted share URL (`https://agimator.com/s/<id>`) via `/api/share`.
 * Returns `null` if the endpoint is unreachable or Blob storage is not configured so
 * callers can transparently fall back to inline `?share=` / `#share=` URLs.
 */
export async function createShortShareUrl(
  payload: SharePayload,
  apiOrigin = HOSTED_ORIGIN,
): Promise<{ id: string; url: string } | null> {
  if (typeof fetch !== "function") return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${apiOrigin.replace(/\/$/, "")}/api/share`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { id?: unknown; url?: unknown };
    if (typeof data.id === "string" && typeof data.url === "string" && SHARE_ID_PATTERN.test(data.id)) {
      return { id: data.id, url: data.url };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Loads a stored short-link SharePayload from server bootstrap or `/api/share?id=...`. */
export async function fetchShortSharePayload(id: string, apiOrigin = ""): Promise<SharePayload> {
  if (typeof window !== "undefined") {
    const preloaded = (window as unknown as { __AGIMATOR_SHARE__?: unknown }).__AGIMATOR_SHARE__;
    if (preloaded) {
      return assertValidSharePayload(preloaded);
    }
  }
  const base = apiOrigin ? apiOrigin.replace(/\/$/, "") : "";
  const res = await fetch(`${base}/api/share?id=${encodeURIComponent(id)}`);
  if (!res.ok) {
    throw new Error(res.status === 404 ? "This shared link was not found" : `Couldn't load shared link (${res.status})`);
  }
  return assertValidSharePayload(await res.json());
}

/** Extracts the `share` token from either `#share=...` (preferred) or `?share=...`. */
export function extractShareToken(locationLike: { hash?: string; search?: string }): string | null {
  const hash = (locationLike.hash ?? "").replace(/^#/, "");
  if (hash) {
    const hashParams = new URLSearchParams(hash);
    const fromHash = hashParams.get("share");
    if (fromHash) return fromHash;
    if (hash.startsWith("share=")) return decodeURIComponent(hash.slice("share=".length));
  }
  const search = locationLike.search ?? "";
  if (search) {
    const queryParams = new URLSearchParams(search);
    const fromQuery = queryParams.get("share");
    if (fromQuery) return fromQuery;
  }
  return null;
}

/**
 * Trims a workspace theme down to only the tokens referenced by `docRaw`
 * (keeping canvas backdrop tokens if any component tokens are used).
 * Returns `null` when the document references no theme tokens (e.g. standalone 3D scenes).
 */
export function pruneThemeForDocument(docRaw: JsonObject, themeRaw: JsonObject | null | undefined): JsonObject | null {
  if (!themeRaw || typeof themeRaw !== "object") return null;
  const serialized = JSON.stringify(docRaw);
  const refs = new Set<string>();
  const tokenRe = /token:([a-zA-Z0-9._-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(serialized)) !== null) {
    refs.add(m[1]!);
  }
  if (refs.size === 0) return null;

  // Materials a scene uses bring their `use` bases and the theme colors they name.
  const themeMaterials = themeRaw.materials && typeof themeRaw.materials === "object" && !Array.isArray(themeRaw.materials)
    ? (themeRaw.materials as Record<string, unknown>)
    : {};
  const pendingMaterials = [...refs].filter((ref) => ref in themeMaterials);
  while (pendingMaterials.length > 0) {
    const entry = themeMaterials[pendingMaterials.pop()!];
    const text = JSON.stringify(entry ?? {});
    let mm: RegExpExecArray | null;
    const re = /token:([a-zA-Z0-9._-]+)/g;
    while ((mm = re.exec(text)) !== null) {
      if (refs.has(mm[1]!)) continue;
      refs.add(mm[1]!);
      if (mm[1]! in themeMaterials) pendingMaterials.push(mm[1]!);
    }
  }

  const pickRecord = (section: unknown, extraKeys: string[] = []): Record<string, unknown> | undefined => {
    if (!section || typeof section !== "object" || Array.isArray(section)) return undefined;
    const rec = section as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (refs.has(k) || extraKeys.includes(k)) out[k] = v;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const colors = pickRecord(themeRaw.colors, ["surface.page", "shared.surfaces.page", "shared.text.slate"]);
  const textStyles = pickRecord(themeRaw.textStyles);
  const radii = pickRecord(themeRaw.radii);
  const spacing = pickRecord(themeRaw.spacing);
  const shadows = pickRecord(themeRaw.shadows);
  const motion = pickRecord(themeRaw.motion);
  const materials = pickRecord(themeRaw.materials);

  const neededFonts = new Set<string>();
  if (textStyles) {
    for (const style of Object.values(textStyles)) {
      if (style && typeof style === "object" && typeof (style as { font?: unknown }).font === "string") {
        neededFonts.add((style as { font: string }).font);
      }
    }
  }
  const fonts = pickRecord(themeRaw.fonts, [...neededFonts]);

  if (!colors && !textStyles && !radii && !spacing && !shadows && !motion && !materials && !fonts) return null;

  const pruned: JsonObject = {
    name: typeof themeRaw.name === "string" ? themeRaw.name : "shared",
    bbaTheme: typeof themeRaw.bbaTheme === "number" ? themeRaw.bbaTheme : 0,
    appearances: Array.isArray(themeRaw.appearances) ? (themeRaw.appearances as JsonObject["appearances"]) : ["light", "dark"],
    colors: (colors ?? {}) as JsonObject,
    fonts: (fonts ?? {}) as JsonObject,
    textStyles: (textStyles ?? {}) as JsonObject,
    ...(radii ? { radii: radii as JsonObject } : {}),
    ...(spacing ? { spacing: spacing as JsonObject } : {}),
    ...(shadows ? { shadows: shadows as JsonObject } : {}),
    ...(motion ? { motion: motion as JsonObject } : {}),
    ...(materials ? { materials: materials as JsonObject } : {}),
  };

  const checked = checkTheme(pruned);
  return checked.issues.length === 0 ? pruned : themeRaw;
}

/** Maximum token length placed in `?share=` so social crawlers receive it for dynamic OG thumbnails. */
export const MAX_QUERY_SHARE_TOKEN = 6000;

/**
 * Builds a shareable Studio playground URL embedding the encoded `.agim` token.
 * Uses `?share=<token>` for normal payloads so social unfurlers (iMessage, Slack, X, Discord)
 * receive the payload and render a live thumbnail of the shared object, falling back to `#share=`
 * for unusually large payloads.
 */
export function buildShareUrl(token: string, baseUrl = HOSTED_STUDIO_URL): string {
  const cleanBase = baseUrl.split("#")[0]!.split("?")[0]!;
  return token.length <= MAX_QUERY_SHARE_TOKEN
    ? `${cleanBase}?share=${token}`
    : `${cleanBase}#share=${token}`;
}
