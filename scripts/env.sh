#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export COPYFILE_DISABLE=1
export XCN_WORK="${XCN_WORK:-${TMPDIR:-/tmp}/xcn-build-$UID}"
mkdir -p "$XCN_WORK"
export PATH="$XCN_WORK/go/bin:$XCN_WORK/env/bin:$PATH"
if ! command -v go >/dev/null || [[ "$(go env GOVERSION)" != go1.27.5 ]]; then
  cpu=arm64
  sha=fc3e42ad253316ca380b8c79650e5949a2070035240bcba14020400eef19d2b0
  if [[ $(uname -m) == x86_64 ]]; then
    cpu=amd64
    sha=830cfc7aa9cac957f03908131bee2a0e0e5d5b22f1596e2b5dcdd8740e1ee597
  fi
  curl -fLsS --retry 3 "https://dl.google.com/go/go1.27.5.darwin-$cpu.tar.gz" -o "$XCN_WORK/go.tgz"
  echo "$sha  $XCN_WORK/go.tgz" | shasum -a 256 -c -
  tar -xzf "$XCN_WORK/go.tgz" -C "$XCN_WORK"
  hash -r
fi
export MACOSX_DEPLOYMENT_TARGET=14.0
export SHOTS="$PWD/docs/screens"
export SAMPLE="$PWD/Brand/XCN/PNG/wordmark-mint.png"
mkdir -p "$SHOTS" dist

