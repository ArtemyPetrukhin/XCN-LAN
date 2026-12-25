#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
WORK="${XCN_WORK:-${TMPDIR:-/tmp}/xcn-build-$UID}/ui"
mkdir -p "$WORK"
if ! cmp -s web/package-lock.json "$WORK/package-lock.json" || ! test -d "$WORK/node_modules"; then
 cp web/package*.json "$WORK/"
 (cd "$WORK"; npm ci --no-audit --no-fund --ignore-scripts)
fi
SRC=$(mktemp -d "$WORK/web.XXXXXXXX")
trap 'rm -rf "$SRC"' EXIT
mkdir "$SRC/public"
cp web/* "$SRC/"
cp Brand/XCN/Web/{favicon.svg,favicon.ico,apple-touch-icon.png} Brand/XCN/SVG/*.svg "$SRC/public/"
node scripts/pack-assets.mjs copy "$SRC/public"
cp shared/THIRD-PARTY.txt shared/wallpapers/wall-*.jpg "$SRC/public/"
(cd "$SRC"; ../node_modules/.bin/tsc; ../node_modules/.bin/vite build --target safari16)
mkdir -p server/site
rm -rf server/site/assets
cp -R "$SRC/dist/" server/site/
