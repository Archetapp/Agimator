import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";
import { decodeSharePayload, type SharePayload } from "../studio/app/share-link.js";
import { renderDefaultOgSvg, renderShareOgSvg } from "../tools/bba/og-render.js";
import { loadSharePayloadById, SHARE_ID_RE } from "./_share-store.js";

const MAX_TOKEN_LENGTH = 32_000;

const FONT_FILENAMES = [
  "Inter-Regular.ttf",
  "Inter-SemiBold.ttf",
  "Inter-Bold.ttf",
  "JetBrainsMono-Medium.ttf",
];

let cachedFontFiles: string[] | null = null;

function resolveFontFiles(): string[] {
  if (cachedFontFiles) return cachedFontFiles;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "fonts"),
    path.join(process.cwd(), "api", "fonts"),
  ];
  const dir = candidates.find((d) => existsSync(path.join(d, FONT_FILENAMES[0]!)));
  cachedFontFiles = dir ? FONT_FILENAMES.map((name) => path.join(dir, name)).filter((p) => existsSync(p)) : [];
  return cachedFontFiles;
}

export function rasterizeOgSvg(svg: string, width = 1200): Uint8Array {
  const fontFiles = resolveFontFiles();
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: {
      fontFiles,
      loadSystemFonts: fontFiles.length === 0,
      defaultFontFamily: "Inter",
      sansSerifFamily: "Inter",
      monospaceFamily: "JetBrains Mono",
    },
  });
  return resvg.render().asPng();
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "https://agimator.com");
  const id = url.searchParams.get("id")?.trim() ?? "";
  const token = url.searchParams.get("share")?.trim() ?? "";
  const format = url.searchParams.get("format");
  const stageOnly = url.searchParams.get("view") === "stage";

  let payload: SharePayload | null = null;
  if (id && SHARE_ID_RE.test(id)) {
    try {
      payload = await loadSharePayloadById(id);
    } catch {
      payload = null;
    }
  } else if (token && token.length <= MAX_TOKEN_LENGTH) {
    try {
      payload = await decodeSharePayload(token);
    } catch {
      payload = null;
    }
  }

  let svg: string;
  let hasValidShare = false;
  if (payload) {
    try {
      svg = renderShareOgSvg(payload, {
        deflate: deflateSync,
        stageOnly,
        ...(stageOnly ? { rasterScale: 0.75 } : {}),
      });
      hasValidShare = true;
    } catch {
      svg = renderDefaultOgSvg();
    }
  } else {
    svg = renderDefaultOgSvg();
  }

  const cacheControl = hasValidShare
    ? "public, max-age=31536000, s-maxage=31536000, immutable"
    : "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";

  if (format === "svg") {
    res.statusCode = 200;
    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
    res.setHeader("Cache-Control", cacheControl);
    res.end(req.method === "HEAD" ? undefined : svg);
    return;
  }

  const png = rasterizeOgSvg(svg, stageOnly ? 840 : 1200);
  res.statusCode = 200;
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Content-Length", String(png.byteLength));
  res.setHeader("Cache-Control", cacheControl);
  res.end(req.method === "HEAD" ? undefined : Buffer.from(png));
}
