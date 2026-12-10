"""Segunda sonda: validacion de parametros, umbral de cobertura, tipos loot/zones y fases."""
import json
import time
import probe_solver as P

api = P.session()
mb, pt = P.bounds()
out = []


def raw(label, req):
    t0 = time.time()
    j = api("start", req)
    if not j.get("id"):
        return {"label": label, "error": j.get("error"), "http": j.get("__http")}
    while j.get("status") in ("queued", "running") and time.time() - t0 < 120:
        time.sleep(0.3)
        j = api("status", {"id": j["id"]})
    return {"label": label, "status": j.get("status"), "error": j.get("error"), "result": j.get("result")}


def base_req(**kw):
    req = {"mode": "br", "release": P.REL, "dataset": "island", "querySurface": "simple_surface",
           "type": "solve", "target": {**pt(0.5, 0.5), "offset": 0},
           "start": pt(0.18, 0.32), "end": pt(0.82, 0.65), "p": dict(P.P0),
           "bearings": 24, "markerLimit": 6, "includeZones": False, "coarse": 12, "jumpStep": 12,
           "offsetStep": 100, "optimize": True, "mapBounds": mb}
    req.update(kw)
    return req


# 1) mensajes de error de parametros
for label, kw in [
    ("jumpStep=6", {"jumpStep": 6}),
    ("coarse=6", {"coarse": 6}),
    ("cutMode=off", {"p": {**P.P0, "cutMode": "off"}}),
    ("cutMode=always", {"p": {**P.P0, "cutMode": "always"}}),
    ("strategyMask=1", {"p": {**P.P0, "strategyMask": 1}}),
    ("strategyMask=0", {"p": {**P.P0, "strategyMask": 0}}),
    ("bearings=0", {"bearings": 0}),
    ("markerLimit=50", {"markerLimit": 50}),
    ("dataset=legacy", {"dataset": "legacy"}),
    ("bad surface", {"querySurface": "nope"}),
    ("missing mapBounds", {"mapBounds": None}),
]:
    r = raw(label, base_req(**kw))
    out.append({"probe": label, "error": r.get("error"), "http": r.get("http")})

# 2) umbral de goalMet: barrido fino de targets
cov_rows = []
for i in range(0, 6):
    for j2 in range(0, 6):
        tx, ty = round(0.1 + i * 0.16, 3), round(0.1 + j2 * 0.16, 3)
        time.sleep(0.15)
        r = raw(f"t{i}{j2}", base_req(target={**pt(tx, ty), "offset": 0}))
        res = ((r.get("result") or {}).get("result") or {})
        ta = res.get("targetCollisionAllowance") or {}
        cov_rows.append({"tx": tx, "ty": ty, "ok": res.get("ok"), "cov": ta.get("coverage"),
                         "goal": ta.get("goalMet"), "bearings": f"{ta.get('clearBearings')}/{ta.get('totalBearings')}",
                         "method": res.get("method"), "eta": round(res["eta"], 2) if res.get("eta") else None,
                         "reason": res.get("reason")})
json.dump(cov_rows, open("cov_grid.json", "w"), indent=1)
goals = sorted({(r["cov"], r["goal"]) for r in cov_rows if r["cov"] is not None})
print("cov->goal pares:", goals[:25])

# 3) fases de una corrida completa (path + sections)
r = raw("full", base_req())
res = ((r.get("result") or {}).get("result") or {})
json.dump(res, open("full_result.json", "w"), indent=1)
print("sections:", [(s["name"], round(s["seconds"], 2)) for s in res.get("sections", [])])
print("path phases:", [(round(p["t"], 2), p["phase"], round(p["z"], 1)) for p in res.get("path", [])])

# 4) tipos alternativos
for t in ("dropmap", "loot", "match", "sample"):
    req = base_req()
    req["type"] = t
    if t == "loot":
        req["exits"] = [{"x": pt(0.4, 0.4)["x"], "y": pt(0.4, 0.4)["y"], "z": 0, "kind": "chest"}]
        req["weights"] = {"chest": 1, "ammo": 1, "rare": 2, "buried": 1, "floor": 1, "poi": 1}
        req["target"] = {"x": pt(0.5, 0.5)["x"], "y": pt(0.5, 0.5)["y"], "z": 0}
    out.append({"probe": f"type={t}", "error": (raw(f"type={t}", req)).get("error")})

json.dump(out, open("probe2.json", "w"), indent=1)
print(json.dumps(out, indent=1)[:1500])
