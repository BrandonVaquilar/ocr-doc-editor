/**
 * Turns what the user picked or dropped into a flat list of files with their
 * path relative to what was chosen ("Clients/Acme/lease.pdf"). Handles
 * multiple files, a folder, nested folders, or a mix, in one go.
 */

export interface PickedFile {
  file: File;
  /** Relative path, "/"-separated. Just the name for loose files. */
  path: string;
}

/** Stops runaway drops (a whole drive). Anything beyond is reported, not silently dropped. */
export const MAX_FILES_PER_UPLOAD = 5000;

export interface Collected {
  files: PickedFile[];
  /** True if MAX_FILES_PER_UPLOAD was hit and the rest was not read. */
  truncated: boolean;
}

// The parts of the File and Directory Entries API we use (kept minimal so tests can fake them).
export interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
}
export interface FsFileEntry extends FsEntry {
  file(ok: (f: File) => void, err: (e: unknown) => void): void;
}
export interface FsDirectoryEntry extends FsEntry {
  createReader(): { readEntries(ok: (entries: FsEntry[]) => void, err: (e: unknown) => void): void };
}

/** From `<input type="file" multiple>` or `<input type="file" webkitdirectory>`. */
export function collectFromInput(files: Iterable<File>): Collected {
  const out: PickedFile[] = [];
  for (const file of files) {
    if (out.length >= MAX_FILES_PER_UPLOAD) return { files: out, truncated: true };
    out.push({ file, path: file.webkitRelativePath || file.name });
  }
  return { files: out, truncated: false };
}

/**
 * From a drop event. Must be called synchronously inside the drop handler:
 * the browser empties `dataTransfer.items` as soon as the handler yields, so
 * the entries are captured first and read afterwards.
 */
export function collectFromDrop(dt: DataTransfer): Promise<Collected> {
  const entries: FsEntry[] = [];
  const loose: File[] = [];
  for (const item of Array.from(dt.items)) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.() as FsEntry | null | undefined;
    if (entry) entries.push(entry);
    else {
      const f = item.getAsFile();
      if (f) loose.push(f);
    }
  }
  if (entries.length === 0) return Promise.resolve(collectFromInput(Array.from(dt.files).concat(loose)));
  return collectFromEntries(entries, loose);
}

export async function collectFromEntries(entries: readonly FsEntry[], loose: readonly File[] = []): Promise<Collected> {
  const out: PickedFile[] = loose.map((file) => ({ file, path: file.name }));
  const state = { truncated: false };

  async function visit(entry: FsEntry): Promise<void> {
    if (out.length >= MAX_FILES_PER_UPLOAD) {
      state.truncated = true;
      return;
    }
    if (entry.isFile) {
      const file = await new Promise<File>((ok, err) => (entry as FsFileEntry).file(ok, err));
      out.push({ file, path: entry.fullPath.replace(/^\/+/, "") || file.name });
    } else if (entry.isDirectory) {
      for (const child of await readAll(entry as FsDirectoryEntry)) await visit(child);
    }
  }

  for (const e of entries) await visit(e);
  return { files: out, truncated: state.truncated };
}

/** `readEntries` returns at most ~100 entries per call; keep calling until it returns none. */
async function readAll(dir: FsDirectoryEntry): Promise<FsEntry[]> {
  const reader = dir.createReader();
  const all: FsEntry[] = [];
  for (;;) {
    const batch = await new Promise<FsEntry[]>((ok, err) => reader.readEntries(ok, err));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}
