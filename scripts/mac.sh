#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export COPYFILE_DISABLE=1
export MACOSX_DEPLOYMENT_TARGET=14.0
WORK="${XCN_WORK:-${TMPDIR:-/tmp}/xcn-build-$UID}"
APP="$WORK/ХСН.app"
BIN="$APP/Contents/MacOS"
RES="$APP/Contents/Resources"
HELP="$APP/Contents/Helpers"
mkdir -p "$BIN" "$RES" "$HELP"
cp mac/Info.plist "$APP/Contents/Info.plist"
cp Brand/XCN/Mac/XCN.icns "$RES/"
node scripts/pack-assets.mjs copy "$RES"
cp shared/THIRD-PARTY.txt shared/wallpapers/wall-*.jpg "$RES/"
cp Brand/XCN/PNG/{wordmark-green,wordmark-mint,symbol-green}.png Brand/XCN/SVG/wordmark-graphite.svg "$RES/"
chmod 644 "$APP/Contents/Info.plist" "$RES"/*
plutil -lint "$APP/Contents/Info.plist"
archs="arm64 x86_64"
if [[ "${QA:-0}" == 1 ]]; then
 archs=$(uname -m)
 plutil -replace CFBundleIdentifier -string local.xcn.chat.qa "$APP/Contents/Info.plist"
fi
for arch in $archs; do
 goarch=arm64
 if [[ "$arch" == x86_64 ]]; then goarch=amd64; fi
 if [[ "${SKIP_GO:-0}" != 1 ]]; then
 (cd server && CGO_ENABLED=1 GOOS=darwin GOARCH=$goarch CGO_CFLAGS="-arch $arch -mmacosx-version-min=14.0" CGO_LDFLAGS="-arch $arch -mmacosx-version-min=14.0" go build -tags sqlite_omit_load_extension -trimpath -ldflags '-s -w' -o "$WORK/server-$arch" .)
 fi
 if [[ "${QA:-0}" == 1 ]]; then
 swiftc -swift-version 5 -target "$arch-apple-macosx14.0" -parse-as-library -D QA mac/*.swift scripts/QA.swift -o "$BIN/XCN"
 cp "$WORK/server-$arch" "$HELP/xcn-server"
 else
 swiftc -swift-version 5 -target "$arch-apple-macosx14.0" -parse-as-library -O -whole-module-optimization mac/*.swift -o "$WORK/mac-$arch"
 fi
done
if [[ "${QA:-0}" != 1 ]]; then
 lipo -create "$WORK"/mac-{arm64,x86_64} -output "$BIN/XCN"
 lipo -create "$WORK"/server-{arm64,x86_64} -output "$HELP/xcn-server"
fi
for exe in "$HELP/xcn-server" "$BIN/XCN"; do
 lipo -info "$exe"; otool -L "$exe"
done
codesign --force -s - "$HELP/xcn-server"
codesign --force -s - "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"
