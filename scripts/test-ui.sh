#!/bin/bash
source "$(dirname "$0")/env.sh"
./scripts/web.sh
export XCN_SERVER="$XCN_WORK/test-server"
(cd server; go build -trimpath -tags sqlite_omit_load_extension -o "$XCN_SERVER" .)
cp scripts/*.mjs "$XCN_WORK/ui/"
(cd "$XCN_WORK/ui"; ./node_modules/.bin/playwright install webkit; node visual.mjs; node upgrade-web.mjs; node recovery.mjs; node media-web.mjs; node design-web.mjs; node thread-web.mjs; node tasks-web.mjs)
UI="$XCN_WORK/ui"
export XCN_WORK="$XCN_WORK/qa"
mkdir -p "$XCN_WORK"
cp "$XCN_SERVER" "$XCN_WORK/server-$(uname -m)"
QA=1 SKIP_GO=1 ./scripts/mac.sh
(cd "$UI"; node native.mjs)
