import { describe, expect, it } from "vitest";
import type { DocumentOcr, Word } from "../core/types";
import { addDocuments, emptyLibrary } from "../library/tree";
import { memoryPersistence } from "../storage/libraryDb";
import { parseWordList } from "../verify/dictionary";
import { checkerKey } from "../verify/lexical";
import { startRecheck } from "./recheck";
import { createStore } from "./store";

const word = (id: string, text: string, ocr: number): Word => ({
  id, lineId: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, ocrText: text, alternatives: [], scores: { ocr, final: ocr }, review: "pending",
});
const result = (docId: string, verify?: string): DocumentOcr => ({
  docId, engine: "e", preprocess: "p", layout: "l", verify, createdAt: "",
  pages: [{ index: 0, widthPx: 1, heightPx: 1, dpi: 300, preserved: [], lines: [{ id: "l", bbox: { x: 0, y: 0, width: 1, height: 1 }, wordIds: ["a"] }], words: [word("a", "Acme", 0.99)] }],
});

async function setup() {
  const persistence = memoryPersistence();
  const { library } = addDocuments(emptyLibrary(), [{ id: "d1", path: "a.png", sha256: "x", docKind: "image", size: 1, mimeType: "image/png", lastModified: 0 }]);
  await persistence.save(library, new Map([["d1", new Blob(["x"])]]), [], new Map([["d1", result("d1", "old")]]));
  const store = createStore(persistence);
  await store.init();
  return { store, persistence };
}

describe("background re-check", () => {
  it("re-scores results made with older checks, and again when the user adds a word", async () => {
    const { store, persistence } = await setup();
    await store.setStatus("d1", { status: "ready" });
    const recheck = startRecheck(store, async () => ({ lexicon: parseWordList("the"), terms: null }));
    await recheck.run();
    let r = (await persistence.loadOcr("d1"))!;
    expect(r.verify).toBe(checkerKey(new Set()));
    expect(r.pages[0]!.words[0]!.scores.final).toBe(0.85); // "Acme" is unknown: underlined
    expect(store.get().library.children[0]).toMatchObject({ ocr: { toReview: 1 } });

    await store.addUserWords(["Acme"]);
    await recheck.run();
    r = (await persistence.loadOcr("d1"))!;
    expect(r.verify).toBe(checkerKey(new Set(["acme"])));
    expect(r.pages[0]!.words[0]!.scores.final).toBeGreaterThan(0.99);
    expect(store.get().library.children[0]).toMatchObject({ ocr: { toReview: 0 } });
  });

  it("leaves results that are up to date alone", async () => {
    const { store, persistence } = await setup();
    await store.setStatus("d1", { status: "ready" });
    await persistence.save(store.get().library, undefined, undefined, new Map([["d1", result("d1", checkerKey(new Set()))]]));
    await startRecheck(store, async () => ({ lexicon: parseWordList(""), terms: null })).run();
    expect((await persistence.loadOcr("d1"))!.pages[0]!.words[0]!.scores.final).toBe(0.99);
  });
});
