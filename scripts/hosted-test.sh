#!/bin/bash
# No real network, storage or credentials. Requires local Chrome, WebKit, openssl.
source "$(dirname "$0")/env.sh"
bash scripts/web.sh
CHECK=$(mktemp -d "$XCN_WORK/ui/hosted.XXXXXXXX")
trap 'rm -rf "$CHECK"' EXIT
(cd server && go test -race ./... && go build -o "$CHECK/xcn" .)
cp scripts/hosted-web.mjs "$CHECK/"
XCN_SERVER="$CHECK/xcn" node "$CHECK/hosted-web.mjs"
