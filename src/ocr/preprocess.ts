/**
 * Cleans up a page image before OCR: grayscale, then a 3x3 median filter that
 * removes speckle (scanner and fax noise) while keeping strokes 2 px and wider.
 * On the synthetic fixtures this cut the fax's word error rate from 33% to 5%.
 * Then the light is evened out (light.ts), so photos taken in a dim room or
 * with a shadow over the page read as ink on white paper.
 * It only ever runs on a copy made for OCR; the original is never changed.
 *
 * Pure functions on RGBA buffers, so they run in a worker, in Node and in tests.
 */

import { flattenLight } from "./light";

export const PREPROCESS_ID = "gray+sharpen-if-blurry+median3+light";

/** RGBA → one luminance byte per pixel (Rec. 601 weights, integer math). */
export function toGray(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const n = width * height;
  const out = new Uint8ClampedArray(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i] = (rgba[j]! * 77 + rgba[j + 1]! * 150 + rgba[j + 2]! * 29) >> 8;
  }
  return out;
}

/** 3x3 median with clamped edges. Uses a 19-comparison sorting network for the 9 values. */
export function median3(gray: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length);
  const v = new Int32Array(9);
  const swap = (a: number, b: number) => {
    if (v[a]! > v[b]!) {
      const t = v[a]!;
      v[a] = v[b]!;
      v[b] = t;
    }
  };
  for (let y = 0; y < height; y++) {
    const y0 = (y > 0 ? y - 1 : 0) * width;
    const y1 = y * width;
    const y2 = (y < height - 1 ? y + 1 : y) * width;
    for (let x = 0; x < width; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x2 = x < width - 1 ? x + 1 : x;
      v[0] = gray[y0 + x0]!; v[1] = gray[y0 + x]!; v[2] = gray[y0 + x2]!;
      v[3] = gray[y1 + x0]!; v[4] = gray[y1 + x]!; v[5] = gray[y1 + x2]!;
      v[6] = gray[y2 + x0]!; v[7] = gray[y2 + x]!; v[8] = gray[y2 + x2]!;
      // Median-of-9 network (Paeth): leaves the median in v[4].
      swap(1, 2); swap(4, 5); swap(7, 8); swap(0, 1); swap(3, 4); swap(6, 7);
      swap(1, 2); swap(4, 5); swap(7, 8); swap(0, 3); swap(5, 8); swap(4, 7);
      swap(3, 6); swap(1, 4); swap(2, 5); swap(4, 7); swap(4, 2); swap(6, 4); swap(4, 2);
      out[y1 + x] = v[4]!;
    }
  }
  return out;
}

/** One gray byte per pixel → opaque RGBA. */
export function grayToRgba(gray: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length * 4);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    out[j] = out[j + 1] = out[j + 2] = gray[i]!;
    out[j + 3] = 255;
  }
  return out;
}

/**
 * How sharp the page's edges are: the average strength of the light-to-dark
 * steps where there is an edge (every other pixel, for speed). On cleaned pages
 * (despeckled, light evened), sharp scans and photos measure about 80–170,
 * including dim and grainy photos; out-of-focus pages 40–70.
 */
export function edgeSteepness(gray: ArrayLike<number>, width: number, height: number): number {
  let sum = 0, n = 0;
  for (let y = 1; y < height - 1; y += 2)
    for (let x = 1; x < width - 1; x += 2) {
      const i = y * width + x;
      const m = Math.hypot(gray[i + 1]! - gray[i - 1]!, gray[i + width]! - gray[i - width]!);
      if (m > 40) (sum += m, n++);
    }
  return n ? sum / n : Infinity;
}
/** Below this, a page is out of focus and is sharpened before OCR. */
export const BLURRY = 75;

/** Box blur of radius r, clamped edges, rows then columns (running sums). */
function boxBlur(src: Float32Array, width: number, height: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), k = 1 / (2 * r + 1);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[row + Math.min(width - 1, Math.max(0, x))]!;
    for (let x = 0; x < width; x++) {
      tmp[row + x] = s * k;
      s += src[row + Math.min(width - 1, x + r + 1)]! - src[row + Math.max(0, x - r)]!;
    }
  }
  for (let x = 0; x < width; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(height - 1, Math.max(0, y)) * width + x]!;
    for (let y = 0; y < height; y++) {
      out[y * width + x] = s * k;
      s += tmp[Math.min(height - 1, y + r + 1) * width + x]! - tmp[Math.max(0, y - r) * width + x]!;
    }
  }
  return out;
}

/**
 * Unsharp mask: each pixel pushed away from its neighbourhood's average, which
 * steepens blurred edges. Radius 4, strength 2 read best on blurred test pages
 * (heavily blurred lease: 7% → 66% of words with Tesseract) and change nothing on sharp ones.
 */
export function sharpen(gray: Uint8ClampedArray, width: number, height: number, r = 4, amount = 2): Uint8ClampedArray {
  const f = Float32Array.from(gray);
  const soft = boxBlur(boxBlur(f, width, height, r), width, height, r);
  const out = new Uint8ClampedArray(gray.length);
  for (let i = 0; i < gray.length; i++) out[i] = gray[i]! + amount * (gray[i]! - soft[i]!);
  return out;
}

/** Grayscale (sharpened if out of focus) + despeckle + even light, one byte per pixel. Layout reads this too. */
export function cleanGray(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const gray = toGray(rgba, width, height);
  const clean = (g: Uint8ClampedArray) => flattenLight(median3(g, width, height), width, height);
  const plain = clean(gray);
  // Judged after the light is evened out: a dim or grainy photo has soft edges only because it is dark.
  return edgeSteepness(plain, width, height) < BLURRY ? clean(sharpen(gray, width, height)) : plain;
}

/** Full OCR preprocessing: RGBA in, RGBA (gray, despeckled) out. */
export function prepareForOcr(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  return grayToRgba(cleanGray(rgba, width, height));
}
