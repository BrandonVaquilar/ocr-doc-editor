import { describe, expect, it } from "vitest";
import { sha256Hex } from "./hash";
import { buildProvenance, recordChange, shouldMarkEdited } from "./provenance";
import type { Project } from "./types";

const project = (): Project => ({
  id: "p1",
  createdAt: "2026-12-05T00:00:00.000Z",
  source: { fileName: "lease.pdf", mimeType: "application/pdf", sha256: "ab".repeat(32) },
  pages: [],
  changeLog: [],
});

const change = (from: string, to: string) => ({ at: "2026-12-05T01:00:00.000Z", pageIndex: 0, wordId: "w1", from, to });

describe("sha256Hex", () => {
  it("matches the known digest of 'abc'", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("recordChange", () => {
  it("appends real changes without mutating the project", () => {
    const p = project();
    const next = recordChange(p, change("Jhon", "John"));
    expect(next.changeLog).toHaveLength(1);
    expect(p.changeLog).toHaveLength(0);
  });

  it("ignores changes that keep the same text", () => {
    const p = project();
    expect(recordChange(p, change("John", "John"))).toBe(p);
  });
});

describe("buildProvenance", () => {
  it("carries the original hash and the change log", () => {
    const p = recordChange(project(), change("Jhon", "John"));
    const prov = buildProvenance(p, new Date("2026-12-06T00:00:00Z"));
    expect(prov.original.sha256).toBe(p.source.sha256);
    expect(prov).toMatchObject({ edited: true, changeCount: 1, exportedAt: "2026-12-06T00:00:00.000Z" });
  });

  it("marks the export only when something changed and marking is on", () => {
    expect(shouldMarkEdited(project())).toBe(false);
    const edited = recordChange(project(), change("a", "b"));
    expect(shouldMarkEdited(edited)).toBe(true);
    expect(shouldMarkEdited(edited, { markEdited: false })).toBe(false);
  });
});
