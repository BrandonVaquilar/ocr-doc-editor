// Builds the word-pair table the checks use to tell which reading of a line
// reads like English (src/verify/pairs.ts), and the list of people's names.
// Run by hand when the sources should be refreshed; the output is committed
// (data/pairs/), so builds don't depend on these downloads.
//
// Sources (both free to reuse):
// - Tatoeba English sentences (https://tatoeba.org), CC BY 2.0 FR: short,
//   everyday sentences, close to what people write in notes. Credit is in
//   data/pairs/SOURCES.md.
// - US Census Bureau name lists (1990 first names, 2010 surnames), public domain.
//
// Output (plain text, one entry per line):
// - data/pairs/words.txt  "word<TAB>count"
// - data/pairs/pairs.txt  "word word<TAB>count" ("<s>" marks the start of a sentence)
// - data/pairs/names.txt  "name"
// Words seen fewer than MIN times and pairs seen fewer than MIN_PAIR times are
// left out (typos, rare names, and to keep the download small).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = "data/pairs";
const MIN = 2; // words
const MIN_PAIR = 5; // pairs: keeps the table near 3 MB (about 1 MB compressed)
const TATOEBA = "https://downloads.tatoeba.org/exports/per_language/eng/eng_sentences.tsv.bz2";
const FIRST = ["https://www2.census.gov/topics/genealogy/1990surnames/dist.female.first", "https://www2.census.gov/topics/genealogy/1990surnames/dist.male.first"];
const SURNAMES = "https://www2.census.gov/topics/genealogy/2010surnames/names.zip";
const TOP_SURNAMES = 5000;

const work = mkdtempSync(join(tmpdir(), "pairs-"));
async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(join(work, file), buf);
  return createHash("sha256").update(buf).digest("hex");
}

/** Words of a sentence, lower case; "Helen's" counts as "helen". */
export function tokens(sentence) {
  return (sentence.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? []).map((t) => t.replace(/'s$/, ""));
}

const shaSentences = await download(TATOEBA, "eng.tsv.bz2");
const text = execFileSync("bzip2", ["-dc", join(work, "eng.tsv.bz2")], { maxBuffer: 1 << 30 }).toString("utf8");
const words = new Map(), pairs = new Map();
let sentences = 0;
for (const line of text.split("\n")) {
  const sentence = line.split("\t")[2];
  if (!sentence) continue;
  sentences++;
  let prev = "<s>";
  for (const t of tokens(sentence)) {
    words.set(t, (words.get(t) ?? 0) + 1);
    const k = `${prev} ${t}`;
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
    prev = t;
  }
}

const names = new Set();
for (const [i, url] of FIRST.entries()) {
  await download(url, `first${i}.txt`);
  for (const l of readFileSync(join(work, `first${i}.txt`), "utf8").split("\n")) {
    const n = l.split(/\s+/)[0];
    if (n) names.add(n.toLowerCase());
  }
}
await download(SURNAMES, "surnames.zip");
execFileSync("unzip", ["-o", "-q", join(work, "surnames.zip"), "-d", work]);
for (const l of readFileSync(join(work, "Names_2010Census.csv"), "utf8").split("\n").slice(1, TOP_SURNAMES + 1)) {
  const n = l.split(",")[0];
  if (n && /^[A-Z]+$/.test(n)) names.add(n.toLowerCase());
}

const keep = (m, min = MIN) => [...m].filter(([, c]) => c >= min).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "words.txt"), keep(words).map(([w, c]) => `${w}\t${c}`).join("\n") + "\n");
writeFileSync(join(OUT, "pairs.txt"), keep(pairs, MIN_PAIR).map(([w, c]) => `${w}\t${c}`).join("\n") + "\n");
writeFileSync(join(OUT, "names.txt"), [...names].sort().join("\n") + "\n");
const date = new Date().toISOString().slice(0, 10);
writeFileSync(
  join(OUT, "SOURCES.md"),
  `# Word pairs and names: sources

Built by \`node scripts/build-pairs.mjs\` on ${date}.

- **words.txt, pairs.txt**: counted from the English sentences of
  [Tatoeba](https://tatoeba.org) (${sentences.toLocaleString("en-US")} sentences; export SHA-256 \`${shaSentences}\`).
  Tatoeba's sentences are licensed [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/);
  these counts are derived from them. Credit: Tatoeba contributors, https://tatoeba.org.
  Words seen fewer than ${MIN} times and pairs seen fewer than ${MIN_PAIR} times are left out.
- **names.txt**: US Census Bureau first names (1990) and the ${TOP_SURNAMES.toLocaleString("en-US")} most common
  surnames (2010). Public domain (works of the US federal government).
`,
);
console.log(`${sentences} sentences → ${keep(words).length} words, ${keep(pairs, MIN_PAIR).length} pairs; ${names.size} names`);
