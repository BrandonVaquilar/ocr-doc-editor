import { describe, expect, it } from "vitest";
import { createJobQueue, type JobContext } from "./queue";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("createJobQueue", () => {
  it("runs at most `concurrency` jobs at once, in order", async () => {
    const started: string[] = [];
    const gates = new Map<string, ReturnType<typeof deferred>>();
    const q = createJobQueue({
      concurrency: 2,
      run: async (id) => {
        started.push(id);
        const g = deferred();
        gates.set(id, g);
        await g.promise;
      },
    });
    ["a", "b", "c", "d"].forEach((id) => q.add(id));
    await tick();
    expect(started).toEqual(["a", "b"]);
    expect([q.running, q.waiting]).toEqual([2, 2]);
    gates.get("a")!.resolve();
    await tick();
    expect(started).toEqual(["a", "b", "c"]);
  });

  it("ignores duplicates and reports idle when done", async () => {
    let runs = 0;
    let idle = 0;
    const q = createJobQueue({ concurrency: 1, run: async () => void runs++, onIdle: () => void idle++ });
    q.add("a");
    q.add("a");
    await tick();
    await tick();
    expect(runs).toBe(1);
    expect(idle).toBe(1);
  });

  it("cancels waiting jobs and aborts running ones", async () => {
    const seen: string[] = [];
    let ctxA!: JobContext;
    const gate = deferred();
    const q = createJobQueue({
      concurrency: 1,
      run: async (id, ctx) => {
        seen.push(id);
        if (id === "a") {
          ctxA = ctx;
          await gate.promise;
        }
      },
    });
    q.add("a");
    q.add("b");
    q.cancel("b");
    await tick();
    q.cancel("a");
    expect(ctxA.signal.aborted).toBe(true);
    gate.resolve();
    await tick();
    expect(seen).toEqual(["a"]);
  });

  it("keeps going after a job throws, and forwards progress", async () => {
    const progress: string[] = [];
    const q = createJobQueue({
      concurrency: 1,
      run: async (id, ctx) => {
        ctx.progress(1, 2);
        if (id === "bad") throw new Error("boom");
      },
      onProgress: (id, d, t) => progress.push(`${id}:${d}/${t}`),
    });
    const orig = console.error;
    console.error = () => {};
    q.add("bad");
    q.add("good");
    await tick();
    await tick();
    console.error = orig;
    expect(progress).toEqual(["bad:1/2", "good:1/2"]);
  });
});
