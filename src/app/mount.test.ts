// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";

vi.mock("../ui/styles.css", () => ({}));
const { mountApp } = await import("./mount");

function folderFile(relPath: string, body = "%PDF-1.7 test"): File {
  const f = new File([body], relPath.split("/").pop()!, { type: "" });
  Object.defineProperty(f, "webkitRelativePath", { value: relPath });
  return f;
}

async function pickFolder(root: HTMLElement, files: File[]) {
  const input = root.querySelector<HTMLInputElement>("input[webkitdirectory]")!;
  Object.defineProperty(input, "files", { value: files, configurable: true });
  input.dispatchEvent(new Event("change"));
  await vi.waitFor(() => expect(root.querySelector('[role="status"].notice, .notice')).not.toBeNull(), { timeout: 3000 });
}

describe("folder upload", () => {
  it("imports a nested folder into a matching library tree and reports skipped files", async () => {
    const root = document.createElement("div");
    document.body.replaceChildren(root);
    mountApp(root);
    expect(root.textContent).toContain("No documents yet");

    await pickFolder(root, [
      folderFile("Clients/Acme/2026/lease.pdf"),
      folderFile("Clients/Acme/invoice.png"),
      folderFile("Clients/Beta/contract.pdf"),
      folderFile("Clients/.DS_Store"),
      folderFile("Clients/Beta/notes.txt"),
    ]);

    const docs = [...root.querySelectorAll<HTMLElement>(".doc")].map((d) => d.dataset.path);
    expect(docs.sort()).toEqual(["Clients/Acme/2026/lease.pdf", "Clients/Acme/invoice.png", "Clients/Beta/contract.pdf"]);
    expect(root.textContent).toContain("3 documents in 4 folders");
    expect(root.textContent).toContain("Imported 3 documents from 4 folders.");
    expect(root.textContent).toContain("Skipped 2 files");
    // New folders open on import (top two levels), deeper ones stay closed.
    const open = [...root.querySelectorAll<HTMLDetailsElement>("details[open] > summary .name")].map((n) => n.textContent);
    expect(open).toEqual(["Clients", "Acme", "Beta"]);
  });

  it("renders file names as text, never as HTML", async () => {
    const root = document.createElement("div");
    document.body.replaceChildren(root);
    mountApp(root);
    await pickFolder(root, [folderFile('Evil/<img src=x onerror="alert(1)">.pdf')]);
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain('<img src=x onerror="alert(1)">.pdf');
  });
});
