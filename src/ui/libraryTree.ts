import { countDocuments, type LibraryFolder, type LibraryNode } from "../library/tree";
import { formatBytes, h, plural } from "./dom";

/**
 * The library as a folder tree. Native <details>/<summary> gives keyboard
 * and screen-reader support for expanding folders without extra code.
 */
export function libraryTree(root: LibraryFolder, openPaths: Set<string>): HTMLElement {
  if (root.children.length === 0) {
    return h("p", { class: "muted empty" }, "No documents yet. Add a folder to get started.");
  }
  return h("ul", { class: "tree", role: "tree", "aria-label": "Document library" }, ...root.children.map((c) => node(c, openPaths)));
}

function node(n: LibraryNode, openPaths: Set<string>): HTMLElement {
  if (n.kind === "document") {
    return h(
      "li",
      { class: "doc", role: "treeitem", "data-path": n.path, title: n.path },
      h("span", { class: `icon icon-${n.docKind}`, "aria-hidden": "true" }),
      h("span", { class: "name" }, n.name),
      h("span", { class: "meta" }, formatBytes(n.size)),
      h("span", { class: `status status-${n.status}` }, n.status),
    );
  }
  const details = h(
    "details",
    { open: openPaths.has(n.path) },
    h(
      "summary",
      {},
      h("span", { class: "icon icon-folder", "aria-hidden": "true" }),
      h("span", { class: "name" }, n.name),
      h("span", { class: "meta" }, plural(countDocuments(n), "document")),
    ),
    h("ul", { role: "group" }, ...n.children.map((c) => node(c, openPaths))),
  );
  details.addEventListener("toggle", () => {
    if (details.open) openPaths.add(n.path);
    else openPaths.delete(n.path);
  });
  return h("li", { class: "folder", role: "treeitem" }, details);
}
