import type { IncomingMessage, ServerResponse } from "node:http";
import { decodeSharePayload } from "../studio/app/share-link.js";
import { isBlobStoreConfigured, MAX_SHARE_JSON_BYTES } from "./_share-store.js";
import { loadExploreFeed, publishToExploreStore, type ExploreKind } from "./_explore-store.js";

const SITE_ORIGIN = "https://www.agimator.com";

function allowedCorsOrigin(req: IncomingMessage): string | null {
  const origin = req.headers.origin;
  if (!origin) return null;
  if (origin === "https://agimator.com" || origin === "https://www.agimator.com") return origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  if (/^https:\/\/[a-z0-9-]+-archetapp\.vercel\.app$/.test(origin)) return origin;
  return null;
}

function setCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const origin = allowedCorsOrigin(req);
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res: ServerResponse, status: number, body: unknown, cacheControl = "no-store"): void {
  const text = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cacheControl);
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const preParsed = (req as { body?: unknown }).body;
  if (typeof preParsed === "string") return preParsed;
  if (preParsed && typeof preParsed === "object") return JSON.stringify(preParsed);

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.byteLength;
    if (total > MAX_SHARE_JSON_BYTES + 12_288) {
      throw new Error("Request body exceeds size limit");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const host = typeof req.headers.host === "string" && req.headers.host ? req.headers.host : "agimator.com";
  const proto = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
  const origin = host.endsWith("agimator.com") ? SITE_ORIGIN : `${proto}://${host}`;
  const reqUrl = new URL(req.url ?? "/api/explore", origin);

  if (req.method === "GET") {
    try {
      let items = await loadExploreFeed();
      const kind = reqUrl.searchParams.get("kind")?.trim() as ExploreKind | "" | undefined;
      if (kind === "component" || kind === "scene3d" || kind === "animation") {
        items = items.filter((item) => item.kind === kind);
      }
      const q = reqUrl.searchParams.get("q")?.trim().toLowerCase() ?? "";
      if (q) {
        items = items.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.name.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q) ||
            item.author.toLowerCase().includes(q),
        );
      }
      sendJson(
        res,
        200,
        { items, configured: isBlobStoreConfigured() },
        "public, max-age=0, s-maxage=20, stale-while-revalidate=120",
      );
    } catch (error) {
      sendJson(res, 500, { error: (error as Error).message || "Failed to load Explore feed" });
    }
    return;
  }

  if (req.method === "POST") {
    if (!isBlobStoreConfigured()) {
      sendJson(res, 503, { error: "Explore storage is not configured" });
      return;
    }

    let parsed: unknown;
    try {
      const bodyText = await readBody(req);
      parsed = JSON.parse(bodyText);
    } catch (error) {
      sendJson(res, 400, { error: (error as Error).message || "Invalid JSON body" });
      return;
    }

    try {
      const body = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
      let rawPayload: unknown;
      if ("payload" in body) {
        rawPayload = body.payload;
      } else if (typeof body.token === "string") {
        rawPayload = await decodeSharePayload(body.token);
      } else {
        rawPayload = parsed;
      }

      const { entry, reused } = await publishToExploreStore(rawPayload, {
        title: typeof body.title === "string" ? body.title : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        author: typeof body.author === "string" ? body.author : undefined,
        origin,
      });

      sendJson(res, 200, {
        entry,
        reused,
        id: entry.id,
        url: entry.url,
        ogUrl: entry.ogUrl,
      });
    } catch (error) {
      sendJson(res, 400, { error: (error as Error).message || "Failed to publish to Explore" });
    }
    return;
  }

  sendJson(res, 405, { error: "Method not allowed" });
}
