import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { addDocuments, emptyLibrary, removeNode, type NewDocument } from "../library/tree";
import { indexedDbPersistence, memoryPersistence } from "./libraryDb";

const doc = (path: string): NewDocument => ({ id: `id-${path}`, path, sha256: path, docKind: "pdf", size: 3, mimeType: "application/pdf", lastModified: 0 });

describe("indexedDbPersistence", () => {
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
