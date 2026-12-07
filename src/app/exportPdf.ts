import type { DocumentOcr, PageLook } from "../core/types";
import { adjustmentsOf } from "../core/provenance";
import { isEdited } from "../editor/patch";
import { straightenPage } from "../layout/straighten";
import type { LibraryDocument } from "../library/tree";
import { OCR_DPI, openPageSource, scaleForDpi, withRotations } from "../render/pages";

/** Draws a page's edits and look on a canvas holding that page (the viewer's painter). */
export type Paint = (page: DocumentOcr["pages"][number], canvas: HTMLCanvasElement, look: PageLook) => Promise<void>;


/**
 * Prepares and builds the edited PDF for a document: each page with edits
 * (every page, when the page look is changed, and every image page) is drawn
 * at the resolution OCR read it, with the edits and look painted on; other PDF
 * pages are copied as they are.
 * pdf-lib is loaded only when a PDF is exported.
 */
export async function exportEditedPdf(doc: LibraryDocument, file: Blob, result: DocumentOcr, paint: Paint): Promise<{ bytes: Uint8Array; name: string }> {
  // Pages read turned (scanned sideways or upside down) are drawn upright.
  const source = withRotations(
    await openPageSource(file, doc.docKind),
    (i) => result.pages.find((p) => p.index === i)?.rotation ?? 0,
    (i) => !!result.pages.find((p) => p.index === i)?.mirrored,
  );
  try {
    const rasters = new Map<number, Uint8Array>();
    const hasText = new Set<number>();
    const look = { ...result.look };
    const adjustments = adjustmentsOf(look);
    for (const page of result.pages) {
      const edited = page.words.some(isEdited);
      if (doc.docKind === "pdf" && (await source.hasText(page.index))) hasText.add(page.index);
      // Unchanged PDF pages are copied as they are; anything changed (or turned upright) is drawn.
      if (doc.docKind === "pdf" && !edited && !adjustments.length && !page.rotation && !page.mirrored) continue;
      const canvas = document.createElement("canvas");
      try {
        await source.render(page.index, canvas, scaleForDpi(doc.docKind, OCR_DPI));
        if (edited || adjustments.length) await paint(page, canvas, look);
        rasters.set(page.index, await pngOf(canvas));
      } finally {
        canvas.width = canvas.height = 0; // free the page's memory now, not at garbage collection
      }
    }
    const { buildEditedPdf, exportFileName } = await import("../export/pdf");
    const bytes = await buildEditedPdf({
      source: { fileName: doc.name, mimeType: doc.mimeType, sha256: doc.sha256 },
      kind: doc.docKind === "pdf" ? "pdf" : "image",
      original: doc.docKind === "pdf" ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array(),
      // Straightened pages: the text layer follows the words to where they were drawn.
      result: look.straighten ? { ...result, pages: result.pages.map((p) => straightenPage(p)) } : result,
      rasters,
      hasText,
      adjustments,
    });
    return { bytes, name: exportFileName(doc.name) };
  } finally {
    source.close();
  }
}

function pngOf(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error("Couldn't draw the page"))), "image/png"),
  );
}
