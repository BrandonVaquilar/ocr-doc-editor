import { describe, expect, it } from "vitest";
import { ocrAssetOptions } from "./assets";

describe("ocrAssetOptions", () => {
  it("loads every OCR file from the app's own origin", () => {
    const opts = ocrAssetOptions("https://example.github.io/ocr-doc-editor/");
    for (const url of [opts.workerPath, opts.corePath, opts.langPath]) {
      expect(new URL(url).origin).toBe("https://example.github.io");
      expect(url).toContain("/ocr-doc-editor/ocr/");
    }
    expect(opts.workerBlobURL).toBe(false);
  });
});
