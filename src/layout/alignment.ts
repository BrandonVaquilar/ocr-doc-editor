import { hasDescender, isXHeightOnly } from "../core/glyphs";
import type { Line, LineAlignment, Word } from "../core/types";

/**
 * Line alignment: where each line's baseline runs, how tall its small letters
 * and capitals are, and how much it is tilted. Edited text is drawn on these,
 * so it sits exactly where the original sat.
 *
 * The baseline is fitted through the bottoms of words without descenders
 * (least squares, refitted without outliers), so it follows a skewed scan.
 * Heights come from the matched font when there is one (`metrics`), else
 * from the word boxes.
 */
export const ALIGN_ID = "align-v1";

/** Tilt beyond this is more likely a bad fit than a skewed scan. */
const MAX_SKEW_DEG = 5;
/** Bottoms further than this from the fit (px) are dropped and the fit redone. */
const OUTLIER_PX = 2.5;

export type LineMetrics = (line: Line) => { xHeight: number; capHeight: number } | null;

export function alignLines(lines: readonly Line[], words: readonly Word[], metrics?: LineMetrics): Line[] {
  const byId = new Map(words.map((w) => [w.id, w]));
  return lines.map((line) => {
    const ws = line.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
    const alignment = alignLine(line, ws, metrics?.(line) ?? null);
    return alignment ? { ...line, alignment } : line;
  });
}

export function alignLine(line: Line, ws: readonly Word[], fromFont: { xHeight: number; capHeight: number } | null): LineAlignment | null {
  if (!ws.length) return null;
  const flat = ws.filter((w) => !hasDescender(w.ocrText));
  const use = flat.length ? flat : ws;
  // Points: each word's bottom at its centre.
  let pts = use.map((w) => ({ x: w.bbox.x + w.bbox.width / 2, y: w.bbox.y + w.bbox.height }));
  let fit = fitLine(pts);
  const kept = pts.filter((p) => Math.abs(p.y - (fit.a + fit.b * p.x)) <= OUTLIER_PX);
  if (kept.length >= 2 && kept.length < pts.length) {
    pts = kept;
    fit = fitLine(pts);
  }
  const x0 = line.bbox.x;
  const heights = fromFont ?? measured(ws);
  return {
    baselineY: +(fit.a + fit.b * x0).toFixed(1),
    xHeight: +heights.xHeight.toFixed(1),
    capHeight: +heights.capHeight.toFixed(1),
    skewDeg: +((Math.atan(fit.b) * 180) / Math.PI).toFixed(2),
  };
}

/** Baseline y at page x, from a line's alignment (baselineY is at the line's left edge). */
export function baselineAt(line: Line, x: number): number | null {
  const a = line.alignment;
  if (!a) return null;
  return a.baselineY + Math.tan((a.skewDeg * Math.PI) / 180) * (x - line.bbox.x);
}

/** y = a + b·x; flat (median) when the points can't define a tilt. */
function fitLine(pts: readonly { x: number; y: number }[]): { a: number; b: number } {
  const n = pts.length;
  const span = n ? Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x)) : 0;
  if (n < 3 || span < 200) return { a: median(pts.map((p) => p.y)), b: 0 };
  const mx = pts.reduce((s, p) => s + p.x, 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n;
  let sxy = 0, sxx = 0;
  for (const p of pts) (sxy += (p.x - mx) * (p.y - my)), (sxx += (p.x - mx) ** 2);
  let b = sxx ? sxy / sxx : 0;
  const max = Math.tan((MAX_SKEW_DEG * Math.PI) / 180);
  if (Math.abs(b) > max) b = 0; // not a believable tilt: keep the line flat
  return { a: b ? my - b * mx : median(pts.map((p) => p.y)), b };
}

/** Heights from the boxes: x-height from words of only small letters, cap height from capitalised words. */
function measured(ws: readonly Word[]): { xHeight: number; capHeight: number } {
  const x = ws.filter((w) => isXHeightOnly(w.ocrText)).map((w) => w.bbox.height);
  const cap = ws.filter((w) => /^[A-Z]/.test(w.ocrText) && !hasDescender(w.ocrText)).map((w) => w.bbox.height);
  const tall = ws.filter((w) => !hasDescender(w.ocrText)).map((w) => w.bbox.height);
  const capHeight = cap.length ? median(cap) : tall.length ? Math.max(...tall) : median(ws.map((w) => w.bbox.height));
  const xHeight = x.length ? median(x) : capHeight * 0.7;
  return { xHeight, capHeight };
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}
