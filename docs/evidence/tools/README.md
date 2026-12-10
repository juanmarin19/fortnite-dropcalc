# Sondas del solver de landingtutorial.com (reproducibles)

Requieren dos archivos que no se versionan (son de sesión):

```bash
# 1) cookie anónima + token CSRF
curl -s -c jar.txt "https://www.landingtutorial.com/copilot-v2/account-api.php?action=me" -o me.json
python -c "import json;open('csrf.txt','w').write(json.load(open('me.json'))['csrf'])"
```

Luego, desde esta carpeta:

| Script | Qué hace |
|---|---|
| `probe_solver.py` | 38 variantes de parámetros contra `solve` → `probes.json` |
| `probe2.py` | validaciones de payload + 36 destinos (coverage→goalMet) + fases |
| `probe4.py` | demuestra que `p` se ignora + barrido de loot por pesos/detour |
| `sweep.py` | 24 rumbos de bus contra un POI → reconstruye el ranking de landings |
| `make_report.py` | regenera `docs/landingtutorial-report.html` desde la evidencia |

Los scripts leen `data/alignment.json` y `data/collision/manifest.json` del release
(y `data/poi.json` para el barrido). En este repo esas copias están en
`docs/evidence/` (`alignment.json`, `collision-manifest.json`, `poi.json`): copialas a un
`data/` local o ajustá las rutas.
Reemplazá `REL` en `probe_solver.py` cuando cambie el build.
