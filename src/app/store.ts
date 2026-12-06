import type { DocumentOcr } from "../core/types";
import { summarizeOcr } from "../core/ocrSummary";
import type { Prepared } from "../ingest/importFiles";
import {
  addDocuments,
  createFolder,
  emptyLibrary,
  ensureFolders,
  moveNode,
  removeNode,
  renameNode,
  type AddResult,
  updateDocument,
  type EditError,
  type LibraryDocument,
  type LibraryFolder,
} from "../library/tree";
import type { LibraryPersistence } from "../storage/libraryDb";
import { emptyLearned, learnFix, type Learned } from "../verify/context";

/**
 * App state. Every change is saved first and shown second, so what the user
 * sees is always what is stored. Changes run one at a time, in order.
 */
export interface State {
  library: LibraryFolder;
  /** Original file bytes by document id. Never modified. */
  files: Map<string, Blob>;
  /** OCR progress of running documents (pages done / total). Not saved. */
  progress: Map<string, { done: number; total: number }>;
  /** Words the user added to the dictionary; they are never underlined. */
  userWords: ReadonlySet<string>;
  /** What suggestions learned from the user's fixes. */
  learned: Learned;
}

type Listener = (s: State) => void;
export type EditOutcome = { ok: true } | { ok: false; error: EditError };

export function createStore(persistence: LibraryPersistence) {
  let state: State = { library: emptyLibrary(), files: new Map(), progress: new Map(), userWords: new Set(), learned: emptyLearned() };
  const listeners = new Set<Listener>();
  let queue: Promise<unknown> = Promise.resolve();

  const set = (next: State) => {
    state = next;
    for (const fn of listeners) fn(state);
  };
  /** Runs changes one after another so none works on stale state. */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  async function applyEdit(
    result: { ok: true; library: LibraryFolder; removedIds?: string[] } | { ok: false; error: EditError },
  ): Promise<EditOutcome> {
    if (!result.ok) return result;
    const removed = result.removedIds ?? [];
    await persistence.save(result.library, undefined, removed);
    const files = new Map(state.files);
    const progress = new Map(state.progress);
    for (const id of removed) (files.delete(id), progress.delete(id));
    set({ ...state, library: result.library, files, progress });
    return { ok: true };
  }

  return {
    get: () => state,
    subscribe(fn: Listener) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Loads the saved library. Call once at startup. */
    init: () =>
      serial(async () => {
        const loaded = await persistence.load();
        const userWords = new Set(await persistence.loadUserWords());
        const learned = (await persistence.loadLearned()) ?? emptyLearned();
        set({ library: loaded.library, files: loaded.files, progress: new Map(), userWords, learned });
        return loaded;
      }),
    addPrepared: (p: Prepared) =>
      serial(async (): Promise<AddResult> => {
        const result = addDocuments(state.library, p.docs);
        const newFiles = new Map(result.added.map((d) => [d.id, p.files.get(d.id)!] as const));
        await persistence.save(result.library, newFiles);
        set({ ...state, library: result.library, files: new Map([...state.files, ...newFiles]) });
        return result;
      }),
    rename: (path: string, name: string) => serial(() => applyEdit(renameNode(state.library, path, name))),
    move: (path: string, toFolder: string) => serial(() => applyEdit(moveNode(state.library, path, toFolder))),
    remove: (path: string) => serial(() => applyEdit(removeNode(state.library, path))),
    newFolder: (parent: string, name: string) => serial(() => applyEdit(createFolder(state.library, parent, name))),
    /** Sets a document's OCR status. Ignored if the document was deleted meanwhile. */
    setStatus: (id: string, patch: Partial<Pick<LibraryDocument, "status" | "error">>) =>
      serial(async () => {
        const library = updateDocument(state.library, id, patch);
        if (!library) return false;
        await persistence.save(library);
        const progress = new Map(state.progress);
        if (patch.status !== "processing") progress.delete(id);
        set({ ...state, library, progress });
        return true;
      }),
    /** Live OCR progress; shown in the tree, not saved. */
    setProgress(id: string, done: number, total: number) {
      const progress = new Map(state.progress);
      progress.set(id, { done, total });
      set({ ...state, progress });
    },
    /** Saves OCR results and marks the document ready, in one transaction. Dropped if the document was deleted. */
    saveOcr: (result: DocumentOcr) =>
      serial(async () => {
        const library = updateDocument(state.library, result.docId, { status: "ready", ocr: summarizeOcr(result), error: undefined });
        if (!library) return false;
        await persistence.save(library, undefined, undefined, new Map([[result.docId, result]]));
        const progress = new Map(state.progress);
        progress.delete(result.docId);
        set({ ...state, library, progress });
        return true;
      }),
    loadOcr: (id: string) => persistence.loadOcr(id),
    /**
     * Reads a document's OCR result, changes it and saves it, in one step of
     * the queue, so a background re-check can't overwrite a fix made meanwhile.
     * `change` returns null to leave it as it is.
     */
    updateOcr: (id: string, change: (r: DocumentOcr) => DocumentOcr | null) =>
      serial(async () => {
        const current = await persistence.loadOcr(id);
        const next = current && change(current);
        if (!next) return false;
        const library = updateDocument(state.library, id, { status: "ready", ocr: summarizeOcr(next), error: undefined });
        if (!library) return false;
        await persistence.save(library, undefined, undefined, new Map([[id, next]]));
        set({ ...state, library });
        return true;
      }),
    /** Learns from fixes the user made (see verify/context.ts). */
    learnFixes: (fixes: readonly { seen: string; fixed: string; prev?: string; next?: string }[]) =>
      serial(async () => {
        const learned = fixes.reduce(learnFix, state.learned);
        if (learned === state.learned) return;
        await persistence.saveLearned(learned);
        set({ ...state, learned });
      }),
    /** Merges a learned model from a backup (counts add up). */
    mergeLearned: (other: Learned) =>
      serial(async () => {
        const add = (a: Record<string, number>, b: Record<string, number>) => {
          const out = { ...a };
          for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
          return out;
        };
        const l = state.learned;
        const learned = { confusions: add(l.confusions, other.confusions), bigrams: add(l.bigrams, other.bigrams), fixes: add(l.fixes, other.fixes) };
        await persistence.saveLearned(learned);
        set({ ...state, learned });
      }),
    /** Forgets everything learned from fixes. */
    resetLearned: () =>
      serial(async () => {
        const learned = emptyLearned();
        await persistence.saveLearned(learned);
        set({ ...state, learned });
      }),
    /** Removes words from the user's dictionary. True if any were there. */
    removeUserWords: (words: readonly string[]) =>
      serial(async () => {
        const userWords = new Set(state.userWords);
        for (const w of words) userWords.delete(w.trim().toLowerCase());
        if (userWords.size === state.userWords.size) return false;
        await persistence.saveUserWords([...userWords].sort());
        set({ ...state, userWords });
        return true;
      }),
    /** Adds words to the user's dictionary (stored lowercase). True if any were new. */
    addUserWords: (words: readonly string[]) =>
      serial(async () => {
        const userWords = new Set(state.userWords);
        for (const word of words) {
          const w = word.trim().toLowerCase();
          if (w) userWords.add(w);
        }
        if (userWords.size === state.userWords.size) return false;
        await persistence.saveUserWords([...userWords].sort());
        set({ ...state, userWords });
        return true;
      }),
    /** Creates folders that don't exist yet (e.g. empty folders from a backup). */
    ensureFolders: (paths: readonly string[]) =>
      serial(async () => {
        const library = ensureFolders(state.library, paths);
        if (library === state.library) return;
        await persistence.save(library);
        set({ ...state, library });
      }),
  };
}

export type Store = ReturnType<typeof createStore>;
