#!/bin/bash
source "$(dirname "$0")/env.sh"
unset QA SKIP_GO
./scripts/web.sh
./scripts/mac.sh
./scripts/package.sh
./scripts/verify-dmg.sh

