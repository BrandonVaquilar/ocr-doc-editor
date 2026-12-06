import { describe, expect, it } from "vitest";
import { summarizeOcr } from "./ocrSummary";
import type { DocumentOcr, Word } from "./types";

const w = (final: number): Word => ({
  id: String(final), lineId: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, ocrText: "x", alternatives: [], scores: { ocr: final, final }, review: "pending",
});

describe("summarizeOcr", () => {
  it("counts pages, words, words to review and mean confidence", () => {
    const result: DocumentOcr = {
      docId: "d", engine: "e", preprocess: "p", layout: "l", createdAt: "",
      pages: [
        { index: 0, widthPx: 1, heightPx: 1, dpi: 300, lines: [], words: [w(0.95), w(0.5)],
          preserved: [
            { id: "r0", kind: "logo", bbox: { x: 0, y: 0, width: 1, height: 1 }, locked: true },
            { id: "r1", kind: "rule", bbox: { x: 0, y: 0, width: 1, height: 1 }, locked: true },
          ] },
        { index: 1, widthPx: 1, heightPx: 1, dpi: 300, lines: [], preserved: [], words: [w(0.97), w(0.8)] },
      ],
    };
    expect(summarizeOcr(result)).toEqual({ pages: 2, words: 4, toReview: 2, meanConfidence: (0.95 + 0.5 + 0.97 + 0.8) / 4, graphics: 1 });
  });

  it("handles a document with no text", () => {
    expect(summarizeOcr({ docId: "d", engine: "e", preprocess: "p", layout: "l", createdAt: "", pages: [] })).toEqual({ pages: 0, words: 0, toReview: 0, meanConfidence: 0, graphics: 0 });
  });
});
