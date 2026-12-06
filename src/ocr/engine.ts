import type { Line, Word } from "../core/types";
import { ocrAssetOptions, type OcrAssetOptions } from "./assets";
import { fromTesseract, type TesseractPage } from "./fromTesseract";

/** Engine and model id stored with every result. */
export const ENGINE_ID = "tesseract.js@7/eng-4.0.0_best_int";

export interface OcrEngine {
  recognize(image: Blob, idPrefix?: string): Promise<{ lines: Line[]; words: Word[] }>;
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
    async recognize(image, idPrefix = "") {
      const { data } = await worker.recognize(image, {}, { blocks: true });
      return fromTesseract(data as unknown as TesseractPage, idPrefix);
    },
    terminate: async () => {
      await worker.terminate();
    },
  };
}
