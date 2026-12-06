/**
 * Which reading of a line reads most like English, from how often words
 * follow each other in everyday sentences (the word-pair table, built from
 * Tatoeba by scripts/build-pairs.mjs). When the OCR and the handwriting model
 * read a line differently, "Pay the phone bill" beats "Pay the phone bit" and
 * "Pag tho phono bill", because people write "phone bill".
 *
 * The score of a reading is the sum, over its words, of
 *   log P(word | previous word)
 * with "stupid backoff" to the word's own frequency when the pair was never
 * seen, plus a little for each letter read. Every word costs (so "hair cut"
 * doesn't beat "haircut"), every letter earns (so a reading that stops early,
 * "Charge my", doesn't beat "Charge my phone"). Words the table has never seen
 * get a floor that is lower the longer they are, so letter salad loses to real
 * words. On made-up note lines (pairs.cases.ts) it picks the true reading 36
 * times in 40; the misses are real words read as other real words ("form" /
 * "farm"), which stay underlined for the user to check. A person's
 * name counts as a word the table knows, and is preferred with a capital
 * ("Call Helen", not "Call helen") — "Helen's" is looked up as "helen".
 */
export interface WordPairs {
  count(word: string): number;
  pair(a: string, b: string): number;
  isName(word: string): boolean;
  /** Total words counted. */
  total: number;
}

/** Start of a sentence (or a line), as the table writes it. */
const START = "<s>";
const BACKOFF = 0.4;
/** Log-probability per letter of a word the table never saw. */
const UNSEEN_PER_LETTER = Math.log(1e-3);
const UNSEEN_BASE = Math.log(1e-7);
/** A name not in the table counts as a rare word. */
const NAME_COUNT = 5;
const NAME_CASE = 0.4;
/** What each letter read earns; see above. */
const LETTER_CREDIT = 1.5;

/** Parses the three files: "word<TAB>count", "a b<TAB>count", one name per line. */
export function parsePairs(words: string, pairs: string, names: string): WordPairs {
  const counts = new Map<string, number>();
  let total = 0;
  for (const line of words.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const c = Number(line.slice(tab + 1)) || 0;
    counts.set(line.slice(0, tab), c);
    total += c;
  }
  const pairCounts = new Map<string, number>();
  for (const line of pairs.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab > 0) pairCounts.set(line.slice(0, tab), Number(line.slice(tab + 1)) || 0);
  }
  const nameSet = new Set(names.split("\n").filter(Boolean));
  return {
    count: (w) => counts.get(w) ?? 0,
    pair: (a, b) => pairCounts.get(`${a} ${b}`) ?? 0,
    isName: (w) => nameSet.has(w),
    total: Math.max(1, total),
  };
}

/** The words of a line as the table spells them: lower case, possessive "'s" dropped, punctuation off. */
export function pairTokens(text: string): { key: string; raw: string }[] {
  const out: { key: string; raw: string }[] = [];
  for (const raw of text.split(/\s+/)) {
    const core = raw.replace(/[’‘]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!core) continue;
    out.push({ key: core.toLowerCase().replace(/'s$/, ""), raw: core });
  }
  return out;
}

const lettersOf = (w: string) => w.replace(/[^\p{L}]/gu, "").length;

/** log P(w | prev), with backoff to the word's frequency, and a floor for words never seen. */
function wordScore(m: WordPairs, prev: string, w: string): number {
  let c = m.count(w);
  if (!c && m.isName(w)) c = NAME_COUNT;
  if (!c) return /\p{L}/u.test(w) ? UNSEEN_BASE + UNSEEN_PER_LETTER * lettersOf(w) : Math.log(1e-4); // a number reads as a number
  const p = m.pair(prev, w);
  const prevCount = prev === START ? 0 : m.count(prev);
  if (p && (prevCount || prev === START)) return Math.log(prev === START ? p / m.total : p / prevCount);
  return Math.log(BACKOFF * (c / m.total));
}

/**
 * How much a reading of a line reads like English (higher is better). Only
 * comparable between readings of the same line. `isWord` says which words are dictionary words, so a name that is also a
 * word ("Bill", "Mark") isn't pushed to a capital.
 */
export function lineScore(text: string, m: WordPairs, isWord: (w: string) => boolean = () => false): number {
  const toks = pairTokens(text);
  if (!toks.length) return -Infinity;
  let sum = 0;
  let prev = START;
  for (const t of toks) {
    sum += wordScore(m, prev, t.key);
    if (m.isName(t.key) && !isWord(t.key)) sum += /^\p{Lu}/u.test(t.raw) ? NAME_CASE : -NAME_CASE;
    sum += LETTER_CREDIT * lettersOf(t.key);
    prev = t.key;
  }
  return sum;
}

/** The readings in order, the one that reads most like English first. */
export function rankReadings(readings: readonly string[], m: WordPairs, isWord?: (w: string) => boolean): { text: string; score: number }[] {
  return readings.map((text) => ({ text, score: lineScore(text, m, isWord) })).sort((a, b) => b.score - a.score);
}
