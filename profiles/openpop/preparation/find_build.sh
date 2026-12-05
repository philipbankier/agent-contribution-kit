#!/usr/bin/env bash
set -euo pipefail
: "${FORGE_BUILD:?Set FORGE_BUILD to the explicit Linux player build for this trial}"
[ -x "$FORGE_BUILD/AshfallLinux.x86_64" ] || { echo 'Selected Linux player is missing or not executable.' >&2; exit 2; }
realpath "$FORGE_BUILD"
