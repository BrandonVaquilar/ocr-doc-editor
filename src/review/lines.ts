import { bucketFor } from "../core/confidence";
import type { DocumentOcr, Line, PageOcr, Word } from "../core/types";
import { scorePage, type Checker } from "../verify/lexical";
import { currentText } from "./session";

/**
 * Fixing whole lines instead of single words, no DOM. The user sees and
 * types a line's text; the words that changed are worked out by matching
 * the old and new words in order, so:
 * - words typed the same stay as they are (original pixels on the page);
 * - a changed word gets the new text; a word typed in between joins the word
 *   before it (it is drawn with it); a word removed gets empty text;
 * - every word in the line counts as checked once the line is saved.
 * The OCR reading (`ocrText`) is never overwritten.
 */
export interface LineItem {
  page: number;
  lineId: string;
}

const isUncertain = (w: Word) => w.review === "pending" && bucketFor(w.scores.final) !== "high";

/** The line's words in reading order. */
export function wordsOf(page: PageOcr, line: Line): Word[] {
  const byId = new Map(page.words.map((w) => [w.id, w]));
  return line.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
}

/** The line as it reads now (corrections included, removed words left out). */
export function lineText(page: PageOcr, line: Line): string {
  return wordsOf(page, line).map(currentText).filter(Boolean).join(" ");
}

/** Lines with at least one uncertain word, in reading order, page by page. */
export function linesToCheck(result: DocumentOcr): LineItem[] {
  return result.pages.flatMap((p) => p.lines.filter((l) => wordsOf(p, l).some(isUncertain)).map((l) => ({ page: p.index, lineId: l.id })));
}

/** Uncertain words in a line, in reading order. */
export function uncertainIn(page: PageOcr, line: Line): Word[] {
  return wordsOf(page, line).filter(isUncertain);
}

export function findLine(result: DocumentOcr, item: LineItem): { page: PageOcr; line: Line } | undefined {
  const page = result.pages.find((p) => p.index === item.page);
  const line = page?.lines.find((l) => l.id === item.lineId);
  return page && line ? { page, line } : undefined;
}

/** A word whose text changed as a whole (one old word → one new word): what the suggestions learn from. */
export interface WordChange {
  wordId: string;
  /** What OCR read. */
  seen: string;
  fixed: string;
}

/** New text for each word of the line, from what the user typed. */
export function planLine(words: readonly Word[], typed: string): Map<string, string> {
  // Old tokens, each owned by its word (a corrected word may hold several, a removed one none).
  const old: { word: string; text: string }[] = [];
  for (const w of words) for (const t of currentText(w).split(/\s+/).filter(Boolean)) old.push({ word: w.id, text: t });
  const next = typed.trim().split(/\s+/).filter(Boolean);
  const out = new Map<string, string[]>(words.map((w) => [w.id, []]));
  const ops = align(old.map((o) => o.text), next);

  let lastOwner: string | null = null;
  const pendingFront: string[] = []; // words typed before any old word
  const order = new Map(words.map((w, i) => [w.id, i]));
  /** A removed word between the last kept word and the next one: typed text there brings it back. */
  const emptyBetween = (k: number): string | null => {
    const nextSame = ops.slice(k + 1).find((o) => o.kind === "same") as { a: number } | undefined;
    const from = lastOwner ? order.get(lastOwner)! + 1 : 0;
    const to = nextSame ? order.get(old[nextSame.a]!.word)! : words.length;
    for (let i = from; i < to; i++) if (!currentText(words[i]!) && !out.get(words[i]!.id)!.length) return words[i]!.id;
    return null;
  };
  for (const [k, op] of ops.entries()) {
    if (op.kind === "same") {
      const owner = old[op.a]!.word;
      out.get(owner)!.push(...pendingFront.splice(0), next[op.b]!);
      lastOwner = owner;
      continue;
    }
    const removed = op.a.map((i) => old[i]!);
    const added = op.b.map((j) => next[j]!);
    if (!removed.length) {
      // Typed in between: brings back a removed word there, else joins the word before (or, at the start, the word after).
      const revived = emptyBetween(k);
      if (revived) {
        out.get(revived)!.push(...added);
        lastOwner = revived;
      } else if (lastOwner) out.get(lastOwner)!.push(...added);
      else pendingFront.push(...added);
    } else if (removed.length === added.length) {
      removed.forEach((r, i) => out.get(r.word)!.push(added[i]!));
      lastOwner = removed.at(-1)!.word;
    } else {
      // Several words became a different number of words: the first one takes them all.
      out.get(removed[0]!.word)!.push(...added);
      lastOwner = removed[0]!.word;
    }
  }
  if (pendingFront.length) {
    // Nothing to join after (the whole line was new text): the first word takes it.
    const first = words[0];
    if (first) out.get(first.id)!.unshift(...pendingFront);
  }
  return new Map([...out].map(([id, ts]) => [id, ts.join(" ")]));
}

/**
 * Saves a line as typed: changed words get their new text, every word in the
 * line counts as checked. Returns the 1:1 word changes (for learning and for
 * "also fix the others read the same way").
 */
export function applyLine(result: DocumentOcr, item: LineItem, typed: string, checker?: Checker | null): { result: DocumentOcr; changes: WordChange[] } {
  const found = findLine(result, item);
  if (!found) throw new Error(`No line ${item.lineId} on page ${item.page}`);
  if (!typed.trim()) throw new Error("A line can't be empty");
  const words = wordsOf(found.page, found.line);
  const plan = planLine(words, typed);
  const now = new Date().toISOString();
  const changes: WordChange[] = [];
  const updated = new Map<string, Word>();
  for (const w of words) {
    const text = plan.get(w.id)!;
    if (text === currentText(w)) {
      // Seen and kept: checked.
      if (w.review === "pending") updated.set(w.id, { ...w, review: "accepted" });
      continue;
    }
    const next: Word = text === w.ocrText ? { ...w, review: "accepted" } : { ...w, review: "corrected", correctedText: text, correctedAt: now };
    if (text === w.ocrText) {
      delete next.correctedText;
      delete next.correctedAt;
    }
    updated.set(w.id, next);
    if (text && !/\s/.test(text) && text !== w.ocrText) changes.push({ wordId: w.id, seen: w.ocrText, fixed: text });
  }
  const ctx = checker?.smart?.(result);
  const pages = result.pages.map((p) => {
    if (p.index !== item.page) return p;
    const words = p.words.map((w) => updated.get(w.id) ?? w);
    return { ...p, words: checker ? scorePage(p.lines, words, checker.dict, ctx) : words };
  });
  return { result: { ...result, pages }, changes };
}

type Op = { kind: "same"; a: number; b: number } | { kind: "change"; a: number[]; b: number[] };

/** Matches two word lists in order (longest common subsequence), as same/changed runs. */
function align(a: readonly string[], b: readonly string[]): Op[] {
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = a[i] === b[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const ops: Op[] = [];
  let i = 0, j = 0;
  let run: { a: number[]; b: number[] } | null = null;
  const flush = () => {
    if (run && (run.a.length || run.b.length)) ops.push({ kind: "change", ...run });
    run = null;
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      flush();
      ops.push({ kind: "same", a: i++, b: j++ });
    } else {
      run ??= { a: [], b: [] };
      if (j < m && (i === n || L[i]![j + 1]! >= L[i + 1]![j]!)) run.b.push(j++);
      else run.a.push(i++);
    }
  }
  flush();
  return ops;
}

/**
 * "Not text": OCR took part of a picture, a smudge or the background for
 * words. They are taken out of the result (no underline, no text layer, not
 * in the count); the page's pixels stay exactly as scanned. A line left
 * with no words goes too. Undo brings them back.
 */
export function removeWords(result: DocumentOcr, page: number, wordIds: readonly string[]): DocumentOcr {
  const gone = new Set(wordIds);
  return {
    ...result,
    pages: result.pages.map((p) =>
      p.index !== page
        ? p
        : {
            ...p,
            words: p.words.filter((w) => !gone.has(w.id)),
            lines: p.lines.map((l) => ({ ...l, wordIds: l.wordIds.filter((id) => !gone.has(id)) })).filter((l) => l.wordIds.length > 0),
          },
    ),
  };
}
