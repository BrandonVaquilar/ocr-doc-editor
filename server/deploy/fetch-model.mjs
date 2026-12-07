// Downloads the model named in server/model.json at its pinned revision into
// <dir>/<name>/ and checks each file's SHA-256; a file that doesn't match is
// deleted and the script fails. Usage: node fetch-model.mjs <model.json> <dir>
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

const [manifestPath, dir] = process.argv.slice(2);
if (!manifestPath || !dir) throw new Error("usage: node fetch-model.mjs <model.json> <dir>");
const m = JSON.parse(readFileSync(manifestPath, "utf8"));
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
for (const f of m.files) {
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(f.path) || f.path.includes("..")) throw new Error(`bad path in manifest: ${f.path}`);
  const target = join(dir, m.name, f.path);
  if (existsSync(target) && sha(readFileSync(target)) === f.sha256) continue;
  const url = `https://huggingface.co/${m.repo}/resolve/${m.revision}/${f.path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${f.path}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== f.sha256) throw new Error(`${f.path}: SHA-256 doesn't match the manifest`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(`${target}.part`, buf);
  renameSync(`${target}.part`, target);
  console.log(`fetched ${f.path} (${buf.length} bytes)`);
}
rmSync(join(dir, m.name, ".part"), { force: true });
console.log(`${m.name} ready in ${dir}`);
