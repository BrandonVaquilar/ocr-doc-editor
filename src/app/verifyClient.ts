import type { DocumentOcr } from "../core/types";
import type { Learned } from "../verify/context";
import type { VerifyRequest, VerifyResponse } from "../workers/verify.worker";

/**
 * Sends a document to the verify worker to be re-scored, so suggestions for a
 * long document never freeze the page. The worker is stopped after a while
 * with nothing to do, to free the word list's memory.
 */
const IDLE_MS = 60_000;
let worker: Worker | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let nextId = 1;
const pending = new Map<number, { ok: (r: DocumentOcr) => void; err: (e: Error) => void }>();

function getWorker(): Worker {
  clearTimeout(idle);
  if (worker) return worker;
  worker = new Worker(new URL("../workers/verify.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<VerifyResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if ("result" in e.data) p.ok(e.data.result);
    else p.err(new Error(e.data.error));
    if (pending.size === 0) idle = setTimeout(stopVerifyWorker, IDLE_MS);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.err(new Error(e.message || "Verify worker failed"));
    pending.clear();
    stopVerifyWorker();
  };
  return worker;
}

export function rescoreInWorker(result: DocumentOcr, userWords: ReadonlySet<string>, learned: Learned): Promise<DocumentOcr> {
  if (typeof Worker === "undefined") return Promise.reject(new Error("No workers here"));
  const id = nextId++;
  return new Promise((ok, err) => {
    pending.set(id, { ok, err });
    getWorker().postMessage({ id, baseUrl: document.baseURI, result, userWords: [...userWords], learned } satisfies VerifyRequest);
  });
}

export function stopVerifyWorker(): void {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
}
