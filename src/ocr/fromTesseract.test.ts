import { describe, expect, it } from "vitest";
import { fromTesseract } from "./fromTesseract";

describe("fromTesseract", () => {
  it("flattens blocks into lines and words with 0–1 confidences", () => {
    const { lines, words } = fromTesseract({
      blocks: [{ paragraphs: [{ lines: [{
        bbox: { x0: 10, y0: 10, x1: 200, y1: 40 },
        baseline: { x0: 10, y0: 35, x1: 200, y1: 35 },
        words: [
          { text: "Hello", confidence: 96, bbox: { x0: 10, y0: 10, x1: 90, y1: 40 } },
          { text: " ", confidence: 0, bbox: { x0: 90, y0: 10, x1: 95, y1: 40 } },
          { text: "Wor1d", confidence: 41, bbox: { x0: 100, y0: 10, x1: 200, y1: 40 }, choices: [{ text: "Wor1d", confidence: 41 }, { text: "World", confidence: 38 }] },
        ],
      }] }] }],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.alignment?.baselineY).toBe(35);
    expect(words.map((w) => w.ocrText)).toEqual(["Hello", "Wor1d"]);
    expect(words[1]?.scores.ocr).toBeCloseTo(0.41);
    expect(words[1]?.alternatives).toEqual(["World"]);
    expect(words[0]?.bbox).toEqual({ x: 10, y: 10, width: 80, height: 30 });
  });

  it("handles a page with no blocks", () => {
    expect(fromTesseract({ blocks: null })).toEqual({ lines: [], words: [] });
  });
});
