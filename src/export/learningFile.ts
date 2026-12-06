import type { Learned } from "../verify/context";
import { isLearned } from "./libraryBackup";

/**
 * "What was learned" as a small JSON file: the user's dictionary words and
 * what suggestions learned from their fixes. Lets a team that scans on the
 * same machines share it between libraries. Contains words, never documents.
 */
export const LEARNING_FORMAT = "ocr-doc-editor-learning";
/** Bigger files are refused before parsing. */
export const MAX_LEARNING_BYTES = 5 * 1024 * 1024;
const MAX_WORD = 100;

export interface LearningFile {
  format: typeof LEARNING_FORMAT;
  version: 1;
  userWords: string[];
  learned: Learned;
}

export function buildLearningFile(userWords: readonly string[], learned: Learned): string {
  const file: LearningFile = { format: LEARNING_FORMAT, version: 1, userWords: [...userWords].sort(), learned };
  return JSON.stringify(file, null, 1);
}

/** The file's contents, or null if it isn't a valid learning file. */
export function parseLearningFile(text: string): { userWords: string[]; learned: Learned } | null {
  if (text.length > MAX_LEARNING_BYTES) return null;
  try {
    const f = JSON.parse(text) as Partial<LearningFile>;
    if (!f || f.format !== LEARNING_FORMAT || f.version !== 1) return null;
    if (!Array.isArray(f.userWords) || !f.userWords.every((w) => typeof w === "string" && w.length <= MAX_WORD)) return null;
    if (!isLearned(f.learned)) return null;
    const keysOk = (t: Record<string, number>) => Object.keys(t).every((k) => k.length <= 2 * MAX_WORD + 1);
    if (!keysOk(f.learned.confusions) || !keysOk(f.learned.bigrams) || !keysOk(f.learned.fixes)) return null;
    return { userWords: f.userWords.map((w) => w.trim()).filter(Boolean), learned: f.learned };
  } catch {
    return null;
  }
}

export function learningFileName(now: Date = new Date()): string {
  return `ocr-doc-editor-learning-${now.toISOString().slice(0, 10)}.json`;
}
