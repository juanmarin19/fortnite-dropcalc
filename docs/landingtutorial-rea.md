# LandingTutorial «Copilot v2» — cómo funciona y qué estadísticas usa

Análisis de ingeniería inversa sobre `https://www.landingtutorial.com/copilot-v2/`
(release **BR CL 61084164**, id `20261207T045705Z-2ec9662ec4d6`).

Convención de este documento (la misma del proyecto):
**medido** = sale de un dato o respuesta real, con evidencia adjunta ·
**derivado** = calculado a partir de lo medido · **modelo** = decisión de diseño.

Evidencia cruda en `docs/evidence/` (`solve_result.json`, `bearing_sweep.json`,
`probes.json`, `cov_grid.json`, `probe4.json`, `app-inline.js`).

---

## 0. Resumen en una línea

El sitio **no calcula landings en el navegador**: sirve un *dataset estático*
extraído de los paquetes del juego (terreno, colisión, loot, POI, densidad de
recursos y parámetros de vuelo) y resuelve todo contra una **API de trabajos
asíncronos** (`calculation-api.php`) que devuelve, por cada destino y cada línea
de bus, un vuelo completo con tiempos por fase, puntos de despliegue/corte/
reapertura, cobertura de aterrizaje y peligros de autodespliegue. El «mejor
landing» es el que **minimiza el ETA total** (bus + aire) cumpliendo umbrales de
seguridad de aterrizaje.

---

## 1. Arquitectura (medido)

| Capa | Qué es | Evidencia |
|---|---|---|
| Datos | árbol estático `data/br/current.json` → `releases/<id>/…` | 200 OK, `data/br/current.json` |
| Motor | **servidor**: `POST calculation-api.php?action=start|status|cancel`, JSON, `X-CSRF-Token` de `account-api.php?action=me` | llamadas reales aceptadas (200) |
| Cliente | Leaflet 2D + renderer 3D WebGL2, sin lógica de vuelo | `inline0` (362 KB), `vendor/…/leaflet.js` |
| Gating | `type: dropmap` y `type: match` → `401 "Sign in with Discord to access dropmaps."` | sonda directa |
| Cache cliente | `localStorage`: `landinglab-session-v1:<mode>:<release>`, `landinglab-drop-account-v1:<demo|discord>:…` | código |

### Contrato de la API (medido)

`start` → `{id, status}`; `status` → `{id, status: queued|running|done|error,
progress:{stage,done,total}, result, error}`; `cancel` → `{id}`.

Cuerpo (`solve`) — todos los campos medidos salvo los marcados:

```jsonc
{
  "mode": "br", "release": "…", "dataset": "island",
  "querySurface": "simple_surface|complex_surface|terrain",
  "type": "solve",                                  // solve | dropmap | match | loot | sample
  "target": { "x": 85.73, "y": 5.81, "offset": 0 }, // world m; offset = altura relativa (m)
  "start":  { "x": -874.03, "y": -534.05 },         // entrada de la línea de bus
  "end":    { "x": 1045.5,  "y": 455.7 },           // salida
  "p": { …20 parámetros de vuelo + strategyMask, verticalClearance, dangerClearance },
  "bearings": 24, "markerLimit": 6, "includeZones": false,
  "coarse": 12, "jumpStep": 12, "offsetStep": 100,  // resolución de búsqueda
  "optimize": true, "mapBounds": { …island }
}
```

Validaciones del servidor (medido, mensajes literales):

| Regla | Mensaje |
|---|---|
| `jumpStep` y `coarse` **solo** aceptan `12` | `Invalid search resolution` |
| `strategyMask` debe incluir «no cancel» (bit 1) y ser coherente con `cutMode` | `Glider strategy settings disagree. Refresh the page.` |
| máscara vacía | `Enable at least one valid glider strategy. Automatic deployment only requires no cancel.` |
| `diveMax < rediveV` u otro rango inválido | `Invalid flight parameters` |
| `dataset`/`querySurface` fuera del release | `Invalid calculation request` |
| sin sesión | `Session expired. Refresh the page.` |

---

## 2. Dataset (medido)

`manifest.json` del release:

- esquema `landingtutorial-data-v2`, estado **`candidate_dataset_with_limitations`**
- mapa `++Fortnite+Release-44.00-CL-61084164_zs.usmap`, sha256 `06c2cefe…13ad`
- raíz `FortniteGame/Plugins/GameFeatures/Vega_Map/Content/Maps/Vega_Terrain.Vega_Terrain`
- objetos: `LM10-packed`, **4677 modelos**, **75 209 placements**, **312 tiles**, LOD0–LOD3
- cobertura de extracción: **1348/1348 paquetes**, 0 exports fallidos, 0 errores, **29 archivos sin montar**

### 2.1 Escala y origen del mundo (¡dato calibrado!)

`alignment.json`: `pixel_to_world_m = [[1.464482421875,0,-1413.8978],[0,1.464482421875,-1493.8178],[0,0,1]]`,
imagen 2048×2048.

- **1.4645 m por píxel** (medido) → el rect del minimapa mide **2999.26 m** de lado.
- Origen del rect: `(-1413.90, -1493.82)`.
- La **grilla de colisión** está inset: origen `(-1300.48, -1300.48)`, `2033×2033` celdas,
  `1.28 m` de paso → **2600.96 m** de lado útil.

→ Para DropMap esto reemplaza el `mapSize: 2000` («modelo») por un valor **medido**:
`mapSize = 2601 m` (dominio de colisión) con origen `(-1300.48, -1300.48)`.

### 2.2 Capas por celda

| Archivo | Contenido | Formato |
|---|---|---|
| `collision/manifest.json` | 4 capas: `terrain`, `simple_query`, `complex_query`, `collision_upper`; 4 133 089 muestras válidas cada una | grilla 2033² @ 1.28 m |
| `display/navigation.f32.gz` | altura de navegación 129² (para el solver y el raycast del cliente) | float32 gzip |
| `display/loot.json` | **2430** marcadores `{x,y,z,kind,type}`: chest 1166, ammo 861, warmup/floor 393, rare 10 | JSON |
| `display/poi.json` | **14** POIs con `z` de asset | JSON |
| `gameplay/harvest-density/manifest.json` | densidad de recursos 105² @ 25 m, canales `wood|stone|metal`, `uint32 LE`, unidad «actores detectados por celda de 625 m², **no** rendimiento» | manifest + bin |
| `flight-…-r1.json` | parámetros de vuelo del build | JSON |
| `textures/8192/…` | tiles WebP por nivel (0–3, 4×4 en el nivel 3) | WebP |

---

## 3. Modelo de vuelo

### 3.1 Constantes (medido en `flight-*.json`, estado `asset_value_not_runtime_validated`)

| Clave | Valor | Uso |
|---|---|---|
| `busAltitudeM` | 800 | altura del bus |
| `busSpeedMps` | 75 | velocidad del bus |
| `diveLateralMps` | 24 | deriva lateral en caída libre |
| `diveDescentMps` | 60 | descenso máximo en caída libre |
| `glideLateralMps` | 20 | avance lateral planeando |
| `glideDescentMps` | 5 | descenso planeando |
| `redeployLateralMps` | 18 | lateral al re-desplegar |
| `redeployDescentMps` | 5 | descenso al re-desplegar |
| `deployTraceM` | 100 | **AGL de autodespliegue** |
| `deployLowLimitM` | 35 | AGL mínimo de reapertura |
| `scanWorldZM` | 370 | cota de escaneo de colisión bajo el vuelo |
| `openingVelocityBlend` | 0.3 | mezcla de velocidad en la apertura |
| `slowDownPerSecRaw` | 3000 | desaceleración cruda de la apertura |
| `glider_cut.initialCooldownSeconds` | **2.0 s** | cooldown del corte de planeo (`GliderRelease_Data.uasset`) |

El propio dataset avisa: `solver_model_status: provisional_runtime_transitions_unverified`
y `physicsVersion: 44.00-replay-v2.0`, `directionalEnvelope: "provisional sampled bands"`.

### 3.2 Fases y línea de tiempo (medido, corrida base)

`path[]` (42 puntos, `{x,y,z,t,phase,downSpeed}`) usa estas fases:
`jump → approach → deploy → reopening → open → cut → redive → reopen → reopening → reopened → land`.

`sections[]` (segundos desde el salto):

| Tramo | s | Nota |
|---|---|---|
| Bus | 11.52 | hasta el punto de salto |
| Freefall | 14.20 | 798.5 → 106.6 m (≈48.7 m/s medios) |
| Glider opening | 0.77 | apertura (`openTime` 1 s) |
| Glide | 1.23 | planeo hasta el corte |
| Redive | 2.10 | caída con planeo cerrado |
| Redeployment | 0.67 | reapertura |
| Final glide | 0.86 | 9.55 m → 5.24 m (target) |

Chequeos de consistencia (derivado): `airborne = 19.83 s = suma de las 6 fases`;
el despliegue ocurre a **AGL 100** (`deploy.z 106.55 − target.z 5.24 ≈ 101.3`);
el corte cae **2.00 s después del despliegue** = cooldown del asset; `glideDistance 92.78 m`
en 5.63 s ≈ **16.5 m/s** laterales (dentro de 18–20 del asset).

### 3.3 Parámetros que el cliente expone (20)

`busHeight, busSpeed, diveH, diveMin, diveMax, glideH, glideV, deploy (AGL),
scanZ, openTime, openLoss, openDistance, cutCooldown, closeTime, rediveRamp,
rediveV, reopenTime, reopenAGL, redeployH` + `cutMode`, `strategyMask`
(`1` = No cancel, `2` = Immediate cancel, `4` = Late cancel), `autoOnly`,
`verticalDive`, `verticalClearance`, `dangerClearance`.

**Hallazgo importante (medido, 26 variantes):** el servidor **valida `p` pero lo
ignora** para el vuelo. Cambiar `busHeight` (500/1200), `busSpeed` (54/100),
`glideV` (1/3/10), `glideH` (5/10/40), `deploy` (50/200), `cutCooldown` (0.5/5),
`rediveV` (20/60), `reopenAGL` (10/80), `scanZ` (200/600) o `redeployH` (10/30)
devuelve **exactamente** el mismo `eta`, las mismas fases y el mismo `path`.
Solo cambian el resultado: geometría (target/start/end), `querySurface`
(otra capa de colisión → otra cobertura), `strategyMask` (qué estrategias se
prueban) y `dangerClearance` (marcado de peligros). Los valores de vuelo
efectivos salen del **asset del release**, no del formulario.

---

## 4. Cómo encuentra «el mejor landing»

### 4.1 Objetivo

Minimizar **ETA = tiempo de bus hasta el punto de salto + tiempo en el aire**,
y entre las estrategias permitidas quedarse con la de menor ETA:

- `strategy`: `traditional` (sin corte) · `immediate` (corte apenas se abre) · `late` (corte tardío)
- `method`: `cut` (corte + redespliegue) · `traditional` (planeo continuo)

Prueba de que el criterio es el ETA total y no solo el aire: en el barrido de 24
rumbos, el tiempo en el aire queda casi constante (17.9–22.2 s) y **lo que ordena
la tabla es el tiempo de bus** hasta el punto de salto (9.97–26.36 s). El solver
mueve `jumpFraction` (0–1 sobre la línea de bus) para llegar antes.

### 4.2 Espacio de búsqueda y costo (medido)

- `jumpFraction` sobre la línea de bus × offsets laterales × 3 estrategias.
- `checked` = candidatos evaluados: **33 413** (centro de la isla), 1 826–15 359
  cerca de los bordes; `improved` = cuántos mejoraron al refinar.
- Piso de resolución fijo: `coarse = jumpStep = 12 m`, `offsetStep = 50/100/150/200 m`
  según `bearings` (36/24/16/8).
- Costo por consulta: **~0.8–1.1 s** de CPU del servidor; el cliente hace polling
  cada 180 ms con deadline de 180 s.

### 4.3 Restricciones de validez (medido en la respuesta)

| Estadística | Qué mide | Umbral / estructura |
|---|---|---|
| `targetCollisionAllowance` | fracción de aproximaciones despejadas alrededor del destino | `radiusM 8`, `totalBearings 36`, `clearBearings`, `coverage`, `goalMet` |
| `clearance` | holgura vertical por segmento | `threshold 8 m`, `min`, `dangers[]` (34 segmentos) |
| `deploymentHazards` | celdas que provocarían **autodespliegue prematuro** si te desviás del corredor | `radius 8`, `scanRadius 10`, `step 1.28`, `cells[]` con `lead/delay/heightGain/severity`, `groups[]` |
| `agl` / `manual` | altura y modo de despliegue efectivos | auto si AGL ≥ 100 |

`goalMet` medido: `coverage 0.194` (7/36) → **false**; `0.305` (11/36) en adelante → **true**.
El corte exacto queda entre 0.194 y 0.305.

### 4.4 Reconstrucción del «dropmap» (gated, sin login)

`type: dropmap` (la tabla de «markers» con los mejores landings) exige Discord.
Lo reconstruí barriendo 24 rumbos de bus contra un POI fijo (`Rifted Relics`,
`(277.3, −117.6)`) — `docs/evidence/bearing_sweep.json`:

| Rumbo | Bus (s) | Aire (s) | **ETA (s)** | jumpFrac | cobertura | estrategia |
|---|---|---|---|---|---|---|
| 165° | 12.12 | 17.86 | **29.98** | 0.338 | 0.44 | immediate |
| 180° | 9.97 | 20.50 | 30.47 | 0.288 | 0.44 | immediate |
| 150° | 13.51 | 18.47 | 31.99 | 0.338 | 0.44 | immediate |
| 195° | 13.02 | 20.35 | 33.36 | 0.363 | 0.44 | immediate |
| 105° | 13.02 | 20.37 | 33.38 | 0.363 | 0.44 | immediate |
| 315° | 26.36 | 18.47 | 44.83 | 0.538 | 0.44 | immediate |

Dos conclusiones: (a) el ranking es **ETA total por dirección de bus**;
(b) la cobertura (0.44 = 16/36) es una propiedad **del destino**, no de la línea
de bus — se mantiene idéntica en los 24 rumbos.

---

## 5. Estadísticas que usa (inventario completo)

### 5.1 Salida del solver por vuelo (`solve` / cada marker de `dropmap`)

| Campo | Significado |
|---|---|
| `eta` | segundos desde que aparece el bus hasta el aterrizaje |
| `bus` | segundos de bus hasta el punto de salto |
| `freefall`, `glide` | segundos de caída libre y de planeo (post-apertura) |
| `jumpFraction` | posición del salto sobre la línea de bus (0–1) |
| `distance`, `glideDistance` | metros totales y metros planeados |
| `jump/deploy/opened/target` | puntos 3D de la traza (`z` = altura de mundo) |
| `agl`, `manual` | altura sobre el terreno en el despliegue y si fue manual |
| `method`, `strategy` | `cut|traditional` · `traditional|immediate|late` |
| `cut`, `reopen`, `cuts[]` | instantes y posiciones de corte/reapertura (uno por corte) |
| `path[]` | traza completa con fase y velocidad de descenso por punto |
| `sections[]` | duración de cada fase |
| `targetCollisionAllowance` | cobertura de aterrizaje (36 rumbos, radio 8 m) |
| `clearance` | holgura mínima y segmentos peligrosos |
| `deploymentHazards` | celdas de autodespliegue prematuro (severidad `major|minor`) |
| `physicsVersion`, `physicsNotes` | versión del modelo y notas (`deployDownSpeed`, `maxLowGlideSpeed`, `reopenMarginM`, `cutCount`) |
| `checked`, `improved`, `ms` | candidatos evaluados, mejoras, costo |

### 5.2 Métricas que muestra la UI

«Jump to landing» (s) · «Freefall / after open» (s) · «Deployment» (Auto-deploy /
Manual N m) · «Cut after deploy» (incluye apertura y «fully open») ·
«Reopen after cut» (incluye cierre y caída) · duraciones de fase ·
«Surface clearance checked for every flight segment» + aviso de zonas rojas de
autodespliegue prematuro · tabla de markers: `MARKER`, `EXAMPLE FLIGHT` (s),
`DEPLOYMENT` (estrategia + despliegue).

### 5.3 Ruta de loot (`type: loot`, incluye el objetivo «DropLoot»)

Entrada: `target` (inicio de ruta), `exits[]` `{x,y,detour,routeStart}`, pesos
`{chest, rare, ammo, floor}` ∈ {0,1}. Máx. **12 paradas** por ruta (el cliente
reordena con un DP exacto sobre subconjuntos — Held-Karp, hasta 12 nodos).

Salida por ruta: `points[]` (polilínea con los desvíos), `visits[]`
`{x,y,z,kind,type,uncertain}`, `counts`, `distance`, `direct`, **`budget = direct + Σ detour`**,
`score`, `eligible`, `candidates`, `radius 8`, `terrainProfile.runs[]`.

Medido (mismo destino, dos exits):

| Pesos | detour | visits | counts | score | distance / direct / budget |
|---|---|---|---|---|---|
| todo | 50 | 8 | 4 chest + 4 ammo | **11.65** | 209.9 / 161.5 / 211.5 |
| solo chest | 50 | 5 | 5 chest | 9.30 | 210.3 / 161.5 / 211.5 |
| solo ammo | 50 | 5 | 5 ammo | 4.30 | 203.8 / 161.5 / 211.5 |
| nada | 50 | 0 | — | 0 | 161.5 / 161.5 / 211.5 |
| todo | 200 | 12 | 7 chest + 5 ammo | **18.65** | 255.8 / 161.5 / 361.5 |
| todo | 500 | 12 | 7 chest + 5 ammo | 18.65 | 255.8 / 161.5 / 661.5 |

El `score` **no** es lineal en la cantidad: satura con el tope de 12 paradas y
pondera por tipo de actor (`Tiered_Chest_Athena_C` ≠ `AlwaysSpawn_NormalChest_C`,
y `visits[].uncertain` marca candidatos dudosos). Los pesos exactos por tipo son
internos del servidor.

### 5.4 Métricas de dataset (no del solver)

Cobertura de extracción (1348 paquetes, 29 archivados sin montar), densidad de
recursos por celda de 625 m² y por material (madera/piedra/metal, «actores
detectados», **no** rendimiento), conteo de objetos/placements, `coverage` de la
grilla de colisión.

---

## 6. Límites y cosas que no conviene copiar

1. **El formulario de parámetros es cosmético** en el servidor: los sliders no
   alteran el resultado (ver §3.3). Si querés parámetros reales, hay que
   implementar el modelo del lado cliente.
2. **Resolución de búsqueda fija** (`12 m`); no se puede pedir más fino.
3. **`strategyMask` obliga a incluir «no cancel»**: el servidor necesita la línea
   base de planeo continuo para comparar.
4. **DropMaps y match están detrás de Discord**: la tabla de «mejores landings»
   multi-marker no es accesible sin cuenta.
5. **Modelo provisional**: el propio dataset dice que las transiciones de vuelo
   no están validadas en partida, y que las alturas de colisión son candidatas
   muestreadas (la geometría fina se pierde).
6. En mi carga inicial el cliente mostró «Copilot could not load the island.
   Failed to fetch» mientras **todos** los endpoints de datos respondían 200
   (`objects/manifest.json` = 3.0 MB): fue un fetch abortado del lado cliente,
   no un dataset roto.

---

## 7. Plan de portabilidad a DropMap

Estado actual del repo: `msize 2000` (modelo), grilla 2048² de altura, capas
`surface/water/normal`, y un scorer de *puntos de aterrizaje* por pesos
(distancia/elevación/pendiente/suelo/costa/distribución). **No hay modelo de
vuelo ni línea de bus**: eso es exactamente lo que aporta Copilot.

### Fase 1 — Calibrar el mundo (medido, 1 archivo)

En `js/config.js`:

```js
export const WORLD = {
  // medido: alignment.json de la release CL 61084164
  mPerPixel: 1.464482421875,          // rect de minimapa 2048 px → 2999.26 m
  origin: { x: -1413.8977587890627, y: -1493.8177587890625 },
  // medido: collision/manifest.json (dominio de colisión, inset)
  collision: { x: -1300.48, y: -1300.48, size: 2600.96, step: 1.28, n: 2033 },
};
```

`mapSize: 2000` pasa a `2600.96` **medido** (o 2999.26 si preferís el rect visual;
son dominios distintos: colisión vs textura).

### Fase 2 — Superficie de colisión y holgura

Ya tenés altura por píxel; falta la noción de **holgura vertical sobre el terreno**
en un punto y la de **corredor**: muestrear 36 rumbos a radio 8 m alrededor del
destino y contar cuántos quedan despejados ⇒ `coverage` y `goalMet`
(umbral medido entre 0.19 y 0.31; usá 0.28).

### Fase 3 — Modelo de vuelo (`js/flight.js`, nuevo)

Constantes medidas del asset (§3.1) y una función pura:

```
plan(jump, target, z_target) ->
  fases: {bus, freefall, opening, glide, [cut, redive, reopen], finalGlide}
  puntos: jump, deploy(AGL 100), open, cut, reopen, land
  tiempos por fase + path[]
```

Reglas observadas a respetar:
`deploy` a AGL 100 m · corte no antes de 2.0 s desde el despliegue ·
reopening ≥ 35 m AGL · descenso de planeo 5 m/s, lateral 20 m/s (18 al re-desplegar).

### Fase 4 — Búsqueda y ranking

Para cada dirección de bus (0–345°, paso 15° como el sitio) recortar la línea
contra el dominio y barrer `jumpFraction ∈ [0,1]` con paso `12 m / largo`:

```
candidatos = jumpFrac × estrategia(no cancel | immediate | late)
válido     = coverage(target) ≥ umbral ∧ sin hazard en el corredor
ranking    = min(eta = bus(jumpFrac) + volar(jump, target))
```

Costo medido del sitio: 33 k candidatos ≈ 1 s. En JS puro, con la grilla de
129² y poda por distancia alcanzable, es del mismo orden.

### Fase 5 — Estadísticas de validez en la UI

Mostrar por marker: `Jump to landing`, `Freefall/after open`, `Deployment`,
`Cut after deploy`, `Reopen after cut`, duración por fase, `coverage` del destino
y aviso de zonas de autodespliegue prematuro (celdas con `lead/delay/heightGain`).

### Fase 6 — Loot (opcional)

`budget = direct + Σ detour` por exit, elegir visitas dentro del budget
maximizando pesos `{chest,rare,ammo,floor}`, tope 12 paradas, y ordenar con DP
exacto (ya tenés el patrón en el sitio: Held-Karp sobre bitmask ≤ 12).

### Qué NO portar

Los sliders de vuelo (no afectan al servidor real), el `score` interno del loot
(desconocido) y la noción de "DropMap" multi-marker (es solo el mismo `solve`
repetido por rumbo + límite `markerLimit`).

### Archivos a tocar

| Archivo | Cambio |
|---|---|
| `js/config.js` | `WORLD` medido, `FLIGHT` con constantes del asset, umbrales |
| `js/flight.js` *(nuevo)* | `plan()`, fases, `path[]` |
| `js/planner.js` | barrido de rumbos × `jumpFraction`, ranking por ETA |
| `js/geometry.js` | línea de bus recortada al dominio, cobertura 36 rumbos |
| `js/ui.js` | tabla de markers + métricas por fase |
| `tests/` | casos fijos con la corrida base de `docs/evidence/solve_result.json` |

---

## 8. Evidencia

| Archivo | Qué tiene |
|---|---|
| `solve_result.json` | respuesta cruda completa de un `solve` (42 puntos de traza, secciones, clearance, hazards) |
| `bearing_sweep.json` | 24 rumbos × métricas (reconstrucción del dropmap) |
| `probes.json` | 38 variantes de parámetros con `eta/checked/ms/coverage` |
| `cov_grid.json` | 36 destinos: relación `coverage → goalMet` |
| `probe4.json` | verificación de que `p` se ignora + barrido de loot |
| `app-inline.js` | script embebido del cliente (362 KB) tal como se sirve |
