import { describe, expect, it } from "vitest";
import type { BBox, Line, Word } from "../core/types";
import type { InkComponent } from "./components";
import { dropWordsInPreserved, findPreservedRegions } from "./preserved";

const PAGE = { width: 1700, height: 2200 };
const comp = (x: number, y: number, width: number, height: number, ink = (width * height) / 2): InkComponent => ({ bbox: { x, y, width, height }, ink });
let n = 0;
const word = (text: string, bbox: BBox, conf = 0.95): Word => ({
  id: `w${n++}`, lineId: "l0", bbox, ocrText: text, alternatives: [], scores: { ocr: conf, final: conf }, review: "pending",
});
/** Ten lines of ordinary 20 px text, plus their letter blobs. */
function body() {
  const words: Word[] = [];
  const comps: InkComponent[] = [];
  for (let i = 0; i < 10; i++) {
    for (let k = 0; k < 6; k++) {
      words.push(word("lorem", { x: 200 + k * 120, y: 400 + i * 40, width: 100, height: 20 }));
      for (let c = 0; c < 5; c++) comps.push(comp(200 + k * 120 + c * 20, 400 + i * 40, 16, 20));
    }
  }
  return { words, comps };
}

describe("findPreservedRegions", () => {
  it("finds a logo, a seal ring with marks inside, a signature and a rule; ignores text", () => {
    const { words, comps } = body();
    const found = findPreservedRegions(
      [
        ...comps,
        comp(1400, 120, 110, 110, 9000), // filled logo
        comp(1250, 900, 256, 256, 6000), // seal ring
        comp(1300, 980, 40, 30), // star inside the seal
        comp(180, 1050, 300, 60, 3000), comp(470, 1060, 150, 50, 1500), // two signature strokes
        comp(180, 264, 1340, 3, 4000), // rule
      ],
      words,
      PAGE,
    );
    expect(found.map((r) => [r.kind, r.bbox])).toEqual([
      ["rule", { x: 180, y: 264, width: 1340, height: 3 }],
      ["logo", { x: 1400, y: 120, width: 110, height: 110 }],
      ["seal", { x: 1250, y: 900, width: 256, height: 256 }],
      ["signature", { x: 180, y: 1050, width: 440, height: 60 }],
    ]);
    expect(found.every((r) => r.locked)).toBe(true);
  });

  it("keeps a box drawn around text as a rule, so its words stay", () => {
    const { words, comps } = body();
    const found = findPreservedRegions([...comps, comp(180, 380, 900, 420, 8000)], words, PAGE);
    expect(found.map((r) => r.kind)).toEqual(["rule"]);
    expect(dropWordsInPreserved([], words, found).dropped).toHaveLength(0);
  });

  it("treats a large heading as text but a single big letter as a logo", () => {
    const { words, comps } = body();
    const heading = word("AGREEMENT", { x: 200, y: 200, width: 600, height: 50 });
    const monogram = word("A", { x: 1400, y: 120, width: 110, height: 110 });
    const found = findPreservedRegions([...comps, comp(200, 200, 600, 50), comp(1400, 120, 110, 110)], [...words, heading, monogram], PAGE);
    expect(found.map((r) => [r.kind, r.bbox.x])).toEqual([["logo", 1400]]);
  });

  it("ignores a border around the whole page", () => {
    const { words, comps } = body();
    expect(findPreservedRegions([...comps, comp(20, 20, 1660, 2160, 20000)], words, PAGE)).toEqual([]);
  });
});

describe("dropWordsInPreserved", () => {
  it("removes words inside graphics, empties lines, and refits line boxes", () => {
    const a = word("Dear", { x: 0, y: 0, width: 50, height: 20 });
    const b = word("x7#", { x: 1410, y: 130, width: 40, height: 20 }, 0.4);
    const c = word("Seal", { x: 1420, y: 160, width: 50, height: 20 }, 0.6);
    const lines: Line[] = [
      { id: "l0", bbox: { x: 0, y: 0, width: 1450, height: 150 }, wordIds: [a.id, b.id] },
      { id: "l1", bbox: { x: 1420, y: 160, width: 50, height: 20 }, wordIds: [c.id] },
    ];
    const regions = [{ id: "r0", kind: "seal" as const, bbox: { x: 1400, y: 120, width: 110, height: 110 }, locked: true as const }];
    const out = dropWordsInPreserved(lines, [a, b, c], regions);
    expect(out.words).toEqual([a]);
    expect(out.dropped).toEqual([b, c]);
    expect(out.lines).toEqual([{ id: "l0", bbox: a.bbox, wordIds: [a.id] }]);
  });

  it("never drops words on a rule", () => {
    const a = word("Total", { x: 0, y: 0, width: 50, height: 20 });
    const out = dropWordsInPreserved([], [a], [{ id: "r0", kind: "rule", bbox: { x: 0, y: 0, width: 500, height: 20 }, locked: true }]);
    expect(out.words).toEqual([a]);
  });

  it("treats a big shape full of known letters as a frame around text (a hand holding a note)", () => {
    const { words, comps } = body();
    const hand = comp(0, 1200, 600, 700);
    const letters = Array.from({ length: 20 }, (_, i) => ({ x: 120 + (i % 10) * 40, y: 1300 + Math.floor(i / 10) * 60, width: 30, height: 30 }));
    const before = findPreservedRegions([...comps, hand], words, PAGE).filter((r) => r.kind !== "rule");
    expect(before).toHaveLength(1);
    const after = findPreservedRegions([...comps, hand], words, PAGE, { letters });
    expect(after.filter((r) => r.kind !== "rule")).toHaveLength(0);
  });
});

