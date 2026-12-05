#!/usr/bin/env bash
# Builds the Linux XR-off rig player (R25NetBot peers) from a PRIVATE copy of the project.
#
# Why a private copy: a rig build in the shared checkout flips its Library between Android
# and Linux64 (a reimport for the next Quest build), rewrites four tracked build artefacts,
# and fails whenever another workstream's file is mid-edit. The private project keeps its own
# Library, so repeated builds are incremental (about 2 minutes).
#
#   build_player.sh --out <new build dir> [--source tree|<git ref>] [--overlay <file>]... [--deep] [--release]
#
#   --source tree       the shared working tree exactly as it is now (default)
#   --source <git ref>  a committed state, for example HEAD or playtest-r12
#   --overlay <file>    a text file of repo-relative paths copied from the shared working tree on
#                       top of the chosen source (use with a git ref to test one workstream's files)
#   --patch <script>    run "python3 <script> <staged source dir>" on the private copy before building
#                       (diag/inject_marks.py adds per-component stopwatch marks; attribution builds only)
#   --deep              -ashfallDeepProfile true: the player then accepts -deepprofiling
#   --release           -ashfallDevelopment false (no profiler markers; the perf probe needs a dev build)
#
# Never run while another Unity editor is running. Prints the built .x86_64 path on success.
set -euo pipefail
REPO="${ASHFALL_REPO:-$HOME/ashfall/unity}"
PROJ="${ASHFALL_RIG_PROJECT:-$HOME/ashfall/builds/r12-perf-proj}"
UNITY="${ASHFALL_UNITY:-$HOME/Unity/Hub/Editor/6000.6.8f1/Editor/Unity}"
LOGS="${ASHFALL_RIG_LOGS:-$HOME/ashfall/builds/r12-perf-logs}"
SOURCE=tree; OUT=""; DEEP=false; DEVELOPMENT=true; OVERLAYS=(); PATCHES=()
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift 2;;
    --source) SOURCE="$2"; shift 2;;
    --overlay) OVERLAYS+=("$2"); shift 2;;
    --patch) PATCHES+=("$2"); shift 2;;
    --deep) DEEP=true; shift;;
    --release) DEVELOPMENT=false; shift;;
    -h|--help) sed -n '2,22p' "$0"; exit 0;;
    *) echo "build_player: unknown argument $1" >&2; exit 2;;
  esac
done
[ -n "$OUT" ] || { echo "build_player: --out <new build dir> is required" >&2; exit 2; }
OUT="$(realpath -m "$OUT")"
[ ! -e "$OUT" ] || { echo "build_player: $OUT exists; choose a new directory" >&2; exit 2; }
if pgrep -x Unity >/dev/null; then echo "build_player: a Unity editor is running; wait for it to exit" >&2; exit 3; fi
mkdir -p "$PROJ/Assets" "$LOGS"
STAMP="$(date +%Y%m%d-%H%M%S)"
LOG="$LOGS/build-$STAMP.log"

# First use: seed the private Library from the shared one (import artefacts only, not the 30+ GB Bee cache).
if [ ! -d "$PROJ/Library" ] && [ -d "$REPO/Library" ]; then
  echo "build_player: seeding $PROJ/Library from the shared import cache"
  rsync -a --exclude 'Bee/' --exclude 'PlayerDataCache/' --exclude 'BurstCache/' --exclude '*.log' "$REPO/Library/" "$PROJ/Library/"
fi

TOP=(Assets/Ashfall Assets/Ashfall.meta Assets/XR Assets/XR.meta Assets/DefaultVolumeProfile.asset Assets/DefaultVolumeProfile.asset.meta
     Assets/UniversalRenderPipelineGlobalSettings.asset Assets/UniversalRenderPipelineGlobalSettings.asset.meta Assets/StreamingAssets.meta
     Packages ProjectSettings)
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/ashfall-rig-stage.XXXXXX")"
trap 'rm -rf -- "$STAGE"' EXIT
if [ "$SOURCE" = tree ]; then
  (cd "$REPO" && rsync -a --relative --exclude '*.bak' "${TOP[@]}" "$STAGE/")
  DESCRIBE="working tree at $(git -C "$REPO" rev-parse --short HEAD) + $(git -C "$REPO" status --short | wc -l) local changes"
else
  git -C "$REPO" archive "$SOURCE" "${TOP[@]}" | tar -x -C "$STAGE"
  DESCRIBE="$SOURCE = $(git -C "$REPO" rev-parse --short "$SOURCE")"
fi
for LIST in "${OVERLAYS[@]}"; do
  while IFS= read -r FILE; do
    FILE="${FILE%%#*}"; FILE="$(echo "$FILE" | xargs)"
    [ -n "$FILE" ] || continue
    [ -f "$REPO/$FILE" ] || { echo "build_player: overlay file missing: $FILE" >&2; exit 2; }
    mkdir -p "$STAGE/$(dirname "$FILE")"
    cp -p "$REPO/$FILE" "$STAGE/$FILE"
    [ ! -f "$REPO/$FILE.meta" ] || cp -p "$REPO/$FILE.meta" "$STAGE/$FILE.meta"
  done < "$LIST"
  DESCRIBE="$DESCRIBE + overlay $(basename "$LIST")"
done
for PATCH in "${PATCHES[@]}"; do
  python3 "$PATCH" "$STAGE"
  DESCRIBE="$DESCRIBE + patch $(basename "$PATCH")"
done
# Checksum sync keeps untouched files' timestamps, so Unity reimports only what changed.
rsync -a --checksum --delete --exclude 'StreamingAssets' "$STAGE/Assets/" "$PROJ/Assets/"
rsync -a --checksum --delete "$STAGE/Packages/" "$PROJ/Packages/"
rsync -a --checksum --delete "$STAGE/ProjectSettings/" "$PROJ/ProjectSettings/"
# The 5 GB of runtime payloads are shared read-only by symlink.
[ -L "$PROJ/Assets/StreamingAssets" ] || ln -s "$REPO/Assets/StreamingAssets" "$PROJ/Assets/StreamingAssets"
rm -f "$PROJ/Temp/UnityLockfile"

echo "build_player: source: $DESCRIBE"
echo "build_player: building $OUT (log $LOG)"
CODE=0
"$UNITY" -batchmode -quit -projectPath "$PROJ" -buildTarget Linux64 \
  -executeMethod Ashfall.Editor.Playable.R26LinuxBuild.BuildLinux \
  -ashfallLinuxBuild "$OUT/AshfallLinux.x86_64" -ashfallDeepProfile "$DEEP" -ashfallDevelopment "$DEVELOPMENT" \
  -logFile "$LOG" || CODE=$?
if [ "$CODE" -ne 0 ] || [ ! -x "$OUT/AshfallLinux.x86_64" ]; then
  echo "build_player: FAILED (Unity exit $CODE). First errors:" >&2
  grep -n "error CS\|Linux build failed\|Exception:" "$LOG" | sort -u -t: -k2 | head -12 >&2 || true
  exit 1
fi
{ echo "source: $DESCRIBE"; echo "built: $STAMP"; echo "deepProfile: $DEEP"; echo "development: $DEVELOPMENT"; echo "log: $LOG"; } > "$OUT/RIG-BUILD.txt"
echo "$OUT/AshfallLinux.x86_64"
