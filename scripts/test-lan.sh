#!/bin/bash
source "$(dirname "$0")/env.sh"
./scripts/web.sh
export XCN_SERVER="$XCN_WORK/test-server"
(cd server; go vet -tags sqlite_omit_load_extension ./...; go build -trimpath -tags sqlite_omit_load_extension -o "$XCN_SERVER" .)
cp scripts/*.mjs web/sticker-packs.json "$XCN_WORK/ui/"
(cd "$XCN_WORK/ui"; node test.mjs; node scenarios.mjs; node access.mjs; node threads.mjs; node design.mjs; node polls.mjs; node tasks.mjs; node stickers.mjs; node boundaries.mjs)
