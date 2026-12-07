# Server handwriting reader

The app reads everything in the browser except one step, which runs on the
site's own server: a stronger handwriting reader for the lines the browser
is unsure of. Added at the owner's request, for the handwriting results on
real notes (iPhone and desktop), and made always on at the owner's request
(it was first an opt-in).

## What it does

- **Model:** Qwen3-VL-2B-Instruct (Apache 2.0), 4-bit ONNX (about 1.6 GB), on
  the server's CPU, with no internet access. Measured on this 4-core server:
  2–3 s a line, about 2 GB of memory. Nobody else's API, no per-use cost.
- **Reads one line at a time.** For each handwritten line the browser would
  otherwise give to its own handwriting model, it sends that line's crop and
  gets back the text. The answer then goes through the same checks as the
  browser's own model: babble, word-likeness, the word-pair table, the junk
  filters. It stays underlined (to check) unless print OCR read the same.
- **Always used, with a fallback.** A note under the upload area says what
  is sent. The browser first asks `api/health` whether the site has the
  reader; where it doesn't (a copy of the site, the tests), nothing is sent
  and the browser's own model reads, as before. If the server is busy (or the
  visitor is over their limit), the browser reads that line itself; if it
  fails or answers oddly, the browser reads everything itself for 5 minutes,
  then asks again.
- **What is sent:** a small grey image of each unsure handwritten line (one
  byte a pixel, at most 160 pixels high and 1600 wide), as raw pixels, not an
  image file. Never the whole page, the file, its name, or printed text the
  browser was sure of. Nothing is stored or logged: the server logs only the
  status code and the time taken.

## Measured on a real note

The owner's handwritten to-do list (a scan and a phone photo; not in the
repo), read through the real site in Chrome. Words: how many of the note's
words the document has (recall), and how many of the document's words are
the note's (precision).

| | Scan: recall | precision | Photo: recall | precision |
| --- | --- | --- | --- | --- |
| Browser only | 30% | 56% | 24% | 30% |
| With the server reader | 66% | 78% | 55% | 73% |

It took 33 requests and about 2 minutes for the scan (the browser keeps
working meanwhile), 32 and about 80 s for the photo. On 65 line crops of the
same note, the browser's handwriting model (TrOCR-small) reads 26% of the
words, this model 65%; Florence-2-large read 22% at twice the time.

Tried first and dropped: a text-only model (SmolLM2-360M) choosing between
the browser's readings. It did well on made-up lines and nothing on the real
note, where both readings were usually wrong.

## Threat model and defences

| Threat | Defence |
| --- | --- |
| Flooding (many requests, or huge ones) | Per-visitor token bucket (20 a minute, bursts of 40) and a daily cap per visitor (400 lines); one line read at a time with a queue of 6, then "busy" (503, `Retry-After`); a daily cap for the whole server (3000 lines); body ≤ 400 KB in Caddy and checked again by the service; header, body and compute time limits. Visitors are told apart by the address Cloudflare reports (`CF-Connecting-IP`), kept only in memory, never logged. |
| Slow clients holding connections | Short header (5 s) and request (15 s) timeouts, few keep-alive seconds, small header size limit. |
| Use from other websites | `Origin` must be the site's own; JSON only (`Content-Type: application/json`), so a plain cross-site form can't post to it. |
| Malicious images (decoder bugs) | There is no image decoder: the request is width, height and base64 grey bytes, checked exactly (integers in range, length = width × height, no other fields). |
| Injection (prompt, JSON, path, shell) | The instruction is fixed; the visitor sends only pixels. Writing instructions in the image can only change the text sent back to that same visitor, who could type it anyway; the answer is capped at 32 tokens and 160 characters, cleaned of control characters, and shown as plain text (never as HTML). There are no file paths, shell commands, `eval` or database. |
| Bad answers (a bug, or a compromised server) | The browser accepts only `{ "text": string ≤ 160 }`; anything else, a timeout or an error, and it reads the line itself. The text is treated like any reading: checked, underlined, and never trusted over a clear print reading. |
| **Someone breaks into the service** | **Containment:** it runs as its own system user with no shell, no home, and no access to the owner's files (`ProtectHome`, `ProtectSystem=strict`, read-only code and model, `PrivateTmp`, `NoNewPrivileges`, no capabilities, a system-call allow-list, its own `/dev` and process view). It can't reach the internet (`IPAddressDeny=any`; only localhost); memory (3 GB), CPU (3 cores) and process limits; it listens on 127.0.0.1 only, behind Caddy and the Cloudflare tunnel. It holds no keys or secrets. Node's permission model also limits file reads to the code and model. |
| **…and to recover** | **Kill switch:** `sudo systemctl stop ocr-model`; the site keeps working (browser-only). **Backups:** a root-owned daily snapshot of the live site, the Caddy config and the service files in `/var/backups/ocr-doc-editor/` (14 days), which the site's own user can't change; `server/deploy/restore.sh` puts a snapshot back. **Check:** `server/deploy/verify-site.sh` compares the live site with a fresh build of a commit from GitHub, the real source of truth. |

Cloudflare's dashboard can add one more layer (a rate-limiting rule on
`/api/*`); that's for the owner to set up, see `server/README.md`.

## Pieces

- `server/` — the service (Node, plain `node:http`, no framework):
  `validate.ts` (request shape), `limits.ts` (rate limits, queue, caps),
  `read.ts` (the model, and tidying its answer: first line only, repeats
  and loops dropped), `main.ts` (HTTP). Tested with a stand-in model.
- `server/deploy/` — `install.sh` (run once with `sudo`), the systemd unit,
  the Caddy route, the snapshot timer, `restore.sh`, `verify-site.sh`.
- `src/app/serverCheck.ts` — the browser side: whether the site has the
  reader, the grey line image, the request, the checks on the answer, the
  fallback.
