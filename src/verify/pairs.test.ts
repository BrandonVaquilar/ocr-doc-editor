import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseWordList } from "./dictionary";
import { lineScore, pairTokens, parsePairs, rankReadings } from "./pairs";
import { READING_CASES } from "./pairs.cases";

const small = parsePairs(
  ["pay\t50", "the\t400", "phone\t30", "bill\t20", "bit\t25", "call\t40", "helen\t10", "gift\t8"].join("\n"),
  ["<s> pay\t20", "pay the\t15", "the phone\t10", "phone bill\t8", "the bit\t3", "<s> call\t20"].join("\n"),
  "helen\ndaniel\nbill\n",
);

describe("pairTokens", () => {
  it("looks words up in lower case, without punctuation or a possessive 's", () => {
    expect(pairTokens("Pick up Helen's gift.").map((t) => t.key)).toEqual(["pick", "up", "helen", "gift"]);
    expect(pairTokens("- Sarah’s  (list)").map((t) => t.raw)).toEqual(["Sarah's", "list"]);
  });
});

describe("lineScore", () => {
  it("prefers words that are written together", () => {
    expect(lineScore("Pay the phone bill", small)).toBeGreaterThan(lineScore("Pay the phone bit", small));
  });

  it("puts letter salad last", () => {
    const r = rankReadings(["Pag tho phono bill", "Pay the phone bill", "Pay the phone bit"], small);
    expect(r.map((x) => x.text)).toEqual(["Pay the phone bill", "Pay the phone bit", "Pag tho phono bill"]);
  });

  it("prefers a name with a capital, unless the name is also a word", () => {
    expect(lineScore("Call Daniel", small)).toBeGreaterThan(lineScore("Call daniel", small));
    expect(lineScore("Call Helen", small)).toBeGreaterThan(lineScore("Call helen", small));
    const isWord = (w: string) => w === "bill";
    expect(lineScore("Pay the bill", small, isWord)).toBe(lineScore("Pay the Bill", small, isWord));
  });

  it("doesn't reward splitting a word or stopping early", () => {
    const m = parsePairs("hair\t30\ncut\t30\nhaircut\t5\nget\t40\na\t300", "get a\t20\na haircut\t4\na hair\t2\nhair cut\t1", "");
    expect(lineScore("Get a haircut", m)).toBeGreaterThan(lineScore("Get a hair cut", m));
    expect(lineScore("Pay the phone bill", small)).toBeGreaterThan(lineScore("Pay the phone", small));
  });
});

describe("the word-pair table (data/pairs)", () => {
  it("picks the true reading of made-up note lines at least 85% of the time", () => {
    const m = parsePairs(readFileSync("data/pairs/words.txt", "utf8"), readFileSync("data/pairs/pairs.txt", "utf8"), readFileSync("data/pairs/names.txt", "utf8"));
    const lexicon = parseWordList(readFileSync("public/dict/en.txt", "utf8"));
    const right = READING_CASES.filter((c) => rankReadings(c, m, (w) => lexicon.has(w))[0]!.text === c[0]).length;
    expect(READING_CASES.length).toBeGreaterThanOrEqual(40);
    expect(right / READING_CASES.length).toBeGreaterThanOrEqual(0.85); // 36/40 when written
  }, 30_000);
});
