import { bucketFor } from "../core/confidence";
import type { DocumentOcr, Word } from "../core/types";
import { h, plural } from "../ui/dom";
import type { Dictionary } from "../verify/lexical";
import { applyFix, currentText, reviewItems, sameReading, uncertainInOrder, type ReviewItem } from "./session";

/**
 * Inline review, like a spell checker: uncertain words get a wavy underline
 * on the page; clicking one opens a small box to fix or confirm it. Nothing
 * forces the user through the words; "Next" (or F7, as in word processors)
 * jumps to the next one for those who want it. Corrected words get a subtle
 * mark and can be changed again. A fix can also apply to other words OCR
 * read the same way, and re-checks the words around it.
 */
export interface UnderlineOptions {
  result: DocumentOcr;
  /** Saves the updated result; false if the document no longer exists. */
  save: (result: DocumentOcr) => Promise<boolean>;
  /** Word list for re-checking after a fix; without it, scores stay as they are. */
  dictionary?: Dictionary | null;
}

const LABEL = { low: "Low", medium: "Medium", "medium-high": "Fairly high", high: "High" } as const;

export function createUnderlines({ result: initial, save, dictionary }: UnderlineOptions) {
  let result = initial;
  let visible = true;
  let host: HTMLDialogElement | null = null;
  /** Last word opened, so "Next" continues from there. */
  let last: ReviewItem | null = null;
  /** Word to open once its page has been drawn. */
  let pendingOpen: string | null = null;

  const count = h("span", { class: "check-count", "aria-live": "polite" });
  const toggle = h("button", { type: "button", class: "btn btn-small", "aria-pressed": "true" }, "Underlines on");
  const nextBtn = h("button", { type: "button", class: "btn btn-small", title: "Next word to check (F7)" }, "Next");
  const tools = h("div", { class: "check-tools" }, count, nextBtn, toggle);

  const refreshCount = () => {
    const n = reviewItems(result).length;
    count.textContent = n ? `${plural(n, "word")} to check` : "All words checked";
    count.classList.toggle("check-count-done", n === 0);
    nextBtn.disabled = n === 0;
  };
  refreshCount();
  const redecorate = () => host?.dispatchEvent(new Event("viewer:redecorate"));

  toggle.addEventListener("click", () => {
    visible = !visible;
    toggle.setAttribute("aria-pressed", String(visible));
    toggle.textContent = visible ? "Underlines on" : "Underlines off";
    redecorate();
  });

  function next() {
    const order = uncertainInOrder(result);
    if (!order.length) return;
    const at = last ? order.findIndex((i) => i.page > last!.page || (i.page === last!.page && isAfter(i, last!))) : 0;
    const target = order[at < 0 ? 0 : at]!; // wraps around to the first
    pendingOpen = target.wordId;
    if (!visible) toggle.click();
    host?.dispatchEvent(new CustomEvent("viewer:goto", { detail: { page: target.page } }));
  }
  /** True if `i` comes after `ref` on the same page, in reading order. */
  const isAfter = (i: ReviewItem, ref: ReviewItem) => {
    const page = result.pages.find((p) => p.index === ref.page)!;
    const ids = page.lines.flatMap((l) => l.wordIds);
    return ids.indexOf(i.wordId) > ids.indexOf(ref.wordId);
  };
  nextBtn.addEventListener("click", next);

  function decorate(pageIndex: number, layer: HTMLElement, size: { width: number; height: number }) {
    const page = result.pages.find((p) => p.index === pageIndex);
    if (!page || !visible) return;
    const f = size.width / page.widthPx;
    for (const w of page.words) {
      const bucket = bucketFor(w.scores.final);
      const uncertain = w.review === "pending" && bucket !== "high";
      const corrected = w.review === "corrected";
      if (!uncertain && !corrected) continue;
      const label = uncertain
        ? `Check “${w.ocrText}” (${LABEL[bucket].toLowerCase()} confidence, ${Math.round(w.scores.final * 100)}%)`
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
    const suggestions = word.alternatives.slice(0, 3).map((a) => {
      const b = h("button", { type: "button", class: "btn btn-small" }, a);
      b.addEventListener("click", () => ((input.value = a), input.focus()));
      return b;
    });
    const box = h(
      "form",
      { class: "fix-box", "aria-label": `Fix “${word.ocrText}”` },
      h("p", { class: "fix-read" }, `Read as “${word.ocrText}”`, h("span", { class: `bucket bucket-${bucket}` }, `${LABEL[bucket]} ${Math.round(word.scores.final * 100)}%`)),
      input,
      suggestions.length ? h("div", { class: "fix-suggestions" }, ...suggestions) : null,
      also,
      error,
      h("div", { class: "fix-actions" }, cancel, ok),
      h("p", { class: "fix-hint" }, "Enter keeps what's typed · Esc cancels · F7 next"),
    );
    // Under the word, kept inside the page.
    const top = mark.offsetTop + mark.offsetHeight + 6;
    box.style.top = `${top}px`;
    box.style.left = `${Math.max(0, Math.min(mark.offsetLeft, layer.clientWidth - 300))}px`;

    const closeBox = () => {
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
    box.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return void (error.textContent = "Type the word as it appears.");
      void (async () => {
        box.inert = true;
        try {
          const items = [{ page: pageIndex, wordId: word.id }, ...(also && alsoBox.checked ? same : [])];
          const updated = applyFix(result, items, text, dictionary);
          if (!(await save(updated))) return void (error.textContent = "This document was deleted.");
          result = updated;
          refreshCount();
          const scroller = layer.closest<HTMLElement>(".viewer-scroll");
          redecorate();
          scroller?.focus();
        } catch (err) {
          console.error(err);
          error.textContent = "Couldn't save. Try again.";
        } finally {
          box.inert = false;
        }
      })();
    });
    layer.append(box);
    input.focus();
    input.select();
  }

  return {
    tools,
    decorate,
    /** Connects to the viewer dialog so fixes can redraw the underlines. */
    attach(dialog: HTMLDialogElement) {
      host = dialog;
      dialog.addEventListener("keydown", (e) => {
        if (e.key === "F7") {
          e.preventDefault();
          next();
        }
      });
      // Clicking the page outside a box closes it.
      dialog.addEventListener("click", (e) => {
        if (!(e.target as Element).closest(".fix-box")) dialog.querySelector(".fix-box")?.remove();
      });
    },
  };
}
