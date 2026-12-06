// Copies the OCR engine, PDF renderer and word list files from node_modules into public/
// so the app serves them itself (no CDN): versions stay pinned and the strict
// CSP holds. Runs before dev and build. Output is git-ignored.
import { cpSync, copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

// --- PDF: pdf.js worker plus the data it fetches at runtime ----------------
const pdf = "public/pdfjs";
const pdfjs = pkgDir("pdfjs-dist");
rmSync(pdf, { recursive: true, force: true });
mkdirSync(pdf, { recursive: true });
copyFileSync(join(pdfjs, "build/pdf.worker.min.mjs"), join(pdf, "pdf.worker.min.mjs"));
for (const dir of ["cmaps", "standard_fonts", "iccs", "wasm"]) cpSync(join(pdfjs, dir), join(pdf, dir), { recursive: true });
copyFileSync(join(pdfjs, "LICENSE"), join(pdf, "LICENSE"));

// --- Spelling: English word list (SCOWL via wordlist-english), for the checks
// that tell real words from misreadings. Sizes 10-50 are the common words;
// higher sizes add rare words that OCR misreadings would too often match.
const dict = "public/dict";
const words = pkgDir("wordlist-english");
rmSync(dict, { recursive: true, force: true });
mkdirSync(dict, { recursive: true });
const all = new Set();
for (const variant of ["english", "american", "british"]) {
  for (const size of [10, 20, 35, 40, 50]) {
    for (const w of JSON.parse(readFileSync(join(words, `${variant}-words-${size}.json`), "utf8"))) all.add(w.toLowerCase());
  }
}
// Subject vocabulary (legal, finance, medical, ...) written for this project: data/terms/.
const base = all.size;
const perList = [];
for (const f of readdirSync("data/terms").filter((f) => f.endsWith(".txt")).sort()) {
  const before = all.size;
  const text = readFileSync(join("data/terms", f), "utf8").replace(/#.*$/gm, "");
  for (const term of text.split(/\s+/).filter(Boolean)) {
    const w = term.toLowerCase();
    all.add(w);
    for (const part of w.split(/[-/]/)) if (part) all.add(part);
  }
  perList.push(`${f.replace(".txt", "")} +${all.size - before}`);
}
writeFileSync(join(dict, "en.txt"), [...all].sort().join("\n") + "\n");
copyFileSync(join(words, "Copyright"), join(dict, "COPYRIGHT-SCOWL.txt"));

console.log(`Assets copied to ${ocr}/, ${pdf}/ and ${dict}/ (${base} words + subject terms: ${perList.join(", ")})`);
