#!/bin/bash
source "$(dirname "$0")/env.sh"
./scripts/web.sh
export XCN_SERVER="$XCN_WORK/test-server"
(cd server; go build -trimpath -tags sqlite_omit_load_extension -o "$XCN_SERVER" .)
cp scripts/*.mjs "$XCN_WORK/ui/"
(
  cd "$XCN_WORK/ui"
  ./node_modules/.bin/playwright install webkit
  for suite in visual boot-web https-web upgrade-web recovery invite-web withdraw-web claim-delivery-web devices-web room-pins-web message-pins-web saved-counts-web collections-web destination-web groups-web leave-web forward-web later-web links-web avatars-web portrait-web chat-list-load deliveries-web paging-web calendar-web dates-web reconnect-web outbox-web session-web cache-web edits-web folders-web preferences-web style-changes-web themes-web wallpaper-web alerts-web media-web thumbnails-web clip-load-web playback-web voice-web transfer-web batch-web design-web motion-visibility-web fields-web thread-web scheduled-web agenda-web discussion-reads-web receipts-web main-reads-web tasks-web long-text-web reader-web reading-web search-web around-web global-web; do
    echo "Testing $suite"
    node "$suite.mjs"
  done
)
UI="$XCN_WORK/ui"
export XCN_WORK="$XCN_WORK/qa"
mkdir -p "$XCN_WORK"
cp "$XCN_SERVER" "$XCN_WORK/server-$(uname -m)"
QA=1 SKIP_GO=1 ./scripts/mac.sh
(cd "$UI"; node native.mjs)
