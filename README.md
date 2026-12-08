![OCR Doc Editor. Scans in, editable documents out. Logos, seals and signatures stay as scanned.](docs/branding/overview.svg)

**A browser-based OCR editor by Brandon Vaquilar, for fixing scanned documents without retyping them.**

[Live app](https://ocr.brandonvaquilar.com) · [Walkthrough](#walkthrough) · [Build instructions](#build-and-run) · [Portfolio](https://brandonvaquilar.com)

OCR Doc Editor reads scanned PDFs and photos, underlines the words it is unsure of like a spell checker, and redraws only the words you change, in the page's own font. Letterheads, seals, signatures and untouched print stay as the original pixels. It is built with TypeScript, Tesseract.js and Web Workers, so a whole folder of scans reads in the background while you work.

![A 19-second walkthrough: three scans read in the background, a misread name fixed in the scan's font, then the clean page opened as a document](docs/images/walkthrough.gif)

## Features

| Feature | Implementation |
| --- | --- |
| Reading | Pages rendered at 300 DPI, cleaned up, then read by Tesseract.js in Web Workers |
| Handwriting | Unsure handwritten lines re-read by a dedicated handwriting model |
| Layout | Logos, seals, signatures and rules detected and kept as scanned; page turn and tilt corrected |
| Checking | Words scored against a dictionary, dates, amounts and the document's own vocabulary |
| Fonts | Fonts rendered and compared with the scan, so edits match the print |
| Editing | Edits drawn over the original page on its baseline, with undo, redo and "Show original" |
| Export | Edited PDF with a searchable text layer, Word `.docx`, or a clean text PDF |

## Walkthrough

The sample document is this repository's own [MIT License](LICENSE), set as a scanned page at three qualities: clean, office scan and fax.

### Reading a folder of scans

![Three scans of the MIT License being read in the background, each with its own progress bar](docs/images/1-upload.jpg)

Drop files, folders or a `.zip`, and the folder structure becomes the library. The first document can be opened while the rest are still reading.

### Checking like a spell checker

![The faxed license with uncertain words underlined, and the fix box open on the copyright line](docs/images/2-check.jpg)

Uncertain words are underlined by confidence. Clicking one opens the whole line, with a close-up of the scan above it and suggested fixes.

### Fixing it in the page's font

![The copyright line after the fix, with "Brandon Vaquilar" drawn in the fax's monospace font](docs/images/3-edit.jpg)

The corrected name is drawn in the font and ink colour matched to that line. Enter saves the line and moves to the next one to check.

### Back to a document

![The clean license rebuilt as an editable document with a heading and paragraphs](docs/images/4-document.jpg)

The Document view rebuilds headings and paragraphs from the page, ready to edit and download as Word or PDF.

### Pages that come in crooked

![The license scan uploaded upside down and 6° off, next to the app showing it upright](docs/images/5-turned.jpg)

Sideways, upside-down, tilted and mirrored pages are turned upright before reading.

## Measured accuracy

Words read correctly (recall/precision %) on synthetic test documents:

| Document | Original | Tilted 8° | Upside down | Mirrored | Light blur |
| --- | --- | --- | --- | --- | --- |
| Lease (clean print) | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 |
| Invoice (stamp and logo) | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 |
| Lease (fax) | 96/99 | 95/96 | 96/99 | 96/99 | 95/97 |

These numbers are minimums in the test suite, so a change that lowers any of them fails CI.

## Build and run

Requires Node 24 (see `.nvmrc`) and pnpm 9.

```bash
git clone https://github.com/BrandonVaquilar/ocr-doc-editor.git
cd ocr-doc-editor
pnpm install
pnpm dev
```

Then open http://127.0.0.1:5173.

| Command | What it does |
| --- | --- |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm e2e` | Browser tests through the whole app (Playwright; run `pnpm exec playwright install chromium` once first) |
| `pnpm eval` | OCR accuracy against the synthetic test documents |
| `pnpm build` | Static site in `dist/` |
| `pnpm preview` | Serve the production build locally |

## Regenerate the screenshots

```bash
SHOTS=1 pnpm e2e e2e/readme-shots.spec.ts
bash scripts/walkthrough-gif.sh
```

The screenshots and walkthrough GIF are captured from the real app running the sample documents.

## Source organization

| Path | Purpose |
| --- | --- |
| `src/ocr/`, `src/workers/` | Image cleanup, OCR and the background job queue |
| `src/layout/` | Preserved regions, orientation and tilt, line alignment |
| `src/verify/`, `src/fonts/` | Word checks, suggestions and font matching |
| `src/review/`, `src/editor/` | Underlines, the line fix box and edits drawn over the page |
| `src/document/`, `src/export/` | Paragraphs and headings; PDF, Word and backup export |
| `src/library/`, `src/storage/` | Folder library and saving in the browser |
| `src/ui/`, `src/app/` | Interface components and app startup |
| `tests/`, `e2e/` | Synthetic test documents, unit tests and browser tests |

## Next steps

- Faster loading for very large PDFs.
- Search across every document in the library.
- Support for password-protected PDFs.

## License and references

[MIT](LICENSE).

- English word list from [SCOWL](http://wordlist.aspell.net/), with its notice in `public/dict/COPYRIGHT-SCOWL.txt`.
- Word-pair counts from [Tatoeba](https://tatoeba.org) sentences (CC BY 2.0 FR) and US Census Bureau name lists. See `data/pairs/SOURCES.md`.
- Open-license fonts in `public/fonts/`, each with its license.
- Libraries: [Tesseract.js](https://github.com/naptha/tesseract.js), [pdf.js](https://mozilla.github.io/pdf.js/), [pdf-lib](https://pdf-lib.js.org/), [transformers.js](https://huggingface.co/docs/transformers.js).
