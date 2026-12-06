/**
 * Uneven light: phone photos and dim rooms leave the paper grey, shaded or
 * yellow, and OCR then reads the shading and grain as letters. The paper's
 * brightness is estimated block by block (its light end), smoothed, and
 * divided out, so the page reads as dark ink on even white paper. Also used
 * by "Clean up" (editor/clean.ts). Pure, on one gray byte per pixel.
 */

/** Paper brightness at every pixel: the light end of each block, smoothed and interpolated. */
export function paperOf(lum: Float32Array, W: number, H: number, B: number): Float32Array {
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

/** Light levels on the paper-normalised page: at or above HI is paper, at or below LO full ink. */
const LO = 0.25, HI = 0.88;

/** Paper at least this bright everywhere, and this even, is left alone (scans; faint fax strokes stay as they are). */
const BRIGHT = 200, EVEN = 30;

/**
 * Evens out the light on a gray page (in place, returns it), when the paper
 * is dim or unevenly lit; evenly lit pages are returned unchanged. Block size
 * follows the page: about a fortieth of its shorter side, at least 32 px.
 */
export function flattenLight(gray: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  if (!width || !height) return gray;
  const lum = Float32Array.from(gray);
  const paper = paperOf(lum, width, height, Math.max(32, Math.round(Math.min(width, height) / 40)));
  const samples: number[] = [];
  for (let p = 0; p < paper.length; p += 97) samples.push(paper[p]!);
  samples.sort((a, b) => a - b);
  const lo = samples[0]!, hi = samples[samples.length - 1]!;
  if (lo >= BRIGHT && hi - lo <= EVEN) return gray;
  // Areas far darker than the page's paper aren't paper (the table around a
  // photographed page): they are left as they are, or their grain becomes "text".
  const page = samples[Math.floor(samples.length * 0.95)]!;
  const span = (HI - LO) * 255;
  for (let p = 0; p < gray.length; p++) {
    const keep = Math.max(0, Math.min(1, (paper[p]! / page - NOT_PAPER) / BLEND));
    if (!keep) continue;
    const v = Math.min(255, (lum[p]! * 255) / paper[p]!);
    const flat = Math.max(0, Math.min(255, ((v - LO * 255) / span) * 255));
    gray[p] = keep * flat + (1 - keep) * lum[p]!;
  }
  return gray;
}

/** Paper darker than this share of the page's paper isn't paper; between it and + BLEND, a mix. */
const NOT_PAPER = 0.5, BLEND = 0.2;

const clamp = (v: number, n: number) => Math.max(0, Math.min(n - 1, v));
