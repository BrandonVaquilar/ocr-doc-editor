import { bucketFor } from "../core/confidence";
import { inflate, union } from "../core/geometry";
import type { BBox, DocumentOcr } from "../core/types";
import type { PageSource } from "../render/pages";
import { h, plural } from "../ui/dom";
import { REVIEW_BUCKETS, currentText, decide, findItem, pendingByBucket, reviewItems, type ReviewItem } from "./session";

/**
 * Review stage: one word at a time, lowest confidence first. Each card shows
 * the word's line cropped from the original page, with the word outlined, and
 * the OCR text ready to correct.
 *
 * Keys in the text box: Enter accepts (as typed), Tab skips (the word comes
 * back at the end), Shift+Tab goes back, Alt+1…3 uses an alternative reading.
 * Every answer is saved before the next word is shown.
 */
export interface ReviewOptions {
  name: string;
  result: DocumentOcr;
  source: Promise<PageSource>;
  /** Saves the updated result; false if the document no longer exists. */
  save: (result: DocumentOcr) => Promise<boolean>;
}

const BUCKET_LABEL = { low: "Low", medium: "Medium", "medium-high": "Medium-high", high: "High" } as const;
/** Target on-screen height of the word being reviewed, in CSS pixels. */
const WORD_CSS_HEIGHT = 44;
const CROP_MAX_CSS_WIDTH = 760;

export function openReview({ name, result: initial, source, save }: ReviewOptions): HTMLDialogElement {
  let result = initial;
  const queue: ReviewItem[] = reviewItems(result);
  const total = queue.length;
  let pos = 0;
  let busy = false;
  let doc: PageSource | null = null;
  let cached: { page: number; canvas: HTMLCanvasElement } | null = null;
  let drawId = 0;

  const counts = h("p", { class: "review-counts", "aria-live": "polite" });
  const close = h("button", { type: "button", class: "btn btn-small", "aria-label": "Close review" }, "Close");
  const where = h("p", { class: "muted review-where" });
  const crop = h("canvas", { class: "review-crop", role: "img" });
  const badge = h("span", { class: "bucket" });
  const input = h("input", { type: "text", class: "review-input", id: "review-text", autocomplete: "off", spellcheck: "false" });
  const alts = h("div", { class: "review-alts" });
  const back = h("button", { type: "button", class: "btn", title: "Shift+Tab" }, "Back");
  const skip = h("button", { type: "button", class: "btn", title: "Tab" }, "Skip");
  const accept = h("button", { type: "submit", class: "btn btn-primary", title: "Enter" }, "Accept");
  const message = h("p", { class: "muted review-message", role: "status" });
  const form = h(
    "form",
    { class: "review-card" },
    where,
    crop,
    h("div", { class: "review-field" }, h("label", { for: "review-text" }, "What does the outlined word say?"), badge),
    input,
    alts,
    h("div", { class: "review-actions" }, back, skip, accept),
    h("p", { class: "muted review-keys" }, "Enter accepts · Tab skips · Shift+Tab goes back · Alt+1–3 uses a suggestion"),
  );
  const done = h("div", { class: "review-done", hidden: true }, h("p", {}, ""), h("button", { type: "button", class: "btn btn-primary" }, "Close"));
  const dialog = h(
    "dialog",
    { class: "review", "aria-label": `Review: ${name}` },
    h("header", { class: "viewer-bar" }, h("h2", { class: "viewer-title" }, `Review: ${name}`), counts, close),
    h("div", { class: "review-body" }, message, form, done),
  );

  const showCounts = () => {
    const c = pendingByBucket(result);
    counts.textContent = REVIEW_BUCKETS.map((b) => `${BUCKET_LABEL[b]} ${c[b]}`).join(" · ");
  };

  /** Shows the word at `pos`. Going forward passes over words already answered (after Back). */
  function show(forward = true) {
    showCounts();
    while (forward && pos < queue.length && findItem(result, queue[pos]!)?.word.review !== "pending") pos++;
    const item = queue[pos];
    if (!item) return finish();
    const found = findItem(result, item);
    if (!found) return finish();
    const { word } = found;
    const bucket = bucketFor(word.scores.final);
    where.textContent = `Page ${item.page + 1} · word ${Math.min(pos + 1, total)} of ${total}`;
    badge.textContent = `${BUCKET_LABEL[bucket]} confidence (${Math.round(word.scores.final * 100)}%)`;
    badge.className = `bucket bucket-${bucket}`;
    input.value = currentText(word);
    alts.replaceChildren(
      ...word.alternatives.slice(0, 3).map((a, i) => {
        const b = h("button", { type: "button", class: "btn btn-small", title: `Alt+${i + 1}` }, `${i + 1}: ${a}`);
        b.addEventListener("click", () => useAlternative(i));
        return b;
      }),
    );
    back.disabled = pos === 0;
    void drawCrop(item);
    input.focus();
    input.select();
  }

  async function drawCrop(item: ReviewItem) {
    const id = ++drawId;
    const found = findItem(result, item);
    if (!doc || !found) return;
    const { page, word, line } = found;
    if (cached?.page !== item.page) {
      const size = await doc.pageSize(item.page);
      const canvas = document.createElement("canvas");
      // Same pixel grid as OCR, so word boxes line up exactly.
      await doc.render(item.page, canvas, page.widthPx / size.width);
      if (id !== drawId) return;
      cached = { page: item.page, canvas };
    }
    const region = cropRegion(line ? union(line.bbox, word.bbox) : word.bbox, word.bbox, page);
    const s = Math.min(WORD_CSS_HEIGHT / Math.max(8, word.bbox.height), CROP_MAX_CSS_WIDTH / region.width);
    const dpr = window.devicePixelRatio || 1;
    crop.width = Math.round(region.width * s * dpr);
    crop.height = Math.round(region.height * s * dpr);
    crop.style.width = `${Math.round(region.width * s)}px`;
    crop.style.height = `${Math.round(region.height * s)}px`;
    const ctx = crop.getContext("2d")!;
    ctx.setTransform(s * dpr, 0, 0, s * dpr, -region.x * s * dpr, -region.y * s * dpr);
    ctx.fillStyle = "#fff";
    ctx.fillRect(region.x, region.y, region.width, region.height);
    ctx.drawImage(cached.canvas, 0, 0);
    const pad = Math.max(2, word.bbox.height * 0.12);
    ctx.lineWidth = 2 / s;
    ctx.strokeStyle = "#1f4e8c";
    ctx.fillStyle = "rgb(31 78 140 / 0.10)";
    const b = inflate(word.bbox, pad);
    ctx.fillRect(b.x, b.y, b.width, b.height);
    ctx.strokeRect(b.x, b.y, b.width, b.height);
    crop.setAttribute("aria-label", `Page ${item.page + 1}, the outlined word as scanned`);
  }

  function useAlternative(i: number) {
    const item = queue[pos];
    const a = item && findItem(result, item)?.word.alternatives[i];
    if (!a) return;
    input.value = a;
    input.focus();
  }

  async function answer() {
    const item = queue[pos];
    if (!item || busy) return;
    const text = input.value.trim();
    if (!text) {
      message.textContent = "Type the word as it appears, or Skip.";
      input.focus();
      return;
    }
    busy = true;
    form.inert = true;
    try {
      const next = decide(result, item, text);
      if (!(await save(next))) {
        message.textContent = "This document was deleted.";
        return dialog.close();
      }
      result = next;
      message.textContent = "";
      pos++;
    } catch (err) {
      console.error(err);
      message.textContent = "Your answer couldn't be saved. Try again.";
    } finally {
      busy = false;
      form.inert = false;
    }
    if (dialog.open) show();
  }

  function skipWord() {
    const item = queue[pos];
    if (!item || busy) return;
    queue.push(item); // comes back after the others
    queue.splice(pos, 1);
    show();
  }

  function goBack() {
    if (pos === 0 || busy) return;
    pos--;
    show(false);
  }

  function finish() {
    const left = reviewItems(result).length;
    form.hidden = true;
    done.hidden = false;
    done.querySelector("p")!.textContent = left
      ? `${plural(left, "word")} still to review.`
      : `All ${plural(total, "word")} reviewed. Your answers are saved.`;
    done.querySelector("button")!.focus();
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void answer();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      if (e.shiftKey) goBack();
      else skipWord();
    } else if (e.altKey && /^[1-3]$/.test(e.key)) {
      e.preventDefault();
      useAlternative(Number(e.key) - 1);
    }
  });
  skip.addEventListener("click", skipWord);
  back.addEventListener("click", goBack);
  close.addEventListener("click", () => dialog.close());
  done.querySelector("button")!.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    drawId++;
    doc?.close();
    cached = null;
    dialog.remove();
  });

  document.body.append(dialog);
  dialog.showModal();
  if (!total) {
    showCounts();
    finish();
    return dialog;
  }
  form.inert = true;
  message.textContent = "Loading the page…";
  source.then(
    (d) => {
      doc = d;
      if (!dialog.open) return d.close();
      message.textContent = "";
      form.inert = false;
      show();
    },
    (err: unknown) => {
      console.warn("Review: the original couldn't be opened", err);
      message.textContent = "The original file couldn't be opened, so there's nothing to compare against.";
    },
  );
  return dialog;
}

/** The word's line with some margin; very long lines are cut down to a window around the word. */
export function cropRegion(context: BBox, word: BBox, page: { widthPx: number; heightPx: number }): BBox {
  const mx = word.height * 1.5, my = word.height * 0.8;
  let r = { x: context.x - mx, y: context.y - my, width: context.width + 2 * mx, height: context.height + 2 * my };
  const maxW = Math.max(word.width + 2 * mx, word.height * 24);
  if (r.width > maxW) {
    const cx = word.x + word.width / 2;
    r = { ...r, x: cx - maxW / 2, width: maxW };
  }
  const x = Math.max(0, r.x), y = Math.max(0, r.y);
  return { x, y, width: Math.min(page.widthPx, r.x + r.width) - x, height: Math.min(page.heightPx, r.y + r.height) - y };
}
