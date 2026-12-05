#!/usr/bin/env bash
# Plays a map in the real player and reports whether it works as a game level.
#
#   play.sh <slug | map id> [minutes] [out dir]
#
# Phase 1 "modes" (about 90 s, offline, with 3 AI gun bots): enters the warm-up, then starts every match preset
#   through the same calls the menu makes: free_for_all, team_respawn (team deathmatch) and team_revive with the
#   shrinking zone. For each it records where the player was placed, whether loot, pads, stations, zone and bots
#   came up, and whether the player is still alive and above the kill floor after a few seconds.
# Phase 2 "multiplayer" ([minutes], default 2.5 on forge maps at least 400 m wide, 1.5 otherwise): a hosting bot and a joining bot on loopback (mp_rig.py). The joiner
#   must load the map from its own files and pass the host's map-hash check; both spawn, walk the loot sites, pick
#   up weapons and shoot; the host must accept the shots.
# Set FORGE_PLAY=modes or FORGE_PLAY=mp to run one phase. Exit status 0 = everything passed.
# Only one multiplayer phase runs at a time on this machine (the rig host owns UDP 24760); others wait.
# Test players play into a silent sink, not the speakers (see ~/.config/pipewire/pipewire.conf.d/ashfall-test-null.conf).
export PULSE_SINK="${PULSE_SINK:-ashfall_test_null}"
set -uo pipefail
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[ $# -ge 1 ] || { sed -n '2,14p' "$0" >&2; exit 2; }
MAP="$1"
case "$MAP" in *:*|valley|range|cyber_bird) ID="$MAP";; *) ID="forge:$MAP";; esac
SLUG="${ID#forge:}"; SLUG="${SLUG//:/_}"
OUT="${3:-$HOME/ashfall/mp-rig-runs/mapforge-$SLUG-$(date +%Y%m%d-%H%M%S)}"
PHASES="${FORGE_PLAY:-modes mp}"
BUILD="${FORGE_PLAY_BUILD:-$("$HERE/runtime/find_build.sh")}" || { echo "play: no rig player and the build failed" >&2; exit 2; }
EXE="$BUILD/AshfallLinux.x86_64"
MINUTES="${2:-1.5}"
GAMEPLAY="$BUILD/AshfallLinux_Data/StreamingAssets/PlayableR23/Maps/forge-$SLUG/gameplay.json"
if [[ -z "${2:-}" && "$ID" == forge:* && -r "$GAMEPLAY" ]]; then
  MINUTES="$(python3 - "$GAMEPLAY" <<'PYMAP'
import json
import sys
with open(sys.argv[1]) as source:
    bounds = json.load(source)["bounds"]
span = max(end - start for start, end in zip(bounds["min"], bounds["max"]))
print(2.5 if span >= 400 else 1.5)
PYMAP
)" || exit 2
fi
[ -x "$EXE" ] || { echo "play: missing player $EXE" >&2; exit 2; }
mkdir -p "$OUT"; OUT="$(realpath "$OUT")"
LOCKS="${TMPDIR:-/tmp}/mapforge-player-slots"; mkdir -p "$LOCKS"
STATUS=0
if [[ " $PHASES " == *" modes "* ]]; then
  mkdir -p "$OUT/modes"
  (
    exec 9>"$LOCKS/1"; if ! flock -n 9; then exec 9>"$LOCKS/2"; if ! flock -n 9; then exec 9>"$LOCKS/3"; flock 9; fi; fi
    HOME_DIR="$(mktemp -d "${TMPDIR:-/tmp}/mapforge-home.XXXXXX")"
    cd "$OUT/modes" && XDG_CONFIG_HOME="$HOME_DIR" timeout 700 "$EXE" -batchmode -screen-fullscreen 0 -screen-width 960 -screen-height 540 -force-vulkan \
      -logFile "$OUT/modes/player.log" -ashfallMapPlaytest "$ID" -ashfallMapPlaytestOut "$OUT/modes" \
      -ashfallMapPlaytestSeconds "${FORGE_PLAY_SECONDS:-8}" -ashfallBots "${FORGE_PLAY_BOTS:-3}" -ashfallBotMode guns >/dev/null 2>&1
    rm -rf -- "$HOME_DIR"
  )
fi
if [[ " $PHASES " == *" mp "* ]]; then
  (
    exec 8>"$LOCKS/mp"; flock 8
    "$HOME/ashfall/tools/mp-rig/mp_rig.py" run --build "$BUILD" --map "$ID" --minutes "$MINUTES" --mode mp --roam both --batch \
      --routine soak --quiet --out "$OUT/mp" > "$OUT/mp.stdout" 2>&1
    echo $? > "$OUT/mp.exit"
  )
fi
python3 "$HERE/runtime/play_report.py" "$OUT" "$ID" $PHASES || STATUS=$?
exit "$STATUS"
