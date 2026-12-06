import type { BBox, Line, PageOcr, Word } from "../core/types";
import { checkToken, type Dictionary } from "../verify/lexical";

/**
 * Handwriting: Tesseract is made for print and reads handwriting badly. After
 * OCR, lines that read badly ("messy") are read again by a handwriting model
 * (TrOCR, run in a worker; see handwritingClient.ts), one line image at a
 * time. This module holds the decisions, with no model and no DOM:
 * - which lines are messy enough to read again;
 * - which reading of a line to keep (the one that looks more like words);
 * - where each word of the new reading is on the page (the model reads a line
 *   without word positions; the gaps in the ink give them).
 */

/** A line is messy when its words' engine confidence averages below this… */
const MESSY_MEAN = 0.62;
/** …or when at least this share of its words are below LOW. */
const MESSY_SHARE = 0.5;
const LOW = 0.55;

/** …or when, with a word list, under this share of its words are real words (and OCR wasn't sure of them). */
const MESSY_WORDS = 0.8;
const SURE = 0.9;

/**
 * Lines Tesseract read badly: worth reading again as handwriting. Either the
 * engine was unsure, or it was fairly sure of words that aren't words (print
 * models read neat handwriting confidently, and wrongly).
 */
export function messyLines(page: PageOcr, dict?: Dictionary | null): Line[] {
  const byId = new Map(page.words.map((w) => [w.id, w]));
  return page.lines.filter((l) => {
    const ws = l.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
    if (!ws.length || l.bbox.height < 8) return false;
    const mean = ws.reduce((s, w) => s + w.scores.ocr, 0) / ws.length;
    const low = ws.filter((w) => w.scores.ocr < LOW).length / ws.length;
    if (mean < MESSY_MEAN || low >= MESSY_SHARE) return true;
    return !!dict && ws.length >= 2 && mean < SURE && wordLikeness(ws.map((w) => w.ocrText), dict) < MESSY_WORDS;
  });
}

/** The page area to read for a line: its box with room for ascenders, descenders and loops. */
export function lineCrop(line: Line, page: { widthPx: number; heightPx: number }): BBox {
  const padY = Math.round(line.bbox.height * 0.25), padX = Math.round(line.bbox.height * 0.3);
  const x = Math.max(0, line.bbox.x - padX), y = Math.max(0, line.bbox.y - padY);
  return { x, y, width: Math.min(page.widthPx, line.bbox.x + line.bbox.width + padX) - x, height: Math.min(page.heightPx, line.bbox.y + line.bbox.height + padY) - y };
}

/**
 * How much a reading looks like real text, 0–1: dictionary words and numbers
 * count fully; lone letters (other than "a", "I") not at all; codes and
 * punctuation by half.
 */
export function wordLikeness(tokens: readonly string[], dict: Dictionary): number {
  const real = tokens.filter((t) => t.trim());
  if (!real.length) return 0;
  const score = real.reduce((sum, t) => {
    const v = checkToken(t, dict);
    if (v === "dictionary" || v === "number") return sum + 1;
    if (v !== "neutral") return sum;
    const core = t.replace(/[^\p{L}\p{N}]/gu, "");
    if (core.length === 1 && /\p{L}/u.test(core)) return sum + (/^[aAI]$/.test(core) ? 1 : 0);
    return sum + 0.5;
  }, 0);
  return score / real.length;
}

/** The model's "no idea" output on a line it can't read: runs of single letters ("a b c d e f"). */
const BABBLE = /(?:^|\s)(?:\p{L}\s+){3}\p{L}(?:\s|$)/u;

/**
 * Keeps the handwriting reading when it looks clearly more like words than
 * Tesseract's. Readings much longer or shorter than the line OCR saw, or
 * that babble, are the model guessing: never kept.
 */
export function preferHandwriting(ocrWords: readonly Word[], handwriting: string, dict: Dictionary | null | undefined): boolean {
  const hw = handwriting.trim().split(/\s+/).filter(Boolean);
  if (!hw.length || !dict || BABBLE.test(handwriting)) return false; // no word list: nothing to judge by, keep what OCR read
  const ocrChars = ocrWords.reduce((n, w) => n + w.ocrText.length, 0);
  const hwChars = hw.reduce((n, t) => n + t.length, 0);
  if (hwChars < ocrChars * 0.6 || hwChars > ocrChars * 1.6 + 2) return false;
  const before = wordLikeness(ocrWords.map((w) => w.ocrText), dict);
  return wordLikeness(hw, dict) > before + 0.15;
}

/**
 * Darkness of a line crop, 0 (paper) – 255 (ink), measured from the crop's
 * own paper tone (its light end), so grey or yellowed paper reads as paper.
 */
export function inkOf(img: { data: Uint8ClampedArray; width: number; height: number }): Gray {
  const { data, width, height } = img;
  const lum = new Float32Array(width * height);
  const hist = new Uint32Array(256);
  for (let p = 0, i = 0; p < lum.length; p++, i += 4) {
    lum[p] = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
    hist[Math.round(lum[p]!)]!++;
  }
  let paper = 255;
  for (let seen = 0; paper > 0; paper--) if ((seen += hist[paper]!) >= lum.length * 0.3) break;
  const out = new Uint8Array(lum.length);
  const k = 255 / Math.max(32, paper);
  for (let p = 0; p < lum.length; p++) out[p] = Math.max(0, Math.min(255, Math.round((paper - lum[p]!) * k)));
  return { data: out, width, height };
}

export interface Gray {
  /** Darkness 0 (paper) – 255 (ink), one byte per pixel. */
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Word boxes for a line read without positions: the line image is split at
 * its widest ink gaps (one fewer than the words); with too few gaps, the
 * inked width is shared out by letter count. Boxes are in the crop's pixels.
 */
export function splitIntoWords(img: Gray, tokens: readonly string[]): BBox[] {
  const { data, width: W, height: H } = img;
  const ink = (v: number) => v > 90;
  const cols = new Uint16Array(W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink(data[y * W + x]!)) cols[x]!++;
  let left = 0, right = W - 1;
  while (left < W && cols[left] === 0) left++;
  while (right > left && cols[right] === 0) right--;
  if (left >= right || !tokens.length) return tokens.map(() => ({ x: 0, y: 0, width: W, height: H }));

  // Gaps: runs of empty columns inside the inked span.
  const gaps: { start: number; end: number }[] = [];
  for (let x = left; x <= right; x++) {
    if (cols[x] !== 0) continue;
    const start = x;
    while (x <= right && cols[x] === 0) x++;
    gaps.push({ start, end: x });
  }
  let cuts: number[];
  const need = tokens.length - 1;
  if (gaps.length >= need) {
    cuts = [...gaps].sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, need).map((g) => (g.start + g.end) / 2).sort((a, b) => a - b);
  } else {
    // Not enough gaps (joined-up writing): share the width by letters.
    const letters = tokens.map((t) => t.length + 0.5);
    const total = letters.reduce((s, n) => s + n, 0);
    let acc = 0;
    cuts = letters.slice(0, -1).map((n) => left + ((acc += n) / total) * (right - left));
  }
  const edges = [left, ...cuts, right + 1];
  return tokens.map((_, i) => {
    const x0 = Math.round(edges[i]!), x1 = Math.max(x0 + 1, Math.round(edges[i + 1]!));
    // Tighten to the ink inside.
    let a = x0, b = x1 - 1, top = H, bottom = -1;
    while (a < b && cols[a] === 0) a++;
    while (b > a && cols[b] === 0) b--;
    for (let y = 0; y < H; y++)
      for (let x = a; x <= b; x++)
        if (ink(data[y * W + x]!)) {
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
          break;
        }
    return bottom < 0 ? { x: x0, y: 0, width: x1 - x0, height: H } : { x: a, y: top, width: b - a + 1, height: bottom - top + 1 };
  });
}

/** Engine confidence given to handwriting words: the model gives no per-word score, so the checks decide what to underline. */
const HANDWRITING_CONFIDENCE = 0.8;

/**
 * Replaces a line's words with the handwriting reading. Word boxes come from
 * `splitIntoWords` (crop pixels) moved to the page; the old words are dropped.
 */
export function withHandwriting(page: PageOcr, line: Line, text: string, boxes: readonly BBox[], crop: BBox): PageOcr {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const words: Word[] = tokens.map((t, i) => ({
    id: `${line.id}-hw${i}`,
    lineId: line.id,
    ocrText: t,
    alternatives: [],
    review: "pending",
    scores: { ocr: HANDWRITING_CONFIDENCE, final: HANDWRITING_CONFIDENCE },
    bbox: { x: crop.x + boxes[i]!.x, y: crop.y + boxes[i]!.y, width: boxes[i]!.width, height: boxes[i]!.height },
    handwritten: true,
  }));
  const old = new Set(line.wordIds);
  const ids = words.map((w) => w.id);
  const xs = words.map((w) => w.bbox.x), ys = words.map((w) => w.bbox.y);
  const bbox = words.length
    ? { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...words.map((w) => w.bbox.x + w.bbox.width)) - Math.min(...xs), height: Math.max(...words.map((w) => w.bbox.y + w.bbox.height)) - Math.min(...ys) }
    : line.bbox;
  return {
    ...page,
    words: [...page.words.filter((w) => !old.has(w.id)), ...words],
    lines: page.lines.map((l) => (l.id === line.id ? { ...l, wordIds: ids, bbox, handwritten: true, font: undefined } : l)),
  };
}
