import type { TextBlock, TextRun } from "../core/types";
import { h, buttonGroup } from "./dom";

/**
 * The document as an editable page, like a word processor: headings and
 * paragraphs on a white page, type anywhere, Bold / Italic / Heading, undo
 * with Ctrl+Z. Words OCR wasn't sure of are underlined until they are
 * changed. Changes are handed back (debounced) as blocks to be saved.
 */
export interface DocumentViewOptions {
  blocks: TextBlock[];
  /** Whether the user has edited it before (it was saved as its own text). */
  edited: boolean;
  /** Saves the document; called a moment after typing stops, and on `flush`. */
  save: (blocks: TextBlock[]) => Promise<unknown>;
  /** Throws away the edits and builds the document again from the scan's words. */
  rebuild: () => Promise<TextBlock[]>;
  downloadPdf: (blocks: TextBlock[]) => Promise<void>;
  downloadWord: (blocks: TextBlock[]) => Promise<void>;
}

const SAVE_AFTER_MS = 600;

export function createDocumentView(o: DocumentViewOptions) {
  const page = h("article", {
    class: "doc-page",
    contenteditable: "true",
    role: "textbox",
    "aria-multiline": "true",
    "aria-label": "Document text",
    spellcheck: "true",
  });
  const pane = h("div", { class: "doc-pane" }, page);
  const status = h("span", { class: "doc-status muted", "aria-live": "polite" });

  const command = (label: string, run: () => void, extra: Record<string, string> = {}) => {
    const b = h("button", { type: "button", class: "btn btn-small", ...extra }, label);
    // Keep the selection in the page: a click would move focus to the button first.
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => {
      page.focus();
      run();
      changed();
      updateState();
    });
    return b;
  };
  const bold = command("B", () => document.execCommand("bold"), { "aria-label": "Bold", "aria-pressed": "false", title: "Bold (Ctrl+B)", class: "btn btn-small doc-bold" });
  const italic = command("I", () => document.execCommand("italic"), { "aria-label": "Italic", "aria-pressed": "false", title: "Italic (Ctrl+I)", class: "btn btn-small doc-italic" });
  const heading = command("Heading", () => document.execCommand("formatBlock", false, inHeading() ? "p" : "h2"), { "aria-pressed": "false", title: "Make this paragraph a heading, or a heading a paragraph" });
  const undo = command("↶", () => document.execCommand("undo"), { "aria-label": "Undo", title: "Undo (Ctrl+Z)" });
  const redo = command("↷", () => document.execCommand("redo"), { "aria-label": "Redo", title: "Redo (Ctrl+Shift+Z)" });

  const busy = (btn: HTMLButtonElement, label: string, run: () => Promise<void>) => async () => {
    btn.disabled = true;
    btn.textContent = "Preparing…";
    try {
      await flush();
      await run();
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  };
  const pdfBtn = h("button", { type: "button", class: "btn btn-small", title: "The text as a PDF, without the scan, logos, seals or signatures" }, "Download PDF");
  pdfBtn.addEventListener("click", busy(pdfBtn, "Download PDF", () => o.downloadPdf(readBlocks())));
  const wordBtn = h("button", { type: "button", class: "btn btn-small", title: "Opens in Word, Google Docs, Pages and LibreOffice" }, "Download Word");
  wordBtn.addEventListener("click", busy(wordBtn, "Download Word", () => o.downloadWord(readBlocks())));
  const rebuildBtn = h("button", { type: "button", class: "btn btn-small", title: "Throw away your changes here and make the document again from the scan" }, "Rebuild from scan");
  rebuildBtn.addEventListener("click", async () => {
    if (!confirm("Throw away the changes you made in the document and build it again from the scan?")) return;
    clearTimeout(timer);
    pending = false;
    show(await o.rebuild());
    edited = false;
    rebuildBtn.hidden = true;
    status.textContent = "Rebuilt from the scan.";
  });

  const tools = h("div", { class: "doc-tools" }, buttonGroup("Format", bold, italic, heading), buttonGroup("History", undo, redo), buttonGroup("Download", pdfBtn, wordBtn), rebuildBtn, status);

  let edited = o.edited;
  rebuildBtn.hidden = !edited;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;

  function show(blocks: readonly TextBlock[]) {
    page.replaceChildren(...(blocks.length ? blocks.map(blockElement) : [h("p", {}, h("br"))]));
  }
  show(o.blocks);
  document.execCommand("defaultParagraphSeparator", false, "p");

  function changed() {
    // A word OCR wasn't sure of loses its underline once it's changed.
    for (const el of page.querySelectorAll<HTMLElement>("span.doubt")) if (el.textContent !== el.dataset.text) unmark(el);
    pending = true;
    edited = true;
    rebuildBtn.hidden = false;
    status.textContent = "";
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), SAVE_AFTER_MS);
  }
  async function flush() {
    clearTimeout(timer);
    if (!pending) return;
    pending = false;
    await o.save(readBlocks());
    status.textContent = "Saved";
  }
  page.addEventListener("input", changed);
  // Pasted text comes in plain, so it takes the document's style.
  page.addEventListener("paste", (e) => {
    const text = e.clipboardData?.getData("text/plain");
    if (text === undefined) return;
    e.preventDefault();
    document.execCommand("insertText", false, text);
  });

  const inHeading = () => !!closestBlock()?.matches("h1, h2, h3");
  function closestBlock(): HTMLElement | null {
    const n = getSelection()?.anchorNode;
    const el = n instanceof HTMLElement ? n : n?.parentElement;
    const block = el?.closest<HTMLElement>("p, h1, h2, h3, div");
    return block && page.contains(block) && block !== page ? block : null;
  }
  function updateState() {
    if (!page.contains(getSelection()?.anchorNode ?? null)) return;
    bold.setAttribute("aria-pressed", String(document.queryCommandState("bold")));
    italic.setAttribute("aria-pressed", String(document.queryCommandState("italic")));
    heading.setAttribute("aria-pressed", String(inHeading()));
  }
  document.addEventListener("selectionchange", updateState);

  const readBlocks = () => blocksOf(page);
  return {
    pane,
    tools,
    /** Shows freshly built blocks (fixes made on the scan), unless the user has edited the document. */
    refresh(blocks: readonly TextBlock[]) {
      if (!edited) show(blocks);
    },
    flush,
    destroy() {
      document.removeEventListener("selectionchange", updateState);
      void flush();
    },
  };
}

function blockElement(b: TextBlock): HTMLElement {
  // A class, not a style attribute: the CSP allows no inline styles.
  const el = h(b.kind === "heading" ? "h2" : "p", b.align === "center" ? { class: "doc-center" } : {});
  for (const r of b.runs) el.append(runNode(r));
  if (!b.runs.some((r) => r.text)) el.append(h("br"));
  return el;
}

function runNode(r: TextRun): Node {
  let node: Node = r.check
    ? h("span", { class: "doubt", title: "OCR wasn't sure of this word: check it against the scan", "data-page": String(r.check.page), "data-word": r.check.wordId, "data-text": r.text }, r.text)
    : document.createTextNode(r.text);
  if (r.italic) node = h("em", {}, node);
  if (r.bold) node = h("strong", {}, node);
  return node;
}

function unmark(el: HTMLElement) {
  el.classList.remove("doubt");
  el.removeAttribute("title");
  delete el.dataset.page;
  delete el.dataset.word;
  delete el.dataset.text;
}

/** The page's content as blocks: headings and paragraphs with bold, italic and still-unchanged doubtful words. */
export function blocksOf(root: HTMLElement): TextBlock[] {
  const blocks: TextBlock[] = [];
  let current: TextBlock | null = null;
  const start = (kind: TextBlock["kind"], align?: "center") => {
    current = { kind, runs: [], ...(align ? { align } : {}) };
    blocks.push(current);
  };
  const add = (run: TextRun) => {
    if (!current) start("paragraph");
    const runs = current!.runs;
    const last = runs.at(-1);
    if (last && !last.check && !run.check && !!last.bold === !!run.bold && !!last.italic === !!run.italic) last.text += run.text;
    else runs.push(run);
  };
  const walk = (node: Node, style: { bold?: boolean; italic?: boolean }, kind: TextBlock["kind"], align?: "center") => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").replace(/ /g, " ").replace(/[\r\n\t]+/g, " ");
      if (text) add({ text, ...(style.bold ? { bold: true } : {}), ...(style.italic ? { italic: true } : {}) });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const tag = node.tagName;
    if (tag === "BR") return void start(kind, align); // a line break inside a paragraph: a new one
    const isBlock = /^(P|DIV|H[1-6]|LI|BLOCKQUOTE)$/.test(tag);
    let k = kind, a = align;
    if (isBlock) {
      k = /^H[1-6]$/.test(tag) ? "heading" : "paragraph";
      a = node.classList.contains("doc-center") || node.style.textAlign === "center" || node.getAttribute("align") === "center" ? "center" : undefined;
      start(k, a);
    }
    const weight = node.style.fontWeight;
    const s = {
      bold: style.bold || tag === "B" || tag === "STRONG" || weight === "bold" || Number(weight) >= 600,
      italic: style.italic || tag === "I" || tag === "EM" || node.style.fontStyle === "italic",
    };
    if (tag === "SPAN" && node.classList.contains("doubt") && node.textContent === node.dataset.text) {
      add({ text: node.textContent ?? "", check: { page: Number(node.dataset.page), wordId: node.dataset.word! }, ...(s.bold ? { bold: true } : {}), ...(s.italic ? { italic: true } : {}) });
      return;
    }
    for (const child of node.childNodes) walk(child, s, k, a);
    if (isBlock) current = null; // text after a block starts a new paragraph
  };
  for (const child of root.childNodes) walk(child, {}, "paragraph");
  // Trim each block's ends, collapse runs of spaces, and drop empty blocks.
  return blocks
    .map((b) => {
      const runs = b.runs.map((r) => ({ ...r, text: r.check ? r.text : r.text.replace(/ {2,}/g, " ") }));
      if (runs[0] && !runs[0].check) runs[0].text = runs[0].text.trimStart();
      const last = runs.at(-1);
      if (last && !last.check) last.text = last.text.trimEnd();
      return { ...b, runs: runs.filter((r) => r.text) };
    })
    .filter((b) => b.runs.length);
}
