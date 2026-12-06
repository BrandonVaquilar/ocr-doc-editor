import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import type { ChangeLogEntry, DocumentOcr, Line, PageOcr, Project, Word } from "../core/types";
import { buildProvenance, EDITED_MARKER, GENERATOR, shouldMarkEdited, DEFAULT_EXPORT_OPTIONS, type ExportOptions } from "../core/provenance";

/**
 * Builds the exported PDF:
 * - pages without edits are the original PDF pages, copied as they are
 *   (vector text and quality kept);
 * - pages with edits (and every page of an image) are the page drawn at
 *   300 DPI with the edits painted on, so the old words can't be copied from
 *   under a patch;
 * - an invisible text layer (the OCR text, with corrections) on every page
 *   that has no text of its own, so the PDF is searchable and copyable;
 * - provenance: an "Edited copy" note on edited pages (on by default), a
 *   change-log page, metadata, and the change log attached as JSON with the
 *   original file's SHA-256.
 */
export interface PdfExportInput {
  source: Project["source"];
  kind: "pdf" | "image";
  /** The original file (only read for PDFs). */
  original: Uint8Array;
  result: DocumentOcr;
  /** Pages drawn with their edits, as PNG bytes, by page index. Required for every image page. */
  rasters: ReadonlyMap<number, Uint8Array>;
  /** Pages of the original PDF that already carry text: they get no OCR text layer. */
  hasText?: ReadonlySet<number>;
  options?: ExportOptions;
  now?: Date;
  /** Page-wide adjustments (clean up), listed in the change log; every drawn page carries the "edited" note. */
  adjustments?: string[];
}

const OCR_DPI = 300;
/** Pixels → PDF points for a page OCR saw at `dpi` (images: assume a scan at 300 DPI when large, else screen size). */
const pointsPerPx = (page: PageOcr) => 72 / (page.dpi ?? (page.widthPx >= 1500 ? OCR_DPI : 96));

/** The corrections, as change-log entries in page and reading order. */
export function changeLogOf(result: DocumentOcr): ChangeLogEntry[] {
  return result.pages.flatMap((p) =>
    p.lines
      .flatMap((l) => l.wordIds)
      .map((id) => p.words.find((w) => w.id === id))
      .filter((w): w is Word => !!w && w.correctedText !== undefined && w.correctedText !== w.ocrText)
      .map((w) => ({ at: w.correctedAt ?? result.createdAt, pageIndex: p.index, wordId: w.id, from: w.ocrText, to: w.correctedText! })),
  );
}

export function exportFileName(original: string): string {
  const base = original.replace(/\.[^.]+$/, "");
  return `${base} (edited).pdf`;
}

export async function buildEditedPdf(input: PdfExportInput): Promise<Uint8Array> {
  const now = input.now ?? new Date();
  const changeLog = changeLogOf(input.result);
  const adjustments = input.adjustments ?? [];
  const project: Project = { id: input.result.docId, createdAt: input.result.createdAt, source: input.source, pages: [], changeLog, adjustments };
  const changed = changeLog.length > 0 || adjustments.length > 0;
  const provenance = buildProvenance(project, now);
  const mark = shouldMarkEdited(project, input.options ?? DEFAULT_EXPORT_OPTIONS);
  const editedPages = new Set(changeLog.map((c) => c.pageIndex));

  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const src = input.kind === "pdf" ? await PDFDocument.load(input.original, { updateMetadata: false }) : null;
  const pages = [...input.result.pages].sort((a, b) => a.index - b.index);

  for (const p of pages) {
    const raster = input.rasters.get(p.index);
    let page: PDFPage;
    let textLayer: boolean;
    if (raster) {
      const k = src ? src.getPage(p.index).getWidth() / p.widthPx : pointsPerPx(p);
      page = out.addPage([p.widthPx * k, p.heightPx * k]);
      const img = await out.embedPng(raster);
      page.drawImage(img, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
      textLayer = true;
    } else if (src) {
      [page] = await out.copyPages(src, [p.index]) as [PDFPage];
      out.addPage(page);
      textLayer = !input.hasText?.has(p.index);
    } else {
      throw new Error(`No image for page ${p.index + 1}`);
    }
    if (textLayer) drawTextLayer(page, p, font);
    if (mark && (editedPages.has(p.index) || (adjustments.length && raster))) {
      page.drawText(EDITED_MARKER, { x: 12, y: 8, size: 6, font, color: rgb(0.45, 0.45, 0.45) });
    }
  }

  if (changed) addChangeLogPage(out, font, input.source, changeLog, adjustments, now);

  out.setTitle(changed ? `${input.source.fileName} (edited)` : input.source.fileName);
  out.setProducer(GENERATOR);
  out.setCreator(GENERATOR);
  out.setCreationDate(now);
  out.setModificationDate(now);
  out.setSubject(changed ? `${EDITED_MARKER} Original SHA-256: ${input.source.sha256}` : `Original SHA-256: ${input.source.sha256}`);
  out.setKeywords([GENERATOR, changed ? "edited" : "unedited", ...(adjustments.length ? ["adjusted"] : []), `sha256:${input.source.sha256}`]);
  await out.attach(new TextEncoder().encode(JSON.stringify(provenance, null, 2)), "provenance.json", {
    mimeType: "application/json",
    description: "Original file hash and every change made",
    creationDate: now,
    modificationDate: now,
  });
  return out.save();
}

/** Invisible text at each word's place: what the page says now (with corrections). */
function drawTextLayer(page: PDFPage, p: PageOcr, font: PDFFont) {
  const k = page.getWidth() / p.widthPx;
  const H = page.getHeight();
  const supported = new Set(font.getCharacterSet());
  const lines = new Map(p.lines.map((l) => [l.id, l]));
  for (const w of p.words) {
    const text = [...(w.correctedText ?? w.ocrText)].map((ch) => (supported.has(ch.codePointAt(0)!) ? ch : "?")).join("");
    if (!text.trim()) continue;
    const unit = font.widthOfTextAtSize(text, 1);
    if (!unit) continue;
    const size = Math.max(1, Math.min((w.bbox.width * k) / unit, w.bbox.height * k * 1.4));
    const baseline = baselineOf(lines.get(w.lineId), w);
    page.drawText(text, { x: w.bbox.x * k, y: H - baseline * k, size, font, opacity: 0 });
  }
}

function baselineOf(line: Line | undefined, w: Word): number {
  const a = line?.alignment;
  if (!a || !line) return w.bbox.y + w.bbox.height;
  return a.baselineY + Math.tan((a.skewDeg * Math.PI) / 180) * (w.bbox.x - line.bbox.x);
}

function addChangeLogPage(out: PDFDocument, font: PDFFont, source: Project["source"], log: ChangeLogEntry[], adjustments: string[], now: Date) {
  const supported = new Set(font.getCharacterSet());
  const safe = (s: string) => [...s].map((ch) => (supported.has(ch.codePointAt(0)!) ? ch : "?")).join("");
  const W = 612, H = 792, M = 54;
  let page = out.addPage([W, H]);
  let y = H - M;
  const line = (text: string, size = 10, gap = 4) => {
    if (y < M + size) {
      page = out.addPage([W, H]);
      y = H - M;
    }
    page.drawText(safe(text), { x: M, y, size, font, color: rgb(0.1, 0.1, 0.1), maxWidth: W - 2 * M });
    y -= size + gap;
  };
  line("Change log", 16, 10);
  line(`${EDITED_MARKER}`);
  line(`Original file: ${source.fileName}`);
  line(`Original SHA-256: ${source.sha256}`);
  line(`Exported: ${now.toISOString()} by ${GENERATOR}`);
  for (const a of adjustments) line(`Every page: ${a}`, 10, 8);
  line(`${log.length} change${log.length === 1 ? "" : "s"} to the text${log.length ? ":" : "."}`, 10, 8);
  for (const c of log) line(`Page ${c.pageIndex + 1}: "${c.from}" -> "${c.to}"   (${c.at})`, 9, 3);
}
