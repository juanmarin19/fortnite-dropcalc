# Gapless «Fortnite Drop Map» — cómo funciona y de dónde salen sus métricas

Análisis de ingeniería inversa sobre `https://gapless.gg/es/tools/fortnite-map`
(mapa **Vega**, release **44.00**, 2026-12-05). Evidencia cruda en
`docs/evidence/gapless/`.

Convención: **medido** = leído del código o del backend real · **derivado** =
calculado a partir de lo medido · **modelo** = decisión de diseño de ellos.

---

## 0. La diferencia de fondo con LandingTutorial

| | LandingTutorial Copilot | Gapless |
|---|---|---|
| Motor | servidor propio (API de trabajos) | **100 % en el navegador** |
| Física | del asset del juego (60/24 · 18/20 m/s) | **empírica**: tablas medidas de saltos de pros |
| Datos | release extraído de los paquetes | **25 279 saltos de pros** en Supabase |
| Terreno | grilla de colisión 2033² @ 1,28 m | **sin terreno**: la curva no depende del suelo |
| Lo que muestra | ETA total con cobertura de aterrizaje | plan con fases + nube real de saltos |

Gapless no simula la física: **mide a los profesionales y ajusta tablas**.

---

## 1. Arquitectura (medido)

- Sitio **Astro** con islas; la herramienta vive en `fortnite-map.astro_*.js`
  (39 KB) y sus módulos:
  `pro-drops` (7,5 KB, **física + dataset**), `fortnite-drop` (73 KB, POIs/tiles/UI),
  `maps` + `vega` / `crossbones` (config por mapa), `dropmap-reload` (variante Reload).
- Mapa: tiles WebP `https://gapless.gg/games/fn-tiles-reload/vega/{z}/{x}/{y}.webp?v=8`,
  `maxZ 6`, 256 px, `rev 8`. 14 POIs con coordenadas normalizadas.
- Proyección (**medido**): mundo de **299 926 cm = 2 999,26 m** con offset
  `(8 500, 508)`; normalizado `x = (x_cm − 8500)/299926 + 0,5`. Es **la misma
  extensión** que el `alignment.json` de LandingTutorial.
- Backend: **Supabase** (`xphjqfqjiyjpmvwmglyc.supabase.co`) con dos RPC:
  - `get_pro_drops(p_season, p_regions, limit, offset)` → saltos de pros.
  - `get_pro_track(p_session, p_account)` → la **trayectoria** de un salto:
    `[t, x_cm, y_cm, z_m, glider 0|1]` (~43 puntos por salto).
  Flag `DROPMAP_PRO_DROPS_ENABLED = true` en `fn_settings` (**medido**, 200 OK).
  El CORS solo acepta el origen `gapless.gg` (desde otro origen: `origin_not_allowed`).
  El cliente pide **temporada 42** fija y regiones `{EU, NAC, NAW}`.

---

## 2. El modelo: cinco tablas, cero física

Todo está en `pro-drops.js`. Los presets son objetos con la misma forma:

```js
{ busSpeedMs, curve, maxReachM, phases, lastKind, gliderOpenM?, proLead?, timing? }
```

### 2.1 `curve` — distancia de vuelo → tiempo en el aire (medido)

18 puntos, interpolación lineal (`function n(dist, physics)`):

| m | 0 | 250 | 450 | 650 | 850 | 1050 | 1250 | 1450 | 1650 |
|---|---|---|---|---|---|---|---|---|---|
| s | 16,5 | 18,3 | 23,9 | 34,7 | 45,9 | 56,8 | 67,8 | 79,3 | 89,7 |

Consecuencia: **el tiempo no depende de la altura del terreno ni del POI**, solo de
la distancia. Y el piso es 16,5 s (caída desde el bus hasta el suelo).

### 2.2 `phases` — reparto del vuelo en cuatro tramos (medido)

17 filas `[distancia, a, b, c]`, con las fracciones del **tiempo de vuelo**:
`caída [0,a] → planeo [a,b] → caída [b,c] → descenso final [c,1]`
(`lastKind: 'drop'` en BR, `'glide'` en Reload). Ejemplos derivados:

| Distancia | Vuelo | Caída | Planeo | Caída 2 | Descenso final | Abre a | Cierra a |
|---|---|---|---|---|---|---|---|
| 100 m | 17,1 s | 10,0 s | 3,0 s | 2,7 s | 1,5 s | 58 m | 76 m |
| 452 m | 24,0 s | 19,2 s | 1,2 s | 2,6 s | 1,0 s | 361 m | 384 m |
| 786 m | 42,2 s | 12,4 s | 12,0 s | 16,3 s | 1,5 s | 231 m | 454 m |
| 1 662 m | 89,7 s | 0,0 s | 72,7 s | 16,1 s | 0,9 s | 0 m | 1 346 m |

Eso explica el texto del sitio: *«los pros siguen en caída libre hasta que abren el
planeador (~105 m del suelo)»* — abren tarde, planean poco y **cierran** para caer.
Por encima de ~1 100 m el reparto se invierte: abren al salir del bus y planean casi todo.

### 2.3 Constantes por mapa (medido)

| Preset | `busSpeedMs` | `maxReachM` | `gliderOpenM` | `lastKind` |
|---|---|---|---|---|
| BR live (default) | **75** | **1 700** | **105** | drop |
| Reload (Isla Pesadilla) | 54,6 | 780 | — | glide |
| Variante con `timing` | 53,9 | 1 170 | — | glide |

`maxReachM 1700` no es arbitrario: el salto más largo del dataset mide **1 661,8 m**
(derivado de las 3 581 filas).

### 2.4 `proLead` — dónde saltan los pros según el corrimiento lateral (medido)

Para cada distancia del destino a la línea de bus (25…1 150 m) guarda tres valores
en metros **respecto del punto más cercano de la línea**: desde / mediana / hasta.
BR: a 250 m de la línea, los pros saltan entre 200 m antes y 113 m antes del punto
más cercano (mediana 158 m antes). Reload: 92/71/53 m antes.

### 2.5 `timing` — tiempos absolutos por fase (medido, solo en una variante)

`[distancia, t_caída, t_planeo, t_descenso]` — a 450 m: 7,2 / 3,6 / 2,0 s. Es la
versión "no interpolada" de `phases`, para el mapa que la usa.

---

## 3. Cómo consigue «el mejor drop» (medido en el código)

`function s(busStart, busEnd, target, metros, physics)`:

1. Proyecta el destino sobre la línea del bus → `foot` (punto más cercano),
   `along` (posición sobre la línea) y `off` (distancia perpendicular).
2. **Si la física trae `proLead`**: busca la mediana para ese `off`, pone el salto en
   `foot + lead` y evalúa el tiempo con `curve`. Si la distancia no entra en la
   curva → `reachable:false`.
3. **Si no** (es el caso de la página pública): **barrido de 601 posiciones** sobre la
   línea del bus (`t ∈ [0,1]`), y para cada una:
   `total = tiempo_de_bus (|lead| / busSpeed) + tiempo_de_aire (curve)`;
   se queda el mínimo. Descarta si `distancia > maxReachM`.
4. Arma las fases con `phases` (o `timing`) y devuelve
   `{jump, flightM, timeS, leadM, offsetM, reachable, prosFrom, prosTo}`.

O sea: **minimiza el tiempo total (bus + aire), no solo el aire**. El panel muestra
el tiempo de aire; el de bus queda implícito en la posición del salto.

### Corrida real del solver (importado y ejecutado desde la consola)

Bus de (0,20 · 0,75) a (0,80 · 0,25), destino (0,55 · 0,55), mapa de 2 999,26 m:

```
salto        lead −188,4 m (188 m antes del punto más cercano), offset 211 m
vuelo        283 m → 18,96 s
fases        caída 0–214 m (0–14,3 s) · planeo 214–232 m · caída 232–262 m
             · descenso final 262–283 m (17,6–19,0 s)
```

---

## 4. Las métricas (lo que muestra el panel)

| Campo del panel | Qué es realmente | De dónde sale |
|---|---|---|
| **Distancia al punto** | metros de vuelo (`flightM`) | `dist(salto, destino)` |
| **Salto del autobús** | posición del salto **en metros** respecto del punto más cercano de la línea («188 m antes») | `leadM` |
| **Planeador abierto** | «después de N m de vuelo» | `phases[1] × flightM` |
| **Planeador cerrado** | «después de N m de vuelo» | `phases[2] × flightM` |
| **Descenso final** | «N m antes del punto · ~6 s» | `(1 − phases[3]) × flightM` |
| **Tiempo de aterrizaje** | segundos **en el aire** (sin el bus) | `curve(flightM)` |
| *extra* velocidad del bus | 75 m/s (54,6 en Reload) | `busSpeedMs` |
| *extra* «planeador ~105 m» | altura a la que abren | `gliderOpenM` |

Los redondeos también son medidos: las distancias se redondean a decenas de metro
(`Math.round(x/10)*10`) y el tiempo a una decimal.

---

## 5. De dónde salen las estadísticas (backend real, medido)

`rpc/get_pro_drops(p_season=42, p_regions={EU,NAC,NAW})`, leído hoy:

| Dato | Valor |
|---|---|
| filas (saltos) | **3 581** |
| partidas (`session_id`) | 137 |
| cuentas | 543 |
| eventos | FNCS Solos Heats · FNCS Solos LCQ · Champion Teal Knight FNCS Cup · FNCS Solos LCQ Final |
| POIs distintos | 34 |
| spots distintos (cubetas de 5 m) | **1 940** |
| distancia salto→destino | p10 204 m · **mediana 452 m** · p90 1 027 m · máx 1 662 m |

Top POIs por cantidad de pros: `OVERRIDE CONSOLE` 441 · `NIGHTMARE NEIGHBORHOOD` 250 ·
`GREEN HILL ZONE` 213 · `LIFTY LODGE` 168 · `SHAKEN SANCTUARY` 161.

Esquema de fila: `session_id, account_id, display_name, power_rank, poi, placement,
jump_x, jump_y, landing_x, landing_y, event_name, region, bus_start_x/y, bus_end_x/y`
(coordenadas en **cm**). Esquema de trayectoria: `[t, x, y, z, glider]`.

Lo que publicita el sitio (no verificable fila a fila, sí su orden de magnitud):
25 279 saltos en 1 649 partidas de copa en Crossbones · 9 414 saltos de torneo en el
mapa actual · 661 saltos en 30 partidas de la Slender Man Cup (Reload) · 18 448
aterrizajes para la nota de que cerrar el planeador bajo 105 m no agrega daño.

---

## 6. El «dropmap» en pantalla

Tres capas, ninguna es un heatmap calculado:

1. **Nube de saltos reales**: cada salto del dataset dibujado como punto blanco
   (`jump → land`), con la trayectoria completa al pasar el mouse (43 puntos con
   altura y estado del planeador).
2. **Spots agrupados**: los puntos se agrupan en celdas y se escribe el **conteo**
   («12 pros aterrizan acá»).
3. **El plan** del destino elegido: línea de bus, salto, fases de colores
   (caída roja, planeo amarillo, descenso final punteado) y el panel de métricas.

No hay optimización sobre todo el mapa: el «mejor dropmap» es la **densidad
observada** de pros + el plan óptimo **para el destino que el usuario marca**.

---

## 7. Límites y cosas a tener en cuenta

1. **Sin terreno**: la curva es agregada; no distingue un techo, una loma ni el agua.
   Un destino en un edificio alto o en el borde del mapa se evalúa igual.
2. **La temporada del cliente está fija en 42**; si el backend cambia de temporada,
   la capa de pros queda vacía (el plan sigue funcionando: usa solo las tablas).
3. **`proLead` no se usa en la página pública**: el salto sale del barrido de 601
   posiciones, no de «donde saltan los pros». La tabla existe para otras vistas.
4. **El panel no muestra ETA total**: muestra tiempo de aire. Dos drops pueden tener
   el mismo «Tiempo de aterrizaje» y distinto tiempo de bus.
5. CORS cerrado a su origen y backend sin export: para reproducir hay que rehacer las
   tablas con las trayectorias (`get_pro_track`), no se pueden bajar de un JSON.
6. Los tiles son de su CDN (`/games/fn-tiles-reload/…`); no se redistribuyen.

---

## 8. Qué se portó a este repo

Implementado como tercer modelo de la calculadora (`Modelo → Gapless (empírico)`):

| Archivo | Qué tiene |
|---|---|
| `gapless.js` | las cinco tablas + `solveGapless()` (replica el barrido del sitio: recorta la recta al mapa, 601 muestras, minimiza bus + aire) |
| `app.js` | despacho del modelo y filas del panel (salto en metros, fases en metros, descenso final) |
| `index.html` | opción en el selector y carga del módulo |
| `tools/verify-gapless.cjs` | paridad con el solver del sitio: 283 m · 18,96 s · salto 188,4 m antes · fases 214/232/262 m |

## 9. Qué más convendría portar (pendiente)

De LandingTutorial ya portamos física del asset y fases. De Gapless lo que aporta
valor y **no** duplica:

1. **Tabla `distance → air time` como modo «empírico»**: con ~20 puntos y una
   interpolación lineal reproduces sus tiempos (±1 s en 100–1 700 m) sin simular
   nada. Sirve como modo alternativo en `flight.js` (`MODEL = 'gapless'`).
2. **Reparto de fases por distancia** (`phases`): da los instantes de abrir/cerrar el
   planeador y el descenso final, sin física.
3. **El truco del descenso final**: cerrar el planeador bajo ~105 m y caer
   (~6 s en vez de ~11 s planeando). Es gratis de implementar y explica media docena
   de segundos en drops largos.
4. **Nube de saltos reales** si se consiguen datos propios: conteo por spot y
   ranking de POIs, más el trazo de trayectorias.
5. **`maxReachM`**: tope de alcance para no ofrecer drops imposibles.

Lo que **no** conviene copiar: la ausencia de terreno (nuestro DropMap sí tiene
alturas), y el panel sin ETA total.
