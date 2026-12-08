# Fortnite Drop Calculator

Calculadora de drops para Fortnite: marcás dónde querés caer y por dónde pasa el bus, y te
calcula **dónde saltar**, cuándo se despliega el planeador, cuándo se corta y cuándo se reabre,
con el tiempo de reapertura.

**Todo el cálculo corre en tu navegador.** No hay backend, ni API, ni login, ni se manda nada a
ningún servidor: es una carpeta de archivos estáticos.

## Cómo se usa

1. Un clic en el mapa marca el **destino** (el pin rojo).
2. Dos clics más marcan la **entrada** y la **salida** del bus (los dos círculos, arrastrables
   para ajustarlos).
3. Con el tercer clic ya te dibuja la ruta: 🔵 salto · 🪂 despliegue · ✂️ corte · 🟣 reapertura.

Los botones son **Limpiar bus** (vuelve a marcar el bus sin perder el destino) y **Limpiar todo**.

## Dropmap (puntos de caída)

`dropmap.html` es una segunda herramienta, sin bus: marcás un destino en el mapa y calcula el
**anillo de mejores puntos de caída** a su alrededor, desde donde se llega exacto en picada +
planeo. Se puede elegir la cantidad de puntos (4 a 16) y la altura del terreno del destino
(el anillo se achica si el destino está más alto).

## El modelo

Está todo en `app.js`, en una sola constante por concepto.

| Concepto | Valor |
| --- | --- |
| Velocidad del bus | 73,3 uTitan/s |
| Caída libre (y caída tras el corte) | 48 uTitan/s |
| Planeador | 34 uTitan/s |
| Caída vertical (libre / planeo) | 120 / 40 uTitan/s |
| Altitud del bus | 850 uTitan |
| Unidad | 1 uTitan = 104 unidades del juego |
| Caída directa | si la distancia al destino es ≤ 100 uTitan |
| Reparto (drop largo) | 58% freefall · 28% glide · 8% cut-fall · 6% glide final |
| Punto de salto | el más cercano al destino sobre el bus (como el original); con `SELECT_MODE = 'minTime'` se elige el de tiempo mínimo |
| Rutas dibujadas | hasta 3, separadas al menos 0,03 en `t` (posición sobre el bus) |
| Rótulo Re-Open | el instante real en que se llega a ese marcador |

Dos detalles que conviene tener claros:

- **El punto de salto replica al original**: se salta en el punto del bus más cercano al destino
  (`t` de la proyección perpendicular). Con `SELECT_MODE = 'minTime'` en `app.js` se elige el que
  minimiza tiempoBus + tiempoAire: el mínimo está donde el destino queda a
  `acos(vAire / vBus) ≈ 55°` del rumbo del bus, y sobre 20.000 casos llega ≈0,8 s antes de mediana
  (hasta ≈10,9 s).
- **El rótulo Re-Open**: la fórmula clásica (`bus + caída libre + primer planeo`) apunta al
  instante del *corte*, no al de la reapertura, y queda corta en `t_cutfall` (1,5 s en el caso de
  prueba: dice 22,9 s para un punto que se alcanza a los 24,5 s). Acá se usa el instante real; si
  lo querés con la fórmula clásica, se cambia en `app.js`:
  `const BADGE_MODE = 'titan';`

## Correrlo en local

No necesita build ni dependencias, sólo un servidor estático cualquiera:

```bash
node serve.cjs        # -> http://127.0.0.1:8099   (PORT=xxxx para cambiar el puerto)
```

También podés abrir `index.html` directamente en el navegador (los tiles del mapa necesitan
internet).

## Publicarlo en GitHub Pages

No hace falta construir nada: el repo ya es la página.

**Settings → Pages → Source: _Deploy from a branch_ → Branch: `main` / `/ (root)` → Save.**

En un minuto queda en `https://<usuario>.github.io/fortnite-dropcalc/`.

## Mapa

Los tiles se enlazan directo desde fortnite.gg (`maps/{version}/{z}/{x}/{y}.webp`), que son los
más nítidos para esta isla. La versión que está puesta es la **44-2** (mapa actual Battle Royale,
temporada 44). Cuando Fortnite cambie de temporada hay que mirar la versión cargada en el
mapa de fortnite.gg (`window.MapCfg` o la URL de las teselas) y actualizar `TILE_VERSION` en
`app.js`.

## Actualizar Leaflet

`vendor/` ya viene con Leaflet 1.9.4. Si querés volver a bajarlo:

```bash
node tools/vendor-leaflet.cjs
```

## Créditos y licencias

- Código: **MIT** — ver [LICENSE](LICENSE).
- [Leaflet](https://leafletjs.com) 1.9.4, BSD-2-Clause, incluido en `vendor/`.
- Iconos de despliegue y corte (`vendor/icons/paraplu.png` y `cut.png`): arte de
  [titandropm.com](https://titandropm.com/map/dropcalc), incluidos en el repo sólo para que los
  marcadores queden idénticos a los de ese sitio. Su servidor sirve las imágenes con
  `Cross-Origin-Resource-Policy: same-origin`, así que enlazarlas desde otra página no funciona.
  Si preferís no redistribuirlas, hay que redibujarlas.
- Tiles del mapa: © fortnite.gg / Epic Games. No se redistribuyen, se enlazan.
- Fortnite es una marca de Epic Games. Este proyecto no está afiliado a Epic Games.
