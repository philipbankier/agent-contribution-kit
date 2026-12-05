#!/usr/bin/env bash
# Prints the newest usable MAPFORGE rig player directory (~/ashfall/builds/mapforge-*), building one through the
# shared build lock when none exists (or when FORGE_REBUILD=1). A fresh build's copied StreamingAssets payload
# (7 GB) is replaced by a link to the shared tree, so newly installed forge maps are visible without rebuilding.
set -euo pipefail
BUILDS="$HOME/ashfall/builds"
SHARED="$HOME/ashfall/unity/Assets/StreamingAssets/PlayableR23"
link_payload() {
  local data="$1/AshfallLinux_Data/StreamingAssets/PlayableR23"
  # Rename first: a player that is already reading the copy keeps its open files.
  if [ -d "$data" ] && [ ! -L "$data" ]; then mv -- "$data" "$data.copy" && ln -s "$SHARED" "$data" && rm -rf -- "$data.copy"; fi
  [ -L "$data" ] || ln -s "$SHARED" "$data"
}
newest() {
  local best=""
  for dir in $(ls -dt "$BUILDS"/mapforge-* 2>/dev/null); do
    if [ -x "$dir/AshfallLinux.x86_64" ] && [ -f "$dir/RIG-BUILD.txt" ]; then best="$dir"; break; fi
  done
  echo "$best"
}
BUILD="$(newest)"
if [ -z "$BUILD" ] || [ "${FORGE_REBUILD:-0}" = 1 ]; then
  NEW="$BUILDS/mapforge-$(date +%m%d-%H%M%S)"
  echo "find_build: building $NEW (about 2 minutes, waits for the build lock)" >&2
  flock "$HOME/ashfall/campaign/rig-build.lock" "$HOME/ashfall/tools/mp-rig/build_player.sh" --out "$NEW" >&2
  OLD="$BUILD"; BUILD="$NEW"
  link_payload "$BUILD"
  # Keep the new player and the one before it (a capture may still be running from it); delete older ones.
  if [ "${FORGE_KEEP_OLD:-0}" != 1 ]; then
    for dir in "$BUILDS"/mapforge-*; do [ "$dir" = "$BUILD" ] || [ "$dir" = "$OLD" ] || rm -rf -- "$dir"; done
  fi
fi
link_payload "$BUILD"
echo "$BUILD"
