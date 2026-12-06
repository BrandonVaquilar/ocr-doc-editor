import { describe, expect, it } from "vitest";
import { collectFromEntries, collectFromInput, type FsDirectoryEntry, type FsEntry, type FsFileEntry } from "./collect";

const file = (name: string, body = "x") => new File([body], name);

function fileEntry(fullPath: string): FsFileEntry {
  const name = fullPath.split("/").pop()!;
  return { isFile: true, isDirectory: false, name, fullPath, file: (ok) => ok(file(name)) };
}

/** Fake directory whose reader returns children in batches, like Chrome (100 per call). */
function dirEntry(fullPath: string, children: FsEntry[], batch = 2): FsDirectoryEntry {
  return {
    isFile: false,
    isDirectory: true,
    name: fullPath.split("/").pop()!,
    fullPath,
    createReader() {
      let i = 0;
      return {
        readEntries(ok) {
          ok(children.slice(i, i + batch));
          i += batch;
        },
      };
    },
  };
}

describe("collectFromEntries", () => {
  it("walks nested folders and reads directories in batches", async () => {
    const tree = dirEntry("/Clients", [
      dirEntry("/Clients/Acme", [fileEntry("/Clients/Acme/a.pdf"), fileEntry("/Clients/Acme/b.pdf"), dirEntry("/Clients/Acme/2026", [fileEntry("/Clients/Acme/2026/c.pdf")])]),
      fileEntry("/Clients/top.png"),
      fileEntry("/Clients/notes.txt"),
    ]);
    const { files, truncated } = await collectFromEntries([tree, fileEntry("/loose.pdf")]);
    expect(truncated).toBe(false);
    expect(files.map((f) => f.path).sort()).toEqual([
      "Clients/Acme/2026/c.pdf",
      "Clients/Acme/a.pdf",
      "Clients/Acme/b.pdf",
      "Clients/notes.txt",
      "Clients/top.png",
      "loose.pdf",
    ]);
  });
});

describe("collectFromInput", () => {
  it("uses webkitRelativePath from a folder picker, else the name", () => {
    const inFolder = file("a.pdf");
    Object.defineProperty(inFolder, "webkitRelativePath", { value: "Clients/Acme/a.pdf" });
    const { files } = collectFromInput([inFolder, file("b.pdf")]);
    expect(files.map((f) => f.path)).toEqual(["Clients/Acme/a.pdf", "b.pdf"]);
  });
});
