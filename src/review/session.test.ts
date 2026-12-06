import { describe, expect, it } from "vitest";
import { summarizeOcr } from "../core/ocrSummary";
import type { DocumentOcr, Word } from "../core/types";
import { applyFix, decide, findItem, reviewItems, sameReading, uncertainInOrder } from "./session";

const w = (id: string, text: string, final: number): Word => ({
  id, lineId: "l", bbox: { x: 0, y: 0, width: 10, height: 10 }, ocrText: text, alternatives: [], scores: { ocr: final, final }, review: "pending",
});
const doc = (): DocumentOcr => ({
  docId: "d", engine: "e", preprocess: "p", layout: "l", createdAt: "",
  pages: [
    { index: 0, widthPx: 1, heightPx: 1, dpi: 300, lines: [], preserved: [], words: [w("a", "Lease", 0.97), w("b", "Tenant", 0.8), w("c", "l0th", 0.3)] },
    { index: 1, widthPx: 1, heightPx: 1, dpi: 300, lines: [], preserved: [], words: [w("d", "rnonth", 0.6), w("e", "the", 0.95)] },
  ],
});

describe("checking session", () => {
  it("finds words below high, lowest bucket first, across pages", () => {
    expect(reviewItems(doc())).toEqual([
      { page: 0, wordId: "c" },
      { page: 1, wordId: "d" },
      { page: 0, wordId: "b" },
    ]);
  });

  it("records accepts and corrections without touching the OCR reading", () => {
    let r = decide(doc(), { page: 0, wordId: "b" }, "Tenant");
    r = decide(r, { page: 0, wordId: "c" }, " 10th ");
    expect(findItem(r, { page: 0, wordId: "b" })!.word).toMatchObject({ review: "accepted", ocrText: "Tenant" });
    expect(findItem(r, { page: 0, wordId: "b" })!.word).not.toHaveProperty("correctedText");
    expect(findItem(r, { page: 0, wordId: "c" })!.word).toMatchObject({ review: "corrected", ocrText: "l0th", correctedText: "10th" });
    expect(reviewItems(r)).toEqual([{ page: 1, wordId: "d" }]);
    expect(summarizeOcr(r).toReview).toBe(1);
  });

  it("lets a correction be changed again, and refuses empty answers and unknown words", () => {
    const r = decide(decide(doc(), { page: 1, wordId: "d" }, "month"), { page: 1, wordId: "d" }, "rnonth");
    expect(findItem(r, { page: 1, wordId: "d" })!.word).toMatchObject({ review: "accepted", ocrText: "rnonth" });
    expect(() => decide(doc(), { page: 1, wordId: "d" }, "  ")).toThrow();
    expect(() => decide(doc(), { page: 3, wordId: "d" }, "x")).toThrow();
  });

  it("doesn't change the original object", () => {
    const original = doc();
    decide(original, { page: 0, wordId: "c" }, "10th");
    expect(original).toEqual(doc());
  });
});

describe("fixing related words", () => {
  const lines = (ids: string[]) => [{ id: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, wordIds: ids }];
  const make = (): DocumentOcr => ({
    docId: "d", engine: "e", preprocess: "p", layout: "l", createdAt: "",
    pages: [
      { index: 0, widthPx: 1, heightPx: 1, dpi: 300, preserved: [], lines: lines(["a", "b", "c"]), words: [w("a", "rent", 0.95), w("b", "due,", 0.95), w("c", "will", 0.95)] },
      { index: 1, widthPx: 1, heightPx: 1, dpi: 300, preserved: [], lines: lines(["d", "e"]), words: [w("d", "Lhe", 0.8), w("e", "Lhe", 0.7)] },
    ],
  });

  it("lists uncertain words in reading order and finds the same misreading elsewhere", () => {
    const r = make();
    expect(uncertainInOrder(r)).toEqual([{ page: 1, wordId: "d" }, { page: 1, wordId: "e" }]);
    expect(sameReading(r, { page: 1, wordId: "d" })).toEqual([{ page: 1, wordId: "e" }]);
  });

  it("fixes several at once and re-checks neighbours", () => {
    const dict = new Set(["rent", "due", "will", "the"]);
    let r = applyFix(make(), [{ page: 1, wordId: "d" }, { page: 1, wordId: "e" }], "the", { dict, key: "k" });
    expect(r.pages[1]!.words.map((x) => x.correctedText)).toEqual(["the", "the"]);
    // "due," → "due." ends a sentence, so the lowercase "will" after it gets underlined.
    r = applyFix(r, [{ page: 0, wordId: "b" }], "due.", { dict, key: "k" });
    expect(uncertainInOrder(r)).toEqual([{ page: 0, wordId: "c" }]);
  });
});
