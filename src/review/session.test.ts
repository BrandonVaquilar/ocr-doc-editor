import { describe, expect, it } from "vitest";
import { summarizeOcr } from "../core/ocrSummary";
import type { DocumentOcr, Word } from "../core/types";
import { decide, findItem, pendingByBucket, reopen, reviewItems } from "./session";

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

describe("review session", () => {
  it("asks about words below high, lowest bucket first, across pages", () => {
    expect(reviewItems(doc())).toEqual([
      { page: 0, wordId: "c" },
      { page: 1, wordId: "d" },
      { page: 0, wordId: "b" },
    ]);
    expect(pendingByBucket(doc())).toEqual({ low: 1, medium: 1, "medium-high": 1 });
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

  it("can reopen a word, and refuses empty answers and unknown words", () => {
    const r = reopen(decide(doc(), { page: 1, wordId: "d" }, "month"), { page: 1, wordId: "d" });
    expect(findItem(r, { page: 1, wordId: "d" })!.word).toEqual(w("d", "rnonth", 0.6));
    expect(() => decide(doc(), { page: 1, wordId: "d" }, "  ")).toThrow();
    expect(() => decide(doc(), { page: 3, wordId: "d" }, "x")).toThrow();
  });

  it("doesn't change the original object", () => {
    const original = doc();
    decide(original, { page: 0, wordId: "c" }, "10th");
    expect(original).toEqual(doc());
  });
});
