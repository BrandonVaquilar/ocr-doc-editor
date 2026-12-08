import { SUBJECT_LABELS } from "../verify/subjects";
import { countDocuments, type LibraryFolder, type LibraryNode } from "../library/tree";
import { formatBytes, h, plural } from "./dom";
import { icon } from "./icons";

/** What the tree asks the app to do. Each returns an error message, or null on success. */
export interface TreeActions {
  rename(path: string, name: string): Promise<string | null>;
  move(path: string, toFolder: string): Promise<string | null>;
  remove(node: LibraryNode): Promise<void>;
  newFolder(parentPath: string): Promise<void>;
  /** Opens a document: as editable text first once it has been read, or on the scan (`"scan"`: to check words). */
  open(doc: Extract<LibraryNode, { kind: "document" }>, view?: "scan"): void;
  retry(doc: Extract<LibraryNode, { kind: "document" }>): void;
}

export type Progress = ReadonlyMap<string, { done: number; total: number; step?: string }>;

const DRAG_TYPE = "application/x-ocr-library-path";

/**
 * The library as a folder tree. Native <details>/<summary> gives keyboard and
 * screen-reader support for folders. Every action has a button; drag-and-drop
 * is a shortcut for "Move", not the only way to do it.
 */
export function libraryTree(root: LibraryFolder, openPaths: Set<string>, actions: TreeActions, progress: Progress = new Map()): HTMLElement {
  if (root.children.length === 0) {
    return h("p", { class: "muted empty" }, "No documents yet. Add a folder to get started.");
  }
  const folders = allFolderPaths(root);
  const list = h("ul", { class: "tree", role: "tree", "aria-label": "Document library" }, ...root.children.map((c) => node(c)));
  acceptDrops(list, "", actions); // dropping on empty space moves to the top level
  return list;

  function node(n: LibraryNode): HTMLElement {
    const row = n.kind === "document" ? docRow(n) : null;
    if (row) {
      const li = h("li", { class: "doc", role: "treeitem", "data-path": n.path, title: n.path, draggable: "true" }, ...row);
      makeDraggable(li, n.path);
      return li;
    }
    const folder = n as LibraryFolder;
    const summary = h(
      "summary",
      { draggable: "true" },
      icon("folder", 18, "icon icon-folder"),
      nameSpan(folder),
      h("span", { class: "meta" }, plural(countDocuments(folder), "document")),
      rowActions(folder),
    );
    makeDraggable(summary, folder.path);
    acceptDrops(summary, folder.path, actions);
    const details = h("details", { open: openPaths.has(folder.path) }, summary, h("ul", { role: "group" }, ...folder.children.map((c) => node(c))));
    details.addEventListener("toggle", () => {
      if (details.open) openPaths.add(folder.path);
      else openPaths.delete(folder.path);
    });
    return h("li", { class: "folder", role: "treeitem", "data-path": folder.path }, details);
  }

  function docRow(d: Extract<LibraryNode, { kind: "document" }>) {
    return [
      icon(d.docKind === "pdf" ? "pdf" : "image", 18, `icon icon-${d.docKind}`),
      openButton(d),
      h("span", { class: "meta" }, formatBytes(d.size)),
      statusChip(d),
      progressBar(d),
      rowActions(d),
    ];
  }

  function openButton(d: Extract<LibraryNode, { kind: "document" }>) {
    const b = h("button", { type: "button", class: "name open-doc", title: `Open ${d.path}` }, d.name);
    b.addEventListener("click", () => actions.open(d));
    return b;
  }

  function nameSpan(n: LibraryNode) {
    return h("span", { class: "name" }, n.name);
  }

  function statusChip(d: Extract<LibraryNode, { kind: "document" }>): HTMLElement {
    const p = progress.get(d.id);
    let text: string = d.status;
    let title = "";
    if (d.status === "processing") {
      text = p ? `reading ${percent(p)}%` : "reading…";
      title = p?.step ?? "";
    }
    if (d.status === "imported") text = "queued";
    if (d.status === "ready" && d.ocr) {
      text = d.ocr.toReview ? `${d.ocr.toReview} to check` : "ready";
      title = `${d.ocr.words} words on ${d.ocr.pages} page${d.ocr.pages === 1 ? "" : "s"}, average confidence ${Math.round(d.ocr.meanConfidence * 100)}%`;
      if (d.ocr.subjects?.length) title += `. Looks like: ${d.ocr.subjects.map((s) => SUBJECT_LABELS[s] ?? s).join(", ")}`;
      if (d.ocr.graphics) title += `. ${d.ocr.graphics} logo${d.ocr.graphics === 1 ? "" : "s"}, seal${d.ocr.graphics === 1 ? "" : "s"} or signature${d.ocr.graphics === 1 ? "" : "s"} kept as original`;
    }
    if (d.status === "failed") title = d.error ?? "Text recognition failed";
    if (d.status === "ready" && d.ocr?.toReview) {
      // Words to check: the chip opens the scan with those words underlined.
      const b = h("button", { type: "button", class: `status status-${d.status} status-review`, title, "data-status": d.status, "aria-label": `Open ${d.name}: ${text}` }, text);
      b.addEventListener("click", () => actions.open(d, "scan"));
      return b;
    }
    return h("span", { class: `status status-${d.status}`, title, "data-status": d.status }, text);
  }

  /** A bar for each file waiting or being read; none once it's read. */
  function progressBar(d: Extract<LibraryNode, { kind: "document" }>): HTMLElement | string {
    if (d.status !== "processing" && d.status !== "queued" && d.status !== "imported") return "";
    const p = d.status === "processing" ? progress.get(d.id) : undefined;
    const value = p ? percent(p) : 0;
    const label = p?.step ?? (d.status === "processing" ? "starting" : "waiting");
    return h(
      "span",
      { class: "file-progress", title: label },
      h("progress", { max: "100", value: String(value), "aria-label": `Reading ${d.name}: ${value}%, ${label}` }),
      h("span", { class: "file-step" }, label),
    );
  }

  function rowActions(n: LibraryNode): HTMLElement {
    const label = `${n.kind === "folder" ? "folder" : "document"} ${n.name}`;
    const rename = button("Rename", `Rename ${label}`, (row) => startRename(row, n));
    const move = button("Move", `Move ${label}`, (row) => startMove(row, n));
    const del = button("Delete", `Delete ${label}`, () => void actions.remove(n), "danger");
    const extra =
      n.kind === "folder"
        ? [button("New folder", `New folder in ${n.name}`, () => void actions.newFolder(n.path))]
        : n.status === "failed"
          ? [button("Retry", `Retry text recognition for ${n.name}`, () => actions.retry(n))]
          : [];
    return h("span", { class: "actions" }, ...extra, rename, move, del);
  }

  function button(text: string, aria: string, onClick: (row: HTMLElement) => void, variant = ""): HTMLButtonElement {
    const b = h("button", { type: "button", class: `link ${variant}`, "aria-label": aria }, text);
    b.addEventListener("click", (e) => {
      e.preventDefault(); // inside <summary>, don't toggle the folder
      e.stopPropagation();
      onClick(b.closest<HTMLElement>("summary, li")!);
    });
    return b;
  }

  function startRename(row: HTMLElement, n: LibraryNode) {
    const nameEl = row.querySelector<HTMLElement>(".name")!;
    const input = h("input", { class: "inline-input", value: n.name, "aria-label": `New name for ${n.name}` });
    const error = h("span", { class: "inline-error", role: "alert" });
    nameEl.replaceWith(input);
    input.after(error);
    input.focus();
    input.setSelectionRange(0, n.kind === "document" && n.name.lastIndexOf(".") > 0 ? n.name.lastIndexOf(".") : n.name.length);
    let finished = false;
    const finish = async (save: boolean) => {
      if (finished) return;
      if (!save || input.value.trim() === n.name) {
        finished = true;
        input.replaceWith(nameEl);
        error.remove();
        return;
      }
      const msg = await actions.rename(n.path, input.value);
      if (msg) {
        error.textContent = msg;
        input.focus();
      } else finished = true; // the tree re-renders on success
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation(); // typing a space in <summary> would toggle the folder
      if (e.key === "Enter") void finish(true);
      if (e.key === "Escape") void finish(false);
    });
    input.addEventListener("click", (e) => e.preventDefault());
    input.addEventListener("blur", () => void finish(true));
  }

  function startMove(row: HTMLElement, n: LibraryNode) {
    const options = ["", ...folders].filter((p) => p !== n.path && !p.startsWith(`${n.path}/`) && p !== parentOf(n.path));
    const select = h(
      "select",
      { class: "inline-input", "aria-label": `Move ${n.name} to folder` },
      h("option", { value: "-" }, "Move to…"),
      ...options.map((p) => h("option", { value: p }, p === "" ? "(top level)" : p)),
    );
    const error = h("span", { class: "inline-error", role: "alert" });
    const actionsEl = row.querySelector<HTMLElement>(".actions")!;
    actionsEl.replaceWith(select);
    select.after(error);
    select.focus();
    const cancel = () => {
      select.replaceWith(actionsEl);
      error.remove();
    };
    select.addEventListener("click", (e) => e.preventDefault());
    select.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") cancel();
    });
    select.addEventListener("change", async () => {
      if (select.value === "-") return;
      const msg = await actions.move(n.path, select.value);
      if (msg) error.textContent = msg;
    });
    select.addEventListener("blur", () => {
      if (!error.textContent) cancel();
    });
  }
}

function makeDraggable(el: HTMLElement, path: string) {
  el.addEventListener("dragstart", (e) => {
    e.stopPropagation();
    e.dataTransfer?.setData(DRAG_TYPE, path);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  });
}

function acceptDrops(el: HTMLElement, folderPath: string, actions: TreeActions) {
  const isOurs = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes(DRAG_TYPE);
  el.addEventListener("dragover", (e) => {
    if (!isOurs(e)) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.add("drop-target");
  });
  el.addEventListener("dragleave", () => el.classList.remove("drop-target"));
  el.addEventListener("drop", (e) => {
    if (!isOurs(e)) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove("drop-target");
    const from = e.dataTransfer!.getData(DRAG_TYPE);
    if (from && parentOf(from) !== folderPath && from !== folderPath) void actions.move(from, folderPath);
  });
}

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

function allFolderPaths(folder: LibraryFolder): string[] {
  return folder.children.flatMap((c) => (c.kind === "folder" ? [c.path, ...allFolderPaths(c)] : []));
}

/** Whole percent done, kept under 100 until the document is saved. */
function percent(p: { done: number; total: number }): number {
  return Math.min(99, Math.max(0, Math.floor((100 * p.done) / Math.max(1, p.total))));
}
