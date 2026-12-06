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
  type EditError,
  type LibraryFolder,
} from "../library/tree";
import type { LibraryPersistence } from "../storage/libraryDb";

/**
 * App state. Every change is saved first and shown second, so what the user
 * sees is always what is stored. Changes run one at a time, in order.
 */
export interface State {
  library: LibraryFolder;
  /** Original file bytes by document id. Never modified. */
  files: Map<string, Blob>;
}

type Listener = (s: State) => void;
export type EditOutcome = { ok: true } | { ok: false; error: EditError };

export function createStore(persistence: LibraryPersistence) {
  let state: State = { library: emptyLibrary(), files: new Map() };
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
    for (const id of removed) files.delete(id);
    set({ library: result.library, files });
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
        set({ library: loaded.library, files: loaded.files });
        return loaded;
      }),
    addPrepared: (p: Prepared) =>
      serial(async (): Promise<AddResult> => {
        const result = addDocuments(state.library, p.docs);
        const newFiles = new Map(result.added.map((d) => [d.id, p.files.get(d.id)!] as const));
        await persistence.save(result.library, newFiles);
        set({ library: result.library, files: new Map([...state.files, ...newFiles]) });
        return result;
      }),
    rename: (path: string, name: string) => serial(() => applyEdit(renameNode(state.library, path, name))),
    move: (path: string, toFolder: string) => serial(() => applyEdit(moveNode(state.library, path, toFolder))),
    remove: (path: string) => serial(() => applyEdit(removeNode(state.library, path))),
    newFolder: (parent: string, name: string) => serial(() => applyEdit(createFolder(state.library, parent, name))),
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
