import type { DocumentOcr, Line, Word } from "../core/types";
import type { WordPairs } from "./pairs";

/**
 * Checks that make OCR confidence more honest, like a spell checker:
 * - a common dictionary word, a valid date or a well-formed amount is
 *   probably right even when the engine was unsure (blurry fax text);
 * - an unknown word, letters mixed into numbers ("251a7"), or an impossible
 *   date ("2026-09-82") is probably wrong even when the engine was sure;
 * - a lowercase word that starts a sentence is suspicious.
 *
 * Measured on the fixtures with `pnpm eval` (see docs/ROADMAP.md, Phase 6).
 */
export const LEXICAL_ID = "dict-scowl50+terms+patterns+pairs-v3";

export type Verdict =
  | "dictionary" // common word
  | "number" // plain number, valid date or well-formed amount
  | "unknown" // letters, not in the dictionary
  | "suspicious" // letters mixed into digits, impossible date, malformed amount
  | "neutral"; // punctuation, single letters, codes we can't judge

export type { Dictionary } from "./text";
import type { Dictionary } from "./text";

/** The checks in effect: dictionary (with the user's words), its key, and context suggestions. */
export interface Checker {
  dict: Dictionary;
  key: string;
  /** Builds the context for one document (its own words, the user's fixes, its subject). */
  smart?: (result: DocumentOcr) => SmartContext;
  /** Re-scores a whole document off the main thread; `rescoreDocument` falls back to doing it here. */
  offThread?: (result: DocumentOcr) => Promise<DocumentOcr>;
  /** The word-pair table, for choosing between readings of a line; absent if it couldn't be loaded. */
  pairs?: WordPairs;
}

/** Re-scores a whole document, in a worker when the checker has one; same result either way. */
export async function rescoreDocument(result: DocumentOcr, c: Checker): Promise<DocumentOcr> {
  if (c.offThread) {
    try {
      return await c.offThread(result);
    } catch (err) {
      console.warn("Re-scoring in the background failed; doing it here", err);
    }
  }
  return rescore(result, c.dict, c.key, c.smart);
}

/** Changes the user made (fixes, confirmations): a re-score computed before must not overwrite newer ones. */
export function reviewStamp(r: DocumentOcr): string {
  let s = "";
  for (const p of r.pages) for (const w of p.words) if (w.review !== "pending") s += `${w.id}:${w.review}:${w.correctedText ?? ""}|`;
  return s;
}

import { suggest, type SmartContext } from "./suggest";
import { core } from "./text";

export { core };

const DATE_PATTERNS: [RegExp, (m: RegExpMatchArray) => [number, number, number]][] = [
  [/^(\d{4})-(\d{1,2})-(\d{1,2})$/, (m) => [+m[1]!, +m[2]!, +m[3]!]],
  [/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, (m) => [+m[3]!, +m[1]!, +m[2]!]], // US month/day/year
  [/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, (m) => [+m[3]!, +m[2]!, +m[1]!]], // day.month.year
];

function dateVerdict(t: string): Verdict | null {
  for (const [re, parts] of DATE_PATTERNS) {
    const m = t.match(re);
    if (!m) continue;
    const [y, mo, d] = parts(m);
    // US and day-first dates are ambiguous; accept if either reading is a real date.
    const ok = (yy: number, mm: number, dd: number) => mm >= 1 && mm <= 12 && dd >= 1 && dd <= new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    return ok(y, mo, d) || (re !== DATE_PATTERNS[0]![0] && ok(y, d, mo)) ? "number" : "suspicious";
  }
  return null;
}

export function checkToken(text: string, dict: Dictionary): Verdict {
  const t = core(text);
  if (!t) return "neutral";
  const date = dateVerdict(t);
  if (date) return date;
  // Amounts and numbers: 1,234.56 / $5,074.41 / 12% / 1.5
  if (/^[$€£]?\d/.test(t) || /^\d/.test(t)) {
    if (/^[$€£]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?%?$/.test(t)) return "number";
    if (/^\d+(st|nd|rd|th)$/i.test(t)) return "number";
    if (/\d[\p{L}]+\d/u.test(t) || /^[$€£]?[\d,.]+$/.test(t)) return "suspicious"; // 5,07.41  251a7
  }
  const letters = t.replace(/[^\p{L}]/gu, "");
  // Codes such as REF-25107 or INV/2026/7: letters as a prefix, digits after.
  if (/^\p{L}+[-/#]?\d+([-/]\d+)*$/u.test(t)) return "neutral";
  if (/\d/.test(t) && letters) return /\d\p{L}+\d/u.test(t) || /\p{L}\d+\p{L}/u.test(t) ? "suspicious" : "neutral";
  if (letters.length < 2) return "neutral";
  // Hyphenated words: every part must be a word.
  const parts = t.toLowerCase().split(/[-'’]/).filter(Boolean);
  if (parts.every((p) => dict.has(p)) || dict.has(t.toLowerCase())) return "dictionary";
  return "unknown";
}

/**
 * Combined score from the engine's confidence and the check. Dictionary words
 * and valid numbers keep only a third of the engine's doubt; unknown words
 * can't score "high"; suspicious tokens are capped in the "medium" range.
 */
export function combine(ocr: number, verdict: Verdict): { lexical: number; final: number } {
  switch (verdict) {
    case "dictionary":
    case "number":
      return { lexical: 1, final: 1 - (1 - ocr) / 3 };
    case "unknown":
      return { lexical: 0.5, final: Math.min(ocr, 0.85) };
    case "suspicious":
      return { lexical: 0, final: Math.min(ocr, 0.6) };
    default:
      return { lexical: 0.75, final: ocr };
  }
}

/** Words in reading order (lines as stored, words within a line left to right). */
export function readingOrder(lines: readonly Line[], words: readonly Word[]): Word[] {
  const byId = new Map(words.map((w) => [w.id, w]));
  return lines.flatMap((l) => l.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w));
}

/** A lowercase word right after a sentence ends ("due. will") is probably a misread capital. */
export function sentenceCaseIssues(ordered: readonly Word[]): Set<string> {
  const out = new Set<string>();
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1]!.correctedText ?? ordered[i - 1]!.ocrText;
    const cur = ordered[i]!.correctedText ?? ordered[i]!.ocrText;
    if (/[.!?]["”’)]?$/.test(prev) && !/^(e\.g|i\.e|etc|no|vs|mr|mrs|ms|dr)\.$/i.test(prev) && /^\p{Ll}/u.test(cur)) out.add(ordered[i]!.id);
  }
  return out;
}

/**
 * Re-scores every word on a page. Words the user already answered keep their
 * answer; only pending words' scores change. Safe to run again after a fix,
 * which is how neighbours of a corrected word get re-checked.
 */
export function scorePage<W extends Word>(lines: readonly Line[], words: readonly W[], dict: Dictionary, smart?: SmartContext): W[] {
  const ordered = readingOrder(lines, words);
  const caseIssues = sentenceCaseIssues(ordered);
  const around = new Map<string, [string | undefined, string | undefined]>();
  const text = (w?: Word) => w && (w.correctedText ?? w.ocrText);
  ordered.forEach((w, i) => around.set(w.id, [text(ordered[i - 1]), text(ordered[i + 1])]));
  return words.map((w) => {
    const verdict = checkToken(w.ocrText, dict);
    let { lexical, final } = combine(w.scores.ocr, verdict);
    if (caseIssues.has(w.id)) final = Math.min(final, 0.85);
    let suggestions: string[] = [];
    // Context: suggestions for doubtful words, and real words that don't fit ("form" where "from" belongs).
    const doubtful = final < 0.9;
    const realWordCheck = verdict === "dictionary" && w.scores.ocr < 0.97;
    if (smart && w.review === "pending" && (doubtful || realWordCheck) && (verdict === "unknown" || verdict === "dictionary" || verdict === "suspicious")) {
      const [prev, next] = around.get(w.id) ?? [];
      const wasTrusted = w.review !== "pending" || w.scores.final >= 0.9; // as buildContext saw it
      const r = suggest(w.ocrText, prev, next, smart, 3, wasTrusted);
      const best = r.suggestions[0];
      if (verdict === "dictionary" && best && r.seenScore !== null && best.score - r.seenScore >= REAL_WORD_MARGIN) {
        final = Math.min(final, 0.8);
        lexical = Math.min(lexical, 0.4);
      }
      if (final < 0.9) suggestions = r.suggestions.map((s) => s.text);
    }
    // The scan's pixels: a reading that matches the drawn page clearly better than OCR's goes first.
    let render = w.scores.render;
    if (w.shapes && w.review === "pending") {
      const own = w.shapes[w.ocrText];
      if (own !== undefined) render = own;
      const alt = Object.entries(w.shapes).filter(([t]) => t !== w.ocrText).sort((a, b) => b[1] - a[1])[0];
      if (own !== undefined && alt && alt[1] - own >= SHAPE_MARGIN) {
        final = Math.min(final, 0.6);
        suggestions = [alt[0], ...suggestions.filter((s) => s !== alt[0])].slice(0, 3);
      }
    }
    const out: W = { ...w, scores: { ...w.scores, lexical, final, ...(render !== undefined ? { render } : {}) } };
    if (suggestions.length) out.suggestions = suggestions;
    else delete out.suggestions;
    return out;
  });
}

/** How much better (0–1 pixel match) another reading must look before it is suggested first. */
export const SHAPE_MARGIN = 0.02;

/** How much better (log scale) another word must fit before a real word is underlined. */
const REAL_WORD_MARGIN = 2;

/** The word list plus the user's own words ("Add to dictionary"). */
export function withUserWords(base: Dictionary, userWords: ReadonlySet<string>): Dictionary {
  return { has: (w) => base.has(w) || userWords.has(w) };
}

/**
 * Identifies the checks that scored a result: the method and the user's
 * words. When it differs from a stored result's `verify`, that result is
 * re-scored (no OCR needed).
 */
export function checkerKey(userWords: ReadonlySet<string>): string {
  let h = 0x811c9dc5; // FNV-1a over the sorted words
  for (const ch of [...userWords].sort().join("\n")) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${LEXICAL_ID}/user:${userWords.size}:${h.toString(16)}`;
}

/** Re-scores every page of a result with the current checks. `smart` adds context suggestions. */
export function rescore<R extends { pages: readonly { lines: readonly Line[]; words: readonly Word[] }[]; verify?: string }>(
  result: R,
  dict: Dictionary,
  key: string,
  smart?: (result: R) => SmartContext,
): R {
  const copy = { ...result, verify: key };
  const ctx = smart?.(copy);
  return { ...copy, pages: copy.pages.map((p) => ({ ...p, words: scorePage(p.lines, p.words, dict, ctx) })) };
}
