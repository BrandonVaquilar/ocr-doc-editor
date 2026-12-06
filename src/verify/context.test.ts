import { describe, expect, it } from "vitest";
import type { Line, Word } from "../core/types";
import { buildContext, emptyLearned, learnFix } from "./context";

const w = (id: string, text: string, final: number, extra: Partial<Word> = {}): Word => ({
  id, lineId: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, ocrText: text, alternatives: [], scores: { ocr: final, final }, review: "pending", ...extra,
});

describe("buildContext", () => {
  it("counts only trusted words: confident, confirmed or corrected", () => {
    const words = [w("a", "Rent", 0.95), w("b", "due", 0.5), w("c", "cach", 0.4, { review: "corrected", correctedText: "each" }), w("d", "month.", 0.96)];
    const lines: Line[] = [{ id: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, wordIds: ["a", "b", "c", "d"] }];
    const m = buildContext([{ lines, words }]);
    expect(m.count("rent")).toBe(1);
    expect(m.count("due")).toBe(0);
    expect(m.count("each")).toBe(1);
    expect(m.pair("each", "month")).toBe(1);
    expect(m.pair("rent", "due")).toBe(0);
  });
});

describe("learnFix", () => {
  it("records confusions, the word fix and its neighbours; ignores non-changes", () => {
    const l = learnFix(emptyLearned(), { seen: "Lhe,", fixed: "the,", prev: "Pay", next: "rent" });
    expect(l).toEqual({ confusions: { "t>l": 1 }, bigrams: { "pay the": 1, "the rent": 1 }, fixes: { "lhe>the": 1 } });
    expect(learnFix(l, { seen: "the", fixed: "The" })).toBe(l);
  });
});
