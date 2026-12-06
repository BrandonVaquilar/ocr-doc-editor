import type { BBox, Line, Word } from "../core/types";
import type { InkComponent } from "./components";

/**
 * Columns of handwriting. Tesseract finds columns in print by itself, but in
 * handwritten notes (a to-do list with a second list beside it) it often
 * reads straight across, so each "line" mixes words from both lists, and the
 * handwriting model then reads a strip of two unrelated half-lines. This finds
 * the gap between the lists from the page's ink, so those rows can be read
 * again one column at a time.
 *
 * Handwritten lists don't line up: the gap wanders (a long line on the left
 * here, an indented one on the right there), so it is found as a path through
 * empty paper from the top of the rows to the bottom that may drift sideways,
 * not as a straight cut. It must be wider than the gaps between words, and
 * both sides must hold a list of their own.
 *
 * Only used when lines that cross the gap were read badly: print that reads
 * well across a gap (a table row, "Total ....... $40") is left alone.
 * Pure: no DOM.
 */
export interface Columns {
  /** The rows to read again (page pixels). */
  band: { y: number; height: number };
  /**
   * The gap: x of its middle at each step of `step` pixels down the band
   * (`path[i]` is at y = band.y + i * step). Left of it is the first column.
   */
  path: number[];
  step: number;
}

/** Empty paper the gap needs on each side of its middle, in letter heights (so ~1.2 letters wide in all). */
const GAP_HALF = 0.6;
/** Both lists must sit side by side for this many letter heights, and hold this share of the letters each. */
const MIN_OVERLAP = 4;
const MIN_SHARE = 0.2;
/** Lines crossing the gap that must be read badly before the rows are read again. */
const MIN_CROSSING = 2;

/**
 * Where the columns are, or null. `messy` says which lines were read badly
 * (see ocr/handwriting.ts `messyLines`).
 */
export function findColumns(
  ink: readonly InkComponent[],
  lines: readonly Line[],
  words: readonly Word[],
  messy: ReadonlySet<string>,
  page: { width: number; height: number },
): Columns | null {
  const bad = lines.filter((l) => messy.has(l.id) && l.wordIds.length);
  if (bad.length < MIN_CROSSING) return null;
  const y0 = Math.min(...bad.map((l) => l.bbox.y));
  const y1 = Math.max(...bad.map((l) => l.bbox.y + l.bbox.height));

  // Letter-sized ink in the band: drawings, hands, shadows and long rules are left out.
  const centreY = (b: BBox) => b.y + b.height / 2;
  const inBand = ink.filter((c) => centreY(c.bbox) >= y0 && centreY(c.bbox) <= y1 && c.bbox.height >= 6);
  if (inBand.length < 10) return null;
  // Letter size: from the ink, but no smaller than OCR's words (faint print breaks into fragments, which would make word gaps look wide).
  const letter = Math.max(median(inBand.map((c) => c.bbox.height)), median(words.map((w) => w.bbox.height)));
  const text = inBand.filter((c) => c.bbox.height <= letter * 2.5 && c.bbox.width <= letter * 12).map((c) => c.bbox);
  if (text.length < 10) return null;

  // A grid of half-letter cells: which hold text, and which are clear of text far enough on both sides.
  const cell = Math.max(2, Math.round(letter / 2));
  const top = Math.max(0, Math.floor(y0 / cell)), rows = Math.ceil(y1 / cell) - top;
  const cols = Math.ceil(page.width / cell);
  const used = new Uint8Array(rows * cols);
  for (const b of text) {
    for (let gy = Math.max(0, Math.floor(b.y / cell) - top); gy <= Math.min(rows - 1, Math.floor((b.y + b.height - 1) / cell) - top); gy++)
      for (let gx = Math.floor(b.x / cell); gx <= Math.min(cols - 1, Math.floor((b.x + b.width - 1) / cell)); gx++) used[gy * cols + gx] = 1;
  }
  const half = Math.max(1, Math.round((letter * GAP_HALF) / cell));
  const clear = new Uint8Array(rows * cols);
  for (let gy = 0; gy < rows; gy++) {
    let run = 0; // used cells in the window [gx - half, gx + half]
    for (let gx = -half; gx < cols; gx++) {
      const add = gx + half, drop = gx - half - 1;
      if (add < cols && used[gy * cols + add]) run++;
      if (drop >= 0 && used[gy * cols + drop]) run--;
      if (gx >= 0) clear[gy * cols + gx] = run === 0 && gx - half >= 0 && gx + half < cols ? 1 : 0;
    }
  }

  // Only between the lists: from the first quarter of the text to the last, left to right.
  const centres = text.map((b) => b.x + b.width / 2).sort((a, b) => a - b);
  const lo = Math.floor(centres[Math.floor(centres.length * 0.2)]! / cell), hi = Math.ceil(centres[Math.floor(centres.length * 0.8)]! / cell);

  // Paths through clear cells from the top row to the bottom, drifting at most one cell per row;
  // each reaching the bottom is checked, nearest the middle of the text first.
  const from = new Int32Array(rows * cols).fill(-2); // -2: not reachable; -1: start
  for (let gx = lo; gx <= hi; gx++) if (clear[gx]) from[gx] = -1;
  for (let gy = 1; gy < rows; gy++)
    for (let gx = lo; gx <= hi; gx++) {
      if (!clear[gy * cols + gx]) continue;
      for (const d of [0, -1, 1]) {
        const px = gx + d;
        if (px >= lo && px <= hi && from[(gy - 1) * cols + px] !== -2) {
          from[gy * cols + gx] = px;
          break;
        }
      }
    }
  const middle = (lo + hi) / 2;
  const ends = [];
  for (let gx = lo; gx <= hi; gx++) if (from[(rows - 1) * cols + gx] !== -2) ends.push(gx);
  ends.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));

  const byId = new Map(words.map((w) => [w.id, w]));
  for (const end of ends) {
    const gxs = new Array<number>(rows);
    for (let gy = rows - 1, gx = end; gy >= 0; gy--) {
      gxs[gy] = gx;
      gx = from[gy * cols + gx]!;
    }
    const path = gxs.map((gx) => Math.round((gx + 0.5) * cell));
    const xAt = (y: number) => path[Math.max(0, Math.min(rows - 1, Math.floor(y / cell) - top))]!;
    const leftOf = (b: BBox) => b.x + b.width / 2 < xAt(centreY(b));
    const l = text.filter(leftOf), r = text.filter((b) => !leftOf(b));
    if (l.length < text.length * MIN_SHARE || r.length < text.length * MIN_SHARE) continue;
    const overlap = Math.min(maxY(l), maxY(r)) - Math.max(minY(l), minY(r));
    if (overlap < letter * MIN_OVERLAP) continue;
    // Read again only if lines that cross the gap were read badly.
    const crossing = bad.filter((line) => {
      const ws = line.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
      return ws.some((w) => leftOf(w.bbox)) && ws.some((w) => !leftOf(w.bbox));
    });
    if (crossing.length < MIN_CROSSING) return null;
    return { band: { y: top * cell, height: rows * cell }, path, step: cell };
  }
  return null;
}

/** The gap's x at page height `y` (clamped to the band). */
export function gapAt(c: Columns, y: number): number {
  const i = Math.floor((y - c.band.y) / c.step);
  return c.path[Math.max(0, Math.min(c.path.length - 1, i))]!;
}

/**
 * The rows of writing in one column of the band, found from the ink (not from
 * Tesseract, whose lines in handwriting skip crossed-out items and run
 * together around drawings): letter-sized ink is grouped by height on the
 * page, splitting where the ink thins out between rows. Each row comes with
 * its letters' boxes, so the rest (drawings, a hand, shadow) can be left out
 * when it is read. Top to bottom.
 */
export function columnRows(ink: readonly InkComponent[], c: Columns, side: 0 | 1): { bbox: BBox; letters: BBox[] }[] {
  const y0 = c.band.y, y1 = c.band.y + c.band.height;
  const centreY = (b: BBox) => b.y + b.height / 2;
  const mine = ink.filter((k) => {
    const b = k.bbox;
    if (b.height < 4 || centreY(b) < y0 || centreY(b) > y1) return false;
    return (b.x + b.width / 2 < gapAt(c, centreY(b))) === (side === 0);
  });
  if (!mine.length) return [];
  const letter = median(mine.filter((k) => k.bbox.height >= 6).map((k) => k.bbox.height)) || median(mine.map((k) => k.bbox.height));
  // Not too tall; any width (a crossed-out item is one long blob of letters and its line).
  const letters = mine.map((k) => k.bbox).filter((b) => b.height <= letter * 2.5);
  if (!letters.length) return [];

  // How much letter width sits at each height, smoothed over a third of a letter.
  const top = Math.floor(Math.min(...letters.map((b) => b.y))), bottom = Math.ceil(Math.max(...letters.map((b) => b.y + b.height)));
  const raw = new Float32Array(bottom - top + 1);
  for (const b of letters) for (let y = Math.max(top, Math.floor(b.y)); y < Math.min(bottom, b.y + b.height); y++) raw[y - top]! += b.width;
  const r = Math.max(1, Math.round(letter / 6));
  const cover = raw.map((_, i) => {
    let s = 0, n = 0;
    for (let k = Math.max(0, i - r); k <= Math.min(raw.length - 1, i + r); k++) (s += raw[k]!, n++);
    return s / n;
  });

  // Rows: runs above a low floor; a run much taller than the usual row holds several, split at its thinnest points.
  const floor = Math.max(...cover) * 0.04;
  const runs: [number, number][] = [];
  for (let i = 0; i < cover.length; ) {
    if (cover[i]! <= floor) {
      i++;
      continue;
    }
    const start = i;
    while (i < cover.length && cover[i]! > floor) i++;
    runs.push([start, i]);
  }
  const usual = Math.max(letter * 1.2, median(runs.map(([a, b]) => b - a)));
  const cuts: number[] = [];
  for (const [a, b] of runs) {
    splitRun(cover, a, b, usual, cuts);
    cuts.push(b);
  }
  const bounds = [...new Set(cuts)].sort((a, b) => a - b).map((y) => y + top);
  const rows: BBox[][] = bounds.map(() => []);
  for (const b of letters) {
    const k = bounds.findIndex((y) => centreY(b) < y);
    rows[k === -1 ? rows.length - 1 : k]!.push(b);
  }
  return rows
    .filter((ls) => ls.length && ls.reduce((s, b) => s + b.width, 0) >= letter * 1.5)
    .map((ls) => {
      const x0 = Math.min(...ls.map((b) => b.x)), yA = Math.min(...ls.map((b) => b.y));
      const x1 = Math.max(...ls.map((b) => b.x + b.width)), yB = Math.max(...ls.map((b) => b.y + b.height));
      return { bbox: { x: x0, y: yA, width: x1 - x0, height: yB - yA }, letters: ls };
    });
}

/**
 * Splits cover[start, end) where it holds more than one row: where it is much
 * taller than a row (`usual`) at its thinnest point, or anywhere the ink thins
 * to a deep valley between two rows of letters. Again and again.
 */
function splitRun(cover: Float32Array, start: number, end: number, usual: number, cuts: number[]) {
  const margin = Math.round(usual * 0.45);
  if (end - start < margin * 2 + 2) return;
  let best = -1, bestV = Infinity;
  for (let i = start + margin; i < end - margin; i++) if (cover[i]! < bestV) (bestV = cover[i]!, best = i);
  if (best < 0) return;
  let peakA = 0, peakB = 0;
  for (let i = start; i < best; i++) peakA = Math.max(peakA, cover[i]!);
  for (let i = best; i < end; i++) peakB = Math.max(peakB, cover[i]!);
  const tall = end - start >= usual * 1.5, deep = bestV < Math.min(peakA, peakB) * 0.3;
  if (!tall && !deep) return;
  splitRun(cover, start, best, usual, cuts);
  cuts.push(best);
  splitRun(cover, best, end, usual, cuts);
}

/** Pixels around a row to read with it (ascenders, descenders and loops), as a share of its height. */
export const ROW_PAD = 0.25;

/** The page area to read for a row. */
export function rowCrop(row: BBox, page: { width: number; height: number }): BBox {
  const pad = Math.round(row.height * ROW_PAD);
  const x = Math.max(0, row.x - pad), y = Math.max(0, row.y - pad);
  return { x, y, width: Math.min(page.width, row.x + row.width + pad) - x, height: Math.min(page.height, row.y + row.height + pad) - y };
}

/**
 * Rows as lines: each row's box, with the words read in it (page pixels; one
 * reading per row), left to right. A row may have no words (OCR saw none):
 * the handwriting model still reads it. Rows are marked handwritten: they
 * come from handwritten lists (no font to match; each is its own item).
 */
export function rowLines(rows: readonly { bbox: BBox }[], reads: readonly { words: Word[] }[], idPrefix: string): { lines: Line[]; words: Word[] } {
  const lines: Line[] = [];
  const words: Word[] = [];
  rows.forEach((row, k) => {
    const id = `${idPrefix}r${k}`;
    const ws = [...(reads[k]?.words ?? [])].sort((a, b) => a.bbox.x - b.bbox.x).map((w, j) => ({ ...w, id: `${id}-w${j}`, lineId: id }));
    lines.push({ id, bbox: row.bbox, wordIds: ws.map((w) => w.id), handwritten: true });
    words.push(...ws);
  });
  return { lines, words };
}

/**
 * The page's lines and words with the band's rows replaced by the columns'
 * readings: lines whose middle is inside the band go; the columns' lines come
 * in, in reading order (what's above, each column top to bottom, what's below).
 */
export function withColumns(page: { lines: Line[]; words: Word[] }, band: Columns["band"], read: readonly { lines: Line[]; words: Word[] }[]): { lines: Line[]; words: Word[] } {
  const mid = (b: BBox) => b.y + b.height / 2;
  const inside = (b: BBox) => mid(b) >= band.y && mid(b) <= band.y + band.height;
  const gone = new Set(page.lines.filter((l) => inside(l.bbox)).flatMap((l) => l.wordIds));
  const above = page.lines.filter((l) => mid(l.bbox) < band.y);
  const below = page.lines.filter((l) => mid(l.bbox) > band.y + band.height);
  return {
    lines: [...above, ...read.flatMap((r) => r.lines), ...below],
    words: [...page.words.filter((w) => !gone.has(w.id)), ...read.flatMap((r) => r.words)],
  };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const minY = (bs: readonly BBox[]) => Math.min(...bs.map((b) => b.y));
const maxY = (bs: readonly BBox[]) => Math.max(...bs.map((b) => b.y + b.height));
