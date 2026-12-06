import type { BBox, Line, Word } from "../core/types";
import { ocrAssetOptions, type OcrAssetOptions } from "./assets";
import { fromTesseract, type TesseractPage } from "./fromTesseract";

/** Engine and model id stored with every result. */
export const ENGINE_ID = "tesseract.js@7/eng-4.0.0_best_int";

export interface OcrEngine {
  /** Reads the image, or only `rect` of it (boxes stay in the image's pixels). */
  recognize(image: Blob, idPrefix?: string, rect?: BBox): Promise<{ lines: Line[]; words: Word[] }>;
  terminate(): Promise<void>;
}

/**
 * One Tesseract worker (its own Web Worker + WASM). Loaded on first use, so
 * the app starts fast; all files come from this site (see assets.ts).
 */
export async function createOcrEngine(options: OcrAssetOptions = ocrAssetOptions(document.baseURI)): Promise<OcrEngine> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, options);
  return {
    async recognize(image, idPrefix = "", rect) {
      const options = rect ? { rectangle: { left: rect.x, top: rect.y, width: rect.width, height: rect.height } } : {};
      const { data } = await worker.recognize(image, options, { blocks: true });
      return fromTesseract(data as unknown as TesseractPage, idPrefix);
    },
    terminate: async () => {
      await worker.terminate();
    },
  };
}
