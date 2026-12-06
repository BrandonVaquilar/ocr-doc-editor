import { describe, expect, it } from "vitest";
import type { Line, Word } from "../core/types";
import { alignLines, baselineAt } from "./alignment";

/** Words along a baseline y = base + slope·x; x-height 20, capitals 28, descenders 8 below. */
function line(texts: string[], base: number, slope = 0, outlier?: string): { line: Line; words: Word[] } {
  let x = 100;
  const words = texts.map((t, i): Word => {
    const w = t.length * 18;
    const bottom = base + slope * (x + w / 2) + (/[gjpqy,]/.test(t) ? 8 : 0) + (t === outlier ? 9 : 0);
    const top = bottom - (/[gjpqy,]/.test(t) ? 8 : 0) - (/[A-Zbdfhklt]/.test(t) ? 28 : 20);
    const word: Word = { id: `w${i}`, lineId: "l", ocrText: t, alternatives: [], review: "pending", scores: { ocr: 1, final: 1 }, bbox: { x, y: top, width: w, height: bottom - top } };
    x += w + 12;
    return word;
  });
  return { line: { id: "l", bbox: { x: 100, y: base - 40, width: x - 100, height: 60 }, wordIds: words.map((w) => w.id) }, words };
}

describe("line alignment", () => {
  it("finds the baseline from words without descenders, and the heights", () => {
    const { line: l, words } = line(["The", "rent", "is", "paid", "monthly", "in", "full", "on", "time"], 500);
    const [a] = alignLines([l], words);
    expect(a!.alignment).toEqual({ baselineY: 500, xHeight: 20, capHeight: 28, skewDeg: 0 });
  });

  it("follows a tilted scan", () => {
    const slope = Math.tan((1.5 * Math.PI) / 180);
    const { line: l, words } = line(["The", "rent", "is", "due", "on", "the", "first", "of", "each", "month"], 500, slope);
    const [a] = alignLines([l], words);
    expect(a!.alignment!.skewDeg).toBeCloseTo(1.5, 1);
    expect(baselineAt(a!, 700)).toBeCloseTo(500 + slope * 700, 0);
  });

  it("ignores a word whose box hangs low (a stray mark), and uses the font's heights when given", () => {
    const { line: l, words } = line(["rent", "is", "due", "on", "the", "first", "of", "each", "month"], 300, 0, "due");
    const [a] = alignLines([l], words, () => ({ xHeight: 19.5, capHeight: 27 }));
    expect(a!.alignment).toMatchObject({ baselineY: 300, xHeight: 19.5, capHeight: 27, skewDeg: 0 });
  });

  it("leaves lines without words alone", () => {
    const l: Line = { id: "e", bbox: { x: 0, y: 0, width: 1, height: 1 }, wordIds: [] };
    expect(alignLines([l], [])[0]).toBe(l);
  });
});
