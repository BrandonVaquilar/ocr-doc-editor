import type { Word } from "../core/types";
import type { InkComponent } from "./components";

/**
 * Pages scanned or photographed sideways or upside down. Tesseract reads
 * only upright text, so a turned page reads as junk. When a page reads badly,
 * the ways it could be turned are tried and the one that reads as the most
 * real words is kept. Which turns are worth trying comes from the letters'
 * shapes on the page: text lines run left to right (upright or upside down)
 * or top to bottom (turned a quarter either way). Pages tilted by more than a
 * couple of degrees are levelled first too (OCR misses words on slanted lines).
 */
export type Rotation = 0 | 90 | 180 | 270;
/** A page's turn as stored: a quarter or half turn, plus any small levelling, in degrees clockwise. */
export type Turn = number;

/**
 * Which way the text lines run, from letter-sized blobs of ink: the nearest
 * blob to each letter is mostly beside it in a line. Null when there are too
 * few letters to tell, or no clear direction.
 */
export function textAxis(ink: readonly InkComponent[]): "horizontal" | "vertical" | null {
  const { letters, size: letter } = lettersOf(ink);
  if (letters.length < 30) return null;
  const centres = letters.map((c) => [c.bbox.x + c.bbox.width / 2, c.bbox.y + c.bbox.height / 2] as const);
  // A grid of cells about two letters wide, so each letter looks only at its neighbours.
  const cell = letter * 2;
  const grid = new Map<string, number[]>();
  centres.forEach(([x, y], i) => {
    const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });
  let across = 0, down = 0;
  centres.forEach(([x, y], i) => {
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
    let best = Infinity, dx = 0, dy = 0;
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (const j of grid.get(`${gx + a},${gy + b}`) ?? []) {
          if (j === i) continue;
          const ex = centres[j]![0] - x, ey = centres[j]![1] - y, d = ex * ex + ey * ey;
          if (d < best) (best = d, dx = Math.abs(ex), dy = Math.abs(ey));
        }
    if (best === Infinity) return;
    if (dx > dy * 1.5) across++;
    else if (dy > dx * 1.5) down++;
  });
  if (across + down < 20) return null;
  if (across > down * 1.5) return "horizontal";
  if (down > across * 1.5) return "vertical";
  return null;
}

/** Letter-sized blobs: the page's text, without rules, pictures and specks. */
function lettersOf(ink: readonly InkComponent[]): { letters: InkComponent[]; size: number } {
  const sizes = ink.map((c) => Math.max(c.bbox.width, c.bbox.height)).sort((a, b) => a - b);
  const size = sizes[Math.floor(sizes.length / 2)] ?? 0;
  return { letters: ink.filter((c) => Math.max(c.bbox.width, c.bbox.height) >= size * 0.4 && Math.max(c.bbox.width, c.bbox.height) <= size * 2.5), size };
}

/** Tilts up to this many degrees either way are measured. */
const MAX_TILT = 15;
/** Below this many degrees OCR reads well anyway: the page is left as it is. */
export const MIN_TILT = 2;

/**
 * How far the text lines are tilted, in degrees clockwise (lines running down
 * to the right are positive), for a page whose lines run left to right: the
 * angle at which the letters line up in the sharpest rows, and how much
 * sharper the rows are there than on the page as it is (1 = no clearer). Null
 * with too few letters to tell.
 */
export function textTilt(ink: readonly InkComponent[]): { degrees: number; clearer: number } | null {
  const { letters, size } = lettersOf(ink);
  if (letters.length < 40 || !size) return null;
  const pts = letters.map((c) => [c.bbox.x + c.bbox.width / 2, c.bbox.y + c.bbox.height] as const); // letter bottoms
  const bin = Math.max(2, size / 3);
  const sharpness = (deg: number) => {
    const a = (deg * Math.PI) / 180, sin = Math.sin(a), cos = Math.cos(a);
    const rows = new Map<number, number>();
    for (const [x, y] of pts) {
      const k = Math.round((y * cos - x * sin) / bin);
      rows.set(k, (rows.get(k) ?? 0) + 1);
    }
    let s = 0;
    for (const n of rows.values()) s += n * n;
    return s;
  };
  let best = 0, bestScore = -1;
  for (let d = -MAX_TILT; d <= MAX_TILT; d += 0.5) {
    const s = sharpness(d);
    if (s > bestScore) (best = d, bestScore = s);
  }
  for (let d = best - 0.4; d <= best + 0.4; d += 0.1) {
    const s = sharpness(d);
    if (s > bestScore) (best = d, bestScore = s);
  }
  return { degrees: Math.round(best * 10) / 10, clearer: bestScore / sharpness(0) };
}

/** The turns worth trying for a page whose text runs this way. */
export function turnsToTry(axis: "horizontal" | "vertical" | null): Rotation[] {
  return axis === "horizontal" ? [180] : axis === "vertical" ? [90, 270] : [90, 180, 270];
}

/** How well a reading reads: words OCR is fairly sure of that are real words (or numbers). */
export function readingScore(words: readonly Word[], isWord: (w: string) => boolean): number {
  return words.filter((w) => w.scores.ocr >= 0.6 && /[\p{L}\p{N}]{2}/u.test(w.ocrText) && isWord(w.ocrText)).length;
}

/** Reads well enough as it is that turning it isn't worth trying. */
export function readsUpright(words: readonly Word[], isWord: (w: string) => boolean): boolean {
  const score = readingScore(words, isWord);
  return score >= 12 && score >= words.length * 0.5;
}

/** A turned reading is taken only when it is clearly better. */
export function betterTurn(upright: number, turned: number): boolean {
  return turned >= upright * 1.5 + 3;
}

/** Rows this much sharper when levelled mean the tilt is real, not noise. */
const CLEARLY_STRAIGHTER = 1.5;

/**
 * Keep the levelled page: it reads better; or the page doesn't read well as it
 * is (OCR is sure of only a few words, as on handwriting, where a few either
 * way is noise) and its lines are clearly straighter and it reads nearly as well.
 */
export function keepLevelled(asIs: number, levelled: number, clearer: number, readsWellAsIs: boolean): boolean {
  return levelled > asIs || (!readsWellAsIs && clearer >= CLEARLY_STRAIGHTER && levelled >= asIs * 0.8 - 3);
}
