import { bucketFor } from "./confidence";
import type { DocumentOcr, OcrSummary } from "./types";

export function summarizeOcr(result: DocumentOcr): OcrSummary {
  const words = result.pages.flatMap((p) => p.words);
  const total = words.reduce((n, w) => n + w.scores.final, 0);
  return {
    pages: result.pages.length,
    words: words.length,
    toReview: words.filter((w) => w.review === "pending" && bucketFor(w.scores.final) !== "high").length,
    meanConfidence: words.length ? total / words.length : 0,
    ...(result.subjects?.length ? { subjects: result.subjects } : {}),
    graphics: result.pages.reduce((n, p) => n + (p.preserved ?? []).filter((r) => r.kind !== "rule").length, 0),
  };
}
