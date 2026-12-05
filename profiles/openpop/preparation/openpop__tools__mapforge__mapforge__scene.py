"""Scene: collects meshes + materials + gameplay markers + environment, writes a FORGE map folder.

    import mapforge as mf
    s = mf.Scene("my-map", title="My Map", creator="claude")
    s.add(mf.box(10, 1, 10), mf.mat.concrete(), collide="box")
    s.spawn((0, 1.05, 0), yaw=90)
    ...
    s.build()      # -> ~/ashfall/campaign/mapforge/maps/<slug>/build/forge-<slug>/
    s.install()    # -> StreamingAssets/PlayableR23/Maps/forge-<slug>/ + forge-index.json (sealed)
"""
import json
import math
import os
import re
import shutil
import struct
import sys
import time
import warnings

import numpy as np

from .mesh import Mesh, F, rot_euler, translate, quat_from_matrix
from . import materials as M
from .env import Environment, preset

MAPS_HOME = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "campaign", "mapforge", "maps"))
KIT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAYERS = {"world": 1, "bullets": 8, "player": 4, "feet": 16}
IMPACT_CLASSES = ("metal", "wood", "glass", "soil", "dirt", "grass", "concrete", "stone")


def _impact_class(name):
    n = name.lower()
    for k in IMPACT_CLASSES:
        if k in n:
            return k
    return "default"


class _Item(object):
    __slots__ = ("mesh", "mat", "visible", "shadows", "vis_range", "collide", "layer", "two_sided", "collider", "name", "float_ok")


class Group(object):
    """Transform context: everything added through a group is placed by its transform (nestable)."""

    def __init__(self, scene, M4):
        self.scene = scene
        self.M = M4

    def group(self, pos=(0, 0, 0), yaw=0.0, pitch=0.0, roll=0.0, scale=1.0):
        if np.ndim(scale) == 0:
            scale = (scale, scale, scale)
        return Group(self.scene, self.M @ translate(*pos) @ rot_euler(pitch, yaw, roll) @ np.diag(list(scale) + [1.0]))

    def point(self, p):
        """Transform a local point to map space (for markers)."""
        return tuple(float(x) for x in (self.M @ np.array([p[0], p[1], p[2], 1.0]))[:3])

    def yaw(self, local_yaw=0.0):
        f = self.M[:3, :3] @ np.array([math.sin(math.radians(local_yaw)), 0, math.cos(math.radians(local_yaw))])
        return math.degrees(math.atan2(f[0], f[2])) % 360

    def add(self, mesh, mat, **kw):
        m = mesh.copy().transform(self.M)
        if kw.get("collider") is not None:
            kw["collider"] = kw["collider"].copy().transform(self.M)
        return self.scene.add(m, mat, **kw)

    def box_collider(self, center, size, yaw=0.0, **kw):
        R = self.M[:3, :3] @ rot_euler(0, yaw, 0)[:3, :3]
        sc = np.linalg.norm(R, axis=0)
        return self.scene._box_row(self.point(center), np.asarray(size) * sc, R / sc, **kw)

    # markers in group space
    def spawn(self, pos, yaw=0.0, **kw):
        return self.scene.spawn(self.point(pos), self.yaw(yaw), **kw)

    def team_spawn(self, team, pos, yaw=0.0):
        return self.scene.team_spawn(team, self.point(pos), self.yaw(yaw))

    def route(self, start, end, width=1.0):
        """Mark a straight passage between two floor points, with a search width in world metres."""
        a, b = self.point(start), self.point(end)
        if width <= 0 or math.hypot(a[0]-b[0], a[2]-b[2]) < 0.01:
            raise ValueError("route needs distinct horizontal endpoints and positive width")
        self.scene.check_routes.append(dict(start=a, end=b, width=float(width)))

    def loot(self, pos):
        return self.scene.loot(self.point(pos))

    def health_station(self, pos, **kw):
        return self.scene.health_station(self.point(pos), **kw)

    def jump_pad(self, pos, normal=(0, 1, 0), **kw):
        n = self.M[:3, :3] @ np.asarray(normal, np.float64)
        return self.scene.jump_pad(self.point(pos), tuple(n / np.linalg.norm(n)), **kw)

    def light(self, pos, *a, **kw):
        return self.scene.light(self.point(pos), *a, **kw)


class Scene(Group):
    def __init__(self, slug, title=None, creator="mapforge", env="clear_day"):
        if not re.match(r"^[a-z0-9][a-z0-9-]{1,39}$", slug):
            raise ValueError("slug must match [a-z0-9][a-z0-9-]{1,39}")
        self.slug = slug
        self.title = title or slug.replace("-", " ").upper()
        self.creator = creator
        self.env = preset(env) if isinstance(env, str) else (env or Environment())
        self.items = []
        self.boxes = []
        self.mats = []
        self._matidx = {}
        self._alive = []
        self.ffa = []
        self.teams = {}
        self.warmup_pt = None
        self.caches = []
        self.stations = []
        self.pads = []
        self.scoreboards = []
        self.play_bounds = None
        self.zone_rect = None
        self.kill_y = None
        self.pods = False
        self.deployment_top = None
        self.far = None
        self.map_bounds = None
        self.check_routes = []
        self.lod_warnings = []
        self.water_materials = set()
        self.markers_extra = {}
        self._host_preset = None
        self.scene = self
        self.M = np.eye(4)
        self.out_dir = None
        self.stats = {}
        self.pad_mat = None

    def host_preset(self, name, **overrides):
        """Set the editable host defaults applied when this map is picked."""
        from host_presets import validate_preset
        block = {"name": name, "overrides": overrides}
        validate_preset(block)
        self._host_preset = block

    # ------------------------------------------------------------------ geometry
    def material(self, mat):
        """Register a material (done automatically by add). Identical materials (same settings) are shared, so
        calling mf.mat.neon('#33d6ff') in a loop is fine; a different material reusing a name gets a suffix."""
        if mat is None:
            mat = M.invisible()
        key = id(mat)
        if key in self._matidx:
            return self._matidx[key]
        sig = mat.signature()
        for i, other in enumerate(self.mats):
            if other.signature() == sig:
                self._matidx[key] = i
                self._alive.append(mat)   # keep it alive so its id() is never recycled by a new object
                return i
        names = {m.name for m in self.mats}
        if mat.name in names:
            k = 2
            while "%s_%d" % (mat.name, k) in names:
                k += 1
            mat.name = "%s_%d" % (mat.name, k)
        self.mats.append(mat)
        self._matidx[key] = len(self.mats) - 1
        return self._matidx[key]

    def add(self, mesh, mat, collide="mesh", shadows=True, vis_range=0.0, layer="world", two_sided=False,
            collider=None, visible=True, name=None, float_ok=False, hung=False):
        """Add geometry.

        collide: "mesh" (exact triangles, default) | "box" (one oriented box collider per mf.box/slab/beam part,
                 exact and cheapest; other meshes fall back to "mesh") | "bbox" (ONE solid yaw-aligned bounding
                 box around the whole mesh: crates, rocks, solid blocks only) | "convex" (hull of <=255 verts) |
                 None (decor, no collision).
        collider: optional simplified Mesh used for collision instead of the render mesh (implies collide="mesh").
        shadows: cast real-time sun shadows (turn off for ground, small/distant detail).
        vis_range: hide when the camera is farther than this (metres) from the chunk; 0 = always drawn.
        layer: "world" (players+bullets, default) | "player" (invisible wall that blocks players only) |
               "bullets" (blocks bullets only) .
        two_sided: two-sided collision (thin sheets, open meshes you can stand on from either side).
        visible=False: collision only (invisible walls).
        """
        if mesh is None or mesh.nt == 0:
            return None
        it = _Item()
        it.float_ok = bool(float_ok or hung)
        it.mesh = mesh; it.mat = self.material(mat); it.visible = visible; it.shadows = shadows
        it.vis_range = float(vis_range); it.collide = None if collide in (None, False, "none") else collide
        if collider is not None:
            it.collide = "mesh"
        it.layer = LAYERS[layer] if isinstance(layer, str) else int(layer)
        it.two_sided = bool(two_sided); it.collider = collider; it.name = name
        if it.collide == "box" and not mesh.is_boxes:
            if not getattr(self, "_box_note", False):
                print("[mapforge] note: collide='box' on a mesh that is not made of mf.box/slab/beam parts -> using "
                      "exact mesh collision (use collide='bbox' for one solid bounding box)")
                self._box_note = True
            it.collide = "mesh"
        if it.collide in ("box", "bbox"):
            self._mesh_box(mesh, mat, it.layer, name, fit=(it.collide == "bbox"))
            it.collide = None
        self.items.append(it)
        return it

    def _box_row(self, center, size, R, layer="world", name=None):
        q = quat_from_matrix(R)
        lay = LAYERS[layer] if isinstance(layer, str) else int(layer)
        row = {"name": name or "box", "center": [round(float(x), 4) for x in center],
               "size": [round(max(float(x), 0.01), 4) for x in size], "sourceLayer": lay}
        if abs(abs(q[3]) - 1) > 1e-6:
            row["rotation"] = [round(float(x), 6) for x in q]
        self.boxes.append(row)
        return row

    def box_collider(self, center, size, yaw=0.0, layer="world", name="box", rotation=None):
        """Invisible oriented box collider (center, full size, yaw degrees). Cheapest collision there is."""
        R = rot_euler(0, yaw, 0)[:3, :3] if rotation is None else np.asarray(rotation)[:3, :3]
        return self._box_row(center, size, R, layer, name)

    def _mesh_box(self, mesh, mat, layer, name, fit=False):
        """One box collider per box part (exact). fit=True: one yaw-aligned bounding box around everything."""
        nm = name or (mat.name if mat is not None else "box")
        if not fit and mesh.tags and mesh.tags.get("obbs"):
            for c, R, h in mesh.tags["obbs"]:
                if np.linalg.det(R) < 0:
                    R = R.copy(); R[:, 0] = -R[:, 0]
                self._box_row(c, 2 * h, R, layer, nm)
            return
        # yaw-aligned min-area rectangle in XZ + vertical extent
        P = mesh.P.astype(np.float64)
        best = None
        for ang in np.radians(np.arange(0, 90, 1.0)):
            c, s = math.cos(ang), math.sin(ang)
            u = P[:, 0] * c - P[:, 2] * s; v = P[:, 0] * s + P[:, 2] * c
            area = (u.max() - u.min()) * (v.max() - v.min())
            if best is None or area < best[0]:
                best = (area, ang, u.min(), u.max(), v.min(), v.max())
        _, ang, u0, u1, v0, v1 = best
        c, s = math.cos(ang), math.sin(ang)
        uc, vc = (u0 + u1) / 2, (v0 + v1) / 2
        cx = uc * c + vc * s; cz = -uc * s + vc * c
        y0, y1 = P[:, 1].min(), P[:, 1].max()
        R = rot_euler(0, math.degrees(ang), 0)[:3, :3]
        return self._box_row((cx, (y0 + y1) / 2, cz), (u1 - u0, y1 - y0, v1 - v0), R, layer, nm)

    def instances(self, mesh, mat, placements, **kw):
        """Add copies of mesh. placements: iterable of dicts for Mesh.place (pos, yaw, pitch, roll, scale) or 4x4
        matrices. Copies are merged into chunks (no runtime instancing) - keep the source mesh light."""
        parts = []
        for p in placements:
            if isinstance(p, dict):
                parts.append(mesh.copy().place(**p))
            else:
                parts.append(mesh.copy().transform(np.asarray(p)))
        if kw.get("collide") in ("box", "bbox"):
            from .mesh import concat as _c
            kind = kw["collide"]
            for m in parts:
                if kind == "bbox" or m.is_boxes:
                    self._mesh_box(m, mat, LAYERS.get(kw.get("layer", "world"), 1), kw.get("name"), fit=(kind == "bbox"))
            kw = dict(kw, collide=None if (kind == "bbox" or parts[0].is_boxes) else "mesh")
            return self.add(_c(parts), mat, **kw)
        from .mesh import concat
        big = concat(parts)
        return self.add(big, mat, **kw)

    def add_terrain(self, terrain, ground, cliff=None, cliff_deg=40.0, collision_lod=2, lod=1, shadows=False,
                    skirt=True, ao=True, colors=None, inner=None, outer_lod=4):
        """Terrain render chunks (+ optional cliff material on steep faces) and a lighter collision mesh.

        inner=(x0, z0, x1, z1): mesh only this area at `lod`, the rest at `outer_lod` (crack-free) - use it for big
        terrains (play area fine, backdrop mountains coarse). Default: inner = the gameplay bounds if they are set
        and the terrain is larger than 250 m.
        """
        if inner is None and self.play_bounds is not None and max(terrain.sx, terrain.sz) > 250:
            b = self.play_bounds
            inner = (b[0] - 10, b[1] - 10, b[2] + 10, b[3] + 10)
        if inner is None and self.play_bounds is None and max(terrain.sx, terrain.sz) > 250 and outer_lod > lod:
            self.lod_warnings.append([float(terrain.cx), float(terrain.height_at(terrain.cx, terrain.cz)), float(terrain.cz)])
            warnings.warn("outer_lod inactive: call bounds() before add_terrain(), or pass inner=", stacklevel=2)
        if cliff is not None:
            g, c = terrain.meshes(cliff_deg, lod=lod, ao=ao, colors=colors, inner=inner, outer_lod=outer_lod)
            self.add(g, ground, collide=None, shadows=shadows)
            self.add(c, cliff, collide=None, shadows=True)
        else:
            self.add(terrain.mesh(lod, ao, colors, inner=inner, outer_lod=outer_lod), ground, collide=None, shadows=shadows)
        col = terrain.mesh(collision_lod, ao=False, inner=inner, outer_lod=max(outer_lod, collision_lod * 2))
        self.add(col, ground, collide="mesh", visible=False)
        if skirt:
            self.add(terrain.skirt(lod=max(lod, 2)), cliff or ground, collide=None, shadows=False)

    # ------------------------------------------------------------------ gameplay
    def spawn(self, pos, yaw=0.0, team=None):
        """FFA spawn (feet position, a few cm above the floor). team=n also adds it to team n."""
        p = {"position": [round(float(x), 3) for x in pos], "yaw": round(float(yaw), 1)}
        self.ffa.append(p)
        if team is not None:
            self.team_spawn(team, pos, yaw)
        return p

    def team_spawn(self, team, pos, yaw=0.0):
        p = {"position": [round(float(x), 3) for x in pos], "yaw": round(float(yaw), 1)}
        self.teams.setdefault(int(team), []).append(p)
        return p

    def warmup(self, pos, yaw=0.0):
        """Warm-up/lobby anchor: needs >= 8x8 m level floor, 2.2 m headroom."""
        self.warmup_pt = {"position": [round(float(x), 3) for x in pos], "yaw": round(float(yaw), 1)}

    def loot(self, pos):
        """Loot cache site (6 items in a 1 m ring): level floor, 2.5 m clear."""
        p = {"position": [round(float(x), 3) for x in pos]}
        self.caches.append(p)
        return p

    def scoreboard(self, center, yaw, width, *, height=None, mat=None, trim="#79d7fa"):
        """Add a live score face with a solid backing and emissive frame trim."""
        from .prims import box

        center = [float(x) for x in center]
        yaw, width = float(yaw), float(width)
        height = width * 0.5 if height is None else float(height)
        if len(center) != 3 or not all(math.isfinite(x) for x in [*center, yaw, width, height]):
            raise ValueError("scoreboard needs a finite center, yaw, width and height")
        if width <= 0 or height <= 0 or len(self.scoreboards) >= 3:
            raise ValueError("scoreboards need positive dimensions and are limited to three per map")

        frame = self.group(center, yaw=yaw)
        mat = mat or M.flat("#303a43", roughness=0.48, metallic=0.35, name="scoreboard_frame")
        glow = self._glow("scoreboard_trim_" + trim.lstrip("#"), trim, 1.15) if isinstance(trim, str) else trim
        rim = min(width, height) * 0.085
        outer_width, outer_height = width + 2 * rim, height + 2 * rim
        backing_width, backing_height = outer_width - 0.24 * rim, outer_height - 0.24 * rim
        frame.add(box(backing_width, backing_height, 3 * rim).move(0, -backing_height / 2, -1.6 * rim),
                  mat, collide="box", shadows=False)
        for side in (-1, 1):
            frame.add(box(outer_width, rim, rim).move(0, side * (height + rim) / 2 - rim / 2, 0),
                      mat, collide=None, shadows=False)
            frame.add(box(rim, height, rim).move(side * (width + rim) / 2, -height / 2, 0),
                      mat, collide=None, shadows=False)
            frame.add(box(width * 0.92, rim * 0.22, rim * 0.15)
                      .move(0, side * (height + rim) / 2 - rim * 0.11, rim * 0.52),
                      glow, collide=None, shadows=False)
        board = {"center": center, "yaw": yaw, "width": width, "height": height}
        self.scoreboards.append(board)
        return board

    def health_station(self, pos, normal=(0, 1, 0), radius=1.1, model=True, mat=None):
        """Heal pad. model=True adds a glowing base disc (the game only draws a floating ring)."""
        self.stations.append({"position": [round(float(x), 3) for x in pos], "normal": [float(x) for x in normal],
                              "radius": float(radius)})
        if model:
            from .prims import cylinder
            base = mat or self._pad_metal()
            glow = self._glow("pad_station_glow", "#3dffa0", 1.6)
            self.add(cylinder(radius + 0.3, 0.12, 24).move(pos[0], pos[1] - 0.1, pos[2]), base, collide="mesh", shadows=False)
            self.add(cylinder(radius, 0.03, 24).move(pos[0], pos[1] + 0.02, pos[2]), glow, collide=None, shadows=False)

    def jump_pad(self, pos, normal=(0, 1, 0), speed=22.0, radius=1.5, model=True, mat=None):
        """Launch pad: touching it throws the player along `normal` at `speed` m/s (20 ~ 20 m apex, 30 ~ 46 m)."""
        n = np.asarray(normal, np.float64); n = n / np.linalg.norm(n)
        self.pads.append({"position": [round(float(x), 3) for x in pos], "normal": [round(float(x), 4) for x in n],
                          "radius": float(radius), "speed": float(speed)})
        if model:
            from .prims import cylinder, ring
            from .mesh import look_rotation
            base = mat or self._pad_metal()
            glow = self._glow("pad_jump_glow", "#ffb03d", 1.8)
            R = np.eye(4)
            if abs(n[1]) < 0.999:
                R[:3, :3] = look_rotation(n, (0, 1, 0)) @ rot_euler(90, 0, 0)[:3, :3]
            T = translate(*pos) @ R
            self.add(cylinder(radius + 0.25, 0.15, 24).move(0, -0.12, 0).transform(T), base, collide="mesh", shadows=False)
            self.add(ring(radius, radius * 0.55, 24).move(0, 0.035, 0).transform(T), glow, collide=None, shadows=False)
            self.add(ring(radius * 0.35, radius * 0.15, 16).move(0, 0.035, 0).transform(T), glow, collide=None, shadows=False)

    def _glow(self, name, color, energy):
        for m in self.mats:
            if m.name == name:
                return m
        return M.neon(color, energy, name=name)

    def _pad_metal(self):
        if self.pad_mat is None:
            self.pad_mat = M.Material("pad_metal", "painted_metal", {"color": "#34383d", "wear": 0.25}, tile=2.0)
        return self.pad_mat

    def water_material(self, mat):
        """Designate all faces with this material as water for marker checks."""
        self.water_materials.add(self.material(mat))

    def bounds(self, xmin, zmin, xmax, zmax):
        """Gameplay rectangle (spawns must be inside; zone and pods derive from it)."""
        self.play_bounds = (float(xmin), float(zmin), float(xmax), float(zmax))

    def zone(self, xmin, zmin, xmax, zmax):
        self.zone_rect = (float(xmin), float(zmin), float(xmax), float(zmax))

    def kill_floor(self, y):
        self.kill_y = float(y)

    def team_launch(self, pods=True, deployment_top=None):
        self.pods = bool(pods)
        self.deployment_top = deployment_top

    def light(self, pos, color="#ffd9a0", intensity=6.0, range=10.0, **kw):
        """Pooled point light (no shadows; only the nearest few are lit). Pair with emissive geometry.
        Falloff is URP's 1/d^2: a light 4-5 m above the floor needs intensity ~6-10 to make a visible pool."""
        self.env.light(pos, color, intensity, range, **kw)

    def camera_far(self, metres):
        self.far = float(metres)

    # ------------------------------------------------------------------ build
    def _derive(self, lo, hi, col_lo):
        if self.play_bounds is None:
            pts = [p["position"] for p in self.ffa + self.caches] + [p["position"] for rows in self.teams.values() for p in rows]
            if pts:
                a = np.array(pts)
                self.play_bounds = (float(a[:, 0].min() - 10), float(a[:, 2].min() - 10), float(a[:, 0].max() + 10), float(a[:, 2].max() + 10))
            else:
                self.play_bounds = (float(lo[0]), float(lo[2]), float(hi[0]), float(hi[2]))
        if self.warmup_pt is None and self.ffa:
            self.warmup_pt = dict(self.ffa[0])

    def build(self, out_dir=None, verbose=True, cell=None, quiet_warnings=False):
        """Write map.json, geometry.bytes, environment.json, gameplay.json and textures. Returns the folder."""
        t0 = time.time()
        out = out_dir or os.path.join(MAPS_HOME, self.slug, "build", "forge-" + self.slug)
        if os.path.isdir(out):
            for f in os.listdir(out):
                fp = os.path.join(out, f)
                if os.path.isfile(fp):
                    os.remove(fp)
        os.makedirs(out, exist_ok=True)
        self.out_dir = out
        from .writer import write_geometry
        if self.play_bounds is None and not (self.ffa or self.caches):
            P = np.concatenate([it.mesh.P for it in self.items])
            self._derive(P.min(0), P.max(0), None)
        else:
            self._derive(None, None, None)
        info = write_geometry(self, out, cell, self.play_bounds)
        lo, hi = info["lo"], info["hi"]
        rows = []
        tex_bytes = 0
        seen = set()
        for m in self.mats:
            r, files = m.row(out)
            rows.append(r)
            for _, fname in files:
                if fname not in seen:
                    seen.add(fname)
                    tex_bytes += M.texture_bytes(os.path.join(out, fname))
        pb = self.play_bounds
        col_lo_y = info["col_lo"][1] if info["col_lo"] is not None else lo[1]
        kill = self.kill_y if self.kill_y is not None else float(col_lo_y - 8.0)
        if self.map_bounds is not None:
            bmin, bmax = self.map_bounds
        else:
            # reachable AABB: gameplay rectangle (+8 m) united with world-layer collision, from the kill floor up
            ylo = min(kill, float(col_lo_y)) - 2
            yhi = float(info["col_hi_in"][1] if info.get("col_hi_in") is not None else hi[1]) + 25
            bmin = [pb[0] - 8, ylo, pb[1] - 8]
            bmax = [pb[2] + 8, yhi, pb[3] + 8]
            if info["col_lo"] is not None:
                cl, ch = info["col_lo"], info["col_hi"]
                bmin = [min(bmin[0], cl[0] - 2), bmin[1], min(bmin[2], cl[2] - 2)]
                bmax = [max(bmax[0], ch[0] + 2), bmax[1], max(bmax[2], ch[2] + 2)]
        spawn = (self.warmup_pt or {"position": [0, 0.05, 0]})["position"]
        diag = float(np.linalg.norm(np.asarray(hi) - np.asarray(lo)))
        far = self.far or max(400.0, min(3000.0, diag * 1.2))
        manifest = {
            "version": 2, "mapId": "forge:" + self.slug, "title": self.title, "sourceSha256": "",
            "spawn": spawn, "boundsMin": [round(float(x), 3) for x in bmin], "boundsMax": [round(float(x), 3) for x in bmax],
            "cameraFarDistance": round(far, 1), "materials": rows, "chunks": info["chunks"],
            "chunkSourceLayers": info["layers"], "chunkBackfaceCollision": info["backface"],
            "chunkCastShadows": info["shadows"], "chunkVisibilityRanges": info["ranges"], "boxes": self.boxes,
            "forge": {"format": 1, "slug": self.slug, "creator": self.creator, "geometrySha256": "",
                      "environmentSha256": "", "gameplaySha256": ""},
        }
        manifest["mapforgeChecks"] = {"floatOkChunks": info["floatOkChunks"], "routes": self.check_routes,
                                     "waterMaterials": sorted(self.water_materials),
                                     "inactiveOuterLod": self.lod_warnings}
        with open(os.path.join(out, "map.json"), "w") as f:
            json.dump(manifest, f, separators=(",", ":"))
        with open(os.path.join(out, "environment.json"), "w") as f:
            json.dump(self.env.to_json(), f, indent=1)
        gp = {"version": 1, "bounds": {"min": [pb[0], pb[1]], "max": [pb[2], pb[3]]}, "killFloorY": round(kill, 2),
              "warmup": self.warmup_pt, "spawns": {"ffa": self.ffa}, "teamLaunch": {"pods": self.pods},
              "loot": {"caches": self.caches}, "healthStations": self.stations, "jumpPads": self.pads}
        if self.scoreboards:
            gp["scoreboards"] = self.scoreboards
        if self._host_preset is not None:
            gp["hostPreset"] = self._host_preset
        if self.deployment_top is not None:
            gp["teamLaunch"]["deploymentTop"] = float(self.deployment_top)
        if self.teams:
            gp["spawns"]["teams"] = [{"team": t, "points": pts} for t, pts in sorted(self.teams.items())]
        if self.zone_rect:
            z = self.zone_rect
            gp["zone"] = {"min": [z[0], z[1]], "max": [z[2], z[3]]}
        with open(os.path.join(out, "gameplay.json"), "w") as f:
            json.dump(gp, f, indent=1)
        self.stats = dict(info["stats"], textureBytes=tex_bytes, textureMB=round(tex_bytes / 1048576.0, 1),
                          materials=len(rows), boxes=len(self.boxes), seconds=round(time.time() - t0, 2),
                          geometryMB=round(os.path.getsize(os.path.join(out, "geometry.bytes")) / 1048576.0, 1))
        with open(os.path.join(out, "..", "build-stats.json"), "w") as f:
            json.dump(self.stats, f, indent=1)
        errors, warnings = self.validate()
        if verbose:
            st = self.stats
            print("[mapforge] %s -> %s" % (self.slug, out))
            print("  %d chunks (%d render, %d collision), %d render tris, %d collision tris, %d boxes, %d materials, "
                  "%.1f MB textures, %.1f MB geometry, %.1fs" % (st["chunks"], st["renderChunks"], st["collisionChunks"],
                  st["renderTriangles"], st["collisionTriangles"], st["boxes"], st["materials"], st["textureMB"],
                  st["geometryMB"], st["seconds"]))
            for e in errors:
                print("  ERROR:", e)
            if not quiet_warnings:
                for w in warnings:
                    print("  warning:", w)
        return out

    def validate(self):
        """Run A1's forge_install.validate on the built folder -> (errors, warnings)."""
        if not self.out_dir:
            raise RuntimeError("build() first")
        sys.path.insert(0, KIT_ROOT)
        try:
            import forge_install
            return forge_install.validate(self.out_dir)
        except ImportError:
            return [], ["forge_install.py not found; not validated"]

    def install(self, check=True):
        """Copy the built folder into StreamingAssets (sealed, indexed). Returns the installed path."""
        if not self.out_dir:
            self.build()
        sys.path.insert(0, KIT_ROOT)
        import forge_install
        path = forge_install.install(self.out_dir, self.slug, check=check)
        print("[mapforge] installed", path)
        return path

    def bake_ao(self, rays=16, radius=3.0, strength=0.85, floor=0.3, **kw):
        """Ray-traced vertex AO for every visible item (call once, just before build())."""
        from .bake import bake_ao
        t0 = time.time()
        bake_ao(self, rays, radius, strength, floor, **kw)
        print("[mapforge] AO baked in %.1fs" % (time.time() - t0))
        return self

    def preview(self, out=None, **kw):
        from .preview import preview_scene
        return preview_scene(self, out, **kw)

    def check(self, out=None, **kw):
        from .check import check_folder
        return check_folder(self.out_dir, out, **kw)


def install(slug_or_folder):
    """mapforge.install('my-map') installs ~/ashfall/campaign/mapforge/maps/my-map/build/forge-my-map."""
    sys.path.insert(0, KIT_ROOT)
    import forge_install
    folder = slug_or_folder
    if not os.path.isdir(folder):
        folder = os.path.join(MAPS_HOME, slug_or_folder, "build", "forge-" + slug_or_folder)
    return forge_install.install(folder)
