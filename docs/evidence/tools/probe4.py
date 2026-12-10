"""Cuarta sonda: (a) si el server usa o ignora p, (b) cache, (c) objetivo del loot."""
import json
import time
import probe_solver as P

api = P.session()
mb, pt = P.bounds()
out = {}


def call(req, timeout=120):
    t0 = time.time()
    j = api("start", req)
    if not j.get("id"):
        return {"error": j.get("error"), "http": j.get("__http")}
    while j.get("status") in ("queued", "running") and time.time() - t0 < timeout:
        time.sleep(0.25)
        j = api("status", {"id": j["id"]})
    return {"status": j.get("status"), "error": j.get("error"), "result": j.get("result")}


def solve(p=None, target=None, **kw):
    req = {"mode": "br", "release": P.REL, "dataset": "island", "querySurface": "simple_surface",
           "type": "solve", "target": {**(target or pt(0.5, 0.5)), "offset": 0},
           "start": pt(0.18, 0.32), "end": pt(0.82, 0.65), "p": {**P.P0, **(p or {})},
           "bearings": 24, "markerLimit": 6, "includeZones": False, "coarse": 12, "jumpStep": 12,
           "offsetStep": 100, "optimize": True, "mapBounds": mb, **kw}
    return call(req)


def sig(r):
    res = (r.get("result") or {}).get("result") or {}
    if not res:
        return {"error": r.get("error")}
    return {"eta": round(res.get("eta", 0), 3), "ff": round(res.get("freefall", 0), 3),
            "glide": round(res.get("glide", 0), 3), "checked": res.get("checked"),
            "ms": round(res.get("ms", 0)), "sec": {s["name"]: round(s["seconds"], 2) for s in res.get("sections") or []},
            "cut_t": res.get("cut", {}).get("t"), "physics": res.get("physicsNotes")}


out["p_ignored_check"] = {}
out["p_ignored_check"]["base"] = sig(solve())
out["p_ignored_check"]["glideV=1_glideH=5"] = sig(solve({"glideV": 1, "glideH": 5}))
out["p_ignored_check"]["legacy_like"] = sig(solve({"busHeight": 825, "busSpeed": 80, "diveH": 20, "glideH": 18, "deploy": 100}))
out["p_ignored_check"]["unknown_key"] = sig(solve({"nonsense": 42}))
out["p_ignored_check"]["target_shift"] = sig(solve(target=pt(0.5001, 0.5)))

# --- loot: objetivo y pesos ---
start = pt(0.5, 0.5)


def loot(weights, detour, targets):
    exits = [{"x": pt(x, y)["x"], "y": pt(x, y)["y"], "detour": detour,
              "routeStart": {"x": start["x"], "y": start["y"]}} for x, y in targets]
    req = {"mode": "br", "release": P.REL, "dataset": "island", "querySurface": "simple_surface",
           "type": "loot", "target": {"x": start["x"], "y": start["y"]}, "exits": exits,
           "weights": weights, "p": dict(P.P0), "mapBounds": mb}
    r = call(req)
    res = r.get("result")
    if isinstance(res, dict):
        res = res.get("result")
    return res, r.get("error")


def lsum(res):
    if not res:
        return None
    return [{"counts": x.get("counts"), "score": x.get("score"), "distance": round(x.get("distance", 0), 1),
             "direct": round(x.get("direct", 0), 1), "budget": round(x.get("budget", 0), 1),
             "eligible": x.get("eligible"), "candidates": x.get("candidates"), "visits": len(x.get("visits") or [])}
            for x in res]


T = ((0.55, 0.52), (0.47, 0.55))
for label, w, d in (
        ("all_on_d50", {"chest": 1, "rare": 1, "ammo": 1, "floor": 1}, 50),
        ("chest_only_d50", {"chest": 1, "rare": 0, "ammo": 0, "floor": 0}, 50),
        ("ammo_only_d50", {"chest": 0, "rare": 0, "ammo": 1, "floor": 0}, 50),
        ("none_d50", {"chest": 0, "rare": 0, "ammo": 0, "floor": 0}, 50),
        ("all_on_d200", {"chest": 1, "rare": 1, "ammo": 1, "floor": 1}, 200),
        ("all_on_d500", {"chest": 1, "rare": 1, "ammo": 1, "floor": 1}, 500),
):
    res, err = loot(w, d, T)
    out.setdefault("loot", {})[label] = {"err": err, "routes": lsum(res)}

json.dump(out, open("probe4.json", "w"), indent=1)
print(json.dumps(out, indent=1)[:4000])
