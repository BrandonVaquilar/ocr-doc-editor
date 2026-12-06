# Server language model (optional)

The app reads everything in the browser. One optional check runs on the
site's own server: a small language model that judges which reading of a
handwritten line reads like something a person wrote. Added at the owner's request for the handwriting results on real
notes (iPhone and desktop).

## What it does

- **Model:** SmolLM2-360M-Instruct (Apache 2.0), quantized (int8, about 360 MB),
  on the server's CPU. Measured on this 4-core server: 0.07 s per reading;
  on the 40 made-up note lines in `src/verify/pairs.cases.ts` it picks the true
  reading 39 times (the word-pair table: 36; SmolLM2-135M: 37; SmolLM2-1.7B: 40
  at 3× the time and 4× the memory).
- **Not tried:** flagging lines where no reading makes sense. A per-token
  score was measured for it and dropped: OCR's letter salad scored as fluent
  as real lines.
- **Only scores.** For each line it gets the candidate readings (print OCR's
  and the handwriting model's) and returns one number per reading: how likely
  the text is as a line of notes. It never generates text, so the
  server's answer can only reorder readings the visitor's own browser already
  produced. It can't put words into a document.
- **Opt-in.** Off by default. The visitor turns it on with "Check handwriting
  on the server" (a checkbox), which says what is sent. When it's off, nothing
  is sent and the word-pair table decides, as before.
- **What is sent:** the text of handwritten lines the browser was unsure of,
  for one page at a time. Never images, never file names, never printed text
  the browser was sure of. Nothing is stored or logged: the server logs only
  the status code, the number of lines and the time taken.

## Measured on a real note

The owner's handwritten to-do list (a phone photo and a scan; not in the
repo), read in Chrome with the check off and on:

- Letting the model choose between any two readings made it **worse**: where
  both readings were junk, it preferred the handwriting model's fluent junk
  ("2nd enactment", "G.norck on chinsman"), which then passed the junk filter.
- So it now decides only between two readings that are both mostly words
  (`SERVER_WORDS` in `src/ocr/handwriting.ts`). With that, the result is about
  the same as without it: one junk line more on the scan, one more on the photo,
  one line changed ("Commissioners caps." for "® Unmshmas ¢ ups 4"; the note
  says "Christmas caps").
- Its gain shows on the made-up lines (39 of 40 vs 36 of 40), where both
  readings are real words. On this note the handwriting reader's misreadings
  are the limit, and a text-only model can't fix them.

## Threat model and defences

| Threat | Defence |
| --- | --- |
| Flooding (many requests, or huge ones) | Per-visitor token bucket (6 a minute, 3 at once) and a daily cap per visitor; one page scored at a time with a queue of 4, then "busy" (503, `Retry-After`); a daily cap for the whole server; body ≤ 16 KB, ≤ 40 lines × ≤ 3 readings × ≤ 160 characters; header, body and compute time limits. Visitors are told apart by the address Cloudflare reports (`CF-Connecting-IP`), kept only in memory, never logged. |
| Slow clients holding connections | Short header (5 s) and request (15 s) timeouts, few keep-alive seconds, small header size limit. |
| Use from other websites | `Origin` must be the site's own; JSON only (`Content-Type: application/json`), so a plain cross-site form can't post to it. |
| Injection (prompt, JSON, path, shell) | The model only scores, so text can't instruct it to do anything. Requests are parsed with a size cap and checked against a strict shape (unknown fields refused); text is NFC-normalised and control characters removed. There are no file paths, shell commands, `eval` or database. |
| Bad answers (a bug, or a compromised server) | The browser accepts only a well-formed answer (the right number of finite numbers in range). Anything else, a timeout or an error, and it falls back to the word-pair table. The server can't add text, only choose between the browser's own readings. |
| **Someone breaks into the service** | **Containment:** it runs as its own system user with no shell, no home, and no access to the owner's files (`ProtectHome`, `ProtectSystem=strict`, read-only code and model, `PrivateTmp`, `NoNewPrivileges`, no capabilities, a system-call allow-list, its own `/dev` and process view). It can't reach the internet (`IPAddressDeny=any`; only localhost); memory, CPU and process limits; it listens on 127.0.0.1 only, behind Caddy and the Cloudflare tunnel. It holds no keys or secrets. Node's permission model also limits file reads to the code and model. |
| **…and to recover** | **Kill switch:** `sudo systemctl stop ocr-model`; the site keeps working (browser-only checks). **Backups:** a root-owned daily snapshot of the live site, the Caddy config and the service files in `/var/backups/ocr-doc-editor/` (14 days), which the site's own user can't change; `server/deploy/restore.sh` puts a snapshot back. **Check:** `server/deploy/verify-site.sh` compares the live site with a fresh build of a commit from GitHub, the real source of truth. |

Cloudflare's dashboard can add one more layer (a rate-limiting rule on
`/api/*`); that's for the owner to set up, see `server/README.md`.

## Pieces

- `server/` — the service (Node, plain `node:http`, no framework):
  `validate.ts` (request shape), `limits.ts` (rate limits, queue, caps),
  `score.ts` (the model), `main.ts` (HTTP). Tested with a stand-in model.
- `server/deploy/` — `install.sh` (run once with `sudo`), the systemd unit,
  the Caddy route, the snapshot timer, `restore.sh`, `verify-site.sh`.
- `src/app/serverCheck.ts` — the browser side: the opt-in, the request, the
  checks on the answer, the fallback.
