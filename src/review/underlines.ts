import { bucketFor } from "../core/confidence";
import type { DocumentOcr, Word } from "../core/types";
import { h, plural } from "../ui/dom";
import { straightenPage } from "../layout/straighten";
import { checkToken, rescoreDocument, type Checker } from "../verify/lexical";
import { SUBJECT_LABELS } from "../verify/subjects";
import { applyFix, currentText, neighbours, reviewItems, sameReading, suggestionsFor, uncertainInOrder, type ReviewItem } from "./session";

/**
 * Inline review, like a spell checker: uncertain words get a wavy underline
 * on the page; clicking one opens a small box to fix or confirm it. Nothing
 * forces the user through the words; for those who want it, Next/Previous
 * (→/←, Tab/Shift+Tab, or F7/Shift+F7 as in word processors) jump between them. Corrected words get a subtle
 * mark and can be changed again. A fix can also apply to other words OCR
 * read the same way, and re-checks the words around it.
 *
 * Editing: "Edit text" makes every word clickable, not just underlined ones.
 * Edited words are painted on the page in the matched font (editor/painter.ts);
 * "Show original" hides that. Undo/Redo (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y) step
 * through the changes made while the document is open.
 */
export interface UnderlineOptions {
  result: DocumentOcr;
  /** Saves the updated result; false if the document no longer exists. */
  save: (result: DocumentOcr) => Promise<boolean>;
  /** Current checks, for re-checking after a fix; without them, scores stay as they are. */
  checker?: () => Checker | null;
  /** Adds a word to the user's dictionary; offered for unknown words. */
  addWord?: (word: string) => Promise<boolean>;
  /** Learns from fixes, so suggestions improve (see verify/context.ts). */
  learn?: (fixes: { seen: string; fixed: string; prev?: string; next?: string }[]) => Promise<void>;
}

const LABEL = { low: "Low", medium: "Medium", "medium-high": "Fairly high", high: "High" } as const;

export function createUnderlines({ result: initial, save, checker, addWord, learn }: UnderlineOptions) {
  let result = initial;
  let visible = true;
  let host: HTMLDialogElement | null = null;
  /** Last word opened, so "Next" continues from there. */
  let last: ReviewItem | null = null;
  /** Word to open once its page has been drawn. */
  let pendingOpen: string | null = null;
  /** Every word clickable for editing, not only the underlined ones. */
  let editing = false;
  /** Edited words drawn on the page (off = the original scan). */
  let showEdits = true;
  /** Earlier and undone versions of the result, for Undo/Redo. */
  const history: DocumentOcr[] = [];
  const future: DocumentOcr[] = [];

  const count = h("span", { class: "check-count", "aria-live": "polite" });
  const toggle = h("button", { type: "button", class: "btn btn-small", "aria-pressed": "true" }, "Underlines on");
  const prevBtn = h("button", { type: "button", class: "btn btn-small", title: "Previous word to check (← or Shift+Tab)", "aria-label": "Previous word to check" }, "‹ Prev");
  const nextBtn = h("button", { type: "button", class: "btn btn-small", title: "Next word to check (→, Tab or F7)", "aria-label": "Next word to check" }, "Next ›");
  const subject = h("span", { class: "check-subject" });
  const editBtn = h("button", { type: "button", class: "btn btn-small", "aria-pressed": "false", title: "Click any word to change it" }, "Edit text");
  const originalBtn = h("button", { type: "button", class: "btn btn-small", "aria-pressed": "false", title: "Show the scan without your edits" }, "Show original");
  const cleanBtn = h("button", { type: "button", class: "btn btn-small", "aria-pressed": String(!!initial.look?.clean), title: "Remove static and background shading (logos, seals and signatures stay as scanned)" }, "Clean up");
  const straightBtn = h("button", { type: "button", class: "btn btn-small", "aria-pressed": String(!!initial.look?.straighten), title: "Turn the page so the text runs level, and level tilted lines" }, "Straighten");
  const undoBtn = h("button", { type: "button", class: "btn btn-small", title: "Undo (Ctrl+Z)", "aria-label": "Undo" }, "↶");
  const redoBtn = h("button", { type: "button", class: "btn btn-small", title: "Redo (Ctrl+Shift+Z)", "aria-label": "Redo" }, "↷");
  const tools = h("div", { class: "check-tools" }, subject, count, prevBtn, nextBtn, toggle, editBtn, cleanBtn, straightBtn, originalBtn, undoBtn, redoBtn);
  const refreshHistory = () => {
    undoBtn.disabled = history.length === 0;
    redoBtn.disabled = future.length === 0;
  };
  refreshHistory();
  const showSubject = () => {
    const names = (result.subjects ?? []).map((s) => SUBJECT_LABELS[s] ?? s);
    subject.textContent = names.length ? names.join(" · ") : "";
    subject.title = names.length ? `Looks like a ${names.join(" / ").toLowerCase()} document: suggestions favour its terms` : "";
  };
  showSubject();

  const refreshCount = () => {
    const n = reviewItems(result).length;
    count.textContent = n ? `${plural(n, "word")} to check` : "All words checked";
    count.classList.toggle("check-count-done", n === 0);
    nextBtn.disabled = prevBtn.disabled = n === 0;
  };
  refreshCount();
  const redecorate = () => host?.dispatchEvent(new Event("viewer:redecorate"));
  /** Redraws the page (with or without edits) and the underlines. */
  const repaint = () => host?.dispatchEvent(new Event("viewer:repaint"));

  editBtn.addEventListener("click", () => {
    editing = !editing;
    editBtn.setAttribute("aria-pressed", String(editing));
    redecorate();
  });
  originalBtn.addEventListener("click", () => {
    showEdits = !showEdits;
    originalBtn.setAttribute("aria-pressed", String(!showEdits));
    repaint();
  });

  /** Page look (clean up, straighten): saved with the document, not part of Undo/Redo. */
  const lookToggle = (btn: HTMLButtonElement, key: "clean" | "straighten") =>
    btn.addEventListener("click", async () => {
      const updated = { ...result, look: { ...result.look, [key]: !result.look?.[key] } };
      if (!(await save(updated))) return;
      result = updated;
      btn.setAttribute("aria-pressed", String(!!result.look?.[key]));
      host?.querySelector(".fix-box")?.remove();
      repaint();
    });
  lookToggle(cleanBtn, "clean");
  lookToggle(straightBtn, "straighten");

  /** Moves between versions (Undo/Redo); the version shown is saved. */
  async function travel(from: DocumentOcr[], to: DocumentOcr[]) {
    const popped = from.pop();
    if (!popped) return;
    const target = { ...popped, look: result.look }; // the page look isn't undone
    if (!(await save(target))) {
      from.push(popped);
      return;
    }
    to.push(result);
    result = target;
    host?.querySelector(".fix-box")?.remove();
    refreshCount();
    refreshHistory();
    repaint();
  }
  const undo = () => travel(history, future);
  const redo = () => travel(future, history);
  undoBtn.addEventListener("click", () => void undo());
  redoBtn.addEventListener("click", () => void redo());

  toggle.addEventListener("click", () => {
    visible = !visible;
    toggle.setAttribute("aria-pressed", String(visible));
    toggle.textContent = visible ? "Underlines on" : "Underlines off";
    redecorate();
  });

  /** Position of a word in reading order: [page, index on the page]. */
  const keyOf = (item: ReviewItem): [number, number] => {
    const page = result.pages.find((p) => p.index === item.page);
    return [item.page, page ? page.lines.flatMap((l) => l.wordIds).indexOf(item.wordId) : -1];
  };
  const compare = (a: [number, number], b: [number, number]) => a[0] - b[0] || a[1] - b[1];

  /** Opens the next (1) or previous (-1) word to check, wrapping around. False if there is none. */
  function step(dir: 1 | -1): boolean {
    const order = uncertainInOrder(result);
    if (!order.length) return false;
    let target: ReviewItem;
    if (!last) target = dir > 0 ? order[0]! : order.at(-1)!;
    else {
      const ref = keyOf(last);
      const candidates = order.filter((i) => compare(keyOf(i), ref) * dir > 0);
      target = (dir > 0 ? candidates[0] : candidates.at(-1)) ?? (dir > 0 ? order[0]! : order.at(-1)!);
    }
    pendingOpen = target.wordId;
    if (!visible) toggle.click();
    host?.dispatchEvent(new CustomEvent("viewer:goto", { detail: { page: target.page } }));
    return true;
  }
  const next = () => step(1);
  const previous = () => step(-1);
  nextBtn.addEventListener("click", next);
  prevBtn.addEventListener("click", previous);

  function decorate(pageIndex: number, layer: HTMLElement, size: { width: number; height: number }) {
    const stored = result.pages.find((p) => p.index === pageIndex);
    if (!stored || (!visible && !editing)) return;
    // Straightened: the words sit where the page drew them.
    const page = showEdits && result.look?.straighten ? straightenPage(stored) : stored;
    const f = size.width / page.widthPx;
    for (const w of page.words) {
      const bucket = bucketFor(w.scores.final);
      const uncertain = w.review === "pending" && bucket !== "high";
      const corrected = w.review === "corrected";
      if (!visible || (!uncertain && !corrected)) {
        if (editing) layer.append(editMark(pageIndex, w, f));
        continue;
      }
      const hint = uncertain && w.suggestions?.[0] ? `. Did you mean “${w.suggestions[0]}”?` : "";
      const label = uncertain
        ? `Check “${w.ocrText}” (${LABEL[bucket].toLowerCase()} confidence, ${Math.round(w.scores.final * 100)}%)${hint}`
        : `Corrected: “${w.ocrText}” → “${currentText(w)}”`;
      const mark = h("button", {
        type: "button",
        class: uncertain ? `mark mark-${bucket}` : "mark mark-corrected",
        title: label,
        "aria-label": label,
        "data-word": w.id,
      });
      mark.style.left = `${w.bbox.x * f}px`;
      mark.style.top = `${w.bbox.y * f}px`;
      mark.style.width = `${w.bbox.width * f}px`;
      mark.style.height = `${w.bbox.height * f}px`;
      mark.addEventListener("click", (e) => {
        e.stopPropagation();
        openFix(layer, mark, pageIndex, w);
      });
      layer.append(mark);
      if (pendingOpen === w.id) {
        pendingOpen = null;
        queueMicrotask(() => {
          mark.scrollIntoView({ block: "center", inline: "nearest" });
          openFix(layer, mark, pageIndex, w);
        });
      }
    }
  }

  function openFix(layer: HTMLElement, mark: HTMLElement, pageIndex: number, word: Word) {
    layer.querySelector(".fix-box")?.remove();
    last = { page: pageIndex, wordId: word.id };
    const bucket = bucketFor(word.scores.final);
    const same = sameReading(result, last);
    const alsoBox = h("input", { type: "checkbox", checked: true });
    const also = same.length
      ? h("label", { class: "fix-also" }, alsoBox, ` Also change ${plural(same.length, "other word")} read as “${word.ocrText}”`)
      : null;
    const input = h("input", { type: "text", class: "fix-input", "aria-label": "Correct text", autocomplete: "off", spellcheck: "false" });
    input.value = currentText(word);
    const error = h("p", { class: "fix-error", role: "alert" });
    const ok = h("button", { type: "submit", class: "btn btn-small btn-primary" }, "OK");
    const cancel = h("button", { type: "button", class: "btn btn-small" }, "Cancel");
    // For names and terms the word list doesn't know: never underline them again.
    const addBtn = h("button", { type: "button", class: "btn btn-small fix-learn" }, "Add to dictionary");
    const showLearn = () => {
      const c = checker?.();
      addBtn.hidden = !addWord || !c || checkToken(input.value, c.dict) !== "unknown";
      addBtn.textContent = `Add “${input.value.trim()}” to dictionary`;
    };
    input.addEventListener("input", showLearn);
    // Suggestions from the dictionary and context; Alt+1–3 or a click puts one in the box.
    const suggestions = suggestionsFor(result, last, checker?.()).map((a, i) => {
      const b = h("button", { type: "button", class: "btn btn-small fix-suggestion", title: `Alt+${i + 1}` }, a);
      b.addEventListener("click", () => {
        input.value = a;
        showLearn();
        input.focus();
      });
      return b;
    });
    input.addEventListener("keydown", (e) => {
      if (e.altKey && /^[1-3]$/.test(e.key)) {
        e.preventDefault();
        suggestions[Number(e.key) - 1]?.click();
      }
    });
    const box = h(
      "form",
      { class: "fix-box", "aria-label": `Fix “${word.ocrText}”` },
      h("p", { class: "fix-read" }, `Read as “${word.ocrText}”`, h("span", { class: `bucket bucket-${bucket}` }, `${LABEL[bucket]} ${Math.round(word.scores.final * 100)}%`)),
      input,
      suggestions.length ? h("div", { class: "fix-suggestions", "aria-label": "Suggestions" }, h("span", { class: "fix-did" }, "Did you mean"), ...suggestions) : null,
      also,
      error,
      h("div", { class: "fix-actions" }, addBtn, cancel, ok),
      h("p", { class: "fix-hint" }, "Enter keeps what's typed · Alt+1–3 picks a suggestion · Esc cancels · Tab next"),
    );
    // Under the word, kept inside the page.
    const top = mark.offsetTop + mark.offsetHeight + 6;
    box.style.top = `${top}px`;
    box.style.left = `${Math.max(0, Math.min(mark.offsetLeft, layer.clientWidth - 300))}px`;

    // Phones: the box is a sheet at the bottom of the screen (CSS); keep it above the
    // on-screen keyboard and the word visible above it.
    const stopSheet = narrow() ? followKeyboard(box) : () => {};

    const closeBox = () => {
      stopSheet();
      box.remove();
      mark.isConnected ? mark.focus() : layer.closest<HTMLElement>(".viewer-scroll")?.focus();
    };
    cancel.addEventListener("click", closeBox);
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault(); // close the box, not the viewer
        e.stopPropagation();
        closeBox();
      }
    });
    box.addEventListener("click", (e) => e.stopPropagation());
    async function commit(text: string, learnWord: boolean) {
      box.inert = true;
      try {
        if (learnWord && addWord) await addWord(text);
        const items = [{ page: pageIndex, wordId: word.id }, ...(also && alsoBox.checked ? same : [])];
        // Learn from the fix first, so the re-check below already uses it.
        const changed = items.map((it) => ({ it, seen: result.pages.find((p) => p.index === it.page)!.words.find((x) => x.id === it.wordId)!.ocrText }));
        if (learn) await learn(changed.filter((c) => c.seen !== text).map((c) => ({ seen: c.seen, fixed: text, ...neighbours(result, c.it) })));
        const c = checker?.() ?? null;
        let updated = applyFix(result, items, text, c);
        // A new dictionary word may appear anywhere: re-check the whole document.
        if (learnWord && c) updated = await rescoreDocument(updated, c);
        if (!(await save(updated))) return void (error.textContent = "This document was deleted.");
        history.push(result);
        future.length = 0;
        result = updated;
        refreshCount();
        refreshHistory();
        showSubject();
        const scroller = layer.closest<HTMLElement>(".viewer-scroll");
        repaint();
        scroller?.focus();
      } catch (err) {
        console.error(err);
        error.textContent = "Couldn't save. Try again.";
      } finally {
        box.inert = false;
      }
    }
    const read = () => {
      const text = input.value.trim();
      if (!text) error.textContent = "Type the word as it appears.";
      return text;
    };
    box.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = read();
      if (text) void commit(text, false);
    });
    addBtn.addEventListener("click", () => {
      const text = read();
      if (text) void commit(text, true);
    });
    layer.append(box);
    showLearn();
    input.focus();
    input.select();
    if (narrow()) keepAboveSheet(mark, box);
  }

  /** A plain, invisible button over a word, for "Edit text". */
  function editMark(pageIndex: number, w: Word, f: number) {
    const label = `Edit “${currentText(w)}”`;
    const mark = h("button", { type: "button", class: "mark mark-edit", title: label, "aria-label": label, "data-word": w.id });
    mark.style.left = `${w.bbox.x * f}px`;
    mark.style.top = `${w.bbox.y * f}px`;
    mark.style.width = `${w.bbox.width * f}px`;
    mark.style.height = `${w.bbox.height * f}px`;
    mark.addEventListener("click", (e) => {
      e.stopPropagation();
      openFix(mark.parentElement as HTMLElement, mark, pageIndex, w);
    });
    return mark;
  }

  return {
    tools,
    decorate,
    /** The result as it is now (with the latest fixes). */
    current: () => result,
    /** False while "Show original" is on. */
    showingEdits: () => showEdits,
    /** Connects to the viewer dialog so fixes can redraw the underlines. */
    attach(dialog: HTMLDialogElement) {
      host = dialog;
      // Keys for moving between words. On the document, not the dialog's
      // toolbar: there Tab keeps its usual meaning so the buttons stay reachable.
      dialog.addEventListener("keydown", (e) => {
        const target = e.target as HTMLElement;
        const inField = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !inField) {
          const k = e.key.toLowerCase();
          if (k === "z" || k === "y") {
            e.preventDefault();
            void (k === "y" || e.shiftKey ? redo() : undo());
          }
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const onPage = !!target.closest(".viewer-scroll");
        const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
        let dir: 1 | -1 | 0 = 0;
        if (e.key === "F7") dir = e.shiftKey ? -1 : 1;
        else if (e.key === "Tab" && onPage) dir = e.shiftKey ? -1 : 1;
        else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !typing && visible) dir = e.key === "ArrowRight" ? 1 : -1;
        if (!dir) return;
        // With nothing left to check, keys keep their usual meaning (arrows turn pages).
        if (step(dir)) {
          e.preventDefault();
          e.stopPropagation(); // the viewer's own arrow-key page turning
        }
      });
      // Clicking the page outside a box closes it.
      dialog.addEventListener("click", (e) => {
        // (Not on the word buttons or Next/Previous, which open a box themselves.)
        if (!(e.target as Element).closest(".fix-box, .mark, .check-tools")) dialog.querySelector(".fix-box")?.remove();
      });
    },
  };
}

/** Phone-sized screen: the fix box is a bottom sheet. Matches the CSS breakpoint. */
const narrow = () => matchMedia("(max-width: 640px)").matches;

/** Lifts a bottom sheet above the on-screen keyboard (iOS overlays the keyboard on the page). */
function followKeyboard(box: HTMLElement): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  const place = () => {
    if (!box.isConnected) return stop();
    box.style.setProperty("--keyboard", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
  };
  const stop = () => {
    vv.removeEventListener("resize", place);
    vv.removeEventListener("scroll", place);
  };
  vv.addEventListener("resize", place);
  vv.addEventListener("scroll", place);
  place();
  return stop;
}

/** Scrolls the page so the word sits in the part of the screen the sheet doesn't cover. */
function keepAboveSheet(mark: HTMLElement, box: HTMLElement) {
  const scroller = mark.closest<HTMLElement>(".viewer-scroll");
  if (!scroller) return;
  requestAnimationFrame(() => {
    const view = scroller.getBoundingClientRect();
    const visibleBottom = Math.min(view.bottom, box.getBoundingClientRect().top);
    const target = view.top + Math.max(16, (visibleBottom - view.top) / 3);
    const m = mark.getBoundingClientRect();
    const offside = m.left < view.left || m.right > view.right;
    scroller.scrollBy({ top: m.top - target, left: offside ? m.left - view.left - 16 : 0 });
  });
}
