#!/usr/bin/env python3
"""Validate, seal and install a FORGE map folder (see FORMAT.md). Standard library only.

    forge_install.py <built folder> [--slug SLUG] [--no-validate]
    forge_install.py --remove <slug>
    forge_install.py --list
    forge_install.py --check <folder>          validate only, exit 1 on errors

Importable: validate(folder) -> (errors, warnings); seal(folder) -> manifest sha256;
install(folder, slug=None) -> installed path; remove(slug); installed().
"""
import fcntl
import hashlib
import json
import math
import os
import re
import shutil
import struct
import sys

from host_presets import validate_preset

MAPS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "unity", "Assets", "StreamingAssets", "PlayableR23", "Maps"))
INDEX = "forge-index.json"
SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{1,39}$")
MAGIC = 0x52323357
FORBIDDEN = ("environmentFile", "cyberEnvironmentFile", "towerFixturesFile", "architectureFile", "solidVolumesFile",
             "sourceCutsFile", "additionalFixturesFile", "destructibles", "chunkPanelIds", "chunkClearGlass",
             "chunkBallisticExclusionFlags")
TEXTURE_SLOTS = ("color", "normal", "roughnessMap", "metallicMap", "occlusionMap", "emissionMap")


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def _load(path):
    with open(path, "rb") as f:
        return json.loads(f.read().decode("utf-8"))


def _vec(value, n):
    return isinstance(value, list) and len(value) == n and all(_number(x) for x in value)


def _number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _safe_name(name):
    return bool(name) and ".." not in name and ":" not in name and not name.startswith(("/", "\\"))


def validate(folder):
    """Returns (errors, warnings). Errors would make the game refuse or misload the map."""
    errors, warnings = [], []
    E, W = errors.append, warnings.append
    for name in ("map.json", "geometry.bytes", "environment.json", "gameplay.json"):
        if not os.path.isfile(os.path.join(folder, name)):
            E("missing " + name)
    if errors:
        return errors, warnings
    try:
        m = _load(os.path.join(folder, "map.json"))
        env = _load(os.path.join(folder, "environment.json"))
        game = _load(os.path.join(folder, "gameplay.json"))
    except ValueError as error:
        return ["invalid JSON: %s" % error], warnings

    # ---- map.json
    map_id = m.get("mapId", "")
    slug = map_id[6:] if isinstance(map_id, str) and map_id.startswith("forge:") else ""
    if m.get("version") != 2:
        E("map.json version must be 2")
    if not SLUG.match(slug):
        E("mapId must be forge:<slug> with slug [a-z0-9][a-z0-9-]{1,39}; got %r" % (map_id,))
    if not m.get("title"):
        E("title required")
    elif len(m["title"]) > 28:
        W("title longer than 28 characters may not fit the picker card")
    for key in ("spawn", "boundsMin", "boundsMax"):
        if not _vec(m.get(key), 3):
            E("%s must be [x,y,z]" % key)
    for key in FORBIDDEN:
        if m.get(key):
            E("map.json must not set %s" % key)
    forge = m.get("forge")
    if not isinstance(forge, dict) or forge.get("format") != 1:
        E('map.json needs "forge": {"format": 1, ...}')
    elif forge.get("slug") not in (None, "", slug):
        E("forge.slug does not match mapId")
    materials = m.get("materials")
    if not isinstance(materials, list) or not materials:
        E("materials required")
        materials = []
    names = set()
    for i, row in enumerate(materials):
        name = row.get("name") if isinstance(row, dict) else None
        if not name:
            E("material %d has no name" % i)
            continue
        if name in names:
            W("duplicate material name %s" % name)
        names.add(name)
        if row.get("profile", "standard") not in ("standard", "cyberWeathered"):
            E("material %s: profile %r is not usable on forge maps" % (name, row.get("profile")))
        if "roughness" not in row:
            W("material %s: roughness missing (0 = mirror)" % name)
        if row.get("uvTriplanar") and not row.get("uvWorldTriplanar"):
            (E if row.get("normal") else W)("material %s: uvTriplanar needs uvWorldTriplanar too" % name)
        for key in ("tint", "emissionColor"):
            if key in row and not _vec(row[key], 4):
                E("material %s: %s must be [r,g,b,a]" % (name, key))
        for key in ("uvScale", "uvOffset"):
            if key in row and not _vec(row[key], 3):
                E("material %s: %s must have 3 numbers" % (name, key))
        for slot in TEXTURE_SLOTS:
            tex = row.get(slot)
            if not tex:
                continue
            if not _safe_name(tex):
                E("material %s: bad texture path %r" % (name, tex))
            elif not os.path.isfile(os.path.join(folder, tex)):
                E("material %s: texture %s not found" % (name, tex))
            elif not tex.lower().endswith((".png", ".jpg", ".jpeg")):
                E("material %s: texture %s must be PNG or JPG" % (name, tex))
    chunks = m.get("chunks")
    if not isinstance(chunks, int) or chunks < 1 or chunks > 4096:
        E("chunks must be 1..4096")
        chunks = 0
    for key, required in (("chunkSourceLayers", True), ("chunkBackfaceCollision", True),
                          ("chunkCastShadows", False), ("chunkVisibilityRanges", False)):
        value = m.get(key)
        if value is None:
            if required:
                E("%s required (one entry per chunk)" % key)
        elif not isinstance(value, list) or len(value) != chunks:
            E("%s must have exactly %d entries" % (key, chunks))
    boxes = m.get("boxes") or []
    if len(boxes) > 2048:
        E("more than 2048 boxes")
    for i, box in enumerate(boxes):
        if not _vec(box.get("center"), 3) or not _vec(box.get("size"), 3) or min(box["size"]) <= 0:
            E("box %d: center/size invalid" % i)
        rotation = box.get("rotation")
        if rotation is not None and (not _vec(rotation, 4) or abs(sum(x * x for x in rotation) - 1) > 1e-3):
            E("box %d: rotation must be a unit quaternion [x,y,z,w]" % i)

    # ---- geometry.bytes
    stats = {"chunks": 0, "triangles": 0, "visibleTriangles": 0, "collisionTriangles": 0, "vertices": 0,
             "visibleChunks": 0, "collisionChunks": 0}
    path = os.path.join(folder, "geometry.bytes")
    size = os.path.getsize(path)
    lo = [math.inf] * 3
    hi = [-math.inf] * 3
    with open(path, "rb") as f:
        head = f.read(8)
        if len(head) < 8:
            E("geometry.bytes truncated")
        else:
            magic, count = struct.unpack("<ii", head)
            if magic != MAGIC:
                E("geometry magic is not 0x52323357")
            elif count != chunks:
                E("geometry has %d chunks, map.json says %d" % (count, chunks))
            else:
                collision = 0
                for index in range(count):
                    row = f.read(20)
                    if len(row) < 20:
                        E("geometry truncated at chunk %d" % index)
                        break
                    material, flags, visible, nv, ni = struct.unpack("<5i", row)
                    if material < 0 or material >= len(materials):
                        E("chunk %d: material index %d out of range" % (index, material))
                    if flags not in (0, 1, 3):
                        E("chunk %d: collisionFlags %d (use 0, 1 or 3)" % (index, flags))
                    if nv < 1 or nv > 200000 or ni < 3 or ni > 3000000 or ni % 3:
                        E("chunk %d: nv=%d ni=%d out of range" % (index, nv, ni))
                        break
                    if flags == 3 and nv > 255:
                        E("chunk %d: convex chunk has %d vertices (max 255)" % (index, nv))
                    vertex = f.read(nv * 72)
                    indices = f.read(ni * 4)
                    if len(vertex) < nv * 72 or len(indices) < ni * 4:
                        E("geometry truncated in chunk %d" % index)
                        break
                    values = struct.unpack("<%df" % (nv * 18), vertex)
                    if not all(math.isfinite(v) for v in values):
                        E("chunk %d: non-finite vertex data" % index)
                    for axis in range(3):
                        column = values[axis::18]
                        lo[axis] = min(lo[axis], min(column))
                        hi[axis] = max(hi[axis], max(column))
                    idx = struct.unpack("<%di" % ni, indices)
                    if min(idx) < 0 or max(idx) >= nv:
                        E("chunk %d: index out of range" % index)
                    stats["chunks"] += 1
                    stats["vertices"] += nv
                    stats["triangles"] += ni // 3
                    if visible:
                        stats["visibleTriangles"] += ni // 3
                        stats["visibleChunks"] += 1
                    if flags:
                        stats["collisionTriangles"] += ni // 3
                        stats["collisionChunks"] += 1
                        collision += 1
                        if flags == 1 and ni // 3 > 20000:
                            W("chunk %d: %d collision triangles in one mesh (slow to cook; split or simplify)"
                              % (index, ni // 3))
                    layers = m.get("chunkSourceLayers")
                    if flags and isinstance(layers, list) and index < len(layers) and layers[index] not in (1, 4, 8, 16):
                        W("chunk %d: colliding chunk with chunkSourceLayers %r (use 1)" % (index, layers[index]))
                if f.tell() != size and not errors:
                    E("trailing bytes after the last chunk")
                if collision == 0 and not boxes:
                    E("map has no collision (no colliding chunk and no boxes)")
    if stats["chunks"] and _vec(m.get("boundsMin"), 3) and _vec(m.get("boundsMax"), 3):
        for axis, label in enumerate("xyz"):
            if lo[axis] < m["boundsMin"][axis] - 0.5 or hi[axis] > m["boundsMax"][axis] + 0.5:
                W("geometry %s range %.1f..%.1f exceeds boundsMin/boundsMax %.1f..%.1f"
                  % (label, lo[axis], hi[axis], m["boundsMin"][axis], m["boundsMax"][axis]))
    if stats["visibleTriangles"] > 1200000:
        W("%d visible triangles (Quest guide: <= 1.2 M)" % stats["visibleTriangles"])
    if stats["collisionTriangles"] > 300000:
        W("%d collision triangles (guide: <= 300k)" % stats["collisionTriangles"])

    # ---- environment.json
    if env.get("version") != 1:
        E("environment.json version must be 1")
    sky = env.get("sky") or {}
    mode = sky.get("mode", "gradient")
    if mode == "gradient":
        for key in ("zenith", "horizon", "nadir"):
            if not _vec(sky.get(key), 3):
                E("environment sky.%s must be [r,g,b]" % key)
    elif mode == "panorama":
        if not _safe_name(sky.get("panorama", "")) or not os.path.isfile(os.path.join(folder, sky["panorama"])):
            E("environment sky.panorama file missing")
    else:
        E("environment sky.mode must be gradient or panorama")
    sun = env.get("sun")
    if not isinstance(sun, dict) or not isinstance(sun.get("elevation"), (int, float)) \
            or not isinstance(sun.get("azimuth"), (int, float)):
        E("environment sun.azimuth and sun.elevation required")
    elif not 1 <= sun["elevation"] <= 90:
        E("environment sun.elevation must be 1..90")
    ambient = env.get("ambient")
    if not isinstance(ambient, dict):
        E("environment ambient required")
    elif ambient.get("mode", "trilight") == "trilight":
        for key in ("sky", "equator", "ground"):
            if not _vec(ambient.get(key), 3):
                E("environment ambient.%s must be [r,g,b]" % key)
    elif not _vec(ambient.get("color"), 3):
        E("environment ambient.color must be [r,g,b]")
    lights = env.get("lights") or []
    if len(lights) > 512:
        E("more than 512 lights")
    for i, light in enumerate(lights):
        if light.get("type", "point") not in ("point", "spot") or not _vec(light.get("position"), 3) \
                or not _vec(light.get("color"), 3):
            E("environment light %d invalid" % i)

    # ---- gameplay.json
    if game.get("version") != 1:
        E("gameplay.json version must be 1")
    if "hostPreset" in game:
        try:
            validate_preset(game["hostPreset"])
        except ValueError as error:
            E(str(error))
    bounds = game.get("bounds") or {}
    ok_bounds = _vec(bounds.get("min"), 2) and _vec(bounds.get("max"), 2) \
        and bounds["max"][0] - bounds["min"][0] >= 8 and bounds["max"][1] - bounds["min"][1] >= 8
    if not ok_bounds:
        E("gameplay bounds.min/max must be [x,z] rectangles at least 8 m wide")

    def inside(p):
        return not ok_bounds or (bounds["min"][0] <= p[0] <= bounds["max"][0] and bounds["min"][1] <= p[2] <= bounds["max"][1])

    def point(row, what):
        if not isinstance(row, dict) or not _vec(row.get("position"), 3):
            E("%s: position must be [x,y,z]" % what)
            return None
        return row["position"]

    point(game.get("warmup"), "gameplay warmup")
    spawns = game.get("spawns") or {}
    ffa = spawns.get("ffa") or []
    if len(ffa) < 8:
        E("gameplay spawns.ffa needs at least 8 points (has %d)" % len(ffa))
    for i, row in enumerate(ffa):
        p = point(row, "ffa spawn %d" % i)
        if p and not inside(p):
            E("ffa spawn %d is outside gameplay bounds" % i)
    teams = spawns.get("teams") or []
    if teams and not 2 <= len(teams) <= 8:
        E("gameplay spawns.teams needs 2..8 teams")
    seen = set()
    for row in teams:
        team = row.get("team")
        if not isinstance(team, int) or team < 1 or team > 8 or team in seen:
            E("gameplay team rows need unique team numbers 1..8")
        seen.add(team)
        points = row.get("points") or []
        if len(points) < 4:
            E("team %r needs at least 4 spawn points" % (team,))
        for i, entry in enumerate(points):
            p = point(entry, "team %r spawn %d" % (team, i))
            if p and not inside(p):
                E("team %r spawn %d is outside gameplay bounds" % (team, i))
    launch = game.get("teamLaunch")
    if not isinstance(launch, dict) or not isinstance(launch.get("pods"), bool):
        E("gameplay teamLaunch.pods (true/false) required")
    zone = game.get("zone")
    if zone is not None and not (_vec(zone.get("min"), 2) and _vec(zone.get("max"), 2)):
        E("gameplay zone.min/max must be [x,z]")
    caches = (game.get("loot") or {}).get("caches") or []
    if len(caches) < 6:
        E("gameplay loot.caches needs at least 6 sites (has %d)" % len(caches))
    if len(caches) > 400:
        W("%d loot caches (guide: <= 400)" % len(caches))
    for i, row in enumerate(caches):
        point(row, "loot cache %d" % i)
    stations = game.get("healthStations") or []
    if len(stations) > 128:
        E("more than 128 health stations")
    for i, row in enumerate(stations):
        point(row, "health station %d" % i)
        if not isinstance(row.get("radius", 1.1), (int, float)) or row.get("radius", 1.1) <= 0:
            E("health station %d: radius must be > 0" % i)
    pads = game.get("jumpPads") or []
    if len(pads) > 256:
        E("more than 256 jump pads")
    for i, row in enumerate(pads):
        point(row, "jump pad %d" % i)
        normal = row.get("normal", [0, 1, 0])
        if not _vec(normal, 3) or math.sqrt(sum(x * x for x in normal)) < 0.5:
            E("jump pad %d: normal must be a direction" % i)
        if not 0 < row.get("speed", 0) <= 1000 or not 0 < row.get("radius", 0) <= 100:
            E("jump pad %d: speed (0..1000] and radius (0..100] required" % i)
    boards = game.get("scoreboards", [])
    if not isinstance(boards, list) or len(boards) > 3:
        E("gameplay scoreboards must be an array of up to 3 faces")
    else:
        for i, board in enumerate(boards):
            if not (isinstance(board, dict) and _vec(board.get("center"), 3)
                    and _number(board.get("yaw", 0))
                    and all(_number(board.get(k)) and board[k] > 0 for k in ("width", "height"))):
                E("scoreboard %d needs finite center [x,y,z], yaw, and positive width and height" % i)
    validate.stats = stats
    return errors, warnings


validate.stats = {}


def seal(folder):
    """Writes the content hashes into map.json (in place) and returns the sha256 of the sealed map.json."""
    path = os.path.join(folder, "map.json")
    manifest = _load(path)
    geometry = sha256_file(os.path.join(folder, "geometry.bytes"))
    forge = manifest.setdefault("forge", {})
    forge["format"] = 1
    forge["slug"] = manifest["mapId"][6:]
    forge.setdefault("creator", "")
    forge["geometrySha256"] = geometry
    forge["environmentSha256"] = sha256_file(os.path.join(folder, "environment.json"))
    forge["gameplaySha256"] = sha256_file(os.path.join(folder, "gameplay.json"))
    manifest["sourceSha256"] = geometry
    data = json.dumps(manifest, separators=(",", ":")).encode("utf-8")
    with open(path + ".tmp", "wb") as f:
        f.write(data)
    os.replace(path + ".tmp", path)
    return hashlib.sha256(data).hexdigest()


class _IndexLock(object):
    def __enter__(self):
        os.makedirs(MAPS_ROOT, exist_ok=True)
        # The lock lives beside the tools, not in StreamingAssets (everything in there ships with the game).
        self.handle = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".forge-index.lock"), "w")
        fcntl.flock(self.handle, fcntl.LOCK_EX)
        return self

    def __exit__(self, *unused):
        fcntl.flock(self.handle, fcntl.LOCK_UN)
        self.handle.close()


def _read_index():
    path = os.path.join(MAPS_ROOT, INDEX)
    if not os.path.isfile(path):
        return {"version": 1, "insertAt": 4, "maps": []}
    index = _load(path)
    index.setdefault("version", 1)
    index.setdefault("insertAt", 4)      # picker position of the forge block; 0 is reserved for the default map
    index.setdefault("maps", [])
    return index


def _write_index(index):
    path = os.path.join(MAPS_ROOT, INDEX)
    with open(path + ".tmp", "w") as f:
        json.dump(index, f, indent=1)
        f.write("\n")
    os.replace(path + ".tmp", path)


def installed():
    return _read_index()["maps"]


def install(folder, slug=None, check=True):
    """Validates, copies to Maps/forge-<slug>/, seals the copy and updates forge-index.json."""
    folder = os.path.abspath(folder)
    manifest = _load(os.path.join(folder, "map.json"))
    map_id = manifest.get("mapId", "")
    slug = slug or map_id[6:]
    if map_id != "forge:" + slug or not SLUG.match(slug):
        raise ValueError("mapId %r does not match slug %r" % (map_id, slug))
    if check:
        errors, warnings = validate(folder)
        for line in warnings:
            sys.stderr.write("warning: %s\n" % line)
        if errors:
            raise ValueError("map is not valid:\n  " + "\n  ".join(errors))
    target = os.path.join(MAPS_ROOT, "forge-" + slug)
    with _IndexLock():
        if os.path.abspath(target) != folder:
            staging = target + ".installing"
            if os.path.isdir(staging):
                shutil.rmtree(staging)
            shutil.copytree(folder, staging, ignore=shutil.ignore_patterns("*.py", "*.pyc", "__pycache__", "*.tmp", "*.meta", "shots.json"))
            # The picker thumbnail made by capture.sh survives a re-install unless the build brings its own.
            kept = os.path.join(target, "preview.jpg")
            if os.path.isfile(kept) and not os.path.isfile(os.path.join(staging, "preview.jpg")):
                shutil.copy2(kept, os.path.join(staging, "preview.jpg"))
            if os.path.isdir(target):
                shutil.rmtree(target)
            os.replace(staging, target)
        digest = seal(target)
        sealed = _load(os.path.join(target, "map.json"))
        index = _read_index()
        previous = [entry for entry in index["maps"] if entry.get("id") == map_id]
        row = {"id": map_id, "title": sealed.get("title", slug).upper(),
               "creator": (sealed.get("forge") or {}).get("creator", ""),
               "folder": "Maps/forge-" + slug, "manifestSha256": digest}
        # A re-install keeps the map's position in the picker.
        if previous:
            index["maps"] = [row if entry.get("id") == map_id else entry for entry in index["maps"]]
        else:
            index["maps"] = index["maps"] + [row]
        _write_index(index)
    return target


def remove(slug):
    with _IndexLock():
        index = _read_index()
        index["maps"] = [entry for entry in index["maps"] if entry.get("id") != "forge:" + slug]
        _write_index(index)
        target = os.path.join(MAPS_ROOT, "forge-" + slug)
        if os.path.isdir(target):
            shutil.rmtree(target)
        if os.path.isfile(target + ".meta"):
            os.remove(target + ".meta")


def main(argv):
    if len(argv) >= 1 and argv[0] == "--list":
        for row in installed():
            print("%-28s %-28s by %-14s %s" % (row["id"], row["title"], row.get("creator", ""), row["folder"]))
        return 0
    if len(argv) == 2 and argv[0] == "--remove":
        remove(argv[1])
        print("removed forge:" + argv[1])
        return 0
    if len(argv) == 2 and argv[0] == "--check":
        errors, warnings = validate(argv[1])
        for line in warnings:
            print("warning: " + line)
        for line in errors:
            print("ERROR: " + line)
        print(json.dumps(validate.stats))
        return 1 if errors else 0
    if not argv or argv[0].startswith("-"):
        sys.stderr.write(__doc__)
        return 2
    slug = None
    check = "--no-validate" not in argv
    if "--slug" in argv:
        slug = argv[argv.index("--slug") + 1]
    try:
        target = install(argv[0], slug, check)
    except ValueError as error:
        sys.stderr.write("forge_install: %s\n" % error)
        return 1
    print("installed %s  (%s)" % (target, json.dumps(validate.stats)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
