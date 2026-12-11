import { BlobAccessError, get, put } from "@vercel/blob";
import type { Appearance } from "../web/src/index.js";
import { extractShareMetadata, withOgRenderVersion } from "../tools/bba/og-render.js";
import {
  isBlobStoreConfigured,
  saveSharePayload,
  SHARE_ID_RE,
  validateSharePayload,
} from "./_share-store.js";

export type ExploreKind = "component" | "scene3d" | "animation";

export interface ExploreEntry {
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
}

export interface ExploreFeed {
  v: 1;
  items: ExploreEntry[];
}

export interface PublishExploreOptions {
  title?: string;
  description?: string;
  author?: string;
  origin?: string;
  now?: number;
}

const EXPLORE_INDEX_PATH = "explore/index.json";
const MAX_EXPLORE_ITEMS = 250;
const MAX_INDEX_BYTES = 1_500_000;
const DEFAULT_ORIGIN = "https://www.agimator.com";

let detectedAccess: "public" | "private" =
  process.env.BLOB_ACCESS === "private" ? "private" : "public";

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function sanitizeExploreMetadata(input: {
  title?: unknown;
  description?: unknown;
  author?: unknown;
}): { title: string; description: string; author: string } {
  return {
    title: cleanText(input.title, 64),
    description: cleanText(input.description, 220),
    author: cleanText(input.author, 80),
  };
}

export function buildExploreEntry(
  id: string,
  rawPayload: unknown,
  opts: PublishExploreOptions = {},
): ExploreEntry {
  const payload = validateSharePayload(rawPayload);
  const meta = extractShareMetadata(payload);
  const sanitized = sanitizeExploreMetadata(opts);
  const origin = (opts.origin || DEFAULT_ORIGIN).replace(/\/$/, "");
  return {
    id,
    name: payload.doc.name,
    title: sanitized.title || meta.title,
    description: sanitized.description || meta.subtitle,
    author: sanitized.author || "Community",
    kind: meta.kindKey,
    kindLabel: meta.kindLabel,
    sizeLabel: meta.sizeLabel,
    appearance: meta.appearance,
    publishedAt: typeof opts.now === "number" && Number.isFinite(opts.now) ? opts.now : Date.now(),
    url: `${origin}/s/${id}`,
    ogUrl: `${origin}/api/og?id=${id}`,
    previewUrl: `${origin}/api/og?id=${id}&view=stage`,
  };
}

export function mergeExploreEntries(existing: ExploreEntry[], next: ExploreEntry, limit = MAX_EXPLORE_ITEMS): ExploreEntry[] {
  const deduped = existing.filter((item) => item && typeof item.id === "string" && SHARE_ID_RE.test(item.id) && item.id !== next.id);
  return [next, ...deduped].slice(0, limit);
}

function isValidEntry(raw: unknown): raw is ExploreEntry {
  if (!raw || typeof raw !== "object") return false;
  const e = raw as Record<string, unknown>;
  return (
    typeof e.id === "string" &&
    SHARE_ID_RE.test(e.id) &&
    typeof e.name === "string" &&
    typeof e.title === "string" &&
    typeof e.description === "string" &&
    typeof e.author === "string" &&
    (e.kind === "component" || e.kind === "scene3d" || e.kind === "animation") &&
    typeof e.kindLabel === "string" &&
    typeof e.sizeLabel === "string" &&
    (e.appearance === "light" || e.appearance === "dark") &&
    typeof e.publishedAt === "number" &&
    typeof e.url === "string" &&
    typeof e.ogUrl === "string"
  );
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
    if (total > MAX_INDEX_BYTES) {
      await reader.cancel();
      throw new Error("Explore index exceeds size limit");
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

async function putBlobJson(pathname: string, value: unknown, cacheControlMaxAge: number): Promise<void> {
  const serialized = JSON.stringify(value);
  const doPut = (access: "public" | "private") =>
    put(pathname, serialized, {
      access,
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json; charset=utf-8",
      cacheControlMaxAge,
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
}

async function getBlobJson(pathname: string, useCache: boolean): Promise<unknown | null> {
  const tryGet = async (access: "public" | "private") => {
    const res = await get(pathname, { access, useCache });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const text = await readStreamText(res.stream);
    return JSON.parse(text);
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

/** Loads the published community Explore feed from Vercel Blob. */
export async function loadExploreFeed(opts?: { bypassCache?: boolean }): Promise<ExploreEntry[]> {
  if (!isBlobStoreConfigured()) return [];
  const raw = await getBlobJson(EXPLORE_INDEX_PATH, !opts?.bypassCache);
  if (!raw || typeof raw !== "object") return [];
  const items = (raw as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items
    .filter(isValidEntry)
    .map((entry) => ({
      ...entry,
      previewUrl: withOgRenderVersion(entry.previewUrl || `${entry.ogUrl}&view=stage`),
    }));
}

/**
 * Validates and publishes a `.agim` creation to the public Explore gallery.
 * Stores the underlying share payload under `shares/<id>.json` (minting a short link),
 * saves an individual item record under `explore/items/<id>.json`, and prepends to `explore/index.json`.
 */
export async function publishToExploreStore(
  rawPayload: unknown,
  opts: PublishExploreOptions = {},
): Promise<{ entry: ExploreEntry; reused: boolean }> {
  const { id, reused } = await saveSharePayload(rawPayload);
  const entry = buildExploreEntry(id, rawPayload, opts);

  const existing = await loadExploreFeed({ bypassCache: true });
  const nextItems = mergeExploreEntries(existing, entry);
  const feed: ExploreFeed = { v: 1, items: nextItems };

  await Promise.all([
    putBlobJson(`explore/items/${id}.json`, entry, 31536000),
    putBlobJson(EXPLORE_INDEX_PATH, feed, 30),
  ]);

  return { entry, reused };
}
