/// <reference lib="webworker" />
import type { Line, Word } from "../core/types";
import { FONT_CATALOG } from "../fonts/catalog";
import { canvasRenderer, faceName, fontMetrics, MATCH_FACES, type Context2D, type TextRenderer } from "../fonts/shape";
import { alignLines } from "../layout/alignment";
import { inkComponents, type InkComponent } from "../layout/components";
import { cleanGray, grayToRgba } from "../ocr/preprocess";
import { shapeEvidence } from "../verify/readings";

/**
 * Runs OCR preprocessing off the main thread and encodes the result as PNG
 * (the format Tesseract reads fastest from a Blob), so the page never freezes.
 * Also returns the page's ink components, which layout uses to find logos,
 * seals and signatures.
 *
 * With `keep`, the cleaned page stays here until a "shape" request (or
 * "release"): once OCR has read the page, its fonts are matched, its lines
 * aligned, and the uncertain words' readings are drawn and compared with it
 * (render-and-compare).
 */
export type PreprocessRequest =
  | { kind: "prepare"; id: number; rgba: ArrayBuffer; width: number; height: number; keep: boolean }
  | { kind: "shape"; id: number; page: number; baseUrl: string; lines: Line[]; words: Word[] }
  | { kind: "release"; id: number; page: number };
export type PreprocessResponse =
  | { id: number; png: Blob; ink: InkComponent[] }
  | { id: number; lines: Line[]; words: Word[] }
  | { id: number; error: string };

/** Cleaned pages waiting for their shape request; a few at most (oldest dropped). */
const kept = new Map<number, { gray: Uint8ClampedArray; width: number; height: number }>();
const MAX_KEPT = 4;
let fonts: Promise<TextRenderer> | null = null;

const post = (m: PreprocessResponse) => (self as unknown as Worker).postMessage(m);

function loadFonts(baseUrl: string): Promise<TextRenderer> {
  fonts ??= Promise.all(
    MATCH_FACES.map((face) => {
      const file = FONT_CATALOG.find((f) => f.family === face.family)!.faces.find((f) => f.weight === face.weight && f.italic === face.italic)!.file;
      // Each face under its own name, so the renderer never mixes up weights.
      const ff = new FontFace(faceName(face), `url(${new URL(file, baseUrl).href})`);
      (self as unknown as WorkerGlobalScope).fonts.add(ff);
      return ff.load();
    }),
  )
    .then(() => canvasRenderer((w, h) => new OffscreenCanvas(w, h).getContext("2d") as unknown as Context2D, faceName))
    .catch((err: unknown) => {
      fonts = null;
      throw err;
    });
  return fonts;
}

self.onmessage = async (e: MessageEvent<PreprocessRequest>) => {
  const m = e.data;
  try {
    if (m.kind === "release") return void kept.delete(m.page);
    if (m.kind === "shape") {
      const page = kept.get(m.page);
      kept.delete(m.page);
      if (!page) throw new Error("page no longer kept");
      const render = await loadFonts(m.baseUrl);
      const out = shapeEvidence(page, m.lines, m.words, render);
      // Line heights from the matched font (more exact than word boxes on a noisy scan).
      const lines = alignLines(out.lines, out.words, (l) => (l.font ? fontMetrics(render, l.font) : null));
      return post({ id: m.id, lines, words: out.words });
    }
    const { id, rgba, width, height, keep } = m;
    const gray = cleanGray(new Uint8ClampedArray(rgba), width, height);
    const ink = inkComponents(gray, width, height);
    const out = grayToRgba(gray);
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.putImageData(new ImageData(out as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    const png = await canvas.convertToBlob({ type: "image/png" });
    if (keep) {
      kept.set(id, { gray, width, height });
      while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
    }
    post({ id, png, ink });
  } catch (err) {
    post({ id: m.id, error: String(err) });
  }
};
