import { describe, expect, it } from "vitest";
import { documentKind, isHiddenOrSystem, MAX_FILE_BYTES, normalizePath, skipReason } from "./classify";

describe("documentKind", () => {
  it("accepts PDFs and images by extension, case-insensitively", () => {
    expect(documentKind("Lease.PDF")).toBe("pdf");
    expect(documentKind("scan.jpeg")).toBe("image");
    expect(documentKind("notes.txt")).toBeNull();
  });

  it("falls back to the MIME type when there is no extension", () => {
    expect(documentKind("scan", "image/png")).toBe("image");
    expect(documentKind("scan", "")).toBeNull();
  });
});

describe("isHiddenOrSystem", () => {
  it.each([".DS_Store", "Thumbs.db", "a/._lease.pdf", "__MACOSX/a/lease.pdf", ".git/x.pdf", "a/.hidden/b.pdf", ".env"])(
    "skips %s",
    (p) => expect(isHiddenOrSystem(p)).toBe(true),
  );
  it("keeps normal nested documents", () => {
    expect(isHiddenOrSystem("Clients/Acme/2026/lease.pdf")).toBe(false);
  });
});

describe("normalizePath", () => {
  it("cleans separators and dots", () => {
    expect(normalizePath("/Clients\\Acme/./lease.pdf")).toBe("Clients/Acme/lease.pdf");
  });
  it("rejects paths that climb out of the upload", () => {
    expect(normalizePath("Clients/../../etc/passwd")).toBeNull();
    expect(normalizePath("")).toBeNull();
  });
});

describe("skipReason", () => {
  it("gives a reason for each kind of skipped file", () => {
    expect(skipReason("a/lease.pdf", 100)).toBeNull();
    expect(skipReason("a/notes.docx", 100)).toBe("unsupported-type");
    expect(skipReason("a/.DS_Store", 100)).toBe("hidden-or-system");
    expect(skipReason("a/lease.pdf", 0)).toBe("empty");
    expect(skipReason("a/lease.pdf", MAX_FILE_BYTES + 1)).toBe("too-large");
  });
});
