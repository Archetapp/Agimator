import type { ChatAttachment } from "./store.js";

export const MAX_ATTACHMENTS = 4;
const MAX_DIMENSION = 1600;
const MAX_DATA_URL_BYTES = 4_500_000;
const SUPPORTED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const IMAGE_EXT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  avif: "image/avif",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
  heic: "image/heic",
};

function inferImageMime(file: File): string {
  if (file.type.startsWith("image/")) {
    return file.type === "image/jpg" ? "image/jpeg" : file.type;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXT_MIME[ext] ?? "";
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

function downscaleIfNeeded(dataUrl: string, mimeType: string): Promise<{ dataUrl: string; mimeType: string }> {
  if (typeof Image === "undefined" || typeof document === "undefined") {
    return Promise.resolve({ dataUrl, mimeType });
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { naturalWidth: w, naturalHeight: h } = img;
      const needsReencode = !SUPPORTED_MIME_TYPES.has(mimeType);
      if (!w || !h || (!needsReencode && Math.max(w, h) <= MAX_DIMENSION && dataUrl.length <= 1_600_000)) {
        resolve({ dataUrl, mimeType });
        return;
      }
      const scale = Math.min(1, MAX_DIMENSION / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * scale));
      const ch = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement("canvas");
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve({ dataUrl, mimeType });
        return;
      }
      ctx.drawImage(img, 0, 0, cw, ch);
      const outMime = (mimeType === "image/png" || needsReencode) && dataUrl.length <= 1_800_000 ? "image/png" : "image/jpeg";
      const outUrl = canvas.toDataURL(outMime, 0.88);
      resolve({ dataUrl: outUrl, mimeType: outMime });
    };
    img.onerror = () => resolve({ dataUrl, mimeType });
    img.src = dataUrl;
  });
}

/** Reads image files from clipboard paste, drag-drop, or file input into compact ChatAttachment payloads. */
export async function readImageFiles(
  files: Iterable<File>,
  existingCount = 0,
): Promise<{ attachments: ChatAttachment[]; skipped: number }> {
  const remaining = Math.max(0, MAX_ATTACHMENTS - existingCount);
  const out: ChatAttachment[] = [];
  let skipped = 0;

  for (const file of files) {
    const inferredMime = inferImageMime(file);
    if (!inferredMime) {
      skipped += 1;
      continue;
    }
    if (out.length >= remaining) {
      skipped += 1;
      continue;
    }
    try {
      const rawUrl = await readFileAsDataUrl(file);
      const { dataUrl, mimeType } = await downscaleIfNeeded(rawUrl, inferredMime);
      if (!SUPPORTED_MIME_TYPES.has(mimeType) || dataUrl.length > MAX_DATA_URL_BYTES) {
        skipped += 1;
        continue;
      }
      out.push({
        id: `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        name: file.name || `reference-${out.length + 1}.${mimeType.split("/")[1] ?? "png"}`,
        mimeType,
        dataUrl,
      });
    } catch {
      skipped += 1;
    }
  }
  return { attachments: out, skipped };
}

/** Extracts image File instances from a clipboard DataTransfer (returns empty array if pasting plain text). */
export function imageFilesFromClipboard(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  const files: File[] = [];
  for (const item of Array.from(clipboardData.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (files.length === 0 && clipboardData.files?.length) {
    for (const file of Array.from(clipboardData.files)) {
      if (file.type.startsWith("image/")) files.push(file);
    }
  }
  return files;
}
