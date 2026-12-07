# OCR Doc Editor

Turn a scanned document into an editable one **without losing what makes it the original**.
Logos, seals, signatures and print stay as the original pixels. Text is read with OCR,
uncertain words are flagged for review, and edited text is redrawn in a matched font
on the original baseline.

**Try it: [ocr.brandonvaquilar.com](https://ocr.brandonvaquilar.com)**: no account, no API keys.

It runs in your browser, and your files stay there. The one exception: small grey images of the handwritten lines it's unsure of (never the page or the file) go to a handwriting reader on the site's own server, which keeps nothing; see [docs/SERVER.md](docs/SERVER.md).

> **Status:** v1. See the [roadmap](docs/ROADMAP.md).

## Demo

Made-up test documents (`tests/fixtures/`); the screenshots are made by `SHOTS=1 pnpm e2e e2e/readme-shots.spec.ts`.

| 1. Upload: every file is read in the background | 2. Check: unsure words are underlined, fixed a line at a time |
| --- | --- |
| ![The library reading three documents, each with a progress bar](docs/images/1-upload.jpg) | ![A fax with underlined words and the box for fixing a line](docs/images/2-check.jpg) |
| **3. Edit: the new word is drawn in the page's font** | **4. Export: an editable document, or the scan as a PDF** |
| ![The fax with "tenant" changed to "Lessee", drawn in the scan's font](docs/images/3-edit.jpg) | ![The document view of a lease, ready for Word or PDF](docs/images/4-document.jpg) |

## How it works

1. **Upload** files, a folder, nested folders or a `.zip` (drag anywhere on the page). Each file shows a progress bar and what it's doing while it's read. Your folder structure becomes the library. It is saved in your browser, and "Download backup" exports it as a `.zip` you can drop back in to restore.
2. **OCR** (Tesseract.js, in Web Workers) reads every imported document in the background, after a despeckle pass, and saves each word with its position and confidence. Lines it reads badly (often handwriting) are read again with a handwriting model: Qwen3-VL-2B on the site's server ([docs/SERVER.md](docs/SERVER.md)), or, where the server is missing or busy, TrOCR small on your device (downloaded once from this site, about 65 MB). That reading is kept when it makes more sense (or just the words it fixes, or the line is dropped when both readers agree it's background, not text). Such lines are marked "Handwritten line" when you fix them. Two handwritten lists side by side (a to-do list with a second one beside it) are read one list at a time, row by row, even when the rows don't line up, items are crossed out or a doodle sits behind them. Handwriting the two readers don't agree on stays underlined, so nothing the model guessed passes as certain. Photos taken in a dim room or with a shadow over the page have their light evened out first.
3. **Layout** separates text from preserved ink (logos, seals, signatures) and fits each line's baseline.
4. **Font detection** compares each line against bundled open-license fonts and picks the closest match.
5. **Verification** re-renders the OCR text in that font and compares it with the scan to score each word.
6. **Document**: opening a read document shows it first as an editable page, like a Google Doc: OCR lines are joined back into headings and paragraphs, words split at a line end are joined again, and page breaks go away. Only the words and sentences are kept; logos, seals, signatures, rules and page numbers are left out. Type anywhere, use Bold, Italic and Heading, and Undo/Redo; changes save on their own. Words OCR wasn't sure of keep a wavy underline until you change them. "Download Word" gives a `.docx` that opens in Word, Google Docs, Pages and LibreOffice; "Download PDF" there gives a clean text PDF. The "Scan" tab (and the "N to check" chip) shows the original page for the steps below.
7. **Check** uncertain words the way you would spelling mistakes: they are underlined in the document (red, orange or blue by confidence), and you click one to fix its whole line in place (the scanned line is shown above what you type, and the line's uncertain words are listed with suggestions; "Not text" removes things OCR wrongly read as words, like bits of a picture), or move between them with the arrow keys, Tab or F7. Enter saves the line and opens the next one to check. Each comes with "Did you mean" suggestions that use the rest of the document, the document's subject (legal, medical, real estate, ...) and what your earlier fixes taught it, all locally in the browser. Names and terms you add to the dictionary stop being underlined everywhere ("My dictionary" lists them). Nothing makes you go word by word.
8. **Edit** the text: turn on "Edit text" and click any line to retype it; only the words you change are redrawn, and an emptied line is removed from the page. The new word is drawn in the page's own font, on the line, in the scan's ink colour; the rest of the line shifts over if needed, still as the original scan pixels. "Show original" compares, and Undo/Redo (Ctrl+Z) step back.
9. **Clean up and straighten**: "Clean up" turns grey or speckled paper white and removes fax static; "Straighten" turns a crooked scan level (and levels single tilted lines). Logos, seals and signatures stay exactly as scanned, and "Show original" always shows the scan.
10. **Export** the scan with "Download PDF": pages you didn't edit stay the original PDF pages; edited pages carry your edits; every page can be searched and copied; and a change-log page plus an attached `provenance.json` record each change and the original file's SHA-256.

It works on phones too: the viewer goes full screen, pinch zooms the page, and fixes open in a sheet above the keyboard.

## Stack

TypeScript · Vite · Tesseract.js · transformers.js (TrOCR, Qwen3-VL on the server) · pdf.js · pdf-lib · Vitest. Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Development

Requires Node 24 (see `.nvmrc`) and pnpm 9.

```bash
pnpm install     # also enables the pre-commit secret check
pnpm dev         # http://127.0.0.1:5173
pnpm test        # unit tests
pnpm eval        # OCR accuracy on synthetic fixtures
pnpm lint:deps   # module boundaries
pnpm e2e         # browser tests (first run: pnpm exec playwright install chromium)
pnpm build
```

## Project layout

```
docs/            roadmap and architecture
public/fonts/    bundled OFL/Apache fonts with their licenses
data/models/     handwriting model manifest (pinned revision + SHA-256; files fetched at build time)
src/
  core/          domain types, confidence buckets, hashing, audit trail (no DOM)
  library/       folder tree mirroring uploaded folders; rename, move, delete
  storage/       saves the library in IndexedDB
  render/        PDF and image pages (pdf.js), drawn at any scale
  ingest/        collect files and nested folders; file → page bitmaps
  ocr/           Preprocessing, Tesseract wrapper, handwriting re-read, job queue
  layout/        text vs preserved regions, line alignment
  fonts/         font catalogue and matcher
  verify/        render-and-compare word scoring
  document/      the scan as paragraphs and headings (text only)
  review/        review stage UI
  editor/        editable overlay
  export/        PDF export, Word and text-PDF export, project save/load, change log
  workers/       Web Worker entry points
  ui/            shared components
  app/           bootstrap and stage routing
tests/fixtures/  synthetic documents with ground truth
scripts/         repo tooling
```

## Secrets

This repo is public. Never commit `.env` files or keys. A pre-commit hook and CI
(repo script + gitleaks) block them. The app itself needs no keys.

## Responsible use

This tool is for correcting and reusing **your own** documents. Every project keeps
the original file's SHA-256 hash and a log of changes, and these travel with the export.
Don't use it to misrepresent an edited document as an unaltered original.

## License

[MIT](LICENSE)

Bundled at build time: the English word list from [SCOWL](http://wordlist.aspell.net/) (via `wordlist-english`), with its copyright notice in `public/dict/COPYRIGHT-SCOWL.txt`; word-pair counts derived from [Tatoeba](https://tatoeba.org)'s English sentences (CC BY 2.0 FR, credit: Tatoeba contributors) and US Census Bureau name lists (public domain), see `data/pairs/SOURCES.md`.
