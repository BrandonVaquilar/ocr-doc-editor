/**
 * Where pdf.js loads its worker and data from. All served by this app
 * (copied by scripts/copy-assets.mjs), never from a CDN, so the strict CSP holds.
 */
export interface PdfAssetUrls {
  workerSrc: string;
  cMapUrl: string;
  standardFontDataUrl: string;
  iccUrl: string;
  wasmUrl: string;
}

export function pdfAssetUrls(baseUrl: string): PdfAssetUrls {
  const base = new URL("pdfjs/", baseUrl).href;
  return {
    workerSrc: `${base}pdf.worker.min.mjs`,
    cMapUrl: `${base}cmaps/`,
    standardFontDataUrl: `${base}standard_fonts/`,
    iccUrl: `${base}iccs/`,
    wasmUrl: `${base}wasm/`,
  };
}
