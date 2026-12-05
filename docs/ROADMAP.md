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

### Phase 1: Ingest ⏳
- Upload by drag-and-drop or file picker: PDF, PNG, JPEG (TIFF later).
- Render PDF pages at 300 DPI with pdf.js; read EXIF orientation for photos.
- Normalize: grayscale copy for analysis, deskew estimate. **Keep the original bitmap untouched.**
- Store the original file plus its SHA-256 hash in the project.
- Page viewer with zoom and pan.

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

## Evaluation (from Phase 2 on)
- `tests/fixtures/`: **synthetic** documents only (generated letters, invoices and forms with fake logos), each with a ground-truth JSON file.
- Metrics tracked in CI: character and word error rates (CER/WER), font-match accuracy, and how well confidences predict errors (bucket precision).
- A pull request that makes these metrics worse beyond a set tolerance fails CI.

---

## Recommendations

1. **Keep it 100% client-side.** No server means no keys, no storage of sensitive legal papers, and free hosting. This is the main privacy selling point.
2. **Never destroy the original.** Treat edits as layers over the original bitmap. Keep the original file and its SHA-256 hash in every project.
3. **Responsible use and audit trail.** Editing documents used for legal purposes is close to forgery. Ship a change log, an optional "edited" marker on exports, and a clear statement in the README that the tool is for correcting and reusing your own documents. This also makes the project stronger as a portfolio piece.
4. **Font licensing.** Bundle only OFL/Apache fonts, with their license files in `public/fonts/`. Never ship Times New Roman, Arial or Calibri; use the metric-compatible substitutes.
5. **Self-host OCR assets.** Serve the Tesseract WASM and language data from the app with pinned versions. Add a strict Content Security Policy. This also allows an offline PWA later.
6. **Measure, then tune.** Tesseract confidences aren't calibrated, so set bucket thresholds from the fixture metrics rather than guessing.
7. **Enforce module boundaries.** Add `dependency-cruiser` (or an ESLint boundaries rule) so pipeline modules can't import UI code.
8. **Protect `main`.** Once the bootstrap is in, add a ruleset: pull requests only, with the `check` and `Secret scan` jobs required.
9. **Avoid OpenCV.js for now.** It is about 8 MB. Small hand-written image operations (binarize, connected components, projection profiles) cover phases 1–3. Load it lazily only if deskew or inpainting needs it.
10. **Later ideas:** table detection, handwriting kept as image, export to DOCX, side-by-side comparison of two versions of a document.

## Out of scope for v1
- Accounts, cloud sync, collaboration.
- Handwriting recognition (handwriting is kept as a locked image region).
- Generating fonts from glyphs (we match to a bundled font instead).
