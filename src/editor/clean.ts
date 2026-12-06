import type { BBox } from "../core/types";

/**
 * "Clean up": removes static and background shading from a drawn page,
 * without touching the text's shape:
 * 1. the paper is estimated block by block (its light end), smoothed, and
 *    divided out, so grey haze, yellowing and fax shading become white;
 * 2. a levels curve on the result: near-paper → white, ink keeps its tone
 *    (faint fax strokes stay visible), solid ink → full strength;
 * 3. isolated specks are erased: small dots outside words, and only
 *    single-pixel dots inside words (periods and i-dots are kept);
 * 4. logos, seals and signatures are put back exactly as they were.
 * Works on the page as drawn at any scale (`scale` = canvas px per page px),
 * in place, on RGBA pixels. No DOM, so it is tested in Node.
 */
export interface CleanOptions {
  /** Canvas pixels per page pixel (the page as OCR saw it). */
  scale: number;
  /** Words, in page px: dots inside them are punctuation, not static. */
  words: readonly BBox[];
  /** Logos, seals and signatures, in page px: left as original pixels. */
  keep: readonly BBox[];
}

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Paper block size in page px (300 DPI: about a third of an inch, larger than any stroke). */
const BLOCK = 96;
/** Levels on the paper-normalised page: at or above HI is paper, at or below LO full ink. */
const LO = 0.3, HI = 0.86;
/** Largest speck erased (page px²): outside words, and inside them. */
const SPECK_OUTSIDE = 30, SPECK_INSIDE = 2;
/** Darker than this (0–255) counts as ink when looking for specks. */
const INK = 200;

export function cleanImage(img: Pixels, opts: CleanOptions): void {
  const { data, width: W, height: H } = img;
  if (!W || !H) return;
  const original = opts.keep.length ? data.slice() : null;
  const lum = new Float32Array(W * H);
  for (let i = 0, p = 0; p < lum.length; p++, i += 4) lum[p] = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;

  const paper = paperOf(lum, W, H, Math.max(8, Math.round(BLOCK * opts.scale)));
  const span = (HI - LO) * 255;
  for (let p = 0, i = 0; p < lum.length; p++, i += 4) {
    const k = 255 / paper[p]!;
    for (let c = 0; c < 3; c++) {
      const v = Math.min(255, data[i + c]! * k);
      data[i + c] = Math.max(0, Math.min(255, ((v - LO * 255) / span) * 255));
    }
  }

  removeSpecks(img, opts);

  if (original) {
    for (const b of opts.keep) {
      const [x0, y0, x1, y1] = toCanvas(b, opts.scale, W, H, 1);
      for (let y = y0; y < y1; y++) {
        const a = (y * W + x0) * 4;
        data.set(original.subarray(a, (y * W + x1) * 4), a);
      }
    }
  }
}

/** Paper brightness at every pixel: the light end of each block, smoothed and interpolated. */
function paperOf(lum: Float32Array, W: number, H: number, B: number): Float32Array {
  const gw = Math.ceil(W / B), gh = Math.ceil(H / B);
  const grid = new Float32Array(gw * gh);
  const hist = new Uint32Array(64);
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      hist.fill(0);
      let n = 0;
      for (let y = gy * B; y < Math.min(H, (gy + 1) * B); y++)
        for (let x = gx * B; x < Math.min(W, (gx + 1) * B); x++, n++) hist[lum[y * W + x]! >> 2]!++;
      // 90th percentile: paper even when a block is mostly text.
      let seen = 0, bin = 63;
      for (; bin > 0; bin--) if ((seen += hist[bin]!) >= n * 0.1) break;
      grid[gy * gw + gx] = bin * 4 + 2;
    }
  // Blocks covered by solid ink (a heading, a black box): take the lightest neighbour, then soften.
  const lifted = new Float32Array(grid.length);
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m = Math.max(m, grid[clamp(gy + dy, gh) * gw + clamp(gx + dx, gw)]!);
      lifted[gy * gw + gx] = m;
    }
  const smooth = new Float32Array(grid.length);
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += lifted[clamp(gy + dy, gh) * gw + clamp(gx + dx, gw)]!;
      smooth[gy * gw + gx] = Math.max(64, s / 9);
    }
  // Bilinear between block centres.
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = Math.max(0, Math.min(gh - 1, (y + 0.5) / B - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.max(0, Math.min(gw - 1, (x + 0.5) / B - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0;
      const top = smooth[y0 * gw + x0]! * (1 - tx) + smooth[y0 * gw + x1]! * tx;
      const bottom = smooth[y1 * gw + x0]! * (1 - tx) + smooth[y1 * gw + x1]! * tx;
      out[y * W + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return out;
}

/** Erases small dark components (8-connected): static outside words, single pixels inside them. */
function removeSpecks(img: Pixels, opts: CleanOptions): void {
  const { data, width: W, height: H } = img;
  const s2 = opts.scale * opts.scale;
  const maxOutside = Math.max(1, Math.round(SPECK_OUTSIDE * s2));
  const maxInside = Math.max(1, Math.round(SPECK_INSIDE * s2));
  const inWord = new Uint8Array(W * H);
  for (const b of opts.words) {
    const [x0, y0, x1, y1] = toCanvas(b, opts.scale, W, H, 2);
    for (let y = y0; y < y1; y++) inWord.fill(1, y * W + x0, y * W + x1);
  }
  const dark = new Uint8Array(W * H);
  for (let p = 0, i = 0; p < dark.length; p++, i += 4) dark[p] = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]! < INK ? 1 : 0;

  const seen = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  const members: number[] = [];
  const limit = Math.max(maxOutside, maxInside) + 1;
  for (let start = 0; start < dark.length; start++) {
    if (!dark[start] || seen[start]) continue;
    // Flood the component; stop collecting once it is too big to be a speck (but still mark it seen).
    let top = 0, area = 0, touchesWord = false;
    members.length = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top) {
      const p = stack[--top]!;
      area++;
      if (area <= limit) members.push(p);
      if (inWord[p]) touchesWord = true;
      const x = p % W, y = (p - x) / W;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= W) continue;
          const q = yy * W + xx;
          if (dark[q] && !seen[q]) {
            seen[q] = 1;
            stack[top++] = q;
          }
        }
      }
    }
    if (area > (touchesWord ? maxInside : maxOutside)) continue;
    for (const p of members) data.fill(255, p * 4, p * 4 + 3);
  }
}

const clamp = (v: number, n: number) => Math.max(0, Math.min(n - 1, v));

function toCanvas(b: BBox, scale: number, W: number, H: number, pad: number): [number, number, number, number] {
  return [
    Math.max(0, Math.floor(b.x * scale - pad)),
    Math.max(0, Math.floor(b.y * scale - pad)),
    Math.min(W, Math.ceil((b.x + b.width) * scale + pad)),
    Math.min(H, Math.ceil((b.y + b.height) * scale + pad)),
  ];
}
