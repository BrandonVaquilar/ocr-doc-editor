import { describe, expect, it } from "vitest";
import { prepareImport } from "./importFiles";

const picked = (path: string, body = "%PDF-1.7", type = "") => ({ file: new File([body], path.split("/").pop()!, { type }), path });

describe("prepareImport", () => {
  it("keeps documents with hashes and reports skipped files with reasons", async () => {
    let n = 0;
    const progress: number[] = [];
    const r = await prepareImport(
      [picked("Clients/a.pdf"), picked("Clients/.DS_Store"), picked("Clients/notes.txt"), picked("Clients/empty.pdf", ""), picked("../evil.pdf")],
      (done) => progress.push(done),
      () => `id${n++}`,
    );
    expect(r.docs.map((d) => [d.id, d.path, d.docKind])).toEqual([["id0", "Clients/a.pdf", "pdf"]]);
    expect(r.docs[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.files.get("id0")?.name).toBe("a.pdf");
    expect(r.skipped.map((s) => s.reason)).toEqual(["hidden-or-system", "unsupported-type", "empty", "unsafe-path"]);
    expect(progress).toEqual([1, 2, 3, 4, 5]);
  });
});
