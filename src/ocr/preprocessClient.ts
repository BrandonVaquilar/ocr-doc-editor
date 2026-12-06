import type { InkComponent } from "../layout/components";
import type { PreprocessRequest, PreprocessResponse } from "../workers/preprocess.worker";

/**
 * Sends a rendered page to the preprocessing worker and gets back a cleaned
 * PNG for OCR plus the page's ink components for layout. The pixel buffer is
 * transferred, not copied.
 */
export interface Preprocessed {
  png: Blob;
  ink: InkComponent[];
}
let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { ok: (r: Preprocessed) => void; err: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("../workers/preprocess.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<PreprocessResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if ("png" in e.data) p.ok({ png: e.data.png, ink: e.data.ink });
    else p.err(new Error(e.data.error));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.err(new Error(e.message || "Preprocessing worker failed"));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

export function preprocessForOcr(image: ImageData): Promise<Preprocessed> {
  const id = nextId++;
  const buffer = image.data.buffer as ArrayBuffer;
  return new Promise((ok, err) => {
    pending.set(id, { ok, err });
    getWorker().postMessage({ id, rgba: buffer, width: image.width, height: image.height } satisfies PreprocessRequest, [buffer]);
  });
}

/** Stops the worker (e.g. when the OCR queue is idle) to free its memory. */
export function stopPreprocessWorker(): void {
  worker?.terminate();
  worker = null;
}
