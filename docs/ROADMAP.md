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

### Next up (in order)
1. ~~Save the library in IndexedDB; rename, move and delete.~~ ✅ Done.
2. ~~Render PDF pages and a page viewer.~~ ✅ Done.
3. ~~Background OCR queue.~~ ✅ Done: every imported document is read in the background (despeckle in a worker, then Tesseract), with live status, retry, and results saved in IndexedDB.
4. **Layout: drop OCR "text" found inside logos, seals and signatures** (eval requires zero leaks).
5. **Review stage MVP:** step through the words to review, page image beside each one.
6. **Render pages in a worker and cache them** (#25), so OCR and the viewer don't both render the same page.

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
- ✅ Browser tests (Playwright, production build) for the folder picker, page-wide drop, re-import and the CSP.
- ✅ The library (folders, documents and original files) is saved in IndexedDB and survives a reload. Every change is saved before it is shown. The tree and files are written in one transaction, and leftover files are cleaned up on load. The app asks the browser not to evict the data, and falls back to in-tab memory (with a notice) when storage is blocked.
- ✅ Rename (inline), move (a "Move to…" menu, or drag onto a folder) and delete (with confirmation) documents and folders. "New folder" starts in rename mode. Names are validated, and clashes are explained.
- ✅ New documents show as "imported" until the OCR queue exists, instead of a misleading "queued".
- ✅ Storage use is shown under the library ("Using 120 MB of about 10 GB"). It warns at 80%, and an import that wouldn't fit is refused up front with the sizes, instead of failing halfway.
- ✅ **Backup and restore.** "Download backup" saves the whole library as a `.zip`: documents at their library paths (useful outside the app too) plus a manifest with each file's SHA-256 and every folder, including empty ones. To restore, drop the `.zip` back in: every file's hash is checked, and changed files are refused.
- ✅ Any `.zip` can be uploaded: its documents are imported into a folder named after it. Limits: 5,000 files or 1 GB per zip, and paths inside can't escape the upload.
- ✅ PDFs and images open as pages (`src/render/`): pdf.js for PDFs, the browser's decoder for images, with EXIF orientation applied so phone photos are upright. Canvas sizes are capped to browser limits. `OCR_DPI` = 300 is ready for Phase 2.
- ✅ All pdf.js files (worker, standard fonts, CMaps, ICC profiles, wasm) are served by the app, so the strict CSP holds. No XFA forms, and embedded PDF JavaScript is never run.
- ⏳ Normalize: grayscale copy for analysis, deskew estimate. **Keep the original bitmap untouched.**
- ✅ Page viewer: click a document's name. Native modal dialog with page navigation, zoom (fit width, 25–400%), scrolling to pan, and keys ←/→, PageUp/PageDown, Home/End, +/−, 0 for fit, Esc to close. Sharp on high-DPI screens. Damaged or password-protected files show a clear message.
- ⏳ Page thumbnails in the viewer, and the page count shown in the library.

### Phase 2: OCR ✅ (core done)
- ✅ Tesseract.js (self-hosted, `eng` best_int) in Web Workers; pages rendered at 300 DPI.
- ✅ **Folder queue:** uploading a folder is all the user has to do. Every new document is queued automatically, at most 2 at a time (about half the CPU cores), with live status (queued, reading 2/5, N to review, ready, failed) in the library tree and Retry for failures. Deleting a document cancels its job. The queue resumes after a reload. Results are stored per document in IndexedDB and are not re-read.
- ✅ **Despeckle before OCR** (grayscale + 3×3 median, in a worker). Measured with `pnpm eval`: fax WER 33.1% → 4.8%, office scan 4.7% → 0.6%, clean letter unchanged.
- ❌ **Upscaling was tried and rejected:** 2× upscaling made noisy scans much worse (fax WER 33% → 82%) because it enlarges the noise. Despeckle fixed the fax instead.
- To do: cancel button per document; per-page progress bar in the viewer.
- Output: words with bounding box, baseline, confidence and alternative readings, grouped into lines and blocks.
- Language picker; language data and WASM served from this site, not a CDN.

### Phase 3: Layout, preservation and alignment ⏳
- Split each page into **text regions** (OCR words) and **preserved regions**: logos, seals, stamps, signatures, rules and boxes. A preserved region is anything with ink that no text box covers.
- Preserved regions are **locked**: never repainted, never moved.
- **Drop OCR words inside preserved regions.** Tesseract sometimes "reads" shapes in logos and seals as text (the eval's `logo/seal leaks`). These words are removed, and the eval then requires zero leaks.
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
- **Calibrate per scan quality.** The fax fixture auto-accepts 27% of words and the clean letter 99%. Measure image quality per page (resolution, noise, contrast) and pick thresholds for that quality band instead of one global set.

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
- **Search across the library** once OCR text exists: full-text search over every document, results grouped by folder, with the matching word highlighted on the page. The folder tree is for browsing; search is for finding.

### Phase 9: Polish and release ⏳
- Multi-page performance (lazy OCR, OffscreenCanvas).
- Accessibility: keyboard-only review, screen-reader labels, contrast.
- Deploy to GitHub Pages; README with demo GIFs (upload → review → edit → export).

---

## Evaluation ✅ (harness in place; grows with each phase)
- `tests/fixtures/`: **synthetic** documents only, generated by `pnpm fixtures` (clean letter, office scan, fax) with fake logos, seals and signatures. Each has a ground-truth JSON file (words, boxes, fonts, preserved regions).
- `pnpm eval` runs OCR on them and reports CER/WER, how many words are auto-accepted and how many of those are right, how many errors get flagged for review, and how much OCR "reads" logos and seals.
- CI fails when a metric is worse than `tests/eval/baseline.json` allows (`EVAL_UPDATE=1 pnpm eval` to update it on purpose).
- Browser tests: `pnpm e2e` (Playwright against the production build) cover upload, drop and the CSP, and run in CI as the `Browser tests` job.
- Browser tests also cover background OCR end to end (PDF and image read, damaged file reported, results kept after reload).
- To add: font-match accuracy (Phase 5), preserved-region detection and zero logo/seal leaks (Phase 3).

---

## Recommendations

| # | Recommendation | Status |
| --- | --- | --- |
| 1 | **Keep it 100% client-side.** No server means no keys, no storage of sensitive legal papers, and free hosting. | ✅ by design |
| 2 | **Never destroy the original.** Edits are layers over the original bitmap; the project keeps the original file and its SHA-256 hash. | ✅ `core/types.ts` (`ocrText` never overwritten, read-only `originalImageKey`), `core/hash.ts` |
| 3 | **Responsible use and audit trail.** Change log, "edited" marker on exports (on by default), provenance metadata, README statement. | ✅ `core/provenance.ts`; drawn into the PDF in Phase 8 |
| 4 | **Font licensing.** Only OFL/Apache fonts, with license files; metric-compatible stand-ins instead of commercial fonts. | ✅ `public/fonts/`, `src/fonts/catalog.ts`, test checks every font has a license |
| 5 | **Self-host OCR assets + strict CSP.** No CDN; pinned versions; allows an offline PWA later. | ✅ `scripts/copy-assets.mjs`, `src/ocr/assets.ts`, CSP in `vite.config.ts` |
| 6 | **Measure, then tune.** Set bucket thresholds from fixture metrics, not guesses. | ✅ harness; thresholds recalibrated in Phase 6 |
| 7 | **Enforce module boundaries.** | ✅ `dependency-cruiser` (`pnpm lint:deps`, in CI) |
| 8 | **Protect `main`.** PRs only, `check` + `Secret scan` required, no force-push or deletion. | ✅ ruleset "Protect main" |
| 9 | **Avoid OpenCV.js for now** (~8 MB). Small hand-written image operations first; lazy-load only if deskew or inpainting needs it. | ✅ policy |
| 10 | **Later ideas:** table detection, handwriting kept as image, export to DOCX, comparing two versions of a document. | ⏳ |

### Added after the first eval and the folder-upload work

| # | Recommendation | Status |
| --- | --- | --- |
| 11 | **Real-browser tests.** Folder drops and the CSP only behave for real in a browser. | ✅ Playwright (`e2e/`), CI job `Browser tests`. It already caught a bug: new folders didn't open on import. |
| 12 | **Make `Browser tests` a required check** in the "Protect main" ruleset. | ✅ |
| 13 | **Save the library in IndexedDB.** | ✅ `src/storage/libraryDb.ts` |
| 14 | **Process folders in a Web Worker queue** with a concurrency limit and resume after reload. | ✅ `src/app/ocrRunner.ts`, `src/ocr/queue.ts` |
| 15 | **Upscale low-resolution scans before OCR.** | ❌ Rejected (fax WER 33% → 82%); a 3×3 median despeckle fixed it instead (→ 4.8%) |
| 16 | **Drop OCR words inside preserved regions;** eval requires zero leaks. | ⏳ Phase 3 |
| 17 | **Calibrate thresholds per scan quality.** | ⏳ Phase 6 |
| 18 | **Search across the library.** | ⏳ Phase 8 |
| 19 | **Workflow:** don't stack pull requests (merging the base closes the one on top); review Dependabot PRs each week and merge them when CI passes. | ✅ policy |
| 20 | **Show storage use** and warn before the browser's quota is reached. | ✅ `src/storage/quota.ts` |
| 21 | **Export and import the whole library as a `.zip`.** | ✅ `src/export/libraryBackup.ts`, `src/ingest/zip.ts` |
| 22 | **Optional password-protected backups** (AES-GCM via Web Crypto, key from the password with PBKDF2). Legal documents in a plain zip on a shared drive are a risk. | ⏳ Phase 8 |
| 23 | **Stream large backups** to disk (File System Access API where available) instead of building the whole zip in memory, so libraries of several GB work. | ⏳ Phase 9 |
| 24 | **Backup reminder:** after many changes, or if no backup has been made in 30 days, suggest one. Browser storage can be cleared by the user or the browser. | ⏳ Phase 1 |
| 25 | **Render pages in a Web Worker** (OffscreenCanvas) and cache rendered pages, so big PDFs don't block the page and OCR doesn't render pages twice. | ⏳ Phase 2 |
| 26 | **Password-protected PDFs:** ask for the password instead of only saying the file can't be shown. | ⏳ Phase 1 |
| 27 | **Update tree rows in place** instead of re-rendering the whole tree on every OCR progress tick, so big libraries stay smooth and an open rename box is never replaced. | ⏳ Phase 2 |
| 28 | **Pause OCR** while the tab is hidden or on battery saver, and a "Pause reading" switch. | ⏳ Phase 2 |
| 29 | **Detect page orientation and skew** (Tesseract OSD) before OCR; rotated scans currently read badly. | ⏳ Phase 2 |
| 30 | **Search the OCR text** across the library, now that every document has stored words. | ⏳ Phase 8 |

## Out of scope for v1
- Accounts, cloud sync, collaboration.
- Handwriting recognition (handwriting is kept as a locked image region).
- Generating fonts from glyphs (we match to a bundled font instead).
