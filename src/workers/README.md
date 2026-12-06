# workers

Web Worker entry points for heavy work (OCR, font matching) so the UI stays responsive.

- `preprocess.worker.ts`: despeckle, ink components, font matching and render-and-compare.
- `verify.worker.ts`: word checks and suggestions for whole documents.
- `handwriting.worker.ts`: reads line images with the on-device handwriting model.
