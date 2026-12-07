# Architecture

## Data flow

```
upload (files / nested folders) ─► library tree
                                       │ per document
                                       ▼
            ingest ─► ocr ─► layout ─► fonts ─► verify ─► review ─► editor ─► export
            │         │        │         │         │
            └─────────┴────────┴─────────┴─────────┴──► core: Project / Page / Word / Region
```

Each pipeline stage reads and writes the shared domain model in `src/core`.
Stages don't call each other directly. `src/app` runs them in order and holds
the project state.

## Modules (`src/`)

| Folder | Responsibility | May import |
| --- | --- | --- |
| `core/` | Domain types (`Project`, `Page`, `Word`, `Region`, `BBox`), confidence buckets, geometry helpers. No DOM. | nothing |
| `library/` | Folder tree that mirrors what the user uploaded; which files are documents and why others are skipped | nothing |
| `storage/` | Saves the library tree, original files and OCR results in IndexedDB (one transaction per change); in-memory fallback | `core`, `library` |
| `render/` | Opens a stored PDF or image as pages and draws them to a canvas at any scale (viewer, and 300 DPI pages for OCR); `withRotations` shows a page turned, straightened or un-mirrored as OCR found it | `library` |
| `ingest/` | Collect files from pickers and (nested) folder drops; hash and prepare them; later: file → page bitmaps (pdf.js), orientation, deskew | `core`, `library` |
| `ocr/` | Preprocessing (grayscale, sharpening when the page is blurry, median despeckle), Tesseract wrapper → words, lines, confidences; re-reading messy lines with the handwriting model (TrOCR, in a worker); a cancellable job queue | `core`, `workers`, `verify` (word checks, to pick the better reading) |
| `layout/` | Ink components; preserved regions (logos, seals, signatures, rules, frames) and dropping OCR words inside graphics; text direction and tilt (`orientation.ts`); columns of handwriting (`columns.ts`: the gap between two lists, as a path that may bend, and each list's rows found from the ink); line baselines and alignment | `core` |
| `fonts/` | Font catalogue; render-and-compare (`shape.ts`): page and line font matching, and comparing drawn readings with the scan. Canvas-agnostic (a renderer is passed in) | `core` |
| `verify/` | Word checks (dictionary, dates, amounts, sentence case) that adjust scores; suggestions from a local context model: OCR-confusion edit costs (`channel`), word and word-pair counts from the document plus what the user's fixes taught (`context`), subject detection (`subjects`), everyday English word pairs for choosing between readings of a line (`pairs`), ranking (`suggest`); readings to draw and compare with the scan (`readings`) | `core`, `fonts` |
| `review/` | Inline checking like a spell checker: uncertain words underlined in the viewer and fixed in place; `session.ts` (no DOM) decides which words and stores fixes | `core`, `ui` |
| `editor/` | Draws edits over the page: `patch.ts` plans each edited line (covers, moved words, new text; no pixels), `painter.ts` paints it on the viewer's canvas. Editing and undo/redo live in `review/underlines.ts` | `core`, `fonts`, `layout` |
| `document/` | The scan as a document of text (`build.ts`): lines joined into paragraphs and headings, line-end hyphens and page breaks removed, rules and page numbers left out; words OCR wasn't sure of marked. No DOM | `core` |
| `export/` | Library backup `.zip`, the "what was learned" file, the edited PDF (pdf-lib, loaded on first export) with its change log; the document's text as Word (`docx.ts`, hand-built OOXML) and as a clean text PDF (`textPdf.ts`) | `core`, `library`, `verify` (types) |
| `workers/` | Web Worker entry points: `preprocess` (despeckle, ink components, then font matching and render-and-compare on the kept page after OCR) and `verify` (re-scores whole documents with context) | pipeline modules |
| `ui/` | DOM components (upload panel, library tree, review cards) and styles. Names from users are set as text only, never HTML. | `core`, `library`, `ingest` |
| `app/` | Bootstrap, the library store (including user words and what suggestions learned), the background OCR runner (renders each page, preprocesses it, recognizes it, then scores the whole document with context and saves it) and the background re-check (re-scores stored results when the checks, the user's words or what was learned change) | everything |

**Rules** (enforced in CI by `pnpm lint:deps`, config in `.dependency-cruiser.cjs`)

- Pipeline modules (`ingest` … `verify`, `export`) never import `review`, `editor`, `ui` or `app`. This keeps them testable in Node.
- Image operations take and return plain `ImageData`-like buffers, not DOM elements.
- The original page bitmap is read-only. Edits are stored as data (`Edit` records) and drawn on top.

## Page orientation and blur

A page that is sideways, upside down, tilted or mirrored is read as follows (`app/ocrRunner.ts`, helpers in `layout/orientation.ts`):

1. Read the page as it is. If enough words are real dictionary words read with confidence, it is upright and nothing else happens (the common case costs nothing).
2. Otherwise find which way the lines run from the ink (`textAxis`): lines across the page → try it upside down; lines down the page → try 90° and 270°; unknown → all three.
3. If no turn reads at all, try the mirrored versions too (a photo taken through paper or a selfie camera).
4. A turn is kept only if it reads clearly better (score ≥ 1.5× + 3). Then the tilt of the lines is measured (`textTilt`, ±15°) and the page straightened if that reads better.
5. The turn is stored on the page (`rotation`, `mirrored`), so the viewer, the fix boxes and the export all show the page upright. Rotated or mirrored PDF pages are exported as images.

Blurry pages (low edge steepness) are sharpened with an unsharp mask before despeckling; sharp pages are not touched.

## Other folders

| Path | Contents |
| --- | --- |
| `docs/` | Roadmap, architecture, decision notes |
| `data/terms/` | Subject term lists (legal, finance, medical, ...) merged into the word list by `pnpm assets`, which also writes `public/dict/terms.json` for subject detection |
| `data/pairs/` | Word-pair counts (Tatoeba sentences, CC BY 2.0 FR) and names (US Census, public domain), built by `scripts/build-pairs.mjs`; copied to `public/dict/` by `pnpm assets` |
| `public/fonts/` | Bundled OFL/Apache fonts **with their license files** |
| `tests/fixtures/` | Synthetic documents + ground truth. Never real people's documents. |
| `scripts/` | Repo tooling (secret check) |
| `.githooks/` | Pre-commit hook, enabled by `pnpm install` |
| `.github/` | CI and Dependabot |

Unit tests sit next to the code (`*.test.ts`). Fixture-based evaluation will live in `tests/`.
