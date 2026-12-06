import "../ui/styles.css";
import type { Collected } from "../ingest/collect";
import { prepareImport } from "../ingest/importFiles";
import { countDocuments, countFolders, EDIT_ERROR_LABELS, findNode, type LibraryFolder, type LibraryNode } from "../library/tree";
import { indexedDbPersistence, memoryPersistence, requestPersistentStorage, type LibraryPersistence } from "../storage/libraryDb";
import { h, plural } from "../ui/dom";
import { importSummary } from "../ui/importSummary";
import { libraryTree, type TreeActions } from "../ui/libraryTree";
import { progressBar } from "../ui/progress";
import { uploadPanel } from "../ui/uploadPanel";
import { createStore, type EditOutcome } from "./store";

export interface MountOptions {
  /** Defaults to IndexedDB, falling back to memory if the browser blocks it. */
  persistence?: LibraryPersistence;
  /** Asked before deleting. Defaults to window.confirm. */
  confirm?: (message: string) => boolean;
}

/** Bootstraps the UI: upload (files or nested folders) and the saved document library. */
export async function mountApp(root: HTMLElement, opts: MountOptions = {}): Promise<void> {
  const confirmFn = opts.confirm ?? ((m: string) => window.confirm(m));
  let persistence = opts.persistence;
  let storageNote: HTMLElement | null = null;
  if (!persistence) {
    try {
      persistence = await indexedDbPersistence();
    } catch (err) {
      console.warn("IndexedDB unavailable, keeping the library in memory", err);
      persistence = memoryPersistence();
      storageNote = h("div", { class: "notice notice-warn", role: "status" }, "This browser isn't allowing local storage, so the library will be cleared when you close the tab.");
    }
  }

  const store = createStore(persistence);
  const openPaths = new Set<string>();

  const status = h("div", { class: "status-area", "aria-live": "polite" });
  const counts = h("p", { class: "muted" });
  const tree = h("div", { class: "tree-wrap" });
  const showError = (msg: string) => status.replaceChildren(h("div", { class: "notice notice-warn", role: "alert" }, msg));

  let importing = Promise.resolve();
  const onCollected = (collected: Promise<Collected>) => {
    // Queue imports so two quick drops don't interleave.
    importing = importing.then(() => runImport(collected)).catch((err: unknown) => {
      console.error(err);
      showError("Import failed. If storage is full, delete some documents and try again.");
    });
  };

  async function runImport(collected: Promise<Collected>) {
    status.replaceChildren(h("p", { class: "muted" }, "Reading folders…"));
    const { files, truncated } = await collected;
    const prepared = await prepareImport(files, (done, total) => {
      if (done % 5 === 0 || done === total) status.replaceChildren(progressBar("Importing", done, total));
    });
    const before = new Set(collectFolderPaths(store.get().library).map((p) => p.toLowerCase()));
    const newFolders = folderPathsOf(prepared.docs.map((d) => d.path)).filter((p) => !before.has(p.toLowerCase()));
    // Open the top two levels of new folders before the tree re-renders, so the user sees where things went.
    for (const p of newFolders) if (p.split("/").length <= 2) openPaths.add(p);
    const result = await store.addPrepared(prepared);
    if (result.added.length) void requestPersistentStorage();
    status.replaceChildren(
      importSummary({
        added: result.added.length,
        folders: newFolders.length,
        duplicates: result.duplicates.length,
        skipped: prepared.skipped,
        truncated,
      }),
    );
  }

  /** Keeps folders open after they're renamed or moved. */
  const remapOpen = (from: string, to: string) => {
    for (const p of [...openPaths]) {
      if (p === from || p.startsWith(`${from}/`)) {
        openPaths.delete(p);
        openPaths.add(to + p.slice(from.length));
      }
    }
  };
  const asMessage = (r: EditOutcome) => (r.ok ? null : EDIT_ERROR_LABELS[r.error]);
  const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
  const join = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);
  const safely = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      console.error(err);
      showError("Couldn't save that change to browser storage.");
      return fallback;
    }
  };

  const actions: TreeActions = {
    rename: (path, name) =>
      safely(async () => {
        const r = await store.rename(path, name);
        if (r.ok) remapOpen(path, join(parentOf(path), name.trim()));
        return asMessage(r);
      }, "Couldn't save."),
    move: (path, toFolder) =>
      safely(async () => {
        const name = path.slice(path.lastIndexOf("/") + 1);
        const r = await store.move(path, toFolder);
        if (r.ok) {
          remapOpen(path, join(toFolder, name));
          if (toFolder) openPaths.add(toFolder);
        } else showError(EDIT_ERROR_LABELS[r.error]);
        return asMessage(r);
      }, "Couldn't save."),
    remove: (n: LibraryNode) =>
      safely(async () => {
        const what =
          n.kind === "folder"
            ? `Delete the folder "${n.name}" and the ${plural(countDocuments(n), "document")} in it?`
            : `Delete "${n.name}"?`;
        if (!confirmFn(`${what} This removes it from this browser. The original files on your computer are not affected.`)) return;
        await store.remove(n.path);
        status.replaceChildren(h("div", { class: "notice", role: "status" }, `Deleted ${n.name}.`));
      }, undefined),
    newFolder: (parent) =>
      safely(async () => {
        if (parent) openPaths.add(parent);
        const name = freeFolderName(store.get().library, parent);
        const r = await store.newFolder(parent, name);
        if (!r.ok) return showError(EDIT_ERROR_LABELS[r.error]);
        // Like a file manager: the new folder starts in rename mode.
        tree.querySelector<HTMLButtonElement>(`li[data-path="${CSS.escape(join(parent, name))}"] > details > summary button[aria-label^="Rename"]`)?.click();
      }, undefined),
  };

  const render = (library: LibraryFolder) => {
    counts.textContent = `${plural(countDocuments(library), "document")} in ${plural(countFolders(library), "folder")}`;
    tree.replaceChildren(libraryTree(library, openPaths, actions));
  };
  store.subscribe((s) => render(s.library));

  const newRootFolder = h("button", { type: "button", class: "btn btn-small" }, "New folder");
  newRootFolder.addEventListener("click", () => void actions.newFolder(""));

  root.replaceChildren(
    h(
      "main",
      { class: "app" },
      h("header", {}, h("h1", {}, "OCR Doc Editor"), h("p", { class: "muted" }, "Make scanned documents editable. Logos, seals and signatures stay original.")),
      storageNote,
      uploadPanel(onCollected),
      status,
      h(
        "section",
        { class: "library", "aria-label": "Library" },
        h("div", { class: "library-head" }, h("h2", {}, "Library"), counts, newRootFolder),
        tree,
      ),
    ),
    h("div", { class: "drop-overlay", "aria-hidden": "true" }, h("p", {}, "Drop to add to your library")),
  );

  try {
    const loaded = await store.init();
    if (loaded.removedOrphans) console.info(`Removed ${loaded.removedOrphans} orphaned stored files`);
  } catch (err) {
    console.error(err);
    render(store.get().library);
    showError("Couldn't load your saved library. New imports may not be saved.");
  }
}

function freeFolderName(library: LibraryFolder, parent: string): string {
  const base = "New folder";
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!findNode(library, parent ? `${parent}/${name}` : name)) return name;
  }
}

/** Every folder path implied by a list of document paths: "a/b/c.pdf" → "a", "a/b". */
function folderPathsOf(docPaths: readonly string[]): string[] {
  const out = new Set<string>();
  for (const path of docPaths) {
    const parts = path.split("/").slice(0, -1);
    for (let i = 1; i <= parts.length; i++) out.add(parts.slice(0, i).join("/"));
  }
  return [...out];
}

function collectFolderPaths(folder: LibraryFolder): string[] {
  return folder.children.flatMap((c) => (c.kind === "folder" ? [c.path, ...collectFolderPaths(c)] : []));
}
