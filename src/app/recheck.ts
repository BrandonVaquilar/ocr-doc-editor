import { walkDocuments } from "../library/tree";
import { checkerKey, rescore, withUserWords, type Checker, type Dictionary } from "../verify/lexical";
import type { Store } from "./store";

/**
 * Keeps every document's word scores in line with the current checks: when
 * the check method or the user's dictionary changes, results are re-scored
 * in the background. No OCR runs; this takes milliseconds per document.
 */
export function startRecheck(store: Store, loadBase: () => Promise<Dictionary>) {
  let base: Dictionary | null = null;
  let running = false;
  let again = false;

  const current = (): Checker | null =>
    base && { dict: withUserWords(base, store.get().userWords), key: checkerKey(store.get().userWords) };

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
          await store.updateOcr(doc.id, (r) => (r.verify === c.key ? null : rescore(r, c.dict, c.key)));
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
