import type { HandwritingRequest, HandwritingResponse } from "../workers/handwriting.worker";

/**
 * Sends line images to the handwriting worker, one at a time (the model is
 * the slow part; one copy of it is enough). The worker is stopped after a
 * while with nothing to do, to free the model's memory.
 */
const IDLE_MS = 60_000;
let worker: Worker | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let nextId = 1;
const pending = new Map<number, { ok: (text: string) => void; err: (e: Error) => void }>();

function getWorker(): Worker {
  clearTimeout(idle);
  if (worker) return worker;
  worker = new Worker(new URL("../workers/handwriting.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<HandwritingResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if ("text" in e.data) p.ok(e.data.text);
    else p.err(new Error(e.data.error));
    if (pending.size === 0) idle = setTimeout(stopHandwritingWorker, IDLE_MS);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.err(new Error(e.message || "Handwriting worker failed"));
    pending.clear();
    stopHandwritingWorker();
  };
  return worker;
}

/** Reads one line image (RGBA; the buffer is transferred). */
export function readHandwriting(line: ImageData): Promise<string> {
  if (typeof Worker === "undefined") return Promise.reject(new Error("No workers here"));
  const id = nextId++;
  const rgba = line.data.buffer as ArrayBuffer;
  return new Promise((ok, err) => {
    pending.set(id, { ok, err });
    getWorker().postMessage({ id, baseUrl: document.baseURI, rgba, width: line.width, height: line.height } satisfies HandwritingRequest, [rgba]);
  });
}

export function stopHandwritingWorker(): void {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
}
