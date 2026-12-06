import type { Line, Word } from "../core/types";
import { compareReadings, matchPageFonts, type GrayPage, type TextRenderer } from "../fonts/shape";
import { bucketFor } from "../core/confidence";

/**
 * Readings worth drawing and comparing with the scan for an uncertain word:
 * what OCR read (first) and the suggestions.
 *
 * Measured on the fax and left out on purpose, because the pixels can't
 * settle them reliably at fax resolution:
 * - end punctuation: a drawn comma matches a scanned period about as well as
 *   a drawn period does (the tail is lost in the blur), so "due," vs "due.";
 * - first-letter case: "Will" won over "will", but "Handling" also beat the
 *   correct "handling", and Chromium and Node disagreed on the margins.
 */
export function readingsFor(w: Word, max = 6): string[] {
  return [...new Set([w.ocrText, ...(w.suggestions ?? [])])].slice(0, max);
}

/** Words worth the drawing: still pending and not read with high confidence. */
export const needsReadings = (w: Word) => w.review === "pending" && bucketFor(w.scores.final) !== "high";

/**
 * Matches the page's fonts and scores the readings of its uncertain words
 * against the scan. Returns the lines with their font and the words with
 * `shapes`; scores themselves are set by `scorePage`.
 */
export function shapeEvidence<W extends Word>(page: GrayPage, lines: readonly Line[], words: readonly W[], render: TextRenderer): { lines: Line[]; words: W[] } {
  const fonts = matchPageFonts(page, lines, words, render);
  const candidates = new Map(words.filter(needsReadings).map((w) => [w.id, readingsFor(w)]));
  const shapes = compareReadings(page, lines, words, fonts, candidates, render);
  return {
    lines: lines.map((l) => {
      const font = fonts.lines.get(l.id);
      return font ? { ...l, font } : l;
    }),
    words: words.map((w) => {
      const s = shapes.get(w.id);
      return s ? { ...w, shapes: s } : w;
    }),
  };
}
