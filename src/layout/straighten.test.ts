import { describe, expect, it } from "vitest";
import type { Line, PageOcr, Word } from "../core/types";
import { mapPoint, planStraighten, straightenPage } from "./straighten";

const W = 2000, H = 2000;
const rad = (d: number) => (d * Math.PI) / 180;

/** A line of 4 words starting at (x0, baseline y0) tilted by `skew` degrees (clockwise). */
function line(id: string, x0: number, y0: number, skew: number): { line: Line; words: Word[] } {
  const words = [0, 1, 2, 3].map((i): Word => {
    const x = x0 + i * 300;
    const base = y0 + Math.tan(rad(skew)) * (x - x0);
    return { id: `${id}${i}`, lineId: id, ocrText: "word", alternatives: [], review: "pending", scores: { ocr: 1, final: 1 }, bbox: { x, y: base - 40, width: 250, height: 50 } };
  });
  const ys = words.map((w) => w.bbox.y);
  return {
    words,
    line: { id, wordIds: words.map((w) => w.id), bbox: { x: x0, y: Math.min(...ys), width: 1150, height: Math.max(...ys) - Math.min(...ys) + 50 }, alignment: { baselineY: y0, xHeight: 25, capHeight: 36, skewDeg: skew } },
  };
}

function page(lines: { line: Line; words: Word[] }[], extra: Partial<PageOcr> = {}): PageOcr {
  return { index: 0, widthPx: W, heightPx: H, dpi: 300, preserved: [], lines: lines.map((l) => l.line), words: lines.flatMap((l) => l.words), ...extra };
}

describe("straighten", () => {
  it("leaves a straight page alone", () => {
    expect(planStraighten(page([line("a", 200, 400, 0), line("b", 200, 500, 0.02)]))).toBeNull();
  });

  it("turns a skewed page back so its lines run level", () => {
    const p = page([line("a", 200, 400, 2), line("b", 200, 500, 2), line("c", 200, 600, 2)]);
    const plan = planStraighten(p)!;
    expect(plan.angleDeg).toBe(2);
    expect(plan.lines).toEqual([]);
    const flat = straightenPage(p, plan);
    for (const l of flat.lines) {
      expect(l.alignment!.skewDeg).toBe(0);
      const words = flat.words.filter((w) => w.lineId === l.id);
      const bottoms = words.map((w) => w.bbox.y + w.bbox.height);
      expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThan(1); // level
    }
    // Lines keep their spacing.
    const ys = flat.lines.map((l) => l.alignment!.baselineY);
    expect(ys[1]! - ys[0]!).toBeCloseTo(100, 0);
  });

  it("levels a line that still tilts after the page turn", () => {
    const p = page([line("a", 200, 400, 1), line("b", 200, 500, 1), line("c", 200, 600, 1), line("d", 200, 700, 3)]);
    const plan = planStraighten(p)!;
    expect(plan.angleDeg).toBe(1);
    expect(plan.lines.map((l) => [l.lineId, l.angleDeg])).toEqual([["d", 2]]);
    const flat = straightenPage(p, plan);
    const d = flat.words.filter((w) => w.lineId === "d").map((w) => w.bbox.y + w.bbox.height);
    expect(Math.max(...d) - Math.min(...d)).toBeLessThan(1);
    // The line's start stays where the page turn put it.
    const start = mapPoint(plan, 200, 700, "d");
    const turned = mapPoint(plan, 200, 700);
    expect(start.x).toBeCloseTo(turned.x, 6);
    expect(start.y).toBeCloseTo(turned.y, 6);
  });

  it("doesn't level lines that cross a logo, seal or signature", () => {
    const p = page([line("a", 200, 400, 0), line("b", 200, 500, 0), line("c", 200, 600, 0), line("d", 200, 700, 2)], {
      preserved: [{ id: "s", kind: "seal", locked: true, bbox: { x: 1100, y: 650, width: 200, height: 200 } }],
    });
    expect(planStraighten(p)).toBeNull();
  });
});
