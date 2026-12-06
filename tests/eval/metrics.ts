import { bucketFor } from "../../src/core/confidence";
import type { BBox, Word } from "../../src/core/types";

export interface TruthWord { text: string; line: number; bbox: BBox }
export interface TruthDoc {
  name: string;
  synthetic: true;
  words: TruthWord[];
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
  /** OCR words found inside logos, seals or signatures. The layout stage must drop these. */
  preservedLeaks: number;
}

/** Matches OCR words to truth words by box overlap, then scores the confidence buckets. */
export function confidenceReport(truth: TruthDoc, words: readonly Word[]): ConfidenceReport {
  let high = 0, highCorrect = 0, wrong = 0, wrongFlagged = 0, leaks = 0;
  for (const w of words) {
    if (truth.preserved.some((p) => contains(p.bbox, center(w.bbox)))) {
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
    preservedLeaks: leaks,
  };
}

/** Truth text in reading order: words joined by spaces, lines by newlines. */
export function truthText(truth: TruthDoc): string {
  const lines: string[][] = [];
  for (const w of truth.words) (lines[w.line] ??= []).push(w.text);
  return lines.filter(Boolean).map((l) => l.join(" ")).join("\n");
}
