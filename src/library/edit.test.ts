import { describe, expect, it } from "vitest";
import { addDocuments, createFolder, emptyLibrary, findNode, moveNode, removeNode, renameNode, walkDocuments, type LibraryFolder, type NewDocument } from "./tree";

const doc = (path: string): NewDocument => ({ id: path, path, sha256: path, docKind: "pdf", size: 1, mimeType: "", lastModified: 0 });
const lib = () => addDocuments(emptyLibrary(), [doc("Clients/Acme/2026/lease.pdf"), doc("Clients/Acme/invoice.pdf"), doc("Clients/Beta/contract.pdf")]).library;
const paths = (l: LibraryFolder) => [...walkDocuments(l)].map((d) => d.path).sort();
const ok = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
};

describe("renameNode", () => {
  it("renames a folder and updates every path below it", () => {
    const r = ok(renameNode(lib(), "Clients/Acme", "Acme Corp"));
    expect(paths(r.library)).toEqual(["Clients/Acme Corp/2026/lease.pdf", "Clients/Acme Corp/invoice.pdf", "Clients/Beta/contract.pdf"]);
  });
  it("rejects bad names and names already used in the folder", () => {
    expect(renameNode(lib(), "Clients/Acme", "a/b")).toEqual({ ok: false, error: "invalid-name" });
    expect(renameNode(lib(), "Clients/Acme", "  ")).toEqual({ ok: false, error: "invalid-name" });
    expect(renameNode(lib(), "Clients/Acme", "beta")).toEqual({ ok: false, error: "name-taken" });
    expect(renameNode(lib(), "Nope", "x")).toEqual({ ok: false, error: "not-found" });
  });
  it("allows changing only the case of a name", () => {
    expect(paths(ok(renameNode(lib(), "Clients/Beta", "BETA")).library)).toContain("Clients/BETA/contract.pdf");
  });
});

describe("moveNode", () => {
  it("moves a document into another folder", () => {
    const r = ok(moveNode(lib(), "Clients/Acme/invoice.pdf", "Clients/Beta"));
    expect(paths(r.library)).toContain("Clients/Beta/invoice.pdf");
  });
  it("moves a folder with its contents, including to the root", () => {
    const r = ok(moveNode(lib(), "Clients/Acme/2026", ""));
    expect(paths(r.library)).toContain("2026/lease.pdf");
  });
  it("refuses to move a folder into itself or onto a taken name", () => {
    expect(moveNode(lib(), "Clients", "Clients/Acme")).toEqual({ ok: false, error: "into-itself" });
    const withClash = ok(createFolder(lib(), "Clients/Beta", "2026")).library;
    expect(moveNode(withClash, "Clients/Acme/2026", "Clients/Beta")).toEqual({ ok: false, error: "name-taken" });
  });
});

describe("removeNode", () => {
  it("removes a folder and reports every document id inside it", () => {
    const r = ok(removeNode(lib(), "Clients/Acme"));
    expect(r.removedIds.sort()).toEqual(["Clients/Acme/2026/lease.pdf", "Clients/Acme/invoice.pdf"]);
    expect(paths(r.library)).toEqual(["Clients/Beta/contract.pdf"]);
  });
  it("never removes the root", () => {
    expect(removeNode(lib(), "")).toEqual({ ok: false, error: "not-found" });
  });
});

describe("createFolder", () => {
  it("creates an empty folder", () => {
    const r = ok(createFolder(lib(), "Clients", "Gamma"));
    expect(findNode(r.library, "Clients/Gamma")?.node.kind).toBe("folder");
  });
});
