/**
 * Where the OCR engine loads its files from. Everything is served by this app
 * (copied by scripts/copy-ocr-assets.mjs), never from a CDN: versions stay
 * pinned, the strict CSP holds, and the app can work offline later.
 */
export interface OcrAssetOptions {
  workerPath: string;
  corePath: string;
  langPath: string;
  /** false: load the worker from its URL instead of a blob: URL, so CSP needs no blob: workers. */
  workerBlobURL: false;
  /** Tesseract's default caches language data in IndexedDB; keep it, it's local. */
  cacheMethod: "write";
}

export function ocrAssetOptions(baseUrl: string): OcrAssetOptions {
  const base = new URL("ocr/", baseUrl).href;
  return {
    workerPath: `${base}worker.min.js`,
    corePath: `${base}core/`,
    langPath: `${base}lang`,
    workerBlobURL: false,
    cacheMethod: "write",
  };
}

export const SUPPORTED_LANGUAGES = ["eng"] as const;
