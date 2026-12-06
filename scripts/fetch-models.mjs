// Downloads the handwriting model (TrOCR small, handwritten; MIT licence) into
// public/models/ so the app serves it itself: no CDN at runtime, and the strict
// CSP holds. Pinned to one revision; every file is checked against the SHA-256
// in data/models/*.json (committed), so a changed file fails the build.
// Output is git-ignored and kept between runs (only missing or changed files
// are fetched). Run with --pin to write the hashes for a new revision.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const pin = process.argv.includes("--pin");
for (const manifest of ["data/models/trocr-small-handwritten.json"]) {
  const m = JSON.parse(readFileSync(manifest, "utf8"));
  const out = join("public/models", m.name);
  let fetched = 0;
  for (const file of Object.keys(m.files)) {
    const target = join(out, file);
    const sha = (buf) => createHash("sha256").update(buf).digest("hex");
    if (!pin && existsSync(target) && sha(readFileSync(target)) === m.files[file]) continue;
    const url = `https://huggingface.co/${m.repo}/resolve/${m.revision}/${file}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (pin) m.files[file] = sha(buf);
    else if (sha(buf) !== m.files[file]) throw new Error(`${file}: SHA-256 doesn't match ${manifest}; refusing to use it`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, buf);
    fetched += buf.length;
  }
  if (pin) writeFileSync(manifest, JSON.stringify(m, null, 2) + "\n");
  console.log(`${m.name}: ${fetched ? `fetched ${(fetched / 1e6).toFixed(1)} MB` : "up to date"}`);
}
