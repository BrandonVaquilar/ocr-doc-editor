import { ENGINE_ID, createOcrEngine, type OcrEngine } from "../ocr/engine";
import { PREPROCESS_ID } from "../ocr/preprocess";
import { preprocessForOcr, stopPreprocessWorker, type Preprocessed } from "../ocr/preprocessClient";
import { LAYOUT_ID, dropWordsInPreserved, findPreservedRegions } from "../layout/preserved";
import { loadDictionary } from "../verify/dictionary";
import { checkerKey, scorePage, withUserWords, type Dictionary } from "../verify/lexical";
import { createJobQueue, type JobContext } from "../ocr/queue";
import type { DocumentOcr, PageOcr } from "../core/types";
import { findDocument, walkDocuments } from "../library/tree";
import { OCR_DPI, openPageSource, scaleForDpi } from "../render/pages";
import type { Store } from "./store";

/**
 * Background OCR: every document that isn't done is queued automatically,
 * including after a reload. Per page: render at 300 DPI, despeckle in a
 * worker, recognize with Tesseract, drop "words" read inside logos, seals and
 * signatures, then adjust scores with spelling and pattern checks. Results
 * are saved with the document.
 */
export interface OcrRunnerDeps {
  createEngine: () => Promise<OcrEngine>;
  preprocess: (image: ImageData) => Promise<Preprocessed>;
  /** Word list for the spelling and pattern checks; null runs OCR without them. */
  dictionary: () => Promise<Dictionary | null>;
  concurrency: number;
  /** Engines are stopped after this long with nothing to do, to free memory. */
  idleMs: number;
}

const defaultConcurrency = () => Math.min(2, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

export function startOcrRunner(store: Store, deps: Partial<OcrRunnerDeps> = {}) {
  const d: OcrRunnerDeps = {
    createEngine: () => createOcrEngine(),
    preprocess: preprocessForOcr,
    dictionary: () =>
      loadDictionary().catch((err: unknown) => {
        console.warn("Word list unavailable; scores use OCR confidence only", err);
        return null;
      }),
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
      const base = await d.dictionary();
      const userWords = store.get().userWords;
      const dict = base && withUserWords(base, userWords);
      const pages: PageOcr[] = [];
      ctx.progress(0, source.pageCount);
      for (let i = 0; i < source.pageCount; i++) {
        if (ctx.signal.aborted) return;
        const canvas = document.createElement("canvas");
        await source.render(i, canvas, scaleForDpi(doc.docKind, OCR_DPI));
        const image = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
        const { width, height } = canvas;
        canvas.width = canvas.height = 0; // free the canvas memory now
        const { png, ink } = await d.preprocess(image);
        const raw = await engine.recognize(png, `p${i}-`);
        const preserved = findPreservedRegions(ink, raw.words, { width, height });
        const kept = dropWordsInPreserved(raw.lines, raw.words, preserved);
        const { lines } = kept;
        const words = dict ? scorePage(kept.lines, kept.words, dict) : kept.words;
        pages.push({ index: i, widthPx: width, heightPx: height, dpi: doc.docKind === "pdf" ? OCR_DPI : null, lines, words, preserved });
        ctx.progress(i + 1, source.pageCount);
      }
      if (ctx.signal.aborted) return;
      const result: DocumentOcr = { docId: id, engine: ENGINE_ID, preprocess: PREPROCESS_ID, layout: LAYOUT_ID, createdAt: new Date().toISOString(), pages };
      if (dict) result.verify = checkerKey(userWords);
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
