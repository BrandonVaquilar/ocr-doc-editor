import { emptyLibrary, walkDocuments, type LibraryFolder } from "../library/tree";

/**
 * Saves the library in the browser (IndexedDB), so it survives a reload.
 * Nothing leaves the machine. The tree and the files are written in one
 * transaction, so a crash can't leave a document without its file.
 */
export interface LibraryPersistence {
  load(): Promise<{ library: LibraryFolder; files: Map<string, Blob>; removedOrphans: number }>;
  /** Saves the tree and adds files, atomically. */
  save(library: LibraryFolder, addFiles?: ReadonlyMap<string, Blob>, deleteIds?: readonly string[]): Promise<void>;
  /** Deletes everything. */
  clear(): Promise<void>;
}

const DB_NAME = "ocr-doc-editor";
const DB_VERSION = 1;
const KV = "kv";
const FILES = "files";
const LIBRARY_KEY = "library";
/** Bumped when the stored tree's shape changes; older data is migrated in `load`. */
const SCHEMA = 1;

interface StoredLibrary {
  schema: number;
  library: LibraryFolder;
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, err) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => err(r.error);
  });

const done = (tx: IDBTransaction) =>
  new Promise<void>((ok, err) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => err(tx.error);
    tx.onabort = () => err(tx.error ?? new Error("IndexedDB transaction aborted"));
  });

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((ok, err) => {
    const r = factory.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES);
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => err(r.error);
    r.onblocked = () => err(new Error("Library storage is open in an older tab. Close other tabs of this app and reload."));
  });
}

export async function indexedDbPersistence(factory: IDBFactory = globalThis.indexedDB): Promise<LibraryPersistence> {
  const db = await openDb(factory);

  return {
    async load() {
      const tx = db.transaction([KV, FILES], "readwrite");
      const finished = done(tx);
      const stored = (await req(tx.objectStore(KV).get(LIBRARY_KEY))) as StoredLibrary | undefined;
      const library = stored?.schema === SCHEMA ? stored.library : emptyLibrary();
      const ids = new Set([...walkDocuments(library)].map((d) => d.id));

      const files = new Map<string, Blob>();
      const keys = (await req(tx.objectStore(FILES).getAllKeys())) as string[];
      let removedOrphans = 0;
      for (const key of keys) {
        if (!ids.has(key)) {
          // A file whose document is gone (e.g. the tab closed mid-delete): free the space.
          tx.objectStore(FILES).delete(key);
          removedOrphans++;
          continue;
        }
        files.set(key, (await req(tx.objectStore(FILES).get(key))) as Blob);
      }
      await finished;
      return { library, files, removedOrphans };
    },

    async save(library, addFiles = new Map(), deleteIds = []) {
      const tx = db.transaction([KV, FILES], "readwrite");
      const finished = done(tx);
      tx.objectStore(KV).put({ schema: SCHEMA, library } satisfies StoredLibrary, LIBRARY_KEY);
      for (const [id, blob] of addFiles) tx.objectStore(FILES).put(blob, id);
      for (const id of deleteIds) tx.objectStore(FILES).delete(id);
      await finished;
    },

    async clear() {
      const tx = db.transaction([KV, FILES], "readwrite");
      const finished = done(tx);
      tx.objectStore(KV).clear();
      tx.objectStore(FILES).clear();
      await finished;
    },
  };
}

/** Fallback when IndexedDB is unavailable (some private-browsing modes): keeps data for this tab only. */
export function memoryPersistence(): LibraryPersistence {
  let library = emptyLibrary();
  let files = new Map<string, Blob>();
  return {
    async load() {
      return { library: structuredClone(library), files: new Map(files), removedOrphans: 0 };
    },
    async save(next, addFiles = new Map(), deleteIds = []) {
      library = structuredClone(next);
      files = new Map([...files, ...addFiles]);
      for (const id of deleteIds) files.delete(id);
    },
    async clear() {
      library = emptyLibrary();
      files = new Map();
    },
  };
}

/** Asks the browser not to evict the library under storage pressure. Best effort. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
