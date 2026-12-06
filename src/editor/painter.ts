import type { FontMatch, PageLook, PageOcr } from "../core/types";
import { cleanImage } from "./clean";
import { faceFile } from "../fonts/catalog";
import { faceName } from "../fonts/shape";
import { planEdits, sampleColors, type LinePlan } from "./patch";

/**
 * Paints edits over a drawn page (see patch.ts for what is drawn where):
 * old ink is covered with the paper colour sampled around it, the rest of the
 * line moves over as original pixels, and the new text is drawn in the line's
 * matched font, on its baseline and tilt, in the scan's ink colour. Logos,
 * seals and signatures are clipped out. The page itself is never changed.
 */
const cssFont = (font: FontMatch, sizePx: number) => `${sizePx}px "${faceName(faceOf(font))}"`;
const faceOf = (f: FontMatch) => ({ family: f.family, weight: (f.weight >= 600 ? 700 : 400) as 400 | 700, italic: f.italic });

export function createPainter(baseUrl: string = document.baseURI) {
  const loading = new Map<string, Promise<void>>();
  const probe = document.createElement("canvas").getContext("2d")!;

  /** Loads a bundled face under its own name (the same names as the font matcher), once. */
  function ensureFont(font: FontMatch): Promise<void> {
    const face = faceOf(font);
    const name = faceName(face);
    let p = loading.get(name);
    if (!p) {
      const file = faceFile(face.family, face.weight, face.italic) ?? faceFile("Liberation Sans", face.weight, false)!;
      const ff = new FontFace(name, `url(${new URL(file, baseUrl).href})`);
      document.fonts.add(ff);
      p = ff.load().then(() => undefined);
      p.catch(() => loading.delete(name));
      loading.set(name, p);
    }
    return p;
  }

  const measure = (text: string, font: FontMatch) => {
    probe.font = cssFont(font, font.sizePx);
    const m = probe.measureText(text);
    return m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  };

  /**
   * Draws the page as the user set it up: edits first (on the page as
   * scanned), then the look (clean up). `canvas` holds the original page
   * drawn at any scale.
   */
  async function paint(page: PageOcr, canvas: HTMLCanvasElement, look: PageLook & { edits?: boolean } = {}): Promise<void> {
    if (look.edits !== false) await paintEdits(page, canvas);
    if (look.clean) cleanCanvas(page, canvas);
  }

  async function paintEdits(page: PageOcr, canvas: HTMLCanvasElement): Promise<void> {
    if (!page.words.some((w) => w.correctedText !== undefined && w.correctedText !== w.ocrText)) return;
    const fonts = [...new Set(page.lines.map((l) => l.font).filter((f): f is FontMatch => !!f))];
    await Promise.all([...fonts.map(ensureFont), ensureFont({ family: "Liberation Sans", weight: 400, italic: false, sizePx: 10, score: 0 })]);
    const plans = planEdits(page, measure);
    if (!plans.length) return;
    // The untouched page, for moving words as original pixels.
    const original = document.createElement("canvas");
    original.width = canvas.width;
    original.height = canvas.height;
    original.getContext("2d")!.drawImage(canvas, 0, 0);
    const ctx = canvas.getContext("2d")!;
    const scale = canvas.width / page.widthPx;
    const byId = new Map(page.words.map((w) => [w.id, w]));
    for (const plan of plans) paintLine(ctx, original, plan, scale, byId.get(plan.texts[0]!.wordId)!.bbox);
  }

  return { paint, ensureFont };
}

/** Kinds of preserved region that stay exactly as scanned (frames and rules may surround text, which is cleaned). */
const UNTOUCHED = new Set(["logo", "seal", "stamp", "signature", "graphic"]);

function cleanCanvas(page: PageOcr, canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  cleanImage(img, {
    scale: canvas.width / page.widthPx,
    words: page.words.map((w) => w.bbox),
    keep: page.preserved.filter((r) => UNTOUCHED.has(r.kind)).map((r) => r.bbox),
  });
  ctx.putImageData(img, 0, 0);
}

function paintLine(ctx: CanvasRenderingContext2D, original: HTMLCanvasElement, plan: LinePlan, scale: number, sampleAt: { x: number; y: number; width: number; height: number }) {
  // Colours from around the first edited word, on the original.
  const pad = 6;
  const sx = Math.max(0, Math.floor((sampleAt.x - pad) * scale)), sy = Math.max(0, Math.floor((sampleAt.y - pad) * scale));
  const sw = Math.max(1, Math.min(original.width - sx, Math.ceil((sampleAt.width + 2 * pad) * scale)));
  const sh = Math.max(1, Math.min(original.height - sy, Math.ceil((sampleAt.height + 2 * pad) * scale)));
  const { paper, ink } = sampleColors(original.getContext("2d")!.getImageData(sx, sy, sw, sh), {
    x: Math.round(pad * scale), y: Math.round(pad * scale), width: Math.round(sampleAt.width * scale), height: Math.round(sampleAt.height * scale),
  });

  ctx.save();
  // Never paint over logos, seals or signatures (page coordinates).
  ctx.beginPath();
  ctx.rect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (const k of plan.keep) ctx.rect(k.x * scale, k.y * scale, k.width * scale, k.height * scale);
  ctx.clip("evenodd");

  // Work along the line: page px, origin on the line's baseline at its left edge, rotated with the line.
  const θ = (plan.skewDeg * Math.PI) / 180;
  ctx.scale(scale, scale);
  ctx.translate(plan.origin.x, plan.origin.y);
  ctx.rotate(θ);
  const local = (x: number, y: number) => [x - plan.origin.x, y - plan.origin.y] as const;

  // 1. Paper over the old ink (edited words, and words that move).
  ctx.fillStyle = `rgb(${paper.join(" ")})`;
  for (const c of plan.covers) {
    const [x, y] = local(c.x, c.y);
    ctx.fillRect(x, y, c.width, c.height);
  }
  // 2. Words that move: their original pixels, shifted along the line.
  for (const m of plan.moves) {
    const [x, y] = local(m.from.x, m.from.y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + m.dx, y, m.from.width, m.from.height);
    ctx.clip();
    ctx.translate(m.dx, 0);
    ctx.rotate(-θ);
    ctx.translate(-plan.origin.x, -plan.origin.y);
    ctx.scale(1 / scale, 1 / scale);
    ctx.drawImage(original, 0, 0);
    ctx.restore();
  }
  // 3. The new text, in the line's font and the scan's ink colour.
  ctx.fillStyle = `rgb(${ink.join(" ")})`;
  ctx.font = cssFont(plan.font, plan.font.sizePx);
  ctx.textBaseline = "alphabetic";
  for (const t of plan.texts) {
    const m = ctx.measureText(t.text);
    ctx.save();
    ctx.translate(local(t.x, t.baselineY)[0], 0);
    ctx.scale(t.squeeze, 1);
    ctx.fillText(t.text, m.actualBoundingBoxLeft, 0); // so the ink starts where the old ink did
    ctx.restore();
  }
  ctx.restore();
}
