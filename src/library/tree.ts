import type { DocumentKind } from "./classify";

/**
 * The user's library mirrors the folders they uploaded, so their own
 * organization (clients/2026/lease.pdf) is kept. Pure data: no DOM.
 */

export type DocumentStatus = "queued" | "processing" | "ready" | "failed";

export interface LibraryDocument {
  kind: "document";
  /** Stable id; the file's bytes are stored under it. Survives renames and moves. */
  id: string;
  /** Full path in the library, e.g. "Clients/Acme/2026/lease.pdf". Unique. */
  path: string;
  name: string;
  docKind: DocumentKind;
  size: number;
  mimeType: string;
  lastModified: number;
  sha256: string;
  status: DocumentStatus;
}

export interface LibraryFolder {
  kind: "folder";
  /** "" for the root. */
  path: string;
  name: string;
  children: LibraryNode[];
}

export type LibraryNode = LibraryFolder | LibraryDocument;

export type NewDocument = Omit<LibraryDocument, "kind" | "name" | "status">;

export function emptyLibrary(): LibraryFolder {
  return { kind: "folder", path: "", name: "", children: [] };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Folders first, then documents; natural order so "Page 2" comes before "Page 10". */
function compareNodes(a: LibraryNode, b: LibraryNode): number {
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  return collator.compare(a.name, b.name);
}

/** "lease.pdf" → "lease (2).pdf" → "lease (3).pdf" until the name is free in the folder. */
function freeName(folder: LibraryFolder, name: string): string {
  const taken = new Set(folder.children.map((c) => c.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export interface AddResult {
  library: LibraryFolder;
  added: LibraryDocument[];
  /** Same file (same hash) already at the same path: not added again. */
  duplicates: string[];
}

/**
 * Adds documents into the tree, creating folders as needed. Returns a new
 * tree; the input is not changed. Re-uploading the same file to the same
 * place is skipped; a different file with a taken name gets " (2)".
 */
export function addDocuments(library: LibraryFolder, docs: readonly NewDocument[]): AddResult {
  const root = structuredClone(library);
  const added: LibraryDocument[] = [];
  const duplicates: string[] = [];

  for (const doc of docs) {
    const parts = doc.path.split("/");
    const fileName = parts.pop()!;
    let folder = root;
    for (const part of parts) {
      let next = folder.children.find(
        (c): c is LibraryFolder => c.kind === "folder" && c.name.toLowerCase() === part.toLowerCase(),
      );
      if (!next) {
        next = { kind: "folder", path: folder.path ? `${folder.path}/${part}` : part, name: part, children: [] };
        folder.children.push(next);
      }
      folder = next;
    }

    const existing = folder.children.find((c) => c.kind === "document" && c.name.toLowerCase() === fileName.toLowerCase());
    if (existing?.kind === "document" && existing.sha256 === doc.sha256) {
      duplicates.push(existing.path);
      continue;
    }
    const name = freeName(folder, fileName);
    const node: LibraryDocument = {
      ...doc,
      kind: "document",
      name,
      path: folder.path ? `${folder.path}/${name}` : name,
      status: "queued",
    };
    folder.children.push(node);
    added.push(node);
  }

  sortDeep(root);
  return { library: root, added, duplicates };
}

function sortDeep(folder: LibraryFolder): void {
  folder.children.sort(compareNodes);
  for (const c of folder.children) if (c.kind === "folder") sortDeep(c);
}

export function countDocuments(folder: LibraryFolder): number {
  return folder.children.reduce((n, c) => n + (c.kind === "document" ? 1 : countDocuments(c)), 0);
}

export function countFolders(folder: LibraryFolder): number {
  return folder.children.reduce((n, c) => n + (c.kind === "folder" ? 1 + countFolders(c) : 0), 0);
}

export function* walkDocuments(folder: LibraryFolder): Generator<LibraryDocument> {
  for (const c of folder.children) {
    if (c.kind === "document") yield c;
    else yield* walkDocuments(c);
  }
}
