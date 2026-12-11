// Dependency-free PNG I/O and a perceptual image difference for the Scene3D render goldens
// (fixtures/scene3d/goldens). Each image is composited over black and over white (so alpha differences count),
// lightly blurred (sigma ≈ 1 px, roughly the eye's contrast sensitivity at normal viewing distance, so sub-pixel
// edge placement between rasterizers does not dominate), converted to CIELAB, and compared with CIE76 ΔE.
// ΔE ≈ 2.3 is a just-noticeable difference; the report gives the mean, the 99th percentile and the share of
// pixels above ΔE 10 ("clearly different"), taking the worse of the two backgrounds for each.
import { deflateSync, inflateSync } from "node:zlib";

export interface RGBAImage {
  width: number;
  height: number;
  /** Straight (non-premultiplied) 8-bit RGBA, row-major, top row first. */
  data: Uint8Array;
}

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

export function decodePng(buf: Uint8Array): RGBAImage {
  for (let i = 0; i < 8; i++) if (buf[i] !== PNG_SIG[i]) throw new Error("Not a PNG");
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat: Uint8Array[] = [];
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  while (pos < buf.length) {
    const len = view.getUint32(pos);
    const type = String.fromCharCode(buf[pos + 4]!, buf[pos + 5]!, buf[pos + 6]!, buf[pos + 7]!);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = view.getUint32(pos + 8);
      height = view.getUint32(pos + 12);
      bitDepth = data[8]!;
      colorType = data[9]!;
      interlace = data[12]!;
    } else if (type === "PLTE") palette = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`Unsupported PNG (bit depth ${bitDepth}, interlace ${interlace})`);
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (!channels) throw new Error(`Unsupported PNG color type ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[x - channels]! : 0;
      const b = prev[x]!;
      const c = x >= channels ? prev[x - channels]! : 0;
      let v = line[x]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[x] = v & 255;
    }
    prev = out;
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * channels;
    let r: number, g: number, bl: number, al = 255;
    if (colorType === 6) { r = pixels[s]!; g = pixels[s + 1]!; bl = pixels[s + 2]!; al = pixels[s + 3]!; }
    else if (colorType === 2) { r = pixels[s]!; g = pixels[s + 1]!; bl = pixels[s + 2]!; }
    else if (colorType === 4) { r = g = bl = pixels[s]!; al = pixels[s + 1]!; }
    else if (colorType === 0) { r = g = bl = pixels[s]!; }
    else {
      const idx = pixels[s]!;
      r = palette![idx * 3]!; g = palette![idx * 3 + 1]!; bl = palette![idx * 3 + 2]!;
      al = trns && idx < trns.length ? trns[idx]! : 255;
    }
    rgba.set([r, g, bl, al], i * 4);
  }
  return { width, height, data: rgba };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function encodePng(img: RGBAImage): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const stride = img.width * 4;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(img.data.subarray(y * stride, (y + 1) * stride)).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([Buffer.from(PNG_SIG), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}

const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});

/** Composites straight-alpha RGBA over a solid background (0 black, 1 white) in linear light; returns linear RGB. */
function compositeLinear(img: RGBAImage, bg: number): Float32Array {
  const n = img.width * img.height;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = img.data[i * 4 + 3]! / 255;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = SRGB_TO_LINEAR[img.data[i * 4 + c]!]! * a + bg * (1 - a);
  }
  return out;
}

function blur3(src: Float32Array, w: number, h: number): Float32Array {
  // Separable Gaussian, sigma ≈ 1 px (weights 0.27, 0.46, 0.27).
  const k = [0.274, 0.452, 0.274];
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let d = -1; d <= 1; d++) s += src[(y * w + Math.min(w - 1, Math.max(0, x + d))) * 3 + c]! * k[d + 1]!;
        tmp[(y * w + x) * 3 + c] = s;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let d = -1; d <= 1; d++) s += tmp[(Math.min(h - 1, Math.max(0, y + d)) * w + x) * 3 + c]! * k[d + 1]!;
        out[(y * w + x) * 3 + c] = s;
      }
    }
  }
  return out;
}

function toLab(lin: Float32Array): Float32Array {
  const out = new Float32Array(lin.length);
  const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  for (let i = 0; i < lin.length; i += 3) {
    const r = lin[i]!, g = lin[i + 1]!, b = lin[i + 2]!;
    const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
    const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
    const fx = f(X), fy = f(Y), fz = f(Z);
    out[i] = 116 * fy - 16;
    out[i + 1] = 500 * (fx - fy);
    out[i + 2] = 200 * (fy - fz);
  }
  return out;
}

export interface ImageDiff {
  /** Mean ΔE (CIE76) over all pixels. */
  meanDeltaE: number;
  /** 99th-percentile ΔE. */
  p99DeltaE: number;
  /** Share of pixels with ΔE > 10, in [0, 1]. */
  badFraction: number;
  /** Per-pixel ΔE (worse of black/white backgrounds). */
  deltaE: Float32Array;
}

export function diffImages(a: RGBAImage, b: RGBAImage): ImageDiff {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`Size mismatch ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  }
  const { width: w, height: h } = a;
  const n = w * h;
  const deltaE = new Float32Array(n);
  for (const bg of [0, 1]) {
    const la = toLab(blur3(compositeLinear(a, bg), w, h));
    const lb = toLab(blur3(compositeLinear(b, bg), w, h));
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(la[i * 3]! - lb[i * 3]!, la[i * 3 + 1]! - lb[i * 3 + 1]!, la[i * 3 + 2]! - lb[i * 3 + 2]!);
      if (d > deltaE[i]!) deltaE[i] = d;
    }
  }
  let sum = 0, bad = 0;
  for (let i = 0; i < n; i++) {
    sum += deltaE[i]!;
    if (deltaE[i]! > 10) bad++;
  }
  const sorted = Float32Array.from(deltaE).sort();
  return { meanDeltaE: sum / n, p99DeltaE: sorted[Math.min(n - 1, Math.floor(n * 0.99))]!, badFraction: bad / n, deltaE };
}

/** Heatmap of a diff: black (ΔE 0) → red (ΔE 10) → yellow (ΔE ≥ 25). */
export function heatmap(diff: ImageDiff, width: number, height: number): RGBAImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const d = diff.deltaE[i]!;
    data[i * 4] = Math.round(Math.min(1, d / 10) * 255);
    data[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, (d - 10) / 15)) * 255);
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** Lays images out left to right (equal heights), each composited over a solid background. */
export function sideBySide(images: RGBAImage[], background: [number, number, number] = [11, 15, 23]): RGBAImage {
  const height = Math.max(...images.map((i) => i.height));
  const width = images.reduce((s, i) => s + i.width, 0);
  const data = new Uint8Array(width * height * 4);
  let x0 = 0;
  for (const img of images) {
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const s = (y * img.width + x) * 4, d = (y * width + x0 + x) * 4;
        const a = img.data[s + 3]! / 255;
        for (let c = 0; c < 3; c++) data[d + c] = Math.round(img.data[s + c]! * a + background[c]! * (1 - a));
        data[d + 3] = 255;
      }
    }
    x0 += img.width;
  }
  return { width, height, data };
}
