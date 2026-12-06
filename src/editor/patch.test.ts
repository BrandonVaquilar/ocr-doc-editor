import { describe, expect, it } from "vitest";
import type { PageOcr, Word } from "../core/types";
import { isEdited, planEdits, sampleColors } from "./patch";

const word = (id: string, text: string, x: number, extra: Partial<Word> = {}): Word => ({
  id, lineId: "l", ocrText: text, alternatives: [], review: "pending", scores: { ocr: 1, final: 1 },
  bbox: { x, y: 480, width: text.length * 15, height: 20 }, ...extra,
});

function page(words: Word[], extra: Partial<PageOcr> = {}): PageOcr {
  return {
    index: 0, widthPx: 1700, heightPx: 2200, dpi: 300, preserved: [],
    lines: [{ id: "l", bbox: { x: 100, y: 470, width: 800, height: 40 }, wordIds: words.map((w) => w.id), alignment: { baselineY: 500, xHeight: 20, capHeight: 28, skewDeg: 0 }, font: { family: "Carlito", weight: 400, italic: false, sizePx: 40, score: 0.9 } }],
    words, ...extra,
  };
}

/** Fake measuring: 15 px per letter, like the fixture words. */
const measure = (t: string) => t.length * 15;

describe("planning edits", () => {
  it("only lines with words whose text changed", () => {
    expect(isEdited(word("a", "rent", 0, { review: "accepted" }))).toBe(false);
    expect(isEdited(word("a", "cach", 0, { review: "corrected", correctedText: "each" }))).toBe(true);
    expect(planEdits(page([word("a", "rent", 100)]), measure)).toEqual([]);
  });

  it("covers the old word from cap height to below the baseline and draws the new text in the line's font", () => {
    const [p] = planEdits(page([word("a", "cach", 100, { review: "corrected", correctedText: "each" }), word("b", "month", 200)]), measure);
    expect(p).toMatchObject({ font: { family: "Carlito", sizePx: 40 }, skewDeg: 0, origin: { x: 100, y: 500 }, keep: [], moves: [] });
    expect(p!.texts).toEqual([{ wordId: "a", text: "each", x: 100, baselineY: 500, squeeze: 1 }]);
    expect(p!.covers[0]).toEqual({ x: 98, y: 470, width: 64, height: 500 + 0.22 * 40 + 2 - 470 });
  });

  it("moves the rest of the line over when the new text is longer, as original pixels", () => {
    const [p] = planEdits(page([word("a", "rent", 100, { review: "corrected", correctedText: "payment" }), word("b", "to", 200), word("c", "pay", 260)]), measure);
    expect(p!.moves.map((m) => [m.wordId, m.dx])).toEqual([["b", 45], ["c", 45]]);
    expect(p!.texts[0]!.squeeze).toBe(1);
  });

  it("closes up the space when a word is removed", () => {
    const [p] = planEdits(page([word("a", "rent", 100), word("b", "is", 200, { review: "corrected", correctedText: "" }), word("c", "due", 260)]), measure);
    expect(p!.texts).toEqual([]);
    expect(p!.moves.map((m) => [m.wordId, m.dx])).toEqual([["c", -60]]); // its width (30) and the gap after it (30)
    expect(p!.sampleWordId).toBe("b");
  });

  it("squeezes only when the line would run off the page", () => {
    const [p] = planEdits(page([word("a", "x", 1600, { review: "corrected", correctedText: "xxxxxxx" })]), measure);
    expect(p!.texts[0]!.squeeze).toBeLessThan(1);
    expect(p!.texts[0]!.squeeze).toBeGreaterThanOrEqual(0.75);
  });

  it("keeps clear of logos and seals on the line", () => {
    const pg = page([word("a", "x", 400, { review: "corrected", correctedText: "y" })], {
      preserved: [{ id: "s", kind: "seal", locked: true, bbox: { x: 410, y: 440, width: 100, height: 100 } }],
    });
    expect(planEdits(pg, measure)[0]!.keep).toEqual([{ x: 410, y: 440, width: 100, height: 100 }]);
  });

  it("works for results saved before fonts and alignment existed", () => {
    const pg = page([word("a", "cach", 100, { review: "corrected", correctedText: "each" })]);
    delete pg.lines[0]!.alignment;
    delete pg.lines[0]!.font;
    const [p] = planEdits(pg, measure);
    expect(p!.origin.y).toBe(500);
    expect(p!.font.family).toBe("Liberation Sans");
  });
});

describe("paper and ink colours", () => {
  it("samples the paper around the word and the ink inside it", () => {
    const w = 20, h = 10;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) data.set([240, 235, 210, 255], i * 4); // yellowed paper
    for (let y = 3; y < 7; y++) for (let x = 6; x < 14; x += 2) data.set([60, 60, 70, 255], (y * w + x) * 4); // ink strokes
    const c = sampleColors({ data, width: w, height: h }, { x: 5, y: 2, width: 10, height: 6 });
    expect(c.paper).toEqual([240, 235, 210]);
    expect(c.ink).toEqual([60, 60, 70]);
  });

  it("falls back to dark grey when there is no visible ink", () => {
    const data = new Uint8ClampedArray(4 * 4 * 4).fill(250);
    expect(sampleColors({ data, width: 4, height: 4 }, { x: 1, y: 1, width: 2, height: 2 }).ink).toEqual([30, 30, 30]);
  });
});
