"""Genera docs/landingtutorial-report.html (informe visual) a partir de la evidencia."""
import json
import math
import os

LT = r"C:\Users\juan\AppData\Local\hermes\cache\scratch\lt"
OUT = r"C:\Users\juan\Downloads\Fortnite_DropMap\docs\landingtutorial-report.html"

sweep = json.load(open(os.path.join(LT, "bearing_sweep.json"), encoding="utf-8"))
full = json.load(open(os.path.join(LT, "full_result.json"), encoding="utf-8"))
loot = json.load(open(os.path.join(LT, "probe4.json"), encoding="utf-8"))["loot"]
probes = json.load(open(os.path.join(LT, "probes.json"), encoding="utf-8"))
cov = json.load(open(os.path.join(LT, "cov_grid.json"), encoding="utf-8"))

rows = [r for r in sweep["rows"] if r["eta"] is not None]
best = min(rows, key=lambda r: r["eta"])
worst = max(rows, key=lambda r: r["eta"])

# --- gráfico polar: ETA por rumbo de bus ---
CX, CY, R = 190, 190, 150
def polar(bearing, eta, emin, emax):
    rr = R * (0.30 + 0.68 * (eta - emin) / max(1e-9, emax - emin))
    t = math.radians(bearing - 90)
    return CX + rr * math.cos(t), CY + rr * math.sin(t)

emins = min(r["eta"] for r in rows)
emaxs = max(r["eta"] for r in rows)
pts = " ".join(f"{x:.1f},{y:.1f}" for x, y in (polar(r["bearing"], r["eta"], emins, emaxs) for r in rows))
dots = "".join(
    f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{5 if r["bearing"] == best["bearing"] else 3.2}" '
    f'fill="{"#39d98a" if r["bearing"] == best["bearing"] else "#5aa9ff"}">'
    f'<title>{r["bearing"]}° · ETA {r["eta"]} s (bus {r["bus"]}, aire {r["air"]})</title></circle>'
    for r in rows for x, y in [polar(r["bearing"], r["eta"], emins, emaxs)])
labels = "".join(
    f'<text x="{CX + (R + 18) * math.cos(math.radians(b - 90)):.0f}" '
    f'y="{CY + (R + 18) * math.sin(math.radians(b - 90)) + 4:.0f}" text-anchor="middle" '
    f'fill="#7d8f88" font-size="10">{b}°</text>' for b in range(0, 360, 45))

# --- línea de tiempo de fases ---
sections = full["sections"]
total = full["eta"]
bar_x, bar_w = 0.0, 100.0
cum = 0.0
segs = []
for s in sections:
    w = 100.0 * s["seconds"] / total
    segs.append(f'<rect x="{cum:.2f}%" y="0" width="{w:.2f}%" height="26" fill="{["#2b3a4a","#3f6ea8","#f0b429","#39d98a","#f2789f","#f0b429","#39d98a"][sections.index(s) % 7]}">'
                f'<title>{s["name"]}: {s["seconds"]:.2f} s</title></rect>')
    if w > 9:
        segs.append(f'<text x="{cum + w/2:.2f}%" y="17" text-anchor="middle" font-size="10" fill="#06121a">'
                    f'{s["seconds"]:.1f}s</text>')
    cum += w

sweep_rows = "".join(
    f'<tr{" class=best" if r["bearing"] == best["bearing"] else ""}>'
    f'<td>{r["bearing"]}°</td><td>{r["bus"]}</td><td>{r["air"]}</td>'
    f'<td><b>{r["eta"]}</b></td><td>{r["jumpFraction"]:.3f}</td>'
    f'<td>{r["cov"]:.2f} <span class=dim>({round(r["cov"]*36)}/36)</span></td>'
    f'<td>{r["strategy"]}</td><td class=dim>{r["checked"]:,}</td></tr>'
    for r in sorted(rows, key=lambda r: r["eta"]))

loot_rows = "".join(
    f'<tr><td>{k.replace("_", " ")}</td><td>{v["routes"][0]["counts"]["chest"]}</td>'
    f'<td>{v["routes"][0]["counts"]["ammo"]}</td><td>{v["routes"][0]["visits"]}</td>'
    f'<td><b>{v["routes"][0]["score"]}</b></td><td>{v["routes"][0]["distance"]}</td>'
    f'<td>{v["routes"][0]["budget"]}</td><td class=dim>{v["routes"][0]["eligible"]}/{v["routes"][0]["candidates"]}</td></tr>'
    for k, v in loot.items() if v.get("routes"))

param_rows = ""
seen = {}
for p in probes:
    if p.get("eta") is None:
        continue
    seen.setdefault(round(p["eta"], 3), 0)
    seen[round(p["eta"], 3)] += 1
param_summary = (f'<p class="note">38 variantes de <code>p</code> con resultado: '
                 f'<b>{len(seen)}</b> valores distintos de ETA en total. Cambiar busHeight, busSpeed, '
                 f'glideV, glideH, deploy, cutCooldown, rediveV, reopenAGL, scanZ o redeployH '
                 f'devuelve el mismo <code>eta</code>, las mismas fases y el mismo <code>path</code>. '
                 f'El servidor valida <code>p</code> y después usa los valores del asset.</p>')

html = f"""<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>LandingTutorial Copilot v2 · ingeniería inversa</title>
<style>
 *{{box-sizing:border-box}}
 body{{margin:0;padding:34px 40px 60px;background:#0b1116;color:#dbe6e1;
   font:15px/1.55 ui-sans-serif,system-ui,"Segoe UI",Roboto,sans-serif}}
 h1{{font-size:27px;margin:0 0 6px;letter-spacing:-.3px}}
 h2{{font-size:17px;margin:34px 0 10px;color:#9fe8c8;font-weight:650}}
 h3{{font-size:13px;margin:20px 0 6px;color:#7fb0ff;text-transform:uppercase;letter-spacing:.08em}}
 p{{margin:8px 0;max-width:88ch}} .dim{{color:#7d8f88}} code{{background:#141d24;padding:1px 5px;border-radius:4px;font-size:12.5px;color:#a8e6cf}}
 .sub{{color:#7d8f88;font-size:13.5px;margin-bottom:22px}}
 .grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:10px;margin:14px 0}}
 .kpi{{background:#111a21;border:1px solid #1e2b34;border-radius:10px;padding:11px 13px;min-width:0}}
 .kpi span{{display:block;font-size:10.5px;letter-spacing:.05em;text-transform:uppercase;color:#7d8f88}}
 .kpi b{{display:block;font-size:18px;line-height:1.25;color:#eaf6f0;font-weight:600;word-break:break-word}}
 .kpi small{{display:block;margin-top:3px;color:#7d8f88;font-size:11px;line-height:1.35}}
 table{{border-collapse:collapse;width:100%;margin:10px 0 6px;font-size:13px}}
 th,td{{text-align:left;padding:6px 9px;border-bottom:1px solid #1b262e}}
 th{{color:#8aa19a;font-size:11px;text-transform:uppercase;letter-spacing:.05em;font-weight:600}}
 tr.best td{{background:#0f2a20}} td b{{color:#9fe8c8}}
 .two{{display:grid;grid-template-columns:1fr 1fr;gap:26px;align-items:start}}
 .card{{background:#111a21;border:1px solid #1e2b34;border-radius:12px;padding:16px 18px}}
 .note{{background:#141d24;border-left:3px solid #f0b429;padding:9px 13px;border-radius:0 8px 8px 0;font-size:13.5px;color:#cbd8d2}}
 .flow{{display:flex;gap:10px;flex-wrap:wrap;align-items:stretch;margin:12px 0}}
 .flow div{{flex:1 1 150px;background:#111a21;border:1px solid #1e2b34;border-radius:10px;padding:10px 12px;font-size:12.5px}}
 .flow div b{{display:block;font-size:12px;color:#9fe8c8;margin-bottom:3px}}
 ul{{margin:8px 0 8px 20px;padding:0}} li{{margin:4px 0;max-width:86ch}}
 .timeline{{position:relative;width:100%;height:26px;border-radius:6px;overflow:hidden;background:#101a21}}
 svg.polar{{width:100%;max-width:400px;height:auto;display:block}}
 footer{{margin-top:36px;color:#5f726b;font-size:12px;border-top:1px solid #1b262e;padding-top:12px}}
</style></head><body>

<h1>LandingTutorial «Copilot v2» · cómo calcula los mejores landings</h1>
<p class="sub">Ingeniería inversa sobre la release <b>BR CL 61084164</b>
(<span class="dim">20261207T045705Z-2ec9662ec4d6</span>) · datos medidos contra la API real,
no leídos de un tutorial</p>

<div class="grid">
  <div class="kpi"><span>Motor</span><b>servidor</b><small>calculation-api.php · cola de trabajos</small></div>
  <div class="kpi"><span>Escala del mundo</span><b>1.4645 m/px</b><small>rect 2999.26 m · colisión 2600.96 m</small></div>
  <div class="kpi"><span>Grilla de colisión</span><b>2033² @ 1.28 m</b><small>4 capas · 4 133 089 muestras</small></div>
  <div class="kpi"><span>Candidatos por consulta</span><b>{full['checked']:,}</b><small>~{full['ms']/1000:.2f} s de CPU</small></div>
  <div class="kpi"><span>Criterio de «mejor»</span><b>min ETA</b><small>bus + aire, con cobertura</small></div>
</div>

<h2>1 · Arquitectura</h2>
<div class="flow">
  <div><b>Dataset estático</b>manifest · alignment · collision(4 capas) · navigation 129² · loot 2430 · POI 14 · densidad de recursos · assets de vuelo · tiles WebP</div>
  <div><b>API de trabajos</b>POST <code>start</code> → id; <code>status</code> por polling (180 ms, deadline 180 s); <code>cancel</code>. CSRF de <code>account-api.php?action=me</code></div>
  <div><b>Solver (server)</b>barrido de puntos de salto × estrategias, física por fases, chequeos de holgura y peligros, ranking por ETA</div>
  <div><b>Cliente</b>Leaflet 2D + WebGL2 3D, tabla de markers, gráfico altura/tiempo, sin física propia</div>
</div>
<p class="note">El navegador <b>no</b> calcula vuelos: el script embebido (362 KB) solo arma el request,
hace polling y dibuja. <code>type: dropmap</code> y <code>match</code> responden
<code>401 «Sign in with Discord»</code>; <code>solve</code> y <code>loot</code> funcionan sin cuenta.</p>

<h2>2 · Modelo de vuelo</h2>
<div class="two">
 <div>
  <h3>Constantes del asset (medido)</h3>
  <table>
   <tr><th>Parámetro</th><th>Valor</th><th>Rol</th></tr>
   <tr><td>busAltitudeM</td><td>800</td><td>altura del bus</td></tr>
   <tr><td>busSpeedMps</td><td>75</td><td>velocidad del bus</td></tr>
   <tr><td>diveLateral / diveDescent</td><td>24 / 60</td><td>caída libre</td></tr>
   <tr><td>glideLateral / glideDescent</td><td>20 / 5</td><td>planeo</td></tr>
   <tr><td>redeployLateral</td><td>18</td><td>re-despliegue</td></tr>
   <tr><td>deployTraceM</td><td>100</td><td>AGL de autodespliegue</td></tr>
   <tr><td>deployLowLimitM</td><td>35</td><td>AGL mínimo de reapertura</td></tr>
   <tr><td>scanWorldZM</td><td>370</td><td>cota de escaneo</td></tr>
   <tr><td>cut cooldown</td><td>2.0 s</td><td><code>GliderRelease_Data</code></td></tr>
  </table>
  <p class="note">Cambiar cualquiera de estos valores <b>desde el formulario</b> no cambia el
  resultado: el servidor valida el payload y usa los del asset. Los sliders son cosméticos.</p>
 </div>
 <div>
  <h3>Línea de tiempo del vuelo base</h3>
  <div class="timeline">{''.join(segs)}</div>
  <p class="dim" style="font-size:12px">Bus 11.5 s · caída libre 14.2 s (798.5→106.6 m) ·
  apertura 0.8 s · planeo 1.2 s · corte 2.0 s después del despliegue · redive 2.1 s ·
  reapertura 0.7 s · planeo final 0.9 s — <b>{full['eta']:.1f} s</b> totales.</p>
  <table>
   <tr><th>Salida</th><th>Valor</th></tr>
   <tr><td>jumpFraction</td><td>{full['jumpFraction']}</td></tr>
   <tr><td>distancia / planeada</td><td>{full['distance']:.1f} m / {full['glideDistance']:.1f} m</td></tr>
   <tr><td>despliegue</td><td>z {full['deploy']['z']:.1f} m · AGL {full['agl']} m · {full['method']}/{full['strategy']}</td></tr>
   <tr><td>cobertura del destino</td><td>{full['targetCollisionAllowance']['clearBearings']}/{full['targetCollisionAllowance']['totalBearings']}
       = {full['targetCollisionAllowance']['coverage']:.2f} · goal {full['targetCollisionAllowance']['goalMet']}</td></tr>
   <tr><td>peligros de autodespliegue</td><td>{len(full['deploymentHazards']['cells'])} celdas ·
       radio {full['deploymentHazards']['radius']} m · paso {full['deploymentHazards']['step']} m</td></tr>
  </table>
 </div>
</div>

<h2>3 · Cómo elige «el mejor landing»</h2>
<p>Objetivo: <b>minimizar el ETA total</b> = tiempo de bus hasta el punto de salto + tiempo en el aire,
con la estrategia permitida de menor costo (<code>no cancel</code> / <code>immediate</code> /
<code>late</code>), sujeto a que el destino tenga aproximaciones despejadas y el corredor no
dispare autodespliegues. Mueve <code>jumpFraction</code> sobre la línea de bus y los offsets
laterales con paso fijo de 12 m.</p>

<div class="two">
 <div class="card">
  <h3>Reconstrucción del «dropmap» · 24 rumbos de bus</h3>
  <p class="dim" style="font-size:12.5px">Destino: <b>Rifted Relics</b> ({sweep['target']['x']:.0f}, {sweep['target']['y']:.0f}).
  El aire se mantiene en 18–22 s; lo que ordena la tabla es el tiempo de bus.</p>
  <svg class="polar" viewBox="0 0 380 380">
   <circle cx="{CX}" cy="{CY}" r="{R}" fill="none" stroke="#1e2b34"/>
   <circle cx="{CX}" cy="{CY}" r="{R*0.65:.0f}" fill="none" stroke="#16222a"/>
   <circle cx="{CX}" cy="{CY}" r="{R*0.32:.0f}" fill="none" stroke="#16222a"/>
   {labels}
   <polygon points="{pts}" fill="#5aa9ff18" stroke="#5aa9ff" stroke-width="1.4"/>
   {dots}
   <text x="{CX}" y="{CY-6}" text-anchor="middle" fill="#7d8f88" font-size="10">ETA por rumbo</text>
   <text x="{CX}" y="{CY+11}" text-anchor="middle" fill="#9fe8c8" font-size="13">{best['eta']}–{worst['eta']} s</text>
  </svg>
  <p class="dim" style="font-size:12px">Mejor: <b>{best['bearing']}°</b> ({best['eta']} s) ·
  peor: {worst['bearing']}° ({worst['eta']} s)</p>
 </div>
 <div>
  <h3>Ranking por ETA</h3>
  <table>
   <tr><th>Rumbo</th><th>Bus</th><th>Aire</th><th>ETA</th><th>jumpFrac</th><th>Cob.</th><th>Estrategia</th><th>Evaluados</th></tr>
   {sweep_rows}
  </table>
  <p class="dim" style="font-size:12px">La cobertura (16/36 = 0.44) es idéntica en los 24 rumbos:
  es una propiedad del <b>destino</b>, no de la línea de bus.</p>
 </div>
</div>

<h2>4 · Loot: ruta con presupuesto</h2>
<p>Por cada salida: <code>budget = direct + Σ detour</code>, tope de 12 paradas, pesos
<code>{{chest, rare, ammo, floor}}</code>. El <code>score</code> no es lineal: satura con el tope
y pondera por tipo de actor.</p>
<table>
 <tr><th>Configuración</th><th>Chest</th><th>Ammo</th><th>Paradas</th><th>Score</th><th>Distancia</th><th>Budget</th><th>Elegibles/candidatos</th></tr>
 {loot_rows}
</table>

<h2>5 · Estadísticas que publica</h2>
<div class="two">
 <div>
  <h3>Por vuelo</h3>
  <table>
   <tr><th>Campo</th><th>Qué mide</th></tr>
   <tr><td>eta / bus</td><td>segundos totales / segundos de bus</td></tr>
   <tr><td>freefall / glide</td><td>caída libre y planeo</td></tr>
   <tr><td>distance / glideDistance</td><td>metros totales y planeados</td></tr>
   <tr><td>jumpFraction</td><td>posición del salto sobre la línea (0–1)</td></tr>
   <tr><td>agl / manual</td><td>altura de despliegue y si fue manual</td></tr>
   <tr><td>sections[] / path[]</td><td>duración por fase y traza 3D punto a punto</td></tr>
   <tr><td>targetCollisionAllowance</td><td>cobertura de aterrizaje (36 rumbos, radio 8 m)</td></tr>
   <tr><td>clearance</td><td>holgura mínima y segmentos peligrosos</td></tr>
   <tr><td>deploymentHazards</td><td>autodespliegue prematuro (lead/delay/heightGain/severity)</td></tr>
  </table>
 </div>
 <div>
  <h3>De dataset</h3>
  <table>
   <tr><th>Dato</th><th>Valor medido</th></tr>
   <tr><td>paquetes / fallos</td><td>1348 / 1348 · 0 errores · 29 sin montar</td></tr>
   <tr><td>modelos · placements · tiles</td><td>4677 · 75 209 · 312</td></tr>
   <tr><td>loot</td><td>2430 marcadores (1166 chest, 861 ammo, 393 floor, 10 rare)</td></tr>
   <tr><td>POIs</td><td>14 con altura de asset</td></tr>
   <tr><td>densidad de recursos</td><td>105² @ 25 m · madera/piedra/metal · «actores, no rendimiento»</td></tr>
   <tr><td>estado del modelo</td><td><code>provisional_runtime_transitions_unverified</code></td></tr>
  </table>
  {param_summary}
 </div>
</div>

<h2>6 · Qué portar a DropMap</h2>
<ul>
 <li><b>Calibración medida</b>: <code>1.4645 m/px</code>, origen <code>(-1413.90, -1493.82)</code>,
     dominio de colisión <code>2600.96 m</code> desde <code>(-1300.48, -1300.48)</code> @ <code>1.28 m</code>.
     Reemplaza el <code>mapSize: 2000</code> «modelo» por un valor medido.</li>
 <li><b>Modelo de vuelo</b> nuevo (<code>js/flight.js</code>): fases bus → caída libre → apertura →
     planeo → [corte → redive → reapertura] → planeo final, con las constantes del asset y
     despliegue a AGL 100.</li>
 <li><b>Búsqueda y ranking</b>: barrido de rumbos de bus × <code>jumpFraction</code> con paso
     equivalente a 12 m, ranking por ETA, poda por alcance.</li>
 <li><b>Estadísticas de validez</b>: cobertura de 36 rumbos a radio 8 m (umbral medido entre
     0.19 y 0.31 → usar 0.28) y mapa de celdas de autodespliegue prematuro.</li>
 <li><b>Loot</b> (opcional): presupuesto por desvío, tope 12 paradas, DP exacto para el orden.</li>
 <li><b>No portar</b>: los sliders de vuelo, el score interno del loot, la noción de DropMap
     multi-marker (es el mismo <code>solve</code> repetido por rumbo).</li>
</ul>
<p class="dim">Detalle completo, contrato de la API y pseudocódigo:
<code>docs/landingtutorial-rea.md</code> · evidencia cruda: <code>docs/evidence/</code></p>

<footer>Medido con corridas reales contra la API el 10/12/2026 · REA (reverse-engineer-anything)
· datos del release 20261207T045705Z-2ec9662ec4d6</footer>
</body></html>"""

open(OUT, "w", encoding="utf-8").write(html)
print("escrito", OUT, len(html), "bytes")
