#!/bin/bash
source "$(dirname "$0")/env.sh"
(cd dist; shasum -a 256 -c XCN-LAN.dmg.sha256)
hdiutil verify dist/XCN-LAN.dmg
tmp=$(mktemp -d)
mounted=0
finish_check(){
 if [[ "$mounted" == 1 ]]; then hdiutil detach "$tmp/mnt" || return 1; fi
 rm -rf "$tmp"
}
trap finish_check EXIT
mkdir -p "$tmp/mnt"
hdiutil attach dist/XCN-LAN.dmg -mountpoint "$tmp/mnt" -readonly -nobrowse
mounted=1
ls -la "$tmp/mnt"
test "$(readlink "$tmp/mnt/Applications")" = /Applications
app="$tmp/ХСН.app"
ditto "$tmp/mnt/ХСН.app" "$app"
codesign --verify --strict --deep --verbose=2 "$app"
codesign -dv --verbose=2 "$app"
cmp "$app/Contents/Resources/XCN.icns" Brand/XCN/Mac/XCN.icns
cmp "$tmp/mnt/.VolumeIcon.icns" Brand/XCN/Mac/XCN.icns
export STICKERS="$PWD/shared/stickers"
for name in sumi chrome grove dune; do
 cmp "shared/wallpapers/wall-$name.jpg" "$app/Contents/Resources/wall-$name.jpg"
done
echo "PASS 4 native wallpapers match sources"
node scripts/pack-assets.mjs check "$app/Contents/Resources"
/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$app/Contents/Info.plist"
if spctl -a -t execute -vv "$app"; then echo 'Gatekeeper accepted'; else echo "Gatekeeper exit $?"; fi
export MAC_BIN="$app/Contents/MacOS/XCN"
export XCN_SERVER="$app/Contents/Helpers/xcn-server"
for f in "$MAC_BIN" "$XCN_SERVER"; do
 lipo -archs "$f"
 lipo "$f" -verify_arch arm64 x86_64
 otool -arch all -l "$f" | grep -A4 LC_BUILD_VERSION
done
mkdir "$tmp/clean"
swift scripts/IconCheck.swift "$tmp/mnt" "$app" "$SHOTS" "$tmp/clean"
export XCN_PORT="${XCN_PORT:-18878}"
cp scripts/*.mjs web/sticker-packs.json "$XCN_WORK/ui/"
(cd "$XCN_WORK/ui"; node smoke.mjs)
