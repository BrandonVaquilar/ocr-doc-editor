import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildDocx, docxFileName } from "./docx";

describe("buildDocx", () => {
  const blocks = [
    { kind: "heading" as const, align: "center" as const, runs: [{ text: "Lease <Agreement> & Terms" }] },
    { kind: "paragraph" as const, runs: [{ text: "The " }, { text: "tenant", bold: true }, { text: " pays " }, { text: "monthly", italic: true }, { text: ".  Twice\u0007 spaced." }] },
  ];
  const files = unzipSync(buildDocx(blocks, { title: "Lease", createdAt: new Date("2026-12-06T10:00:00Z") }));

  it("has the parts Word and Google Docs need", () => {
    expect(Object.keys(files).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "docProps/core.xml", "word/_rels/document.xml.rels", "word/document.xml", "word/styles.xml"]);
    expect(strFromU8(files["docProps/core.xml"]!)).toContain("<dc:title>Lease</dc:title>");
  });

  it("writes headings, paragraphs, bold, italic and centring, with the text escaped", () => {
    const doc = strFromU8(files["word/document.xml"]!);
    const paragraphs = doc.match(/<w:p>.*?<\/w:p>/g)!;
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toContain('<w:pStyle w:val="Heading1"/><w:jc w:val="center"/>');
    expect(paragraphs[0]).toContain("Lease &lt;Agreement&gt; &amp; Terms");
    expect(paragraphs[1]).toContain('<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">tenant</w:t></w:r>');
    expect(paragraphs[1]).toContain('<w:rPr><w:i/></w:rPr><w:t xml:space="preserve">monthly</w:t>');
    expect(paragraphs[1]).toContain(".  Twice spaced."); // control character dropped, spaces kept
  });

  it("names the file after the original", () => {
    expect(docxFileName("Scans/lease scan.pdf".split("/").pop()!)).toBe("lease scan.docx");
  });
});
