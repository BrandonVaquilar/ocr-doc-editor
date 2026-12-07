import { ENGINE_ID, createOcrEngine, type OcrEngine } from "../ocr/engine";
import { PREPROCESS_ID } from "../ocr/preprocess";
import type { WordPairs } from "../verify/pairs";
import { readOnServer } from "./serverCheck";
import { fixWordsFrom, handwritingConfidence, inkOf, isNoise, lineCrop, messyLines, preferHandwriting, readsAsWords, splitIntoWords, tidyHandwriting, withHandwriting, withoutLine } from "../ocr/handwriting";
import { readHandwriting, stopHandwritingWorker } from "../ocr/handwritingClient";
import { compareShapes, preprocessForOcr, releasePage, stopPreprocessWorker, type Preprocessed } from "../ocr/preprocessClient";
import { LAYOUT_ID, dropWordsInPreserved, findPreservedRegions } from "../layout/preserved";
import { alignLines } from "../layout/alignment";
import { columnRows, findColumns, rowCrop, rowLines, withColumns } from "../layout/columns";
import { rescoreDocument, scorePage, type Checker } from "../verify/lexical";
import { createJobQueue, type JobContext } from "../ocr/queue";
import type { BBox, DocumentOcr, Line, PageOcr, Word } from "../core/types";
import { findDocument, walkDocuments } from "../library/tree";
import { OCR_DPI, openPageSource, scaleForDpi, withRotations } from "../render/pages";
import { betterTurn, keepLevelled, MIN_TILT, readingScore, readsUpright, textAxis, textTilt, turnsToTry, type Rotation, type Turn } from "../layout/orientation";
import { checkToken } from "../verify/lexical";
import type { Store } from "./store";

/**
 * Background OCR: every document that isn't done is queued automatically,
 * including after a reload. Per page: render at 300 DPI, despeckle in a
 * worker, recognize with Tesseract, drop "words" read inside logos, seals and
 * signatures, adjust scores with spelling and pattern checks, and draw the
 * uncertain words' possible readings in the page's matched font to compare
 * them with the scan. Lines that read badly are read again with a handwriting
 * model, and that reading is kept when it looks more like words. Then the
 * whole document is scored with context. Results are saved with the document.
 */
export interface OcrRunnerDeps {
  createEngine: () => Promise<OcrEngine>;
  /** `keep` leaves the cleaned page in the worker for `shapes`. */
  preprocess: (image: ImageData, keep: boolean) => Promise<Preprocessed>;
  /** Render-and-compare on a kept page (fonts + readings of uncertain words); null skips it. */
  shapes: ((page: number, lines: Line[], words: Word[]) => Promise<{ lines: Line[]; words: Word[] }>) | null;
  release: (page: number) => void;
  /** Reads one line image as handwriting (the buffer is transferred); null skips the handwriting pass. */
  handwriting: ((line: ImageData) => Promise<string>) | null;
  /** Reads one line on the site's server (docs/SERVER.md); null to read it here instead. */
  readOnServer: (line: ImageData, signal: AbortSignal) => Promise<string | null>;
  /** Told when a step couldn't run on this device (the handwriting model), with why; once per kind of problem. */
  onProblem: (message: string) => void;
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
    handwriting: readHandwriting,
    checks: async () => null,
    onProblem: () => {},
    readOnServer: (line, signal) => readOnServer(line, signal),
    concurrency: defaultConcurrency(),
    idleMs: 30_000,
    ...deps,
  };

  let handwritingWarned = false;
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
    stopHandwritingWorker();
  };

  const queue = createJobQueue({
    concurrency: d.concurrency,
    run: (id, ctx) => ocrDocument(id, ctx).finally(() => tracked.delete(id)),
    onProgress: (id, done, total, step) => store.setProgress(id, done, total, step),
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
    // Pages found sideways or upside down are read (and later shown) turned upright.
    const rotations = new Map<number, Turn>();
    const opened = await openPageSource(blob, doc.docKind).catch(async (err: unknown) => {
      await store.setStatus(id, { status: "failed", error: "The file couldn't be opened. It may be damaged or password-protected." });
      console.warn(`OCR skipped ${doc.path}: file couldn't be opened`, err); // expected for damaged files; shown in the UI
      return null;
    });
    if (!opened) return;
    const mirrored = new Set<number>();
    const source = withRotations(opened, (k) => rotations.get(k) ?? 0, (k) => mirrored.has(k));
    try {
      engine = await acquire();
      const checks = await d.checks();
      const dict = checks?.dict;
      const pages: PageOcr[] = [];
      const n = source.pageCount;
      /** Progress within page i: reading print is the first 30%, handwriting the next 60%, the checks the rest. */
      const report = (i: number, part: number, step: string) => ctx.progress(i + part, n, n > 1 ? `page ${i + 1} of ${n}: ${step}` : step);
      for (let i = 0; i < n; i++) {
        if (ctx.signal.aborted) return;
        report(i, 0, "reading print");
        const shapes = d.shapes;
        /** Draws, cleans and reads page i as it is turned now. */
        const readTurned = async () => {
          const canvas = document.createElement("canvas");
          await source.render(i, canvas, scaleForDpi(doc.docKind, OCR_DPI));
          const image = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
          const { width, height } = canvas;
          canvas.width = canvas.height = 0; // free the canvas memory now
          const pre = await d.preprocess(image, !!shapes);
          return { width, height, ...pre, raw: await engine!.recognize(pre.png, `p${i}-`) };
        };
        let first = await readTurned();
        // Reads as junk: maybe the page is sideways or upside down. Try the likely turns, keep the clearly better one.
        if (dict && !readsUpright(first.raw.words, isWordIn(dict))) {
          const upright = readingScore(first.raw.words, isWordIn(dict));
          let best = { turn: 0 as Rotation, flip: false, score: upright, read: first };
          const tryTurn = async (turn: Rotation, flip: boolean) => {
            report(i, 0.05, "checking which way up the page is");
            rotations.set(i, turn);
            if (flip) mirrored.add(i);
            else mirrored.delete(i);
            const r = await readTurned();
            const score = readingScore(r.raw.words, isWordIn(dict));
            if (score > best.score) {
              if (best.read !== first && shapes) d.release(best.read.page);
              best = { turn, flip, score, read: r };
            } else if (shapes) d.release(r.page);
          };
          const axis = textAxis(first.ink);
          for (const turn of turnsToTry(axis)) if (!ctx.signal.aborted) await tryTurn(turn, false);
          // No turn reads: perhaps a mirror image (a front-camera photo, a page scanned through from the back).
          if (!readsUpright(best.read.raw.words, isWordIn(dict))) for (const turn of [0, ...turnsToTry(axis)] as Rotation[]) if (!ctx.signal.aborted) await tryTurn(turn, true);
          if ((best.turn || best.flip) && betterTurn(upright, best.score)) {
            if (shapes) d.release(first.page);
            first = best.read;
            rotations.set(i, best.turn);
            if (best.flip) mirrored.add(i);
            else mirrored.delete(i);
          } else {
            if (best.read !== first && shapes) d.release(best.read.page);
            rotations.delete(i);
            mirrored.delete(i);
          }
        }
        // Crooked (a phone photo, a page fed in at an angle): level it and read again. Kept if it reads
        // better, or, on a page OCR reads poorly (handwriting), if the lines are clearly straighter and it reads about as well.
        const tilt = dict ? textTilt(first.ink) : null;
        if (dict && tilt !== null && Math.abs(tilt.degrees) >= MIN_TILT && !ctx.signal.aborted) {
          report(i, 0.1, "levelling the page");
          const was = rotations.get(i) ?? 0;
          rotations.set(i, was - tilt.degrees);
          const levelled = await readTurned();
          const asIs = first.raw.words, isWord = isWordIn(dict);
          if (keepLevelled(readingScore(asIs, isWord), readingScore(levelled.raw.words, isWord), tilt.clearer, readsUpright(asIs, isWord))) {
            if (shapes) d.release(first.page);
            first = levelled;
          } else {
            if (shapes) d.release(levelled.page);
            if (was) rotations.set(i, was);
            else rotations.delete(i);
          }
        }
        const { width, height, png, ink, page } = first;
        try {
          let raw = first.raw;
          const cols = d.handwriting ? await byColumns(engine, png, i, raw, ink, { width, height }, dict) : null;
          if (cols) raw = cols;
          report(i, 0.3, "finding handwriting");
          const preserved = findPreservedRegions(ink, raw.words, { width, height }, { letters: cols?.letters });
          let kept = dropWordsInPreserved(raw.lines, raw.words, preserved);
          if (cols) {
            // Rows OCR saw no words in stay, in their place, for the handwriting model.
            const left = new Set(kept.lines.map((l) => l.id));
            kept = { ...kept, lines: raw.lines.filter((l) => left.has(l.id) || (!l.wordIds.length && cols.rows.has(l.id))).map((l) => kept.lines.find((k) => k.id === l.id) ?? l) };
          }
          if (d.handwriting && dict) {
            const onLine = (k: number, total: number) => report(i, 0.3 + (0.6 * k) / total, `handwriting, line ${Math.min(k + 1, total)} of ${total}`);
            const read = await handwritingPass(source, i, scaleForDpi(doc.docKind, OCR_DPI), { width, height, ...kept }, dict, d.handwriting, ctx.signal, cols?.rows, checks?.pairs, onLine);
            kept = { ...kept, lines: read.lines, words: read.words };
          }
          report(i, 0.9, "checking words");
          let lines: Line[] = alignLines(kept.lines, kept.words); // from the word boxes; refined with the font below
          let words: Word[] = dict ? scorePage(kept.lines, kept.words, dict) : kept.words;
          if (shapes) {
            // Suggestions from the pages so far, then match the page's font, align its lines, and
            // draw the suggestions in that font to compare them with the scan.
            const sofar = { docId: id, engine: ENGINE_ID, preprocess: PREPROCESS_ID, layout: LAYOUT_ID, createdAt: "", pages: [...pages, { index: i, widthPx: width, heightPx: height, dpi: null, lines, words, preserved }] };
            const suggested = checks ? scorePage(lines, words, checks.dict, checks.smart?.(sofar)) : words;
            // Handwriting has no font to match: its lines stay out of the comparison.
            const printed = lines.filter((l) => !l.handwritten);
            const ev = await shapes(page, printed, suggested.filter((w) => !w.handwritten)).catch((err: unknown) => (console.warn("Render-and-compare skipped for a page", err), null));
            if (ev) {
              const found = new Map(ev.words.map((w) => [w.id, w.shapes]));
              const matched = new Map(ev.lines.map((l) => [l.id, l]));
              lines = lines.map((l) => matched.get(l.id) ?? l);
              words = words.map((w) => (found.get(w.id) ? { ...w, shapes: found.get(w.id) } : w));
            }
          }
          pages.push({ index: i, widthPx: width, heightPx: height, dpi: doc.docKind === "pdf" ? OCR_DPI : null, ...(rotations.get(i) ? { rotation: rotations.get(i) } : {}), ...(mirrored.has(i) ? { mirrored: true } : {}), lines, words, preserved });
        } finally {
          if (shapes) d.release(page);
        }
      }
      if (ctx.signal.aborted) return;
      ctx.progress(n - 0.02, n, "checking the whole document");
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

  /**
   * Handwritten lists side by side that Tesseract read straight across (see
   * layout/columns.ts): those rows are found again from the ink, one column
   * at a time, and OCR reads each row on its own. The rows then go to the
   * handwriting model like messy lines (all of them, even those OCR saw no
   * words in). Null when the page has no such columns.
   */
  async function byColumns(
    engine: OcrEngine,
    png: Blob,
    i: number,
    raw: { lines: Line[]; words: Word[] },
    ink: Parameters<typeof findColumns>[0],
    size: { width: number; height: number },
    dict: Checker["dict"] | undefined,
  ): Promise<{ lines: Line[]; words: Word[]; rows: Set<string>; letters: BBox[] } | null> {
    const page: PageOcr = { index: i, widthPx: size.width, heightPx: size.height, dpi: null, lines: raw.lines, words: raw.words, preserved: [] };
    const columns = findColumns(ink, raw.lines, raw.words, new Set(messyLines(page, dict).map((l) => l.id)), size);
    if (!columns) return null;
    try {
      const bitmap = await createImageBitmap(png);
      const read = [];
      const letters: BBox[] = [];
      for (const side of [0, 1] as const) {
        const rows = columnRows(ink, columns, side);
        letters.push(...rows.flatMap((r) => r.letters));
        const reads = [];
        for (const row of rows) {
          const crop = rowCrop(row.bbox, size);
          const canvas = new OffscreenCanvas(crop.width, crop.height);
          canvas.getContext("2d")!.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
          const r = await engine.recognize(await canvas.convertToBlob({ type: "image/png" }), `p${i}-c${side}-`);
          reads.push({ words: r.words.map((w) => ({ ...w, bbox: { ...w.bbox, x: w.bbox.x + crop.x, y: w.bbox.y + crop.y } })) });
        }
        read.push(rowLines(rows, reads, `p${i}-c${side}-`));
      }
      bitmap.close();
      const out = withColumns(raw, columns.band, read);
      return { ...out, rows: new Set(read.flatMap((r) => r.lines.map((l) => l.id))), letters };
    } catch (err) {
      console.warn("Reading by columns skipped for a page", err);
      return null;
    }
  }

  /**
   * Reads the page's messy lines again as handwriting: keeps the better
   * reading, or fixes single words both readers line up on, or drops lines
   * both readers see no words in (background read as text). The page is drawn
   * again for it (the first drawing went to the preprocessing worker), only
   * when there are messy lines. If the model can't run, the OCR reading stays.
   */
  async function handwritingPass(
    source: { render: (i: number, canvas: HTMLCanvasElement, scale: number) => Promise<unknown> },
    i: number,
    scale: number,
    page: { width: number; height: number; lines: Line[]; words: Word[] },
    dict: NonNullable<Checker["dict"]>,
    read: (line: ImageData) => Promise<string>,
    signal: AbortSignal,
    rows: ReadonlySet<string> = new Set(),
    pairs?: WordPairs,
    onLine: (done: number, total: number) => void = () => {},
  ): Promise<{ lines: Line[]; words: Word[] }> {
    let out: PageOcr = { index: i, widthPx: page.width, heightPx: page.height, dpi: null, lines: page.lines, words: page.words, preserved: [] };
    const bad = new Set(messyLines(out, dict).map((l) => l.id));
    // Messy lines, and rows of handwritten columns OCR saw no words in.
    const messy = out.lines.filter((l) => bad.has(l.id) || (rows.has(l.id) && !l.wordIds.length));
    if (!messy.length) return page;
    const canvas = document.createElement("canvas");
    try {
      const g = canvas.getContext("2d", { willReadFrequently: true })!; // before drawing, which would make a default context
      await source.render(i, canvas, scale);
      for (const [k, line] of messy.entries()) {
        if (signal.aborted) break;
        onLine(k, messy.length);
        const crop = lineCrop(line, out);
        if (crop.width < 8 || crop.height < 8) continue;
        const img = g.getImageData(crop.x, crop.y, crop.width, crop.height);
        const ink = inkOf(img); // before the pixels go to the worker
        // The server's stronger reader (it gets this line only); if it's missing, busy or fails, the model here.
        const server = await d.readOnServer(img, signal);
        const text = tidyHandwriting(server ?? (await read(img)));
        const before = new Set(line.wordIds);
        const seen = out.words.filter((w) => before.has(w.id));
        const boxes = () => splitIntoWords(ink, text.trim().split(/\s+/));
        if (!seen.length) out = readsAsWords(text, dict, line.bbox) ? withHandwriting(out, line, text, boxes(), crop, handwritingConfidence([], text)) : withoutLine(out, line);
        else if (preferHandwriting(seen, text, dict, pairs, server === null ? "local" : "server")) out = withHandwriting(out, line, text, boxes(), crop, handwritingConfidence(seen.map((w) => w.ocrText), text));
        else if (isNoise(seen, text, dict, rows.has(line.id))) out = withoutLine(out, line);
        else out = fixWordsFrom(out, line, text, dict) ?? out;
      }
    } catch (err) {
      console.warn("Handwriting pass skipped for a page", err);
      if (!handwritingWarned) {
        handwritingWarned = true;
        d.onProblem(`The handwriting reader couldn't run in this browser, so handwritten lines show what the print reader saw. Reason: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      canvas.width = canvas.height = 0;
    }
    return { lines: out.lines, words: out.words };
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

/** Real words (and numbers) by the document's word list. */
const isWordIn = (dict: NonNullable<Checker["dict"]>) => (w: string) => checkToken(w, dict) === "dictionary";
