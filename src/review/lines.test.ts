import { describe, expect, it } from "vitest";
import type { DocumentOcr, Word } from "../core/types";
import { applyLine, lineText, linesToCheck, planLine, uncertainIn } from "./lines";

const word = (id: string, text: string, lineId: string, extra: Partial<Word> = {}): Word => ({
  id, lineId, ocrText: text, alternatives: [], review: "pending", scores: { ocr: 0.99, final: 0.99 },
  bbox: { x: 0, y: 0, width: 10, height: 10 }, ...extra,
});
const low = { scores: { ocr: 0.4, final: 0.4 } };

function doc(): DocumentOcr {
  const words = [
    word("a", "Pay", "l1"), word("b", "cach", "l1", low), word("c", "month", "l1"),
    word("d", "Rent", "l2"), word("e", "is", "l2"), word("f", "due", "l2"),
  ];
  return {
    docId: "d", engine: "e", preprocess: "p", layout: "l", createdAt: "2026-12-01T00:00:00.000Z",
    pages: [{ index: 0, widthPx: 100, heightPx: 100, dpi: 300, preserved: [], words, lines: [
      { id: "l1", bbox: { x: 0, y: 0, width: 50, height: 10 }, wordIds: ["a", "b", "c"] },
      { id: "l2", bbox: { x: 0, y: 20, width: 50, height: 10 }, wordIds: ["d", "e", "f"] },
    ] }],
  };
}
const words = () => doc().pages[0]!.words.slice(0, 3);

describe("planning a line", () => {
  it("keeps words typed the same and changes the ones that differ", () => {
    expect([...planLine(words(), "Pay each month")]).toEqual([["a", "Pay"], ["b", "each"], ["c", "month"]]);
  });
  it("joins a word typed in between to the word before it", () => {
    expect(Object.fromEntries(planLine(words(), "Pay each other month"))).toEqual({ a: "Pay", b: "each other", c: "month" });
    expect(Object.fromEntries(planLine(words(), "Please Pay cach month"))).toEqual({ a: "Please Pay", b: "cach", c: "month" });
  });
  it("empties a word that was removed", () => {
    expect(Object.fromEntries(planLine(words(), "Pay month"))).toEqual({ a: "Pay", b: "", c: "month" });
  });
  it("gives a run of changed words to the first one when the count differs", () => {
    expect(Object.fromEntries(planLine(words(), "Pay every single month"))).toEqual({ a: "Pay", b: "every single", c: "month" });
    expect(Object.fromEntries(planLine(words(), "Monthly"))).toEqual({ a: "Monthly", b: "", c: "" });
  });
});

describe("saving a line", () => {
  it("lists lines with uncertain words, and the line's text", () => {
    const r = doc();
    expect(linesToCheck(r)).toEqual([{ page: 0, lineId: "l1" }]);
    expect(lineText(r.pages[0]!, r.pages[0]!.lines[0]!)).toBe("Pay cach month");
    expect(uncertainIn(r.pages[0]!, r.pages[0]!.lines[0]!).map((w) => w.id)).toEqual(["b"]);
  });

  it("corrects what changed, checks the rest of the line, and reports 1:1 changes", () => {
    const { result, changes } = applyLine(doc(), { page: 0, lineId: "l1" }, "Pay each month");
    const [a, b, c] = result.pages[0]!.words;
    expect(b).toMatchObject({ review: "corrected", correctedText: "each" });
    expect(b!.correctedAt).toBeDefined();
    expect(a!.review).toBe("accepted");
    expect(c!.review).toBe("accepted");
    expect(result.pages[0]!.words[3]!.review).toBe("pending"); // other lines untouched
    expect(changes).toEqual([{ wordId: "b", seen: "cach", fixed: "each" }]);
    expect(linesToCheck(result)).toEqual([]);
  });

  it("can remove a word and put it back", () => {
    const removed = applyLine(doc(), { page: 0, lineId: "l1" }, "Pay month").result;
    expect(removed.pages[0]!.words[1]).toMatchObject({ review: "corrected", correctedText: "" });
    expect(lineText(removed.pages[0]!, removed.pages[0]!.lines[0]!)).toBe("Pay month");
    const back = applyLine(removed, { page: 0, lineId: "l1" }, "Pay cach month").result;
    // The removed word comes back as itself (drawn from the scan again), not glued to "Pay".
    expect(back.pages[0]!.words.slice(0, 3).map((w) => [w.correctedText, w.review])).toEqual([[undefined, "accepted"], [undefined, "accepted"], [undefined, "accepted"]]);
  });

  it("an empty line removes every word in it, and typing it again brings them back", () => {
    const gone = applyLine(doc(), { page: 0, lineId: "l1" }, "  ").result;
    const line = gone.pages[0]!.lines[0]!;
    expect(gone.pages[0]!.words.filter((w) => line.wordIds.includes(w.id)).every((w) => w.correctedText === "" && w.review === "corrected")).toBe(true);
    expect(lineText(gone.pages[0]!, line)).toBe("");
    expect(linesToCheck(gone).some((i) => i.lineId === "l1")).toBe(false);
    const back = applyLine(gone, { page: 0, lineId: "l1" }, lineText(doc().pages[0]!, doc().pages[0]!.lines[0]!)).result;
    expect(lineText(back.pages[0]!, back.pages[0]!.lines[0]!)).toBe(lineText(doc().pages[0]!, doc().pages[0]!.lines[0]!));
  });
});

describe("not text", () => {
  it("takes words out of the result, and an emptied line with them", async () => {
    const { removeWords } = await import("./lines");
    const one = removeWords(doc(), 0, ["b"]);
    expect(one.pages[0]!.words.map((w) => w.id)).toEqual(["a", "c", "d", "e", "f"]);
    expect(one.pages[0]!.lines[0]!.wordIds).toEqual(["a", "c"]);
    expect(linesToCheck(one)).toEqual([]);
    const line = removeWords(doc(), 0, ["a", "b", "c"]);
    expect(line.pages[0]!.lines.map((l) => l.id)).toEqual(["l2"]);
  });
});
