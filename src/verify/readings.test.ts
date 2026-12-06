import { describe, expect, it } from "vitest";
import type { Line, Word } from "../core/types";
import { readingsFor, needsReadings } from "./readings";
import { parseWordList } from "./dictionary";
import { scorePage } from "./lexical";

const word = (text: string, extra: Partial<Word> = {}): Word => ({
  id: "w", lineId: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, ocrText: text, alternatives: [], review: "pending", scores: { ocr: 0.6, final: 0.6 }, ...extra,
});

describe("readings to compare with the scan", () => {
  it("are OCR's reading first, then the suggestions", () => {
    expect(readingsFor(word("cach", { suggestions: ["each", "cash", "cach"] }))).toEqual(["cach", "each", "cash"]);
    expect(readingsFor(word("2026-09-82"))).toEqual(["2026-09-82"]);
  });

  it("only for uncertain words still to check", () => {
    expect(needsReadings(word("will"))).toBe(true);
    expect(needsReadings(word("will", { scores: { ocr: 0.99, final: 0.99 } }))).toBe(false);
    expect(needsReadings(word("will", { review: "accepted" }))).toBe(false);
  });
});

describe("scoring with the scan's pixels", () => {
  const dict = parseWordList("will\nwilt\nthe");
  const lines: Line[] = [{ id: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, wordIds: ["w"] }];

  it("puts a reading that looks clearly better first and keeps the word underlined", () => {
    const [w] = scorePage(lines, [word("will", { shapes: { will: 0.75, Will: 0.79, wilt: 0.7 }, scores: { ocr: 0.95, final: 0.95 } })], dict);
    expect(w!.suggestions?.[0]).toBe("Will");
    expect(w!.scores.final).toBeLessThanOrEqual(0.6);
    expect(w!.scores.render).toBe(0.75);
  });

  it("ignores differences within the noise", () => {
    const [w] = scorePage(lines, [word("will", { shapes: { will: 0.78, Will: 0.79 }, scores: { ocr: 0.95, final: 0.95 } })], dict);
    expect(w!.suggestions).toBeUndefined();
    expect(w!.scores.final).toBeGreaterThan(0.9);
  });
});
