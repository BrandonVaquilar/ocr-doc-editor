import { ENGINE_ID, createOcrEngine, type OcrEngine } from "../ocr/engine";
import { PREPROCESS_ID } from "../ocr/preprocess";
import { compareShapes, preprocessForOcr, releasePage, stopPreprocessWorker, type Preprocessed } from "../ocr/preprocessClient";
import { LAYOUT_ID, dropWordsInPreserved, findPreservedRegions } from "../layout/preserved";
import { alignLines } from "../layout/alignment";
import { rescoreDocument, scorePage, type Checker } from "../verify/lexical";
import { createJobQueue, type JobContext } from "../ocr/queue";
import type { DocumentOcr, Line, PageOcr, Word } from "../core/types";
import { findDocument, walkDocuments } from "../library/tree";
import { OCR_DPI, openPageSource, scaleForDpi } from "../render/pages";
import type { Store } from "./store";

/**
 * Background OCR: every document that isn't done is queued automatically,
 * including after a reload. Per page: render at 300 DPI, despeckle in a
 * worker, recognize with Tesseract, drop "words" read inside logos, seals and
 * signatures, adjust scores with spelling and pattern checks, and draw the
 * uncertain words' possible readings in the page's matched font to compare
 * them with the scan. Then the whole document is scored with context. Results
 * are saved with the document.
 */
export interface OcrRunnerDeps {
  createEngine: () => Promise<OcrEngine>;
  /** `keep` leaves the cleaned page in the worker for `shapes`. */
  preprocess: (image: ImageData, keep: boolean) => Promise<Preprocessed>;
  /** Render-and-compare on a kept page (fonts + readings of uncertain words); null skips it. */
  shapes: ((page: number, lines: Line[], words: Word[]) => Promise<{ lines: Line[]; words: Word[] }>) | null;
  release: (page: number) => void;
  /** Word checks (spelling, patterns, context); null runs OCR without them. */
  checks: () => Promise<Checker | null>;
  concurrency: number;
  /** Engines are stopped after this long with nothing to do, to free memory. */
  idleMs: number;
}

const defaultConcurrency = () => Math.min(2, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

export function startOcrRunner(store: Store, deps: Partial<OcrRunnerDeps> = {}) {
  const d: OcrRunnerDeps = {
    createEngine: () => createOcrEngine(),
    preprocess: preprocessForOcr,
    shapes: compareShapes,
    release: releasePage,
    checks: async () => null,
    concurrency: defaultConcurrency(),
    idleMs: 30_000,
    ...deps,
  };

  /** Documents queued or running in this session, to cancel them if deleted. */
  const tracked = new Set<string>();

  // A small pool: engines are created on demand and reused.
  const free: OcrEngine[] = [];
  let created = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const acquire = async () => free.pop() ?? (created++, await d.createEngine());
  const release = (e: OcrEngine) => free.push(e);
  const shutDown = () => {
    for (const e of free.splice(0)) void e.terminate();
    created = 0;
    stopPreprocessWorker();
  };

  const queue = createJobQueue({
    concurrency: d.concurrency,
    run: (id, ctx) => ocrDocument(id, ctx).finally(() => tracked.delete(id)),
    onProgress: (id, done, total) => store.setProgress(id, done, total),
    onIdle: () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(shutDown, d.idleMs);
    },
  });

  async function ocrDocument(id: string, ctx: JobContext) {
    clearTimeout(idleTimer);
    const doc = findDocument(store.get().library, id);
    const blob = store.get().files.get(id);
    if (!doc || !blob) return;
    if (!(await store.setStatus(id, { status: "processing", error: undefined }))) return;

    let engine: OcrEngine | null = null;
    const source = await openPageSource(blob, doc.docKind).catch(async (err: unknown) => {
      await store.setStatus(id, { status: "failed", error: "The file couldn't be opened. It may be damaged or password-protected." });
      console.warn(`OCR skipped ${doc.path}: file couldn't be opened`, err); // expected for damaged files; shown in the UI
      return null;
    });
    if (!source) return;
    try {
      engine = await acquire();
      const checks = await d.checks();
      const dict = checks?.dict;
      const pages: PageOcr[] = [];
      ctx.progress(0, source.pageCount);
      for (let i = 0; i < source.pageCount; i++) {
        if (ctx.signal.aborted) return;
        const canvas = document.createElement("canvas");
        await source.render(i, canvas, scaleForDpi(doc.docKind, OCR_DPI));
        const image = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
        const { width, height } = canvas;
        canvas.width = canvas.height = 0; // free the canvas memory now
        const shapes = d.shapes;
        const { png, ink, page } = await d.preprocess(image, !!shapes);
        try {
          const raw = await engine.recognize(png, `p${i}-`);
          const preserved = findPreservedRegions(ink, raw.words, { width, height });
          const kept = dropWordsInPreserved(raw.lines, raw.words, preserved);
          let lines: Line[] = alignLines(kept.lines, kept.words); // from the word boxes; refined with the font below
          let words: Word[] = dict ? scorePage(kept.lines, kept.words, dict) : kept.words;
          if (shapes) {
            // Suggestions from the pages so far, then match the page's font, align its lines, and
            // draw the suggestions in that font to compare them with the scan.
            const sofar = { docId: id, engine: ENGINE_ID, preprocess: PREPROCESS_ID, layout: LAYOUT_ID, createdAt: "", pages: [...pages, { index: i, widthPx: width, heightPx: height, dpi: null, lines, words, preserved }] };
            const suggested = checks ? scorePage(lines, words, checks.dict, checks.smart?.(sofar)) : words;
            const ev = await shapes(page, lines, suggested).catch((err: unknown) => (console.warn("Render-and-compare skipped for a page", err), null));
            if (ev) {
              const found = new Map(ev.words.map((w) => [w.id, w.shapes]));
              lines = ev.lines;
              words = words.map((w) => (found.get(w.id) ? { ...w, shapes: found.get(w.id) } : w));
            }
          }
          pages.push({ index: i, widthPx: width, heightPx: height, dpi: doc.docKind === "pdf" ? OCR_DPI : null, lines, words, preserved });
        } finally {
          if (shapes) d.release(page);
        }
        ctx.progress(i + 1, source.pageCount);
      }
      if (ctx.signal.aborted) return;
      let result: DocumentOcr = { docId: id, engine: ENGINE_ID, preprocess: PREPROCESS_ID, layout: LAYOUT_ID, createdAt: new Date().toISOString(), pages };
      // Second pass with context (needs the whole document's confident words first).
      if (checks) result = await rescoreDocument(result, checks);
      await store.saveOcr(result);
    } catch (err) {
      console.error(err);
      if (!ctx.signal.aborted) await store.setStatus(id, { status: "failed", error: "Text recognition failed on this document." });
    } finally {
      source.close();
      if (engine) release(engine);
    }
  }

  // Cancel jobs for documents that were deleted.
  store.subscribe((s) => {
    if (tracked.size === 0) return;
    const ids = new Set([...walkDocuments(s.library)].map((x) => x.id));
    for (const x of [...tracked]) if (!ids.has(x)) (queue.cancel(x), tracked.delete(x));
  });
  const enqueue = (id: string) => {
    tracked.add(id);
    queue.add(id);
  };

  return {
    /** Queues every document that has no OCR yet (after load, after import). */
    queuePending() {
      for (const doc of walkDocuments(store.get().library)) {
        if (doc.status !== "ready" && doc.status !== "failed" && !queue.has(doc.id)) enqueue(doc.id);
      }
    },
    async retry(id: string) {
      if (await store.setStatus(id, { status: "queued", error: undefined })) enqueue(id);
    },
    get busy() {
      return queue.running + queue.waiting;
    },
    stop() {
      shutDown();
    },
  };
}

export type OcrRunner = ReturnType<typeof startOcrRunner>;
