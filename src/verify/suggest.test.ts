import { describe, expect, it } from "vitest";
import type { Line, Word } from "../core/types";
import { buildContext, emptyLearned, learnFix } from "./context";
import { parseWordList } from "./dictionary";
import { scorePage } from "./lexical";
import { parsePairs } from "./pairs";
import { detectSubjects } from "./subjects";
import { numberFixes, shapeLike, suggest, type SmartContext } from "./suggest";

const lexicon = parseWordList(
  ["the\t1", "from\t1", "form\t2", "each\t1", "cash\t2", "catch\t2", "month\t1", "discharge\t3", "dissolution\t4", "tenant\t3", "lease\t3", "rent\t2", "patient\t2", "kind\t1", "kinds\t2", "find\t1"].join("\n"),
);
let id = 0;
const word = (text: string, ocr = 0.97): Word => ({
  id: `w${id++}`, lineId: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, ocrText: text, alternatives: [], scores: { ocr, final: ocr }, review: "pending",
});
const page = (texts: string[], ocr = 0.97) => {
  const words = texts.map((t) => word(t, ocr));
  const lines: Line[] = [{ id: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, wordIds: words.map((w) => w.id) }];
  return { lines, words };
};
const ctxFor = (pages: ReturnType<typeof page>[], learned = emptyLearned(), subjectTerms: string[] = []): SmartContext => ({
  lexicon, model: buildContext(pages, learned), subjectTerms: new Set(subjectTerms), userWords: new Set(),
});

describe("suggest", () => {
  it("ranks likely misreadings first and keeps casing and punctuation", () => {
    const ctx = ctxFor([]);
    expect(suggest("cach,", "with", "payment", ctx).suggestions[0]!.text).toBe("each,");
    expect(suggest("rnonth", undefined, undefined, ctx).suggestions[0]!.text).toBe("month");
    expect(suggest("Lhe", "of", "tenant", ctx).suggestions[0]!.text).toBe("the"); // mid-sentence: no capital
    expect(suggest("Lhe", "end.", "tenant", ctx).suggestions[0]!.text).toBe("The");
  });

  it("uses the words around it, learned from the document", () => {
    // This document often says "find each": context should beat plain word frequency.
    const doc = page(["find", "each", "kind", "find", "each", "kind"]);
    expect(suggest("eacn", "find", "kind", ctxFor([doc])).suggestions[0]!.text).toBe("each");
    // "kind" fits after "each" in this document; "find" doesn't.
    expect(suggest("kinb", "each", undefined, ctxFor([doc])).suggestions[0]!.text).toBe("kind");
  });

  it("uses everyday word pairs when the document has none to go by", () => {
    const lex = parseWordList("the\t1\nform\t2\nfarm\t2\nfirm\t2");
    const ctx: SmartContext = { lexicon: lex, model: buildContext([], emptyLearned()), subjectTerms: new Set(), userWords: new Set() };
    const background = parsePairs("the\t500\nform\t20\nfarm\t15\nfirm\t10", "the form\t12\nthe farm\t3\nthe firm\t2", "");
    expect(suggest("fcrm", "the", undefined, ctx).suggestions[0]!.text).toBe("farm");
    expect(suggest("fcrm", "the", undefined, { ...ctx, background }).suggestions[0]!.text).toBe("form"); // "the form" is written most
  });

  it("learns from the user's fixes: confusions and whole-word fixes", () => {
    const before = suggest("cash", "with", undefined, ctxFor([]));
    expect(before.seenScore).not.toBeNull();
    let learned = emptyLearned();
    for (let i = 0; i < 3; i++) learned = learnFix(learned, { seen: "kinds", fixed: "kind", prev: "each", next: "of" });
    expect(learned.fixes["kinds>kind"]).toBe(3);
    expect(learned.bigrams["each kind"]).toBe(3);
    expect(suggest("kinds", "each", "of", ctxFor([], learned)).suggestions[0]!.text).toBe("kind");
  });

  it("favours the document's subject", () => {
    const plain = suggest("dischange", "patient", undefined, ctxFor([]));
    const medical = suggest("dischange", "patient", undefined, ctxFor([], emptyLearned(), ["discharge", "patient"]));
    expect(medical.suggestions[0]!.text).toBe("discharge");
    expect(medical.suggestions[0]!.score).toBeGreaterThan(plain.suggestions[0]!.score);
  });

  it("fixes misread digits in dates, amounts and codes", () => {
    expect(numberFixes("2026-09-82").map((s) => s.text)).toContain("2026-09-02");
    expect(numberFixes("REF-251a7")[0]!.text).toBe("REF-25107");
    expect(numberFixes("$5,O74.41")[0]!.text).toBe("$5,074.41");
    expect(suggest("2026-09-82", undefined, undefined, ctxFor([])).suggestions[0]!.text).toBe("2026-09-02");
  });

  it("shapes like the original", () => {
    expect(shapeLike("lease", "“LEASE”,")).toBe("“LEASE”,");
    expect(shapeLike("lease", "Lcase")).toBe("Lease");
  });
});

describe("real words that don't fit", () => {
  it("underlines 'form' where this document says 'from'", () => {
    // Lots of "rent from the tenant" in the document; one line reads "rent form the".
    const doc = page(["rent", "from", "the", "tenant", "rent", "from", "the", "tenant"]);
    const odd = page(["rent", "form", "the", "tenant"], 0.93);
    const ctx = ctxFor([doc, odd]);
    const scored = scorePage(odd.lines, odd.words, lexicon, ctx);
    expect(scored[1]!.scores.final).toBeLessThan(0.9);
    expect(scored[1]!.suggestions?.[0]).toBe("from");
    // Without context, "form" is a fine dictionary word.
    expect(scorePage(odd.lines, odd.words, lexicon)[1]!.scores.final).toBeGreaterThan(0.9);
  });
});

describe("detectSubjects", () => {
  const terms = { legal: ["plaintiff", "defendant", "hereinafter", "lessee"], medical: ["patient", "diagnosis", "discharge", "dosage"], realestate: ["tenant", "lease", "landlord"] };
  it("finds the main subject and a close second", () => {
    expect(detectSubjects("the patient diagnosis and dosage at discharge".split(" "), terms).map((h) => h.subject)).toEqual(["medical"]);
    expect(detectSubjects("plaintiff defendant hereinafter tenant lease landlord".split(" "), terms).map((h) => h.subject)).toEqual(["legal", "realestate"]);
    expect(detectSubjects(["hello", "world"], terms)).toEqual([]);
  });
});
