import { channelCost, type LearnedConfusions } from "./channel";
import type { ContextModel } from "./context";
import { norm } from "./context";
import type { Lexicon } from "./dictionary";
import type { WordPairs } from "./pairs";
import { core } from "./text";

/**
 * Correction suggestions that use context, the way a language model would,
 * but small and local: each candidate word is scored by
 *   how likely OCR misread it as what it saw (common and learned confusions)
 * + how well it fits here (words around it in this document and in the
 *   user's past fixes, the document's subject, how common the word is).
 */
export interface SmartContext {
  lexicon: Lexicon;
  model: ContextModel;
  /** Terms of the document's detected subjects; favoured. */
  subjectTerms: ReadonlySet<string>;
  userWords: ReadonlySet<string>;
  /** How often words follow each other in everyday English (the word-pair table); optional. */
  background?: WordPairs;
}

export interface Suggestion {
  text: string;
  score: number;
}

const RANK_PRIOR = [0, 1, 0.5, 0.2, 0.12, 0.06, 0.1];
const CHANNEL_WEIGHT = 2.5;
const MAX_COST = 2;
/** Weight of everyday English pairs, next to this document's own (6 per pair seen here). */
const BACKGROUND_WEIGHT = 4;

function prior(w: string, ctx: SmartContext): number {
  const rank = ctx.lexicon.rank(w);
  let p = rank ? RANK_PRIOR[rank]! : ctx.userWords.has(w) ? 0.3 : 0.02;
  if (ctx.subjectTerms.has(w)) p *= 4;
  return p;
}

/** How well `w` fits between `prev` and `next` (log scale). */
export function fit(w: string, prev: string | undefined, next: string | undefined, seen: string, ctx: SmartContext, self = 0): number {
  const m = ctx.model;
  // `self` removes this very occurrence from the counts, so a word can't vouch for itself.
  const pairs = Math.max(0, (prev ? m.pair(prev, w) : 0) - (prev ? self : 0)) + Math.max(0, (next ? m.pair(w, next) : 0) - (next ? self : 0));
  return Math.log(prior(w, ctx) + 2 * Math.max(0, m.count(w) - self) + 6 * pairs + BACKGROUND_WEIGHT * background(w, prev, next, ctx.background) + 10 * m.fixed(seen, w));
}

/**
 * How often `w` follows `prev` and `next` follows `w` in everyday English, as
 * shares (0…1 each): "phone bill" makes "bill" the likelier fix after "phone".
 */
function background(w: string, prev: string | undefined, next: string | undefined, bg: WordPairs | undefined): number {
  if (!bg) return 0;
  const share = (a: string, b: string) => {
    const n = bg.count(a);
    return n ? bg.pair(a, b) / n : 0;
  };
  return (prev ? share(prev, w) : 0) + (next ? share(w, next) : 0);
}

/** Which letters a word uses, as bits (a–z, plus one bit for anything else). */
function letterMask(w: string): number {
  let m = 0;
  for (let i = 0; i < w.length; i++) {
    const c = w.charCodeAt(i) - 97;
    m |= c >= 0 && c < 26 ? 1 << c : 1 << 26;
  }
  return m;
}
function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
/** Letter masks per word length, computed once per word list. */
const maskCache = new WeakMap<Lexicon, Map<number, Uint32Array>>();
function masksFor(lexicon: Lexicon, len: number): Uint32Array {
  let byLen = maskCache.get(lexicon);
  if (!byLen) maskCache.set(lexicon, (byLen = new Map()));
  let masks = byLen.get(len);
  if (!masks) {
    const words = lexicon.byLength(len);
    masks = new Uint32Array(words.length);
    words.forEach((w, i) => (masks![i] = letterMask(w)));
    byLen.set(len, masks);
  }
  return masks;
}
/** A misreading changes at most a few letters, so the letter sets can't differ by much. */
const MAX_MASK_DIFF = 4;
/** …nor the letter counts: two substitutions, or one "rn"-for-"m" plus a little. */
const MAX_COUNT_GAP = 4;
const counts = new Int16Array(27);
function countGap(a: string, b: string): number {
  counts.fill(0);
  for (let i = 0; i < a.length; i++) {
    const c = a.charCodeAt(i) - 97;
    counts[c >= 0 && c < 26 ? c : 26]!++;
  }
  for (let i = 0; i < b.length; i++) {
    const c = b.charCodeAt(i) - 97;
    counts[c >= 0 && c < 26 ? c : 26]!--;
  }
  let gap = 0;
  for (let i = 0; i < 27; i++) gap += Math.abs(counts[i]!);
  return gap;
}

/**
 * Writes `word` with the casing and surrounding punctuation of `like`. A
 * capital that OCR may have invented ("Lhe" for "the") is kept only where a
 * sentence starts.
 */
export function shapeLike(word: string, like: string, sentenceStart = true): string {
  const c = core(like);
  const at = like.indexOf(c);
  const [before, after] = at < 0 ? ["", ""] : [like.slice(0, at), like.slice(at + c.length)];
  const letters = c.replace(/[^\p{L}]/gu, "");
  let w = word;
  if (letters.length > 1 && letters === letters.toUpperCase()) w = word.toUpperCase();
  else if (/^\p{Lu}/u.test(c) && (sentenceStart || c[0]!.toLowerCase() === word[0])) w = word[0]!.toUpperCase() + word.slice(1);
  return before + w + after;
}

export interface SuggestResult {
  suggestions: Suggestion[];
  /** Score of what OCR read, if it is a known word (to spot real words that don't fit). */
  seenScore: number | null;
}

/** `selfCounted`: this occurrence was part of the context model (it was read confidently). */
export function suggest(seen: string, prev: string | undefined, next: string | undefined, ctx: SmartContext, limit = 3, selfCounted = false): SuggestResult {
  const s = norm(seen);
  const p = prev && norm(prev), n = next && norm(next);
  if (/\d/.test(s)) return { suggestions: numberFixes(seen, ctx.model.learned.confusions, limit), seenScore: null };
  if (s.length < 2) return { suggestions: [], seenScore: null };
  const sentenceStart = !prev || /[.!?:]["”’)]?$/.test(prev);
  const known = ctx.lexicon.has(s) || ctx.userWords.has(s);
  const seenScore = known ? fit(s, p, n, s, ctx, selfCounted ? 1 : 0) : null;

  const sm = letterMask(s);
  const candidates = new Set<string>();
  for (const w of ctx.userWords) if (popcount(letterMask(w) ^ sm) <= MAX_MASK_DIFF) candidates.add(w);
  for (let len = Math.max(1, s.length - 2); len <= s.length + 2; len++) {
    const words = ctx.lexicon.byLength(len);
    const masks = masksFor(ctx.lexicon, len);
    for (let i = 0; i < words.length; i++) if (popcount(masks[i]! ^ sm) <= MAX_MASK_DIFF) candidates.add(words[i]!);
  }
  const scored: Suggestion[] = [];
  for (const c of candidates) {
    if (c === s || countGap(c, s) > MAX_COUNT_GAP) continue;
    const cost = channelCost(c, s, ctx.model.learned.confusions, MAX_COST);
    if (cost === Infinity) continue;
    scored.push({ text: c, score: -CHANNEL_WEIGHT * cost + fit(c, p, n, s, ctx) });
  }
  scored.sort((a, b) => b.score - a.score || a.text.localeCompare(b.text));
  return { suggestions: scored.slice(0, limit).map((x) => ({ text: shapeLike(x.text, seen, sentenceStart), score: x.score })), seenScore };
}

/** Letters OCR puts where digits belong, and digits it mixes up, with the digit meant. */
const DIGIT_FOR: Record<string, string[]> = {
  o: ["0"], a: ["0"], d: ["0"], q: ["9"], g: ["9"], l: ["1"], i: ["1"], t: ["1", "7"], z: ["2"], s: ["5"], b: ["6", "8"], e: ["8"],
  "0": ["8", "6"], "8": ["0", "3", "6"], "3": ["8"], "1": ["7"], "7": ["1"], "6": ["8", "5"], "5": ["6"], "9": ["8"],
};

/**
 * For numbers, dates, amounts and codes: one-letter changes from the usual
 * OCR mix-ups that make the token valid ("2026-09-82" → "2026-09-02",
 * "REF-251a7" → "REF-25107").
 */
export function numberFixes(seen: string, learned: LearnedConfusions = {}, limit = 3): Suggestion[] {
  const c = core(seen);
  const at = seen.indexOf(c);
  if (at < 0) return [];
  const out: Suggestion[] = [];
  for (let i = 0; i < c.length; i++) {
    const ch = c[i]!.toLowerCase();
    const neighbours = (c[i - 1] ?? "") + (c[i + 1] ?? "");
    // Letters only count when they sit among digits (not in the "REF" of "REF-25107").
    if (/\p{L}/u.test(ch) && !/\d/.test(neighbours)) continue;
    for (const d of DIGIT_FOR[ch] ?? []) {
      const candidate = c.slice(0, i) + d + c.slice(i + 1);
      if (!validNumberLike(candidate)) continue;
      const learnedBonus = learned[`${d}>${ch}`] ?? 0;
      out.push({ text: seen.slice(0, at) + candidate + seen.slice(at + c.length), score: -1 + learnedBonus - (/\d/.test(ch) ? 0.5 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Same rules as the checks: a real date, a well-formed amount/number, or a letters-then-digits code. */
function validNumberLike(t: string): boolean {
  const date = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/) ?? t.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  if (date) {
    const [a, b, c] = date.slice(1).map(Number) as [number, number, number];
    const [y, m, d] = t.includes("-") ? [a, b, c] : [c, a, b];
    const ok = (mm: number, dd: number) => mm >= 1 && mm <= 12 && dd >= 1 && dd <= new Date(Date.UTC(y, mm, 0)).getUTCDate();
    return ok(m, d) || (!t.includes("-") && ok(d, m));
  }
  if (/^[$€£]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?%?$/.test(t)) return true;
  return /^\p{L}+[-/#]?\d+([-/]\d+)*$/u.test(t);
}
