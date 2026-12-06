/** Which uploaded files become documents, and which are skipped (with a reason the user can read). */

export type DocumentKind = "pdf" | "image";

export type SkipReason =
  | "unsupported-type"
  | "hidden-or-system"
  | "empty"
  | "too-large"
  | "unsafe-path"
  | "zip-unreadable"
  | "zip-too-large"
  | "changed-since-backup";

export const SKIP_LABELS: Record<SkipReason, string> = {
  "unsupported-type": "unsupported file type",
  "hidden-or-system": "hidden or system file",
  empty: "empty file",
  "too-large": "larger than the size limit",
  "unsafe-path": "invalid path",
  "zip-unreadable": "zip file that couldn't be opened",
  "zip-too-large": "zip with more than 5,000 files or 1 GB of content",
  "changed-since-backup": "file changed since the backup was made",
};

/** 200 MB per file: larger files would freeze the tab while rendering. */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

const EXTENSIONS: Record<string, DocumentKind> = {
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  bmp: "image",
  gif: "image",
};

/** The file picker also offers .zip: zips are opened and their documents imported. */
export const ACCEPT_ATTRIBUTE = [...Object.keys(EXTENSIONS), "zip"].map((e) => `.${e}`).join(",");

const MIME: Record<string, DocumentKind> = {
  "application/pdf": "pdf",
  "image/png": "image",
  "image/jpeg": "image",
  "image/webp": "image",
  "image/bmp": "image",
  "image/gif": "image",
};

/** Files and folders the OS or tools create that are never documents. */
const SYSTEM_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", "icon\r"]);
const SYSTEM_FOLDERS = new Set(["__macosx", ".git", ".svn", "node_modules", "$recycle.bin"]);

/** Uses the extension first (browsers often leave `type` empty for dropped folders), then the MIME type. */
export function documentKind(name: string, mimeType = ""): DocumentKind | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return (ext && EXTENSIONS[ext]) || MIME[mimeType.toLowerCase()] || null;
}

export function isHiddenOrSystem(path: string): boolean {
  const parts = path.split("/");
  const name = parts[parts.length - 1]!.toLowerCase();
  if (SYSTEM_NAMES.has(name) || name.startsWith("._") || name.startsWith(".")) return true;
  return parts.slice(0, -1).some((p) => p.startsWith(".") || SYSTEM_FOLDERS.has(p.toLowerCase()));
}

/**
 * Normalizes a relative upload path to "a/b/c.pdf". Returns null for paths
 * that try to leave the upload (".."), so names can never be used to escape.
 */
export function normalizePath(raw: string): string | null {
  const parts = raw.replace(/\\/g, "/").split("/").filter((p) => p !== "" && p !== ".");
  if (parts.length === 0 || parts.includes("..")) return null;
  return parts.join("/");
}

export function skipReason(path: string, size: number, mimeType = ""): SkipReason | null {
  if (isHiddenOrSystem(path)) return "hidden-or-system";
  if (!documentKind(path, mimeType)) return "unsupported-type";
  if (size === 0) return "empty";
  if (size > MAX_FILE_BYTES) return "too-large";
  return null;
}
