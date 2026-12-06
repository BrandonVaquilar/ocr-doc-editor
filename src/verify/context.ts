import { bucketFor } from "../core/confidence";
import type { Line, Word } from "../core/types";
import { diffChunks } from "./channel";
import { core } from "./text";

/**
 * A small language model that learns from the user's own documents: which
 * words appear, and which words follow which. It's built from words the
 * engine read confidently and from the user's fixes, so it picks up names,
 * terms and phrasing specific to their documents. Runs locally; nothing
 * leaves the browser.
 */
export interface Learned {
  /** "truth>seen" letter confusions from the user's fixes, with counts. */
  confusions: Record<string, number>;
  /** "a b" word pairs from fixed text, with counts. */
  bigrams: Record<string, number>;
  /** "seen>truth" whole-word fixes, with counts. */
  fixes: Record<string, number>;
}

export const emptyLearned = (): Learned => ({ confusions: {}, bigrams: {}, fixes: {} });

/** Keeps the learned model small: at most this many entries per table (the most frequent). */
const MAX_ENTRIES = 5000;

export const norm = (text: string) => core(text).toLowerCase();

/** Learns from one fix: the letters OCR confused, the word fix, and the words around it. */
export function learnFix(learned: Learned, fix: { seen: string; fixed: string; prev?: string; next?: string }): Learned {
  const seen = norm(fix.seen), fixed = norm(fix.fixed);
  if (!fixed || seen === fixed) return learned;
  const out: Learned = { confusions: { ...learned.confusions }, bigrams: { ...learned.bigrams }, fixes: { ...learned.fixes } };
  for (const c of diffChunks(fixed, seen)) out.confusions[c] = (out.confusions[c] ?? 0) + 1;
  out.fixes[`${seen}>${fixed}`] = (out.fixes[`${seen}>${fixed}`] ?? 0) + 1;
  const prev = fix.prev && norm(fix.prev), next = fix.next && norm(fix.next);
  if (prev) out.bigrams[`${prev} ${fixed}`] = (out.bigrams[`${prev} ${fixed}`] ?? 0) + 1;
  if (next) out.bigrams[`${fixed} ${next}`] = (out.bigrams[`${fixed} ${next}`] ?? 0) + 1;
  return { confusions: trim(out.confusions), bigrams: trim(out.bigrams), fixes: trim(out.fixes) };
}

/** Adds two learned models (e.g. from a backup or a shared file), kept to the same size limit. */
export function mergeLearned(a: Learned, b: Learned): Learned {
  const add = (x: Record<string, number>, y: Record<string, number>) => {
    const out = { ...x };
    for (const [k, v] of Object.entries(y)) out[k] = (out[k] ?? 0) + v;
    return trim(out);
  };
  return { confusions: add(a.confusions, b.confusions), bigrams: add(a.bigrams, b.bigrams), fixes: add(a.fixes, b.fixes) };
}

function trim(table: Record<string, number>): Record<string, number> {
  const entries = Object.entries(table);
  if (entries.length <= MAX_ENTRIES) return table;
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, MAX_ENTRIES));
}

export interface ContextModel {
  /** Times the word was seen (confident or fixed) in this document. */
  count(word: string): number;
  /** Times `a` was directly followed by `b`, in this document and in the user's fixes. */
  pair(a: string, b: string): number;
  /** Times the user fixed `seen` to `fixed`. */
  fixed(seen: string, fixed: string): number;
  learned: Learned;
}

/** Text the user can trust: corrected or confirmed words, and words read with high confidence. */
const trusted = (w: Word) => w.review !== "pending" || bucketFor(w.scores.final) === "high";
const textOf = (w: Word) => norm(w.correctedText ?? w.ocrText);

export function buildContext(pages: readonly { lines: readonly Line[]; words: readonly Word[] }[], learned: Learned = emptyLearned()): ContextModel {
  const counts = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const p of pages) {
    const byId = new Map(p.words.map((w) => [w.id, w]));
    for (const l of p.lines) {
      const ws = l.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
      ws.forEach((w, i) => {
        if (!trusted(w)) return;
        const t = textOf(w);
        if (!t) return;
        counts.set(t, (counts.get(t) ?? 0) + 1);
        const n = ws[i + 1];
        if (n && trusted(n)) pairs.set(`${t} ${textOf(n)}`, (pairs.get(`${t} ${textOf(n)}`) ?? 0) + 1);
      });
    }
  }
  return {
    count: (w) => counts.get(w) ?? 0,
    pair: (a, b) => (pairs.get(`${a} ${b}`) ?? 0) + 2 * (learned.bigrams[`${a} ${b}`] ?? 0),
    fixed: (seen, fixed) => learned.fixes[`${seen}>${fixed}`] ?? 0,
    learned,
  };
}
