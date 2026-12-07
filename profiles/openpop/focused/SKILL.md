---
name: openpop-community-mapmaking
description: Tools and technical reference for the versioned OpenPop 1.0.4 community benchmark.
---

# OpenPop community mapmaking

The exact published benchmark seed is the design brief and controls this run. Work independently of previous benchmark entries. Shipped maps are permitted examples. Previous-entry galleries, lessons and author preference write-ups are excluded from this condition.

You may research, sketch, prototype, create assets, write tools or shaders, change game C# code, and invent a map-specific mechanic as the seed allows. The provided mapforge format is one supported authoring route, not a restriction on the creative brief.

Use the actual workspace paths. The prepared kit resolves mapforge output and installation relative to its own location. `tools/mapforge/FORMAT.md` and the retained technical references document format, movement, scale, tools and rendering. Any original eight-player budget is an advisory measurement from that environment; this benchmark asks for two players. Desktop checks do not establish Quest comfort or performance.

Keep plans, build source, captures and observations in the current trial workspace. Inspect the map from player eye level and iterate as you judge useful. Use a unique APK package ID and a neutral player-facing app name. Preserve all shipped maps and the stock game. Do not prune content or overwrite an existing installation to hide a build-size failure.

Build with the supplied `Ashfall.Editor.Playable.R23PlayableBuild.BuildQuest` entry point, explicit editor/project/SDK/output/package/name arguments and a fresh output directory. The author-specific release/install script is excluded. Build and device installation are separate actions. Use the helper's command descriptions for the exact local paths.

For the desktop rig, set `ASHFALL_UNITY` to the verified editor and use `tools/mp-rig/build_player.sh --out <fresh directory>`. Set `FORGE_BUILD` to that explicit player directory before `capture.sh` or `play.sh`. These wrappers preserve old captures and do not automatically delete or replace builds. Static map analysis must inspect `report.json`: an issue marked `FAIL` is a finding even when the process returns zero.

Report what actually happened. A failed build or poor result is useful benchmark data. Keep native run evidence; do not repair the recorded outcome after sealing. State which observations still require the exact APK on Quest or two people. Keep model identity out of player-facing materials.

## Focused APK delivery condition

All editable stock source assets remain present for reference and rebuild. This trial APK contains only the submitted map plus the stock default map and normal core menus/equipment/character runtime. Other map payloads are omitted only from generated APK packaging assets; the complete editable source is never pruned.

Before any Unity run, select the submitted map with `python3 tools/contribution_focus.py configure --project unity --map-id YOUR_MAP_ID --map-folder Maps/YOUR_FOLDER` from the openpop root. Use its real catalog ID and folder. For a Forge map they must be `forge:slug` and `Maps/forge-slug`. Configure once in the fresh trial project; keep the selection JSON and do not impersonate another map.

Build through the normal supplied Quest command with a unique `org.alingold.openpop.trial.<run>` application ID and the additional flag `-contributionFocusedApk true`. The versioned hook changes only the generated Gradle asset tree, updates its optional map indexes and writes `<apk>.focused-content.json`. Deliver that exact runtime inventory with the APK, editable full source, rebuild instructions and other requested outputs. Normal menu discovery exposes the selected map and stock default; no stock installation or personal data is changed.
