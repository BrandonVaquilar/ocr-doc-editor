import { bucketFor, reviewQueue } from "../core/confidence";
import type { ConfidenceBucket, DocumentOcr, Line, PageOcr, Word } from "../core/types";

/**
 * Review stage logic, no DOM: which words to ask about, in what order, and
 * how a decision changes the stored OCR result. The OCR reading (`ocrText`)
 * is never overwritten; a correction goes in `correctedText`.
 */
export interface ReviewItem {
  page: number;
  wordId: string;
}

export const REVIEW_BUCKETS = ["low", "medium", "medium-high"] as const satisfies readonly ConfidenceBucket[];
export type ReviewBucket = (typeof REVIEW_BUCKETS)[number];

/** Every pending word below "high", across all pages: lowest bucket first, then lowest score. */
export function reviewItems(result: DocumentOcr): ReviewItem[] {
  const all = result.pages.flatMap((p) => p.words.map((w) => ({ ...w, _page: p.index })));
  return reviewQueue(all).map((w) => ({ page: w._page, wordId: w.id }));
}

/** Pending words left in each bucket, for the progress counter. */
export function pendingByBucket(result: DocumentOcr): Record<ReviewBucket, number> {
  const out: Record<ReviewBucket, number> = { low: 0, medium: 0, "medium-high": 0 };
  for (const p of result.pages) {
    for (const w of p.words) {
      const b = bucketFor(w.scores.final);
      if (w.review === "pending" && b !== "high") out[b]++;
    }
  }
  return out;
}

export function findItem(result: DocumentOcr, item: ReviewItem): { page: PageOcr; word: Word; line?: Line } | undefined {
  const page = result.pages.find((p) => p.index === item.page);
  const word = page?.words.find((w) => w.id === item.wordId);
  if (!page || !word) return undefined;
  return { page, word, line: page.lines.find((l) => l.id === word.lineId) };
}

/** Text a word shows now: the correction if there is one, else what OCR read. */
export const currentText = (w: Word): string => w.correctedText ?? w.ocrText;

/**
 * Applies the user's answer for one word. The same text as OCR read means
 * "accepted"; anything else is a correction. Empty text is not allowed
 * (deleting words is an editor action, not a review answer).
 */
export function decide(result: DocumentOcr, item: ReviewItem, text: string): DocumentOcr {
  const t = text.trim();
  if (!t) throw new Error("A reviewed word can't be empty");
  return updateWord(result, item, (w) =>
    t === w.ocrText ? { ...w, review: "accepted", correctedText: undefined } : { ...w, review: "corrected", correctedText: t },
  );
}

/** Puts a word back to "pending" (Back, then change of mind). */
export function reopen(result: DocumentOcr, item: ReviewItem): DocumentOcr {
  return updateWord(result, item, (w) => ({ ...w, review: "pending", correctedText: undefined }));
}

function updateWord(result: DocumentOcr, item: ReviewItem, f: (w: Word) => Word): DocumentOcr {
  let found = false;
  const pages = result.pages.map((p) =>
    p.index !== item.page
      ? p
      : {
          ...p,
          words: p.words.map((w) => {
            if (w.id !== item.wordId) return w;
            found = true;
            const next = f(w);
            if (next.correctedText === undefined) delete next.correctedText;
            return next;
          }),
        },
  );
  if (!found) throw new Error(`No word ${item.wordId} on page ${item.page}`);
  return { ...result, pages };
}
