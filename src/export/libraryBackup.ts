import type { Learned } from "../verify/context";
import { strToU8, zipSync, type Zippable } from "fflate";
import { walkDocuments, type LibraryFolder } from "../library/tree";

/**
 * Library backup: a normal .zip with every document at its library path
 * (so it is useful outside the app too) plus a manifest with each file's
 * SHA-256, so a restore can prove nothing changed. Restoring is just
 * dropping the .zip back into the app (see ingest/zip.ts).
 */

export const MANIFEST_NAME = "ocr-doc-editor-backup.json";

export interface BackupManifest {
  format: "ocr-doc-editor-backup";
  version: 1;
  exportedAt: string;
  /** Every folder, including empty ones (zip files only list files). */
  folders: string[];
  documents: { path: string; sha256: string; size: number; mimeType: string; lastModified: number }[];
  /** Words the user added to the dictionary. Optional: older backups don't have it. */
  userWords?: string[];
  /** What suggestions learned from the user's fixes. Optional. */
  learned?: Learned;
}

export function buildManifest(library: LibraryFolder, now: Date = new Date(), userWords: readonly string[] = [], learned?: Learned): BackupManifest {
  const folders: string[] = [];
  const walk = (f: LibraryFolder) => {
    for (const c of f.children) if (c.kind === "folder") (folders.push(c.path), walk(c));
  };
  walk(library);
  return {
    format: "ocr-doc-editor-backup",
    version: 1,
    exportedAt: now.toISOString(),
    folders,
    documents: [...walkDocuments(library)].map((d) => ({
      path: d.path,
      sha256: d.sha256,
      size: d.size,
      mimeType: d.mimeType,
      lastModified: d.lastModified,
    })),
    userWords: [...userWords].sort(),
    ...(learned ? { learned } : {}),
  };
}

/**
 * Builds the backup zip. Documents are stored uncompressed: PDFs and images
 * are already compressed, so this is much faster at no real size cost.
 */
export function buildBackup(
  library: LibraryFolder,
  fileBytes: ReadonlyMap<string, Uint8Array>,
  now: Date = new Date(),
  userWords: readonly string[] = [],
  learned?: Learned,
): Uint8Array {
  const entries: Zippable = {};
  for (const d of walkDocuments(library)) {
    const bytes = fileBytes.get(d.id);
    if (!bytes) throw new Error(`Missing file for ${d.path}`);
    // The zip format can't store dates before 1980.
    const mtime = new Date(Math.max(d.lastModified, Date.UTC(1980, 0, 2)));
    entries[d.path] = [bytes, { level: 0, mtime }];
  }
  entries[MANIFEST_NAME] = [strToU8(JSON.stringify(buildManifest(library, now, userWords, learned), null, 2)), { level: 6 }];
  return zipSync(entries);
}

export function parseManifest(text: string): BackupManifest | null {
  try {
    const m = JSON.parse(text) as Partial<BackupManifest>;
    if (m.format !== "ocr-doc-editor-backup" || m.version !== 1 || !Array.isArray(m.documents) || !Array.isArray(m.folders)) return null;
    if (m.userWords !== undefined && !(Array.isArray(m.userWords) && m.userWords.every((w) => typeof w === "string"))) return null;
    if (m.learned !== undefined && !isLearned(m.learned)) return null;
    return m as BackupManifest;
  } catch {
    return null;
  }
}

export function backupFileName(now: Date = new Date()): string {
  return `ocr-doc-editor-backup-${now.toISOString().slice(0, 10)}.zip`;
}

const isCounts = (v: unknown): v is Record<string, number> =>
  !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
export const isLearned = (v: unknown): v is Learned =>
  !!v && typeof v === "object" && isCounts((v as Learned).confusions) && isCounts((v as Learned).bigrams) && isCounts((v as Learned).fixes);
