import type { IncomingMessage, ServerResponse } from "node:http";
import { decodeSharePayload } from "../studio/app/share-link.js";
import {
  isBlobStoreConfigured,
  loadSharePayloadById,
  MAX_SHARE_JSON_BYTES,
  saveSharePayload,
  SHARE_ID_RE,
} from "./_share-store.js";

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
  // Vercel Node runtime may pre-parse req.body on some configurations
  const preParsed = (req as { body?: unknown }).body;
  if (typeof preParsed === "string") return preParsed;
  if (preParsed && typeof preParsed === "object") return JSON.stringify(preParsed);

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.byteLength;
    if (total > MAX_SHARE_JSON_BYTES + 8192) {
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
  const reqUrl = new URL(req.url ?? "/api/share", origin);

  if (req.method === "GET") {
    const id = reqUrl.searchParams.get("id")?.trim() ?? "";
    if (!SHARE_ID_RE.test(id)) {
      sendJson(res, 400, { error: "Invalid share id" });
      return;
    }
    const payload = await loadSharePayloadById(id);
    if (!payload) {
      sendJson(res, 404, { error: "Shared document not found" });
      return;
    }
    sendJson(res, 200, payload, "public, max-age=31536000, s-maxage=31536000, immutable");
    return;
  }

  if (req.method === "POST") {
    if (!isBlobStoreConfigured()) {
      sendJson(res, 503, { error: "Short share link storage is not configured" });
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
      let rawPayload: unknown;
      if (parsed && typeof parsed === "object" && "payload" in parsed) {
        rawPayload = (parsed as { payload: unknown }).payload;
      } else if (parsed && typeof parsed === "object" && typeof (parsed as { token?: unknown }).token === "string") {
        rawPayload = await decodeSharePayload((parsed as { token: string }).token);
      } else {
        rawPayload = parsed;
      }

      const { id, reused } = await saveSharePayload(rawPayload);
      sendJson(res, 200, {
        id,
        reused,
        url: `${origin}/s/${id}`,
        ogUrl: `${origin}/api/og?id=${id}`,
      });
    } catch (error) {
      sendJson(res, 400, { error: (error as Error).message || "Failed to save share link" });
    }
    return;
  }

  sendJson(res, 405, { error: "Method not allowed" });
}
