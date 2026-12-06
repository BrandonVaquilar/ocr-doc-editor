import { describe, expect, it } from "vitest";
import { flattenLight } from "./light";

/** A page (paper 220, a shadow fading to 120 in one corner, an ink stroke) on a dark table (90) at the left. */
function photo() {
  const W = 400, H = 300, g = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const shadow = Math.max(0, 1 - Math.hypot(x - 400, y - 300) / 250); // 0..1 towards the bottom-right corner
      g[y * W + x] = x < 100 ? 90 + ((x * 7 + y * 13) % 9) : 220 - 100 * shadow;
    }
  for (let x = 150; x < 350; x++) g[150 * W + x] = g[151 * W + x] = 60; // a stroke of ink
  return { g, W, H };
}

describe("flattenLight", () => {
  it("evens out a shadow on the page and leaves the table as it was", () => {
    const { g, W, H } = photo();
    const before = g.slice();
    flattenLight(g, W, H);
    expect(g[290 * W + 390]).toBeGreaterThan(200); // deep in the shadow (was 120): paper now
    expect(g[50 * W + 200]).toBeGreaterThan(240); // lit paper: white
    expect(g[150 * W + 340]).toBeLessThan(80); // ink stays dark
    for (const p of [10 * W + 10, 200 * W + 50, 280 * W + 60]) expect(g[p]).toBe(before[p]); // the table is untouched
  });
  it("leaves an evenly lit scan unchanged", () => {
    const W = 200, H = 200, g = new Uint8ClampedArray(W * H).fill(245);
    for (let x = 20; x < 180; x++) g[100 * W + x] = 150; // faint ink stays faint
    const before = g.slice();
    flattenLight(g, W, H);
    expect(g).toEqual(before);
  });
});
