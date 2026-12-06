import type { Line, Word } from "../core/types";
import type { InkComponent } from "../layout/components";
import type { PreprocessRequest, PreprocessResponse } from "../workers/preprocess.worker";

/**
 * Sends a rendered page to the preprocessing worker and gets back a cleaned
 * PNG for OCR plus the page's ink components for layout. The pixel buffer is
 * transferred, not copied. The cleaned page can stay in the worker (`page`)
 * for render-and-compare after OCR; release it when done.
 */
export interface Preprocessed {
  png: Blob;
  ink: InkComponent[];
  /** Handle of the cleaned page kept in the worker, for `compareShapes`. */
  page: number;
}
let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { ok: (r: PreprocessResponse) => void; err: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("../workers/preprocess.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<PreprocessResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if ("error" in e.data) p.err(new Error(e.data.error));
    else p.ok(e.data);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.err(new Error(e.message || "Preprocessing worker failed"));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function send(msg: PreprocessRequest, transfer: Transferable[] = []): Promise<PreprocessResponse> {
  return new Promise((ok, err) => {
    pending.set(msg.id, { ok, err });
    getWorker().postMessage(msg, transfer);
  });
}

export async function preprocessForOcr(image: ImageData, keep = false): Promise<Preprocessed> {
  const id = nextId++;
  const buffer = image.data.buffer as ArrayBuffer;
  const r = await send({ kind: "prepare", id, rgba: buffer, width: image.width, height: image.height, keep }, [buffer]);
  if (!("png" in r)) throw new Error("Unexpected reply from the preprocessing worker");
  return { png: r.png, ink: r.ink, page: id };
}

/** Matches the kept page's fonts and compares uncertain words' readings with it; releases the page. */
export async function compareShapes(page: number, lines: Line[], words: Word[]): Promise<{ lines: Line[]; words: Word[] }> {
  const r = await send({ kind: "shape", id: nextId++, page, baseUrl: document.baseURI, lines, words });
  if (!("lines" in r)) throw new Error("Unexpected reply from the preprocessing worker");
  return r;
}

export function releasePage(page: number): void {
  worker?.postMessage({ kind: "release", id: nextId++, page } satisfies PreprocessRequest);
}

/** Stops the worker (e.g. when the OCR queue is idle) to free its memory. */
export function stopPreprocessWorker(): void {
  worker?.terminate();
  worker = null;
}
