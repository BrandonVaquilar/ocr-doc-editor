#!/usr/bin/env bash
# Installs (or updates) the handwriting-reader service and the daily snapshots.
# Run from the repo, once per update:   sudo server/deploy/install.sh
# What it does (see docs/SERVER.md):
#  1. a system user "ocrmodel" with no shell and no home;
#  2. the service code, its packages (installed as you, without install
#     scripts) and a copy of Node into /opt/ocr-model, owned by root, read-only;
#  3. the model, downloaded at a pinned revision and checked by SHA-256;
#  4. the hardened systemd unit (ocr-model.service) on 127.0.0.1:4181;
#  5. the daily snapshot timer (ocr-backup.timer) and a first snapshot.
# It doesn't touch Caddy: add the /api route yourself (server/README.md).
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
OWNER=${SUDO_USER:?run with sudo from your own account}
OWNER_HOME=$(getent passwd "$OWNER" | cut -d: -f6)
REPO=$(cd "$(dirname "$0")/../.." && pwd)
# The first Node 24+ found: NODE=… if given, then nvm's (newest first), then the one on PATH
# (sudo's login shell doesn't load nvm, so PATH alone often finds an older system Node).
NODE_OK='if (+process.versions.node.split(".")[0] < 24) process.exit(1)'
FOUND=""
for n in ${NODE:-} $(ls -d "$OWNER_HOME"/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -rV) $(sudo -u "$OWNER" bash -lc 'command -v node' 2>/dev/null || true); do
  [ -x "$n" ] && "$n" -e "$NODE_OK" 2>/dev/null && { FOUND=$n; break; }
done
[ -n "$FOUND" ] || { echo "need Node 24+: install it with nvm (nvm install 24)" >&2; exit 1; }
NODE=$FOUND
echo "using Node $("$NODE" --version) at $NODE"
NPM="$(dirname "$NODE")/npm"

echo "== 1. user"
id ocrmodel >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin ocrmodel

echo "== 2. code and packages (staged as $OWNER, no install scripts)"
STAGE=$(sudo -u "$OWNER" mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
sudo -u "$OWNER" cp -r "$REPO/server/src" "$REPO/server/package.json" "$REPO/server/package-lock.json" "$STAGE/"
sudo -u "$OWNER" rm -f "$STAGE"/src/*.test.ts
sudo -u "$OWNER" env PATH="$(dirname "$NODE"):$PATH" "$NPM" ci --prefix "$STAGE" --omit=dev --ignore-scripts --no-audit --no-fund
install -d -o root -g root -m 755 /opt/ocr-model /opt/ocr-model/bin /opt/ocr-model/deploy /opt/ocr-model/models
rm -rf /opt/ocr-model/app.new && cp -r "$STAGE" /opt/ocr-model/app.new
chown -R root:root /opt/ocr-model/app.new && chmod -R u=rwX,go=rX /opt/ocr-model/app.new
rm -rf /opt/ocr-model/app.old && { [ -d /opt/ocr-model/app ] && mv /opt/ocr-model/app /opt/ocr-model/app.old || true; } && mv /opt/ocr-model/app.new /opt/ocr-model/app
install -o root -g root -m 755 "$NODE" /opt/ocr-model/bin/node

echo "== 3. model (pinned, checked)"
"$NODE" "$REPO/server/deploy/fetch-model.mjs" "$REPO/server/model.json" /opt/ocr-model/models
chown -R root:root /opt/ocr-model/models && chmod -R u=rwX,go=rX /opt/ocr-model/models

echo "== 4. service"
install -o root -g root -m 644 "$REPO/server/deploy/ocr-model.service" /etc/systemd/system/ocr-model.service
systemctl daemon-reload
systemctl enable ocr-model.service
systemctl restart ocr-model.service

echo "== 5. snapshots"
install -o root -g root -m 755 "$REPO/server/deploy/snapshot.sh" "$REPO/server/deploy/restore.sh" /opt/ocr-model/deploy/
printf 'SITE_HOME=%q\n' "$OWNER_HOME" > /opt/ocr-model/deploy/snapshot.conf
install -d -o root -g root -m 700 /var/backups/ocr-doc-editor
install -o root -g root -m 644 "$REPO/server/deploy/ocr-backup.service" "$REPO/server/deploy/ocr-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now ocr-backup.timer
systemctl start ocr-backup.service

echo "== check"
for i in $(seq 1 120); do curl -sf http://127.0.0.1:4181/api/health >/dev/null && break; sleep 1; done
curl -sf http://127.0.0.1:4181/api/health && echo " service is up" || { echo "service didn't start: journalctl -u ocr-model -n 50" >&2; exit 1; }
systemd-analyze security ocr-model.service --no-pager | tail -1
