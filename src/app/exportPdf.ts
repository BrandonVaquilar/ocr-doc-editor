import type { DocumentOcr } from "../core/types";
import { isEdited } from "../editor/patch";
import type { LibraryDocument } from "../library/tree";
import { OCR_DPI, openPageSource, scaleForDpi } from "../render/pages";

/** Draws a page's edits on a canvas holding that page (the viewer's painter). */
export type Paint = (page: DocumentOcr["pages"][number], canvas: HTMLCanvasElement) => Promise<void>;

/**
 * Prepares and builds the edited PDF for a document: each page with edits
 * (and every image page) is drawn at the resolution OCR read it, with the
 * edits painted on; PDF pages without edits are copied as they are.
 * pdf-lib is loaded only when a PDF is exported.
 */
export async function exportEditedPdf(doc: LibraryDocument, file: Blob, result: DocumentOcr, paint: Paint): Promise<{ bytes: Uint8Array; name: string }> {
  const source = await openPageSource(file, doc.docKind);
  try {
    const rasters = new Map<number, Uint8Array>();
    const hasText = new Set<number>();
    for (const page of result.pages) {
      const edited = page.words.some(isEdited);
      if (doc.docKind === "pdf" && (await source.hasText(page.index))) hasText.add(page.index);
      if (doc.docKind === "pdf" && !edited) continue;
      const canvas = document.createElement("canvas");
      try {
        await source.render(page.index, canvas, scaleForDpi(doc.docKind, OCR_DPI));
        if (edited) await paint(page, canvas);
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
      result,
      rasters,
      hasText,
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
