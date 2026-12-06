import { bucketFor } from "../../src/core/confidence";
import { area, coveredBy, inflate, intersection } from "../../src/core/geometry";
import type { BBox, PreservedRegion, Word } from "../../src/core/types";

export interface TruthWord { text: string; line: number; bbox: BBox; font?: { family: string; weight: number; italic: boolean; sizePx: number } }
export interface TruthDoc {
  name: string;
  synthetic: true;
  words: TruthWord[];
  lines?: { baselineY: number; words: number[] }[];
  preserved: { kind: string; bbox: BBox }[];
}

/** Edit distance between two sequences (characters or words). */
export function levenshtein<T>(a: readonly T[], b: readonly T[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/** Character error rate: edits needed / characters in the truth. */
export function cer(truth: string, ocr: string): number {
  return truth.length ? levenshtein([...truth], [...ocr]) / truth.length : ocr.length ? 1 : 0;
}

/** Word error rate: word edits needed / words in the truth. */
export function wer(truth: string, ocr: string): number {
  const t = truth.split(/\s+/).filter(Boolean);
  const o = ocr.split(/\s+/).filter(Boolean);
  return t.length ? levenshtein(t, o) / t.length : o.length ? 1 : 0;
}

export function iou(a: BBox, b: BBox): number {
  const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = x * y;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

const center = (b: BBox) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const contains = (outer: BBox, p: { x: number; y: number }) =>
  p.x >= outer.x && p.x <= outer.x + outer.width && p.y >= outer.y && p.y <= outer.y + outer.height;

export interface ConfidenceReport {
  /** Share of OCR words placed in the "high" bucket (auto-accepted, not asked about). */
  autoAccepted: number;
  /** Of words placed in the "high" bucket (auto-accepted), the share that are correct. */
  highPrecision: number;
  /** Of wrong words, the share that the review stage will ask about (not "high"). */
  errorRecall: number;
  wrongWords: number;
  /** Correct words that still get underlined (not "high"): the user's wasted clicks. */
  falseAlarms: number;
  /** OCR words found inside logos, seals or signatures. The layout stage must drop these. */
  preservedLeaks: number;
}

/** Matches OCR words to truth words by box overlap, then scores the confidence buckets. */
export function confidenceReport(truth: TruthDoc, words: readonly Word[]): ConfidenceReport {
  let high = 0, highCorrect = 0, wrong = 0, wrongFlagged = 0, leaks = 0, falseAlarms = 0;
  for (const w of words) {
    // Rules and frames don't count: text may sit on or inside them.
    if (truth.preserved.some((p) => p.kind !== "rule" && contains(p.bbox, center(w.bbox)))) {
      leaks++;
      continue;
    }
    let best: TruthWord | undefined;
    let bestIou = 0.3;
    for (const t of truth.words) {
      const v = iou(t.bbox, w.bbox);
      if (v > bestIou) [best, bestIou] = [t, v];
    }
    const correct = best?.text === w.ocrText;
    const isHigh = bucketFor(w.scores.final) === "high";
    if (isHigh) {
      high++;
      if (correct) highCorrect++;
    }
    if (correct && !isHigh) falseAlarms++;
    if (!correct) {
      wrong++;
      if (!isHigh) wrongFlagged++;
    }
  }
  return {
    autoAccepted: words.length ? high / words.length : 0,
    highPrecision: high ? highCorrect / high : 1,
    errorRecall: wrong ? wrongFlagged / wrong : 1,
    wrongWords: wrong,
    falseAlarms,
    preservedLeaks: leaks,
  };
}

/** Truth text in reading order: words joined by spaces, lines by newlines. */
export function truthText(truth: TruthDoc): string {
  const lines: string[][] = [];
  for (const w of truth.words) (lines[w.line] ??= []).push(w.text);
  return lines.filter(Boolean).map((l) => l.join(" ")).join("\n");
}

export interface LayoutReport {
  /** Truth logos, seals, signatures and rules that a detected region covers. */
  regionsFound: number;
  regionRecall: number;
  /** Detected regions that match no truth region. */
  extraRegions: number;
  /** Truth text words that a detected (non-rule) region would drop. Must stay 0. */
  wordsLost: number;
}

export function layoutReport(truth: TruthDoc, detected: readonly PreservedRegion[]): LayoutReport {
  // Truth boxes include some margin around the ink, so a detected region matches
  // when it lies inside the truth box and fills a fair part of it.
  const inside = (d: BBox, t: BBox) => coveredBy(d, inflate(t, 2)) >= 0.8; // 2 px: layout works on a 2 px grid
  const found = truth.preserved.filter((t) => detected.some((d) => inside(d.bbox, t.bbox) && intersection(d.bbox, t.bbox) >= 0.3 * area(t.bbox))).length;
  const extra = detected.filter((d) => !truth.preserved.some((t) => inside(d.bbox, t.bbox))).length;
  const blocking = detected.filter((d) => d.kind !== "rule");
  const lost = truth.words.filter((w) => blocking.some((d) => coveredBy(w.bbox, d.bbox) >= 0.5)).length;
  return {
    regionsFound: found,
    regionRecall: truth.preserved.length ? found / truth.preserved.length : 1,
    extraRegions: extra,
    wordsLost: lost,
  };
}
