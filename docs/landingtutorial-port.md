# Port a este repo: modelo medido de LandingTutorial Copilot v2

Qué se trajo del análisis (`docs/landingtutorial-rea.md`) a la calculadora, qué
cambió en el código y cuánto se desvía del original. Todo lo medido está
respaldado por las respuestas crudas de `docs/evidence/`.

---

## 1. Qué se portó

| Pieza | Antes (modelo Titan) | Ahora (`flight.js`, modelo medido) |
|---|---|---|
| Altitud del bus | 850 m | **800 m** (asset) |
| Velocidad del bus | 73,3 uTitan/s (adimensional) | **75 m/s** (asset) |
| Picada | 48 horizontal / 120 vertical | **24 de deriva / 60 de descenso** (asset) |
| Planeo | 34 horizontal / 40 vertical | **20 de deriva / 18 de descenso** (asset) |
| Despliegue | 100 m sobre el suelo | **100 m AGL** (asset `deployTraceM`) |
| Reapertura | sin restricción | **≥ 35 m AGL** (asset `deployLowLimitM`) |
| Corte del planeador | sin cooldown | **2,0 s** desde el despliegue (asset `glider_cut`) |
| Reparto del vuelo | fijo 58 / 28 / 8 / 6 | **por geometría**: cada fase consume altitud y la deriva se reparte según su capacidad |
| Criterio de orden | cercanía al destino sobre el bus | **ETA total = bus + aire** (medido en el original) |
| Métricas | 3 números | ETA, bus, aire, salto %, distancia, AGL, estrategia y **duración por fase** |

Las fases del modelo son las del original, con sus nombres:
`Freefall → Glider opening → Glide → Redive (repliegue) → Redeployment → Final glide`,
o `Freefall → Glider opening → Final glide` si no se corta el planeador.

## 2. Cómo resuelve un vuelo

Para cada punto de salto candidato:

1. Altitud relativa `A = 800 − altura del destino`.
2. Se baja la altitud en franjas: caída libre hasta 100 m AGL, apertura,
   (corte → repliegue hasta 35 m → reapertura), planeo final.
3. Cada franja aporta `tiempo = franja / tasa de descenso` y una capacidad de
   deriva `tasa lateral × tiempo`.
4. Si la suma de capacidades no cubre la distancia, **se frena el descenso**
   (parámetro `slow`) por bisección hasta que la cubra: eso es lo que hace el
   original en los drops largos (más distancia ⇒ más tiempo en el aire).
5. La deriva se reparte entre las fases en proporción a su capacidad.

Constantes del sobre: `envelope = 0,79` — fracción de la envolvente del asset que
se usa. Está **calibrada**, no medida: `tools/verify-model.cjs` barre el valor y
elige el que menos se desvía de los vuelos de referencia del original.

## 3. Verificación

```
node tools/verify-model.cjs
```

Comprueba invariantes (eta = bus + aire, suma de fases, despliegue a 100 m AGL,
cooldown de corte, no-overshoot, monotonía) y compara con los casos medidos:

| Caso | Original (medido) | Modelo (ETA / aire) | Δ |
|---|---|---|---|
| baseline del centro | 31,35 s / 19,83 s | 30,58 s / 20,59 s | −0,77 s / +0,76 s |
| destino 0.2/0.2 | 22,84 s / 22,84 s | 21,13 s / 21,13 s | −1,71 s / −1,71 s |
| destino 0.8/0.8 | 54,85 s / 26,06 s | 54,81 s / 26,01 s | −0,04 s / −0,05 s |

Error medio de tiempo en el aire: **0,90 s**. El modelo es un poco más rápido que
el original porque **no tiene sus restricciones de terreno** (cobertura de
aterrizaje y celdas de autodespliegue prematuro). Sobre un drop largo de 778 m da
43,8 s contra 46,4 s del original para 786 m.

## 4. Qué NO se pudo portar

- **Cobertura de aterrizaje** (36 rumbos × radio 8 m) y **peligros de
  autodespliegue prematuro**: necesitan la grilla de colisión 2033² @ 1,28 m que
  este repo no tiene. `FLIGHT.coverage(target, sampler)` expone el cálculo con un
  `sampler` enchufable; sin sampler devuelve `measured:false` en vez de inventar
  un número.
- **Rutas de loot** (`budget = directo + Σ detour`, tope 12 paradas): no hay
  dataset de loot acá.
- **El score interno** con el que el original ordena su tabla de markers: no es
  observable desde la API (su comentario en el código dice que queda "privado a
  la optimización").

## 5. Archivos

| Archivo | Cambio |
|---|---|
| `flight.js` | **nuevo**: modelo medido, independiente del DOM (sirve en navegador y en Node) |
| `app.js` | selector de modelo, `recompute()` despacha al modelo activo, filas extra en el resumen (`renderModelRows`), `isLastGlide` comparado por coordenadas |
| `index.html` | selector de modelo, bloque `#summaryModel` dentro del resumen y `flight.js` |
| `dropmap.js` | anillos con las constantes del asset (1 m = 100 unidades) y **ranking por rumbo de bus** (24 rumbos × 3 offsets) |
| `dropmap.html` | panel del ranking + `flight.js` |
| `style.css` | estilos del selector, de las filas extra del resumen y del ranking |
| `tools/verify-model.cjs` | **nuevo**: verificación y calibración |
| `docs/` | spec completa, informe visual, evidencia cruda y las sondas para re-medir |

## 6. Cómo se verifica en el navegador

```
node serve.cjs           # http://127.0.0.1:8099
```

Consola:

```js
DROPCALC.loadReference();   // caso del original: eta 31,35 s · aire 19,83 s
DROPCALC.metrics();         // métricas completas del vuelo elegido
DROPCALC.model('titan');    // vuelve a la réplica de Titan para comparar
DROPMAP.loadDemo();         // anillos + ranking por rumbo
```

## 7. Por qué el ranking del Dropmap se ve más plano que el del original

El ETA de este modelo depende sobre todo del **tiempo de bus** (el aire queda
casi constante, 18–22 s, exactamente como en el original) y, sin datos de
colisión, no hay nada que empuje al optimizador a elegir un salto más tardío.
En el original la dispersión (29,98 s a 44,83 s en su barrido) viene de esas
restricciones de terreno que acá faltan.
