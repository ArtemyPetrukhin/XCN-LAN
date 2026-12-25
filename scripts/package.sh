#!/bin/bash
source "$(dirname "$0")/env.sh"
if ! command -v dmgbuild >/dev/null; then
 python3 -m venv "$XCN_WORK/env"
 "$XCN_WORK/env/bin/python3" -m pip install dmgbuild==1.6.5 ds-store==1.3.1 mac-alias==2.2.2
fi
swift scripts/Background.swift Brand/XCN/PNG/wordmark-green.png "$XCN_WORK/background.png"
test -s "$XCN_WORK/ХСН.app/Contents/Resources/XCN.icns"
test -s "$XCN_WORK/ХСН.app/Contents/Helpers/xcn-server"
for binary in MacOS/XCN Helpers/xcn-server; do
  lipo "$XCN_WORK/ХСН.app/Contents/$binary" -verify_arch arm64 x86_64
done
dmgbuild -s scripts/dmg.py "ХСН LAN" "$XCN_WORK/XCN-LAN.dmg"
cp "$XCN_WORK/XCN-LAN.dmg" dist/XCN-LAN.dmg
(cd dist; shasum -a 256 XCN-LAN.dmg | tee XCN-LAN.dmg.sha256)

