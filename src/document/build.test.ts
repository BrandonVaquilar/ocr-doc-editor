import { describe, expect, it } from "vitest";
import type { DocumentOcr, Line, PageOcr, Word } from "../core/types";
import { buildTextDocument, plainText } from "./build";

/** A page from lines given as [text, x, y, x-height, width?]; words are spread over the line. */
function pageOf(index: number, rows: [string, number, number, number, number?][], extra: Partial<{ confidence: Record<string, number>; bold: number[] }> = {}): PageOcr {
  const lines: Line[] = [];
  const words: Word[] = [];
  rows.forEach(([text, x, y, xh, width], i) => {
    const tokens = text.split(" ");
    const w = width ?? tokens.join(" ").length * xh;
    const lineId = `p${index}-l${i}`;
    tokens.forEach((t, k) => {
      const conf = extra.confidence?.[t] ?? 0.99;
      words.push({ id: `${lineId}-w${k}`, lineId, bbox: { x: x + (k * w) / tokens.length, y, width: w / tokens.length - 4, height: xh * 2 }, ocrText: t, alternatives: [], scores: { ocr: conf, final: conf }, review: "pending" });
    });
    lines.push({
      id: lineId, bbox: { x, y, width: w, height: xh * 2 }, wordIds: tokens.map((_, k) => `${lineId}-w${k}`),
      alignment: { baselineY: y + xh * 1.6, xHeight: xh, capHeight: xh * 1.4, skewDeg: 0 },
      ...(extra.bold?.includes(i) ? { font: { family: "Liberation Sans", weight: 700, italic: false, sizePx: xh * 2, score: 1 } } : {}),
    });
  });
  return { index, widthPx: 2550, heightPx: 3300, dpi: 300, lines, words, preserved: [] };
}
const docOf = (...pages: PageOcr[]): DocumentOcr => ({ docId: "d", engine: "", preprocess: "", layout: "", createdAt: "", pages });

const BODY = 20; // x-height px
const FULL = 2000; // a full line's width

describe("buildTextDocument", () => {
  it("joins wrapped lines into paragraphs and splits at blank lines", () => {
    const blocks = buildTextDocument(docOf(pageOf(0, [
      ["The tenant agrees to pay the rent on the first day", 250, 400, BODY, FULL],
      ["of each month by bank transfer.", 250, 460, BODY, 900],
      ["Repairs are the landlord's duty unless the tenant", 250, 600, BODY, FULL],
      ["caused the damage.", 250, 660, BODY, 500],
    ])));
    expect(plainText(blocks)).toBe(
      "The tenant agrees to pay the rent on the first day of each month by bank transfer.\n\nRepairs are the landlord's duty unless the tenant caused the damage.",
    );
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "paragraph"]);
  });

  it("finds headings by letter size, centres a lone centred title, and keeps bold", () => {
    const blocks = buildTextDocument(docOf(pageOf(0, [
      ["LEASE AGREEMENT", 1000, 200, BODY * 1.8, 550],
      ["Terms", 250, 330, BODY, 150],
      ["The tenant agrees to pay the rent on the first day", 250, 400, BODY, FULL],
      ["of each month.", 250, 460, BODY, 400],
    ], { bold: [1] })));
    expect(blocks[0]).toMatchObject({ kind: "heading", align: "center", runs: [{ text: "LEASE AGREEMENT" }] });
    expect(blocks[1]).toMatchObject({ kind: "paragraph", runs: [{ text: "Terms", bold: true }] });
    expect(plainText(blocks.slice(2))).toBe("The tenant agrees to pay the rent on the first day of each month.");
  });

  it("joins a word split at a line end, and a paragraph over a page break mid-sentence", () => {
    const blocks = buildTextDocument(docOf(
      pageOf(0, [["The parties signed this docu-", 250, 3000, BODY, FULL]]),
      pageOf(1, [["ment on the date above.", 250, 300, BODY, 700]]),
    ));
    expect(plainText(blocks)).toBe("The parties signed this document on the date above.");
  });

  it("leaves out page numbers, rules and lines without words", () => {
    const blocks = buildTextDocument(docOf(pageOf(0, [
      ["Signed in full.", 250, 400, BODY, 500],
      ["______________", 250, 600, BODY, 600],
      ["Page 1 of 2", 1200, 3150, BODY, 300],
    ])));
    expect(plainText(blocks)).toBe("Signed in full.");
  });

  it("starts a new paragraph after a short line, for notes written line by line", () => {
    const blocks = buildTextDocument(docOf(pageOf(0, [
      ["Tickets for the show are on the table", 250, 300, BODY, FULL],
      ["Feed the cat twice a day", 250, 400, BODY, 1100],
      ["Leave the porch light on for me", 250, 500, BODY, 1300],
    ])));
    expect(blocks).toHaveLength(3);
  });

  it("keeps a paragraph set in capitals together, though every line starts with a capital", () => {
    const blocks = buildTextDocument(docOf(pageOf(0, [
      ["THE SOFTWARE IS PROVIDED AS IS, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR", 250, 300, BODY, 1600],
      ["IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,", 250, 360, BODY, FULL],
      ["FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.", 250, 420, BODY, 1500],
      ["Next steps are listed below.", 250, 480, BODY, 900],
    ])));
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "paragraph"]);
    expect(plainText(blocks).split("\n\n")[0]).toMatch(/^THE SOFTWARE .* EXPRESS OR IMPLIED, .* NONINFRINGEMENT\.$/);
  });

  it("marks words OCR wasn't sure of, and uses the user's corrections", () => {
    const p = pageOf(0, [["Meet me at the pork", 250, 400, BODY, 800]], { confidence: { pork: 0.4, me: 0.5 } });
    p.words[1] = { ...p.words[1]!, correctedText: "us", review: "corrected" };
    const [block] = buildTextDocument(docOf(p));
    expect(plainText([block!])).toBe("Meet us at the pork");
    expect(block!.runs.filter((r) => r.check).map((r) => r.text)).toEqual(["pork"]);
    expect(block!.runs.find((r) => r.check)!.check).toEqual({ page: 0, wordId: "p0-l0-w4" });
  });

  it("keeps each line of a handwritten list as its own item, never a heading", () => {
    const p = pageOf(0, [
      ["Sign up for", 250, 300, BODY, 500],
      ["vendor", 300, 360, BODY, 300],
      ["Christmas caps", 250, 430, BODY * 1.6, 600], // written bigger: not a heading
      ["Other caps", 250, 500, BODY, 500],
    ]);
    p.lines = p.lines.map((l) => ({ ...l, handwritten: true }));
    const blocks = buildTextDocument(docOf(p));
    expect(blocks.map((b) => plainText([b]))).toEqual(["Sign up for", "vendor", "Christmas caps", "Other caps"]);
    expect(blocks.every((b) => b.kind === "paragraph")).toBe(true);
  });

  it("leaves out letter salad (a torn edge, a smudge) unless someone fixed it, and keeps unsure real lines", () => {
    const p = pageOf(0, [
      ["J TEE eae PJ at SEN", 250, 150, BODY, FULL],
      ["Print more things", 250, 300, BODY, 600],
      ["Bnnking for cards", 250, 400, BODY, 600],
      ["WA", 250, 500, BODY, 100],
    ], { confidence: { J: 0.2, TEE: 0.3, eae: 0.1, PJ: 0.2, at: 0.9, SEN: 0.3, Bnnking: 0.3, WA: 0.2 } });
    p.words = p.words.map((w) => ({ ...w, scores: { ...w.scores, final: w.scores.ocr } }));
    expect(plainText(buildTextDocument(docOf(p))).split("\n\n")).toEqual(["Print more things", "Bnnking for cards"]);
    // Fixed by hand: kept.
    p.words = p.words.map((w) => (w.ocrText === "WA" ? { ...w, correctedText: "WiFi", review: "corrected" as const } : w));
    expect(plainText(buildTextDocument(docOf(p)))).toContain("WiFi");
  });

  it("doesn't let bars OCR read surely in a scribble keep its salad, and keeps a half-read real line", () => {
    const p = pageOf(0, [
      ["| | y. ve ERT Nake dvd soc |", 250, 150, BODY, FULL],
      ["(8) Unwshmas caps -", 250, 300, BODY, 600],
      ["(@) Other caps |", 250, 400, BODY, 600],
    ], { confidence: { "|": 0.9, "y.": 0.51, ve: 0.59, ERT: 0.06, Nake: 0.6, dvd: 0.58, soc: 0.62, "(8)": 0.84, Unwshmas: 0.02, caps: 0.75, "-": 0.6, "(@)": 0.84, Other: 0.85 } });
    p.words = p.words.map((w) => ({ ...w, scores: { ...w.scores, final: w.scores.ocr } }));
    expect(plainText(buildTextDocument(docOf(p)))).toBe("(8) Unwshmas caps - (@) Other caps |"); // printed lines join into a paragraph
  });
});

