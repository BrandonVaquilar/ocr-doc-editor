import { describe, expect, it } from "vitest";
import { inkComponents } from "./components";

/** White page with black rectangles. */
function page(width: number, height: number, rects: [number, number, number, number][]) {
  const g = new Uint8Array(width * height).fill(255);
  for (const [x, y, w, h] of rects) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) g[j * width + i] = 0;
  return g;
}

describe("inkComponents", () => {
  it("finds separate blobs with their boxes", () => {
    const g = page(100, 60, [[10, 10, 20, 10], [50, 20, 6, 30]]);
    const c = inkComponents(g, 100, 60).sort((a, b) => a.bbox.x - b.bbox.x);
    expect(c.map((x) => x.bbox)).toEqual([
      { x: 10, y: 10, width: 20, height: 10 },
      { x: 50, y: 20, width: 6, height: 30 },
    ]);
    expect(c[0]!.ink).toBe(200);
  });

  it("joins diagonal neighbours (8-connected) and shapes that wrap around", () => {
    // A "U": the two arms meet only at the bottom, after both were started.
    const g = page(40, 40, [[0, 0, 4, 30], [20, 0, 4, 30], [0, 26, 24, 4], [24, 30, 2, 2]]);
    const c = inkComponents(g, 40, 40, { scale: 1 });
    expect(c).toHaveLength(1);
    expect(c[0]!.bbox).toEqual({ x: 0, y: 0, width: 26, height: 32 });
  });

  it("drops single-cell noise", () => {
    const g = page(50, 50, [[5, 5, 1, 1], [30, 30, 10, 10]]);
    expect(inkComponents(g, 50, 50)).toHaveLength(1);
  });

  it("handles sizes that don't divide by the grid", () => {
    const g = page(33, 21, [[30, 18, 3, 3]]);
    expect(inkComponents(g, 33, 21)[0]!.bbox).toEqual({ x: 30, y: 18, width: 3, height: 3 });
  });
});
