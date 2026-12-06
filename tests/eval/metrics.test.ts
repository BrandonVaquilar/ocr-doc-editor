import { describe, expect, it } from "vitest";
import type { Word } from "../../src/core/types";
import { cer, confidenceReport, iou, levenshtein, wer, type TruthDoc } from "./metrics";

describe("text metrics", () => {
  it("computes edit distance, CER and WER", () => {
    expect(levenshtein([..."kitten"], [..."sitting"])).toBe(3);
    expect(cer("hello", "hallo")).toBeCloseTo(0.2);
    expect(wer("the rent is due", "the rant is due")).toBeCloseTo(0.25);
    expect(cer("", "")).toBe(0);
  });

  it("computes box overlap", () => {
    const a = { x: 0, y: 0, width: 10, height: 10 };
    expect(iou(a, a)).toBe(1);
    expect(iou(a, { x: 5, y: 0, width: 10, height: 10 })).toBeCloseTo(50 / 150);
    expect(iou(a, { x: 20, y: 20, width: 5, height: 5 })).toBe(0);
  });
});

describe("confidenceReport", () => {
  const box = (x: number) => ({ x, y: 0, width: 50, height: 20 });
  const truth: TruthDoc = {
    name: "t",
    synthetic: true,
    words: [{ text: "Rent", line: 0, bbox: box(0) }, { text: "due", line: 0, bbox: box(60) }, { text: "now", line: 0, bbox: box(120) }],
    preserved: [{ kind: "logo", bbox: { x: 500, y: 0, width: 100, height: 100 } }],
  };
  const w = (text: string, x: number, final: number): Word => ({
    id: text, lineId: "l", bbox: box(x), ocrText: text, alternatives: [], scores: { ocr: final, final }, review: "pending",
  });

  it("scores auto-accepted precision, flagged errors and logo leaks", () => {
    const r = confidenceReport(truth, [w("Rent", 0, 0.95), w("dve", 60, 0.4), w("n0w", 120, 0.96), w("A", 520, 0.2)]);
    expect(r.highPrecision).toBeCloseTo(0.5); // "Rent" right, "n0w" wrong
    expect(r.wrongWords).toBe(2);
    expect(r.errorRecall).toBeCloseTo(0.5); // "dve" flagged, "n0w" slipped through
    expect(r.preservedLeaks).toBe(1);
  });
});
