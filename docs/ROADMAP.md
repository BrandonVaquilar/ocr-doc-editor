# Roadmap

**Goal:** a browser app where a user uploads a scanned document, it is read with
OCR, and it becomes editable. Logos, seals, signatures and print that are
already on the page stay exactly as they were. Uncertain words are flagged for
review. The app detects each line's font so edited text is redrawn in a matching
font, and it re-renders OCR guesses in that font to check them against the scan.

Everything runs in the browser. There is no backend, so there are no API keys
to manage and documents never leave the user's machine.

See [ARCHITECTURE.md](ARCHITECTURE.md) for module boundaries and data flow.

## v1 finish line (scope frozen 2026-12-06)

v1 is done when someone can do all of this in the deployed app with a scanned PDF:

| # | Step | Done when | Status |
| --- | --- | --- | --- |
| 1 | **Upload** files, folders, nested folders | Library mirrors the folders and survives a reload | ✅ |
| 2 | **Read** every document in the background | OCR result saved per document | ✅ |
| 3 | **Keep graphics** as original pixels | Eval: 0 logo/seal leaks, 0 real words lost | ✅ |
| 4 | **Check** uncertain words in place, with suggestions | Eval: fax ≥ 7 of 8 errors flagged, ≤ 5 right words underlined | ✅ |
| 5 | **Match fonts** per line | Eval: right family for ≥ 90% of fixture words | ✅ 100% on the 4 fixtures (`src/fonts/shape.ts`) |
| 6 | **Edit** a word | Only that word is redrawn, in the matched font on the line's baseline; the rest of its line may move over but stays original pixels; other lines don't change | ✅ `src/editor/` (e2e checks the pixels) |
| 7 | **Export** a PDF | Original pages + edited patches + invisible text layer + change log | ✅ `src/export/pdf.ts` (e2e reads the downloaded PDF) |
| 8 | **Clean up** pages (added at the user's request, 2026-12-06) | Static and background shading gone; text, logos, seals and signatures unchanged | ✅ `src/editor/clean.ts` (e2e counts the static) |
| 9 | **Straighten** pages and lines (added at the user's request) | A crooked scan is drawn level; underlines, edits and the PDF text layer stay on their words | ✅ `src/layout/straighten.ts` (e2e: 2.5° scan) |
| 10 | **Fix whole lines**, not word by word (added at the user's request) | Tapping a word opens its whole line; Next/Prev and the count go line by line | ✅ `src/review/lines.ts` (unchanged words stay original pixels) |
| 11 | **Read handwriting** (added at the user's request) | Lines print OCR reads badly are read again on the device with a handwriting model, and that reading is kept only when it is clearly more word-like | ✅ `src/ocr/handwriting.ts` + TrOCR small in a worker. e2e on synthetic notes, words read right: neat 100%, messy 83%, dim room 87%, wide spacing 90%, phone photo from arm's length 100%; two lists side by side with a crossed-out item and a doodle 87% (47% before reading by columns); print OCR alone: 78 / 9 / 48 / 76 / 89%; printed fixtures unchanged. When both readers return real words, a word-pair table (Tatoeba sentences + Census names, `src/verify/pairs.ts`) picks the reading that reads like English: 36 of 40 made-up note lines |
| 12 | **Editable document** (added at the user's request) | A read document opens first as an editable page of headings and paragraphs with only words and sentences (no logos, seals, signatures, rules or page numbers); edits save; downloads as Word (.docx) and a text PDF | ✅ `src/document/build.ts`, `src/ui/documentView.ts`, `src/export/docx.ts`, `src/export/textPdf.ts` (e2e edits, reopens, and reads both downloads) |
| 13 | **Ship** | Deployed (ocr.brandonvaquilar.com); README shows upload → check → edit → export | ✅ |

**Rules that keep the scope fixed:**
- Only work that moves a step above to ✅ is v1 work. Bugs and security fixes always count.
- New ideas go to [After v1](#after-v1) and are not started before v1 ships. The recommendation tables below are closed: no new rows until v1 ships.
- At most **3 open v1 recommendations** at a time (now: Phase 9 deploy). Finish one before adding another.
- Progress reports name the next step on this list instead of new ideas.
- Eval bars only go up: a change that makes a metric worse doesn't merge.

---

## Tech stack (kept simple)

| Concern | Choice | Why |
| --- | --- | --- |
| Language / build | TypeScript + Vite | Fast dev server, static build, no framework lock-in |
| UI | Vanilla TS + DOM/Canvas | Few screens; revisit (Preact, 3 kB) only if UI state gets hard to manage |
| PDF in | `pdfjs-dist` | Renders PDF pages to bitmaps in the browser |
| OCR | `tesseract.js` (WASM, in a Web Worker) | Per-word bounding boxes, confidences and alternative characters |
| Handwriting | `@huggingface/transformers` + TrOCR small handwritten (MIT, quantized, ~65 MB, self-hosted) | Reads the lines print OCR can't; runs on ONNX Runtime's WebAssembly build in a worker, nothing leaves the device |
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
4. ~~Layout: drop OCR "text" found inside logos, seals and signatures.~~ ✅ Done: all 12 regions in the 4 fixtures found, zero leaks, zero real words lost.
5. ~~Checking uncertain words.~~ ✅ Done: like a spell checker. Uncertain words are underlined on the page in the viewer; click one to fix or confirm it. No word-by-word stage.
6. **Render pages in a worker and cache them** (#25), so OCR and the viewer don't both render the same page.
7. **Line alignment** (baseline, x-height, skew per line), the rest of Phase 3.
8. ~~Calibrate confidence with word checks.~~ ✅ Done: dictionary, date, amount and sentence-case checks. Correct words underlined on the fax: 12 → 5, same 7 of 8 errors caught.
9. **Per-quality thresholds** (#17) and render-and-compare (Phase 6) to clear the last right-but-blurry words.
10. ~~Suggestions that learn from context.~~ ✅ Done: "Did you mean" in the fix box (Alt+1–3), a local context model that learns from the document and from the user's fixes, subject detection, and a "My dictionary" list. On the fax, 6 of 8 OCR errors get the right word as the first suggestion.
11. ~~Suggestions in a worker (#43), sharing what was learned (#46), render-and-compare (#45).~~ ✅ Done, with page font matching (v1 step 5). #44 parked (see After v1).
12. ~~Line alignment (Phase 3).~~ ✅ Done: baseline within 1.8 px and x-height within 1 px (95th percentile) on all fixtures.
13. ~~The editor (v1 step 6).~~ ✅ Done.
14. ~~PDF export (v1 step 7).~~ ✅ Done.
15. **Next: v1 step 12, ship** (Phase 9): README demo linking ocr.brandonvaquilar.com.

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

### Phase 3: Layout, preservation and alignment ✅ (core done)
- ✅ Split each page into **text** and **preserved regions** (`src/layout/`): connected ink blobs on the despeckled page (computed in the preprocessing worker); blobs at least 2× body-text height are graphics, merged when close; long thin blobs are rules. Kind (logo, seal, signature) is a best guess; all are kept the same way.
- ✅ **Frames and table borders** around text are kept as pixels like rules, and the words inside stay editable. A single big letter counts as a monogram logo; a large heading word counts as text.
- ✅ Preserved regions are **locked**: never repainted, never moved. Stored per page with the OCR result.
- ✅ **Drop OCR words inside graphics.** Tesseract read a monogram logo as the word "A" (2 of 3 fixtures). Now removed; the eval requires zero leaks, full region recall and zero real words lost.
- To do: stamps over text (ink overlapping words), coloured ink (logos in light colours fall under the ink threshold), handwriting in form fields.
- ✅ **Alignment** (`src/layout/alignment.ts`): per line, the baseline is fitted through the bottoms of words without descenders (least squares, refitted without outliers, tilt capped at 5°), giving `baselineY` at the line's left edge and `skewDeg`. x-height and cap height come from the matched font (drawing "x" and "H" in the preprocess worker), or from the word boxes when there's no font. Stored as `line.alignment` with the OCR result, so edits and exports line up the same way. `baselineAt(line, x)` gives the baseline anywhere on a tilted line.
- ✅ Measured (`pnpm eval`, vs the baselines and fonts the fixtures were drawn with): baseline error p95 0–1.8 px, x-height error p95 0–1 px. The eval fails above 2 px.
- To do: a tilted-page fixture (#32); the unit tests cover tilt, the fixtures are all straight.

### Phase 4: Checking uncertain words ✅ (core done)
Decision (2026-12-06): **no word-by-word review stage.** Users shouldn't have to step through words. Instead the document view works like a spell checker: uncertain words are underlined and can be fixed in place, whenever the user wants.
- Sort every word into a bucket (thresholds will be calibrated in Phase 6):
  - **High**: accepted automatically, can still be edited.
  - **Medium-high**, **Medium**, **Low**: prompted to the user, lowest first.
- ✅ **Wavy underlines** on the page in the viewer (`src/review/underlines.ts`): red for low, orange for medium, blue for fairly high confidence. Corrected words get a thin green line; hover shows "old → new". A toolbar switch hides the underlines.
- ✅ **Click to fix:** a small box under the word shows what OCR read and its confidence, with the text ready to edit (and suggestions when there are any). Enter keeps what's typed (unchanged = confirmed), Esc cancels. Underlines are buttons, so Tab reaches them and Enter opens them.
- ✅ Optional **Prev/Next** buttons and keys jump between underlined words in reading order, across pages: → / Tab / F7 for next, ← / Shift+Tab / Shift+F7 for previous. While typing in the fix box, arrows move the cursor; in the toolbar, Tab works as usual. With nothing left to check, arrows turn pages again.
- ✅ **Add to dictionary** in the fix box for words the word list doesn't know (names, company terms). Saved per library, included in backups, and every document is re-checked in the background so the word stops being underlined everywhere.
- ✅ Every fix is saved right away. The OCR reading is never overwritten; corrections go in `correctedText` and the word is marked `accepted` or `corrected`.
- ✅ The library chip says "N to check", counts down, and opens the document.
- ✅ **Suggestions** ("Did you mean") on the underline's tooltip and as buttons in the fix box; a click or Alt+1–3 puts one in the box. See "How suggestions learn" below.
- ✅ **My dictionary** (toolbar): the added words with Remove, and "Forget what was learned".
- ✅ The viewer shows the document's **subject** ("Real estate", "Medical · Insurance"), and suggestions favour its terms.

#### How suggestions learn (like a language model, but small and local)
Everything runs in the browser; no document text leaves it. Code: `src/verify/{channel,context,subjects,suggest,smart}.ts`.
- **Noisy channel.** For an underlined word, every word-list entry within a few edits is a candidate. Each is scored by *how likely OCR would misread it as what we saw* (a weighted edit distance where common confusions like rn↔m, cl↔d, l↔1, O↔0, c↔e are cheap) plus *how likely it is here*.
- **"Here" = context.** Word frequency in the word list (common words first), ×4 for terms of the detected subject, plus counts of the word and of its neighbour pairs (previous/next word) in the confidently read parts of the same document. A word never vouches for itself: its own occurrence is left out.
- **Real-word errors.** If a known word fits much worse than a neighbour-supported alternative ("form" where the document says "rent from the tenant" everywhere else), it is underlined too, with the alternative suggested.
- **Learning from fixes.** Each fix teaches three things, saved per library and included in backups: which letters this user's scans mix up (those edits get cheaper), which word pairs go together, and "X was fixed to Y" (offered first next time). "My dictionary → Forget what was learned" resets it.

### Phase 5: Font detection ✅ (core done)
- Bundled fonts with open licenses (OFL/Apache), chosen for metric compatibility with common office fonts:
  Liberation Serif/Sans/Mono (Times New Roman/Arial/Courier New), Carlito (Calibri), Caladea (Cambria), plus a few common families.
- ✅ **Matcher** (`src/fonts/shape.ts`, in the preprocess worker after OCR): ~24 confident words per page are drawn in each of the 10 upright faces, sized to their width; the face whose height and ink also match best is the page's family. Each line then gets its own weight (regular/bold) and size. Stored as `line.font`. Measured: right family for 100% of words on all 4 fixtures (eval fails below 95%); about 1 s per page in the worker.
- Comparison: both images are blurred and compared as soft ink overlap, with the scan's darkness scaled to its own strokes (faint fax print) and drawn glyphs made solid black-and-white, because Chromium and Node anti-alias differently (Chromium draws ~20% more ink).
- To do: italic faces; a fixture that mixes fonts on one page; real (not synthetic) scans, where fonts won't be the exact bundled ones.

### Phase 6: Render-and-compare verification ⏳
- For each word, render the OCR text **and** its alternatives in the matched font at the aligned position, then compare each with the original crop.
- ✅ **Word checks** (`src/verify/lexical.ts`) adjust each word's score: common dictionary words (SCOWL size 50, ~63k words, plus ~290 subject terms from `data/terms/` that it lacks, such as "hereinafter", "EBITDA", "HIPAA"; served by this site) and valid numbers, dates and amounts keep only a third of the engine's doubt; unknown words can't score "high" (underlined like a spelling mistake); letters inside numbers ("251a7"), impossible dates ("2026-09-82") and malformed amounts are capped at "medium"; a lowercase word after a sentence end is capped below "high". Measured on the fax: correct words underlined 12 → 5, errors caught unchanged (7 of 8). The eval now fails if more correct words get underlined.
- ✅ After a fix, the page is re-checked (a word changed to end a sentence makes a lowercase next word suspicious), and the fix can apply to every other word OCR read the same way.
- Combine render similarity into the final score. Where an alternative clearly beats the OCR text, suggest it.
- ✅ **Render-and-compare for readings** (`src/verify/readings.ts`): each uncertain word's reading and suggestions are drawn in the line's font and compared with the scan (`word.shapes`, `scores.render`). A reading that looks clearly better (by ≥ 0.02) goes first and keeps the word underlined. Readings that differ only in their first letters are compared on just those letters.
- **Measured limits (fax, ~114 DPI effective):** end punctuation ("due," vs "due.") can't be told apart: a drawn comma matches a scanned period as well as a drawn period does. First-letter case was tried and removed: it found "Will" but also turned the correct "handling" into "Handling", and Chromium and Node disagreed. Both stay questions for the user. The fax still has 6 of 8 errors with the right first suggestion.
- Calibrate bucket thresholds on the fixture set (see evaluation below).
- **Calibrate per scan quality.** The fax fixture auto-accepts 27% of words and the clean letter 99%. Measure image quality per page (resolution, noise, contrast) and pick thresholds for that quality band instead of one global set.

### Phase 7: Editor ✅ (core done)
- ✅ **Edit text** in the viewer makes every word clickable (not only underlined ones); the same fix box changes it. Edits are stored as data (`correctedText`); the original page is never changed.
- ✅ **Drawn on the page** (`src/editor/patch.ts` plans, `painter.ts` paints): the old ink is covered with the paper colour sampled around the word, and the new text is drawn in the line's matched font, on its baseline and tilt, in the scan's ink colour.
- ✅ **Reflow:** a longer or shorter word moves the rest of its line over, as original pixels (copied, never redrawn), so spacing stays natural and monospaced text isn't squeezed. Text is squeezed (to 75% at most) only when a line would run off the page.
- ✅ Untouched words stay the **original pixels**; logos, seals and signatures are clipped out of every patch. Lines without a font or alignment (older results) fall back to the page's font and a fit from the word boxes.
- ✅ **Show original** switches to the untouched scan; corrected words keep their green mark (the diff view).
- ✅ **Undo/Redo** (buttons, Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y) for changes made while the document is open; each step is saved.
- Measured in the browser test: the edited word's pixels change, another word's don't, "Show original" restores them exactly, and undo/redo and reopening give the same pixels.

### Phase 8: Export and persistence ⏳
- ✅ PDF export ("Download PDF" in the viewer): pages without edits are the original PDF pages, copied as they are; edited pages and images are drawn at 300 DPI with the edits on, so the old word can't be copied from under a patch; an invisible text layer (with corrections) on every page without text of its own; an "Edited copy" note on edited pages, a change-log page, metadata and an attached `provenance.json` with the original's SHA-256.
- Project save/load: JSON + images in IndexedDB, with autosave. "Download project" (`.zip`) for backups.
- ✅ Change log in the PDF (page, metadata and attachment): what was changed, when, and the original file's hash.
- **Search across the library** once OCR text exists: full-text search over every document, results grouped by folder, with the matching word highlighted on the page. The folder tree is for browsing; search is for finding.

### Phase 9: Polish and release ⏳
- Multi-page performance (lazy OCR, OffscreenCanvas).
- Accessibility: keyboard-only review, screen-reader labels, contrast.
- ✅ Phones: the library wraps to the screen; the viewer is full screen with Close always in reach and a toolbar strip that scrolls sideways; pinch to zoom redraws the page sharp; the fix box is a sheet above the keyboard; bigger tap targets (`e2e/mobile.spec.ts`).
- Deploy to GitHub Pages; README with demo GIFs (upload → review → edit → export).

---

## Evaluation ✅ (harness in place; grows with each phase)
- `tests/fixtures/`: **synthetic** documents only, generated by `pnpm fixtures` (clean letter, office scan, fax) with fake logos, seals and signatures. Each has a ground-truth JSON file (words, boxes, fonts, preserved regions).
- `pnpm eval` runs OCR on them and reports CER/WER, how many words are auto-accepted and how many of those are right, how many errors get flagged for review, and how much OCR "reads" logos and seals.
- CI fails when a metric is worse than `tests/eval/baseline.json` allows (`EVAL_UPDATE=1 pnpm eval` to update it on purpose).
- Browser tests: `pnpm e2e` (Playwright against the production build) cover upload, drop and the CSP, and run in CI as the `Browser tests` job.
- Layout: each fixture's logos, seals, signatures, rules and frames must all be found (`regions found`), no OCR words may be left inside graphics (`logo/seal leaks` = 0), and no real words may be dropped (`words lost` = 0). The `notice-boxed-scan` fixture checks that text inside a drawn box is kept.
- Browser tests also cover background OCR end to end (PDF and image read, damaged file reported, results kept after reload).
- ✅ Font match: `font right` = words whose line got the right family (truth knows each word's font).

---

## Recommendations

| # | Recommendation | Status |
| --- | --- | --- |
| 1 | **Keep it 100% client-side.** No server means no keys, no storage of sensitive legal papers, and free hosting. | ✅ by design |
| 2 | **Never destroy the original.** Edits are layers over the original bitmap; the project keeps the original file and its SHA-256 hash. | ✅ `core/types.ts` (`ocrText` never overwritten, read-only `originalImageKey`), `core/hash.ts` |
| 3 | **Responsible use and audit trail.** Change log, "edited" marker on exports (on by default), provenance metadata, README statement. | ✅ `core/provenance.ts`; drawn into the PDF (`export/pdf.ts`) |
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
| 16 | **Drop OCR words inside preserved regions;** eval requires zero leaks. | ✅ `src/layout/preserved.ts` |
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
| 29 | **Detect page orientation and skew** before OCR; rotated scans currently read badly. | ✅ `src/layout/orientation.ts`, `src/app/ocrRunner.ts`: turns, tilt and mirroring found from the ink and how well each version reads; blurry pages sharpened (`src/ocr/preprocess.ts`) |
| 30 | **Search the OCR text** across the library, now that every document has stored words. | ⏳ Phase 8 |
| 31 | **Show preserved regions** as outlines in the viewer (toggle), so users can see what will never be edited. | ⏳ Phase 4 |
| 32 | **More layout fixtures:** a table grid, a stamp across text, a light-coloured logo, a rotated page. The four current ones are all clean layouts. | ⏳ Phase 3 |
| 33 | **Re-run layout without OCR** when only the layout method changes (`layout` id on each result), since it's ~100× cheaper than OCR. | ⏳ Phase 3 |
| 34 | **Remember open folders** across reloads, so the library looks the same after a refresh. | ⏳ Phase 1 |
| 35 | **Show the corrected page:** in the viewer, a toggle that draws corrections over the scan in the matched font, so users see the finished result. | ⏳ Phase 5 |
| 36 | **Re-check neighbours after a fix** and offer to fix every word read the same way. | ✅ `src/review/session.ts` |
| 37 | **"Add to dictionary"** in the fix box, per library, so names and terms the user confirms stop being underlined in every document. | ✅ `src/review/underlines.ts`, `src/app/store.ts` |
| 38 | **Subject vocabulary:** legal, finance, business, medical, insurance, real estate, technology, science, education and government term lists (`data/terms/`) on top of the general word list. Language-aware lists follow the OCR language picker. | ✅ terms · ⏳ languages (Phase 2) |
| 39 | **Re-score old results** when the checks or the user's words change (`verify` key on each result), without re-running OCR. | ✅ `src/app/recheck.ts` |
| 40 | **Manage the dictionary:** a small list of added words with Remove, for words added by mistake. | ✅ `src/ui/dictionaryDialog.ts` |
| 41 | **Suggest corrections** from the word list (closest words by edit distance, weighted by common OCR confusions like rn/m, l/1, O/0), shown as one-click buttons in the fix box. | ✅ `src/verify/suggest.ts`, `channel.ts` |
| 42 | **Subject detection:** guess a document's field from its words and weigh that field's terms more, e.g. "discharge" in a medical record vs. a contract. | ✅ `src/verify/subjects.ts` |

### Added with suggestions
| # | Recommendation | Status |
| --- | --- | --- |
| 43 | **Suggestions in a worker.** Each takes 3–14 ms; a 50-page document re-scores in a few seconds on the main thread. | ✅ `src/workers/verify.worker.ts`: whole-document re-scoring runs there (falls back to the main thread), and never overwrites a fix made meanwhile |
| 44 | **Optional in-browser language model** (transformers.js / WebLLM, WebGPU) to re-rank the top suggestions with whole-sentence context. | ⏸ After v1 (see below) |
| 45 | **Use render-and-compare to choose between suggestions:** draw each in the matched font and keep the one that looks like the scan. | ✅ `src/fonts/shape.ts`, `src/verify/readings.ts`. Punctuation and case turned out not to be decidable at fax resolution (Phase 6 notes) |
| 46 | **Learn across libraries** with an export/import of what was learned, for teams scanning on the same machines. | ✅ "My dictionary → Save to a file / Load from a file" (`src/export/learningFile.ts`) |

## After v1

Parked until v1 ships. Each line says why it waits.

- **#44 Optional in-browser language model** (transformers.js / WebLLM). A 100 MB+ download that would have to be self-hosted under the CSP. Its own condition isn't met: the eval has no errors where the context model picks the wrong word; the two left are punctuation and case, which only the scan's pixels can settle (#45).
- Sharing what was learned automatically between people (beyond the file in "My dictionary").
- Using shape evidence to *raise* confidence (a reading that clearly looks best could skip the underline: 4 of the fax's 5 false underlines would clear), once more fixtures show the margin is not noise. Belongs with #17.
- #10 later ideas (tables, DOCX export, comparing versions), #22 password-protected backups, #23 streamed backups, #24 backup reminder, #26 PDF passwords, #28 pause OCR, #30/#18 library search, #31 region outlines, #33 layout-only re-run, #34 remember open folders, #38 more languages.

## Out of scope for v1
- Accounts, cloud sync, collaboration.
- Handwriting recognition (handwriting is kept as a locked image region).
- Generating fonts from glyphs (we match to a bundled font instead).
