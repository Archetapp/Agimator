import { checkDocument, checkTheme, type Appearance } from "../../web/src/index.js";
import type { JsonObject, WorkspaceDocument } from "../core/index.js";

export const HOSTED_STUDIO_URL = "https://agimator.com/studio";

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

/** Builds a shareable Studio playground URL embedding the encoded `.agim` token in the URL hash. */
export function buildShareUrl(token: string, baseUrl = HOSTED_STUDIO_URL): string {
  const cleanBase = baseUrl.split("#")[0]!.split("?")[0]!;
  return `${cleanBase}#share=${token}`;
}
