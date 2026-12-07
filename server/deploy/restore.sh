#!/usr/bin/env bash
# Puts a snapshot back (the live site, Caddy config, units).
#   sudo /opt/ocr-model/deploy/restore.sh                 # lists snapshots
#   sudo /opt/ocr-model/deploy/restore.sh <snapshot file>  # restores it
# The snapshot's checksum is checked first. The model service is stopped
# while restoring; start it again with: sudo systemctl start ocr-model
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
DIR=/var/backups/ocr-doc-editor
if [ $# -eq 0 ]; then ls -1t "$DIR"/snapshot-*.tar.gz; exit 0; fi
SNAP=$1
case "$SNAP" in "$DIR"/snapshot-*.tar.gz) ;; *) echo "pick a file from $DIR" >&2; exit 1 ;; esac
(cd "$DIR" && sha256sum -c "$(basename "$SNAP").sha256")
. /opt/ocr-model/deploy/snapshot.conf
systemctl stop ocr-model.service || true
SITE="$SITE_HOME/.local/share/ocr-doc-editor/site"
OWNER=$(stat -c %U "$SITE_HOME")
rm -rf "$SITE"
tar -C / -xzf "$SNAP" --no-same-owner
chown -R "$OWNER:$OWNER" "$SITE" "$SITE_HOME/.config/ocr-doc-editor"
echo "restored $(basename "$SNAP"). Restart the site: systemctl --user restart ocr-doc-editor (as $OWNER)"
