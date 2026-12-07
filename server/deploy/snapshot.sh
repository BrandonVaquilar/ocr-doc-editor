#!/usr/bin/env bash
# Daily snapshot (run as root by ocr-backup.timer): the live site, its Caddy
# config and the systemd units, into /var/backups/ocr-doc-editor/ (root only),
# keeping 14 days. The site's own user can't change or delete these.
set -euo pipefail
umask 077
. /opt/ocr-model/deploy/snapshot.conf # SITE_HOME=/home/<site owner>
OUT=/var/backups/ocr-doc-editor
mkdir -p "$OUT"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
tar -C / -czf "$OUT/snapshot-$STAMP.tar.gz.part" \
  "${SITE_HOME#/}/.local/share/ocr-doc-editor/site" \
  "${SITE_HOME#/}/.config/ocr-doc-editor/Caddyfile" \
  "${SITE_HOME#/}/.config/systemd/user/ocr-doc-editor.service" \
  etc/systemd/system/ocr-model.service
mv "$OUT/snapshot-$STAMP.tar.gz.part" "$OUT/snapshot-$STAMP.tar.gz"
sha256sum "$OUT/snapshot-$STAMP.tar.gz" > "$OUT/snapshot-$STAMP.tar.gz.sha256"
ls -1t "$OUT"/snapshot-*.tar.gz | tail -n +15 | while read -r old; do rm -f "$old" "$old.sha256"; done
echo "snapshot $STAMP"
