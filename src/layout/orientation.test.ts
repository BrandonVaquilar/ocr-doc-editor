import { describe, expect, it } from "vitest";
import type { Word } from "../core/types";
import type { InkComponent } from "./components";
import { betterTurn, keepLevelled, readingScore, readsUpright, textAxis, textTilt, turnsToTry } from "./orientation";

/** Rows of letter-sized blobs (a page of text); `turned` swaps x and y (a page on its side). */
function page(turned: boolean): InkComponent[] {
  const out: InkComponent[] = [];
  for (let line = 0; line < 8; line++)
    for (let k = 0; k < 20; k++) {
      const along = 100 + k * 26 + (k % 5 === 4 ? 14 : 0), across = 100 + line * 70;
      const w = 18 + (k % 3) * 3, hgt = 24;
      out.push({ bbox: turned ? { x: across, y: along, width: hgt, height: w } : { x: along, y: across, width: w, height: hgt }, ink: 200 });
    }
  return out;
}
const word = (text: string, ocr: number): Word => ({ id: text, lineId: "l", bbox: { x: 0, y: 0, width: 10, height: 10 }, ocrText: text, alternatives: [], scores: { ocr, final: ocr }, review: "pending" });
const isWord = (w: string) => ["pay", "the", "rent", "on", "time", "lease", "agreement"].includes(w.toLowerCase());

/** The page above, tilted clockwise by `deg` around its top-left corner. */
function tilted(deg: number): InkComponent[] {
  const a = (deg * Math.PI) / 180;
  return page(false).map((c) => {
    const cx = c.bbox.x + c.bbox.width / 2, cy = c.bbox.y + c.bbox.height / 2;
    const x = cx * Math.cos(a) - cy * Math.sin(a), y = cx * Math.sin(a) + cy * Math.cos(a);
    return { ...c, bbox: { ...c.bbox, x: x - c.bbox.width / 2, y: y - c.bbox.height / 2 } };
  });
}

describe("orientation", () => {
  it("measures how far the lines are tilted", () => {
    for (const deg of [0, 3, -6, 8, 12]) expect(textTilt(tilted(deg))!.degrees).toBeCloseTo(deg, 0);
    expect(textTilt(page(false).slice(0, 10))).toBeNull();
  });

  it("tells which way the text lines run", () => {
    expect(textAxis(page(false))).toBe("horizontal");
    expect(textAxis(page(true))).toBe("vertical");
    expect(textAxis(page(false).slice(0, 10))).toBeNull(); // too few letters
  });

  it("tries a half turn for level lines, quarter turns for upright ones, and all when unsure", () => {
    expect(turnsToTry("horizontal")).toEqual([180]);
    expect(turnsToTry("vertical")).toEqual([90, 270]);
    expect(turnsToTry(null)).toEqual([90, 180, 270]);
  });

  it("counts real words OCR is fairly sure of, and turns only for a clearly better reading", () => {
    const good = Array.from({ length: 14 }, (_, i) => word(["Pay", "the", "rent", "on", "time"][i % 5]!, 0.9));
    const junk = ["pAy", "ʇuǝɹ", "aq", "|", "ǝɥʇ"].map((t) => word(t, 0.4));
    expect(readingScore(good, isWord)).toBe(14);
    expect(readingScore(junk, isWord)).toBe(0);
    expect(readsUpright(good, isWord)).toBe(true);
    expect(readsUpright(junk, isWord)).toBe(false);
    expect(betterTurn(0, 14)).toBe(true);
    expect(betterTurn(10, 14)).toBe(false); // about as good: leave the page as it is
  });

  it("levels a page that reads better, or one that reads poorly whose lines are clearly straighter", () => {
    expect(keepLevelled(10, 12, 1.1, true)).toBe(true);
    expect(keepLevelled(10, 9, 2, false)).toBe(true); // handwriting: OCR's score barely moves, the lines do
    expect(keepLevelled(7, 4, 2, false)).toBe(true); // a few sure words either way is noise
    expect(keepLevelled(10, 9, 1.2, false)).toBe(false); // not clearly straighter: leave it
    expect(keepLevelled(16, 13, 1.7, true)).toBe(false); // already reads well: level only if it reads better
    expect(keepLevelled(30, 18, 3, false)).toBe(false); // reads clearly worse
  });
});
