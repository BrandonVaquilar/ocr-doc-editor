import { describe, expect, it } from "vitest";
import type { Line, Word } from "../core/types";
import { checkerKey, checkToken, combine, core, rescore, scorePage, sentenceCaseIssues, withUserWords } from "./lexical";

const dict = new Set(["the", "each", "agreement", "tenant", "well", "known", "due", "will", "rent"]);

describe("checkToken", () => {
  it.each([
    ["agreement.", "dictionary"],
    ["“Tenant”", "dictionary"],
    ["well-known", "dictionary"],
    ["agreemenl", "unknown"],
    ["Lhe", "unknown"],
    ["2026-09-02", "number"],
    ["2026-02-30", "suspicious"],
    ["2026-09-82", "suspicious"],
    ["03/14/2026", "number"],
    ["14.03.2026", "number"],
    ["13/14/2026", "suspicious"],
    ["$5,074.41", "number"],
    ["$5,07.41", "suspicious"],
    ["12%", "number"],
    ["10th", "number"],
    ["REF-25107", "neutral"],
    ["REF-251a7", "suspicious"],
    ["l0th", "suspicious"],
    ["&", "neutral"],
    ["a", "neutral"],
  ])("%s → %s", (text, verdict) => {
    expect(checkToken(text, dict)).toBe(verdict);
  });

  it("strips surrounding punctuation but keeps currency and percent", () => {
    expect(core("(“$12.50%”),")).toBe("$12.50%");
  });
});

describe("combine", () => {
  it("trusts dictionary words more, caps unknown and suspicious ones", () => {
    expect(combine(0.4, "dictionary").final).toBeCloseTo(0.8);
    expect(combine(0.97, "unknown").final).toBe(0.85);
    expect(combine(0.95, "suspicious").final).toBe(0.6);
    expect(combine(0.7, "neutral").final).toBe(0.7);
  });
});

const word = (id: string, text: string, ocr = 0.95): Word => ({
  id, lineId: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, ocrText: text, alternatives: [], scores: { ocr, final: ocr }, review: "pending",
});

describe("sentence case", () => {
  it("flags a lowercase word after a sentence ends, not after abbreviations", () => {
    const ws = [word("a", "rent"), word("b", "due."), word("c", "will"), word("d", "e.g."), word("e", "the")];
    expect([...sentenceCaseIssues(ws)]).toEqual(["c"]);
  });

  it("uses corrections, so fixing a word re-checks the next one", () => {
    const ws = [word("a", "due,"), { ...word("b", "will") }];
    expect(sentenceCaseIssues(ws).size).toBe(0);
    ws[0] = { ...ws[0]!, correctedText: "due.", review: "corrected" };
    expect([...sentenceCaseIssues(ws)]).toEqual(["b"]);
  });
});

describe("scorePage", () => {
  it("scores in reading order across lines and keeps the engine's confidence", () => {
    const words = [word("a", "rent", 0.4), word("b", "due."), word("c", "will"), word("d", "cach", 0.99)];
    const lines: Line[] = [
      { id: "l0", bbox: { x: 0, y: 0, width: 1, height: 1 }, wordIds: ["a", "b"] },
      { id: "l1", bbox: { x: 0, y: 0, width: 1, height: 1 }, wordIds: ["c", "d"] },
    ];
    const out = scorePage(lines, words, dict);
    expect(out.map((w) => w.scores.final)).toEqual([expect.closeTo(0.8), expect.closeTo(0.9833), 0.85, 0.85]);
    expect(out.map((w) => w.scores.ocr)).toEqual([0.4, 0.95, 0.95, 0.99]);
  });
});

describe("user words and re-scoring", () => {
  it("treats the user's words as dictionary words", () => {
    const d = withUserWords(dict, new Set(["acme"]));
    expect(checkToken("Acme", d)).toBe("dictionary");
    expect(checkToken("Acme", dict)).toBe("unknown");
  });

  it("changes the key when the user's words change, not their order", () => {
    expect(checkerKey(new Set(["a", "b"]))).toBe(checkerKey(new Set(["b", "a"])));
    expect(checkerKey(new Set(["a"]))).not.toBe(checkerKey(new Set(["a", "b"])));
  });

  it("re-scores every page and records the key", () => {
    const result = {
      verify: "old",
      pages: [{ lines: [{ id: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, wordIds: ["a"] }], words: [word("a", "Acme", 0.99)] }],
    };
    const out = rescore(result, dict, "k");
    expect(out.verify).toBe("k");
    expect(out.pages[0]!.words[0]!.scores.final).toBe(0.85);
    expect(rescore(result, withUserWords(dict, new Set(["acme"])), "k2").pages[0]!.words[0]!.scores.final).toBeGreaterThan(0.99);
  });
});
