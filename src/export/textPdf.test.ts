import { describe, expect, it } from "vitest";
import { buildTextPdf } from "./textPdf";

async function textOf(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes, standardFontDataUrl: "node_modules/pdfjs-dist/standard_fonts/" }).promise;
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) pages.push((await (await doc.getPage(n)).getTextContent()).items.map((it) => ("str" in it ? it.str : "")).join(" "));
  return { pages, info: (await doc.getMetadata()).info as Record<string, string> };
}

describe("buildTextPdf", () => {
  it("lays out headings and paragraphs as real, searchable text", async () => {
    const bytes = await buildTextPdf(
      [
        { kind: "heading", runs: [{ text: "Lease Agreement" }] },
        { kind: "paragraph", runs: [{ text: "The tenant pays the rent on the " }, { text: "first", bold: true }, { text: " day. Café ﬁne ☃." }] },
      ],
      { title: "Lease", source: "lease.pdf", now: new Date("2026-12-06T10:00:00Z") },
    );
    const { pages, info } = await textOf(bytes);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain("Lease Agreement");
    expect(pages[0]!.replace(/\s+/g, " ")).toContain("The tenant pays the rent on the first day. Café fine ?.");
    expect(info.Title).toBe("Lease");
    expect(info.Subject).toContain("lease.pdf");
  });

  it("wraps long paragraphs and adds pages", async () => {
    const long = Array.from({ length: 1200 }, (_, i) => `word${i}`).join(" ");
    const { pages } = await textOf(await buildTextPdf([{ kind: "paragraph", runs: [{ text: long }] }], { title: "t", source: "s" }));
    expect(pages.length).toBeGreaterThan(2);
    const all = pages.join(" ").replace(/\s+/g, " ");
    expect(all).toContain("word0 word1");
    expect(all).toContain("word1199");
  });
});
