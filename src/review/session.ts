import { bucketFor, reviewQueue } from "../core/confidence";
import { readingOrder, scorePage, type Checker } from "../verify/lexical";
import { suggest } from "../verify/suggest";
import type { DocumentOcr, Line, PageOcr, Word } from "../core/types";

/**
 * Checking logic, no DOM: which words are uncertain and how a fix changes the
 * stored OCR result. The OCR reading (`ocrText`)
 * is never overwritten; a correction goes in `correctedText`.
 */
export interface ReviewItem {
  page: number;
  wordId: string;
}

/** Every pending word below "high", across all pages: lowest bucket first, then lowest score. */
export function reviewItems(result: DocumentOcr): ReviewItem[] {
  const all = result.pages.flatMap((p) => p.words.map((w) => ({ ...w, _page: p.index })));
  return reviewQueue(all).map((w) => ({ page: w._page, wordId: w.id }));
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
 * (deleting words is an editor action, not a fix).
 */
export function decide(result: DocumentOcr, item: ReviewItem, text: string): DocumentOcr {
  const t = text.trim();
  if (!t) throw new Error("A reviewed word can't be empty");
  return updateWord(result, item, (w) =>
    t === w.ocrText ? { ...w, review: "accepted", correctedText: undefined, correctedAt: undefined } : { ...w, review: "corrected", correctedText: t, correctedAt: new Date().toISOString() },
  );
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
            if (next.correctedAt === undefined) delete next.correctedAt;
            return next;
          }),
        },
  );
  if (!found) throw new Error(`No word ${item.wordId} on page ${item.page}`);
  return { ...result, pages };
}

const isUncertain = (w: Word) => w.review === "pending" && bucketFor(w.scores.final) !== "high";

/** Uncertain words in reading order, page by page (for "next word to check"). */
export function uncertainInOrder(result: DocumentOcr): ReviewItem[] {
  return result.pages.flatMap((p) => readingOrder(p.lines, p.words).filter(isUncertain).map((w) => ({ page: p.index, wordId: w.id })));
}

/** Other uncertain words that OCR read exactly the same way: likely the same misreading. */
export function sameReading(result: DocumentOcr, item: ReviewItem): ReviewItem[] {
  const found = findItem(result, item);
  if (!found) return [];
  return result.pages.flatMap((p) =>
    p.words
      .filter((w) => w.ocrText === found.word.ocrText && !(p.index === item.page && w.id === item.wordId) && isUncertain(w))
      .map((w) => ({ page: p.index, wordId: w.id })),
  );
}

/**
 * Applies a fix to one word (and optionally others read the same way), then
 * re-checks the pages it touched, so neighbours whose check depends on it
 * (e.g. a capital after a sentence end) are underlined or cleared.
 */
export function applyFix(result: DocumentOcr, items: readonly ReviewItem[], text: string, checker?: Checker | null): DocumentOcr {
  let next = result;
  for (const item of items) next = decide(next, item, text);
  if (!checker) return next;
  const ctx = checker.smart?.(next);
  const touched = new Set(items.map((i) => i.page));
  return { ...next, pages: next.pages.map((p) => (touched.has(p.index) ? { ...p, words: scorePage(p.lines, p.words, checker.dict, ctx) } : p)) };
}

/** The words just before and after a word, in reading order (as currently written). */
export function neighbours(result: DocumentOcr, item: ReviewItem): { prev?: string; next?: string } {
  const page = result.pages.find((p) => p.index === item.page);
  if (!page) return {};
  const ordered = readingOrder(page.lines, page.words);
  const i = ordered.findIndex((w) => w.id === item.wordId);
  const text = (w?: Word) => w && currentText(w);
  return { prev: text(ordered[i - 1]), next: text(ordered[i + 1]) };
}

/**
 * Suggestions for one word, computed now with everything learned so far
 * (the stored ones may predate the user's latest fixes).
 */
export function suggestionsFor(result: DocumentOcr, item: ReviewItem, checker?: Checker | null): string[] {
  const found = findItem(result, item);
  if (!found) return [];
  const { word } = found;
  const stored = [...(word.suggestions ?? []), ...word.alternatives];
  const ctx = checker?.smart?.(result);
  const { prev, next } = neighbours(result, item);
  const fresh = ctx ? suggest(word.ocrText, prev, next, ctx).suggestions.map((s) => s.text) : [];
  return [...new Set([...fresh, ...stored])].filter((s) => s !== currentText(word)).slice(0, 3);
}
