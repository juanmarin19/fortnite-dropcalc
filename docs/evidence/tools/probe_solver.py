"""Sonda del solver de landingtutorial.com/copilot-v2 (API calculation-api.php).

Reusa la cookie de sesion anonima (jar.txt) y el token CSRF (csrf.txt) capturados
del navegador, y caracteriza el optimizador variando un parametro por corrida.
"""
import json
import sys
import time
import urllib.request
import http.cookiejar

BASE = "https://www.landingtutorial.com/copilot-v2/"
REL = "20261207T045705Z-2ec9662ec4d6"


def session():
    csrf = open("csrf.txt").read().strip()
    cj = http.cookiejar.MozillaCookieJar("jar.txt")
    cj.load(ignore_discard=True, ignore_expires=True)
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

    def api(action, payload):
        req = urllib.request.Request(
            BASE + "calculation-api.php?action=" + action,
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json", "X-CSRF-Token": csrf,
                     "User-Agent": "Mozilla/5.0", "Referer": BASE + "?accountDrop=0"},
            method="POST")
        try:
            with op.open(req, timeout=60) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            body = e.read().decode(errors="replace")
            try:
                v = json.loads(body)
            except Exception:
                v = {"error": body[:200]}
            v.setdefault("error", f"HTTP {e.code}")
            v["__http"] = e.code
            return v

    return api


def bounds():
    al = json.load(open("data/alignment.json"))
    a = al["pixel_to_world_m"]
    W, H = al["image_size"]
    b = {"x": a[0][2], "y": a[1][2], "width": a[0][0] * W, "height": a[1][1] * H}
    mb = {**b, "n": 129, "step": b["width"] / 128,
          "focusBounds": {"x": b["x"], "y": b["y"], "width": b["width"], "height": b["height"]}}
    pt = lambda x, y: {"x": round(b["x"] + x * b["width"], 2), "y": round(b["y"] + y * b["height"], 2)}
    return mb, pt


P0 = {"busHeight": 800, "busSpeed": 75, "diveH": 24, "diveMin": 12, "diveMax": 60, "glideH": 20,
      "glideV": 5, "deploy": 100, "scanZ": 370, "openTime": 1, "openLoss": 11, "openDistance": 10,
      "cutMode": "compare", "cutCooldown": 2, "closeTime": 0.25, "rediveRamp": 1, "rediveV": 40,
      "reopenTime": 0.8, "reopenAGL": 35, "redeployH": 18, "strategyMask": 7, "autoOnly": False,
      "verticalDive": False, "verticalClearance": 12, "dangerClearance": 8}


def run(api, mb, pt, label, *, top=None, p=None, target=None, dataset="island", surface="simple_surface",
        timeout=90):
    req = {"mode": "br", "release": REL, "dataset": dataset, "querySurface": surface, "type": "solve",
           "target": {**(target or pt(0.5, 0.5)), "offset": 0},
           "start": pt(0.18, 0.32), "end": pt(0.82, 0.65),
           "p": {**P0, **(p or {})}, "bearings": 24, "markerLimit": 6, "includeZones": False,
           "coarse": 12, "jumpStep": 12, "offsetStep": 100, "optimize": True, "mapBounds": mb,
           **(top or {})}
    t0 = time.time()
    j = api("start", req)
    if not j.get("id"):
        return {"label": label, "error": j.get("error") or str(j)[:120], "http_fail": True}
    while j.get("status") in ("queued", "running") and time.time() - t0 < timeout:
        time.sleep(0.25)
        j = api("status", {"id": j["id"]})
    r = (j.get("result") or {}).get("result") or {}
    ta = r.get("targetCollisionAllowance") or {}
    dh = r.get("deploymentHazards") or {}
    cells = dh.get("cells") or []
    sev = {}
    for c in cells:
        sev[c.get("severity")] = sev.get(c.get("severity"), 0) + 1
    return {
        "label": label, "status": j.get("status"), "err": j.get("error"),
        "ok": r.get("ok"), "reason": r.get("reason"),
        "ms": round(r.get("ms", 0)), "checked": r.get("checked"), "improved": r.get("improved"),
        "eta": round(r["eta"], 2) if isinstance(r.get("eta"), (int, float)) else r.get("eta"),
        "bus": round(r["bus"], 2) if isinstance(r.get("bus"), (int, float)) else r.get("bus"),
        "jump_s": round(r["eta"] - r["bus"], 2) if isinstance(r.get("eta"), (int, float)) and isinstance(r.get("bus"), (int, float)) else None,
        "jumpFrac": round(r["jumpFraction"], 3) if isinstance(r.get("jumpFraction"), (int, float)) else None,
        "ff": round(r["freefall"], 2) if isinstance(r.get("freefall"), (int, float)) else None,
        "glide": round(r["glide"], 2) if isinstance(r.get("glide"), (int, float)) else None,
        "method": r.get("method"), "strategy": r.get("strategy"),
        "dist": round(r["distance"], 1) if isinstance(r.get("distance"), (int, float)) else None,
        "agl": r.get("agl"), "manual": r.get("manual"),
        "cov": ta.get("coverage"), "goal": ta.get("goalMet"), "bearings_ok": f"{ta.get('clearBearings')}/{ta.get('totalBearings')}",
        "clear_min": round(r["clearance"]["min"], 2) if (r.get("clearance") or {}).get("min") is not None else None,
        "hazards": len(cells), "haz_sev": sev,
        "sections": [f"{s['name']}={s['seconds']:.1f}" for s in (r.get("sections") or [])],
        "path_n": len(r.get("path") or []),
        "physics": r.get("physicsVersion"),
    }


def main():
    api = session()
    mb, pt = bounds()
    out = []

    out.append(run(api, mb, pt, "baseline"))
    out.append(run(api, mb, pt, "optimize=false", top={"optimize": False}))
    for js in (24, 12, 6, 3, 1):
        out.append(run(api, mb, pt, f"jumpStep={js}", top={"jumpStep": js}))
    for co in (24, 12, 6, 3):
        out.append(run(api, mb, pt, f"coarse={co}", top={"coarse": co}))
    for bb, os_ in ((8, 200), (16, 150), (24, 100), (36, 50)):
        out.append(run(api, mb, pt, f"bearings={bb}", top={"bearings": bb, "offsetStep": os_}))
    for mask in (1, 2, 3, 4, 5, 6, 7):
        out.append(run(api, mb, pt, f"strategyMask={mask}", p={"strategyMask": mask}))
    for cm in ("off", "compare"):
        out.append(run(api, mb, pt, f"cutMode={cm}", p={"cutMode": cm}))
    for dc in (0, 4, 8, 20, 40):
        out.append(run(api, mb, pt, f"dangerClearance={dc}", p={"dangerClearance": dc}))
    for vc in (0, 12, 30, 60):
        out.append(run(api, mb, pt, f"verticalClearance={vc}", p={"verticalClearance": vc}))
    for sf in ("simple_surface", "complex_surface", "terrain"):
        out.append(run(api, mb, pt, f"surface={sf}", surface=sf))
    out.append(run(api, mb, pt, "dataset=legacy", dataset="legacy",
                   p={"busHeight": 825, "busSpeed": 80, "diveH": 20, "glideH": 18, "scanZ": None}))
    for tx, ty in ((0.2, 0.2), (0.3, 0.3), (0.5, 0.5), (0.7, 0.7), (0.8, 0.8), (0.5, 0.2), (0.2, 0.5), (0.8, 0.5)):
        out.append(run(api, mb, pt, f"target={tx},{ty}", target=pt(tx, ty)))

    open("probes.json", "w", encoding="utf-8").write(json.dumps(out, indent=1))
    hdr = ("label", "ok", "ms", "checked", "improved", "eta", "jump_s", "jumpFrac", "ff", "glide",
           "method", "strategy", "dist", "cov", "goal", "bearings_ok", "hazards")
    print(" | ".join(hdr))
    for r in out:
        print(" | ".join(str(r.get(k)) for k in hdr))
    return out


if __name__ == "__main__":
    main()
