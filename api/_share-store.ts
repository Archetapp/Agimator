import { createHash } from "node:crypto";
import { BlobAccessError, get, head, put } from "@vercel/blob";
import { checkDocument, checkTheme } from "../web/src/index.js";
import type { SharePayload } from "../studio/app/share-link.js";

export const SHARE_ID_RE = /^[a-zA-Z0-9_-]{6,24}$/;
export const MAX_SHARE_JSON_BYTES = 180_000;

let detectedAccess: "public" | "private" =
  process.env.BLOB_ACCESS === "private" ? "private" : "public";

export function isBlobStoreConfigured(): boolean {
  return Boolean(
    process.env.BLOB_READ_WRITE_TOKEN ||
    process.env.BLOB_STORE_ID ||
    process.env.VERCEL_OIDC_TOKEN,
  );
}

export function validateSharePayload(raw: unknown): SharePayload {
  if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 1) {
    throw new Error("Unsupported share payload version");
  }
  const obj = raw as SharePayload;
  if (
    !obj.doc ||
    typeof obj.doc.name !== "string" ||
    (obj.doc.kind !== "component" && obj.doc.kind !== "animation") ||
    !obj.doc.raw ||
    typeof obj.doc.raw !== "object"
  ) {
    throw new Error("Share payload is missing a valid .agim document");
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

/** Deterministic 10-char URL-safe content hash ID (60 bits of entropy). */
export function computeShareId(serializedJson: string): string {
  return createHash("sha256")
    .update(serializedJson)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "")
    .slice(0, 10);
}

function sharePathname(id: string): string {
  return `shares/${id}.json`;
}

async function readStreamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    if (total > MAX_SHARE_JSON_BYTES * 2) {
      await reader.cancel();
      throw new Error("Stored share payload exceeds size limit");
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(out);
}

/**
 * Validates and stores a SharePayload in Vercel Blob under a deterministic content-hash ID.
 * Reuses existing blobs for identical payloads to avoid redundant writes.
 */
export async function saveSharePayload(rawPayload: unknown): Promise<{ id: string; reused: boolean }> {
  const payload = validateSharePayload(rawPayload);
  const serialized = JSON.stringify(payload);
  const byteLen = Buffer.byteLength(serialized, "utf8");
  if (byteLen > MAX_SHARE_JSON_BYTES) {
    throw new Error(`Shared document is too large (${Math.round(byteLen / 1024)} KB, max ${Math.round(MAX_SHARE_JSON_BYTES / 1024)} KB)`);
  }

  const id = computeShareId(serialized);
  const pathname = sharePathname(id);

  // Fast deduplication check (1 Simple Op instead of an Advanced Op if already stored)
  try {
    const existing = await head(pathname);
    if (existing && existing.size === byteLen) {
      return { id, reused: true };
    }
  } catch {
    // Not found yet (or private store head) — proceed to put
  }

  const doPut = (access: "public" | "private") =>
    put(pathname, serialized, {
      access,
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json; charset=utf-8",
      cacheControlMaxAge: 31536000,
    });

  try {
    await doPut(detectedAccess);
  } catch (error) {
    if (error instanceof BlobAccessError) {
      const alt = detectedAccess === "public" ? "private" : "public";
      await doPut(alt);
      detectedAccess = alt;
    } else {
      throw error;
    }
  }

  return { id, reused: false };
}

/**
 * Loads and validates a stored SharePayload from Vercel Blob by short ID.
 * Returns null if the ID is invalid, not found, or Blob storage is not configured.
 */
export async function loadSharePayloadById(id: string): Promise<SharePayload | null> {
  if (!SHARE_ID_RE.test(id) || !isBlobStoreConfigured()) return null;
  const pathname = sharePathname(id);

  const tryGet = async (access: "public" | "private") => {
    const res = await get(pathname, { access, useCache: true });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const text = await readStreamText(res.stream);
    return validateSharePayload(JSON.parse(text));
  };

  try {
    return await tryGet(detectedAccess);
  } catch (error) {
    if (error instanceof BlobAccessError) {
      const alt = detectedAccess === "public" ? "private" : "public";
      try {
        const res = await tryGet(alt);
        detectedAccess = alt;
        return res;
      } catch {
        return null;
      }
    }
    return null;
  }
}
