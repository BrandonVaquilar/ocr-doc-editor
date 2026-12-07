# server: the optional language-model check

Design, threat model and defences: [docs/SERVER.md](../docs/SERVER.md).

A small Node service (no framework) on 127.0.0.1:4181 that reads images of
handwritten lines with Qwen3-VL-2B-Instruct (4-bit, on the CPU; about 2 GB of
memory, 2–3 s a line). The site works without it: the browser uses it for
every unsure handwritten line, and its own handwriting model when the
service is missing, busy or down.

## Install or update (once, with sudo)

```sh
sudo server/deploy/install.sh
```

It creates the `ocrmodel` system user, puts the code, packages (installed
without install scripts), a copy of Node and the model (pinned revision,
SHA-256 checked) in `/opt/ocr-model` (root-owned, read-only to the service),
installs the hardened unit `ocr-model.service` and the daily snapshot timer
`ocr-backup.timer`, and prints `systemd-analyze security`'s rating.

Then route `/api/` to it in the site's Caddy config: `deploy/Caddyfile` is
the full file (it replaces `~/.config/ocr-doc-editor/Caddyfile`), and restart
the site: `systemctl --user restart ocr-doc-editor`.

## Recommended in Cloudflare (the owner's dashboard)

Security → WAF → Rate limiting rules: for `URI Path starts with /api/`,
block above 30 requests per minute per IP (the app sends one line at a time,
at most about 25 a minute). This stops floods before they
reach the home server; the service has its own limits as well.

## Kill switch, logs, backups

- Stop it: `sudo systemctl stop ocr-model` (disable: `sudo systemctl disable --now ocr-model`). The site keeps working.
- Logs (status and time only; never images, text or addresses): `journalctl -u ocr-model`.
- Snapshots: `sudo /opt/ocr-model/deploy/restore.sh` lists them; pass one to restore it.
- Check the live site against GitHub: `server/deploy/verify-site.sh main`.

## Develop

`pnpm test` runs the service's tests (with a stand-in model). To run it with
the real model: fetch it with `node server/deploy/fetch-model.mjs server/model.json <dir>`,
then `PORT=4199 MODEL_DIR=<dir> ALLOWED_ORIGINS=http://127.0.0.1:5173 node server/src/main.ts`
(it needs the root `pnpm install` for its packages).
