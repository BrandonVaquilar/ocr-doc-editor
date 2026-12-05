import { addDocuments, emptyLibrary, type LibraryFolder } from "../library/tree";
import type { Prepared } from "../ingest/importFiles";

/**
 * App state. In memory for now; persisted to IndexedDB in a later step
 * (see docs/ROADMAP.md, Phase 1).
 */
export interface State {
  library: LibraryFolder;
  /** Original file bytes by document id. Never modified. */
  files: Map<string, File>;
}

type Listener = (s: State) => void;

export function createStore() {
  let state: State = { library: emptyLibrary(), files: new Map() };
  const listeners = new Set<Listener>();

  return {
    get: () => state,
    subscribe(fn: Listener) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Adds prepared documents to the library and returns what happened. */
    addPrepared(p: Prepared) {
      const result = addDocuments(state.library, p.docs);
      const files = new Map(state.files);
      for (const d of result.added) files.set(d.id, p.files.get(d.id)!);
      state = { library: result.library, files };
      for (const fn of listeners) fn(state);
      return result;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
