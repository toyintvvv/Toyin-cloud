#!/bin/sh
set -eu

DATA_DIR="${DATA_DIR:-/data}"
SQLITE_PATH="${SQLITE_PATH:-/data/data.sqlite}"

# In production, refuse to start unless the persistent volume is actually mounted.
# This prevents silently creating a fresh SQLite database on Render's ephemeral layer.
if [ "${REQUIRE_PERSISTENT_DATA:-false}" = "true" ]; then
  if ! mountpoint -q "$DATA_DIR"; then
    echo "FATAL: $DATA_DIR is not a mounted persistent volume. Attach the Render disk at $DATA_DIR; refusing to start with ephemeral storage." >&2
    exit 1
  fi
  case "$SQLITE_PATH" in
    "$DATA_DIR"/*) ;;
    *) echo "FATAL: SQLITE_PATH must be inside $DATA_DIR (currently: $SQLITE_PATH)." >&2; exit 1 ;;
  esac
fi

mkdir -p "$DATA_DIR"
chown -R node:node "$DATA_DIR"
chmod 700 "$DATA_DIR"

# Drop privileges only after fixing ownership of the mounted persistent volume.
exec su -s /bin/sh node -c 'exec node src/server.js'
