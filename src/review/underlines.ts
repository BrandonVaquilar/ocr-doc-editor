import { bucketFor } from "../core/confidence";
import type { DocumentOcr, Line, PageOcr, Word } from "../core/types";
import { buttonGroup, h, plural } from "../ui/dom";
import { straightenPage } from "../layout/straighten";
import { checkToken, rescoreDocument, scorePage, type Checker } from "../verify/lexical";
import { SUBJECT_LABELS } from "../verify/subjects";
import { applyLine, findLine, lineText, linesToCheck, removeWords, uncertainIn, wordsOf, type LineItem } from "./lines";
import { applyFix, currentText, neighbours, sameReading, suggestionsFor, type ReviewItem } from "./session";

/**
 * Inline review, like a spell checker: uncertain words get a wavy underline
 * on the page; clicking one opens its whole line to fix in one go (see
 * lines.ts), with the line's uncertain words and their suggestions listed.
 * Nothing forces the user through the lines; for those who want it,
 * Next/Previous (→/←, Tab/Shift+Tab, or F7/Shift+F7 as in word processors)
 * jump between lines with words to check. Corrected words get a subtle mark
 * and can be changed again. A fix can also apply to other words OCR read the
 * same way, and re-checks the words around it.
 *
 * Editing: "Edit text" makes every line clickable, not just underlined words.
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
  /** Last line opened, so "Next" continues from there. */
  let last: LineItem | null = null;
  /** Line to open once its page has been drawn. */
  let pendingOpen: string | null = null;
  /** Every word clickable for editing, not only the underlined ones. */
  let editing = false;
  /** Edited words drawn on the page (off = the original scan). */
  let showEdits = true;
  /** Earlier and undone versions of the result, for Undo/Redo. */
  const history: DocumentOcr[] = [];
  const future: DocumentOcr[] = [];

  const count = h("span", { class: "check-count", "aria-live": "polite" });
  const toggle = h("button", { type: "button", class: "btn btn-small", "aria-pressed": "true", title: "Underline the words to check" }, "Underlines");
  const prevBtn = h("button", { type: "button", class: "btn btn-small", title: "Previous line to check (← or Shift+Tab)", "aria-label": "Previous line to check" }, "‹ Prev");
  const nextBtn = h("button", { type: "button", class: "btn btn-small", title: "Next line to check (→, Tab or F7)", "aria-label": "Next line to check" }, "Next ›");
  const subject = h("span", { class: "check-subject" });
  const editBtn = h("button", { type: "button", class: "btn btn-small", "aria-pressed": "false", title: "Click any line to change it" }, "Edit text");
  const originalBtn = h("button", { type: "button", class: "btn btn-small", "aria-pressed": "false", title: "Show the scan without your edits" }, "Show original");
  const cleanBtn = h("button", { type: "button", class: "btn btn-small", "aria-pressed": String(!!initial.look?.clean), title: "Remove static and background shading (logos, seals and signatures stay as scanned)" }, "Clean up");
  const straightBtn = h("button", { type: "button", class: "btn btn-small", "aria-pressed": String(!!initial.look?.straighten), title: "Turn the page so the text runs level, and level tilted lines" }, "Straighten");
  const undoBtn = h("button", { type: "button", class: "btn btn-small", title: "Undo (Ctrl+Z)", "aria-label": "Undo" }, "↶");
  const redoBtn = h("button", { type: "button", class: "btn btn-small", title: "Redo (Ctrl+Shift+Z)", "aria-label": "Redo" }, "↷");
  const tools = h(
    "div",
    { class: "check-tools" },
    subject,
    count,
    buttonGroup("Lines to check", prevBtn, nextBtn),
    buttonGroup("Show", toggle, editBtn, originalBtn),
    buttonGroup("Page look", cleanBtn, straightBtn),
    buttonGroup("History", undoBtn, redoBtn),
  );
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
    const n = linesToCheck(result).length;
    count.textContent = n ? `${plural(n, "line")} to check` : "All lines checked";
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
    redecorate();
  });

  /** Position of a line in reading order: [page, index on the page]. */
  const keyOf = (item: LineItem): [number, number] => {
    const page = result.pages.find((p) => p.index === item.page);
    return [item.page, page ? page.lines.findIndex((l) => l.id === item.lineId) : -1];
  };
  const compare = (a: [number, number], b: [number, number]) => a[0] - b[0] || a[1] - b[1];

  /** The next (1) or previous (-1) line to check after the last one opened, wrapping around; null if none is left. */
  function stepTarget(dir: 1 | -1): LineItem | null {
    const order = linesToCheck(result);
    if (!order.length) return null;
    if (!last) return dir > 0 ? order[0]! : order.at(-1)!;
    const ref = keyOf(last);
    const candidates = order.filter((i) => compare(keyOf(i), ref) * dir > 0);
    return (dir > 0 ? candidates[0] : candidates.at(-1)) ?? (dir > 0 ? order[0]! : order.at(-1)!);
  }

  /** Opens the next (1) or previous (-1) line to check, wrapping around. False if there is none. */
  function step(dir: 1 | -1): boolean {
    const target = stepTarget(dir);
    if (!target) return false;
    pendingOpen = target.lineId;
    if (!visible) toggle.click();
    host?.dispatchEvent(new CustomEvent("viewer:goto", { detail: { page: target.page } }));
    return true;
  }
  const next = () => step(1);
  const previous = () => step(-1);
  nextBtn.addEventListener("click", next);
  prevBtn.addEventListener("click", previous);

  const place = (el: HTMLElement, b: { x: number; y: number; width: number; height: number }, f: number) => {
    el.style.left = `${b.x * f}px`;
    el.style.top = `${b.y * f}px`;
    el.style.width = `${b.width * f}px`;
    el.style.height = `${b.height * f}px`;
  };

  function decorate(pageIndex: number, layer: HTMLElement, size: { width: number; height: number }) {
    const stored = result.pages.find((p) => p.index === pageIndex);
    if (!stored || (!visible && !editing)) return;
    // Straightened: the words sit where the page drew them.
    const page = showEdits && result.look?.straighten ? straightenPage(stored) : stored;
    const f = size.width / page.widthPx;
    // "Edit text": every line is a target (under the word underlines, which open the same line).
    if (editing) for (const line of page.lines) if (lineText(page, line)) layer.append(lineMark(pageIndex, page, line, f));
    if (visible)
      for (const w of page.words) {
        const bucket = bucketFor(w.scores.final);
        const uncertain = w.review === "pending" && bucket !== "high";
        if (!uncertain && w.review !== "corrected") continue;
        const hint = uncertain && w.suggestions?.[0] ? `. Did you mean “${w.suggestions[0]}”?` : "";
        const label = uncertain
          ? `Check “${w.ocrText}” (${LABEL[bucket].toLowerCase()} confidence, ${Math.round(w.scores.final * 100)}%)${hint}`
          : `Corrected: “${w.ocrText}” → “${currentText(w)}”`;
        const mark = h("button", { type: "button", class: uncertain ? `mark mark-${bucket}` : "mark mark-corrected", title: label, "aria-label": label, "data-word": w.id, "data-line": w.lineId });
        place(mark, w.bbox, f);
        mark.addEventListener("click", (e) => {
          e.stopPropagation();
          openLine(layer, mark, { page: pageIndex, lineId: w.lineId });
        });
        layer.append(mark);
      }
    if (pendingOpen && page.lines.some((l) => l.id === pendingOpen)) {
      const lineId = pendingOpen;
      pendingOpen = null;
      const anchor = layer.querySelector<HTMLElement>(`.mark[data-line="${CSS.escape(lineId)}"]:not(.mark-corrected)`) ?? layer.querySelector<HTMLElement>(`.mark[data-line="${CSS.escape(lineId)}"]`);
      if (anchor)
        queueMicrotask(() => {
          anchor.scrollIntoView({ block: "center", inline: "nearest" });
          openLine(layer, anchor, { page: pageIndex, lineId });
        });
    }
  }

  /** The fix box for a whole line: its text to edit, and its uncertain words with suggestions. */
  function openLine(layer: HTMLElement, anchor: HTMLElement, item: LineItem) {
    layer.querySelector(".fix-box")?.remove();
    const found = findLine(result, item);
    if (!found) return;
    last = item;
    const { page, line } = found;
    const words = wordsOf(page, line);
    const doubtful = uncertainIn(page, line);
    const c0 = checker?.() ?? null;

    // A text area that wraps, so the whole line is in view; Enter saves (a line has no line breaks).
    const input = h("textarea", { class: "fix-input fix-line-input", "aria-label": "Line text", rows: "1", autocomplete: "off", spellcheck: "false" });
    input.value = lineText(page, line);
    const fit = () => {
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight + 4}px`;
    };
    input.addEventListener("input", () => {
      if (/\n/.test(input.value)) input.value = input.value.replace(/\s*\n\s*/g, " "); // pasted line breaks
      fit();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        box.requestSubmit();
      }
    });
    const error = h("p", { class: "fix-error", role: "alert" });
    const ok = h("button", { type: "submit", class: "btn btn-small btn-primary" }, "OK");
    const cancel = h("button", { type: "button", class: "btn btn-small" }, "Cancel");
    let addedWords = false;

    /** Puts `text` in place of word `w` in the line being typed (where it is, as far as it can be found). */
    const replaceWord = (w: Word, text: string) => {
      const was = currentText(w);
      const at = words.slice(0, words.indexOf(w)).map(currentText).filter(Boolean).join(" ").length;
      const re = new RegExp(`(^|\\s)${was.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`, "g");
      let best: RegExpExecArray | null = null;
      for (let m = re.exec(input.value); m; m = re.exec(input.value)) if (!best || Math.abs(m.index - at) < Math.abs(best.index - at)) best = m;
      if (!best) return void (error.textContent = `“${was}” isn't in the line any more: type the change instead.`);
      const start = best.index + best[1]!.length;
      input.value = input.value.slice(0, start) + text + input.value.slice(start + was.length);
      error.textContent = "";
      showTypedNew();
      fit();
      input.focus();
      input.setSelectionRange(start, start + text.length);
    };
    let firstSuggestions: HTMLButtonElement[] = [];
    const rows = doubtful.map((w, wi) => {
      const bucket = bucketFor(w.scores.final);
      const chips = suggestionsFor(result, { page: item.page, wordId: w.id }, c0).map((a, i) => {
        const b = h("button", { type: "button", class: "btn btn-small fix-suggestion", title: wi === 0 ? `Alt+${i + 1}` : `Use “${a}”` }, a);
        b.addEventListener("click", () => replaceWord(w, a));
        return b;
      });
      if (wi === 0) firstSuggestions = chips;
      // Names and terms the word list doesn't know: never underline them again.
      const add = addWord && c0 && checkToken(w.ocrText, c0.dict) === "unknown" ? h("button", { type: "button", class: "btn btn-small fix-learn" }, `Add “${w.ocrText}” to dictionary`) : null;
      add?.addEventListener("click", async () => {
        add.disabled = true;
        if (await addWord!(w.ocrText)) {
          addedWords = true;
          add.textContent = `“${w.ocrText}” added`;
        } else add.disabled = false;
      });
      const notText = h("button", { type: "button", class: "btn btn-small fix-not-text", title: "Part of a picture, a mark or the background, not a word: stop underlining it (the page isn't changed)" }, "Not text");
      notText.addEventListener("click", () => void dropWords([w.id]));
      return h(
        "div",
        { class: "fix-word" },
        h("span", { class: "fix-word-read" }, `“${w.ocrText}”`),
        h("span", { class: `bucket bucket-${bucket}` }, `${LABEL[bucket]} ${Math.round(w.scores.final * 100)}%`),
        chips.length ? h("span", { class: "fix-did" }, "Did you mean") : null,
        ...chips,
        add,
        notText,
      );
    });
    input.addEventListener("keydown", (e) => {
      if (e.altKey && /^[1-3]$/.test(e.key)) {
        e.preventDefault();
        firstSuggestions[Number(e.key) - 1]?.click();
      }
    });

    // Names typed into the line that the word list doesn't know: offered for the dictionary too.
    const typedNew = h("div", { class: "fix-new-words" });
    const offered = new Set(doubtful.map((w) => w.ocrText));
    const added = new Set<string>();
    const showTypedNew = () => {
      const c = checker?.();
      const unknown = !addWord || !c ? [] : [...new Set(input.value.split(/\s+/).filter((t) => t && !offered.has(t) && checkToken(t, c.dict) === "unknown"))];
      typedNew.replaceChildren(
        ...unknown.map((t) => {
          const b = h("button", { type: "button", class: "btn btn-small fix-learn", disabled: added.has(t) }, added.has(t) ? `“${t}” added` : `Add “${t}” to dictionary`);
          b.addEventListener("click", async () => {
            b.disabled = true;
            if (await addWord!(t)) {
              added.add(t);
              addedWords = true;
              b.textContent = `“${t}” added`;
            } else b.disabled = false;
          });
          return b;
        }),
      );
    };
    input.addEventListener("input", showTypedNew);

    // The whole line isn't text (e.g. OCR read a picture as a line of words).
    const lineNotText = h("button", { type: "button", class: "btn btn-small fix-not-text fix-line-not-text", title: "This line is part of a picture or the background, not text: remove it from the text (the page isn't changed)" }, "Line is not text");
    lineNotText.addEventListener("click", () => void dropWords(line.wordIds));
    /** Takes words out of the result ("Not text"), as one Undo step. */
    async function dropWords(ids: readonly string[]) {
      box.inert = true;
      try {
        const c = checker?.() ?? null;
        let updated = removeWords(result, item.page, ids);
        if (c) updated = { ...updated, pages: updated.pages.map((p) => (p.index === item.page ? { ...p, words: scorePage(p.lines, p.words, c.dict, c.smart?.(updated)) } : p)) };
        if (!(await save(updated))) return void (error.textContent = "This document was deleted.");
        history.push(result);
        future.length = 0;
        result = updated;
        refreshCount();
        refreshHistory();
        closeBox();
        repaint();
      } catch (err) {
        console.error(err);
        error.textContent = "Couldn't save. Try again.";
      } finally {
        box.inert = false;
      }
    }

    // Other places OCR read the same way as a word here: likely the same misreading.
    const inLine = new Set(line.wordIds);
    const sameAs = (wordId: string): ReviewItem[] => sameReading(result, { page: item.page, wordId }).filter((o) => !(o.page === item.page && inLine.has(o.wordId)));
    const sameCount = doubtful.reduce((n, w) => n + sameAs(w.id).length, 0);
    const alsoBox = h("input", { type: "checkbox", checked: true });
    const also = sameCount ? h("label", { class: "fix-also" }, alsoBox, ` Also fix ${plural(sameCount, "other place")} read the same way`) : null;

    const box = h(
      "form",
      { class: "fix-box fix-line", "aria-label": `Fix line: “${lineText(page, line)}”` },
      h("p", { class: "fix-read" }, doubtful.length ? `Line with ${plural(doubtful.length, "word")} to check` : "Edit the line"),
      line.handwritten ? h("p", { class: "fix-handwritten" }, "Handwritten line: read by the handwriting model. Compare it with the scan.") : null,
      scanOf(layer, item, doubtful[0]?.id),
      input,
      rows.length ? h("div", { class: "fix-words", "aria-label": "Words to check" }, ...rows) : null,
      typedNew,
      also,
      error,
      h("div", { class: "fix-actions" }, lineNotText, cancel, ok),
      h("p", { class: "fix-hint" }, "Enter saves and goes to the next line to check · empty removes the line · Alt+1–3 picks a suggestion · Esc cancels"),
    );

    // Phones: the box is a sheet at the bottom of the screen (CSS); keep it above the
    // on-screen keyboard and the line visible above it.
    const stopSheet = narrow() ? followKeyboard(box) : () => {};
    const closeBox = () => {
      stopSheet();
      box.remove();
      anchor.isConnected ? anchor.focus() : layer.closest<HTMLElement>(".viewer-scroll")?.focus();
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

    async function commit(typed: string) {
      box.inert = true;
      try {
        // Learn from the changed words first, so the re-check below already uses it.
        const { changes } = applyLine(result, item, typed, null);
        if (learn && changes.length) await learn(changes.map((ch) => ({ seen: ch.seen, fixed: ch.fixed, ...neighbours(result, { page: item.page, wordId: ch.wordId }) })));
        const c = checker?.() ?? null;
        let updated = applyLine(result, item, typed, c).result;
        if (also && alsoBox.checked)
          for (const ch of changes) {
            const others = sameAs(ch.wordId);
            if (others.length) updated = applyFix(updated, others, ch.fixed, c);
          }
        // A new dictionary word may appear anywhere: re-check the whole document.
        if (addedWords && c) updated = await rescoreDocument(updated, c);
        if (!(await save(updated))) return void (error.textContent = "This document was deleted.");
        history.push(result);
        future.length = 0;
        result = updated;
        refreshCount();
        refreshHistory();
        showSubject();
        const scroller = layer.closest<HTMLElement>(".viewer-scroll");
        stopSheet();
        // On to the next line to check: opened when this page is redrawn, or by going to its page. None left: back to the page.
        const target = stepTarget(1);
        if (target) {
          pendingOpen = target.lineId;
          if (!visible) {
            visible = true;
            toggle.setAttribute("aria-pressed", "true");
          }
        }
        if (target && target.page !== item.page) host?.dispatchEvent(new CustomEvent("viewer:goto", { detail: { page: target.page } }));
        else repaint();
        if (!target) scroller?.focus();
      } catch (err) {
        console.error(err);
        error.textContent = "Couldn't save. Try again.";
      } finally {
        box.inert = false;
      }
    }
    box.addEventListener("submit", (e) => {
      e.preventDefault();
      // Empty: the whole line is removed from the page (Undo brings it back).
      void commit(input.value.trim());
    });

    layer.append(box);
    fit();
    // Under the line, kept inside the page.
    const lineBottom = Math.max(...[...layer.querySelectorAll<HTMLElement>(`[data-line="${CSS.escape(item.lineId)}"]`)].map((m) => m.offsetTop + m.offsetHeight), anchor.offsetTop + anchor.offsetHeight);
    box.style.top = `${lineBottom + 6}px`;
    box.style.left = `${Math.max(0, Math.min(anchor.offsetLeft, layer.clientWidth - box.offsetWidth))}px`;
    input.focus();
    // Ready to retype the first word to check.
    const first = doubtful[0];
    if (first) {
      const at = words.slice(0, words.indexOf(first)).map(currentText).filter(Boolean).join(" ").length;
      const start = at ? at + 1 : 0;
      input.setSelectionRange(start, start + currentText(first).length);
    } else input.select();
    if (narrow()) keepAboveSheet(anchor, box);
  }

  /**
   * The scanned line, cut from the page on screen, with the word to check
   * highlighted: what OCR read, in view while typing (on phones the keyboard
   * covers the page). Long lines scroll sideways, starting at that word.
   */
  function scanOf(layer: HTMLElement, item: LineItem, focusWordId?: string): HTMLElement | null {
    const stored = result.pages.find((p) => p.index === item.page);
    const onScreen = layer.parentElement?.querySelector<HTMLCanvasElement>(".viewer-canvas");
    if (!stored || !onScreen?.width) return null;
    const page = showEdits && result.look?.straighten ? straightenPage(stored) : stored;
    const line = page.lines.find((l) => l.id === item.lineId);
    if (!line) return null;
    const padY = line.bbox.height * 0.35, padX = 12;
    const box = { x: Math.max(0, line.bbox.x - padX), y: Math.max(0, line.bbox.y - padY), width: line.bbox.width + 2 * padX, height: line.bbox.height + 2 * padY };
    const cssH = narrow() ? 52 : 60;
    const cssW = (box.width / box.height) * cssH;
    const dpr = window.devicePixelRatio || 1;
    const canvas = h("canvas", { class: "fix-scan-image", role: "img", "aria-label": `The scanned line: ${lineText(stored, stored.lines.find((l) => l.id === item.lineId)!)}` });
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const word = focusWordId ? page.words.find((w) => w.id === focusWordId) : undefined;
    const s = canvas.width / box.width; // preview px per page px
    /** Draws the line from a drawing of the whole page (any scale), and highlights the word to check. */
    const drawFrom = (source: HTMLCanvasElement) => {
      const k = source.width / page.widthPx;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, box.x * k, box.y * k, box.width * k, box.height * k, 0, 0, canvas.width, canvas.height);
      if (word) {
        ctx.fillStyle = "rgb(255 200 0 / 0.3)";
        ctx.fillRect((word.bbox.x - box.x) * s - 2 * dpr, (word.bbox.y - box.y) * s - 2 * dpr, word.bbox.width * s + 4 * dpr, word.bbox.height * s + 4 * dpr);
      }
    };
    // Right away from the page on screen, then sharp from the page at full resolution.
    drawFrom(onScreen);
    host?.dispatchEvent(new CustomEvent("viewer:closeup", { detail: { page: item.page, unitsToPx: stored.dpi ? stored.dpi / 72 : 1, done: drawFrom } }));
    const wrap = h("div", { class: "fix-scan" }, canvas);
    // Start with the word to check in view.
    const focusX = word ? ((word.bbox.x - box.x) * s) / dpr : 0;
    requestAnimationFrame(() => (wrap.scrollLeft = Math.max(0, focusX - wrap.clientWidth / 3)));
    return wrap;
  }

  /** A plain, invisible button over a whole line, for "Edit text". */
  function lineMark(pageIndex: number, page: PageOcr, line: Line, f: number) {
    const label = `Edit line “${lineText(page, line)}”`;
    const mark = h("button", { type: "button", class: "mark mark-edit", title: label, "aria-label": label, "data-line": line.id });
    place(mark, line.bbox, f);
    mark.addEventListener("click", (e) => {
      e.stopPropagation();
      openLine(mark.parentElement as HTMLElement, mark, { page: pageIndex, lineId: line.id });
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
    box.style.setProperty("--visible", `${vv.height}px`);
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
