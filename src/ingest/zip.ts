import type { Learned } from "../verify/context";
import { strFromU8, unzipSync } from "fflate";
import { MANIFEST_NAME, parseManifest, type BackupManifest } from "../export/libraryBackup";
import type { PickedFile } from "./collect";
import type { Skipped } from "./importFiles";

/**
 * Opens .zip files found in an upload: their documents are imported like a
 * folder. A zip made by "Download backup" restores into the same paths and
 * carries hashes to verify; any other zip unpacks into a folder named after it.
 */

/** Limits against zip bombs and tabs running out of memory. */
export const MAX_ZIP_ENTRIES = 5000;
export const MAX_ZIP_BYTES = 1024 * 1024 * 1024; // 1 GB uncompressed per zip

export interface Expanded {
  picked: PickedFile[];
  skipped: Skipped[];
  /** Expected SHA-256 by final path, from backup manifests. */
  expectedHashes: Map<string, string>;
  /** Folders to recreate, including empty ones, from backup manifests. */
  folders: string[];
  /** Dictionary words from restored backups. */
  userWords: string[];
  /** Learned suggestion data from restored backups. */
  learned: Learned[];
  backups: number;
}

const isZip = (p: PickedFile) => /\.zip$/i.test(p.path);
const dirOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const join = (a: string, b: string) => (a ? `${a}/${b}` : b);

export async function expandZips(input: readonly PickedFile[]): Promise<Expanded> {
  const out: Expanded = { picked: [], skipped: [], expectedHashes: new Map(), folders: [], userWords: [], learned: [], backups: 0 };
  for (const p of input) {
    if (!isZip(p)) {
      out.picked.push(p);
      continue;
    }
    let total = 0;
    let count = 0;
    let tooBig = false;
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(new Uint8Array(await p.file.arrayBuffer()), {
        filter: (f) => {
          if (f.name.endsWith("/")) return false; // folder entries; folders come from file paths
          count++;
          total += f.originalSize;
          if (count > MAX_ZIP_ENTRIES || total > MAX_ZIP_BYTES) tooBig = true;
          return !tooBig;
        },
      });
    } catch {
      out.skipped.push({ path: p.path, reason: "zip-unreadable" });
      continue;
    }
    if (tooBig) {
      out.skipped.push({ path: p.path, reason: "zip-too-large" });
      continue;
    }

    const manifestBytes = entries[MANIFEST_NAME];
    const manifest: BackupManifest | null = manifestBytes ? parseManifest(strFromU8(manifestBytes)) : null;
    // A backup restores at the zip's location; any other zip becomes a folder named after it.
    const base = manifest ? dirOf(p.path) : join(dirOf(p.path), p.path.split("/").pop()!.replace(/\.zip$/i, ""));
    if (manifest) {
      out.backups++;
      for (const d of manifest.documents) out.expectedHashes.set(join(base, d.path), d.sha256);
      for (const f of manifest.folders) out.folders.push(join(base, f));
      out.userWords.push(...(manifest.userWords ?? []));
      if (manifest.learned) out.learned.push(manifest.learned);
    }
    const meta = new Map(manifest?.documents.map((d) => [d.path, d]) ?? []);

    for (const [name, bytes] of Object.entries(entries)) {
      if (name === MANIFEST_NAME) continue;
      const m = meta.get(name);
      const file = new File([bytes as BlobPart], name.split("/").pop()!, {
        type: m?.mimeType ?? "",
        lastModified: m?.lastModified ?? p.file.lastModified,
      });
      out.picked.push({ file, path: join(base, name) });
    }
  }
  return out;
}
