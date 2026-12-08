import "../ui/theme.css";
import "../ui/styles.css";
import { siteFooter, siteHeader } from "../ui/siteChrome";
import type { Collected } from "../ingest/collect";
import type { DocumentOcr } from "../core/types";
import { prepareImport, verifyAgainstBackup } from "../ingest/importFiles";
import { expandZips } from "../ingest/zip";
import { backupFileName, buildBackup } from "../export/libraryBackup";
import { buildLearningFile, learningFileName, MAX_LEARNING_BYTES, parseLearningFile } from "../export/learningFile";
import { checkRoom, estimateStorage, isNearlyFull, type StorageUse } from "../storage/quota";
import { countDocuments, countFolders, EDIT_ERROR_LABELS, findNode, walkDocuments, type LibraryDocument, type LibraryFolder, type LibraryNode } from "../library/tree";
import { indexedDbPersistence, memoryPersistence, requestPersistentStorage, type LibraryPersistence } from "../storage/libraryDb";
import { formatBytes, h, plural } from "../ui/dom";
import { importSummary } from "../ui/importSummary";
import { libraryTree, type TreeActions } from "../ui/libraryTree";
import { progressBar } from "../ui/progress";
import { uploadPanel } from "../ui/uploadPanel";
import { openViewer } from "../ui/viewer";
import { createDocumentView } from "../ui/documentView";
import { buildTextDocument } from "../document/build";
import { openDictionaryDialog } from "../ui/dictionaryDialog";
import { rescoreDocument, reviewStamp } from "../verify/lexical";
import { rescoreInWorker } from "./verifyClient";
import { createPainter } from "../editor/painter";
import { createUnderlines } from "../review/underlines";
import { exportEditedPdf } from "./exportPdf";
import { loadDictionary, loadSubjectTerms, loadWordPairs } from "../verify/dictionary";
import { openPageSource, withRotations } from "../render/pages";
import { startOcrRunner, type OcrRunnerDeps } from "./ocrRunner";
import { startRecheck } from "./recheck";
import { createStore, type EditOutcome } from "./store";

export interface MountOptions {
  /** Defaults to IndexedDB, falling back to memory if the browser blocks it. */
  persistence?: LibraryPersistence;
  /** Asked before deleting. Defaults to window.confirm. */
  confirm?: (message: string) => boolean;
  /** Overrides for background OCR (tests use a fake engine). `false` turns it off. */
  ocr?: Partial<OcrRunnerDeps> | false;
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
  const recheck = startRecheck(store, async () => {
    const [lexicon, terms, pairs] = await Promise.all([loadDictionary(), loadSubjectTerms().catch(() => null), loadWordPairs().catch(() => null)]);
    return { lexicon, terms, pairs };
  }, typeof Worker === "undefined" ? undefined : rescoreInWorker);
  const checks = () =>
    recheck.ready().catch((err: unknown) => {
      console.warn("Word list unavailable; scores use OCR confidence only", err);
      return null;
    });
  let problem = (msg: string) => console.warn(msg);
  const ocr = opts.ocr === false ? null : startOcrRunner(store, { checks, onProblem: (m) => problem(m), ...opts.ocr });
  const openPaths = new Set<string>();

  const status = h("div", { class: "status-area", "aria-live": "polite" });
  const counts = h("p", { class: "muted" });
  const tree = h("div", { class: "tree-wrap" }, h("p", { class: "muted empty" }, "Loading your library…"));
  const showError = (msg: string) => status.replaceChildren(h("div", { class: "notice notice-warn", role: "alert" }, msg));
  problem = showError;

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
    const expanded = await expandZips(files);

    // Refuse up front if the browser can't store it all, instead of failing halfway.
    const incoming = expanded.picked.reduce((n, p) => n + p.file.size, 0);
    const room = checkRoom(await estimateStorage(), incoming);
    if (!room.ok) {
      showError(`Not enough browser storage: this import needs ${formatBytes(room.needed)}, and about ${formatBytes(room.available)} is free. Delete some documents or download a backup and clear old ones.`);
      return;
    }

    const prepared = verifyAgainstBackup(
      await prepareImport(expanded.picked, (done, total) => {
        if (done % 5 === 0 || done === total) status.replaceChildren(progressBar("Importing", done, total));
      }),
      expanded.expectedHashes,
    );
    prepared.skipped.unshift(...expanded.skipped);
    const before = new Set(collectFolderPaths(store.get().library).map((p) => p.toLowerCase()));
    const newFolders = folderPathsOf(prepared.docs.map((d) => d.path)).filter((p) => !before.has(p.toLowerCase()));
    // Open the top two levels of new folders before the tree re-renders, so the user sees where things went.
    for (const p of newFolders) if (p.split("/").length <= 2) openPaths.add(p);
    const result = await store.addPrepared(prepared);
    if (expanded.folders.length) await store.ensureFolders(expanded.folders);
    for (const l of expanded.learned) await store.mergeLearned(l);
    if (expanded.userWords.length && (await store.addUserWords(expanded.userWords))) void recheck.run();
    ocr?.queuePending();
    if (result.added.length) void requestPersistentStorage();
    void refreshStorage();
    status.replaceChildren(
      importSummary({
        added: result.added.length,
        folders: newFolders.length,
        duplicates: result.duplicates.length,
        skipped: prepared.skipped,
        truncated,
        restoredBackups: expanded.backups,
        nearlyFull: room.nearlyFull,
      }),
    );
  }

  // Storage use, shown under the library and refreshed after each change.
  const storageLine = h("p", { class: "muted storage-use" });
  async function refreshStorage() {
    const use: StorageUse | null = await estimateStorage();
    storageLine.classList.toggle("warn", isNearlyFull(use));
    storageLine.textContent = use
      ? `Using ${formatBytes(use.usage)} of about ${formatBytes(use.quota)} of browser storage${isNearlyFull(use) ? ". Almost full: download a backup and delete documents you no longer need." : "."}`
      : "";
  }

  // Backup: the whole library as a .zip. Dropping it back into the app restores it.
  const dictionaryButton = h("button", { type: "button", class: "btn btn-small" }, "My dictionary");
  dictionaryButton.addEventListener("click", () =>
    openDictionaryDialog({
      words: () => [...store.get().userWords].sort(),
      learnedCount: () => {
        const l = store.get().learned;
        return Object.keys(l.confusions).length + Object.keys(l.bigrams).length + Object.keys(l.fixes).length;
      },
      remove: async (w) => {
        if (await store.removeUserWords([w])) void recheck.run(); // underline it again where it's unknown
      },
      forgetLearned: () => store.resetLearned(),
      save: () => {
        const { userWords, learned } = store.get();
        download(new Blob([buildLearningFile([...userWords], learned)], { type: "application/json" }), learningFileName());
      },
      load: async (file) => {
        const parsed = file.size <= MAX_LEARNING_BYTES ? parseLearningFile(await file.text()) : null;
        if (!parsed) return "That isn't a learning file saved by this app.";
        await store.addUserWords(parsed.userWords);
        await store.mergeLearned(parsed.learned);
        void recheck.run();
        return `Added ${plural(parsed.userWords.length, "word")} and what was learned.`;
      },
      confirm: confirmFn,
    }),
  );
  const backupButton = h("button", { type: "button", class: "btn btn-small" }, "Download backup");
  backupButton.addEventListener("click", () =>
    void safely(async () => {
      const { library, files, userWords, learned } = store.get();
      if (countDocuments(library) === 0 && countFolders(library) === 0) return showError("The library is empty, so there is nothing to back up.");
      backupButton.disabled = true;
      status.replaceChildren(h("p", { class: "muted" }, "Preparing backup…"));
      const bytes = new Map<string, Uint8Array>();
      for (const [id, blob] of files) bytes.set(id, new Uint8Array(await blob.arrayBuffer()));
      const zip = buildBackup(library, bytes, undefined, [...userWords], learned);
      download(new Blob([zip as BlobPart], { type: "application/zip" }), backupFileName());
      backupButton.disabled = false;
      status.replaceChildren(
        h("div", { class: "notice", role: "status" }, `Backup downloaded (${formatBytes(zip.byteLength)}). To restore it, drop the .zip onto this page.`),
      );
    }, undefined).finally(() => (backupButton.disabled = false)),
  );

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

  /** Draws edited words over the page in the viewer; created on first use. */
  let painter: ReturnType<typeof createPainter> | null = null;

  /**
   * Opens the viewer. Once a document has been read it opens as editable text
   * (unless `view` is "scan"), with the scan a tab away, where uncertain
   * words are underlined.
   */
  async function openDocument(doc: LibraryDocument, view?: "scan") {
    const blob = store.get().files.get(doc.id);
    if (!blob) return showError(`The file for "${doc.name}" is missing from browser storage.`);
    let result = doc.status === "ready" ? await store.loadOcr(doc.id).catch((err: unknown) => (console.error(err), undefined)) : undefined;
    // Refresh suggestions with everything learned so far (fixes made in other documents too).
    const c = result ? await checks() : null;
    if (result && c) {
      const next = await rescoreDocument(result, c);
      await store.updateOcr(doc.id, (r) => (reviewStamp(r) === reviewStamp(result!) ? { ...next, look: r.look, text: r.text } : null)).catch((err: unknown) => console.warn(err));
      result = (await store.loadOcr(doc.id)) ?? result;
    }
    const underlines =
      result &&
      createUnderlines({
        result,
        // The document's own text (edited in the Document view) is kept: this copy may be older.
        save: (r: DocumentOcr) => store.updateOcr(doc.id, (cur) => ({ ...r, text: cur.text })),
        checker: recheck.checker,
        addWord: async (word) => {
          const added = await store.addUserWords([word]);
          if (added) void recheck.run(); // other documents use the word too
          return added;
        },
        learn: (fixes) => store.learnFixes(fixes),
      });
    const text = underlines ? textView(doc, result!, underlines.current) : null;
    const dialog = openViewer({
      name: doc.name,
      kind: doc.docKind,
      // Pages read turned (scanned sideways or upside down) are shown the same way.
      source: openPageSource(blob, doc.docKind).then((s) => withRotations(s, (i) => result?.pages.find((p) => p.index === i)?.rotation ?? 0, (i) => !!result?.pages.find((p) => p.index === i)?.mirrored)),
      text: text ? { pane: text.pane, tools: text.tools, first: view !== "scan" } : undefined,
      tools: underlines ? h("div", { class: "viewer-tools" }, underlines.tools, exportButton(doc, blob, underlines.current)) : undefined,
      decorate: underlines?.decorate,
      paint: async (index, canvas) => {
        if (!underlines?.showingEdits()) return; // "Show original": the page as scanned
        const r = underlines.current();
        const page = r.pages.find((p) => p.index === index);
        if (page) await (painter ??= createPainter()).paint(page, canvas, { ...r.look });
      },
    });
    underlines?.attach(dialog);
    if (text) {
      // Fixes made on the scan show in the document (until the document itself is edited).
      dialog.addEventListener("viewer:mode", (e) => {
        if ((e as CustomEvent<{ mode: string }>).detail.mode === "document") text.refresh(buildTextDocument(underlines!.current()));
      });
      dialog.addEventListener("close", () => text.destroy());
    }
  }

  /** The document as editable text (document/build.ts), saved with the document; downloads as PDF and Word. */
  function textView(doc: LibraryDocument, result: DocumentOcr, current: () => DocumentOcr) {
    const title = doc.name.replace(/\.[^.]+$/, "");
    const failed = (what: string) => (err: unknown) => {
      console.error(err);
      showError(`Couldn't make ${what} of "${doc.name}".`);
    };
    return createDocumentView({
      blocks: result.text?.blocks ?? buildTextDocument(result),
      edited: !!result.text,
      save: (blocks) => store.updateOcr(doc.id, (r) => ({ ...r, text: { blocks, editedAt: new Date().toISOString() } })).catch(failed("a saved copy")),
      rebuild: async () => {
        await store.updateOcr(doc.id, (r) => ({ ...r, text: undefined }));
        return buildTextDocument(current());
      },
      downloadPdf: async (blocks) => {
        const { buildTextPdf, textPdfFileName } = await import("../export/textPdf");
        const bytes = await buildTextPdf(blocks, { title, source: doc.name }).catch(failed("a PDF"));
        if (bytes) download(new Blob([bytes as BlobPart], { type: "application/pdf" }), textPdfFileName(doc.name));
      },
      downloadWord: async (blocks) => {
        const { buildDocx, docxFileName } = await import("../export/docx");
        download(new Blob([buildDocx(blocks, { title }) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), docxFileName(doc.name));
      },
    });
  }

  /** "Download PDF": the document with its edits, a searchable text layer and a change log. */
  function exportButton(doc: LibraryDocument, blob: Blob, current: () => DocumentOcr) {
    const label = "Download PDF";
    const btn = h("button", { type: "button", class: "btn btn-small", title: "The document with your edits, searchable, with a change log" }, label);
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = "Preparing PDF…";
      try {
        const { bytes, name } = await exportEditedPdf(doc, blob, current(), (page, canvas, look) => (painter ??= createPainter()).paint(page, canvas, look));
        download(new Blob([bytes as BlobPart], { type: "application/pdf" }), name);
      } catch (err) {
        console.error(err);
        showError(`Couldn't make a PDF of "${doc.name}". If the PDF is password-protected, remove the password and import it again.`);
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
    return btn;
  }

  const actions: TreeActions = {
    retry: (doc) => void ocr?.retry(doc.id),
    open: (doc, view) => void openDocument(doc, view),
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

  const ocrLine = h("p", { class: "muted ocr-status", "aria-live": "polite" });
  const render = (library: LibraryFolder) => {
    const { progress } = store.get();
    counts.textContent = `${plural(countDocuments(library), "document")} in ${plural(countFolders(library), "folder")}`;
    tree.replaceChildren(libraryTree(library, openPaths, actions, progress));
    const docs = [...walkDocuments(library)];
    const pending = docs.filter((d) => d.status === "queued" || d.status === "processing" || d.status === "imported").length;
    const toReview = docs.reduce((n, d) => n + (d.ocr?.toReview ?? 0), 0);
    const failed = docs.filter((d) => d.status === "failed").length;
    ocrLine.textContent = [
      pending ? `Reading text: ${plural(pending, "document")} left.` : docs.length ? "Text recognition is up to date." : "",
      toReview ? `${plural(toReview, "word")} to check (underlined when you open a document).` : "",
      failed ? `${plural(failed, "document")} failed (hover for why, or Retry).` : "",
    ].filter(Boolean).join(" ");
  };
  let lastLibrary: LibraryFolder | null = null;
  let loaded = false;
  store.subscribe((s) => {
    if (!loaded) return; // keep "Loading your library…" until the saved library is in
    render(s.library);
    // Storage only changes when the library does, not on every progress tick.
    if (s.library !== lastLibrary) void refreshStorage();
    lastLibrary = s.library;
  });

  const newRootFolder = h("button", { type: "button", class: "btn btn-small" }, "New folder");
  newRootFolder.addEventListener("click", () => void actions.newFolder(""));

  root.replaceChildren(
    siteHeader(),
    h(
      "main",
      { class: "app" },
      h(
        "header",
        { class: "app-intro" },
        h("p", { class: "eyebrow" }, h("span", { class: "accent-text" }, "PROJECT /"), " OCR DOC EDITOR"),
        h("h1", {}, "OCR Doc ", h("span", { class: "serif-word" }, "Editor")),
        h("p", { class: "muted" }, "Make scanned documents editable. Logos, seals and signatures stay original."),
      ),
      storageNote,
      uploadPanel(onCollected),
      serverNote(),
      status,
      h(
        "section",
        { class: "library", "aria-label": "Library" },
        h("div", { class: "library-head" }, h("h2", {}, "Library"), counts, h("span", { class: "row-tight" }, newRootFolder, dictionaryButton, backupButton)),
        ocrLine,
        tree,
        storageLine,
      ),
    ),
    siteFooter(),
    h("div", { class: "drop-overlay", "aria-hidden": "true" }, h("p", {}, "Drop to add to your library")),
  );

  try {
    const result = await store.init();
    loaded = true;
    render(store.get().library);
    void refreshStorage();
    if (result.removedOrphans) console.info(`Removed ${result.removedOrphans} orphaned stored files`);
    ocr?.queuePending(); // resumes OCR left unfinished by a reload
    if (ocr) void recheck.run(); // re-scores results made with older checks
  } catch (err) {
    console.error(err);
    loaded = true;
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

/** Saves a blob through a temporary link. */
function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** What the server's handwriting reader (docs/SERVER.md) gets, said where files are added. */
function serverNote(): HTMLElement {
  return h(
    "p",
    { class: "server-note muted" },
    "Handwriting is read by a stronger model on this site's server: it gets a small grey image of each handwritten line the app is unsure of, one at a time, never the whole page, the file or its name, and keeps nothing. Everything else stays in your browser.",
  );
}

