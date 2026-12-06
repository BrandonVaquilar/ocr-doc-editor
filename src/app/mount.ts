import "../ui/styles.css";
import type { Collected } from "../ingest/collect";
import { prepareImport } from "../ingest/importFiles";
import { countDocuments, countFolders, type LibraryFolder } from "../library/tree";
import { h, plural } from "../ui/dom";
import { importSummary } from "../ui/importSummary";
import { libraryTree } from "../ui/libraryTree";
import { progressBar } from "../ui/progress";
import { uploadPanel } from "../ui/uploadPanel";
import { createStore } from "./store";

/** Bootstraps the UI: upload (files or nested folders) and the document library. */
export function mountApp(root: HTMLElement): void {
  const store = createStore();
  const openPaths = new Set<string>();

  const status = h("div", { class: "status-area", "aria-live": "polite" });
  const counts = h("p", { class: "muted" });
  const tree = h("div", { class: "tree-wrap" });

  let busy = Promise.resolve();
  const onCollected = (collected: Promise<Collected>) => {
    // Queue imports so two quick drops don't interleave.
    busy = busy.then(() => runImport(collected)).catch((err: unknown) => {
      console.error(err);
      status.replaceChildren(h("div", { class: "notice notice-warn", role: "alert" }, "Import failed. See the console for details."));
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
    const result = store.addPrepared(prepared);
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

  const render = (library: LibraryFolder) => {
    counts.textContent = `${plural(countDocuments(library), "document")} in ${plural(countFolders(library), "folder")}`;
    tree.replaceChildren(libraryTree(library, openPaths));
  };
  store.subscribe((s) => render(s.library));
  render(store.get().library);

  root.replaceChildren(
    h(
      "main",
      { class: "app" },
      h("header", {}, h("h1", {}, "OCR Doc Editor"), h("p", { class: "muted" }, "Make scanned documents editable. Logos, seals and signatures stay original.")),
      uploadPanel(onCollected),
      status,
      h("section", { class: "library", "aria-label": "Library" }, h("div", { class: "library-head" }, h("h2", {}, "Library"), counts), tree),
    ),
    h("div", { class: "drop-overlay", "aria-hidden": "true" }, h("p", {}, "Drop to add to your library")),
  );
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
