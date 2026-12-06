import type { SubjectTerms } from "./dictionary";
import { norm } from "./context";

/**
 * Guesses what a document is about (legal, medical, finance, ...) from how
 * many of each subject's terms it uses. Suggestions then favour that
 * subject's vocabulary: "discharge" fits a medical record, "dissolution" a
 * contract.
 */
export interface SubjectHit {
  subject: string;
  /** Distinct subject terms found in the document. */
  terms: number;
}

export const SUBJECT_LABELS: Record<string, string> = {
  legal: "Legal",
  finance: "Finance",
  business: "Business",
  medical: "Medical",
  insurance: "Insurance",
  realestate: "Real estate",
  technology: "Technology",
  science: "Science",
  education: "Education",
  government: "Government",
};

/** Needs at least this many distinct terms of a subject to call it. */
const MIN_TERMS = 3;

export function detectSubjects(words: Iterable<string>, terms: SubjectTerms, max = 2): SubjectHit[] {
  const seen = new Set<string>();
  for (const w of words) {
    const t = norm(w);
    if (t.length > 2) seen.add(t);
  }
  const hits: SubjectHit[] = [];
  for (const [subject, list] of Object.entries(terms)) {
    let n = 0;
    for (const t of list) if (t.length > 2 && seen.has(t)) n++;
    if (n >= MIN_TERMS) hits.push({ subject, terms: n });
  }
  hits.sort((a, b) => b.terms - a.terms || a.subject.localeCompare(b.subject));
  // A second subject only if it's close to the first (e.g. a medical insurance claim).
  return hits.filter((h, i) => i === 0 || h.terms >= hits[0]!.terms * 0.5).slice(0, max);
}
