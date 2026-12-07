![OCR Doc Editor. Scans in, editable documents out. Logos, seals and signatures stay as scanned.](docs/branding/overview.svg)

**A browser OCR editor by Brandon Vaquilar: turn a scan into an editable document without losing what makes it the original.**

[Live app](https://ocr.brandonvaquilar.com) · [Screenshots](#screenshots) · [Measured accuracy](#measured-accuracy) · [Run locally](#build-and-run) · [Portfolio](https://brandonvaquilar.com)

Upload scans, photos or whole folders. Each page is read with OCR in the background, and words it isn't sure of are underlined like spelling mistakes. You fix a whole line at a time, and the new words are drawn in the page's own font. Logos, seals, signatures and the rest of the print stay as the original pixels. You can download the result as an edited PDF with a change log, or as an editable Word document.

It runs in your browser with no account and no API keys, and your files stay there. The only exception: small grey images of handwritten lines it's unsure of (never the page or the file) go to a handwriting reader on the site's own server, which keeps nothing. See [docs/SERVER.md](docs/SERVER.md).

## Features

| Feature | Implementation | Where to see it |
| --- | --- | --- |
| Background OCR | Tesseract.js in Web Workers, after despeckling and evening out the light; a progress bar per file | [Upload](#1-upload) |
| Handwriting | Unsure lines are read again by Qwen3-VL-2B on the site's server, or by TrOCR in the browser when the server is busy | `e2e/handwriting-conditions.spec.ts` |
| Checking like a spell checker | Confidence underlines, "Did you mean" suggestions from the document's own words, its subject and earlier fixes, all computed in the browser | [Check](#2-check) |
| Editing in the page's font | Font matching by render-and-compare; only changed words are redrawn, on the original baseline | [Edit](#3-edit) |
| Kept as scanned | Logos, seals and signatures are found from the ink and never edited | `src/layout/preserved.ts` |
| Turned, tilted, mirrored and blurry pages | Text direction and tilt found from the ink; the version that reads best is kept; blurry pages sharpened | [Turned page](#5-turned-page) |
| Export | Edited PDF with a searchable text layer, change log and SHA-256 provenance; Word `.docx`; clean text PDF | [Document](#4-document) |
| Phones | Full-screen viewer, pinch zoom, fix box above the keyboard | `e2e/mobile.spec.ts` |

## Screenshots

These are the real app, captured by `SHOTS=1 pnpm e2e e2e/readme-shots.spec.ts`. The sample is this project's own [MIT License](LICENSE), set as a scanned page in three qualities (clean, office scan and fax) by `pnpm fixtures`. The MIT License has no logo, so the samples carry only a made-up signature and seal, which are kept as scanned.

### 1. Upload

![The library reading three scans of the MIT License, each with a progress bar](docs/images/1-upload.jpg)

Files, folders, nested folders or a `.zip` can be dropped anywhere on the page. The folder structure becomes the library, which is saved in the browser and can be backed up as a `.zip`.

### 2. Check

![A faxed MIT License with underlined words and the box for fixing a line](docs/images/2-check.jpg)

Unsure words are underlined in red, orange or blue by confidence. Clicking one opens its whole line, with the scanned line shown above the text box and suggestions for each unsure word. Enter saves the line and moves to the next one to check.

### 3. Edit

![The faxed license with "BrandonVaquilar" corrected to "Brandon Vaquilar", drawn in the scan's font](docs/images/3-edit.jpg)

The copyright line was retyped to give "BrandonVaquilar" its missing space. The new words are drawn in the matched font and the scan's ink colour, and the rest of the line shifts over as original pixels. "Show original" compares the two, and Undo/Redo step back.

### 4. Document

![The MIT License as an editable document, ready for Word or PDF](docs/images/4-document.jpg)

OCR lines are joined back into headings and paragraphs (the all-caps warranty paragraph included), and the result is editable like a Google Doc. It downloads as Word or as a clean text PDF.

### 5. Turned page

![A license scan uploaded upside down and crooked, and the app showing it upright](docs/images/5-turned.jpg)

On the left is the license scan, uploaded upside down and 6° crooked; on the right is how the app shows and reads it. The same works for sideways and mirrored pages. Underlines, edits and the exported PDF all follow the upright page.

## Measured accuracy

Words read correctly, as recall/precision (%), through the whole app on made-up test documents, each in eight versions:

| Document | original | tilted 8° | 90° | upside down | 270° | mirrored | light blur | heavy blur |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Lease (clean print) | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 52/72 |
| Invoice (scan with stamp and logo) | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 5/15 |
| Lease (fax, mono font, static) | 96/99 | 95/96 | 96/99 | 96/99 | 96/99 | 96/99 | 95/97 | 6/7 |

Synthetic handwritten notes, read through the whole app: neat 100%, messy 83%, dim room 87%, widely spaced 90%, arm's-length phone photo 100%, two lists side by side 87% of words. Print OCR alone reads 78 / 9 / 48 / 76 / 89% of these notes. These figures are minimums enforced by the test suite, so a change that lowers them fails.

Heavily blurred small print is still mostly unreadable.

## Build and run

Requires Node 24 (see `.nvmrc`) and pnpm 9.

```bash
git clone https://github.com/BrandonVaquilar/ocr-doc-editor.git
cd ocr-doc-editor
pnpm install                          # also enables the pre-commit secret check
pnpm exec playwright install chromium # first time only, for the browser tests
pnpm dev                              # http://127.0.0.1:5173
```

| Command | What it does |
| --- | --- |
| `pnpm test` | Unit tests |
| `pnpm eval` | OCR accuracy on the synthetic fixtures |
| `pnpm e2e` | Browser tests through the whole app |
| `pnpm lint:deps` | Checks module boundaries (pipeline code never imports UI) |
| `pnpm build` | Static site in `dist/` |

The app works on its own as a static site. The optional server handwriting reader (a hardened Node service with a pinned model, request checks and rate limits) is in `server/`, with install steps in [docs/SERVER.md](docs/SERVER.md).

## Source organization

| Path | Purpose |
| --- | --- |
| `src/core/` | Domain types, confidence buckets, hashing, audit trail (no DOM) |
| `src/library/`, `src/storage/` | Folder tree mirroring the upload; IndexedDB storage |
| `src/render/`, `src/ingest/` | PDF and image pages (pdf.js), drawn at any scale, turned upright |
| `src/ocr/` | Preprocessing, Tesseract wrapper, handwriting re-read, job queue |
| `src/layout/` | Text vs preserved regions, columns of handwriting, orientation and tilt, line alignment |
| `src/fonts/`, `src/verify/` | Font matching, render-and-compare, word checks and suggestions |
| `src/review/`, `src/editor/` | Underlines and line fixing; edits drawn over the page |
| `src/document/`, `src/export/` | Paragraphs and headings; PDF, Word and backup export |
| `src/workers/`, `src/ui/`, `src/app/` | Web Workers, UI components, bootstrap and the OCR runner |
| `server/` | Optional handwriting reader service and its hardened deploy |
| `tests/fixtures/`, `e2e/` | Synthetic documents with ground truth; browser tests |
| `docs/` | [Architecture](docs/ARCHITECTURE.md), [roadmap](docs/ROADMAP.md), [server](docs/SERVER.md) |

Pipeline modules are plain TypeScript on image buffers, with no DOM, so they run in workers, in Node and in tests. CI enforces those boundaries.

## Next steps

- Render pages in a worker and cache them, so large PDFs never block the page.
- Search the OCR text across the whole library.
- Password-protected backups and PDFs.

## Privacy and responsible use

This repo is public and holds no keys. A pre-commit hook and CI (a repo script and gitleaks) block `.env` files and secrets. Test documents are made up; no real person's documents are in the repo.

The tool is for correcting and reusing **your own** documents. Each project keeps the original file's SHA-256 hash and a log of changes, and both travel with the export. Don't use it to pass off an edited document as an unaltered original.

## License and references

[MIT](LICENSE).

Bundled at build time:
- The English word list from [SCOWL](http://wordlist.aspell.net/) (via `wordlist-english`), with its copyright notice in `public/dict/COPYRIGHT-SCOWL.txt`.
- Word-pair counts derived from [Tatoeba](https://tatoeba.org)'s English sentences (CC BY 2.0 FR, credit: Tatoeba contributors) and US Census Bureau name lists (public domain). See `data/pairs/SOURCES.md`.
- Open-license fonts in `public/fonts/`, each with its license.

Libraries: [Tesseract.js](https://github.com/naptha/tesseract.js) · [pdf.js](https://mozilla.github.io/pdf.js/) · [pdf-lib](https://pdf-lib.js.org/) · [transformers.js](https://huggingface.co/docs/transformers.js) · [Qwen3-VL](https://huggingface.co/Qwen)
