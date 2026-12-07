/**
 * A small job queue with a concurrency limit, used to OCR documents in the
 * background. Jobs can be cancelled while waiting or running (via AbortSignal).
 * No DOM; the work itself is supplied by the caller.
 */
export interface JobContext {
  signal: AbortSignal;
  /** `done` may be a fraction (part of a page); `step` says what is being done. */
  progress(done: number, total: number, step?: string): void;
}

export interface QueueOptions {
  concurrency: number;
  run(id: string, ctx: JobContext): Promise<void>;
  onProgress?(id: string, done: number, total: number, step?: string): void;
  /** Called when the last running job finishes and nothing is waiting. */
  onIdle?(): void;
}

export interface JobQueue {
  add(id: string): void;
  cancel(id: string): void;
  has(id: string): boolean;
  readonly waiting: number;
  readonly running: number;
}

export function createJobQueue(opts: QueueOptions): JobQueue {
  const waiting: string[] = [];
  const running = new Map<string, AbortController>();

  const pump = () => {
    while (running.size < Math.max(1, opts.concurrency) && waiting.length) {
      const id = waiting.shift()!;
      const ctrl = new AbortController();
      running.set(id, ctrl);
      opts
        .run(id, { signal: ctrl.signal, progress: (d, t, step) => !ctrl.signal.aborted && opts.onProgress?.(id, d, t, step) })
        .catch((err: unknown) => console.error(`OCR job ${id} failed`, err))
        .finally(() => {
          running.delete(id);
          pump();
          if (running.size === 0 && waiting.length === 0) opts.onIdle?.();
        });
    }
  };

  return {
    add(id) {
      if (running.has(id) || waiting.includes(id)) return;
      waiting.push(id);
      pump();
    },
    cancel(id) {
      const i = waiting.indexOf(id);
      if (i >= 0) waiting.splice(i, 1);
      running.get(id)?.abort();
    },
    has: (id) => running.has(id) || waiting.includes(id),
    get waiting() {
      return waiting.length;
    },
    get running() {
      return running.size;
    },
  };
}
