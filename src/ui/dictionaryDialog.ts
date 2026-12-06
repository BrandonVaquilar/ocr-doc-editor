import { h, plural } from "./dom";

/**
 * "My dictionary": the words the user added (with Remove), and a way to
 * forget what suggestions learned from their fixes.
 */
export interface DictionaryDialogOptions {
  words: () => readonly string[];
  /** Number of things learned from fixes (letter confusions + word pairs + word fixes). */
  learnedCount: () => number;
  remove: (word: string) => Promise<void>;
  forgetLearned: () => Promise<void>;
  /** Downloads the words and what was learned as a file. */
  save: () => void;
  /** Adds a saved file's words and learning to this library; returns a message for the user. */
  load: (file: File) => Promise<string>;
  confirm?: (message: string) => boolean;
}

export function openDictionaryDialog(o: DictionaryDialogOptions): HTMLDialogElement {
  const list = h("ul", { class: "dict-list", "aria-label": "Added words" });
  const empty = h("p", { class: "muted" }, "No words yet. Use “Add to dictionary” when checking a document, for names and terms that shouldn't be underlined.");
  const learned = h("p", { class: "muted dict-learned" });
  const forget = h("button", { type: "button", class: "btn btn-small" }, "Forget what was learned");
  const save = h("button", { type: "button", class: "btn btn-small" }, "Save to a file");
  const fileInput = h("input", { type: "file", accept: ".json,application/json", hidden: true, "aria-label": "Learning file" });
  const load = h("button", { type: "button", class: "btn btn-small" }, "Load from a file…");
  const shareStatus = h("p", { class: "muted dict-share-status", role: "status" });
  const close = h("button", { type: "button", class: "btn btn-small", "aria-label": "Close dictionary" }, "Close");
  const dialog = h(
    "dialog",
    { class: "dict-dialog", "aria-label": "My dictionary" },
    h("header", { class: "viewer-bar" }, h("h2", { class: "viewer-title" }, "My dictionary"), close),
    h(
      "div",
      { class: "dict-body" },
      list,
      empty,
      h("h3", {}, "Learned from your fixes"),
      learned,
      forget,
      h("h3", {}, "Share with another library"),
      h("p", { class: "muted" }, "The file holds these words and what was learned, never your documents. Loading one adds to what's here."),
      h("div", { class: "dict-share" }, save, load, fileInput),
      shareStatus,
    ),
  );

  function render() {
    const words = o.words();
    empty.hidden = words.length > 0;
    list.replaceChildren(
      ...words.map((w) => {
        const remove = h("button", { type: "button", class: "btn btn-small", "aria-label": `Remove ${w}` }, "Remove");
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          await o.remove(w);
          render();
        });
        return h("li", {}, h("span", {}, w), remove);
      }),
    );
    const n = o.learnedCount();
    learned.textContent = n
      ? `Suggestions use ${plural(n, "thing")} learned from your corrections: letters your scans tend to mix up, and words that go together. It stays in this browser.`
      : "Nothing learned yet. As you fix words, suggestions learn which letters your scans mix up and which words go together.";
    forget.disabled = n === 0;
  }

  forget.addEventListener("click", async () => {
    if (!(o.confirm ?? window.confirm)("Forget everything suggestions learned from your fixes? Your fixes themselves are kept.")) return;
    await o.forgetLearned();
    render();
  });
  save.addEventListener("click", () => o.save());
  load.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    load.disabled = true;
    shareStatus.textContent = await o.load(file);
    load.disabled = false;
    render();
  });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  render();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
