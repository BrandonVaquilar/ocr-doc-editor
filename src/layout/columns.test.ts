import { describe, expect, it } from "vitest";
import type { Line, Word } from "../core/types";
import type { InkComponent } from "./components";
import { columnRows, findColumns, gapAt, rowCrop, rowLines, withColumns } from "./columns";

const PAGE = { width: 1600, height: 1400 };
const L = 30; // letter height, px
const comp = (x: number, y: number, width = 22, height = L): InkComponent => ({ bbox: { x, y, width, height }, ink: (width * height) / 3 });

/** Letters of one written line: `letters` blobs from x, with a word gap every 5. */
function writeLine(x: number, y: number, letters: number): InkComponent[] {
  return Array.from({ length: letters }, (_, i) => comp(x + i * 26 + Math.floor(i / 5) * 20, y));
}

/**
 * Two lists side by side that don't line up: the first from x=100 with long
 * and short items, the second from x=820, its rows halfway between. The gap
 * drifts: the first list's last item is short, the second's last starts
 * further left.
 */
function twoLists() {
  const ink: InkComponent[] = [];
  const left = [20, 10, 18, 14, 8]; // the longest ends at x=676
  left.forEach((n, i) => ink.push(...writeLine(100, 200 + i * 90, n)));
  [14, 18, 12, 16].forEach((n, i) => ink.push(...writeLine(820, 245 + i * 90, n)));
  ink.push(...writeLine(620, 245 + 4 * 90, 10)); // starts left of where the second list did: the gap must bend
  return ink;
}

let n = 0;
const word = (text: string, x: number, y: number, ocr: number, lineId = "l"): Word => ({
  id: `w${n++}`, lineId, bbox: { x, y, width: 80, height: L }, ocrText: text, alternatives: [], scores: { ocr, final: ocr }, review: "pending",
});
/** Tesseract reading straight across both lists: each line has words left and right of the gap. */
function acrossLines(ocr: number) {
  const words: Word[] = [];
  const lines: Line[] = [];
  for (let i = 0; i < 5; i++) {
    const id = `l${i}`;
    const ws = [word("xq", 120, 200 + i * 90, ocr, id), word("zv", 400, 200 + i * 90, ocr, id), word("kp", 900, 230 + i * 90, ocr, id)];
    words.push(...ws);
    lines.push({ id, bbox: { x: 100, y: 200 + i * 90, width: 1200, height: 70 }, wordIds: ws.map((w) => w.id) });
  }
  return { lines, words };
}

describe("findColumns", () => {
  it("finds the bending gap between two handwritten lists that OCR read straight across", () => {
    const { lines, words } = acrossLines(0.3);
    const c = findColumns(twoLists(), lines, words, new Set(lines.map((l) => l.id)), PAGE);
    expect(c).not.toBeNull();
    // Between the lists at the top, and left of the last item of the second list at the bottom.
    expect(gapAt(c!, 215)).toBeGreaterThan(676);
    expect(gapAt(c!, 215)).toBeLessThan(820);
    expect(gapAt(c!, 620)).toBeLessThan(620);
    expect(gapAt(c!, 620)).toBeGreaterThan(324);
  });

  it("leaves lines alone that read well across the gap (a table row in print)", () => {
    const { lines, words } = acrossLines(0.95);
    expect(findColumns(twoLists(), lines, words, new Set(), PAGE)).toBeNull();
  });

  it("finds nothing in a single list, however ragged", () => {
    const ink: InkComponent[] = [];
    [24, 10, 26, 14, 8, 20].forEach((n, i) => ink.push(...writeLine(100, 200 + i * 60, n)));
    const { lines, words } = acrossLines(0.3);
    expect(findColumns(ink, lines, words, new Set(lines.map((l) => l.id)), PAGE)).toBeNull();
  });
});

describe("columnRows", () => {
  it("finds each list's rows from the ink, keeping a crossed-out item and leaving out a doodle", () => {
    const { lines, words } = acrossLines(0.3);
    const ink = [...twoLists(), comp(80, 385, 560, 20), comp(300, 150, 300, 400)]; // a strike through item 3; a tall doodle
    const c = findColumns(ink, lines, words, new Set(lines.map((l) => l.id)), PAGE)!;
    const first = columnRows(ink, c, 0);
    expect(first.map((r) => Math.round(r.bbox.y))).toEqual([200, 290, 380, 470, 560]);
    expect(first[2]!.letters.some((b) => b.width === 560)).toBe(true);
    expect(first.every((r) => r.letters.every((b) => b.height < 400))).toBe(true);
    const second = columnRows(ink, c, 1);
    expect(second.map((r) => Math.round(r.bbox.y))).toEqual([245, 335, 425, 515, 605]);
  });
});

describe("rowLines and withColumns", () => {
  it("makes one handwritten line per row, and puts each list's rows in reading order", () => {
    const rows = [{ bbox: { x: 100, y: 200, width: 300, height: 40 } }, { bbox: { x: 100, y: 290, width: 300, height: 40 } }];
    const reads = [{ words: [word("milk", 200, 205, 0.4), word("Buy", 100, 205, 0.5)] }, { words: [] }];
    const left = rowLines(rows, reads, "c0-");
    expect(left.lines.map((l) => l.wordIds.length)).toEqual([2, 0]);
    expect(left.lines.every((l) => l.handwritten)).toBe(true);
    expect(left.words.map((w) => w.ocrText)).toEqual(["Buy", "milk"]);
    expect(left.words.every((w) => w.lineId === "c0-r0")).toBe(true);
    const right = rowLines([{ bbox: { x: 800, y: 240, width: 300, height: 40 } }], [{ words: [word("Pay", 800, 245, 0.5)] }], "c1-");

    const title: Line = { id: "t", bbox: { x: 100, y: 50, width: 400, height: 40 }, wordIds: [] };
    const across: Line = { id: "x", bbox: { x: 100, y: 230, width: 1000, height: 60 }, wordIds: [] };
    const out = withColumns({ lines: [title, across], words: [] }, { y: 180, height: 200 }, [left, right]);
    expect(out.lines.map((l) => l.id)).toEqual(["t", "c0-r0", "c0-r1", "c1-r0"]);
  });

  it("reads a row with room for loops above and below, inside the page", () => {
    expect(rowCrop({ x: 10, y: 5, width: 100, height: 40 }, PAGE)).toEqual({ x: 0, y: 0, width: 120, height: 55 });
  });
});
