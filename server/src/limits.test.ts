import { describe, expect, it } from "vitest";
import { createLimits, DEFAULT_LIMITS } from "./limits.ts";

const clock = (t0 = Date.parse("2026-12-06T12:00:00Z")) => {
  let t = t0;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

describe("admit", () => {
  it("lets a visitor make a few requests at once, then a few a minute", () => {
    const c = clock();
    const l = createLimits({ ...DEFAULT_LIMITS, burst: 3, perMinute: 6, now: c.now });
    expect([1, 2, 3].map(() => l.admit("a").ok)).toEqual([true, true, true]);
    const v = l.admit("a");
    expect(v.ok).toBe(false);
    if (!v.ok) expect([v.status, v.retryAfter]).toEqual([429, 10]);
    expect(l.admit("b").ok).toBe(true); // others aren't held up
    c.advance(10_000);
    expect(l.admit("a").ok).toBe(true);
  });

  it("caps each visitor and everyone per day, until midnight UTC", () => {
    const c = clock();
    const l = createLimits({ ...DEFAULT_LIMITS, burst: 1000, perVisitorPerDay: 5, perDay: 8, now: c.now });
    for (let i = 0; i < 5; i++) expect(l.admit("a").ok).toBe(true);
    const v = l.admit("a");
    expect(v.ok || v.status).toBe(429);
    for (let i = 0; i < 3; i++) expect(l.admit(`b${i}`).ok).toBe(true);
    const all = l.admit("c");
    expect(all.ok || [all.status, all.retryAfter]).toEqual([503, 12 * 3600]);
    c.advance(12 * 3600 * 1000);
    expect(l.admit("a").ok).toBe(true);
  });

  it("remembers a bounded number of visitors", () => {
    const l = createLimits({ ...DEFAULT_LIMITS, maxVisitors: 100 });
    for (let i = 0; i < 1000; i++) l.admit(`v${i}`);
    expect(l.visitors).toBe(100);
  });
});

describe("run", () => {
  it("scores one page at a time and turns pages away when the queue is full", async () => {
    const l = createLimits({ ...DEFAULT_LIMITS, queue: 2 });
    let active = 0, most = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const job = async () => {
      active++;
      most = Math.max(most, active);
      await gate;
      active--;
      return "done";
    };
    const runs = [l.run(job), l.run(job), l.run(job), l.run(job)];
    expect(await runs[3]).toBe("busy");
    release();
    expect(await Promise.all(runs.slice(0, 3))).toEqual(["done", "done", "done"]);
    expect(most).toBe(1);
  });
});
