import { parsePairs, type WordPairs } from "./pairs";
import type { Dictionary } from "./text";

/**
 * The English word list served by this site (public/dict/en.txt, built from
 * the wordlist-english package and data/terms/ at build time), plus the
 * per-subject term lists (terms.json). Loaded once, on first use.
 */
export interface Lexicon extends Dictionary {
  /** How common a word is: 1 (very common) … 5 (less common), 6 = subject term. */
  rank(word: string): number | undefined;
  /** Words by length, for finding close matches. */
  byLength(length: number): readonly string[];
}

export function parseWordList(text: string): Lexicon {
  const ranks = new Map<string, number>();
  const lengths = new Map<number, string[]>();
  for (const line of text.split("\n")) {
    if (!line) continue;
    const tab = line.indexOf("\t");
    const w = tab < 0 ? line : line.slice(0, tab);
    ranks.set(w, tab < 0 ? 3 : Number(line.slice(tab + 1)) || 3);
    const list = lengths.get(w.length);
    if (list) list.push(w);
    else lengths.set(w.length, [w]);
  }
  return {
    has: (w) => ranks.has(w),
    rank: (w) => ranks.get(w),
    byLength: (n) => lengths.get(n) ?? [],
  };
}

export type SubjectTerms = Record<string, readonly string[]>;

let cached: Promise<Lexicon> | null = null;
let cachedTerms: Promise<SubjectTerms> | null = null;
let cachedPairs: Promise<WordPairs> | null = null;

export function loadDictionary(baseUrl: string = document.baseURI): Promise<Lexicon> {
  cached ??= fetchText(new URL("dict/en.txt", baseUrl))
    .then(parseWordList)
    .catch((err: unknown) => {
      cached = null; // try again next time
      throw err;
    });
  return cached;
}

export function loadSubjectTerms(baseUrl: string = document.baseURI): Promise<SubjectTerms> {
  cachedTerms ??= fetchText(new URL("dict/terms.json", baseUrl))
    .then((t) => JSON.parse(t) as SubjectTerms)
    .catch((err: unknown) => {
      cachedTerms = null;
      throw err;
    });
  return cachedTerms;
}

/** The word-pair table and names (dict/words.txt, pairs.txt, names.txt; about 4 MB, 1 MB compressed). */
export function loadWordPairs(baseUrl: string = document.baseURI): Promise<WordPairs> {
  cachedPairs ??= Promise.all(["words.txt", "pairs.txt", "names.txt"].map((f) => fetchText(new URL(`dict/${f}`, baseUrl))))
    .then(([w, p, n]) => parsePairs(w!, p!, n!))
    .catch((err: unknown) => {
      cachedPairs = null;
      throw err;
    });
  return cachedPairs;
}

async function fetchText(url: URL): Promise<string> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.pathname}: HTTP ${r.status}`);
  return r.text();
}
