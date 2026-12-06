import type { ConfidenceBucket, Probability, Word } from "./types";

/**
 * Lower bounds for each bucket. Placeholder values: they will be calibrated
 * against the fixture set in Phase 6 (see docs/ROADMAP.md).
 */
export const DEFAULT_THRESHOLDS = {
  high: 0.9,
  mediumHigh: 0.75,
  medium: 0.5,
} as const;

export type Thresholds = typeof DEFAULT_THRESHOLDS;

export function bucketFor(score: Probability, t: Thresholds = DEFAULT_THRESHOLDS): ConfidenceBucket {
  if (!Number.isFinite(score)) return "low";
  if (score >= t.high) return "high";
  if (score >= t.mediumHigh) return "medium-high";
  if (score >= t.medium) return "medium";
  return "low";
}

const REVIEW_ORDER: Record<ConfidenceBucket, number> = {
  low: 0,
  medium: 1,
  "medium-high": 2,
  high: 3,
};

/**
 * Words the user must review: everything below "high" that is still pending,
 * lowest score first so the riskiest words come up first.
 */
export function reviewQueue<W extends Word>(words: readonly W[], t: Thresholds = DEFAULT_THRESHOLDS): W[] {
  return words
    .filter((w) => w.review === "pending" && bucketFor(w.scores.final, t) !== "high")
    .sort(
      (a, b) =>
        REVIEW_ORDER[bucketFor(a.scores.final, t)] - REVIEW_ORDER[bucketFor(b.scores.final, t)] ||
        a.scores.final - b.scores.final,
    );
}
