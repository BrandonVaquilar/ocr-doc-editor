# Roadmap

**Goal:** a browser app where a user uploads a scanned document, it is read with
OCR, and it becomes editable. Logos, seals, signatures and print that are
already on the page stay exactly as they were. Uncertain words are flagged for
review. The app detects each line's font so edited text is redrawn in a matching
font, and it re-renders OCR guesses in that font to check them against the scan.

Everything runs in the browser. There is no backend, so there are no API keys
to manage and documents never leave the user's machine.

See [ARCHITECTURE.md](ARCHITECTURE.md) for module boundaries and data flow.

---

## Tech stack (kept simple)

| Concern | Choice | Why |
| --- | --- | --- |
| Language / build | TypeScript + Vite | Fast dev server, static build, no framework lock-in |
| UI | Vanilla TS + DOM/Canvas | Few screens; revisit (Preact, 3 kB) only if UI state gets hard to manage |
| PDF in | `pdfjs-dist` | Renders PDF pages to bitmaps in the browser |
| OCR | `tesseract.js` (WASM, in a Web Worker) | Per-word bounding boxes, confidences and alternative characters |
| PDF out | `pdf-lib` | Builds the exported PDF: original page + edited patches + text layer |
| Storage | IndexedDB | Autosaves projects locally; nothing is uploaded |
| Tests | Vitest | Pipeline modules are pure functions and run in Node |
| Hosting | GitHub Pages | Free, static, fits a no-backend app |

---

## Phases

Status: ✅ done · 🚧 in progress · ⏳ planned

### Phase 0: Foundation ✅
- Public repo, MIT license, `.gitignore` that blocks env files and keys.
- Pre-commit secret check, plus CI secret scan (repo script + gitleaks over full history).
- CI: dependency audit, typecheck, tests, build.
- Folder layout by module (see Architecture) and shared domain types in `src/core`.

### Phase 1: Upload, library and ingest 🚧
- ✅ Upload many files at once, a folder, or nested folders, by file picker, folder picker, or dropping anywhere on the page. Mixed drops (files and folders) work too.
- ✅ The library mirrors the uploaded folder structure (`Clients/Acme/2026/lease.pdf`). Folders are listed first, in natural order. Uploading into an existing folder merges with it.
- ✅ Non-documents are skipped with a reason shown to the user: unsupported type, hidden/system file (`.DS_Store`, `__MACOSX/`, `.git/`), empty, too large, or an unsafe path. Limits: 200 MB per file, 5,000 files per upload.
- ✅ Each file is hashed (SHA-256) on import. Re-uploading the same file to the same place is ignored; a different file with a taken name becomes `name (2).pdf`.
- ⏳ Save the library in IndexedDB so it survives a reload; rename, move and delete documents and folders.
- ⏳ Render PDF pages at 300 DPI with pdf.js; read EXIF orientation for photos.
- ⏳ Normalize: grayscale copy for analysis, deskew estimate. **Keep the original bitmap untouched.**
- ⏳ Process a whole folder in the background (OCR queue with per-document status), so uploading a folder is all the user has to do.
- ⏳ Page viewer with zoom and pan.

### Phase 2: OCR ⏳
- Tesseract.js in a Web Worker, with a progress bar and cancel button.
- Output: words with bounding box, baseline, confidence and alternative readings, grouped into lines and blocks.
- Language picker; language data and WASM served from this site, not a CDN.

### Phase 3: Layout, preservation and alignment ⏳
- Split each page into **text regions** (OCR words) and **preserved regions**: logos, seals, stamps, signatures, rules and boxes. A preserved region is anything with ink that no text box covers.
- Preserved regions are **locked**: never repainted, never moved.
- Alignment: per line, fit the baseline, x-height, cap height and skew. Snap edited text to these so new text sits exactly where old text sat.
- Save the alignment data in the project so later edits and exports line up the same way.

### Phase 4: Review stage (MVP) ⏳
- Sort every word into a bucket (thresholds will be calibrated in Phase 6):
  - **High**: accepted automatically, can still be edited.
  - **Medium-high**, **Medium**, **Low**: prompted to the user, lowest first.
- Review card: crop of the original scan beside the OCR text and its alternatives. Keyboard flow: Enter accepts, Tab skips, typing corrects.
- Extra checks that lower confidence: not in the dictionary, or a broken pattern (dates, amounts, IDs).
- Progress counter showing words left in each bucket.

### Phase 5: Font detection ⏳
- Bundled fonts with open licenses (OFL/Apache), chosen for metric compatibility with common office fonts:
  Liberation Serif/Sans/Mono (Times New Roman/Arial/Courier New), Carlito (Calibri), Caladea (Cambria), plus a few common families.
- Matcher: for each line, render the OCR text in each candidate font at the size estimated from the line's x-height. Binarize both images and score them (pixel overlap plus edge distance). Pick the best family, weight and style.
- Smooth the result per block, since a paragraph rarely changes font.

### Phase 6: Render-and-compare verification ⏳
- For each word, render the OCR text **and** its alternatives in the matched font at the aligned position, then compare each with the original crop.
- Combine OCR confidence, render similarity and dictionary/pattern checks into a final score that feeds the review buckets. Where an alternative clearly beats the OCR text, suggest it.
- Calibrate bucket thresholds on the fixture set (see evaluation below).

### Phase 7: Editor ⏳
- An editable text overlay on top of the original page image.
- Untouched words stay as the **original pixels**.
- An edited word or line: mask the original ink with the sampled local background, then draw the new text in the matched font on the aligned baseline.
- Locked regions (logos, signatures, seals) cannot be selected for editing.
- Undo/redo; toggle between original, edited and diff views.

### Phase 8: Export and persistence ⏳
- PDF export: original page image + edited patches + an invisible text layer (searchable, copyable).
- Project save/load: JSON + images in IndexedDB, with autosave. "Download project" (`.zip`) for backups.
- Change log in the project and in the PDF metadata: what was changed, when, and the original file's hash.

### Phase 9: Polish and release ⏳
- Multi-page performance (lazy OCR, OffscreenCanvas).
- Accessibility: keyboard-only review, screen-reader labels, contrast.
- Deploy to GitHub Pages; README with demo GIFs (upload → review → edit → export).

---

## Evaluation ✅ (harness in place; grows with each phase)
- `tests/fixtures/`: **synthetic** documents only, generated by `pnpm fixtures` (clean letter, office scan, fax) with fake logos, seals and signatures. Each has a ground-truth JSON file (words, boxes, fonts, preserved regions).
- `pnpm eval` runs OCR on them and reports CER/WER, how many words are auto-accepted and how many of those are right, how many errors get flagged for review, and how much OCR "reads" logos and seals.
- CI fails when a metric is worse than `tests/eval/baseline.json` allows (`EVAL_UPDATE=1 pnpm eval` to update it on purpose).
- To add: font-match accuracy (Phase 5), preserved-region detection (Phase 3).

---

## Recommendations

| # | Recommendation | Status |
| --- | --- | --- |
| 1 | **Keep it 100% client-side.** No server means no keys, no storage of sensitive legal papers, and free hosting. | ✅ by design |
| 2 | **Never destroy the original.** Edits are layers over the original bitmap; the project keeps the original file and its SHA-256 hash. | ✅ `core/types.ts` (`ocrText` never overwritten, read-only `originalImageKey`), `core/hash.ts` |
| 3 | **Responsible use and audit trail.** Change log, "edited" marker on exports (on by default), provenance metadata, README statement. | ✅ `core/provenance.ts`; drawn into the PDF in Phase 8 |
| 4 | **Font licensing.** Only OFL/Apache fonts, with license files; metric-compatible stand-ins instead of commercial fonts. | ✅ `public/fonts/`, `src/fonts/catalog.ts`, test checks every font has a license |
| 5 | **Self-host OCR assets + strict CSP.** No CDN; pinned versions; allows an offline PWA later. | ✅ `scripts/copy-ocr-assets.mjs`, `src/ocr/assets.ts`, CSP in `vite.config.ts` |
| 6 | **Measure, then tune.** Set bucket thresholds from fixture metrics, not guesses. | ✅ harness; thresholds recalibrated in Phase 6 |
| 7 | **Enforce module boundaries.** | ✅ `dependency-cruiser` (`pnpm lint:deps`, in CI) |
| 8 | **Protect `main`.** PRs only, `check` + `Secret scan` required, no force-push or deletion. | ✅ ruleset "Protect main" |
| 9 | **Avoid OpenCV.js for now** (~8 MB). Small hand-written image operations first; lazy-load only if deskew or inpainting needs it. | ✅ policy |
| 10 | **Later ideas:** table detection, handwriting kept as image, export to DOCX, comparing two versions of a document. | ⏳ |

### New recommendations
- **Run real-browser tests.** Folder drops use browser-only APIs (`webkitGetAsEntry`). Unit tests fake them, and a DOM test covers the folder picker. A Playwright test against the production build would also check the CSP and the real drop path.
- **Process folders in a Web Worker queue** with a concurrency limit (OCR is CPU-heavy), and resume the queue after a reload once the library is saved in IndexedDB.
- **Add search across the library** once OCR text exists: the folder structure helps users browse, and search helps them find.
- **Calibrate per scan quality.** The fax fixture auto-accepts only 27% of words while the clean one accepts 99%. Thresholds may need to depend on the measured image quality, not be one global set.
- **Drop OCR words inside preserved regions.** The eval already sees Tesseract "reading" logos and seals (`logo/seal leaks`); the layout stage (Phase 3) should remove these and the eval should require zero leaks.
- **Upscale low-resolution scans before OCR.** The fax fixture's word error rate (33%) is mostly a resolution problem.

## Out of scope for v1
- Accounts, cloud sync, collaboration.
- Handwriting recognition (handwriting is kept as a locked image region).
- Generating fonts from glyphs (we match to a bundled font instead).
