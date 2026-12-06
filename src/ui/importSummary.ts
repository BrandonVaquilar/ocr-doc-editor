import { SKIP_LABELS, type SkipReason } from "../library/classify";
import { h, plural } from "./dom";

export interface ImportReport {
  added: number;
  folders: number;
  duplicates: number;
  skipped: { path: string; reason: SkipReason }[];
  truncated: boolean;
  /** How many of the uploaded zips were library backups. */
  restoredBackups?: number;
  /** The browser's storage is now over 80% full. */
  nearlyFull?: boolean;
}

/** One-line result of an import, with the skipped files listed on demand. */
export function importSummary(r: ImportReport): HTMLElement {
  const parts = [`Imported ${plural(r.added, "document")}${r.folders ? ` from ${plural(r.folders, "folder")}` : ""}.`];
  if (r.restoredBackups) parts.unshift(`Restored ${plural(r.restoredBackups, "backup")}; every file matched its saved hash.`);
  if (r.duplicates) parts.push(`${plural(r.duplicates, "file")} already in the library.`);
  if (r.nearlyFull) parts.push("Browser storage is now over 80% full.");
  if (r.truncated) parts.push("Stopped at the per-upload limit; drop the rest separately.");

  const byReason = new Map<SkipReason, string[]>();
  for (const s of r.skipped) byReason.set(s.reason, [...(byReason.get(s.reason) ?? []), s.path]);

  return h(
    "div",
    { class: r.added ? "notice" : "notice notice-warn", role: "status" },
    h("p", {}, parts.join(" ")),
    r.skipped.length > 0 &&
      h(
        "details",
        {},
        h("summary", {}, `Skipped ${plural(r.skipped.length, "file")}`),
        h(
          "ul",
          {},
          ...[...byReason].map(([reason, paths]) =>
            h("li", {}, h("strong", {}, `${SKIP_LABELS[reason]} (${paths.length}): `), paths.slice(0, 20).join(", ") + (paths.length > 20 ? ", …" : "")),
          ),
        ),
      ),
  );
}
