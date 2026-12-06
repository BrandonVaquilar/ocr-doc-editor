import type { DocumentOcr, Line, Word } from "../core/types";
import { buildContext, type Learned } from "./context";
import type { Lexicon, SubjectTerms } from "./dictionary";
import type { WordPairs } from "./pairs";
import type { SmartContext } from "./suggest";
import { detectSubjects } from "./subjects";

/** Everything the context checks need, gathered once per document. */
export interface SmartInputs {
  lexicon: Lexicon;
  learned: Learned;
  userWords: ReadonlySet<string>;
  terms: SubjectTerms | null;
  /** The word-pair table; suggestions rank without it if it couldn't be loaded. */
  pairs?: WordPairs | null;
}

type Pages = readonly { lines: readonly Line[]; words: readonly Word[] }[];

/** The document's subjects, from the words read with confidence or fixed. */
export function subjectsOf(pages: Pages, terms: SubjectTerms | null): string[] {
  if (!terms) return [];
  const words = pages.flatMap((p) => p.words.map((w) => w.correctedText ?? w.ocrText));
  return detectSubjects(words, terms).map((h) => h.subject);
}

export function smartContext(pages: Pages, inputs: SmartInputs): { ctx: SmartContext; subjects: string[] } {
  const subjects = subjectsOf(pages, inputs.terms);
  const subjectTerms = new Set(subjects.flatMap((s) => inputs.terms?.[s] ?? []));
  return {
    ctx: { lexicon: inputs.lexicon, model: buildContext(pages, inputs.learned), subjectTerms, userWords: inputs.userWords, ...(inputs.pairs ? { background: inputs.pairs } : {}) },
    subjects,
  };
}

/** For `rescore`: builds the context and records the subjects on the result. */
export function smartFor(inputs: SmartInputs) {
  return (result: DocumentOcr) => {
    const { ctx, subjects } = smartContext(result.pages, inputs);
    result.subjects = subjects; // rescore copies the result first
    return ctx;
  };
}
