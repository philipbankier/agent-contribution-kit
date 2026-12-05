#!/usr/bin/env bash
# Build a retained private project copy; the destination and build must both be new.
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec python3 "$SCRIPT_DIR/contribution_build_player.py" "$@"
