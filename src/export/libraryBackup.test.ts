import { strFromU8, unzipSync, zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../core/hash";
import { expandZips, MAX_ZIP_ENTRIES } from "../ingest/zip";
import { prepareImport, verifyAgainstBackup } from "../ingest/importFiles";
import { addDocuments, createFolder, emptyLibrary, ensureFolders, findNode, type NewDocument } from "../library/tree";
import { buildBackup, MANIFEST_NAME, parseManifest } from "./libraryBackup";

async function libraryWith(files: Record<string, string>) {
  const docs: NewDocument[] = [];
  const bytes = new Map<string, Uint8Array>();
  for (const [path, text] of Object.entries(files)) {
    const data = strToU8(text);
    const id = `id-${path}`;
    docs.push({ id, path, sha256: await sha256Hex(data), docKind: "pdf", size: data.length, mimeType: "application/pdf", lastModified: Date.UTC(2026, 0, 5) });
    bytes.set(id, data);
  }
  return { library: addDocuments(emptyLibrary(), docs).library, bytes };
}

const asPicked = (zip: Uint8Array, path: string) => ({ file: new File([zip as BlobPart], path.split("/").pop()!), path });

describe("buildBackup", () => {
  it("stores documents at their library paths plus a manifest with hashes and empty folders", async () => {
    const { library, bytes } = await libraryWith({ "Clients/Acme/lease.pdf": "%PDF lease", "loose.pdf": "%PDF loose" });
    const withEmpty = createFolder(library, "Clients", "Empty");
    if (!withEmpty.ok) throw new Error();
    const zip = buildBackup(withEmpty.library, bytes, new Date("2026-12-06T00:00:00Z"));

    const entries = unzipSync(zip);
    expect(Object.keys(entries).sort()).toEqual(["Clients/Acme/lease.pdf", "loose.pdf", MANIFEST_NAME]);
    expect(strFromU8(entries["Clients/Acme/lease.pdf"]!)).toBe("%PDF lease");
    const manifest = parseManifest(strFromU8(entries[MANIFEST_NAME]!))!;
    expect(manifest.folders).toEqual(["Clients", "Clients/Acme", "Clients/Empty"]);
    expect(manifest.documents.map((d) => d.path).sort()).toEqual(["Clients/Acme/lease.pdf", "loose.pdf"]);
    expect(manifest.userWords).toEqual([]);
  });
});

describe("restoring a backup", () => {
  it("round-trips paths, hashes and empty folders", async () => {
    const { library, bytes } = await libraryWith({ "Clients/Acme/lease.pdf": "%PDF lease" });
    const withEmpty = createFolder(library, "", "Archive");
    if (!withEmpty.ok) throw new Error();
    const zip = buildBackup(withEmpty.library, bytes);

    const ex = await expandZips([asPicked(zip, "backup.zip")]);
    expect(ex.backups).toBe(1);
    const prepared = verifyAgainstBackup(await prepareImport(ex.picked), ex.expectedHashes);
    expect(prepared.skipped).toEqual([]);
    const restored = ensureFolders(addDocuments(emptyLibrary(), prepared.docs).library, ex.folders);
    expect(findNode(restored, "Clients/Acme/lease.pdf")?.node.kind).toBe("document");
    expect(findNode(restored, "Archive")?.node.kind).toBe("folder");
  });

  it("refuses files that changed after the backup was made", async () => {
    const { library, bytes } = await libraryWith({ "a.pdf": "%PDF original" });
    const entries = unzipSync(buildBackup(library, bytes));
    entries["a.pdf"] = strToU8("%PDF tampered");
    const ex = await expandZips([asPicked(zipSync(entries), "backup.zip")]);
    const prepared = verifyAgainstBackup(await prepareImport(ex.picked), ex.expectedHashes);
    expect(prepared.docs).toEqual([]);
    expect(prepared.skipped).toEqual([{ path: "a.pdf", reason: "changed-since-backup" }]);
  });
});

describe("expandZips", () => {
  it("unpacks a plain zip into a folder named after it, next to where it was", async () => {
    const zip = zipSync({ "scan1.png": strToU8("png"), "sub/scan2.pdf": strToU8("%PDF") });
    const ex = await expandZips([asPicked(zip, "Inbox/Scans.zip"), { file: new File(["x"], "a.pdf"), path: "a.pdf" }]);
    expect(ex.picked.map((p) => p.path).sort()).toEqual(["Inbox/Scans/scan1.png", "Inbox/Scans/sub/scan2.pdf", "a.pdf"]);
    expect(ex.backups).toBe(0);
  });

  it("skips unreadable zips and zips over the limits", async () => {
    const tooMany = zipSync(Object.fromEntries(Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => [`f${i}.pdf`, strToU8("x")])));
    const ex = await expandZips([
      { file: new File(["not a zip"], "bad.zip"), path: "bad.zip" },
      asPicked(tooMany, "huge.zip"),
    ]);
    expect(ex.skipped).toEqual([
      { path: "bad.zip", reason: "zip-unreadable" },
      { path: "huge.zip", reason: "zip-too-large" },
    ]);
    expect(ex.picked).toEqual([]);
  });

  it("keeps paths inside the zip from escaping the upload", async () => {
    const zip = zipSync({ "../../evil.pdf": strToU8("%PDF") });
    const ex = await expandZips([asPicked(zip, "x.zip")]);
    const prepared = await prepareImport(ex.picked);
    expect(prepared.docs).toEqual([]);
    expect(prepared.skipped[0]?.reason).toBe("unsafe-path");
  });

  it("carries the user's dictionary words, and reads backups made before it existed", () => {
    const zip = buildBackup(emptyLibrary(), new Map(), new Date(0), ["zeta", "acme"]);
    expect(parseManifest(strFromU8(unzipSync(zip)[MANIFEST_NAME]!))!.userWords).toEqual(["acme", "zeta"]);
    const old = { format: "ocr-doc-editor-backup", version: 1, exportedAt: "", folders: [], documents: [] };
    expect(parseManifest(JSON.stringify(old))).not.toBeNull();
    expect(parseManifest(JSON.stringify({ ...old, userWords: [1] }))).toBeNull();
  });
});
