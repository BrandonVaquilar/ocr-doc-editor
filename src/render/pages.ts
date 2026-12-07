import type { DocumentKind } from "../library/classify";
import { pdfAssetUrls } from "./pdfAssets";

/**
 * One interface for "a document made of pages", whether it is a PDF or an
 * image. The viewer draws pages with it now; OCR will render at 300 DPI with
 * it next. Pages are drawn on demand, and the original file is never changed.
 */
export interface PageSource {
  readonly pageCount: number;
  /** Page size at scale 1: PDF points (1/72 inch) or image pixels. */
  pageSize(index: number): Promise<{ width: number; height: number }>;
  /** Draws page `index` (0-based) into `canvas` at `scale`, resizing the canvas to fit. */
  render(index: number, canvas: HTMLCanvasElement | OffscreenCanvas, scale: number): Promise<void>;
  /** Whether the page already carries text (a PDF made from a text document); false for images and scans. */
  hasText(index: number): Promise<boolean>;
  close(): void;
}

/** Resolution used for OCR (Phase 2). */
export const OCR_DPI = 300;

/** Scale that renders a page at `dpi`. PDFs are in points (72 per inch); images have no reliable DPI, so they render 1:1. */
export function scaleForDpi(kind: DocumentKind, dpi: number): number {
  return kind === "pdf" ? dpi / 72 : 1;
}

/** Browsers cap canvas size; stay well under the smallest common limit (16384 px per side, ~268 MP area). */
export const MAX_CANVAS_SIDE = 12000;
export const MAX_CANVAS_AREA = 120_000_000;

/** Clamps a requested scale so the canvas stays within browser limits. */
export function clampScale(size: { width: number; height: number }, scale: number): number {
  const bySide = MAX_CANVAS_SIDE / Math.max(size.width, size.height);
  const byArea = Math.sqrt(MAX_CANVAS_AREA / (size.width * size.height));
  return Math.max(0.01, Math.min(scale, bySide, byArea));
}

export async function openPageSource(blob: Blob, kind: DocumentKind): Promise<PageSource> {
  return kind === "pdf" ? openPdf(blob) : openImage(blob);
}

async function openPdf(blob: Blob): Promise<PageSource> {
  // Loaded only when a PDF is opened, so the first screen stays small.
  const pdfjs = await import("pdfjs-dist");
  const urls = pdfAssetUrls(document.baseURI);
  pdfjs.GlobalWorkerOptions.workerSrc = urls.workerSrc;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    cMapUrl: urls.cMapUrl,
    cMapPacked: true,
    standardFontDataUrl: urls.standardFontDataUrl,
    iccUrl: urls.iccUrl,
    wasmUrl: urls.wasmUrl,
    // No XFA forms. pdf.js without its viewer's scripting sandbox never runs JavaScript embedded in a PDF.
    enableXfa: false,
  });
  const doc = await task.promise;

  return {
    pageCount: doc.numPages,
    async pageSize(index) {
      const vp = (await doc.getPage(index + 1)).getViewport({ scale: 1 });
      return { width: vp.width, height: vp.height };
    },
    async render(index, canvas, scale) {
      const page = await doc.getPage(index + 1);
      const s = clampScale(page.getViewport({ scale: 1 }), scale);
      const vp = page.getViewport({ scale: s });
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | null;
      if (!ctx) throw new Error("Canvas 2D context unavailable");
      // White background: scanned PDFs often have none, and OCR expects paper.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas: canvas as HTMLCanvasElement, canvasContext: ctx, viewport: vp }).promise;
    },
    async hasText(index) {
      const content = await (await doc.getPage(index + 1)).getTextContent();
      return content.items.some((it) => "str" in it && it.str.trim() !== "");
    },
    close: () => void task.destroy(),
  };
}

async function openImage(blob: Blob): Promise<PageSource> {
  // "from-image" applies the photo's EXIF orientation, so phone pictures come out upright.
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  return {
    pageCount: 1,
    async pageSize() {
      return { width: bitmap.width, height: bitmap.height };
    },
    async render(_index, canvas, scale) {
      const s = clampScale(bitmap, scale);
      canvas.width = Math.max(1, Math.round(bitmap.width * s));
      canvas.height = Math.max(1, Math.round(bitmap.height * s));
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | null;
      if (!ctx) throw new Error("Canvas 2D context unavailable");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    },
    hasText: async () => false,
    close: () => bitmap.close(),
  };
}

/**
 * The same pages, each turned clockwise by `rotation(index)` degrees: how
 * pages scanned sideways, upside down or crooked are shown, read and
 * exported (the turn OCR found, stored with the page). A turn that isn't a
 * quarter turn grows the page to hold the turned one, with white corners.
 */
function turnedSize(w: number, h: number, deg: number): { width: number; height: number } {
  const a = (deg * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { width: Math.round(w * c + h * s), height: Math.round(w * s + h * c) };
}
export function withRotations(source: PageSource, rotation: (index: number) => number, mirrored: (index: number) => boolean = () => false): PageSource {
  return {
    ...source,
    pageCount: source.pageCount,
    async pageSize(index) {
      const s = await source.pageSize(index);
      return rotation(index) ? turnedSize(s.width, s.height, rotation(index)) : s;
    },
    async render(index, canvas, scale) {
      const turn = ((rotation(index) % 360) + 360) % 360, flip = mirrored(index);
      if (!turn && !flip) return source.render(index, canvas, scale);
      const flat = new OffscreenCanvas(1, 1);
      await source.render(index, flat, scale);
      const size = turnedSize(flat.width, flat.height, turn);
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | null;
      if (!ctx) throw new Error("Canvas 2D context unavailable");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((turn * Math.PI) / 180);
      if (flip) ctx.scale(-1, 1);
      ctx.drawImage(flat, -flat.width / 2, -flat.height / 2);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      flat.width = flat.height = 0;
    },
  };
}
