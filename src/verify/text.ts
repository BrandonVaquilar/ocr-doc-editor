/** Word without surrounding quotes and punctuation, for lookups. */
export const core = (text: string): string => text.replace(/^[^\p{L}\p{N}$€£]+|[^\p{L}\p{N}%]+$/gu, "");

/** A set of known words (lowercase). */
export interface Dictionary {
  has(word: string): boolean;
}
