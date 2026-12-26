#!/bin/bash
source "$(dirname "$0")/env.sh"
WORK="$XCN_WORK/ui"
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
cp shared/THIRD-PARTY.txt shared/wallpapers/wall-*.jpg "$SRC/public/"
node scripts/pack-assets.mjs copy "$SRC/public"
go run scripts/preview-assets.go "$SRC/public/"*-[0-9]*.png "$SRC/public/"wall-*.jpg
# Keep both clients on the same release, including the site embedded in the helper.
release=$(python3 - <<'PY'
import plistlib
with open("mac/Info.plist", "rb") as plist:
    info = plistlib.load(plist)
print(info["CFBundleShortVersionString"], info["CFBundleVersion"])
PY
)
read -r VITE_XCN_VERSION VITE_XCN_BUILD <<<"$release"
[[ $VITE_XCN_VERSION =~ ^[0-9]+([.][0-9]+)+$ && $VITE_XCN_BUILD =~ ^[0-9]+$ ]]
export VITE_XCN_VERSION VITE_XCN_BUILD
(cd "$SRC"; ../node_modules/.bin/tsc; ../node_modules/.bin/vite build --target safari16)
node scripts/compress-assets.mjs "$SRC/dist/assets"
mkdir -p server/site
rm -rf server/site/assets
cp -R "$SRC/dist/" server/site/
