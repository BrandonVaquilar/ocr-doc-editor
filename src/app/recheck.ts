import { walkDocuments } from "../library/tree";
import type { Lexicon, SubjectTerms } from "../verify/dictionary";
import type { WordPairs } from "../verify/pairs";
import { checkerKey, rescoreDocument, reviewStamp, withUserWords, type Checker } from "../verify/lexical";
import type { DocumentOcr } from "../core/types";
import type { Learned } from "../verify/context";
import { smartFor } from "../verify/smart";
import type { Store } from "./store";

/**
 * Keeps every document's word scores in line with the current checks: when
 * the check method or the user's dictionary changes, results are re-scored
 * (with context suggestions) in the background. No OCR runs.
 */
export interface WordData {
  lexicon: Lexicon;
  /** Subject term lists; null if they couldn't be loaded (subjects are then not detected). */
  terms: SubjectTerms | null;
  /** The word-pair table; null or absent if it couldn't be loaded (lines are then chosen without it). */
  pairs?: WordPairs | null;
}

/** Re-scores off the main thread (the verify worker); without it, re-scoring runs here. */
export type OffThread = (result: DocumentOcr, userWords: ReadonlySet<string>, learned: Learned) => Promise<DocumentOcr>;

export function startRecheck(store: Store, loadBase: () => Promise<WordData>, offThread?: OffThread) {
  let base: WordData | null = null;
  let running = false;
  let again = false;

  const current = (): Checker | null => {
    if (!base) return null;
    const { userWords, learned } = store.get();
    return {
      dict: withUserWords(base.lexicon, userWords),
      key: checkerKey(userWords),
      smart: smartFor({ lexicon: base.lexicon, learned, userWords, terms: base.terms, pairs: base.pairs ?? null }),
      offThread: offThread && ((r) => offThread(r, userWords, learned)),
      ...(base.pairs ? { pairs: base.pairs } : {}),
    };
  };

  async function run() {
    if (running) return void (again = true);
    running = true;
    try {
      base ??= await loadBase();
      do {
        again = false;
        for (const doc of [...walkDocuments(store.get().library)]) {
          if (doc.status !== "ready") continue;
          const c = current()!;
          const before = await store.loadOcr(doc.id);
          if (!before || before.verify === c.key) continue;
          const next = await rescoreDocument(before, c);
          // If the user fixed a word meanwhile, go round again instead of overwriting the fix.
          await store.updateOcr(doc.id, (r) => (reviewStamp(r) === reviewStamp(before) ? { ...next, look: r.look, text: r.text } : ((again = true), null)));
        }
      } while (again);
    } catch (err) {
      console.warn("Re-checking words failed; scores stay as they are", err);
    } finally {
      running = false;
    }
  }

  return {
    /** Re-checks documents whose scores are out of date. */
    run,
    /** The checks in effect, once the word list has loaded. */
    checker: current,
    async ready() {
      base ??= await loadBase();
      return current();
    },
  };
}
