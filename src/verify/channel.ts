/**
 * How likely OCR is to have read `truth` as `seen` ("noisy channel"): a
 * weighted edit distance where common OCR confusions are cheap. Learned
 * confusions (from the user's own corrections) get cheaper the more often
 * they were seen. Compared in lowercase; case is handled by the caller.
 */

/** OCR reads [truth] as [seen]; both directions are listed where both happen. */
const COMMON: [string, string][] = [
  ["o", "0"], ["0", "o"], ["l", "1"], ["1", "l"], ["i", "1"], ["1", "i"], ["i", "l"], ["l", "i"],
  ["t", "l"], ["l", "t"], ["s", "5"], ["5", "s"], ["b", "8"], ["8", "b"], ["z", "2"], ["2", "z"],
  ["b", "6"], ["g", "9"], ["q", "g"], ["g", "q"], ["e", "c"], ["c", "e"], ["o", "a"], ["a", "o"],
  ["u", "v"], ["v", "u"], ["h", "n"], ["n", "h"], ["b", "h"], ["t", "f"], ["f", "t"], ["j", "i"],
  ["t", "r"], ["e", "o"], ["y", "v"], ["0", "8"], ["8", "0"], ["3", "8"], ["8", "3"], ["7", "1"],
  ["m", "rn"], ["rn", "m"], ["d", "cl"], ["cl", "d"], ["w", "vv"], ["vv", "w"], ["h", "li"],
  ["n", "ri"], ["u", "ii"], ["m", "nn"], ["h", "ln"], ["k", "lc"], ["ni", "m"], ["in", "m"],
];
const COMMON_COST = 0.35;
const BASE_COST = 1;
/** Two letters swapped ("form" for "from"): a typo in the original more than an OCR error. */
const SWAP_COST = 0.8;

export type LearnedConfusions = Readonly<Record<string, number>>; // "truth>seen" → times seen

const key = (truth: string, seen: string) => `${truth}>${seen}`;
const COMMON_SET = new Set(COMMON.map(([t, s]) => key(t, s)));
/** First letters of multi-letter confusions, to skip lookups that can't match. */
const MULTI_STARTS = new Set(COMMON.filter(([t, s]) => t.length > 1 || s.length > 1).flatMap(([t, s]) => [t[0], s[0]]));
let buffer = new Float64Array(256);
/** Single-letter common confusions as a lookup table (ASCII only), for speed. */
const SINGLE = new Float32Array(128 * 128).fill(Infinity);
for (const [t, s] of COMMON) if (t.length === 1 && s.length === 1) SINGLE[t.charCodeAt(0) * 128 + s.charCodeAt(0)] = COMMON_COST;
const isEmpty = (o: object) => {
  for (const _ in o) return false;
  return true;
};

function singleCost(t: string, s: string, i: number, j: number, learned: LearnedConfusions, noLearned: boolean): number {
  const a = t.charCodeAt(i), b = s.charCodeAt(j);
  if (noLearned && a < 128 && b < 128) return Math.min(BASE_COST, SINGLE[a * 128 + b]!);
  return Math.min(BASE_COST, substitutionCost(t[i]!, s[j]!, learned));
}

function multiCost(t: string, s: string, i: number, j: number, a: number, b: number, learned: LearnedConfusions): number {
  const tc = t[i - a]!, sc = s[j - b]!;
  if (!MULTI_STARTS.has(tc) && !MULTI_STARTS.has(sc) && !hasLearnedMulti(learned)) return Infinity;
  if (a === b && t.slice(i - a, i) === s.slice(j - b, j)) return Infinity; // nothing to confuse
  return substitutionCost(t.slice(i - a, i), s.slice(j - b, j), learned);
}
const learnedMultiCache = new WeakMap<object, boolean>();
function hasLearnedMulti(learned: LearnedConfusions): boolean {
  let v = learnedMultiCache.get(learned);
  if (v === undefined) {
    v = Object.keys(learned).some((k) => k.length > 3);
    learnedMultiCache.set(learned, v);
  }
  return v;
}

function substitutionCost(truth: string, seen: string, learned: LearnedConfusions): number {
  const n = learned[key(truth, seen)] ?? 0;
  const common = COMMON_SET.has(key(truth, seen));
  if (!n && !common) return Infinity;
  // Each time the user corrected this confusion it gets cheaper, down to 0.05.
  const base = common ? COMMON_COST : 0.6;
  return Math.max(0.05, base / (1 + n));
}

/**
 * Edit cost of reading `truth` as `seen`; stops early (returns Infinity) once
 * the cost must exceed `max`. Multi-letter confusions ("rn" for "m") count as
 * one cheap edit.
 */
export function channelCost(truth: string, seen: string, learned: LearnedConfusions = {}, max = 3): number {
  const t = truth.toLowerCase(), s = seen.toLowerCase();
  if (t === s) return 0;
  if (Math.abs(t.length - s.length) > max * 2) return Infinity;
  const n = t.length, m = s.length;
  const w = m + 1;
  if (buffer.length < (n + 1) * w) buffer = new Float64Array((n + 1) * w * 2);
  const d = buffer;
  const noLearned = isEmpty(learned);
  for (let i = 0; i <= n; i++) {
    let rowMin = Infinity;
    for (let j = 0; j <= m; j++) {
      if (i === 0 && j === 0) {
        d[0] = 0;
        rowMin = 0;
        continue;
      }
      let best = Infinity;
      if (i > 0) best = d[(i - 1) * w + j]! + BASE_COST; // letter missing in what OCR saw
      if (j > 0) best = Math.min(best, d[i * w + j - 1]! + BASE_COST); // extra letter OCR saw
      if (i > 0 && j > 0) {
        const same = t.charCodeAt(i - 1) === s.charCodeAt(j - 1);
        best = Math.min(best, d[(i - 1) * w + j - 1]! + (same ? 0 : singleCost(t, s, i - 1, j - 1, learned, noLearned)));
        if (!same && i > 1 && j > 1 && t.charCodeAt(i - 1) === s.charCodeAt(j - 2) && t.charCodeAt(i - 2) === s.charCodeAt(j - 1)) {
          best = Math.min(best, d[(i - 2) * w + j - 2]! + SWAP_COST);
        }
        // Multi-letter confusions ("rn" for "m"): only worth checking where letters differ.
        if (!same) {
          for (let a = 1; a <= 2 && a <= i; a++) {
            for (let b = 1; b <= 2 && b <= j; b++) {
              if (a === 1 && b === 1) continue;
              const c = multiCost(t, s, i, j, a, b, learned);
              if (c < Infinity) best = Math.min(best, d[(i - a) * w + j - b]! + c);
            }
          }
        }
      }
      d[i * w + j] = best;
      if (best < rowMin) rowMin = best;
    }
    if (rowMin > max) return Infinity;
  }
  const out = d[n * w + m]!;
  return out > max ? Infinity : out;
}

/**
 * The letters that differ between what OCR saw and the correction, as
 * "truth>seen" chunks, e.g. ("the", "Lhe") → ["t>l"], ("month", "rnonth") → ["m>rn"].
 * Used to learn the user's scanner's typical confusions.
 */
export function diffChunks(truth: string, seen: string): string[] {
  const t = truth.toLowerCase(), s = seen.toLowerCase();
  const n = t.length, m = s.length;
  const d = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (t[i - 1] === s[j - 1] ? 0 : 1));
  // Walk back, grouping consecutive edits into one chunk.
  const chunks: string[] = [];
  let ct = "", cs = "";
  const flush = () => {
    if (ct || cs) chunks.unshift(key(ct, cs));
    ct = cs = "";
  };
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && t[i - 1] === s[j - 1] && d[i]![j] === d[i - 1]![j - 1]) {
      flush();
      i--, j--;
    } else if (i > 0 && j > 0 && d[i]![j] === d[i - 1]![j - 1]! + 1) {
      ct = t[i - 1] + ct, cs = s[j - 1] + cs;
      i--, j--;
    } else if (i > 0 && d[i]![j] === d[i - 1]![j]! + 1) {
      ct = t[i - 1] + ct;
      i--;
    } else {
      cs = s[j - 1] + cs;
      j--;
    }
  }
  flush();
  // Only short chunks are confusions; long ones are rewrites, not misreadings.
  return chunks.filter((c) => c.length <= 7 && c.split(">").every((p) => p.length <= 3));
}
