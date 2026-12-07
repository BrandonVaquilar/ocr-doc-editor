import type { BBox, Line, PageOcr, Word } from "../core/types";
import { checkToken, type Dictionary } from "../verify/lexical";
import { lineScore, type WordPairs } from "../verify/pairs";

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

/** …or when, with a word list, it has a word that isn't one and OCR wasn't sure of the line. */
const SURE = 0.9;

/**
 * Lines Tesseract read badly: worth reading again as handwriting. Either the
 * engine was unsure, or the line has words that aren't words (print models
 * read neat handwriting fairly confidently, and wrongly).
 */
export function messyLines(page: PageOcr, dict?: Dictionary | null): Line[] {
  const byId = new Map(page.words.map((w) => [w.id, w]));
  return page.lines.filter((l) => {
    const ws = l.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
    if (!ws.length || l.bbox.height < 8) return false;
    const mean = ws.reduce((s, w) => s + w.scores.ocr, 0) / ws.length;
    const low = ws.filter((w) => w.scores.ocr < LOW).length / ws.length;
    if (mean < MESSY_MEAN || low >= MESSY_SHARE) return true;
    return !!dict && mean < SURE && ws.some((w) => isNonWord(w.ocrText, dict));
  });
}

const isNonWord = (t: string, dict: Dictionary) => {
  const v = checkToken(t, dict);
  return v === "unknown" || v === "suspicious";
};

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

/**
 * The model's reading without the marks it writes for things that aren't
 * words: "#" for a circled number or an arrow, lone quotes for a tick or a
 * stroke. Other punctuation (&, @, -, /) stays.
 */
export function tidyHandwriting(text: string): string {
  return text
    .split(/\s+/)
    .filter((t) => t && !/^[#"'“”‘’`.,;:]+$/.test(t))
    .join(" ");
}

/**
 * The model's "no idea" output on a line it can't read: runs of single
 * letters ("a b c d e f"), nothing but single characters ("0 0"), or one
 * token over and over ("2 000 000 000 000").
 */
const LETTER_RUN = /(?:^|\s)(?:\p{L}[.,;:]?\s+){3}\p{L}[.,;:]?(?:\s|$)/u; // "a b c d." too
const REPEATED = /(?:^|\s)(\S+)(?:\s+\1){2,}(?:\s|$)/u;
export function isBabble(text: string): boolean {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  return !tokens.length || LETTER_RUN.test(text) || REPEATED.test(text) || tokens.every((t) => t.replace(/[^\p{L}\p{N}]/gu, "").length <= 1);
}

/**
 * Keeps the handwriting reading when it looks more like words than
 * Tesseract's and the two agree on at least half of OCR's words (two readers
 * agreeing is what tells a real reading from the model guessing), or, without
 * that agreement, when it looks clearly more like words. Readings much longer
 * or shorter than the line OCR saw, or that babble, are never kept.
 *
 * With the word-pair table, how the two readings read as English settles it
 * when one is clearly ahead: "Pay the phone bill" over "Pay the phone bit"
 * even when both are dictionary words, and OCR's reading is kept when the
 * model's is real words in an order nobody writes.
 */
export const PAIRS_MARGIN = 3;
/**
 * How much shorter or longer than OCR's a reading may be and still be
 * considered. The model here often stops early or repeats itself; the
 * server's reader (docs/SERVER.md) doesn't, and OCR's junk is often longer
 * than the words it stands for, so its readings get a wider range.
 */
const LENGTH_RANGE = { local: [0.6, 1.6], server: [0.35, 2.5] } as const;
/**
 * Words print OCR is sure of (real words read at SURE or better) are kept: a
 * reading that drops most of them is another sentence, not a better reading
 * of this one (the model here makes up fluent lines from print it can't read,
 * e.g. on a noisy fax). Only when OCR is sure of at least SURE_WORDS words.
 */
const SURE_WORDS = 3, SURE_KEPT = 0.5;
const plain = (t: string) => t.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
function keepsSureWords(ocrWords: readonly Word[], hw: readonly string[], dict: Dictionary): boolean {
  const sure = ocrWords.filter((w) => w.scores.final >= SURE && /\p{L}{2}/u.test(w.ocrText) && checkToken(w.ocrText, dict) === "dictionary").map((w) => plain(w.ocrText));
  if (sure.length < SURE_WORDS) return true;
  const pool = hw.map(plain);
  let kept = 0;
  for (const t of sure) {
    const i = pool.indexOf(t);
    if (i >= 0) (kept++, pool.splice(i, 1));
  }
  return kept >= sure.length * SURE_KEPT;
}
export function preferHandwriting(ocrWords: readonly Word[], handwriting: string, dict: Dictionary | null | undefined, pairs?: WordPairs | null, from: "local" | "server" = "local"): boolean {
  const hw = handwriting.trim().split(/\s+/).filter(Boolean);
  if (!hw.length || !dict || isBabble(handwriting)) return false; // no word list: nothing to judge by, keep what OCR read
  const ocrChars = ocrWords.reduce((n, w) => n + w.ocrText.length, 0);
  const hwChars = hw.reduce((n, t) => n + t.length, 0);
  const [shortest, longest] = LENGTH_RANGE[from];
  if (hwChars < ocrChars * shortest || hwChars > ocrChars * longest + 2) return false;
  if (!keepsSureWords(ocrWords, hw, dict)) return false;
  const ocr = ocrWords.map((w) => w.ocrText);
  const before = wordLikeness(ocr, dict), after = wordLikeness(hw, dict);
  if (pairs) {
    const isWord = (w: string) => dict.has(w);
    const ahead = lineScore(handwriting, pairs, isWord) - lineScore(ocr.join(" "), pairs, isWord);
    if (ahead <= -PAIRS_MARGIN) return false;
    if (ahead >= PAIRS_MARGIN && after >= before) return true;
  }
  return after > before + 0.15 || (after > before && agreement(ocr, hw) >= 0.5);
}

/**
 * When the whole reading isn't kept but the two readers agree on most of the
 * line, the model's word is taken for each OCR non-word it lines up with one
 * to one, if it is a real word ("Yeady" → "ready"). Null when nothing changes.
 */
export function fixWordsFrom(page: PageOcr, line: Line, handwriting: string, dict: Dictionary): PageOcr | null {
  const byId = new Map(page.words.map((w) => [w.id, w]));
  const ws = line.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
  const hw = handwriting.trim().split(/\s+/).filter(Boolean);
  const ocr = ws.map((w) => w.ocrText);
  if (agreement(ocr, hw) < 0.5) return null;
  const fixed = new Map<string, Word>();
  for (const [i, j] of pairsOf(ocr, hw)) {
    const w = ws[i]!, t = hw[j]!;
    if (isNonWord(w.ocrText, dict) && checkToken(t, dict) === "dictionary")
      fixed.set(w.id, { ...w, ocrText: t, alternatives: [w.ocrText, ...w.alternatives.filter((a) => a !== t)], scores: { ocr: HANDWRITING_CONFIDENCE, final: HANDWRITING_CONFIDENCE }, handwritten: true });
  }
  return fixed.size ? { ...page, words: page.words.map((w) => fixed.get(w.id) ?? w) } : null;
}

/**
 * Background read as text (grain, shadows, the edge of a table): a short
 * "line" OCR was very unsure of, which the handwriting model sees no words
 * in (it babbles), or reads as something else that is no better; or, for a
 * row of a handwritten list (`row`), any row OCR was unsure of throughout
 * that the model babbles on. Such lines are dropped, as "Not text" would;
 * the page's pixels don't change.
 */
export function isNoise(ocrWords: readonly Word[], handwriting: string, dict: Dictionary, row = false): boolean {
  // A row of a handwritten list both readers make nothing of (a hand, a shadow, a doodle): at any length.
  if (row && ocrWords.length && isBabble(handwriting) && ocrWords.every((w) => w.scores.ocr < ROW_NOISE_CONFIDENCE)) return true;
  if (!ocrWords.length || ocrWords.length > NOISE_WORDS || ocrWords.some((w) => w.scores.ocr >= NOISE_CONFIDENCE)) return false;
  if (isBabble(handwriting)) return true;
  // Junk can spell short words ("in the"): what tells it apart is that the two readers disagree.
  const hw = handwriting.trim().split(/\s+/).filter(Boolean);
  return !preferHandwriting(ocrWords, handwriting, dict) && agreement(ocrWords.map((w) => w.ocrText), hw) < 0.5;
}
const NOISE_CONFIDENCE = 0.3, NOISE_WORDS = 3, ROW_NOISE_CONFIDENCE = 0.5;

/** Removes a line and its words. */
export function withoutLine(page: PageOcr, line: Line): PageOcr {
  const gone = new Set(line.wordIds);
  return { ...page, words: page.words.filter((w) => !gone.has(w.id)), lines: page.lines.filter((l) => l.id !== line.id) };
}

/** Index pairs (OCR word, other word) that line up one to one: matches, and equal-length runs between them. */
function pairsOf(a: readonly string[], b: readonly string[]): [number, number][] {
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const x = a.map(norm), y = b.map(norm);
  const L = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i]![j] = x[i] && x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: [number, number][] = [];
  let i = 0, j = 0, ri: number[] = [], rj: number[] = [];
  const flush = () => {
    if (ri.length === rj.length) ri.forEach((p, k) => out.push([p, rj[k]!]));
    ri = [];
    rj = [];
  };
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] && x[i] === y[j]) {
      flush();
      out.push([i++, j++]);
    } else if (j < y.length && (i === x.length || L[i]![j + 1]! >= L[i + 1]![j]!)) rj.push(j++);
    else ri.push(i++);
  }
  flush();
  return out;
}

/** Share of OCR's words the other reading has too, in order (case and punctuation ignored). */
export function agreement(a: readonly string[], b: readonly string[]): number {
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const x = a.map(norm).filter(Boolean), y = b.map(norm).filter(Boolean);
  if (!x.length) return 0;
  let prev = new Array<number>(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const row = [0];
    for (let j = 1; j <= y.length; j++) row[j] = x[i - 1] === y[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, row[j - 1]!);
    prev = row;
  }
  return prev[y.length]! / x.length;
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

/** Engine confidence given to handwriting words when OCR read the line much the same way: the checks decide what to underline. */
const HANDWRITING_CONFIDENCE = 0.8;
/** …and when it didn't: the model alone can make up fluent words that aren't there, so they stay underlined to be checked. */
const UNCONFIRMED_CONFIDENCE = 0.5;

/** The confidence to give a handwriting reading of a line OCR read as `ocr`. */
export function handwritingConfidence(ocr: readonly string[], handwriting: string): number {
  return agreement(ocr, handwriting.trim().split(/\s+/).filter(Boolean)) >= 0.5 ? HANDWRITING_CONFIDENCE : UNCONFIRMED_CONFIDENCE;
}

/**
 * A row OCR found no words in (crossed out, or faint): the handwriting
 * reading is kept when it reads as words, not babble, and isn't far longer
 * than the row has room for. Kept as unconfirmed (underlined).
 */
export function readsAsWords(handwriting: string, dict: Dictionary, row: { width: number; height: number }): boolean {
  const tokens = handwriting.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length || isBabble(handwriting) || wordLikeness(tokens, dict) < 0.5) return false;
  const letters = tokens.reduce((n, t) => n + t.length, 0);
  return letters <= (row.width / Math.max(1, row.height)) * 3 + 2;
}

/**
 * Replaces a line's words with the handwriting reading. Word boxes come from
 * `splitIntoWords` (crop pixels) moved to the page; the old words are dropped.
 */
export function withHandwriting(page: PageOcr, line: Line, text: string, boxes: readonly BBox[], crop: BBox, confidence = HANDWRITING_CONFIDENCE): PageOcr {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const words: Word[] = tokens.map((t, i) => ({
    id: `${line.id}-hw${i}`,
    lineId: line.id,
    ocrText: t,
    alternatives: [],
    review: "pending",
    scores: { ocr: confidence, final: confidence },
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
