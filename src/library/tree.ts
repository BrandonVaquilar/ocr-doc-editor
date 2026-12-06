import type { OcrSummary } from "../core/types";
import type { DocumentKind } from "./classify";

/**
 * The user's library mirrors the folders they uploaded, so their own
 * organization (clients/2026/lease.pdf) is kept. Pure data: no DOM.
 */

/** OCR state. "imported" is from before the OCR queue existed; such documents are queued on load. */
export type DocumentStatus = "imported" | "queued" | "processing" | "ready" | "failed";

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
  /** Set when OCR is done. */
  ocr?: OcrSummary;
  /** Why OCR failed, shown to the user. */
  error?: string;
}

export interface LibraryFolder {
  kind: "folder";
  /** "" for the root. */
  path: string;
  name: string;
  children: LibraryNode[];
}

export type LibraryNode = LibraryFolder | LibraryDocument;

export type NewDocument = Omit<LibraryDocument, "kind" | "name" | "status" | "ocr" | "error">;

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

// ---------------------------------------------------------------------------
// Editing the tree. Every operation returns a new tree and never changes the
// input. Paths are derived from names, so they are recomputed after each edit.

export type EditError = "not-found" | "invalid-name" | "name-taken" | "into-itself";

export type EditResult = { ok: true; library: LibraryFolder } | { ok: false; error: EditError };

export const EDIT_ERROR_LABELS: Record<EditError, string> = {
  "not-found": "That item no longer exists.",
  "invalid-name": "Names can't be empty, contain \"/\" or \"\\\", or be \".\" or \"..\".",
  "name-taken": "Something with that name is already in this folder.",
  "into-itself": "A folder can't be moved into itself.",
};

export function isValidName(name: string): boolean {
  const n = name.trim();
  return n.length > 0 && n.length <= 255 && !/[/\\]/.test(n) && n !== "." && n !== "..";
}

/** Finds a node and its parent folder by path ("" is the root). */
export function findNode(root: LibraryFolder, path: string): { node: LibraryNode; parent: LibraryFolder | null } | null {
  if (path === "") return { node: root, parent: null };
  let folder = root;
  const parts = path.split("/");
  for (const [i, part] of parts.entries()) {
    const child = folder.children.find((c) => c.name.toLowerCase() === part.toLowerCase());
    if (!child) return null;
    if (i === parts.length - 1) return { node: child, parent: folder };
    if (child.kind !== "folder") return null;
    folder = child;
  }
  return null;
}

const nameTaken = (folder: LibraryFolder, name: string, except?: LibraryNode) =>
  folder.children.some((c) => c !== except && c.name.toLowerCase() === name.toLowerCase());

/** Recomputes every path from the names, then re-sorts. */
function reindex(folder: LibraryFolder): void {
  for (const c of folder.children) {
    c.path = folder.path ? `${folder.path}/${c.name}` : c.name;
    if (c.kind === "folder") reindex(c);
  }
  folder.children.sort(compareNodes);
}

export function renameNode(library: LibraryFolder, path: string, newName: string): EditResult {
  const name = newName.trim();
  if (!isValidName(name)) return { ok: false, error: "invalid-name" };
  const root = structuredClone(library);
  const found = findNode(root, path);
  if (!found?.parent) return { ok: false, error: "not-found" };
  if (nameTaken(found.parent, name, found.node)) return { ok: false, error: "name-taken" };
  found.node.name = name;
  reindex(root);
  return { ok: true, library: root };
}

/** Moves a document or folder into another folder ("" = root). */
export function moveNode(library: LibraryFolder, path: string, toFolderPath: string): EditResult {
  if (toFolderPath === path || toFolderPath.toLowerCase().startsWith(`${path.toLowerCase()}/`)) {
    return { ok: false, error: "into-itself" };
  }
  const root = structuredClone(library);
  const found = findNode(root, path);
  const target = findNode(root, toFolderPath);
  if (!found?.parent || target?.node.kind !== "folder") return { ok: false, error: "not-found" };
  if (found.parent === target.node) return { ok: true, library };
  if (nameTaken(target.node, found.node.name)) return { ok: false, error: "name-taken" };
  found.parent.children = found.parent.children.filter((c) => c !== found.node);
  target.node.children.push(found.node);
  reindex(root);
  return { ok: true, library: root };
}

/** Creates an empty folder inside `parentPath`. */
export function createFolder(library: LibraryFolder, parentPath: string, name: string): EditResult {
  const n = name.trim();
  if (!isValidName(n)) return { ok: false, error: "invalid-name" };
  const root = structuredClone(library);
  const parent = findNode(root, parentPath);
  if (parent?.node.kind !== "folder") return { ok: false, error: "not-found" };
  if (nameTaken(parent.node, n)) return { ok: false, error: "name-taken" };
  parent.node.children.push({ kind: "folder", path: "", name: n, children: [] });
  reindex(root);
  return { ok: true, library: root };
}

/** Removes a document or a whole folder. Returns the ids of every removed document, so their files can be deleted. */
export function removeNode(library: LibraryFolder, path: string): (EditResult & { ok: true; removedIds: string[] }) | { ok: false; error: EditError } {
  const root = structuredClone(library);
  const found = findNode(root, path);
  if (!found?.parent) return { ok: false, error: "not-found" };
  found.parent.children = found.parent.children.filter((c) => c !== found.node);
  const removedIds = found.node.kind === "document" ? [found.node.id] : [...walkDocuments(found.node)].map((d) => d.id);
  return { ok: true, library: root, removedIds };
}

/** Makes sure each folder path exists (creating parents), e.g. empty folders from a backup. */
export function ensureFolders(library: LibraryFolder, paths: readonly string[]): LibraryFolder {
  const root = structuredClone(library);
  let changed = false;
  for (const path of paths) {
    let folder = root;
    for (const part of path.split("/").filter(Boolean)) {
      if (!isValidName(part)) break;
      const existing = folder.children.find((c) => c.name.toLowerCase() === part.toLowerCase());
      if (existing?.kind === "document") break;
      if (existing) folder = existing as LibraryFolder;
      else {
        const next: LibraryFolder = { kind: "folder", path: "", name: part, children: [] };
        folder.children.push(next);
        folder = next;
        changed = true;
      }
    }
  }
  if (!changed) return library;
  reindex(root);
  return root;
}

export function findDocument(library: LibraryFolder, id: string): LibraryDocument | null {
  for (const d of walkDocuments(library)) if (d.id === id) return d;
  return null;
}

/** Changes one document's fields (status, OCR summary…). Returns null if it no longer exists. */
export function updateDocument(
  library: LibraryFolder,
  id: string,
  patch: Partial<Pick<LibraryDocument, "status" | "ocr" | "error">>,
): LibraryFolder | null {
  const root = structuredClone(library);
  const doc = findDocument(root, id);
  if (!doc) return null;
  Object.assign(doc, patch);
  for (const [k, v] of Object.entries(patch)) if (v === undefined) delete (doc as unknown as Record<string, unknown>)[k];
  return root;
}
