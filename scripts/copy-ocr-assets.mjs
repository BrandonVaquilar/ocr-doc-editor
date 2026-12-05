// Copies the OCR engine files from node_modules into public/ocr so the app
// serves them itself (no CDN). Runs before dev and build. Output is git-ignored.
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));
const out = "public/ocr";

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "core"), { recursive: true });
mkdirSync(join(out, "lang"), { recursive: true });

copyFileSync(join(pkgDir("tesseract.js"), "dist/worker.min.js"), join(out, "worker.min.js"));

const core = pkgDir("tesseract.js-core");
for (const f of readdirSync(core).filter((f) => f.endsWith(".wasm.js"))) {
  copyFileSync(join(core, f), join(out, "core", f));
}

// "best_int" models: the accuracy of tessdata_best at integer speed.
const lang = join(pkgDir("@tesseract.js-data/eng"), "4.0.0_best_int/eng.traineddata.gz");
copyFileSync(lang, join(out, "lang/eng.traineddata.gz"));

console.log(`OCR assets copied to ${out}/`);
