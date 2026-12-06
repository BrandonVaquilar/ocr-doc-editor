import type { DocumentOcr } from "../core/types";
import type { Learned } from "../verify/context";
import { emptyLibrary, walkDocuments, type LibraryFolder } from "../library/tree";

/**
 * Saves the library in the browser (IndexedDB), so it survives a reload.
 * Nothing leaves the machine. The tree and the files are written in one
 * transaction, so a crash can't leave a document without its file.
 */
export interface LibraryPersistence {
  load(): Promise<{ library: LibraryFolder; files: Map<string, Blob>; removedOrphans: number }>;
  /**
   * Saves the tree, adds files and OCR results, and deletes documents' files
   * and results, all in one transaction.
   */
  save(
    library: LibraryFolder,
    addFiles?: ReadonlyMap<string, Blob>,
    deleteIds?: readonly string[],
    addOcr?: ReadonlyMap<string, DocumentOcr>,
  ): Promise<void>;
  /** OCR results are loaded only when needed (they can be large). */
  loadOcr(docId: string): Promise<DocumentOcr | null>;
  /** Words the user added to the dictionary ("Add to dictionary"), for this library. */
  loadUserWords(): Promise<string[]>;
  saveUserWords(words: readonly string[]): Promise<void>;
  /** What the suggestions learned from the user's fixes (letter confusions, word pairs). */
  loadLearned(): Promise<Learned | null>;
  saveLearned(learned: Learned): Promise<void>;
  /** Deletes everything. */
  clear(): Promise<void>;
}

const DB_NAME = "ocr-doc-editor";
const DB_VERSION = 2; // 2: adds the OCR results store
const KV = "kv";
const FILES = "files";
const OCR = "ocr";
const LIBRARY_KEY = "library";
const USER_WORDS_KEY = "userWords";
const LEARNED_KEY = "learned";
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
      if (!db.objectStoreNames.contains(OCR)) db.createObjectStore(OCR);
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
      const tx = db.transaction([KV, FILES, OCR], "readwrite");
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
      for (const key of (await req(tx.objectStore(OCR).getAllKeys())) as string[]) {
        if (!ids.has(key)) tx.objectStore(OCR).delete(key);
      }
      await finished;
      return { library, files, removedOrphans };
    },

    async save(library, addFiles = new Map(), deleteIds = [], addOcr = new Map()) {
      const tx = db.transaction([KV, FILES, OCR], "readwrite");
      const finished = done(tx);
      tx.objectStore(KV).put({ schema: SCHEMA, library } satisfies StoredLibrary, LIBRARY_KEY);
      for (const [id, blob] of addFiles) tx.objectStore(FILES).put(blob, id);
      for (const [id, result] of addOcr) tx.objectStore(OCR).put(result, id);
      for (const id of deleteIds) {
        tx.objectStore(FILES).delete(id);
        tx.objectStore(OCR).delete(id);
      }
      await finished;
    },

    async loadOcr(docId) {
      const tx = db.transaction(OCR, "readonly");
      return ((await req(tx.objectStore(OCR).get(docId))) as DocumentOcr | undefined) ?? null;
    },

    async loadUserWords() {
      const tx = db.transaction(KV, "readonly");
      return ((await req(tx.objectStore(KV).get(USER_WORDS_KEY))) as string[] | undefined) ?? [];
    },

    async saveUserWords(words) {
      const tx = db.transaction(KV, "readwrite");
      const finished = done(tx);
      tx.objectStore(KV).put([...words], USER_WORDS_KEY);
      await finished;
    },

    async loadLearned() {
      const tx = db.transaction(KV, "readonly");
      return ((await req(tx.objectStore(KV).get(LEARNED_KEY))) as Learned | undefined) ?? null;
    },

    async saveLearned(learned) {
      const tx = db.transaction(KV, "readwrite");
      const finished = done(tx);
      tx.objectStore(KV).put(learned, LEARNED_KEY);
      await finished;
    },

    async clear() {
      const tx = db.transaction([KV, FILES, OCR], "readwrite");
      const finished = done(tx);
      tx.objectStore(KV).clear();
      tx.objectStore(FILES).clear();
      tx.objectStore(OCR).clear();
      await finished;
    },
  };
}

/** Fallback when IndexedDB is unavailable (some private-browsing modes): keeps data for this tab only. */
export function memoryPersistence(): LibraryPersistence {
  let library = emptyLibrary();
  let files = new Map<string, Blob>();
  let ocr = new Map<string, DocumentOcr>();
  let userWords: string[] = [];
  let learned: Learned | null = null;
  return {
    async load() {
      return { library: structuredClone(library), files: new Map(files), removedOrphans: 0 };
    },
    async save(next, addFiles = new Map(), deleteIds = [], addOcr = new Map()) {
      library = structuredClone(next);
      files = new Map([...files, ...addFiles]);
      ocr = new Map([...ocr, ...addOcr]);
      for (const id of deleteIds) {
        files.delete(id);
        ocr.delete(id);
      }
    },
    async loadOcr(docId) {
      return ocr.get(docId) ?? null;
    },
    async loadUserWords() {
      return [...userWords];
    },
    async saveUserWords(words) {
      userWords = [...words];
    },
    async loadLearned() {
      return learned && structuredClone(learned);
    },
    async saveLearned(next) {
      learned = structuredClone(next);
    },
    async clear() {
      library = emptyLibrary();
      userWords = [];
      learned = null;
      files = new Map();
      ocr = new Map();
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
