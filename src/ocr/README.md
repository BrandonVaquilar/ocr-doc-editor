# ocr

Wraps Tesseract.js (run in a Web Worker) and maps its output to `core` words, lines and blocks with confidences and alternatives. Imports: `core`, `workers`.

`handwriting.ts` decides which lines to read again as handwriting, which reading to keep, and where each new word sits (ink gaps); `handwritingClient.ts` sends line images to `workers/handwriting.worker.ts` (TrOCR via transformers.js, files served from `public/models/` and `public/ort/`, fetched and SHA-256-checked by `scripts/fetch-models.mjs` from `data/models/*.json`). `light.ts` evens out dim or uneven lighting (photos) before OCR; evenly lit scans are left alone.
