import type { Dictionary } from "./lexical";

/**
 * The English word list served by this site (public/dict/en.txt, copied from
 * the wordlist-english package at build time). Loaded once, on first use.
 */
let cached: Promise<Dictionary> | null = null;

export function parseWordList(text: string): Dictionary {
  return new Set(text.split("\n").filter(Boolean));
}

export function loadDictionary(baseUrl: string = document.baseURI): Promise<Dictionary> {
  cached ??= fetch(new URL("dict/en.txt", baseUrl))
    .then((r) => {
      if (!r.ok) throw new Error(`Word list: HTTP ${r.status}`);
      return r.text();
    })
    .then(parseWordList)
    .catch((err: unknown) => {
      cached = null; // try again next time
      throw err;
    });
  return cached;
}
