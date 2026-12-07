import { describe, expect, it } from "vitest";
import type { Line, PageOcr, Word } from "../core/types";
import { parsePairs } from "../verify/pairs";
import { fixWordsFrom, handwritingConfidence, inkOf, isNoise, lineCrop, messyLines, preferHandwriting, readsAsWords, splitIntoWords, tidyHandwriting, withHandwriting, wordLikeness } from "./handwriting";

const dict = { has: (w: string) => ["meet", "me", "at", "the", "park", "on", "friday"].includes(w.toLowerCase()) };

function word(id: string, text: string, ocr: number, x: number): Word {
  return { id, lineId: "l1", bbox: { x, y: 10, width: 40, height: 20 }, ocrText: text, alternatives: [], scores: { ocr, final: ocr }, review: "pending" };
}
function page(words: Word[]): PageOcr {
  const line: Line = { id: "l1", bbox: { x: 0, y: 10, width: 300, height: 20 }, wordIds: words.map((w) => w.id) };
  return { index: 0, widthPx: 400, heightPx: 100, dpi: null, lines: [line], words, preserved: [] };
}

describe("messyLines", () => {
  it("picks lines with a non-word OCR wasn't sure of", () => {
    expect(messyLines(page([word("a", "meet", 0.85, 0), word("b", "mokning", 0.8, 50)]), dict)).toHaveLength(1);
    expect(messyLines(page([word("a", "meet", 0.95, 0), word("b", "mokning", 0.95, 50)]), dict)).toHaveLength(0);
  });
  it("picks lines OCR read badly", () => {
    expect(messyLines(page([word("a", "Mcet", 0.3, 0), word("b", "rne", 0.4, 50)]))).toHaveLength(1);
  });
  it("leaves clear lines alone", () => {
    expect(messyLines(page([word("a", "meet", 0.95, 0), word("b", "me", 0.9, 50)]))).toHaveLength(0);
  });
});

describe("preferHandwriting", () => {
  it("keeps the handwriting reading when it is more word-like", () => {
    expect(preferHandwriting([word("a", "Mcet", 0.3, 0), word("b", "rne", 0.4, 50)], "Meet me", dict)).toBe(true);
  });
  it("keeps a reading that fixes one word when the two readers agree on the rest", () => {
    const ws = "Tickete for the chow are on the tab".split(" ").map((t, i) => word(`w${i}`, t, 0.8, i * 50));
    const d = { has: (w: string) => ["tickets", "for", "the", "show", "chow", "are", "on", "table", "tab"].includes(w.toLowerCase()) };
    expect(preferHandwriting(ws, "Tickets for the show are on the table", d)).toBe(true);
  });
  it("needs the readers to agree when the new reading is only a little more word-like", () => {
    const d = { has: (w: string) => "meet me at the park on friday morning a few men who is in".split(" ").includes(w.toLowerCase()) };
    const ws = "Meet me at the park on Friday mokning".split(" ").map((t, i) => word(`w${i}`, t, 0.7, i * 50));
    expect(preferHandwriting(ws, "a few men who is in the park", d)).toBe(false);
    expect(preferHandwriting(ws, "Meet me at the park on Friday morning", d)).toBe(true);
  });
  it("keeps OCR's reading when the model reads no better", () => {
    expect(preferHandwriting([word("a", "meet", 0.5, 0), word("b", "me", 0.5, 50)], "rneet rne", dict)).toBe(false);
  });
  it("never keeps the model's guesses: letter babble, or a reading far longer than the line", () => {
    const faint = [word("a", "Tlie", 0.3, 0), word("b", "tenaut", 0.3, 50)];
    expect(preferHandwriting(faint, "a b c d e f g htst.", dict)).toBe(false);
    expect(preferHandwriting(faint, "a b c d. It is a few months", dict)).toBe(false); // seen on an iPhone
    expect(preferHandwriting(faint, "meet me at the park on friday", dict)).toBe(false);
    expect(preferHandwriting([word("a", "“el", 0.14, 0)], "0 0", dict)).toBe(false);
  });
  it("with the word-pair table, takes the reading that reads like English when both are real words", () => {
    const d = { has: (w: string) => ["pay", "the", "phone", "bill", "bit", "bills", "up", "pane"].includes(w.toLowerCase()) };
    const pairs = parsePairs("pay\t50\nthe\t400\nphone\t30\nbill\t20\nbit\t25\nup\t60\npane\t2", "<s> pay\t20\npay the\t15\nthe phone\t10\nphone bill\t8\nthe bit\t3", "");
    const ws = "Pay the phone bit".split(" ").map((t, i) => word(`w${i}`, t, 0.6, i * 50));
    expect(preferHandwriting(ws, "Pay the phone bill", d)).toBe(false); // equally word-like: OCR stays
    expect(preferHandwriting(ws, "Pay the phone bill", d, pairs)).toBe(true);
    // Real words in an order nobody writes don't replace a reading that makes sense.
    const good = "Pay the phone bill".split(" ").map((t, i) => word(`w${i}`, t, 0.6, i * 50));
    expect(preferHandwriting(good, "Pane up bit bills", d, pairs)).toBe(false);
  });
  it("never swaps a line for another sentence that drops the words OCR was sure of", () => {
    const line = (score: number) => ["Meet", "me", "at", "the", "park", "Fridy"].map((t, i) => word(String(i), t, t === "Fridy" ? 0.4 : score, i * 60));
    const madeUp = "friday on at friday on me"; // real words, but not this line
    expect(preferHandwriting(line(0.95), madeUp, dict)).toBe(false);
    expect(preferHandwriting(line(0.95), madeUp, dict, null, "server")).toBe(false);
    expect(preferHandwriting(line(0.5), madeUp, dict)).toBe(true); // OCR unsure of its words: the more word-like reading wins
    expect(preferHandwriting(line(0.95), "Meet me at the park Friday", dict)).toBe(true); // keeps them, fixes the rest
  });
  it("allows the server's reader a shorter reading of a long junk line", () => {
    const junk = [word("a", "Mxe", 0.3, 0), word("b", "eeqtrw", 0.3, 40), word("c", "atp", 0.3, 90), word("d", "theqrrk", 0.3, 130), word("e", "onfz", 0.3, 180)];
    expect(preferHandwriting(junk, "Meet me at the", dict)).toBe(false); // the model here may have stopped early
    expect(preferHandwriting(junk, "Meet me at the", dict, null, "server")).toBe(true);
  });
  it("keeps OCR's reading with nothing to judge by, or an empty reading", () => {
    expect(preferHandwriting([word("a", "Mcet", 0.3, 0)], "Meet", null)).toBe(false);
    expect(preferHandwriting([word("a", "Mcet", 0.3, 0)], "  ", dict)).toBe(false);
  });
});

describe("wordLikeness", () => {
  it("counts lone letters other than a and I as not words", () => {
    expect(wordLikeness(["a", "b", "c"], dict)).toBeCloseTo(1 / 3);
    expect(wordLikeness(["meet", "me"], dict)).toBe(1);
  });
});

describe("splitIntoWords", () => {
  // Three blobs of ink with gaps of 6 and 14 px: "a bc" splits at the wide gap.
  function strip(spans: [number, number][], W = 100, H = 20) {
    const data = new Uint8Array(W * H);
    for (const [a, b] of spans) for (let y = 5; y < 15; y++) for (let x = a; x < b; x++) data[y * W + x] = 255;
    return { data, width: W, height: H };
  }
  it("cuts at the widest gaps", () => {
    const boxes = splitIntoWords(strip([[10, 30], [36, 50], [64, 90]]), ["meet", "me"]);
    expect(boxes).toEqual([
      { x: 10, y: 5, width: 40, height: 10 },
      { x: 64, y: 5, width: 26, height: 10 },
    ]);
  });
  it("shares joined-up writing out by letters", () => {
    const boxes = splitIntoWords(strip([[0, 100]]), ["abc", "a"]);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]!.width).toBeGreaterThan(boxes[1]!.width * 2);
    expect(boxes[1]!.x + boxes[1]!.width).toBe(100);
  });
});

describe("inkOf", () => {
  it("treats grey paper as paper", () => {
    const W = 4, rgba = new Uint8ClampedArray(W * 4);
    rgba.fill(200);
    rgba.set([20, 20, 20, 255], 0);
    const g = inkOf({ data: rgba, width: W, height: 1 });
    expect(g.data[0]).toBeGreaterThan(200);
    expect([...g.data.slice(1)]).toEqual([0, 0, 0]);
  });
});

describe("withHandwriting", () => {
  it("replaces the line's words with the new reading, placed on the page", () => {
    const p = page([word("a", "Mcet", 0.3, 0), word("b", "rne", 0.4, 50)]);
    const crop = lineCrop(p.lines[0]!, p);
    const out = withHandwriting(p, p.lines[0]!, "Meet me", [{ x: 0, y: 0, width: 30, height: 20 }, { x: 40, y: 2, width: 20, height: 18 }], crop);
    expect(out.words.map((w) => w.ocrText)).toEqual(["Meet", "me"]);
    expect(out.words.every((w) => w.handwritten && w.lineId === "l1")).toBe(true);
    expect(out.lines[0]!.wordIds).toEqual(["l1-hw0", "l1-hw1"]);
    expect(out.lines[0]!.handwritten).toBe(true);
    expect(out.words[1]!.bbox).toEqual({ x: crop.x + 40, y: crop.y + 2, width: 20, height: 18 });
  });
});

describe("fixWordsFrom", () => {
  const d = { has: (w: string) => "dinner will be ready around seven".split(" ").includes(w.toLowerCase()) };
  it("takes the model's word for an OCR non-word it lines up with", () => {
    const ws = "Dinner Will be Yeady around seven".split(" ").map((t, i) => word(`w${i}`, t, 0.8, i * 50));
    const out = fixWordsFrom(page(ws), page(ws).lines[0]!, "Dinnerwill be ready around seven", d)!;
    expect(out.words.map((w) => w.ocrText)).toEqual(["Dinner", "Will", "be", "ready", "around", "seven"]);
    expect(out.words[3]!.alternatives[0]).toBe("Yeady");
    expect(out.words[3]!.handwritten).toBe(true);
  });
  it("changes nothing when the readings don't agree", () => {
    const ws = "Dinner Will be Yeady".split(" ").map((t, i) => word(`w${i}`, t, 0.8, i * 50));
    expect(fixWordsFrom(page(ws), page(ws).lines[0]!, "seven around ready", d)).toBeNull();
  });
});

describe("isNoise", () => {
  it("drops short lines both readers see no words in", () => {
    expect(isNoise([word("a", "Ese", 0.22, 0), word("b", "x", 0.15, 50)], "a b c d e f", dict)).toBe(true);
    expect(isNoise([word("a", "re", 0, 0)], "0 0", dict)).toBe(true);
    expect(isNoise([word("a", "See", 0.22, 0)], "0 0", dict)).toBe(true);
    expect(isNoise([word("a", "RRS", 0, 0), word("b", "Ea", 0.05, 50)], "acceptableness.", dict)).toBe(true);
    // Junk that spells words: the readers disagree.
    expect(isNoise([word("a", "in", 0.2, 0), word("b", "the", 0.1, 50)], "11", dict)).toBe(true);
  });
  it("keeps lines with a confident or real word, and long lines", () => {
    expect(isNoise([word("a", "Ese", 0.6, 0)], "0 0", dict)).toBe(false);
    expect(isNoise([word("a", "park", 0.1, 0)], "park", dict)).toBe(false);
    expect(isNoise([word("a", "at", 0.2, 0), word("b", "the", 0.1, 50)], "at the", dict)).toBe(false);
    expect(isNoise("ab cd ef gh".split(" ").map((t, i) => word(`w${i}`, t, 0.1, i * 50)), "0 0", dict)).toBe(false);
  });
});

describe("handwriting readings of list rows", () => {
  it("drops the marks the model writes for circled numbers and ticks", () => {
    expect(tidyHandwriting('# Make card backings " ')).toBe("Make card backings");
    expect(tidyHandwriting("magnets @ walmart - or & five")).toBe("magnets @ walmart - or & five");
  });
  it("trusts a reading OCR roughly agrees with; leaves one it doesn't underlined", () => {
    expect(handwritingConfidence(["Meet", "rne", "at", "the"], "Meet me at the park")).toBe(0.8);
    expect(handwritingConfidence(["Mcet", "rne"], "in the fall of the")).toBe(0.5);
    expect(handwritingConfidence([], "Meet me")).toBe(0.5);
  });
  it("keeps words read in a row OCR saw nothing in, unless they babble or can't fit", () => {
    const row = { width: 400, height: 40 };
    expect(readsAsWords("Meet me at the park", dict, row)).toBe(true);
    expect(readsAsWords("a b c d. It is a few months", dict, row)).toBe(false); // seen on an iPhone
    expect(readsAsWords("a b c d e", dict, row)).toBe(false);
    expect(readsAsWords("xqz vbn", dict, row)).toBe(false);
    expect(readsAsWords("meet me at the park on friday meet me at the park on friday", dict, { width: 120, height: 40 })).toBe(false);
  });
  it("drops a row of a list both readers make nothing of, however many words OCR saw", () => {
    const junk = ["4", "WAY", "-", "is", "(>", "om"].map((t, i) => word(`j${i}`, t, 0.3, i * 40));
    expect(isNoise(junk, "2 000 000 000", dict, true)).toBe(true);
    expect(isNoise(junk, "2 000 000 000", dict)).toBe(false); // ordinary lines: only short ones
  });
});
