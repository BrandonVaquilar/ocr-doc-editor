// Copies the OCR engine and PDF renderer files from node_modules into public/
// so the app serves them itself (no CDN): versions stay pinned and the strict
// CSP holds. Runs before dev and build. Output is git-ignored.
import { cpSync, copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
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

console.log(`Assets copied to ${ocr}/ and ${pdf}/`);
