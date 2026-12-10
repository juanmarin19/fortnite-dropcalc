# Fortnite Drop Calculator

Calculadora de drops para Fortnite: marcás dónde querés caer y de dónde sale el bus, y te
calcula **dónde saltar**, cuándo se despliega el planeador, cuándo se corta y cuándo se
reabre, con el tiempo de reapertura. Ahora también **sacás la ruta del bus de una captura
de pantalla**: subís la captura, la app detecta la línea y arma la mejor ruta sola.

**Todo el cálculo corre en tu navegador.** No hay backend, ni API, ni login, ni se manda nada a
ningún servidor: es una carpeta de archivos estáticos.

## Cómo se usa

### A mano (3 clics)

1. Un clic en el mapa marca el **destino** (el pin rojo "LANDING").
2. Dos clics más marcan la **entrada** y la **salida** del bus (los dos círculos, arrastrables
   para ajustarlos).
3. Con el tercer clic ya te dibuja **la mejor ruta**: 🔵 saltar · 🪂 deploy · ✂️ corte ·
   🟣 reapertura.

### Desde una captura del bus (automático)

1. Marcá el destino con un clic en el mapa.
2. Botón **Subir captura del bus**. Podés arrastrar la imagen, elegir un archivo o pegarla
   con **Ctrl+V**.
3. La app **ubica la captura sola sobre el mapa** (no hay que mover nada), detecta la línea
   del bus, **lee el sentido de las flechitas** (dónde arranca y termina el bus) y calcula la
   ruta: te muestra **dónde saltar**, el **pin de landing** y **dónde cortar**. La alineación
   tarda ~1-2,5 s y se hace en el navegador.
4. Si querés dar vuelta el bus (para los tiempos), **Invertir sentido** en el panel.
5. Sólo si algo falla (captura muy recortada, borrosa, otro mapa) tenés dos ayudas:
   **Ajustar sobre el mapa** (correr/escalar la captura con dos esquinas) y
   **Marcar la línea a mano** (dos clics sobre la línea en la captura).

La captura se procesa localmente, en un canvas del navegador. No se sube a ningún lado.

## Cómo funciona la detección de la línea

Está en `shot.js` y no usa ningún servicio externo ni modelo de IA:

1. Se arma una **máscara de píxeles cian brillantes**: es el color con el que el mapa del juego
   dibuja la ruta (línea punteada con flechitas). Se descartan las **manchas grandes** (lagos y
   ríos también son cian), así que quedan sólo los guiones/flechitas de la ruta.
2. Sobre esos puntos se buscan **varias rectas candidatas** con RANSAC (cada pasada descarta los
   píxeles que ya explica) y se elige la que parece una ruta: larga, fina, poco densa y de color
   bien saturado.
3. **Sentido del bus**: las flechitas de la ruta son anchas atrás y angostas adelante. La app
   mide cómo cambia el ancho del trazo a lo largo de la línea y deduce hacia dónde avanza el
   bus (dónde está el inicio y dónde el final). En capturas grandes (1080p/4K) lo hace sobre
   una versión en alta resolución de la línea. Si la ruta son sólo puntos (sin flechitas), no
   adivina y deja el botón **Invertir sentido**.
4. La línea detectada se **extiende hasta los bordes del mundo** (el bus cruza todo el mapa) y
   se calcula la ruta con el mismo modelo de siempre.

## Cómo se alinea sola la captura

Está en `align.js` y tampoco usa backend ni IA:

1. La app tiene embebida una **referencia del mapa actual** en gris (`assets/map-ref.js`,
   512×512 px, generada desde los mismos tiles que muestra el mapa).
2. De la captura y de la referencia se calculan **bordes (Sobel)** y una versión en gris. Como
   se comparan bordes, funciona aunque el render del juego tenga otro brillo/contraste.
3. Se prueban muchas **escalas** posibles y, para cada una, el mejor desplazamiento por
   **correlación cruzada normalizada**. Después se refina la mejor candidata en resoluciones
   cada vez más finas (128 → 256 → 512), combinando bordes y gris.
4. Si la captura tiene paneles/márgenes grandes, la app prueba **varios recortes** (más chico
   si hay mucha UI, más grande si el mapa ocupa casi todo) y se queda con el que mejor puntúa.
   Así se ajusta sola tanto con una captura de todo el mapa como con una recortada.
5. Si la confianza es buena, se aplica sola; si es baja, avisa y deja el ajuste manual como
   respaldo. Nunca inventa una ruta: si no puede ubicar la captura, no deja usarla.

Funciona abriendo `index.html` con doble clic (file://): la referencia va embebida como data URI.

**Cuando cambie la temporada** hay que regenerar la referencia junto con la versión de tiles:

```bash
python tools/build-map-reference.py 44-2     # o la versión nueva
```

(Requiere Python 3 + Pillow. Se ejecuta una vez; genera `assets/map-ref.js`.)

## Solo la mejor ruta

Antes la app dibujaba hasta 3 rutas; ahora dibuja **una sola, la mejor**, con los marcadores
bien etiquetados: `SALTAR`, `DEPLOY`, `CORTE`, `LANDING` y el rótulo de reapertura. El resumen
de la izquierda muestra los tiempos desde el inicio de la línea del bus.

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
| Ruta dibujada | 1, la mejor: la del bus más cercano al destino (como el original) |
| Punto de salto | con `SELECT_MODE = 'minTime'` en `app.js` se elige el de tiempo mínimo |
| Rótulo Re-Open | el instante real en que se llega a ese marcador |

Dos detalles que conviene tener claros:

- **La ruta que se elige**: por defecto es la del bus más cercano a la proyección del destino
  (lo que hace el original). Con `SELECT_MODE = 'minTime'` se elige la de llegada más rápida:
  el mínimo está donde el destino queda a `acos(vAire / vBus) ≈ 55°` del rumbo del bus, y sobre
  20.000 casos llega ≈0,8 s antes de mediana (hasta ≈10,9 s).
- **El rótulo Re-Open**: la fórmula clásica (`bus + caída libre + primer planeo`) apunta al
  instante del *corte*, no al de la reapertura, y queda corta en `t_cutfall` (1,5 s en el caso
  de prueba: dice 22,9 s para un punto que se alcanza a los 24,5 s). Acá se usa el instante
  real; si lo querés con la fórmula clásica, se cambia en `app.js`:
  `const BADGE_MODE = 'titan';`

## Correrlo en local

No necesita build ni dependencias, sólo un servidor estático cualquiera:

```bash
node serve.cjs        # -> http://127.0.0.1:8099   (PORT=xxxx para cambiar el puerto)
```

En Windows, si no tenés Node en el PATH, **doble clic en `start.cmd`**: usa el Node que trae
DeepSeek Harness si no encuentra uno instalado, levanta el servidor y abre el navegador
(`start.cmd --no-open` para no abrirlo, `set PORT=9000` para otro puerto).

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
mapa de fortnite.gg (`window.MapCfg` o la URL de las teselas), actualizar `TILE_VERSION` en
`app.js` y `dropmap.js`, y **regenerar la referencia de alineación**:

```bash
python tools/build-map-reference.py 44-2     # la versión nueva
```

Si no se regenera, la alineación automática de capturas va a fallar (sigue funcionando el
ajuste manual).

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
- `assets/map-ref.js` es una versión reducida en gris de ese mismo mapa (512×512, ~75 KB),
  generada por `tools/build-map-reference.py`. Se usa sólo para ubicar automáticamente la
  captura sobre el mapa; no reemplaza a los tiles ni se redistribuye el mapa completo.
- Fortnite es una marca de Epic Games. Este proyecto no está afiliado a Epic Games.
