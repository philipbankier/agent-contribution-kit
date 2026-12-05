#!/usr/bin/env python3
"""Applies (or checks) the one-line MAPFORGE hooks in existing game sources, by exact bytes.

    apply_hooks.py           apply every hook that is not present yet
    apply_hooks.py --check   exit 1 if any hook is missing

Every hook calls into the new R27Forge*.cs files; none changes behaviour for a non-forge map id.
Line endings of each file are left exactly as they are (many of these files mix CRLF and LF).
"""
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "unity", "Assets", "Ashfall", "Integration", "Playable"))
FORGE = b"Ashfall.Integration.Playable.World.R27ForgeCatalog"

# (file, marker that proves the hook is present, anchor, replacement for the anchor)
HOOKS = [
    ("World/R23MapCatalog.cs", b"R27ForgeCatalog.Install(maps);",
     b"            R24ArchiveCatalog.Install();",
     b"            R24ArchiveCatalog.Install();R27ForgeCatalog.Install(maps);"),
    ("World/R24ArchiveCatalog.cs", b"R27ForgeCatalog.Creator(id)",
     b'return creators.TryGetValue(id,out name)?name:"";}',
     b"return creators.TryGetValue(id,out name)?name:R27ForgeCatalog.Creator(id);}"),
    ("World/R23PlayableMap.cs", b"BeginForge(json);",
     b"            geometryRoot.SetActive(false);",
     b"            geometryRoot.SetActive(false);BeginForge(json);"),
    ("World/R23PlayableMap.cs", b"LoadForgeSidecars()",
     b"Begin(System.Text.Encoding.UTF8.GetString(manifestData)); }",
     b"Begin(System.Text.Encoding.UTF8.GetString(manifestData)); }\n            catch (Exception e) { Fail(e); yield break; }\n            if(forgeBlock!=null){yield return LoadForgeSidecars();if(!IsLoading)yield break;}\n            try{}"),
    ("World/R23PlayableMap.cs", b"VerifyForgeGeometry(",
     b"if(solidVolumes!=null)solidVolumes.VerifyGeometry(geometryReader.BaseStream);",
     b"if(solidVolumes!=null)solidVolumes.VerifyGeometry(geometryReader.BaseStream);VerifyForgeGeometry(geometryReader.BaseStream);"),
    ("World/R23PlayableMap.cs", b"CompleteForge();",
     b"            SetEnvironmentBakeVisible(presentationEnabled);",
     b"            CompleteForge();SetEnvironmentBakeVisible(presentationEnabled);"),
    ("World/R23PlayableMap.cs", b"SetForgeVisible(visible&&IsLoaded);",
     b"SetEnvironmentBakeVisible(visible&&IsLoaded);}",
     b"SetForgeVisible(visible&&IsLoaded);SetEnvironmentBakeVisible(visible&&IsLoaded);}"),
    ("World/R23PlayableMap.cs", b"ReleaseForge();",
     b"            DisposeEnvironmentBake();",
     b"            DisposeEnvironmentBake();ReleaseForge();"),
    ("World/R26PlayableMap.ChunkBudget.cs", b"ForgeChunkSliceFinished(chunk)",
     b"            return manifest.version!=1||manifest.chunks<256||++chunksInSlice>=8||",
     b"            if(forgeBlock!=null)return ForgeChunkSliceFinished(chunk);\n"
     b"            return manifest.version!=1||manifest.chunks<256||++chunksInSlice>=8||"),
    ("UI/R23VrUI.cs", b"R27ForgeCatalog.Thumbnail(option.Id)",
     b"string.IsNullOrEmpty(resource)?null:Resources.Load<Texture2D>(resource);",
     b"string.IsNullOrEmpty(resource)?" + FORGE + b".Thumbnail(option.Id):Resources.Load<Texture2D>(resource);"),
    ("UI/R23VrUI.cs", b'string key="map:"+(resource??option.Id);',
     b'Material material;string key="map:"+resource;',
     b'Material material;string key="map:"+(resource??option.Id);'),
    ("World/R26PlayableMap.EnvironmentBake.cs", b"TryForgeReflectionProbe(out forged)",
     b"            if (MapId == R23MapCatalog.CyberBirdId)\n            {\n                // Place above street-level neon signage",
     b"            Vector3 forged;if(TryForgeReflectionProbe(out forged))return forged;\n"
     b"            if (MapId == R23MapCatalog.CyberBirdId)\n            {\n                // Place above street-level neon signage"),
    ("World/Loot/R23WorldLoot.cs", b"row=ForgeRow(currentMap);",
     b"if(row==null)row=MagnumFallbackRow(currentMap);",
     b"if(row==null)row=MagnumFallbackRow(currentMap);if(row==null)row=ForgeRow(currentMap);"),
    ("JumpPads/R23JumpPads.cs", b"R27ForgeCatalog.TryPads(",
     b'            Failure="No source jump-pad data for "+mapId;return false;',
     b"            R23SourcePad[] forged;if(" + FORGE + b".TryPads(mapId,mapRoot,out forged)){authoredPads=forged;contacts=new R23PadContacts(authoredPads);PadCount=authoredPads.Length;foreach(var pad in forged)if(pad.Tilted)TiltedCount++;Ready=true;return true;}\n"
     b'            Failure="No source jump-pad data for "+mapId;return false;'),
    ("JumpPads/R23HealthStations.cs", b"R27ForgeCatalog.TryStations(",
     b'            Failure="No original archive health semantics for "+MapId;return false;',
     b"            R23SourceHealthStation[] forged;if(" + FORGE + b".TryStations(MapId,mapRoot,out forged)){authored=forged;recharge=new R23HealthStationRecharge(forged.Length);visuals=new R23HealthStationVisuals(transform,actorRoot,forged);visuals.SetSfxVolume(sfxVolume);Ready=true;return true;}\n"
     b'            Failure="No original archive health semantics for "+MapId;return false;'),
    ("TeamLaunch/R24LaunchMapCatalog.cs", b"R27ForgeCatalog.TryLaunchRow(",
     b"row=null;return mapId!=null&&rows.TryGetValue(mapId,out row);}",
     b"row=null;return mapId!=null&&(rows.TryGetValue(mapId,out row)||" + FORGE + b".TryLaunchRow(mapId,out row));}"),
    ("TeamLaunch/R26MapPodPolicy.cs", b"R27ForgeCatalog.TryPods(",
     b"            if(String.IsNullOrEmpty(mapId))return false;",
     b"            if(String.IsNullOrEmpty(mapId))return false;bool forged;if(" + FORGE + b".TryPods(mapId,out forged))return forged;"),
    ("Networking/R24LanSession.Spawns.cs", b"ForgeSites(map)",
     b"                }else if(!archive){",
     b"                }else if(!archive){var forged=ForgeSites(map);if(forged!=null)return forged;"),
    ("Match/R24PlayableMatchRules.cs", b's.StartsWith("forge:",StringComparison.Ordinal)',
     b'(s=="community_local"||s.StartsWith("archive:",StringComparison.Ordinal))',
     b'(s=="community_local"||s.StartsWith("archive:",StringComparison.Ordinal)||s.StartsWith("forge:",StringComparison.Ordinal))'),
    ("R23PlayableLoop.SourceArchiveEntry.cs", b"TryForgeRoundStart(respawn,out world)",
     b"            if(R24ArchiveRoundPolicy.FiveLevels(Map.MapId)&&(round<1||round>5))return false;",
     b"            if(" + FORGE + b".IsForge(Map.MapId))return TryForgeRoundStart(respawn,out world);\n"
     b"            if(R24ArchiveRoundPolicy.FiveLevels(Map.MapId)&&(round<1||round>5))return false;"),
]


def eol_after(data, at):
    end = data.find(b"\n", at)
    return b"\r\n" if end > 0 and data[end - 1:end] == b"\r" else b"\n"


def main():
    check = "--check" in sys.argv
    missing = 0
    for name, marker, anchor, replacement in HOOKS:
        path = ROOT + name
        with open(path, "rb") as f:
            data = f.read()
        if marker in data:
            print("present  %-40s %s" % (name, marker.decode()))
            continue
        missing += 1
        if check:
            print("MISSING  %-40s %s" % (name, marker.decode()))
            continue
        if data.count(anchor) != 1:
            print("ANCHOR x%d  %-36s %s" % (data.count(anchor), name, anchor.decode()[:70]))
            return 2
        at = data.index(anchor)
        eol = eol_after(data, at)
        if name == "World/R23PlayableMap.cs" and marker == b"LoadForgeSidecars()":
            # The anchor line is followed by its own catch line; insert the hook line after that catch.
            catch = b"            catch (Exception e) { Fail(e); yield break; }"
            line_end = data.index(b"\n", at) + 1
            if not data[line_end:].startswith(catch):
                print("ANCHOR  catch line not found after manifest read in " + name)
                return 2
            after = data.index(b"\n", line_end) + 1
            hook = b"            if(forgeBlock!=null){yield return LoadForgeSidecars();if(!IsLoading)yield break;}" + eol
            data = data[:after] + hook + data[after:]
        else:
            data = data[:at] + replacement.replace(b"\n", eol) + data[at + len(anchor):]
        with open(path, "wb") as f:
            f.write(data)
        print("applied  %-40s %s" % (name, marker.decode()))
    return 1 if check and missing else 0


if __name__ == "__main__":
    sys.exit(main())
