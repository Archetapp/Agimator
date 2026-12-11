import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { decodeSharePayload, type SharePayload } from "../studio/app/share-link.js";
import { extractShareMetadata, withOgRenderVersion } from "../tools/bba/og-render.js";
import { loadSharePayloadById, SHARE_ID_RE } from "./_share-store.js";

const MAX_TOKEN_LENGTH = 32_000;
const SITE_ORIGIN = "https://www.agimator.com";

let cachedTemplate: string | null = null;

function loadStudioTemplate(): string {
  if (cachedTemplate) return cachedTemplate;
  const candidates = [
    path.join(process.cwd(), "api", "_studio-template.html"),
    path.join(process.cwd(), "site", "dist", "studio", "index.html"),
    path.join(process.cwd(), "site", "studio", "index.html"),
  ];
  for (const file of candidates) {
    if (existsSync(file)) {
      cachedTemplate = readFileSync(file, "utf8");
      return cachedTemplate;
    }
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Agimator Studio</title></head><body><div id="root"></div><script type="module" src="/studio/build/main.js"></script></body></html>`;
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildMetaTags(opts: {
  title: string;
  description: string;
  url: string;
  imageUrl: string;
  imageAlt: string;
}): string {
  const t = escapeAttr(opts.title);
  const d = escapeAttr(opts.description);
  const u = escapeAttr(opts.url);
  const img = escapeAttr(opts.imageUrl);
  const alt = escapeAttr(opts.imageAlt);
  return [
    `<meta name="description" content="${d}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Agimator Studio" />`,
    `<meta property="og:url" content="${u}" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:image" content="${img}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${alt}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    `<meta name="twitter:image" content="${img}" />`,
  ].join("\n    ");
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function injectHeadMetadata(
  html: string,
  title: string,
  metaTags: string,
  bootstrapPayload?: SharePayload | null,
): string {
  let out = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeAttr(title)}</title>`);
  // Remove static default OG/Twitter tags if present before injecting fresh ones
  out = out.replace(/<!--\s*og:start\s*-->[\s\S]*?<!--\s*og:end\s*-->/i, "");
  const bootstrapScript = bootstrapPayload
    ? `\n    <script>window.__AGIMATOR_SHARE__=${safeInlineJson(bootstrapPayload)};</script>`
    : "";
  return out.replace("</head>", `    ${metaTags}${bootstrapScript}\n  </head>`);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const host = typeof req.headers.host === "string" && req.headers.host ? req.headers.host : "agimator.com";
  const proto = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
  const origin = host.endsWith("agimator.com") ? SITE_ORIGIN : `${proto}://${host}`;

  const reqUrl = new URL(req.url ?? "/studio", origin);
  const id = reqUrl.searchParams.get("id")?.trim() ?? "";
  const token = reqUrl.searchParams.get("share")?.trim() ?? "";
  const requestedArea = reqUrl.searchParams.get("area")?.trim() ?? "";

  let title = "Agimator Studio — Browser 2D, 2.5D & 3D Editor";
  let description = "Inspect, play, and edit declarative .agim components, animations, and 3D scenes right in the browser.";
  let pageUrl = `${origin}/studio`;
  let imageUrl = `${origin}/api/og`;
  let imageAlt = "Agimator Studio";
  let isShared = false;
  let bootstrapPayload: SharePayload | null = null;

  if (requestedArea === "explore" && !id && !token) {
    title = "Explore — Agimator Studio";
    description = "Browse, test live, and remix interactive 2D, 2.5D & 3D .agim creations shared by the Agimator community.";
    pageUrl = `${origin}/explore`;
    imageAlt = "Agimator Explore — Community Creations";
  }

  if (id && SHARE_ID_RE.test(id)) {
    try {
      const payload = await loadSharePayloadById(id);
      if (payload) {
        const meta = extractShareMetadata(payload);
        title = `${meta.title} — Agimator Studio`;
        description = meta.description;
        pageUrl = `${origin}/s/${id}`;
        imageUrl = withOgRenderVersion(`${origin}/api/og?id=${id}`);
        imageAlt = `${meta.title} (${meta.kindLabel.toLowerCase()}, ${meta.sizeLabel})`;
        isShared = true;
        bootstrapPayload = payload;
      }
    } catch {
      // Fall back to default Studio metadata
    }
  } else if (token && token.length <= MAX_TOKEN_LENGTH) {
    try {
      const payload = await decodeSharePayload(token);
      const meta = extractShareMetadata(payload);
      title = `${meta.title} — Agimator Studio`;
      description = meta.description;
      const encoded = encodeURIComponent(token);
      pageUrl = `${origin}/studio?share=${encoded}`;
      imageUrl = withOgRenderVersion(`${origin}/api/og?share=${encoded}`);
      imageAlt = `${meta.title} (${meta.kindLabel.toLowerCase()}, ${meta.sizeLabel})`;
      isShared = true;
    } catch {
      // Fall back to default Studio metadata when share token is invalid
    }
  }

  const template = loadStudioTemplate();
  const html = injectHeadMetadata(
    template,
    title,
    buildMetaTags({ title, description, url: pageUrl, imageUrl, imageAlt }),
    bootstrapPayload,
  );

  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Cache-Control",
    isShared
      ? "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400"
      : "public, max-age=0, must-revalidate",
  );
  res.end(req.method === "HEAD" ? undefined : html);
}
