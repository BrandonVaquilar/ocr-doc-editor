import { intersection } from "../core/geometry";
import type { BBox, FontMatch, Line, LineAlignment, PageOcr, Word } from "../core/types";
import { alignLine } from "../layout/alignment";

/**
 * How a page's edits are drawn, without any pixels. Per line with an edit:
 * - the old ink of each edited word is covered with the paper colour and the
 *   new text is drawn in the line's font, on its baseline and tilt;
 * - when the new text is wider or narrower, the rest of the line moves over:
 *   the following words are moved as original pixels (never redrawn), so the
 *   spacing stays natural;
 * - logos, seals and signatures are never painted over.
 * The original page is never changed; painter.ts draws these plans on top.
 */
export interface TextOp {
  wordId: string;
  text: string;
  /** Left edge of the new ink, and its baseline. */
  x: number;
  baselineY: number;
  /** Horizontal squeeze (1 = natural), only when a line would run off the page. */
  squeeze: number;
}

/** Original pixels of a word, moved `dx` along the line. */
export interface MoveOp {
  wordId: string;
  from: BBox;
  dx: number;
}

export interface LinePlan {
  lineId: string;
  font: FontMatch;
  skewDeg: number;
  /** Rotation centre of the line: its left edge on the baseline. */
  origin: { x: number; y: number };
  /** Regions to fill with paper first (old ink of edited and moved words). */
  covers: BBox[];
  texts: TextOp[];
  moves: MoveOp[];
  /** Logos, seals and signatures nearby: never painted over. */
  keep: BBox[];
  /** The first edited word: paper and ink colours are sampled around it. */
  sampleWordId: string;
}

/** Width (page px) of `text`'s ink in `font`; the painter measures with the canvas. */
export type Measure = (text: string, font: FontMatch) => number;

/** Words whose text changed: corrections that differ from what OCR read. */
export const isEdited = (w: Word) => w.correctedText !== undefined && w.correctedText !== w.ocrText;

/** Movement smaller than this (page px) is not worth moving pixels for. */
const MIN_MOVE = 0.5;
/** New text narrower than this share of its natural width is not squeezed further. */
const MIN_SQUEEZE = 0.75;

export function planEdits(page: PageOcr, measure: Measure): LinePlan[] {
  const byId = new Map(page.words.map((w) => [w.id, w]));
  const pageFont = commonFont(page.lines);
  const plans: LinePlan[] = [];
  for (const line of page.lines) {
    const words = line.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w).sort((a, b) => a.bbox.x - b.bbox.x);
    if (!words.some(isEdited)) continue;
    const align: LineAlignment = line.alignment ?? alignLine(line, words, null)!;
    const font = line.font ?? pageFont ?? { family: "Liberation Sans", weight: 400, italic: false, sizePx: Math.max(6, align.capHeight / 0.72), score: 0 };
    const size = font.sizePx;
    const tan = Math.tan((align.skewDeg * Math.PI) / 180);
    const origin = { x: line.bbox.x, y: align.baselineY };
    // Positions are along the line (rotated back to flat): x as on the page, baseline = origin.y.
    const flatY = (w: Word) => w.bbox.y - tan * (w.bbox.x - origin.x);
    const top = (w: Word) => Math.min(flatY(w), origin.y - align.capHeight) - 2;
    const bottom = (w: Word) => Math.max(flatY(w) + w.bbox.height, origin.y + 0.22 * size) + 2;
    const band = (w: Word, x: number, width: number): BBox => ({ x: x - 2, y: top(w), width: width + 4, height: bottom(w) - top(w) });

    // Natural widths; squeeze edited texts only if the line would run off the page.
    const natural = new Map(words.filter((w) => isEdited(w) && w.correctedText).map((w) => [w.id, measure(w.correctedText!, font)]));
    const growth = words.reduce((s, w) => s + (natural.has(w.id) ? natural.get(w.id)! - w.bbox.width : 0), 0);
    const last = words.at(-1)!;
    const overflow = last.bbox.x + last.bbox.width + growth - (page.widthPx - 4);
    const grown = [...natural.values()].reduce((s, v) => s + v, 0);
    const squeeze = overflow > 0 && grown > 0 ? Math.max(MIN_SQUEEZE, 1 - overflow / grown) : 1;

    const plan: LinePlan = { lineId: line.id, font, skewDeg: align.skewDeg, origin, covers: [], texts: [], moves: [], keep: [], sampleWordId: words.find(isEdited)!.id };
    let dx = 0;
    for (const [i, w] of words.entries()) {
      if (isEdited(w) && !w.correctedText) {
        // Removed: cover it and close up the space after it.
        plan.covers.push(band(w, w.bbox.x, w.bbox.width));
        const after = words[i + 1];
        dx -= w.bbox.width + (after ? Math.max(0, after.bbox.x - (w.bbox.x + w.bbox.width)) : 0);
      } else if (isEdited(w)) {
        const width = natural.get(w.id)! * squeeze;
        plan.covers.push(band(w, w.bbox.x, w.bbox.width));
        plan.texts.push({ wordId: w.id, text: w.correctedText!, x: w.bbox.x + dx, baselineY: origin.y, squeeze });
        plan.covers.push(band(w, w.bbox.x + dx, width)); // where the new text goes (may be wider)
        dx += width - w.bbox.width;
      } else if (Math.abs(dx) >= MIN_MOVE) {
        const from = band(w, w.bbox.x, w.bbox.width);
        plan.covers.push(from);
        plan.moves.push({ wordId: w.id, from, dx });
      }
    }
    const reach = plan.covers.reduce((u, b) => ({ x0: Math.min(u.x0, b.x), x1: Math.max(u.x1, b.x + b.width + Math.max(0, dx)) }), { x0: Infinity, x1: -Infinity });
    const area: BBox = { x: reach.x0, y: origin.y - align.capHeight - size, width: reach.x1 - reach.x0, height: align.capHeight + 2 * size };
    plan.keep = page.preserved.map((r) => r.bbox).filter((b) => intersection(b, area) > 0);
    plans.push(plan);
  }
  return plans;
}

function commonFont(lines: readonly Line[]): FontMatch | null {
  const fonts = lines.map((l) => l.font).filter((f): f is FontMatch => !!f);
  if (!fonts.length) return null;
  const key = (f: FontMatch) => `${f.family}|${f.weight}|${f.italic}`;
  const count = new Map<string, number>();
  for (const f of fonts) count.set(key(f), (count.get(key(f)) ?? 0) + 1);
  const [top] = [...count.entries()].sort((a, b) => b[1] - a[1])[0]!;
  return fonts.find((f) => key(f) === top)!;
}

export type Rgb = [number, number, number];

/**
 * Paper and ink colours around a word, from RGBA pixels of a region
 * (`inner` is the word's box inside it): paper = the median of the lighter
 * half of the ring around the word; ink = the median of the darkest pixels
 * inside it. So a patch on yellowed or grey fax paper matches its page.
 */
export function sampleColors(img: { data: ArrayLike<number>; width: number; height: number }, inner: BBox): { paper: Rgb; ink: Rgb } {
  const ring: number[][] = [], inside: number[][] = [];
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const px = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
      const isInside = x >= inner.x && x < inner.x + inner.width && y >= inner.y && y < inner.y + inner.height;
      (isInside ? inside : ring).push(px);
    }
  const lum = (p: number[]) => 0.299 * p[0]! + 0.587 * p[1]! + 0.114 * p[2]!;
  const pick = (pxs: number[][], from: number, to: number): Rgb | null => {
    if (!pxs.length) return null;
    const s = [...pxs].sort((a, b) => lum(a) - lum(b));
    const part = s.slice(Math.floor(s.length * from), Math.max(Math.floor(s.length * from) + 1, Math.floor(s.length * to)));
    const med = (c: number) => {
      const v = part.map((p) => p[c]!).sort((a, b) => a - b);
      return v[v.length >> 1]!;
    };
    return [med(0), med(1), med(2)];
  };
  const paper = pick(ring, 0.5, 1) ?? pick(inside, 0.7, 1) ?? [255, 255, 255];
  let ink = pick(inside, 0, 0.1) ?? [30, 30, 30];
  // No visible ink (e.g. the word was faint): a dark grey that reads on this paper.
  if (lum(paper) - lum(ink) < 40) ink = [30, 30, 30];
  return { paper, ink };
}
