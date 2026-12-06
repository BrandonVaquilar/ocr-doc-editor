import { walkDocuments } from "../library/tree";
import type { Lexicon, SubjectTerms } from "../verify/dictionary";
import { checkerKey, rescore, withUserWords, type Checker } from "../verify/lexical";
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
}

export function startRecheck(store: Store, loadBase: () => Promise<WordData>) {
  let base: WordData | null = null;
  let running = false;
  let again = false;

  const current = (): Checker | null => {
    if (!base) return null;
    const { userWords, learned } = store.get();
    return {
      dict: withUserWords(base.lexicon, userWords),
      key: checkerKey(userWords),
      smart: smartFor({ lexicon: base.lexicon, learned, userWords, terms: base.terms }),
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
          await store.updateOcr(doc.id, (r) => (r.verify === c.key ? null : rescore(r, c.dict, c.key, c.smart)));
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
