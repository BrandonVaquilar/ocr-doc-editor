import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { addDocuments, emptyLibrary, removeNode, type NewDocument } from "../library/tree";
import { indexedDbPersistence, memoryPersistence } from "./libraryDb";

const doc = (path: string): NewDocument => ({ id: `id-${path}`, path, sha256: path, docKind: "pdf", size: 3, mimeType: "application/pdf", lastModified: 0 });

describe("indexedDbPersistence", () => {
  it("keeps the user's dictionary words across reopening, and clears them", async () => {
    const factory = new IDBFactory();
    const db = await indexedDbPersistence(factory);
    expect(await db.loadUserWords()).toEqual([]);
    await db.saveUserWords(["acme", "hereinafter"]);
    expect(await (await indexedDbPersistence(factory)).loadUserWords()).toEqual(["acme", "hereinafter"]);
    await db.clear();
    expect(await db.loadUserWords()).toEqual([]);
  });

  it("starts empty", async () => {
    const db = await indexedDbPersistence(new IDBFactory());
    const { library, files } = await db.load();
    expect(library.children).toEqual([]);
    expect(files.size).toBe(0);
  });

  it("keeps the tree and files across reopening (a page reload)", async () => {
    const factory = new IDBFactory();
    const first = await indexedDbPersistence(factory);
    const { library, added } = addDocuments(emptyLibrary(), [doc("Clients/a.pdf"), doc("Clients/Acme/b.pdf")]);
    await first.save(library, new Map(added.map((d) => [d.id, new Blob(["pdf"])])));

    const reopened = await indexedDbPersistence(factory);
    const loaded = await reopened.load();
    expect(loaded.library).toEqual(library);
    expect([...loaded.files.keys()].sort()).toEqual(["id-Clients/Acme/b.pdf", "id-Clients/a.pdf"]);
    expect(await loaded.files.get("id-Clients/a.pdf")!.text()).toBe("pdf");
  });

  it("deletes files together with their documents", async () => {
    const factory = new IDBFactory();
    const db = await indexedDbPersistence(factory);
    const { library, added } = addDocuments(emptyLibrary(), [doc("A/a.pdf"), doc("B/b.pdf")]);
    await db.save(library, new Map(added.map((d) => [d.id, new Blob(["x"])])));
    const removed = removeNode(library, "A");
    if (!removed.ok) throw new Error("remove failed");
    await db.save(removed.library, undefined, removed.removedIds);

    const loaded = await (await indexedDbPersistence(factory)).load();
    expect([...loaded.files.keys()]).toEqual(["id-B/b.pdf"]);
  });

  it("cleans up files whose document no longer exists", async () => {
    const factory = new IDBFactory();
    const db = await indexedDbPersistence(factory);
    await db.save(emptyLibrary(), new Map([["stray", new Blob(["x"])]]));
    const loaded = await db.load();
    expect(loaded.removedOrphans).toBe(1);
    expect(loaded.files.size).toBe(0);
  });
});

describe("memoryPersistence", () => {
  it("behaves like the IndexedDB store within one session", async () => {
    const mem = memoryPersistence();
    const { library, added } = addDocuments(emptyLibrary(), [doc("a.pdf")]);
    await mem.save(library, new Map(added.map((d) => [d.id, new Blob(["x"])])));
    expect((await mem.load()).files.size).toBe(1);
  });
});

describe("OCR results", () => {
  const result = (docId: string) => ({ docId, engine: "e", preprocess: "p", layout: "l", createdAt: "", pages: [] });

  it("are saved with the tree, loaded on demand, and deleted with their document", async () => {
    const factory = new IDBFactory();
    const db = await indexedDbPersistence(factory);
    const { library, added } = addDocuments(emptyLibrary(), [doc("A/a.pdf")]);
    const id = added[0]!.id;
    await db.save(library, new Map([[id, new Blob(["x"])]]));
    await db.save(library, undefined, undefined, new Map([[id, result(id)]]));

    const reopened = await indexedDbPersistence(factory);
    expect((await reopened.loadOcr(id))?.docId).toBe(id);

    const removed = removeNode(library, "A");
    if (!removed.ok) throw new Error();
    await reopened.save(removed.library, undefined, removed.removedIds);
    expect(await reopened.loadOcr(id)).toBeNull();
  });

  it("upgrades a version 1 database without losing the library", async () => {
    const factory = new IDBFactory();
    // Create a v1 database by hand, as the previous release did.
    await new Promise<void>((ok) => {
      const r = factory.open("ocr-doc-editor", 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("kv");
        r.result.createObjectStore("files");
      };
      r.onsuccess = () => {
        const { library } = addDocuments(emptyLibrary(), [doc("Old/a.pdf")]);
        const tx = r.result.transaction(["kv"], "readwrite");
        tx.objectStore("kv").put({ schema: 1, library }, "library");
        tx.oncomplete = () => (r.result.close(), ok());
      };
    });
    const db = await indexedDbPersistence(factory);
    const loaded = await db.load();
    expect(loaded.library.children[0]?.name).toBe("Old");
    expect(await db.loadOcr("anything")).toBeNull();
  });
});
