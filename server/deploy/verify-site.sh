#!/usr/bin/env bash
# Checks the live site against a fresh build of a GitHub commit (the source
# of truth). Run as the site's owner, from anywhere:
#   server/deploy/verify-site.sh [commit-or-branch]   (default: main)
# Prints the files that differ; exit code 1 if any do. To repair, deploy that
# build: rsync -a --delete <build>/dist/ ~/.local/share/ocr-doc-editor/site/
set -euo pipefail
REF=${1:-main}
SITE="$HOME/.local/share/ocr-doc-editor/site"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
git clone -q https://github.com/BrandonVaquilar/ocr-doc-editor.git "$WORK/repo"
git -C "$WORK/repo" checkout -q "$REF"
(cd "$WORK/repo" && pnpm install --frozen-lockfile --silent && pnpm -s build >/dev/null)
if diff -rq "$WORK/repo/dist" "$SITE"; then echo "live site matches $REF ($(git -C "$WORK/repo" rev-parse --short HEAD))"; else echo "live site differs from $REF" >&2; exit 1; fi
