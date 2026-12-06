import { describe, expect, it } from "vitest";
import { buildLearningFile, learningFileName, parseLearningFile } from "./learningFile";
import { emptyLearned, learnFix, mergeLearned } from "../verify/context";

describe("learning file", () => {
  const learned = learnFix(emptyLearned(), { seen: "cach", fixed: "each", prev: "of", next: "party" });

  it("round-trips the user's words and what was learned", () => {
    const back = parseLearningFile(buildLearningFile(["zentrovia", "acme"], learned));
    expect(back).toEqual({ userWords: ["acme", "zentrovia"], learned });
  });

  it("refuses other files and malformed contents", () => {
    expect(parseLearningFile("not json")).toBeNull();
    expect(parseLearningFile(JSON.stringify({ format: "ocr-doc-editor-backup", version: 1 }))).toBeNull();
    const good = JSON.parse(buildLearningFile([], learned));
    expect(parseLearningFile(JSON.stringify({ ...good, version: 2 }))).toBeNull();
    expect(parseLearningFile(JSON.stringify({ ...good, userWords: [1] }))).toBeNull();
    expect(parseLearningFile(JSON.stringify({ ...good, userWords: ["x".repeat(101)] }))).toBeNull();
    expect(parseLearningFile(JSON.stringify({ ...good, learned: { ...learned, fixes: { "a>b": -1 } } }))).toBeNull();
    expect(parseLearningFile(" ".repeat(5 * 1024 * 1024 + 1))).toBeNull();
  });

  it("names the file by date", () => {
    expect(learningFileName(new Date("2026-12-06T10:00:00Z"))).toBe("ocr-doc-editor-learning-2026-12-06.json");
  });
});

describe("mergeLearned", () => {
  it("adds counts and keeps the size limit", () => {
    const a = learnFix(emptyLearned(), { seen: "cach", fixed: "each" });
    const m = mergeLearned(a, a);
    expect(m.fixes["cach>each"]).toBe(2);
    const big = { confusions: {}, bigrams: Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`w${i} x`, 1])), fixes: {} };
    expect(Object.keys(mergeLearned(emptyLearned(), big).bigrams)).toHaveLength(5000);
  });
});
