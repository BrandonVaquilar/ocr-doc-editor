import { describe, expect, it } from "vitest";
import { bucketFor, reviewQueue } from "./confidence";
import type { Word } from "./types";

const word = (id: string, final: number, review: Word["review"] = "pending"): Word => ({
  id,
  lineId: "l1",
  bbox: { x: 0, y: 0, width: 10, height: 10 },
  ocrText: id,
  alternatives: [],
  scores: { ocr: final, final },
  review,
});

describe("bucketFor", () => {
  it("maps scores to buckets at the thresholds", () => {
    expect(bucketFor(0.95)).toBe("high");
    expect(bucketFor(0.9)).toBe("high");
    expect(bucketFor(0.8)).toBe("medium-high");
    expect(bucketFor(0.6)).toBe("medium");
    expect(bucketFor(0.1)).toBe("low");
  });

  it("treats NaN as low", () => {
    expect(bucketFor(Number.NaN)).toBe("low");
  });
});

describe("reviewQueue", () => {
  it("skips high-confidence and already reviewed words, lowest score first", () => {
    const queue = reviewQueue([
      word("sure", 0.97),
      word("mid", 0.6),
      word("worst", 0.2),
      word("done", 0.1, "accepted"),
      word("close", 0.8),
      word("bad", 0.3),
    ]);
    expect(queue.map((w) => w.id)).toEqual(["worst", "bad", "mid", "close"]);
  });
});
