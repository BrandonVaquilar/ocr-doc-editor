import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import type { TextBlock } from "../core/types";
import { GENERATOR } from "../core/provenance";

/**
 * The document as a clean text PDF, like printing a word processor's file:
 * letter-size pages with 1" margins, Helvetica 11 pt body and 16 pt bold
 * headings, wrapped and paginated. Only the text: no scan, no logos, seals
 * or signatures. The text is real text, so it can be searched and copied.
 */
const PAGE = { width: 612, height: 792, margin: 72 };
const BODY = { size: 11, leading: 11 * 1.15 * 1.2, after: 8 };
const HEADING = { size: 16, leading: 16 * 1.2, before: 14, after: 6 };

type Style = "regular" | "bold" | "italic" | "boldItalic";

export async function buildTextPdf(blocks: readonly TextBlock[], meta: { title: string; source: string; now?: Date }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonts: Record<Style, PDFFont> = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await pdf.embedFont(StandardFonts.HelveticaBoldOblique),
  };
  const width = PAGE.width - 2 * PAGE.margin;
  let page = pdf.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - PAGE.margin;
  let first = true;

  for (const block of blocks) {
    const heading = block.kind === "heading";
    const spec = heading ? HEADING : BODY;
    if (heading && !first) y -= HEADING.before;
    for (const line of wrap(block, fonts, spec.size, width, heading)) {
      if (y - spec.leading < PAGE.margin) {
        page = pdf.addPage([PAGE.width, PAGE.height]);
        y = PAGE.height - PAGE.margin;
      }
      y -= spec.leading;
      const lineWidth = line.reduce((s, p) => s + p.width, 0);
      let x = PAGE.margin + (block.align === "center" ? (width - lineWidth) / 2 : 0);
      for (const piece of line) {
        if (piece.text.trim()) page.drawText(piece.text, { x, y: y + spec.leading - spec.size, size: spec.size, font: piece.font });
        x += piece.width;
      }
    }
    y -= spec.after;
    first = false;
  }

  const now = meta.now ?? new Date();
  pdf.setTitle(meta.title);
  pdf.setSubject(`Text of ${meta.source}, read with OCR. Logos, seals and signatures are not included.`);
  pdf.setProducer(GENERATOR);
  pdf.setCreator(GENERATOR);
  pdf.setCreationDate(now);
  pdf.setModificationDate(now);
  return pdf.save();
}

interface Piece {
  text: string;
  font: PDFFont;
  width: number;
}

/** A block's runs as lines of pieces that fit `width` (words are never split; one wider than a line gets a line of its own). */
function wrap(block: TextBlock, fonts: Record<Style, PDFFont>, size: number, width: number, heading: boolean): Piece[][] {
  const tokens: Piece[] = [];
  for (const run of block.runs) {
    const font = fonts[styleOf(!!run.bold || heading, !!run.italic)];
    for (const part of run.text.split(/(\s+)/)) {
      if (!part) continue;
      const text = /^\s+$/.test(part) ? " " : encodable(font, part);
      tokens.push({ text, font, width: font.widthOfTextAtSize(text, size) });
    }
  }
  const lines: Piece[][] = [];
  let line: Piece[] = [];
  let used = 0;
  for (const t of tokens) {
    if (t.text === " " && !line.length) continue;
    if (used + t.width > width && line.length && t.text !== " ") {
      while (line.at(-1)?.text === " ") used -= line.pop()!.width;
      lines.push(line);
      line = [];
      used = 0;
    }
    line.push(t);
    used += t.width;
  }
  if (line.length) lines.push(line);
  return lines.length ? lines : [[]];
}

const styleOf = (bold: boolean, italic: boolean): Style => (bold ? (italic ? "boldItalic" : "bold") : italic ? "italic" : "regular");

/** Standard PDF fonts only hold Western characters: others become their plain form ("é" stays, "ﬁ" → "fi"), or "?". */
function encodable(font: PDFFont, text: string): string {
  try {
    font.encodeText(text);
    return text;
  } catch {
    return [...text]
      .map((ch) => {
        for (const c of [ch, ch.normalize("NFKD"), ch.normalize("NFKD").replace(/\p{M}/gu, "")]) {
          try {
            font.encodeText(c);
            return c;
          } catch {
            /* try the next form */
          }
        }
        return "?";
      })
      .join("");
  }
}

export const textPdfFileName = (original: string) => `${original.replace(/\.[^.]+$/, "")} (text).pdf`;
