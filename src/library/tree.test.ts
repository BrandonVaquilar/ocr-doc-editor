import { describe, expect, it } from "vitest";
import { addDocuments, countDocuments, countFolders, emptyLibrary, walkDocuments, type LibraryFolder, type NewDocument } from "./tree";

const doc = (path: string, sha256 = path): NewDocument => ({
  id: `${path}#${sha256}`, path, sha256, docKind: "pdf", size: 10, mimeType: "application/pdf", lastModified: 0,
});

const names = (f: LibraryFolder) => f.children.map((c) => c.name);

describe("addDocuments", () => {
  it("rebuilds nested folders from relative paths", () => {
    const { library, added } = addDocuments(emptyLibrary(), [
      doc("Clients/Acme/2026/lease.pdf"),
      doc("Clients/Acme/invoice.pdf"),
      doc("Clients/Beta/contract.pdf"),
      doc("loose.png"),
    ]);
    expect(added).toHaveLength(4);
    expect(countDocuments(library)).toBe(4);
    expect(countFolders(library)).toBe(4); // Clients, Acme, 2026, Beta
    expect(names(library)).toEqual(["Clients", "loose.png"]);
    const acme = (library.children[0] as LibraryFolder).children[0] as LibraryFolder;
    expect(acme.path).toBe("Clients/Acme");
    expect(names(acme)).toEqual(["2026", "invoice.pdf"]);
    expect([...walkDocuments(library)].map((d) => d.path)).toContain("Clients/Acme/2026/lease.pdf");
  });

  it("sorts folders first, then in natural order", () => {
    const { library } = addDocuments(emptyLibrary(), [doc("Page 10.pdf"), doc("Page 2.pdf"), doc("Z/a.pdf")]);
    expect(names(library)).toEqual(["Z", "Page 2.pdf", "Page 10.pdf"]);
  });

  it("merges a second upload into existing folders (case-insensitive)", () => {
    const first = addDocuments(emptyLibrary(), [doc("Clients/a.pdf")]).library;
    const { library } = addDocuments(first, [doc("clients/b.pdf")]);
    expect(names(library)).toEqual(["Clients"]);
    expect(names(library.children[0] as LibraryFolder)).toEqual(["a.pdf", "b.pdf"]);
  });

  it("skips the same file uploaded twice and renames a different file with a taken name", () => {
    const first = addDocuments(emptyLibrary(), [doc("a/lease.pdf", "h1")]).library;
    const again = addDocuments(first, [doc("a/lease.pdf", "h1"), doc("a/lease.pdf", "h2")]);
    expect(again.duplicates).toEqual(["a/lease.pdf"]);
    expect(again.added.map((d) => d.path)).toEqual(["a/lease (2).pdf"]);
  });

  it("does not change the library it was given", () => {
    const lib = emptyLibrary();
    addDocuments(lib, [doc("a/b.pdf")]);
    expect(lib.children).toHaveLength(0);
  });
});
