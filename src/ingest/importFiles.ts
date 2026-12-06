import { sha256Hex } from "../core/hash";
import { documentKind, normalizePath, skipReason, type SkipReason } from "../library/classify";
import type { NewDocument } from "../library/tree";
import type { PickedFile } from "./collect";

export interface Skipped {
  path: string;
  reason: SkipReason;
}

export interface Prepared {
  docs: NewDocument[];
  /** File bytes by document id. */
  files: Map<string, File>;
  skipped: Skipped[];
}

/**
 * Filters picked files down to documents and hashes each one (SHA-256, for
 * the audit trail and duplicate detection). `onProgress` is called after each file.
 */
export async function prepareImport(
  picked: readonly PickedFile[],
  onProgress?: (done: number, total: number) => void,
  newId: () => string = () => globalThis.crypto.randomUUID(),
): Promise<Prepared> {
  const docs: NewDocument[] = [];
  const files = new Map<string, File>();
  const skipped: Skipped[] = [];

  for (const [i, { file, path: rawPath }] of picked.entries()) {
    const path = normalizePath(rawPath);
    const reason = path ? skipReason(path, file.size, file.type) : "unsafe-path";
    if (!path || reason) {
      skipped.push({ path: rawPath, reason: reason ?? "unsafe-path" });
    } else {
      const id = newId();
      docs.push({
        id,
        path,
        docKind: documentKind(path, file.type)!,
        size: file.size,
        mimeType: file.type,
        lastModified: file.lastModified,
        sha256: await sha256Hex(await file.arrayBuffer()),
      });
      files.set(id, file);
    }
    onProgress?.(i + 1, picked.length);
  }
  return { docs, files, skipped };
}

/**
 * Backups carry each file's hash. A restored file whose hash differs was
 * changed or corrupted after the backup was made: it is not imported.
 */
export function verifyAgainstBackup(prepared: Prepared, expected: ReadonlyMap<string, string>): Prepared {
  if (expected.size === 0) return prepared;
  const docs = [];
  const skipped = [...prepared.skipped];
  const files = new Map(prepared.files);
  for (const d of prepared.docs) {
    const want = expected.get(d.path);
    if (want && want !== d.sha256) {
      skipped.push({ path: d.path, reason: "changed-since-backup" });
      files.delete(d.id);
    } else docs.push(d);
  }
  return { docs, files, skipped };
}
