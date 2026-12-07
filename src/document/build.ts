import { bucketFor } from "../core/confidence";
import type { DocumentOcr, Line, PageOcr, TextBlock, TextRun, Word } from "../core/types";

/**
 * The scan as a document of text, like a word processor's: OCR lines are
 * joined back into paragraphs and headings, words split at a line end are
 * joined again, and page breaks disappear. Only words and sentences are
 * kept: logos, seals and signatures (their "words" were already dropped by
 * layout), lines with no words (rules, underscores), page numbers, running
 * headers or footers, and letter salad (lines OCR read as mostly junk: a
 * torn edge, a smudge) are left out. Corrections made on the scan are
 * used; words OCR wasn't sure of are marked so the editor can underline them.
 * Pure: no DOM.
 */
export const DOCUMENT_ID = "paragraphs-v1";

interface Item {
  page: PageOcr;
  line: Line;
  words: Word[];
  text: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Letter size (x-height, px). */
  size: number;
  bold: boolean;
  italic: boolean;
  heading: boolean;
}

interface PageStats {
  left: number;
  right: number;
  /** Usual space between one line's bottom and the next one's top. */
  gap: number;
  lineHeight: number;
  body: number;
}

const textOf = (w: Word) => (w.correctedText ?? w.ocrText).trim();
const isUncertain = (w: Word) => w.review === "pending" && bucketFor(w.scores.final) !== "high";
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0;
};

/** A heading's letters are at least this much bigger than the page's body text. */
const HEADING_SIZE = 1.3;
/** …and it is this many words at most. */
const HEADING_WORDS = 12;
const ENDS_SENTENCE = /[.!?:;]["”’)\]]*$/;

export function buildTextDocument(result: DocumentOcr): TextBlock[] {
  const pages = result.pages.map((p) => itemsOf(p)).filter((x) => x.items.length);
  const blocks: TextBlock[] = [];
  let current: { items: Item[]; heading: boolean } | null = null;
  const flush = () => {
    if (current) blocks.push(blockOf(current.items, current.heading, pages.find((x) => x.items.includes(current!.items[0]!))!.stats));
    current = null;
  };
  let prev: { item: Item; stats: PageStats } | null = null;
  for (const { items, stats } of pages) {
    for (const item of items) {
      const startsNew =
        !current || !prev || item.heading !== current.heading || (prev.item.page === item.page ? breaksBetween(prev.item, item, stats) : breaksAcrossPages(prev.item, item));
      if (startsNew) {
        flush();
        current = { items: [item], heading: item.heading };
      } else current!.items.push(item);
      prev = { item, stats };
    }
  }
  flush();
  return blocks;
}

function itemsOf(page: PageOcr): { items: Item[]; stats: PageStats } {
  const byId = new Map(page.words.map((w) => [w.id, w]));
  let items: Item[] = [];
  for (const line of page.lines) {
    const words = line.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w && !!textOf(w));
    if (!words.length) continue;
    const text = words.map(textOf).join(" ");
    const size = line.alignment?.xHeight || line.bbox.height * 0.5;
    items.push({
      page, line, words, text, size,
      top: line.bbox.y, bottom: line.bbox.y + line.bbox.height, left: line.bbox.x, right: line.bbox.x + line.bbox.width,
      bold: (line.font?.weight ?? 400) >= 700, italic: !!line.font?.italic, heading: false,
    });
  }
  items = items.filter((it) => !isFurniture(it, page) && !isLetterSalad(it));
  const body = median(items.flatMap((it) => it.words.map(() => it.size)));
  // Handwriting's size says little (bigger in one place, smaller in another): no headings from it.
  for (const it of items) it.heading = !it.line.handwritten && it.words.length <= HEADING_WORDS && it.size >= body * HEADING_SIZE && !ENDS_SENTENCE.test(it.text.replace(/:$/, ""));
  const gaps: number[] = [];
  for (let i = 1; i < items.length; i++) {
    const g = items[i]!.top - items[i - 1]!.bottom;
    if (g > -items[i]!.size) gaps.push(g);
  }
  const lineHeight = median(items.map((it) => it.bottom - it.top));
  const stats: PageStats = {
    left: quantile(items.map((it) => it.left), 0.1),
    right: quantile(items.map((it) => it.right), 0.9),
    gap: Math.max(median(gaps), lineHeight * 0.2),
    lineHeight,
    body,
  };
  return { items, stats };
}

/** Not text of the document: rules and underscores, page numbers, "Page 2 of 3" at the top or bottom of a page. */
function isFurniture(it: Item, page: PageOcr): boolean {
  if (!/[\p{L}\p{N}]/u.test(it.text)) return true;
  const edge = it.bottom < page.heightPx * 0.08 || it.top > page.heightPx * 0.92;
  return edge && /^(page\s*)?[-–—]?\s*\d+\s*([-–—]|(of|\/)\s*\d+)?\s*$/i.test(it.text);
}

/** Words OCR read badly (low confidence, not a word) that nobody has checked. */
const isBadlyRead = (w: Word) => w.review === "pending" && w.correctedText === undefined && w.scores.final < SALAD_SCORE;
/** Words that can be trusted: checked by the user, or read fairly surely, and more than a stray letter. */
const isTrusted = (w: Word) =>
  (w.review !== "pending" || w.correctedText !== undefined || w.scores.final >= TRUSTED_SCORE) && alnum(w.correctedText ?? w.ocrText).length >= 2;
const alnum = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, "");
const SALAD_SCORE = 0.5, SALAD_SHARE = 0.6, TRUSTED_SCORE = 0.75, MIN_TRUSTED_SHARE = 0.3;

/**
 * Letter salad, not words: a line made mostly of badly read words (a torn
 * paper edge, a smudge, a scribble), or a lone badly read scrap of a few
 * letters. Marks with no letters or digits ("|", "§", "—") don't count either
 * way: OCR reads a scribble's strokes as bars quite surely. A line of three or
 * more words that is under 30% trusted words is salad too ("| y. ve ERT Nake
 * i. dvd soc"). Left out of the document; it stays on the scan, underlined,
 * to fix or mark "Not text" there.
 */
function isLetterSalad(it: Item): boolean {
  const words = it.words.filter((w) => alnum(w.correctedText ?? w.ocrText));
  if (!words.length) return false; // marks only: left to isFurniture
  const bad = words.filter(isBadlyRead).length;
  if (words.length === 1) return bad === 1 && alnum(words[0]!.correctedText ?? words[0]!.ocrText).length <= 3;
  if (bad / words.length >= SALAD_SHARE) return true;
  return words.length >= 3 && words.filter(isTrusted).length / words.length < MIN_TRUSTED_SHARE;
}

/** Does `b` start a new paragraph after `a`, on the same page? */
function breaksBetween(a: Item, b: Item, s: PageStats): boolean {
  if (b.top < a.top - s.lineHeight * 0.5) return true; // back up the page: a new column or block
  // Handwritten notes are mostly lists, and the model's readings of them start
  // in any case: each handwritten line is its own item.
  if (a.line.handwritten && b.line.handwritten) return true;
  if (b.top - a.bottom > s.gap * 1.5 + s.lineHeight * 0.15) return true; // a blank line
  if (b.left > s.left + s.lineHeight * 1.2 && b.left - a.left > s.lineHeight) return true; // first-line indent
  // A capital starts a new line of thought, except in text set in capitals (a legal disclaimer), where every line starts with one.
  const capital = /^\p{Lu}/u.test(b.text) && !(allCaps(a.text) && allCaps(b.text));
  // Wide spacing and a capital: notes written line by line (wrapped prose sits closer together).
  if (b.top - a.bottom > s.lineHeight * 0.6 && capital && !/[,\-–]$/.test(a.text)) return true;
  // A line that stops well short of the margin ends its paragraph, if it ends a sentence or the next starts one.
  const short = a.right < s.right - (s.right - s.left) * 0.15;
  return short && (ENDS_SENTENCE.test(a.text) || capital);
}

/** Text in capitals: at least a few letters, and no lower-case ones. */
const allCaps = (t: string) => !/\p{Ll}/u.test(t) && (t.match(/\p{Lu}/gu)?.length ?? 0) >= 4;

/** A paragraph carries on over a page break only mid-sentence. */
function breaksAcrossPages(a: Item, b: Item): boolean {
  return ENDS_SENTENCE.test(a.text) || !/^\p{Ll}/u.test(b.text);
}

function blockOf(items: Item[], heading: boolean, s: PageStats): TextBlock {
  const runs: TextRun[] = [];
  const push = (r: TextRun) => {
    const last = runs.at(-1);
    if (last && !last.check && !r.check && !!last.bold === !!r.bold && !!last.italic === !!r.italic) last.text += r.text;
    else runs.push(r);
  };
  items.forEach((it, i) => {
    it.words.forEach((w, k) => {
      let text = textOf(w);
      const lastOfLine = k === it.words.length - 1;
      const next = items[i + 1];
      // "docu-" + "ment" at a line end: one word again.
      const joined = lastOfLine && next && /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(next.text);
      if (joined) text = text.slice(0, -1);
      const style = { ...(it.bold ? { bold: true } : {}), ...(it.italic ? { italic: true } : {}) };
      push(isUncertain(w) && w.correctedText === undefined ? { text, check: { page: it.page.index, wordId: w.id }, ...style } : { text, ...style });
      const end = lastOfLine && !next;
      if (!end && !joined) push({ text: " ", ...style });
    });
  });
  const block: TextBlock = { kind: heading ? "heading" : "paragraph", runs };
  // A short line standing in the middle of the page (a title, "AGREEMENT"): centred.
  if (items.length === 1) {
    const it = items[0]!, mid = (s.left + s.right) / 2, width = s.right - s.left;
    if (it.left > s.left + s.lineHeight * 2 && Math.abs((it.left + it.right) / 2 - mid) < width * 0.05) block.align = "center";
  }
  return block;
}

/** The document's text: blocks separated by blank lines. */
export function plainText(blocks: readonly TextBlock[]): string {
  return blocks.map((b) => b.runs.map((r) => r.text).join("")).join("\n\n");
}
