#!/bin/sh
set -eu
umask 077
# The mounted volume belongs to root. Only prepare our own subdirectory.
if [ -n "${RAILWAY_PROJECT_ID:-}" ] && [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != /data ]; then
  echo 'Attach persistent volume at /data before deploying.' >&2
  exit 1
fi
if [ "$(id -u)" = 0 ]; then
  test ! -L /data/xcn-hosted
  install -d -o 10001 -g 10001 -m 700 /data/xcn-hosted
  exec setpriv --reuid=10001 --regid=10001 --clear-groups --no-new-privs /usr/local/bin/xcn serve
fi
exec /usr/local/bin/xcn serve
