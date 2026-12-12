#!/bin/sh
set -eu

DATA_DIR="${DATA_DIR:-/data}"
SQLITE_PATH="${SQLITE_PATH:-/data/data.sqlite}"
REQUIRE_PERSISTENT_DATA="${REQUIRE_PERSISTENT_DATA:-}"
if [ -z "$REQUIRE_PERSISTENT_DATA" ] && [ "${NODE_ENV:-production}" = "production" ]; then
  REQUIRE_PERSISTENT_DATA=true
fi

if [ "$REQUIRE_PERSISTENT_DATA" = "true" ]; then
  if ! mountpoint -q "$DATA_DIR"; then
    echo "FATAL: $DATA_DIR is not a mounted persistent volume. Attach a Railway Volume at $DATA_DIR; refusing to start on ephemeral storage." >&2
    exit 1
  fi
  case "$SQLITE_PATH" in
    "$DATA_DIR"/*) ;;
    *) echo "FATAL: SQLITE_PATH must be inside $DATA_DIR (current: $SQLITE_PATH)." >&2; exit 1 ;;
  esac
  if [ -f "$DATA_DIR/.m-toyin-cloud-initialized" ] && [ ! -f "$SQLITE_PATH" ]; then
    echo "FATAL: The persistent database is missing although this volume was initialized before. Restore a backup; refusing to create an empty customer database." >&2
    exit 1
  fi
fi

mkdir -p "$DATA_DIR"
chown -R node:node "$DATA_DIR"
chmod 700 "$DATA_DIR"
exec su -s /bin/sh node -c 'exec node src/server.js'
