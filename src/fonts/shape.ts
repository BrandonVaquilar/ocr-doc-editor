import type { BBox, FontMatch, Line, Word } from "../core/types";
import { hasDescender } from "../core/glyphs";
import { FONT_CATALOG } from "./catalog";

/**
 * Render-and-compare: draw text in a bundled font and measure how well it
 * covers the ink on the scan. Used to pick each page's font (and each line's
 * size and weight), and to choose between readings OCR can't tell apart from
 * spelling alone ("due," vs "due.", "will" vs "Will").
 *
 * Pure and canvas-agnostic: the caller passes a `TextRenderer` (OffscreenCanvas
 * in the browser worker, @napi-rs/canvas in Node), so this runs in tests.
 */

/** An ink image, tight around the ink. */
export interface Mask {
  width: number;
  height: number;
  /** Ink amount per pixel, 0 (paper) to 1 (full ink). */
  data: Float32Array;
  /** Row of the text baseline, counted from the mask's top (can be ≥ height when nothing descends). */
  baseline: number;
}

export interface FaceId {
  family: string;
  weight: 400 | 700;
  italic: boolean;
}

/** Draws `text` at `sizePx` and returns its tight ink mask, or null if nothing was drawn. */
export type TextRenderer = (text: string, face: FaceId, sizePx: number) => Mask | null;

/** The page as the despeckled grayscale image OCR saw (0 = black). */
export interface GrayPage {
  gray: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

/** Upright faces tried when matching a page. Italic is left for later (rare in body text). */
export const MATCH_FACES: readonly FaceId[] = FONT_CATALOG.flatMap((f) =>
  ([400, 700] as const).map((weight) => ({ family: f.family, weight, italic: false })),
);

/** Search window when aligning a rendering with the scan, in pixels. */
const SHIFT = 3;
const REF_SIZE = 100;

// ---------------------------------------------------------------------------
// Similarity

/**
 * The page's ink inside `box` (baseline given relative to the page). Darkness
 * is scaled to the crop's own darkest strokes, so faint fax print and solid
 * laser print compare alike.
 */
export function scanMask(page: GrayPage, box: BBox, baselineY: number): Mask {
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(page.width, Math.ceil(box.x + box.width)), y1 = Math.min(page.height, Math.ceil(box.y + box.height));
  const width = Math.max(0, x1 - x0), height = Math.max(0, y1 - y0);
  const data = new Float32Array(width * height);
  const hist = new Uint32Array(256);
  for (let y = 0; y < height; y++) {
    const row = (y0 + y) * page.width + x0;
    for (let x = 0; x < width; x++) {
      const dark = 255 - page.gray[row + x]!;
      data[y * width + x] = dark;
      hist[dark]!++;
    }
  }
  // Full ink = the darkness of the darkest 3% of pixels (strokes), at least a third of black.
  let n = 0, full = 255;
  const target = Math.max(1, Math.round(data.length * 0.03));
  for (let d = 255; d >= 0; d--) if ((n += hist[d]!) >= target) { full = d; break; }
  full = Math.max(full, 85);
  const paper = full * 0.25; // light speckle and haze count as paper
  for (let i = 0; i < data.length; i++) data[i] = Math.min(1, Math.max(0, (data[i]! - paper) / (full - paper)));
  return { width, height, data, baseline: baselineY - y0 };
}



/** Leftmost column with solid ink, or -1 if none. */
function inkLeft(m: Mask): number {
  for (let x = 0; x < m.width; x++) for (let y = 0; y < m.height; y++) if (m.data[y * m.width + x]! >= 0.5) return x;
  return -1;
}

/** Softens a mask (two 3×3 box blurs ≈ a small Gaussian), so a pixel or two of misplacement or noise costs little. */
function soften(m: Mask): Float32Array {
  const { width: w, height: h } = m;
  let a = m.data;
  for (let pass = 0; pass < 2; pass++) {
    const b = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx >= 0 && xx < w) sum += a[yy * w + xx]!;
          }
        }
        b[y * w + x] = sum / 9;
      }
    a = b;
  }
  return a;
}

/**
 * How well `drawn` matches `scan` (0–1): the overlap of the two softened ink
 * images (soft Dice), at the best small shift around baseline + left-edge
 * alignment. Softening makes it robust to blur and speckle on poor scans.
 */
export function similarity(scan: Mask, drawn: Mask, shiftY = SHIFT): number {
  const sLeft = inkLeft(scan), dLeft = inkLeft(drawn);
  if (sLeft < 0 || dLeft < 0) return 0;
  const S = soften(scan), D = soften(drawn);
  let sSum = 0, dSum = 0;
  for (const v of S) sSum += v;
  for (const v of D) dSum += v;
  // drawn (x, y) lands on scan (x + ox, y + oy)
  const ox0 = sLeft - dLeft, oy0 = Math.round(scan.baseline - drawn.baseline);
  let best = 0;
  for (let dy = -shiftY; dy <= shiftY; dy++)
    for (let dx = -SHIFT; dx <= SHIFT; dx++) {
      const ox = ox0 + dx, oy = oy0 + dy;
      const yA = Math.max(0, oy), yB = Math.min(scan.height, drawn.height + oy);
      const xA = Math.max(0, ox), xB = Math.min(scan.width, drawn.width + ox);
      let both = 0;
      for (let y = yA; y < yB; y++) {
        const sr = y * scan.width, dr = (y - oy) * drawn.width - ox;
        for (let x = xA; x < xB; x++) both += Math.min(S[sr + x]!, D[dr + x]!);
      }
      const f = (2 * both) / (sSum + dSum);
      if (f > best) best = f;
    }
  return best;
}

// ---------------------------------------------------------------------------
// Line geometry


/** The line's baseline: the bottom of its words that have no descenders (median), else of all words. */
export function baselineOf(words: readonly Word[]): number {
  const flat = words.filter((w) => !hasDescender(w.ocrText)).map((w) => w.bbox.y + w.bbox.height);
  const all = flat.length ? flat : words.map((w) => w.bbox.y + w.bbox.height);
  return median(all);
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/** The band of the page a word's letters can occupy, around the line's baseline. */
function wordBand(w: Word, baseline: number, size: number): BBox {
  const top = Math.min(w.bbox.y, baseline - size * 0.95);
  const bottom = Math.max(w.bbox.y + w.bbox.height, baseline + size * 0.3);
  const pad = 3;
  return { x: w.bbox.x - pad, y: top - pad, width: w.bbox.width + 2 * pad, height: bottom - top + 2 * pad };
}

/**
 * Font size (px) that makes `text` as wide as the scan's ink, and how well the
 * height then agrees (1 = the same size fits both ways). A wrong family can
 * match the width at some size, but rarely the height too.
 */
function fitSize(render: TextRenderer, text: string, face: FaceId, ink: BBox): { size: number; agree: number } | null {
  const ref = render(text, face, REF_SIZE);
  if (!ref || ref.width < 2 || ref.height < 2) return null;
  const byWidth = (REF_SIZE * ink.width) / ref.width, byHeight = (REF_SIZE * ink.height) / ref.height;
  return { size: byWidth, agree: Math.min(byWidth, byHeight) / Math.max(byWidth, byHeight) };
}

// ---------------------------------------------------------------------------
// Page font

/** Words read confidently enough to measure the font with: plain letters, 3+ long. */
const measurable = (w: Word) => w.scores.final >= 0.9 && /^[A-Za-z]{3,}$/.test(w.ocrText);

export interface PageFonts {
  /** Font per line id (family and weight of the page, size and weight per line). */
  lines: Map<string, FontMatch>;
  /**
   * Scan ink per unit of drawn ink for the same words (≈1 when print and
   * renderer agree; < 1 for faint or thin print). Drawn readings are scaled
   * by it, so a heavier glyph doesn't lose just for being heavier.
   */
  ink: number;
}

const total = (m: Mask) => {
  let t = 0;
  for (const v of m.data) t += v;
  return t;
};

/** The mask with its ink scaled (a copy: rendered masks are cached). */
function scaled(m: Mask, k: number): Mask {
  if (Math.abs(k - 1) < 0.01) return m;
  const data = new Float32Array(m.data.length);
  for (let i = 0; i < data.length; i++) data[i] = Math.min(1, m.data[i]! * k);
  return { ...m, data };
}

/**
 * Picks the page's family by rendering a sample of confident words in every
 * bundled face; then each line's size (from its words' widths) and weight.
 */
export function matchPageFonts(page: GrayPage, lines: readonly Line[], words: readonly Word[], render: TextRenderer, faces: readonly FaceId[] = MATCH_FACES, sample = 24): PageFonts {
  const byId = new Map(words.map((w) => [w.id, w]));
  const lineWords = lines.map((l) => ({ line: l, words: l.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w) }));
  const baselines = new Map(lineWords.map(({ line, words: ws }) => [line.id, baselineOf(ws)]));

  // Score a word in a face, sized to its own width.
  const wordScore = (w: Word, face: FaceId): { score: number; size: number } | null => {
    const fit = fitSize(render, w.ocrText, face, w.bbox);
    if (!fit || fit.size < 6 || fit.size > 400) return null;
    const { size, agree } = fit;
    const drawn = render(w.ocrText, face, size);
    if (!drawn) return null;
    const baseline = baselines.get(w.lineId) ?? w.bbox.y + w.bbox.height;
    return { score: similarity(scanMask(page, wordBand(w, baseline, size), baseline), drawn) * agree * agree, size };
  };

  // 1. Family: the face that fits a spread-out sample of confident words best.
  const candidates = words.filter(measurable);
  const step = Math.max(1, Math.floor(candidates.length / sample));
  const picked = candidates.filter((_, i) => i % step === 0).slice(0, sample);
  const lines_ = new Map<string, FontMatch>();
  if (!picked.length) return { lines: lines_, ink: 1 };
  let bestFace = faces[0]!, bestScore = -1;
  for (const face of faces) {
    let sum = 0;
    for (const w of picked) sum += wordScore(w, face)?.score ?? 0;
    if (sum > bestScore) (bestScore = sum), (bestFace = face);
  }

  // 2. Per line: weight (regular/bold of that family) and size, from its own confident words.
  const weights = faces.filter((f) => f.family === bestFace.family && f.italic === bestFace.italic);
  for (const { line, words: ws } of lineWords) {
    const own = ws.filter(measurable).slice(0, 6);
    if (!own.length) continue;
    let best: { face: FaceId; score: number; size: number } | null = null;
    for (const face of weights) {
      const scored = own.map((w) => wordScore(w, face)).filter((x): x is { score: number; size: number } => !!x);
      if (!scored.length) continue;
      const score = scored.reduce((a, b) => a + b.score, 0) / scored.length;
      if (!best || score > best.score) best = { face, score, size: median(scored.map((s) => s.size)) };
    }
    if (best) lines_.set(line.id, { family: best.face.family, weight: best.face.weight, italic: best.face.italic, sizePx: +best.size.toFixed(1), score: +best.score.toFixed(3) });
  }
  // Lines without confident words: the page's most common font.
  const common = mostCommon([...lines_.values()]);
  if (common) for (const { line } of lineWords) if (!lines_.has(line.id)) lines_.set(line.id, { ...common, score: 0 });
  // Ink calibration: the sample words' scan ink vs their drawing in their line's font.
  const ratios: number[] = [];
  for (const w of picked) {
    const f = lines_.get(w.lineId);
    if (!f) continue;
    const drawn = render(w.ocrText, { family: f.family, weight: f.weight >= 600 ? 700 : 400, italic: f.italic }, f.sizePx);
    const baseline = baselines.get(w.lineId) ?? w.bbox.y + w.bbox.height;
    const scan = scanMask(page, { x: w.bbox.x - 2, y: w.bbox.y - 2, width: w.bbox.width + 4, height: w.bbox.height + 4 }, baseline);
    if (drawn && total(drawn) > 0) ratios.push(total(scan) / total(drawn));
  }
  return { lines: lines_, ink: ratios.length ? Math.min(1.5, Math.max(0.5, median(ratios))) : 1 };
}

function mostCommon(fonts: FontMatch[]): FontMatch | null {
  const count = new Map<string, { n: number; f: FontMatch; sizes: number[] }>();
  for (const f of fonts) {
    const k = `${f.family}|${f.weight}|${f.italic}`;
    const e = count.get(k) ?? { n: 0, f, sizes: [] };
    e.n++;
    e.sizes.push(f.sizePx);
    count.set(k, e);
  }
  const top = [...count.values()].sort((a, b) => b.n - a.n)[0];
  return top ? { ...top.f, sizePx: median(top.sizes) } : null;
}

// ---------------------------------------------------------------------------
// Readings

/**
 * For each word with candidate readings, how well each reading drawn in its
 * line's font matches the scan (0–1). Words on lines without a font are skipped.
 */
export function compareReadings(
  page: GrayPage,
  lines: readonly Line[],
  words: readonly Word[],
  fonts: PageFonts,
  candidates: ReadonlyMap<string, readonly string[]>,
  render: TextRenderer,
): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  const byId = new Map(words.map((w) => [w.id, w]));
  for (const line of lines) {
    const font = fonts.lines.get(line.id);
    if (!font) continue;
    const ws = line.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
    const baseline = baselineOf(ws);
    for (const w of ws) {
      const readings = candidates.get(w.id);
      if (!readings?.length) continue;
      const face: FaceId = { family: font.family, weight: font.weight >= 600 ? 700 : 400, italic: font.italic };
      const band = wordBand(w, baseline, font.sizePx);
      const scan = scanMask(page, band, baseline);
      const scores: Record<string, number> = {};
      for (const text of readings) {
        const drawn = render(text, face, font.sizePx);
        scores[text] = drawn ? +similarity(scan, scaled(drawn, fonts.ink)).toFixed(3) : 0;
      }
      // Readings that differ only in their first letter or two ("will"/"Will", "cach"/"each"):
      // the rest of the word is the same ink, so compare just the start, where they differ.
      const own = readings[0]!;
      for (const text of readings.slice(1)) {
        const local = startDifference(page, band, baseline, own, text, face, font.sizePx, render, fonts.ink);
        if (local !== null) scores[text] = +(scores[own]! + local).toFixed(3);
      }
      out.set(w.id, scores);
    }
  }
  return out;
}

/**
 * How much better `other`'s first letters match the start of the word on the
 * scan than `own`'s do (−1 to 1), or null when the readings differ elsewhere.
 */
function startDifference(page: GrayPage, band: BBox, baseline: number, own: string, other: string, face: FaceId, size: number, render: TextRenderer, ink: number): number | null {
  let same = 0;
  while (same < Math.min(own.length, other.length) && own[own.length - 1 - same] === other[other.length - 1 - same]) same++;
  const a = own.slice(0, own.length - same), b = other.slice(0, other.length - same);
  if (!same || !a || !b || a.length > 2 || b.length > 2) return null;
  const ra = render(a, face, size), rb = render(b, face, size);
  if (!ra || !rb) return null;
  const da = scaled(ra, ink), db = scaled(rb, ink);
  const region = scanMask(page, { ...band, width: 3 + Math.max(da.width, db.width) + 2 }, baseline);
  // The baseline is known here, so only a pixel of vertical play: a capital must not pass for a small letter moved up.
  return similarity(region, db, 1) - similarity(region, da, 1);
}

// ---------------------------------------------------------------------------
// Canvas renderer

/** The parts of a 2D canvas context the renderer uses (OffscreenCanvas and @napi-rs/canvas both have them). */
export interface Context2D {
  font: string;
  fillStyle: unknown;
  textBaseline: string;
  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  getImageData(x: number, y: number, w: number, h: number): { data: ArrayLike<number> };
}

/**
 * A `TextRenderer` on top of a canvas factory. `cssFamily` names the face as
 * it was registered (each face under its own name, so weights never mix up).
 */
export function canvasRenderer(newContext: (width: number, height: number) => Context2D, cssFamily: (face: FaceId) => string): TextRenderer {
  const cache = new Map<string, Mask | null>();
  return (text, face, sizePx) => {
    const key = `${face.family}|${face.weight}|${face.italic}|${sizePx.toFixed(1)}|${text}`;
    if (cache.has(key)) return cache.get(key)!;
    if (cache.size > 2000) cache.clear();
    const probe = newContext(1, 1);
    probe.font = `${sizePx}px "${cssFamily(face)}"`;
    const width = Math.ceil(probe.measureText(text).width + sizePx);
    const height = Math.ceil(sizePx * 2);
    const base = Math.ceil(sizePx * 1.4);
    const ctx = newContext(width, height);
    ctx.font = probe.font;
    ctx.fillStyle = "#000";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(text, Math.ceil(sizePx * 0.5), base);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        if (rgba[(y * width + x) * 4 + 3]! >= 64) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    let mask: Mask | null = null;
    if (x1 >= 0) {
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      const data = new Float32Array(w * h);
      // Solid black and white: renderers differ in anti-aliasing (Chromium draws ~20% more ink than Skia in Node), not in shapes.
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = rgba[((y + y0) * width + x + x0) * 4 + 3]! >= 128 ? 1 : 0;
      mask = { width: w, height: h, data, baseline: base - y0 };
    }
    cache.set(key, mask);
    return mask;
  };
}

/** Registered name of a face, e.g. "Liberation Serif 700". */
export const faceName = (f: FaceId) => `${f.family} ${f.weight}${f.italic ? "i" : ""}`;

/**
 * x-height and cap height (px above the baseline) of a line's matched font,
 * measured by drawing "x" and "H".
 */
export function fontMetrics(render: TextRenderer, font: FontMatch): { xHeight: number; capHeight: number } | null {
  const face: FaceId = { family: font.family, weight: font.weight >= 600 ? 700 : 400, italic: font.italic };
  const x = render("x", face, font.sizePx), H = render("H", face, font.sizePx);
  return x && H ? { xHeight: x.baseline, capHeight: H.baseline } : null;
}
