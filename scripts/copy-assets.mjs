// Copies the OCR engine, PDF renderer and word list files from node_modules into public/
// so the app serves them itself (no CDN): versions stay pinned and the strict
// CSP holds. Runs before dev and build. Output is git-ignored.
import { cpSync, copyFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));

// --- OCR: Tesseract worker, WASM core, English language data -----------------
const ocr = "public/ocr";
rmSync(ocr, { recursive: true, force: true });
mkdirSync(join(ocr, "core"), { recursive: true });
mkdirSync(join(ocr, "lang"), { recursive: true });
copyFileSync(join(pkgDir("tesseract.js"), "dist/worker.min.js"), join(ocr, "worker.min.js"));
const core = pkgDir("tesseract.js-core");
for (const f of readdirSync(core).filter((f) => f.endsWith(".wasm.js"))) copyFileSync(join(core, f), join(ocr, "core", f));
// "best_int" models: the accuracy of tessdata_best at integer speed.
copyFileSync(join(pkgDir("@tesseract.js-data/eng"), "4.0.0_best_int/eng.traineddata.gz"), join(ocr, "lang/eng.traineddata.gz"));

// --- Handwriting: the ONNX runtime (WebAssembly, CPU) that runs the model ----
// The model itself is fetched by scripts/fetch-models.mjs (pinned, hashed).
const ort = "public/ort";
const ortDist = join(realpathSync("node_modules/@huggingface/transformers"), "../../onnxruntime-web/dist");
rmSync(ort, { recursive: true, force: true });
mkdirSync(ort, { recursive: true });
for (const f of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) copyFileSync(join(ortDist, f), join(ort, f));
// The runtime reserves shared WebAssembly memory with a 4 GB ceiling, which
// iPhone Safari refuses ("Out of memory"; WebKit bug 255103), so the
// handwriting reader never ran there. The model needs far less: cap it.
// Fails loudly if a new runtime version changes this line.
const ORT_MAX_PAGES = 8192; // 64 KB pages: 512 MB
const ortMjs = join(ort, "ort-wasm-simd-threaded.mjs");
const runtime = readFileSync(ortMjs, "utf8");
const reserve = "maximum:65536,shared:!0";
if (runtime.split(reserve).length !== 2) throw new Error(`copy-assets: expected one "${reserve}" in ${ortMjs}; check the iOS memory cap`);
writeFileSync(ortMjs, runtime.replace(reserve, `maximum:${ORT_MAX_PAGES},shared:!0`));

// --- PDF: pdf.js worker plus the data it fetches at runtime ----------------
const pdf = "public/pdfjs";
const pdfjs = pkgDir("pdfjs-dist");
rmSync(pdf, { recursive: true, force: true });
mkdirSync(pdf, { recursive: true });
copyFileSync(join(pdfjs, "build/pdf.worker.min.mjs"), join(pdf, "pdf.worker.min.mjs"));
for (const dir of ["cmaps", "standard_fonts", "iccs", "wasm"]) cpSync(join(pdfjs, dir), join(pdf, dir), { recursive: true });
copyFileSync(join(pdfjs, "LICENSE"), join(pdf, "LICENSE"));

// --- Spelling: English word list (SCOWL via wordlist-english), for the checks
// that tell real words from misreadings and for suggestions. Sizes 10-50 are
// the common words; higher sizes add rare words that misreadings would too
// often match. Each line is "word<TAB>rank" (how common it is).
const dict = "public/dict";
const words = pkgDir("wordlist-english");
rmSync(dict, { recursive: true, force: true });
mkdirSync(dict, { recursive: true });
// word -> commonness rank: 1 = SCOWL size 10 (most common) ... 5 = size 50, 6 = subject term only.
const all = new Map();
const SIZES = [10, 20, 35, 40, 50];
for (const variant of ["english", "american", "british"]) {
  SIZES.forEach((size, i) => {
    for (const w of JSON.parse(readFileSync(join(words, `${variant}-words-${size}.json`), "utf8"))) {
      const k = w.toLowerCase();
      if (!all.has(k) || all.get(k) > i + 1) all.set(k, i + 1);
    }
  });
}
// Subject vocabulary (legal, finance, medical, ...) written for this project: data/terms/.
// Also written per subject to terms.json, for detecting what a document is about.
const base = all.size;
const perList = [];
const subjects = {};
for (const f of readdirSync("data/terms").filter((f) => f.endsWith(".txt")).sort()) {
  const before = all.size;
  const name = f.replace(".txt", "");
  const terms = new Set();
  const text = readFileSync(join("data/terms", f), "utf8").replace(/#.*$/gm, "");
  for (const term of text.split(/\s+/).filter(Boolean)) {
    const w = term.toLowerCase();
    for (const t of [w, ...w.split(/[-/]/)]) {
      if (!t) continue;
      terms.add(t);
      if (!all.has(t)) all.set(t, 6);
    }
  }
  subjects[name] = [...terms].sort();
  perList.push(`${name} +${all.size - before}`);
}
writeFileSync(join(dict, "en.txt"), [...all].sort(([a], [b]) => (a < b ? -1 : 1)).map(([w, r]) => `${w}\t${r}`).join("\n") + "\n");
writeFileSync(join(dict, "terms.json"), JSON.stringify(subjects));
copyFileSync(join(words, "Copyright"), join(dict, "COPYRIGHT-SCOWL.txt"));
// Word pairs (Tatoeba, CC BY 2.0 FR) and people's names (US Census), built by
// scripts/build-pairs.mjs and committed; SOURCES.md carries the credit.
for (const f of ["words.txt", "pairs.txt", "names.txt", "SOURCES.md"]) copyFileSync(join("data/pairs", f), join(dict, f === "SOURCES.md" ? "SOURCES-PAIRS.md" : f));

console.log(`Assets copied to ${ocr}/, ${pdf}/ and ${dict}/ (${base} words + subject terms: ${perList.join(", ")})`);
