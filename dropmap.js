/* =============================================================================
   Fortnite Dropmap — mejores puntos de caída alrededor de un destino
   -----------------------------------------------------------------------------
   No usa la línea del bus: dada la física del salto, calcula el anillo de
   puntos desde donde se llega exacto al destino marcado.

   Modelo (las mismas constantes que la calculadora del bus):
     · Picada: horizontal 48 m/s, vertical 120 m/s.
     · Planeo: horizontal 34 m/s, vertical 40 m/s.
     · Despliegue forzoso a 100 m sobre el suelo; salto a 850 m (el bus).
     · 1 uTitan = 104 unidades del juego = 1 m.
   ============================================================================= */
(function () {
  'use strict';

  /* ======================= 1. MODELO ====================================== */

  const U = 104; // unidades del juego por metro
  const V_FREE_H = 48; // horizontal en picada
  const V_FREE_V = 120; // vertical en picada
  const V_GLIDE_H = 34; // horizontal planeando
  const V_GLIDE_V = 40; // vertical planeando
  const DEPLOY_HEIGHT = 100; // despliegue forzoso sobre el suelo
  const JUMP_ALTITUDE = 850; // altura del salto (bus) sobre el suelo

  /* Radio (m) del anillo de caída para un destino a h metros de altura:
     picada desde 850 m hasta 100 m sobre el destino, y planeo hasta el suelo. */
  function ringRadius(h) {
    return (
      (V_FREE_H * (JUMP_ALTITUDE - h - DEPLOY_HEIGHT)) / V_FREE_V +
      (V_GLIDE_H * DEPLOY_HEIGHT) / V_GLIDE_V
    );
  }

  /* Tiempo (s) desde el salto hasta el destino. */
  function arrivalTime(h) {
    return (JUMP_ALTITUDE - h - DEPLOY_HEIGHT) / V_FREE_V + DEPLOY_HEIGHT / V_GLIDE_V;
  }

  /* Radio (m) del anillo de despliegue: donde soltar el planeador a 100 m
     sobre el destino para planear hasta él. No depende de la altura del suelo,
     porque el despliegue ya es a 100 m sobre el terreno local. */
  function deployRadius() {
    return (V_GLIDE_H * DEPLOY_HEIGHT) / V_GLIDE_V;
  }

  /* Puntos (coordenadas del mapa) alrededor del destino, repartidos en círculo.
     'salto' = inicio de la picada completa · 'despliegue' = apertura del planeador.
     Azimut en grados desde el norte, en sentido horario. */
  function computePoints(target, count, height, mode) {
    const r = (mode === 'deploy' ? deployRadius() : ringRadius(height)) * U;
    const out = [];
    for (let k = 0; k < count; k++) {
      const az = (2 * Math.PI * k) / count;
      out.push({
        index: k + 1,
        azimuth: az,
        azimuthDeg: (360 * k) / count,
        x: target.x + Math.sin(az) * r,
        y: target.y + Math.cos(az) * r,
        radiusMeters: r / U,
        time: arrivalTime(height),
      });
    }
    return out;
  }

  /* ======================= 2. MAPA ======================================== */

  const WORLD = 299926; // extensión del mundo de teselas (≈ 2,9 km)
  const HALF = 149963;
  const BOUNDS = [
    [-HALF, -HALF],
    [HALF, HALF],
  ];
  const VIEW_BOUNDS = [
    [-101424, -132776],
    [123930, 83253],
  ];
  const TILE_VERSION = '44-2'; // mapa actual Battle Royale (temporada 44)

  const CRS = Object.assign({}, L.CRS.Simple, {
    code: 'BU',
    projection: L.Projection.LonLat,
    transformation: new L.Transformation(1 / WORLD, 0.5, -1 / WORLD, 0.5),
    scale: (z) => 256 * Math.pow(2, z),
    zoom: (z) => Math.log(z / 256) / Math.LN2,
    infinite: true,
  });

  const map = L.map('map', {
    crs: CRS,
    minZoom: 0,
    maxZoom: 7,
    zoomControl: false,
    attributionControl: false,
    zoomSnap: 0.5,
    zoomDelta: 0.5,
    maxBounds: BOUNDS,
    maxBoundsViscosity: 0.8,
  });

  L.tileLayer('https://fortnite.gg/maps/' + TILE_VERSION + '/{z}/{x}/{y}.webp', {
    tileSize: 256,
    minZoom: 0,
    maxZoom: 7,
    minNativeZoom: 3,
    maxNativeZoom: 7,
    bounds: BOUNDS,
    noWrap: true,
    keepBuffer: 2,
    updateWhenIdle: true,
  }).addTo(map);

  map.fitBounds(VIEW_BOUNDS, { padding: [12, 12], animate: false });

  /* ======================= 3. ESTADO Y DIBUJO ============================= */

  const state = {
    target: null, // {x, y} en uTitan
    height: 0, // altura del terreno del destino (m)
    count: 8, // cantidad de puntos
    mode: 'ambos', // 'ambos' | 'salto' | 'despliegue'
  };

  const group = L.layerGroup().addTo(map);
  let targetMarker = null;

  function targetIcon() {
    return L.divIcon({ className: '', html: '<div class="dm-target"></div>', iconSize: [16, 16] });
  }

  function dotIcon(n, inner) {
    return L.divIcon({
      className: '',
      html: '<div class="dm-dot' + (inner ? ' dm-dot--inner' : '') + '">' + n + '</div>',
      iconSize: [18, 18],
    });
  }

  function setHint() {
    const hint = document.getElementById('hint');
    if (!state.target) {
      hint.textContent = 'Clic en el mapa: destino';
      return;
    }
    const t = arrivalTime(state.height).toFixed(1).replace('.', ',');
    const parts = [];
    if (state.mode !== 'despliegue') parts.push('salto ' + Math.round(ringRadius(state.height)) + ' m');
    if (state.mode !== 'salto') parts.push('despliegue ' + Math.round(deployRadius()) + ' m');
    hint.textContent = parts.join(' · ') + ' · llegada ' + t + ' s';
  }

  function render() {
    group.clearLayers();
    targetMarker = null;

    if (state.target) {
      const t = state.target;

      const rings = [];
      if (state.mode !== 'despliegue') rings.push({ mode: 'jump', r: ringRadius(state.height), color: '#00d4ff' });
      if (state.mode !== 'salto') rings.push({ mode: 'deploy', r: deployRadius(), color: '#fbbf24' });

      for (const ring of rings) {
        const inner = ring.mode === 'deploy';

        /* anillo */
        L.circle([t.y, t.x], {
          radius: ring.r * U,
          color: ring.color,
          weight: 1.5,
          opacity: 0.8,
          dashArray: '6 6',
          fill: false,
          interactive: false,
        }).addTo(group);

        /* líneas de aproximación + puntos */
        const points = computePoints(t, state.count, state.height, inner ? 'deploy' : 'jump');
        for (const p of points) {
          L.polyline(
            [
              [t.y, t.x],
              [p.y, p.x],
            ],
            { color: ring.color, weight: 1, opacity: 0.4, dashArray: '4 6', interactive: false },
          ).addTo(group);

          L.marker([p.y, p.x], { icon: dotIcon(p.index, inner) })
            .bindTooltip(
              (inner ? 'Despliegue ' : 'Salto ') +
                p.index +
                ' · ' +
                Math.round(p.radiusMeters) +
                ' m · ' +
                p.time.toFixed(1) +
                ' s',
              { direction: 'top' },
            )
            .addTo(group);
        }
      }

      /* pin del destino (encima de todo) */
      targetMarker = L.marker([t.y, t.x], { icon: targetIcon(), zIndexOffset: 1000 })
        .bindTooltip('Destino', { direction: 'top' })
        .addTo(map);
    }

    setHint();
  }

  function setTarget(pt) {
    state.target = pt;
    render();
  }

  /* ======================= 4. ENTRADA ===================================== */

  map.on('click', function (e) {
    setTarget({ x: e.latlng.lng, y: e.latlng.lat });
  });

  document.getElementById('pointCount').addEventListener('change', function () {
    state.count = parseInt(this.value, 10);
    render();
  });

  document.getElementById('pointMode').addEventListener('change', function () {
    state.mode = this.value;
    render();
  });

  document.getElementById('targetHeight').addEventListener('input', function () {
    state.height = parseInt(this.value, 10);
    document.getElementById('heightVal').textContent = state.height + ' m';
    render();
  });

  document.getElementById('clearAll').addEventListener('click', function () {
    state.target = null;
    if (targetMarker) {
      map.removeLayer(targetMarker);
      targetMarker = null;
    }
    render();
  });

  render();

  /* API mínima para verificar desde la consola o con Playwright */
  window.DROPMAP = {
    ringRadius: ringRadius,
    deployRadius: deployRadius,
    arrivalTime: arrivalTime,
    computePoints: computePoints,
    state: state,
    map: map,
    loadDemo: function () {
      setTarget({ x: 0, y: 0 });
    },
  };
})();
