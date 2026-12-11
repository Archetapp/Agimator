// Renders theme material tokens on a sample shape for the Theme ▸ Materials gallery and inspector. Each preview is a
// real `scene3d` document whose one material is `{ "use": "token:<material>" }`, drawn by the web runtime, so what
// Studio shows is exactly what the runtimes resolve.
import {
  checkDocument,
  evaluateScene3DState,
  prepareScene3D,
  Scene3DWebRenderer,
  themeColorResolver,
  themeMaterial,
  type Appearance,
  type Theme,
} from "../../web/src/index.js";
import { MATERIAL_PREVIEW_BACKDROP_SLOT as BACKDROP_SLOT, materialPreviewDocument, type MaterialPreviewShape } from "../core/material-preview.js";

export { MATERIAL_PREVIEW_BACKDROP_SLOT, MATERIAL_PREVIEW_SHAPES, materialPreviewDocument, type MaterialPreviewShape } from "../core/material-preview.js";

/** The stage behind every preview, as CSS, matching the texture transmissive materials refract. */
export function materialPreviewBackdropCss(appearance: Appearance): string {
  const [a, b] = appearance === "dark" ? ["#1d2029", "#262a35"] : ["#eef0f5", "#dfe3ec"];
  return `repeating-linear-gradient(135deg, ${a} 0 10px, ${b} 10px 20px)`;
}

let sharedCanvas: HTMLCanvasElement | null = null;
let backdropCanvas: { appearance: Appearance; canvas: HTMLCanvasElement } | null = null;
const cache = new Map<string, string>();

/** The striped stage transmissive materials refract, as a texture for the backdrop slot. */
export function materialPreviewBackdrop(appearance: Appearance): HTMLCanvasElement {
  if (backdropCanvas?.appearance === appearance) return backdropCanvas.canvas;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const [a, b] = appearance === "dark" ? ["#1d2029", "#262a35"] : ["#eef0f5", "#dfe3ec"];
  ctx.fillStyle = a;
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = b;
  ctx.lineWidth = 18;
  for (let x = -512; x < 1024; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 512, 512);
    ctx.stroke();
  }
  backdropCanvas = { appearance, canvas };
  return canvas;
}

/** What a preview depends on: the token's flattened fields and the theme colors they name, for one appearance. */
function previewKey(theme: Theme, token: string, shape: MaterialPreviewShape, appearance: Appearance, size: number): string | null {
  const flat = themeMaterial(theme, token);
  if (!flat) return null;
  const colors: Record<string, unknown> = {};
  for (const value of Object.values(flat)) {
    if (typeof value === "string" && value.startsWith("token:")) {
      const name = value.slice(6).split(/\s+/)[0]!;
      colors[name] = theme.colors[name]?.[appearance];
    }
  }
  return JSON.stringify([token, shape, appearance, size, flat, colors]);
}

/**
 * A PNG data URL of theme material `token` on `shape`, or null when WebGL is unavailable or the token is unknown.
 * Results are cached by everything the image depends on, so editing a material re-renders only its own preview.
 */
export function renderMaterialPreview(theme: Theme, token: string, shape: MaterialPreviewShape, appearance: Appearance, size = 240): string | null {
  const key = previewKey(theme, token, shape, appearance, size);
  if (!key) return null;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const { doc } = checkDocument(materialPreviewDocument(token, shape, appearance));
    if (!doc?.scene3d) return null;
    const scene = prepareScene3D(doc.scene3d, {}, { theme, resolveColor: themeColorResolver(theme, appearance) });
    sharedCanvas ??= document.createElement("canvas");
    const canvas = sharedCanvas;
    canvas.width = canvas.height = size;
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!gl) return null;
    const renderer = new Scene3DWebRenderer(canvas, scene);
    try {
      renderer.setSlotTexture(BACKDROP_SLOT, materialPreviewBackdrop(appearance));
      renderer.render(evaluateScene3DState(scene, scene.initialState), { timeSec: 0.35 });
      const url = canvas.toDataURL("image/png");
      if (url.length < 100) return null;
      if (cache.size > 400) cache.clear();
      cache.set(key, url);
      return url;
    } finally {
      renderer.dispose();
    }
  } catch {
    return null;
  }
}
