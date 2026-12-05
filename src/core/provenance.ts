import type { ChangeLogEntry, Project } from "./types";

/**
 * Audit trail: every text change is logged, and exports carry the original
 * file's hash plus the log, so an edited document can always be told apart
 * from (and traced back to) its original.
 */

export const EDITED_MARKER = "Edited copy. See embedded change log.";
export const GENERATOR = "ocr-doc-editor";

/** Returns a new project with the change appended. A change that doesn't change the text is ignored. */
export function recordChange(project: Project, entry: ChangeLogEntry): Project {
  if (entry.from === entry.to) return project;
  return { ...project, changeLog: [...project.changeLog, entry] };
}

export interface ExportOptions {
  /** Stamp a visible "edited" marker in the page margin. On by default. */
  markEdited: boolean;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = { markEdited: true };

export interface Provenance {
  generator: typeof GENERATOR;
  exportedAt: string;
  original: Project["source"];
  edited: boolean;
  changeCount: number;
  changeLog: ChangeLogEntry[];
}

/** Metadata embedded in every export (PDF metadata + attached JSON, Phase 8). */
export function buildProvenance(project: Project, now: Date = new Date()): Provenance {
  return {
    generator: GENERATOR,
    exportedAt: now.toISOString(),
    original: project.source,
    edited: project.changeLog.length > 0,
    changeCount: project.changeLog.length,
    changeLog: project.changeLog,
  };
}

/** Whether a visible marker should be drawn: only if asked and something was actually changed. */
export function shouldMarkEdited(project: Project, opts: ExportOptions = DEFAULT_EXPORT_OPTIONS): boolean {
  return opts.markEdited && project.changeLog.length > 0;
}
