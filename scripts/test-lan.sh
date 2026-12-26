#!/bin/bash
source "$(dirname "$0")/env.sh"
./scripts/web.sh
export XCN_SERVER="$XCN_WORK/test-server"
build_flags=(-trimpath -tags sqlite_omit_load_extension)
if [[ "${XCN_RACE:-0}" == 1 ]]; then
  build_flags+=(-race)
  export XCN_SERVER="$XCN_WORK/test-server-race"
  export GORACE="halt_on_error=1 exitcode=66 atexit_sleep_ms=50"
fi
(
  cd server
  go vet -tags sqlite_omit_load_extension ./...
  go build "${build_flags[@]}" -o "$XCN_SERVER" .
)
cp scripts/*.mjs web/sticker-packs.json "$XCN_WORK/ui/"
(
  cd "$XCN_WORK/ui"
  for suite in test asset-delivery thumbnails scenarios presence withdraw claim-delivery signals deliveries access alerts devices room-pins message-pins saved-counts collections destination groups leave forward later links avatars edits folders threads discussion-reads scheduled history-load search dates global around design style-changes themes polls tasks stickers boundaries upload-tickets; do
    echo "Testing $suite"
    node "$suite.mjs"
  done
  if [[ -n "${XCN_PEER_IP:-}" ]]; then
    node second-interface.mjs
  fi
  if [[ -n "${XCN_V14_SERVER:-}" ]]; then
    node upgrade14.mjs
  fi
  if [[ -n "${XCN_PREVIOUS_SERVER:-}" ]]; then
    node release-upgrade.mjs
  fi
)
