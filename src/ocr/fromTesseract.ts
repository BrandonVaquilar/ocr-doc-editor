import type { BBox, Line, Word } from "../core/types";

/** The parts of a Tesseract.js result (`{ blocks: true }` output) we read. */
export interface TesseractBox { x0: number; y0: number; x1: number; y1: number }
export interface TesseractWord { text: string; confidence: number; bbox: TesseractBox; choices?: { text: string; confidence: number }[] }
export interface TesseractLine { words: TesseractWord[]; bbox: TesseractBox; baseline: TesseractBox; rowAttributes?: { ascenders: number; descenders: number; row_height: number } }
export interface TesseractPage { blocks: { paragraphs: { lines: TesseractLine[] }[] }[] | null }

const toBBox = (b: TesseractBox): BBox => ({ x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0 });

/** Maps Tesseract output to core lines and words. Confidences go from 0–100 to 0–1. */
export function fromTesseract(page: TesseractPage, idPrefix = ""): { lines: Line[]; words: Word[] } {
  const lines: Line[] = [];
  const words: Word[] = [];
  for (const block of page.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const tl of para.lines) {
        const lineId = `${idPrefix}l${lines.length}`;
        const line: Line = { id: lineId, bbox: toBBox(tl.bbox), wordIds: [] };
        const { x0, y0, x1, y1 } = tl.baseline;
        if (x1 !== x0 || y1 !== y0) {
          line.alignment = {
            baselineY: (y0 + y1) / 2,
            xHeight: tl.rowAttributes ? tl.rowAttributes.row_height - tl.rowAttributes.ascenders - tl.rowAttributes.descenders : 0,
            capHeight: tl.rowAttributes ? tl.rowAttributes.row_height - tl.rowAttributes.descenders : 0,
            skewDeg: (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI,
          };
        }
        for (const tw of tl.words) {
          const text = tw.text.trim();
          if (!text) continue;
          const id = `${idPrefix}w${words.length}`;
          const ocr = Math.max(0, Math.min(1, tw.confidence / 100));
          words.push({
            id,
            lineId,
            bbox: toBBox(tw.bbox),
            ocrText: text,
            alternatives: (tw.choices ?? []).map((c) => c.text.trim()).filter((t) => t && t !== text),
            scores: { ocr, final: ocr },
            review: "pending",
          });
          line.wordIds.push(id);
        }
        lines.push(line);
      }
    }
  }
  return { lines, words };
}
