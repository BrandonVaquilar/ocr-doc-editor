// @vitest-environment happy-dom
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";
import { indexedDbPersistence, memoryPersistence, type LibraryPersistence } from "../storage/libraryDb";

vi.mock("../ui/styles.css", () => ({}));
const { mountApp } = await import("./mount");

function folderFile(relPath: string, body = "%PDF-1.7 test"): File {
  const f = new File([body], relPath.split("/").pop()!, { type: "" });
  Object.defineProperty(f, "webkitRelativePath", { value: relPath });
  return f;
}

async function mount(persistence: LibraryPersistence = memoryPersistence(), confirm = () => true) {
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  await mountApp(root, { persistence, confirm, ocr: false }); // OCR runs in the browser tests
  return root;
}

async function pickFolder(root: HTMLElement, files: File[]) {
  const input = root.querySelector<HTMLInputElement>("input[webkitdirectory]")!;
  Object.defineProperty(input, "files", { value: files, configurable: true });
  input.dispatchEvent(new Event("change"));
  await vi.waitFor(() => expect(root.textContent).toContain("Imported"), { timeout: 3000 });
}

const docPaths = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".doc")].map((d) => d.dataset.path).sort();
const clickAction = (root: HTMLElement, label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();

describe("folder upload", () => {
  it("imports a nested folder into a matching library tree and reports skipped files", async () => {
    const root = await mount();
    expect(root.textContent).toContain("No documents yet");

    await pickFolder(root, [
      folderFile("Clients/Acme/2026/lease.pdf"),
      folderFile("Clients/Acme/invoice.png"),
      folderFile("Clients/Beta/contract.pdf"),
      folderFile("Clients/.DS_Store"),
      folderFile("Clients/Beta/notes.txt"),
    ]);

    expect(docPaths(root)).toEqual(["Clients/Acme/2026/lease.pdf", "Clients/Acme/invoice.png", "Clients/Beta/contract.pdf"]);
    expect(root.textContent).toContain("3 documents in 4 folders");
    expect(root.textContent).toContain("Imported 3 documents from 4 folders.");
    expect(root.textContent).toContain("Skipped 2 files");
    // New folders open on import (top two levels), deeper ones stay closed.
    const open = [...root.querySelectorAll<HTMLDetailsElement>("details[open] > summary .name")].map((n) => n.textContent);
    expect(open).toEqual(["Clients", "Acme", "Beta"]);
  });

  it("renders file names as text, never as HTML", async () => {
    const root = await mount();
    await pickFolder(root, [folderFile('Evil/<img src=x onerror="alert(1)">.pdf')]);
    expect(root.querySelector("img[onerror], img[src=x], .library img")).toBeNull(); // the brand logo in the header is the only image
    expect(root.textContent).toContain('<img src=x onerror="alert(1)">.pdf');
  });
});

describe("saved library", () => {
  it("is still there after a reload", async () => {
    const factory = new IDBFactory();
    const first = await mount(await indexedDbPersistence(factory));
    await pickFolder(first, [folderFile("Cases/2026/a.pdf"), folderFile("Cases/b.pdf")]);

    const reloaded = await mount(await indexedDbPersistence(factory));
    expect(docPaths(reloaded)).toEqual(["Cases/2026/a.pdf", "Cases/b.pdf"]);
  });

  it("renames a folder inline and keeps it after a reload", async () => {
    const factory = new IDBFactory();
    const root = await mount(await indexedDbPersistence(factory));
    await pickFolder(root, [folderFile("Cases/a.pdf")]);

    clickAction(root, "Rename folder Cases");
    const input = root.querySelector<HTMLInputElement>(".inline-input")!;
    input.value = "Closed cases";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await vi.waitFor(() => expect(docPaths(root)).toEqual(["Closed cases/a.pdf"]));

    expect(docPaths(await mount(await indexedDbPersistence(factory)))).toEqual(["Closed cases/a.pdf"]);
  });

  it("shows why a rename was refused", async () => {
    const root = await mount();
    await pickFolder(root, [folderFile("A/x.pdf"), folderFile("B/y.pdf")]);
    clickAction(root, "Rename folder A");
    const input = root.querySelector<HTMLInputElement>(".inline-input")!;
    input.value = "b";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await vi.waitFor(() => expect(root.querySelector(".inline-error")?.textContent).toContain("already"));
  });

  it("moves a document with the Move menu", async () => {
    const root = await mount();
    await pickFolder(root, [folderFile("A/x.pdf"), folderFile("B/y.pdf")]);
    clickAction(root, "Move document x.pdf");
    const select = root.querySelector<HTMLSelectElement>("select.inline-input")!;
    select.value = "B";
    select.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(docPaths(root)).toEqual(["B/x.pdf", "B/y.pdf"]));
  });

  it("deletes a folder only after confirmation", async () => {
    let answer = false;
    const root = await mount(memoryPersistence(), () => answer);
    await pickFolder(root, [folderFile("A/x.pdf"), folderFile("B/y.pdf")]);

    clickAction(root, "Delete folder A");
    await new Promise((r) => setTimeout(r, 20));
    expect(docPaths(root)).toHaveLength(2);

    answer = true;
    clickAction(root, "Delete folder A");
    await vi.waitFor(() => expect(docPaths(root)).toEqual(["B/y.pdf"]));
  });
});
