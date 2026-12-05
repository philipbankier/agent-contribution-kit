#!/usr/bin/env bash
# In-game screenshots of a map, rendered by the real player (real materials, sun, shadows, fog, sky, loot).
#
#   capture.sh <slug | map id> <out dir> [shots.json]
#
#   <slug>        an installed forge map (forge:<slug>); a full id such as valley or cyber_bird also works
#   <out dir>     receives NNN-<name>.png, captures.json, summary.txt, sheet.jpg and player.log
#                 (earlier capture files in it are replaced)
#   [shots.json]  camera poses, see FORMAT.md section 7. Without it the game renders its automatic set:
#                 plan, 8 obliques, eye-level views from spawns, loot clusters, pads, stations, high perches.
#
# Environment: FORGE_SIZE=1600x900 default image size; FORGE_WINDOW=1 shows a window instead of batch mode;
#              FORGE_SETTLE=4 seconds to let loot art and physics settle before the first shot;
#              FORGE_CAPTURE_BUILD=<dir> uses a specific Linux player build;
#              FORGE_PREVIEW=1 replaces the map's picker thumbnail (preview.jpg) from this capture. A map without
#              a thumbnail gets one automatically; a shot named "preview" is used when present.
# Exit status: 0 = every shot rendered and every in-engine check passed; 1 = rendered, but a check failed or an
#              image looks empty (read summary.txt); 2 = the game could not load or enter the map.
# Takes about 35 s. Several captures may run at once (three at a time; more wait their turn).
# Test players play into a silent sink, not the speakers (see ~/.config/pipewire/pipewire.conf.d/ashfall-test-null.conf).
export PULSE_SINK="${PULSE_SINK:-ashfall_test_null}"
set -uo pipefail
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[ $# -ge 2 ] || { sed -n '2,16p' "$0" >&2; exit 2; }
MAP="$1"; OUT="$2"; SHOTS="${3:-auto}"
case "$MAP" in *:*|valley|range|cyber_bird) ID="$MAP";; *) ID="forge:$MAP";; esac
if [ "$SHOTS" != auto ]; then [ -f "$SHOTS" ] || { echo "capture: shots file not found: $SHOTS" >&2; exit 2; }; SHOTS="$(realpath "$SHOTS")"; fi
BUILD="${FORGE_CAPTURE_BUILD:-$("$HERE/runtime/find_build.sh")}" || { echo "capture: no rig player and the build failed" >&2; exit 2; }
EXE="$BUILD/AshfallLinux.x86_64"
[ -x "$EXE" ] || { echo "capture: missing player $EXE" >&2; exit 2; }
EXE="$(realpath "$EXE")"
mkdir -p "$OUT"; OUT="$(realpath "$OUT")"
rm -f "$OUT"/[0-9][0-9][0-9]-*.png "$OUT/captures.json" "$OUT/summary.txt" "$OUT/sheet.jpg" "$OUT/player.log"
ARGS=(-screen-fullscreen 0 -screen-width 960 -screen-height 540 -force-vulkan -logFile "$OUT/player.log"
      -ashfallMapCapture "$SHOTS" -ashfallMapCaptureMap "$ID" -ashfallMapCaptureOut "$OUT" -ashfallMapCaptureSettle "${FORGE_SETTLE:-4}")
[ -z "${FORGE_SIZE:-}" ] || ARGS+=(-ashfallMapCaptureSize "$FORGE_SIZE")
[ "${FORGE_WINDOW:-0}" = 1 ] || ARGS+=(-batchmode)
# At most three players at once: each holds about 2.4 GB of video memory.
LOCKS="${TMPDIR:-/tmp}/mapforge-player-slots"; mkdir -p "$LOCKS"
exec 9>"$LOCKS/1"; if ! flock -n 9; then exec 9>"$LOCKS/2"; if ! flock -n 9; then exec 9>"$LOCKS/3"; flock 9; fi; fi
HOME_DIR="$(mktemp -d "${TMPDIR:-/tmp}/mapforge-home.XXXXXX")"
( cd "$OUT" && XDG_CONFIG_HOME="$HOME_DIR" timeout 480 "$EXE" "${ARGS[@]}" >/dev/null 2>&1 )
CODE=$?
rm -rf -- "$HOME_DIR"
if [ ! -f "$OUT/captures.json" ]; then
  echo "capture: the player exited with $CODE and wrote no captures.json. Last log lines:" >&2
  grep -a "R27\|R23PlayableMap:\|Exception\|rror" "$OUT/player.log" 2>/dev/null | tail -15 >&2
  exit 2
fi
# A forge map without a picker thumbnail gets one from this capture (a shot named "preview" wins).
PREVIEW=()
INSTALLED="$HOME/ashfall/unity/Assets/StreamingAssets/PlayableR23/Maps/forge-${ID#forge:}"
if [ "$ID" != "${ID#forge:}" ] && [ -d "$INSTALLED" ] && { [ ! -f "$INSTALLED/preview.jpg" ] || [ "${FORGE_PREVIEW:-0}" = 1 ]; }; then PREVIEW=(--preview "$INSTALLED/preview.jpg"); fi
python3 "$HERE/runtime/contact_sheet.py" "$OUT" "${PREVIEW[@]}"; SHEET=$?
if [ "$CODE" -ne 0 ]; then
  grep -a "R27\|R23PlayableMap:" "$OUT/player.log" | tail -8 >&2
  exit 2
fi
exit "$SHEET"
