"""Quinta sonda: reconstruye el 'dropmap' (mejores landings por direccion de bus)
barriendo rumbos y resolviendo cada linea de bus contra un objetivo fijo.
"""
import json
import math
import time
import probe_solver as P

api = P.session()
mb, pt = P.bounds()

pois = json.load(open("data/display/poi.json"))
target = min(pois, key=lambda p: math.hypot(p.get("x", 0), p.get("y", 0)))
tx, ty = target["x"], target["y"]
print("objetivo:", target)

al = json.load(open("data/alignment.json"))
a = al["pixel_to_world_m"]
W, H = al["image_size"]
coll = json.load(open("data/collision/manifest.json"))
b = {"x": coll["origin_m"][0], "y": coll["origin_m"][1],
     "w": (coll["width"] - 1) * coll["spacing_m"], "h": (coll["height"] - 1) * coll["spacing_m"]}
cx, cy = 0.0, 0.0


def line_for(theta_deg):
    """Linea que cruza la isla por el centro con el rumbo dado."""
    t = math.radians(theta_deg)
    dx, dy = math.cos(t), math.sin(t)
    # recorte contra el rectangulo de la isla
    lo, hi = -1e9, 1e9
    for o, d, m, M in ((cx, dx, b["x"], b["x"] + b["w"]), (cy, dy, b["y"], b["y"] + b["h"])):
        if abs(d) < 1e-9:
            continue
        u1, u2 = (m - o) / d, (M - o) / d
        lo, hi = max(lo, min(u1, u2)), min(hi, max(u1, u2))
    sx, sy = cx + dx * lo, cy + dy * lo
    ex, ey = cx + dx * hi, cy + dy * hi
    return {"x": round(sx, 1), "y": round(sy, 1)}, {"x": round(ex, 1), "y": round(ey, 1)}


def call(req, timeout=120):
    t0 = time.time()
    j = api("start", req)
    if not j.get("id"):
        return {"error": j.get("error"), "http": j.get("__http")}
    while j.get("status") in ("queued", "running") and time.time() - t0 < timeout:
        time.sleep(0.2)
        j = api("status", {"id": j["id"]})
    return {"status": j.get("status"), "error": j.get("error"), "result": j.get("result")}


rows = []
for bearing in range(0, 360, 15):
    s, e = line_for(bearing)
    req = {"mode": "br", "release": P.REL, "dataset": "island", "querySurface": "simple_surface",
           "type": "solve", "target": {"x": tx, "y": ty, "offset": 0}, "start": s, "end": e,
           "p": dict(P.P0), "bearings": 24, "markerLimit": 6, "includeZones": False,
           "coarse": 12, "jumpStep": 12, "offsetStep": 100, "optimize": True, "mapBounds": mb}
    r = call(req)
    res = (r.get("result") or {}).get("result") or {}
    ta = res.get("targetCollisionAllowance") or {}
    rows.append({
        "bearing": bearing, "start": s, "end": e, "ok": res.get("ok"),
        "eta": round(res["eta"], 2) if res.get("eta") is not None else None,
        "air": round(res["eta"] - res["bus"], 2) if res.get("eta") is not None else None,
        "bus": round(res["bus"], 2) if res.get("bus") is not None else None,
        "jumpFraction": res.get("jumpFraction"),
        "strategy": res.get("strategy"), "method": res.get("method"),
        "cov": ta.get("coverage"), "goal": ta.get("goalMet"),
        "checked": res.get("checked"), "err": r.get("error"), "reason": res.get("reason"),
    })
    time.sleep(0.1)

rows_ok = [r for r in rows if r["eta"] is not None]
rows_ok.sort(key=lambda r: r["eta"])
json.dump({"target": target, "rows": rows, "ranked": rows_ok}, open("bearing_sweep.json", "w"), indent=1)
print(f"{'bearing':>7} {'bus':>6} {'air':>6} {'eta':>6} {'jf':>5} {'cov':>6} {'goal':>5} {'strategy':<12}")
for r in rows:
    print(f"{r['bearing']:>7} {str(r['bus']):>6} {str(r['air']):>6} {str(r['eta']):>6} "
          f"{str(r['jumpFraction']):>5} {str(round(r['cov'],2) if r['cov'] is not None else None):>6} "
          f"{str(r['goal']):>5} {str(r['strategy']):<12}")
print("\nmejores 6 rumbos por ETA:", [(r["bearing"], r["eta"]) for r in rows_ok[:6]])
