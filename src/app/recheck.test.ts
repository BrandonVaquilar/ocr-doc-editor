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

  it("re-scores off the main thread when it can, and never overwrites a fix made meanwhile", async () => {
    const { store, persistence } = await setup();
    await store.setStatus("d1", { status: "ready" });
    let calls = 0;
    const offThread = async (r: DocumentOcr, words: ReadonlySet<string>) => {
      calls++;
      if (calls === 1) {
        // The user fixes the word while the worker is busy.
        await store.updateOcr("d1", (cur) => ({ ...cur, pages: cur.pages.map((p) => ({ ...p, words: p.words.map((w) => ({ ...w, review: "corrected" as const, correctedText: "Acne" })) })) }));
      }
      return { ...r, verify: checkerKey(words), pages: r.pages.map((p) => ({ ...p, words: p.words.map((w) => ({ ...w, scores: { ...w.scores, final: 0.5 } })) })) };
    };
    await startRecheck(store, async () => ({ lexicon: parseWordList("the"), terms: null }), offThread).run();
    const r = (await persistence.loadOcr("d1"))!;
    expect(calls).toBe(2); // went round again with the fix in
    expect(r.pages[0]!.words[0]).toMatchObject({ correctedText: "Acne", review: "corrected", scores: { final: 0.5 } });
  });

  it("falls back to the main thread when the worker fails", async () => {
    const { store, persistence } = await setup();
    await store.setStatus("d1", { status: "ready" });
    const warn = console.warn;
    console.warn = () => {};
    try {
      await startRecheck(store, async () => ({ lexicon: parseWordList("the"), terms: null }), async () => { throw new Error("no worker"); }).run();
    } finally {
      console.warn = warn;
    }
    expect((await persistence.loadOcr("d1"))!.pages[0]!.words[0]!.scores.final).toBe(0.85);
  });
});
