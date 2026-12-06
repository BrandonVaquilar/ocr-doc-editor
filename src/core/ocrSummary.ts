import { bucketFor } from "./confidence";
import type { DocumentOcr, OcrSummary } from "./types";

export function summarizeOcr(result: DocumentOcr): OcrSummary {
  const words = result.pages.flatMap((p) => p.words);
  const total = words.reduce((n, w) => n + w.scores.final, 0);
  return {
    pages: result.pages.length,
    words: words.length,
    toReview: words.filter((w) => bucketFor(w.scores.final) !== "high").length,
    meanConfidence: words.length ? total / words.length : 0,
  };
}
