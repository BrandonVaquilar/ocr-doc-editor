![OCR Doc Editor. Scans in, editable documents out. Logos, seals and signatures stay as scanned.](docs/branding/overview.svg)

**A browser-based OCR editor by Brandon Vaquilar. Fix a scanned document without retyping it or losing how it looks.**

[Live app](https://ocr.brandonvaquilar.com) · [Walkthrough](#walkthrough) · [Build instructions](#build-and-run) · [Portfolio](https://brandonvaquilar.com)

Fixing one typo in a scanned contract usually means retyping the whole thing. Most OCR tools give you plain text and throw away the page. I wanted an editor that treats the scan as the source of truth. It reads the page, underlines the words it isn't sure of the way a spell checker would, and redraws only the words you change, in the page's own font. Everything else (letterheads, seals, signatures and the untouched print) stays as the original pixels.

It runs in the browser as a static site, with no account and no API keys. OCR runs in Web Workers with Tesseract.js, so a folder of scans reads in the background while you work. Handwriting is the one thing a small browser model handles badly. Lines it can't read are sent to a vision model on my home server as small grey crops, never the whole page, and nothing is kept.

![A 19-second walkthrough: three scans read in the background, a misread name fixed in the scan's font, then the clean page opened as a document](docs/images/walkthrough.gif)

## How it works

| Stage | Implementation | Code |
| --- | --- | --- |
| Reading | Pages rendered at 300 DPI (pdf.js for PDFs), despeckled and evened out, then read by Tesseract.js in Web Workers | `src/ocr/`, `src/workers/` |
| Handwriting | Low-confidence handwritten lines re-read by Qwen3-VL-2B on the server, or by TrOCR in the browser if the server is busy | `src/ocr/`, `server/` |
| Layout | Logos, seals, signatures and rules found from connected ink and marked as never editable; columns, baselines, page turn and tilt | `src/layout/` |
| Checking | Each word scored against a dictionary, dates, amounts and the document's own vocabulary; suggestions ranked by OCR confusion costs and word-pair counts | `src/verify/` |
| Fonts | Candidate fonts rendered and compared with the scan, per page and per line, so edits match the print | `src/fonts/` |
| Editing | Edits stored as data and painted over the read-only page: cover the old word, shift the rest of the line as pixels, draw the new text on the original baseline | `src/editor/` |
| Export | Edited PDF with a searchable text layer and change log, a Word `.docx` built by hand from OOXML, or a clean text PDF | `src/export/` |

Every pipeline stage is plain TypeScript on image buffers with no DOM access. That lets the same code run in workers, in Node and in unit tests, and a dependency check in CI keeps it that way.

## Walkthrough

The sample document is this repository's own [MIT License](LICENSE), set as a scanned page at three qualities (clean, office scan and fax) by `pnpm fixtures`. The screenshots and the walkthrough are taken from the real app by `SHOTS=1 pnpm e2e e2e/readme-shots.spec.ts`; `scripts/walkthrough-gif.sh` then turns the recorded frames into the GIF.

### Reading a folder of scans

![Three scans of the MIT License being read in the background, each with its own progress bar](docs/images/1-upload.jpg)

You can drop files, folders, nested folders or a `.zip`, and the folder structure becomes the library. Each document gets a job in a cancellable queue, so you can open the first file while the rest are still reading. The library, the original files and the OCR results are saved in IndexedDB, and the whole thing can be downloaded as a backup `.zip`.

### Checking like a spell checker

![The faxed license with uncertain words underlined, and the fix box open on the copyright line](docs/images/2-check.jpg)

The fax copy read the name as "BrandanVaquilar", with no space and the wrong vowel, so it's underlined. Underline colour reflects confidence. Clicking one opens the whole line rather than a single word, because OCR mistakes often span word boundaries. A sharp close-up of the scanned line sits above the text box so you never have to hunt for it on the page. Suggestions come from the document's own words, the kind of document it looks like, and the fixes you've already made. All of that runs locally.

### Fixing it in the page's font

![The copyright line after the fix, with "Brandon Vaquilar" drawn in the fax's monospace font](docs/images/3-edit.jpg)

Pressing Enter saves the line and jumps to the next one to check. The corrected name is drawn in the font matched for that line and the scan's ink colour, and the rest of the line moves over as original pixels. "Show original" flips back to the untouched scan, and undo/redo work across every edit. The original file is never modified: its SHA-256 hash and a log of every change travel with the exported PDF.

### Back to a document

![The clean license rebuilt as an editable document with a heading and paragraphs](docs/images/4-document.jpg)

The Document view joins OCR lines back into headings and paragraphs. It removes line-end hyphens and page breaks and leaves out rules and page numbers. Telling an all-caps warranty paragraph from a run of headings took some care. The result can be edited directly and downloaded as Word or a text PDF.

### Pages that come in crooked

![The license scan uploaded upside down and 6° off, next to the app showing it upright](docs/images/5-turned.jpg)

Phone photos arrive sideways, upside down, tilted or mirrored. The runner reads the page as it is first, and if enough confident dictionary words come back, it stops there. That keeps the common case free. Otherwise it works out which way the lines run from the ink, tries only the turns that fit, measures the tilt, and keeps a version only if it reads clearly better. The turn is saved with the page, so underlines, edits and exports all line up with the upright view.

## Measured accuracy

Recall/precision of words read correctly (%), measured through the whole app on synthetic documents, each in eight versions:

| Document | Original | Tilted 8° | 90° | Upside down | 270° | Mirrored | Light blur | Heavy blur |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Lease (clean print) | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 52/72 |
| Invoice (scan with stamp and logo) | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 100/100 | 5/15 |
| Lease (fax, mono font, static) | 96/99 | 95/96 | 96/99 | 96/99 | 96/99 | 96/99 | 95/97 | 6/7 |

On synthetic handwritten notes, the app reads 100% of words on neat writing, 83% on messy writing, 87% in a dim room, 90% when widely spaced, 100% on an arm's-length phone photo and 87% on two lists side by side. Print OCR alone gets 78, 9, 48, 76 and 89% on the first five. These numbers are floors in the test suite, so a change that lowers any of them fails CI. Heavily blurred small print is still a weak spot.

## Build and run

Requires Node 24 (see `.nvmrc`) and pnpm 9.

```bash
git clone https://github.com/BrandonVaquilar/ocr-doc-editor.git
cd ocr-doc-editor
pnpm install                          # also installs the pre-commit secret check
pnpm exec playwright install chromium # first time only, for the browser tests
pnpm dev                              # http://127.0.0.1:5173
```

| Command | What it does |
| --- | --- |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm eval` | OCR accuracy against the synthetic fixtures and their ground truth |
| `pnpm e2e` | Playwright tests through the whole app, against the production build and its strict CSP |
| `pnpm lint:deps` | Module boundary check: pipeline code never imports the UI |
| `pnpm build` | Static site in `dist/` |

The app works without the server. The optional handwriting service in `server/` is a small Node service with a pinned model, request validation and rate limits. Setup is in [docs/SERVER.md](docs/SERVER.md).

## Source organization

| Path | Purpose |
| --- | --- |
| `src/core/` | Domain types (`Project`, `Page`, `Word`, `Region`), confidence buckets, hashing and the audit trail |
| `src/library/`, `src/storage/` | Folder tree mirroring the upload; IndexedDB persistence |
| `src/render/`, `src/ingest/` | Opening PDFs and images as pages and drawing them at any scale |
| `src/ocr/` | Preprocessing, the Tesseract wrapper, handwriting re-reads and the job queue |
| `src/layout/` | Preserved regions, handwriting columns, orientation and tilt, line alignment |
| `src/fonts/`, `src/verify/` | Font matching, render-and-compare, word checks and suggestions |
| `src/review/`, `src/editor/` | Underlines and the line fix box; edits painted over the page |
| `src/document/`, `src/export/` | Paragraphs and headings; PDF, Word and backup export |
| `src/workers/`, `src/ui/`, `src/app/` | Worker entry points, DOM components, bootstrap and the OCR runner |
| `server/` | Optional handwriting service and its deploy config |
| `tests/fixtures/`, `e2e/` | Synthetic documents with ground truth; browser tests |

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers the data flow and module rules in more detail, and [docs/ROADMAP.md](docs/ROADMAP.md) has the build history.

## Next steps

- Render pages in a worker and cache them, so very large PDFs never stall the viewer.
- Search the recognized text across the whole library.
- Password-protected backups and support for password-protected PDFs.

## Privacy

There are no keys in this repository. A pre-commit hook and CI (a repo script plus gitleaks) block `.env` files and secrets. Every test document is synthetic. The tool is meant for correcting and reusing your own documents, which is why the original's hash and the change log are always part of the export.

## License and references

[MIT](LICENSE).

- English word list from [SCOWL](http://wordlist.aspell.net/), via `wordlist-english`, with its notice in `public/dict/COPYRIGHT-SCOWL.txt`.
- Word-pair counts derived from [Tatoeba](https://tatoeba.org) English sentences (CC BY 2.0 FR) and US Census Bureau name lists (public domain). See `data/pairs/SOURCES.md`.
- Open-license fonts in `public/fonts/`, each with its license.
- Libraries: [Tesseract.js](https://github.com/naptha/tesseract.js), [pdf.js](https://mozilla.github.io/pdf.js/), [pdf-lib](https://pdf-lib.js.org/), [transformers.js](https://huggingface.co/docs/transformers.js), [Qwen3-VL](https://huggingface.co/Qwen).
