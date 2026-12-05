"""Per-map scale stats used for SCALE.md (research agent B, 2026-11-29).
Usage: python3 -I scale_stats.py <mapId>=<folder relative to StreamingAssets/PlayableR23> ...
e.g.  python3 -I scale_stats.py archive:battlefield-paintball-gods-pitdevil=World cyber_bird=Maps/cyber_bird
Prints one JSON line per map. The play region comes from Loot/caches.json + ArchiveRecovery rows when present."""
import json, os, sys, math
import numpy as np
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "windows")))
import r23geom

SA = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "unity", "Assets", "StreamingAssets", "PlayableR23"))
RES = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "unity", "Assets", "Ashfall", "Integration", "Playable", "World", "Resources"))
FLOOR = math.cos(math.radians(65))


def j(p):
    with open(p, encoding="utf-8-sig") as f:
        return json.load(f)


def rows(path, key, idkey):
    d = j(path)
    return {r[idkey]: r for r in d[key]}


caches = rows(SA + "/Loot/caches.json", "maps", "mapId")
pads = rows(SA + "/JumpPads/pads.json", "maps", "mapId")
stations = rows(SA + "/HealthStations/stations.json", "maps", "mapId")
recov = rows(SA + "/TeamLaunch/ArchiveRecovery/maps.json", "rows", "id")
launch = rows(SA + "/TeamLaunch/launch-maps.json", "rows", "id")
boards = j(SA + "/Loot/weapon-boards-r18.json")
styles = j(SA + "/Styles/styles.json")["maps"]
try:
    pod = {}
    for line in open(RES + "/R26MapPodPolicy.json", encoding="utf-8-sig"):
        line = line.strip().rstrip(",")
        if line.startswith("{") and '"id"' in line:
            try:
                r = json.loads(line)
                pod[r["id"]] = r
            except Exception:
                pass
    if not pod:
        d = j(RES + "/R26MapPodPolicy.json")
        for r in (d.get("rows") or d.get("maps") or []):
            pod[r.get("id") or r.get("mapId")] = r
except Exception as e:
    pod = {}


def board_count(mid):
    for m in boards.get("maps", []):
        if m.get("mapId") == mid or m.get("id") == mid:
            return len(m.get("boards", []))
    return 0


def tri_arrays(md, collision):
    P = []
    for c in md.chunks:
        if collision and not c.collision:
            continue
        if not collision and not c.visible:
            continue
        if len(c.indices) == 0:
            continue
        P.append(c.positions[c.indices.reshape(-1, 3)].astype(np.float64))
    return np.concatenate(P) if P else np.zeros((0, 3, 3))


def sample(T, per_m2=0.5, cap=20000):
    a = T[:, 1] - T[:, 0]; b = T[:, 2] - T[:, 0]
    cr = np.cross(a, b); area = 0.5 * np.linalg.norm(cr, axis=1)
    n = np.minimum(cap, np.maximum(1, np.ceil(area * per_m2))).astype(np.int64)
    idx = np.repeat(np.arange(len(T)), n)
    r1 = np.sqrt(np.random.rand(len(idx))); r2 = np.random.rand(len(idx))
    pts = (1 - r1)[:, None] * T[idx, 0] + (r1 * (1 - r2))[:, None] * T[idx, 1] + (r1 * r2)[:, None] * T[idx, 2]
    return pts, idx, area, cr


def region_of(mid):
    pts = []
    c = caches.get(mid)
    if c: pts += [s["position"] for s in c["sites"]]
    r = recov.get(mid)
    if r:
        for k in ("recorded", "deathmatch", "warmup"):
            # source coords: reflect Z once
            pts += [[p["x"], p["y"], -p["z"]] for p in (r.get(k) or [])]
    return np.array(pts) if pts else None


def stats(mid, folder):
    md = r23geom.MapData(folder)
    man = md.manifest
    vis = tri_arrays(md, False); col = tri_arrays(md, True)
    mats_used = len(set(c.material for c in md.chunks if c.visible and len(c.indices)))
    out = {"id": mid, "title": man.get("title"), "version": md.version, "chunks": len(md.chunks),
           "materials_manifest": len(md.materials), "materials_visible": mats_used,
           "tris_visible": len(vis), "tris_collision": len(col),
           "verts": int(sum(len(c.positions) for c in md.chunks)),
           "boundsMin": man.get("boundsMin"), "boundsMax": man.get("boundsMax"),
           "cameraFar": man.get("cameraFarDistance"), "spawn": man.get("spawn")}
    vr = man.get("chunkVisibilityRanges")
    if vr:
        out["visRanges"] = sorted(set(round(x) for x in vr))[:8]
    R = region_of(mid)
    if R is not None and len(R) > 3 and len(col):
        lo = R.min(0) - 40; hi = R.max(0) + 40
        cen = col.mean(1)
        keep = (cen[:, 0] >= lo[0]) & (cen[:, 0] <= hi[0]) & (cen[:, 2] >= lo[2]) & (cen[:, 2] <= hi[2])
        a_ = 0.5 * np.linalg.norm(np.cross(col[:, 1] - col[:, 0], col[:, 2] - col[:, 0]), axis=1)
        out["region_xz"] = [round(float(hi[0] - lo[0])), round(float(hi[2] - lo[2]))]
        out["huge_tris_gt500m2"] = int((a_ > 500).sum())
        col = col[keep & (a_ <= 500)]
        out["tris_collision_in_region"] = len(col)
    if len(col):
        np.random.seed(1)
        pts, idx, area, cr = sample(col)
        ny = np.abs(cr[:, 1]) / np.maximum(1e-9, np.linalg.norm(cr, axis=1))
        walk = ny >= FLOOR
        out["area_walkable_m2"] = float(area[walk].sum()); out["area_wall_m2"] = float(area[~walk].sum())
        V = col.reshape(-1, 3)
        lo = np.percentile(V, 1, axis=0); hi = np.percentile(V, 99, axis=0)
        out["col_p1"] = lo.round(1).tolist(); out["col_p99"] = hi.round(1).tolist()
        out["col_min"] = V.min(0).round(1).tolist(); out["col_max"] = V.max(0).round(1).tolist()
        # walkable area by height, 2 m bins
        wp = pts[walk[idx]]
        wy = wp[:, 1]
        if len(wy):
            bins = np.floor(wy / 2) * 2
            u, cnt = np.unique(bins, return_counts=True)
            order = np.argsort(-cnt)[:6]
            tot = cnt.sum()
            out["walk_levels"] = [(float(u[i]), round(100 * cnt[i] / tot, 1)) for i in order]
            ground = float(np.median(R[:, 1])) if R is not None and len(R) > 3 else float(u[order[0]])
            out["floor_y_median_sites"] = round(ground, 1)
            g = 2.0
            rel = pts[:, 1] - ground
            win = (rel >= 0.5) & (rel <= 30)
            above = rel > 30
            gx = np.floor(pts[:, 0] / g).astype(np.int64); gz = np.floor(pts[:, 2] / g).astype(np.int64)
            allcells = set(zip(gx[np.abs(rel) < 30].tolist(), gz[np.abs(rel) < 30].tolist()))
            occ = {}
            for x, z, h in zip(gx[win].tolist(), gz[win].tolist(), rel[win].tolist()):
                k = (x, z)
                if h > occ.get(k, 0): occ[k] = h
            roof = set(zip(gx[above].tolist(), gz[above].tolist()))
            out["cells_near_floor_m2"] = len(allcells) * g * g
            out["structure_cover_pct"] = round(100 * len(occ) / max(1, len(allcells)), 1)
            out["roofed_pct"] = round(100 * len(roof & allcells) / max(1, len(allcells)), 1)
            H = np.array(list(occ.values())) if occ else np.zeros(1)
            out["struct_height_p50_p90"] = [round(float(np.percentile(H, 50)), 1), round(float(np.percentile(H, 90)), 1)]
            seen = set(); blobs = []
            for c0 in occ:
                if c0 in seen: continue
                stack = [c0]; seen.add(c0); n = 0; hmax = 0; xs = []; zs = []
                while stack:
                    c = stack.pop(); n += 1; hmax = max(hmax, occ[c]); xs.append(c[0]); zs.append(c[1])
                    for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nb = (c[0] + d[0], c[1] + d[1])
                        if nb in occ and nb not in seen:
                            seen.add(nb); stack.append(nb)
                if n >= 2:
                    blobs.append((n * g * g, hmax, (max(xs) - min(xs) + 1) * g, (max(zs) - min(zs) + 1) * g))
            if blobs:
                A = np.array([b_[0] for b_ in blobs]); Hh = np.array([b_[1] for b_ in blobs])
                W = np.array([max(b_[2], b_[3]) for b_ in blobs])
                out["blobs"] = len(blobs)
                out["blob_area_p50_p90_max"] = [round(float(np.percentile(A, 50))), round(float(np.percentile(A, 90))), round(float(A.max()))]
                out["blob_height_p50_p90_max"] = [round(float(np.percentile(Hh, 50)), 1), round(float(np.percentile(Hh, 90)), 1), round(float(Hh.max()), 1)]
                out["blob_longside_p50_p90"] = [round(float(np.percentile(W, 50))), round(float(np.percentile(W, 90)))]
    # gameplay rows
    c = caches.get(mid)
    if c:
        S = np.array([s["position"] for s in c["sites"]]) if c["sites"] else np.zeros((0, 3))
        out["caches"] = len(S)
        if len(S) > 1:
            d = np.linalg.norm(S[:, None, :] - S[None, :, :], axis=2); np.fill_diagonal(d, 1e9)
            out["cache_nn_p50"] = round(float(np.median(d.min(1))), 1)
            out["cache_extent"] = (S.max(0) - S.min(0)).round(0).tolist()
            out["cache_y_range"] = [round(float(S[:, 1].min()), 1), round(float(S[:, 1].max()), 1)]
    out["pads"] = len(pads.get(mid, {}).get("pads", []))
    if out["pads"]:
        out["pad_speeds"] = sorted(set(round(p.get("speed", 0)) for p in pads[mid]["pads"]))
    out["stations"] = len(stations.get(mid, {}).get("stations", []))
    out["boards"] = board_count(mid)
    r = recov.get(mid)
    if r:
        for k in ("recorded", "deathmatch", "warmup", "hazards", "panels"):
            out["n_" + k] = len(r.get(k) or [])
        sp = (r.get("recorded") or []) + (r.get("deathmatch") or [])
        if sp:
            A = np.array([[p["x"], p["y"], p["z"]] for p in sp])
            out["spawn_extent"] = (A.max(0) - A.min(0)).round(0).tolist()
    l = launch.get(mid)
    if l:
        out["zone_catalog_xz"] = [round(l["catalogMaxX"] - l["catalogMinX"]), round(l["catalogMaxZ"] - l["catalogMinZ"])]
        out["deploymentTop"] = round(l.get("deploymentTop", 0), 1)
    p = pod.get(mid)
    if p:
        out["pod"] = p.get("verdict")
    s = styles.get(mid)
    if s:
        out["style"] = s.get("preset")
    return out


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        mid, folder = arg.split("=", 1)
        try:
            print(json.dumps(stats(mid, os.path.join(SA, folder))))
        except Exception as e:
            print(json.dumps({"id": mid, "error": repr(e)}))
        sys.stdout.flush()
