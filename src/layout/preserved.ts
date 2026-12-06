import { area, coveredBy, inflate, intersection, median, union } from "../core/geometry";
import type { BBox, Line, PreservedKind, PreservedRegion, Word } from "../core/types";
import type { InkComponent } from "./components";

/**
 * Finds ink that is not text (logos, seals, signatures, rules) and removes the
 * "words" OCR read inside it. Those regions stay as original pixels: they are
 * never repainted, moved or offered for review.
 *
 * Heuristics, tuned on the synthetic fixtures (`pnpm eval` checks them):
 * - Body text height is the median height of confidently read words.
 * - A rule is a long, thin component.
 * - A graphic is a component at least twice as tall as body text. Graphics
 *   that touch or nearly touch are merged (a seal's ring and its star, the
 *   strokes of a signature).
 * - A box drawn around text (a frame or table cell) is kept like a rule: its
 *   lines stay as pixels, the words inside stay text. It is recognised by
 *   holding several confident words of normal size (or many letters of
 *   handwriting rows, when they are known). A blob that one
 *   confident heading word explains is text.
 * - Kind "rule" covers rules and frames: text may sit on or inside them, so
 *   they never remove words.
 */
export const LAYOUT_ID = "ink-components-v1";

const CONFIDENT = 0.75;

export interface LayoutOptions {
  /** A graphic is at least this many body-text heights tall. */
  minGraphicHeight?: number;
  /** If confident words cover more than this share of a graphic, it's a frame around text. */
  maxTextCover?: number;
  /** …or if it holds at least this many confident words of normal size. */
  minFramedWords?: number;
  /**
   * Letters known from elsewhere (rows of handwriting found from the ink, see
   * columns.ts), which OCR may have read with no confidence: a graphic
   * holding many of them is a frame around text too (a hand holding the
   * note, a box drawn around a list).
   */
  letters?: readonly BBox[];
}

/** A graphic holding this many known letters is a frame around text. */
const FRAMED_LETTERS = 12;

export function bodyTextHeight(words: readonly Word[], components: readonly InkComponent[]): number {
  const confident = words.filter((w) => w.scores.final >= CONFIDENT && w.ocrText.length > 1).map((w) => w.bbox.height);
  if (confident.length >= 5) return median(confident);
  // Little or no text: fall back to the typical size of small ink blobs (letters).
  const small = components.map((c) => c.bbox.height).filter((h) => h >= 6 && h <= 120);
  return small.length ? median(small) * 1.3 : 30;
}

export function findPreservedRegions(
  components: readonly InkComponent[],
  words: readonly Word[],
  page: { width: number; height: number },
  opts: LayoutOptions = {},
): PreservedRegion[] {
  const { minGraphicHeight = 2, maxTextCover = 0.3, minFramedWords = 6, letters = [] } = opts;
  const textH = bodyTextHeight(words, components);
  const regions: { kind: PreservedKind; bbox: BBox; ink: number }[] = [];

  // Rules: long and thin, horizontal or vertical.
  const thin = Math.max(4, textH * 0.2);
  const isRule = (b: BBox) => (b.height <= thin && b.width >= textH * 4) || (b.width <= thin && b.height >= textH * 4);
  for (const c of components) if (isRule(c.bbox)) regions.push({ kind: "rule", bbox: c.bbox, ink: c.ink });

  // Graphics: tall components, minus page borders, merged when close.
  let groups = components
    .filter((c) => !isRule(c.bbox) && c.bbox.height >= textH * minGraphicHeight)
    .filter((c) => !(c.bbox.width > page.width * 0.8 && c.bbox.height > page.height * 0.8))
    .map((c) => ({ bbox: c.bbox, ink: c.ink }));
  const gap = textH * 0.5;
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        if (intersection(inflate(groups[i]!.bbox, gap), groups[j]!.bbox) > 0) {
          groups[i] = { bbox: union(groups[i]!.bbox, groups[j]!.bbox), ink: groups[i]!.ink + groups[j]!.ink };
          groups.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  // Ink inside a graphic belongs to it (letters around a seal's ring, a logo's wordmark).
  groups = groups.map((g) => ({
    bbox: g.bbox,
    ink: g.ink + components.filter((c) => c.bbox.height < textH * minGraphicHeight && coveredBy(c.bbox, g.bbox) > 0.9).reduce((s, c) => s + c.ink, 0),
  }));

  for (const g of groups) {
    const confident = words.filter((w) => w.scores.final >= CONFIDENT && coveredBy(w.bbox, g.bbox) > 0.5);
    // A large heading explains the blob: it's text. A single big letter is
    // more likely a monogram logo, and anything over 3× body height a graphic.
    if (confident.some((w) => w.ocrText.length > 1 && w.bbox.height <= textH * 3 && coveredBy(g.bbox, w.bbox) > 0.7)) continue;
    // A frame or table cell around ordinary text: keep its lines as pixels
    // (like a rule) but leave the words inside as text.
    const normal = confident.filter((w) => w.bbox.height <= textH * 1.6);
    const textArea = normal.reduce((s, w) => s + intersection(w.bbox, g.bbox), 0);
    const framedLetters = letters.filter((b) => coveredBy(b, g.bbox) > 0.9).length;
    if (normal.length >= minFramedWords || textArea / area(g.bbox) > maxTextCover || framedLetters >= FRAMED_LETTERS) {
      regions.push({ kind: "rule", bbox: g.bbox, ink: g.ink });
      continue;
    }
    regions.push({ kind: guessKind(g.bbox, g.ink), bbox: g.bbox, ink: g.ink });
  }

  return regions.map((r, i) => ({ id: `r${i}`, kind: r.kind, bbox: r.bbox, locked: true as const }));
}

/** Best guess only; every kind is preserved the same way. */
function guessKind(b: BBox, ink: number): PreservedKind {
  const aspect = b.width / b.height;
  const density = ink / area(b);
  if (aspect >= 2.2) return "signature";
  if (aspect > 0.75 && aspect < 1.33 && density < 0.3) return "seal";
  return "logo";
}

/**
 * Removes words that are mostly inside a preserved region (not rules: text can
 * sit on a line). Lines that lose all their words are removed; others get a
 * new box around the words they keep.
 */
export function dropWordsInPreserved<L extends Line, W extends Word>(
  lines: readonly L[],
  words: readonly W[],
  regions: readonly PreservedRegion[],
): { lines: L[]; words: W[]; dropped: W[] } {
  const blocking = regions.filter((r) => r.kind !== "rule");
  const dropped = words.filter((w) => blocking.some((r) => coveredBy(w.bbox, r.bbox) >= 0.5));
  if (!dropped.length) return { lines: [...lines], words: [...words], dropped };
  const gone = new Set(dropped.map((w) => w.id));
  const kept = words.filter((w) => !gone.has(w.id));
  const byId = new Map(kept.map((w) => [w.id, w]));
  const outLines: L[] = [];
  for (const l of lines) {
    const ids = l.wordIds.filter((id) => byId.has(id));
    if (!ids.length) continue;
    if (ids.length === l.wordIds.length) outLines.push(l);
    else outLines.push({ ...l, wordIds: ids, bbox: ids.map((id) => byId.get(id)!.bbox).reduce(union) });
  }
  return { lines: outLines, words: kept, dropped };
}
