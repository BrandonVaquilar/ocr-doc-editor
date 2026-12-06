import { describe, expect, it } from "vitest";
import { clampScale, MAX_CANVAS_AREA, MAX_CANVAS_SIDE, scaleForDpi } from "./pages";
import { pdfAssetUrls } from "./pdfAssets";

describe("scaleForDpi", () => {
  it("converts PDF points to the requested DPI and keeps images 1:1", () => {
    expect(scaleForDpi("pdf", 300)).toBeCloseTo(300 / 72);
    expect(scaleForDpi("image", 300)).toBe(1);
  });
});

describe("clampScale", () => {
  it("keeps normal pages at the requested scale", () => {
    expect(clampScale({ width: 612, height: 792 }, 300 / 72)).toBeCloseTo(300 / 72);
  });
  it("caps huge pages to the browser's canvas limits", () => {
    const poster = { width: 2592, height: 3456 }; // a 36x48 inch PDF page in points
    const s = clampScale(poster, 300 / 72);
    expect(poster.height * s).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
    expect(poster.width * s * poster.height * s).toBeLessThanOrEqual(MAX_CANVAS_AREA + 1);
  });
});

describe("pdfAssetUrls", () => {
  it("loads every pdf.js file from the app's own origin", () => {
    const urls = pdfAssetUrls("https://example.github.io/ocr-doc-editor/");
    for (const u of Object.values(urls)) expect(u.startsWith("https://example.github.io/ocr-doc-editor/pdfjs/")).toBe(true);
  });
});
