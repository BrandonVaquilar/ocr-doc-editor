/// <reference lib="webworker" />
import type { DocumentOcr } from "../core/types";
import type { Learned } from "../verify/context";
import { loadDictionary, loadSubjectTerms, loadWordPairs } from "../verify/dictionary";
import { checkerKey, rescore, withUserWords } from "../verify/lexical";
import { smartFor } from "../verify/smart";

/**
 * Re-scores whole documents (word checks + context suggestions) off the main
 * thread. Loads the word list itself, once. Gives the same result as
 * `rescore` on the main thread.
 */
export interface VerifyRequest {
  id: number;
  baseUrl: string;
  result: DocumentOcr;
  userWords: string[];
  learned: Learned;
}
export type VerifyResponse = { id: number; result: DocumentOcr } | { id: number; error: string };

self.onmessage = async (e: MessageEvent<VerifyRequest>) => {
  const { id, baseUrl, result, userWords, learned } = e.data;
  try {
    const [lexicon, terms, pairs] = await Promise.all([loadDictionary(baseUrl), loadSubjectTerms(baseUrl).catch(() => null), loadWordPairs(baseUrl).catch(() => null)]);
    const words = new Set(userWords);
    const out = rescore(result, withUserWords(lexicon, words), checkerKey(words), smartFor({ lexicon, learned, userWords: words, terms, pairs }));
    (self as unknown as Worker).postMessage({ id, result: out } satisfies VerifyResponse);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) } satisfies VerifyResponse);
  }
};
