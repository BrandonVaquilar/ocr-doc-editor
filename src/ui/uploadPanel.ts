import { collectFromDrop, collectFromInput, type Collected } from "../ingest/collect";
import { ACCEPT_ATTRIBUTE } from "../library/classify";
import { h } from "./dom";
import { icon } from "./icons";

/**
 * Upload controls: "Add files", "Add folder", and drag-and-drop of any mix of
 * files and (nested) folders anywhere on the page.
 */
export function uploadPanel(onCollected: (c: Promise<Collected>) => void): HTMLElement {
  const filesInput = h("input", { type: "file", multiple: true, accept: ACCEPT_ATTRIBUTE, hidden: true, "aria-hidden": "true" });
  // webkitdirectory: the picker selects a folder and returns every file inside it, at any depth.
  const folderInput = h("input", { type: "file", multiple: true, webkitdirectory: true, hidden: true, "aria-hidden": "true" });

  for (const input of [filesInput, folderInput]) {
    input.addEventListener("change", () => {
      if (input.files?.length) onCollected(Promise.resolve(collectFromInput(Array.from(input.files))));
      input.value = ""; // allow picking the same folder again
    });
  }

  const addFiles = h("button", { type: "button", class: "btn" }, "Add files");
  const addFolder = h("button", { type: "button", class: "btn btn-primary" }, "Add folder");
  addFiles.addEventListener("click", () => filesInput.click());
  addFolder.addEventListener("click", () => folderInput.click());

  const zone = h(
    "section",
    { class: "dropzone", "aria-label": "Upload documents" },
    h("span", { class: "dropzone-icon" }, icon("upload", 22)),
    h("p", { class: "dropzone-title" }, "Drop files or folders here"),
    h("p", { class: "muted" }, "Nested folders keep their structure. PDF, PNG, JPEG, WebP, or a .zip of them (including a backup). Your files stay in your browser."),
    h("div", { class: "row" }, addFolder, addFiles),
    filesInput,
    folderInput,
  );

  // Page-wide drop target so the user doesn't have to aim.
  let depth = 0;
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  document.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    depth++;
    document.body.classList.add("dragging");
  });
  document.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) document.body.classList.remove("dragging");
  });
  document.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  document.addEventListener("drop", (e) => {
    if (!e.dataTransfer || !hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    document.body.classList.remove("dragging");
    onCollected(collectFromDrop(e.dataTransfer)); // synchronous call: entries are captured inside the event
  });

  return zone;
}
