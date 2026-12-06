import { createCanvas } from "@napi-rs/canvas";
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { DocumentOcr, PageOcr, Word } from "../core/types";
import { buildEditedPdf, changeLogOf, exportFileName } from "./pdf";

const word = (id: string, text: string, x: number, extra: Partial<Word> = {}): Word => ({
  id, lineId: "l", ocrText: text, alternatives: [], review: "pending", scores: { ocr: 0.99, final: 0.99 },
  bbox: { x, y: 280, width: text.length * 30, height: 40 }, ...extra,
});
const page = (index: number, words: Word[]): PageOcr => ({
  index, widthPx: 2550, heightPx: 3300, dpi: 300, preserved: [], words,
  lines: [{ id: "l", bbox: { x: 300, y: 270, width: 1500, height: 60 }, wordIds: words.map((w) => w.id), alignment: { baselineY: 320, xHeight: 25, capHeight: 36, skewDeg: 0 } }],
});
const result = (pages: PageOcr[]): DocumentOcr => ({ docId: "d", engine: "e", preprocess: "p", layout: "l", createdAt: "2026-12-01T00:00:00.000Z", pages });
const source = { fileName: "lease.pdf", mimeType: "application/pdf", sha256: "ab".repeat(32) };

async function sourcePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const t of ["Original first page", "Original second page"]) doc.addPage([612, 792]).drawText(t, { x: 72, y: 700, size: 12, font });
  return doc.save();
}

function png(width: number, height: number): Uint8Array {
  const c = createCanvas(width, height);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  return new Uint8Array(c.toBuffer("image/png"));
}

/** The bytes of the (only) embedded file. */
async function embeddedFile(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of("Type")) === PDFName.of("EmbeddedFile")) {
      return new TextDecoder().decode(decodePDFRawStream(obj).decode());
    }
  }
  throw new Error("no embedded file");
}

async function read(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), standardFontDataUrl: "node_modules/pdfjs-dist/standard_fonts/" }).promise;
  const texts: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    texts.push(c.items.map((it) => ("str" in it ? it.str : "")).join(" "));
  }
  // pdf.js lists attachments (a Map in pdf.js 6) but no longer returns their bytes; those are read with pdf-lib.
  const raw = (await doc.getAttachments()) as Map<string, { filename: string }> | null;
  const names = raw ? [...raw.values()].map((a) => a.filename) : [];
  const meta = await doc.getMetadata();
  return { pages: doc.numPages, texts, names, info: meta.info as Record<string, unknown> };
}

describe("PDF export", () => {
  const edited = result([
    page(0, [word("a", "Lease", 300), word("b", "rent", 500)]),
    page(1, [word("c", "cach", 300, { review: "corrected", correctedText: "each", correctedAt: "2026-12-06T10:00:00.000Z" }), word("d", "month", 500)]),
  ]);

  it("lists corrections as a change log, in reading order", () => {
    expect(changeLogOf(edited)).toEqual([{ at: "2026-12-06T10:00:00.000Z", pageIndex: 1, wordId: "c", from: "cach", to: "each" }]);
    expect(exportFileName("Scans/lease.v2.pdf")).toBe("Scans/lease.v2 (edited).pdf");
  });

  it("copies unedited pages, redraws edited ones with a text layer, and adds the change log and provenance", async () => {
    const bytes = await buildEditedPdf({
      source, kind: "pdf", original: await sourcePdf(), result: edited,
      rasters: new Map([[1, png(255, 330)]]), hasText: new Set([0, 1]), now: new Date("2026-12-06T12:00:00Z"),
    });
    const r = await read(bytes);
    expect(r.pages).toBe(3); // 2 pages + change log
    expect(r.texts[0]).toContain("Original first page"); // copied as it was, no OCR layer on top
    expect(r.texts[0]).not.toContain("Lease");
    expect(r.texts[1]).not.toContain("Original second page"); // redrawn: the old text can't be copied
    expect(r.texts[1]).toContain("each"); // the corrected OCR text layer
    expect(r.texts[1]).not.toContain("cach");
    expect(r.texts[1]).toContain("Edited copy");
    expect(r.texts[2]).toContain("Change log");
    expect(r.texts[2]).toContain('"cach" -> "each"');
    expect(r.texts[2]).toContain("ab".repeat(32));
    expect(r.info.Title).toBe("lease.pdf (edited)");
    expect(r.names).toEqual(["provenance.json"]);
    const prov = JSON.parse(await embeddedFile(bytes));
    expect(prov).toMatchObject({ generator: "ocr-doc-editor", edited: true, changeCount: 1, original: source });
  });

  it("makes scanned PDFs and images searchable, with no change log when nothing changed", async () => {
    const plain = result([page(0, [word("a", "Lease", 300), word("b", "rent", 500)])]);
    const scanned = await read(await buildEditedPdf({ source, kind: "pdf", original: await sourcePdf(), result: plain, rasters: new Map(), hasText: new Set() }));
    expect(scanned.pages).toBe(1);
    expect(scanned.texts[0]).toContain("Lease");
    expect(scanned.texts[0]).not.toContain("Edited copy");
    const image = await read(await buildEditedPdf({ source: { ...source, fileName: "a.png", mimeType: "image/png" }, kind: "image", original: new Uint8Array(), result: plain, rasters: new Map([[0, png(255, 330)]]) }));
    expect(image.pages).toBe(1);
    expect(image.texts[0]).toContain("rent");
    expect(image.info.Title).toBe("a.png");
  });

  it("lists page-wide adjustments (clean up) in the change log, marks drawn pages, and records them in the provenance", async () => {
    const plain = result([page(0, [word("a", "Lease", 300)])]);
    const bytes = await buildEditedPdf({
      source, kind: "pdf", original: await sourcePdf(), result: plain, rasters: new Map([[0, png(255, 330)]]), hasText: new Set([0]),
      adjustments: ["Cleaned up: background evened out"],
    });
    const r = await read(bytes);
    expect(r.pages).toBe(2);
    expect(r.texts[0]).toContain("Edited copy");
    expect(r.texts[1]).toContain("Every page: Cleaned up: background evened out");
    expect(r.texts[1]).toContain("0 changes to the text.");
    expect(r.info.Title).toBe("lease.pdf (edited)");
    expect(JSON.parse(await embeddedFile(bytes))).toMatchObject({ edited: true, changeCount: 0, adjustments: ["Cleaned up: background evened out"] });
  });

  it("refuses an image page without its picture", async () => {
    await expect(buildEditedPdf({ source, kind: "image", original: new Uint8Array(), result: result([page(0, [])]), rasters: new Map() })).rejects.toThrow(/No image for page 1/);
  });
});
