/* =============================================================================
   Fortnite Dropmap — mejores puntos de caída alrededor de un destino
   -----------------------------------------------------------------------------
   No usa la línea del bus: dada la física del salto, calcula el anillo de
   puntos desde donde se llega exacto al destino marcado.

   Física: la de flight.js, portada del asset del juego (release BR CL 61084164)
   e ingeniería inversa de LandingTutorial Copilot v2 (docs/landingtutorial-rea.md):

     · Bus a 800 m · picada 60 m/s de descenso y 24 de deriva
     · Planeo 18 m/s de descenso y 20 de deriva · despliegue a 100 m AGL
     · 1 m = 100 unidades del mapa (el mundo de teselas mide 2999,26 m)

   Además del anillo dibuja el RANKING POR RUMBO DE BUS: para cada dirección de
   bus que cruza la isla, el mejor punto de salto y su ETA. Es el "dropmap" del
   original, que allá está detrás de un login.
   ============================================================================= */
(function () {
  'use strict';

  /* ======================= 1. MODELO ====================================== */

  const CM_PER_M = FLIGHT.CM_PER_M;
  const BUS_ALTITUDE = FLIGHT.CONST.busAltitudeM;
  const DEPLOY_HEIGHT = FLIGHT.CONST.deployAglM;

  /* Radio (m) del anillo de salto: punto desde el que se llega exacto usando
     la envolvente completa (sin frenar), según las constantes medidas. */
  function ringRadius(h) {
    return FLIGHT.jumpRingRadiusM(h);
  }

  /* Radio (m) del anillo de despliegue: donde soltar el planeador a 100 m
     sobre el destino para planear hasta él. */
  function deployRadius() {
    return FLIGHT.deployRingRadiusM();
  }

  /* Tiempo (s) desde el salto hasta el destino, medido por el modelo. */
  function arrivalTime(h) {
    const r = ringRadius(h);
    const target = { x: 0, y: 0 };
    const jump = { x: r * CM_PER_M, y: 0 };
    const p = FLIGHT.plan(jump, target, { targetGroundZM: h, busStart: { x: -9999 * CM_PER_M, y: 0 } });
    return p.ok ? p.air : NaN;
  }

  /* Puntos (coordenadas del mapa) alrededor del destino, repartidos en círculo.
     'salto' = inicio de la picada completa · 'despliegue' = apertura del planeador.
     Azimut en grados desde el norte, en sentido horario. */
  function computePoints(target, count, height, mode) {
    const r = (mode === 'deploy' ? deployRadius() : ringRadius(height)) * CM_PER_M;
    const out = [];
    for (let k = 0; k < count; k++) {
      const az = (2 * Math.PI * k) / count;
      out.push({
        index: k + 1,
        azimuth: az,
        azimuthDeg: (360 * k) / count,
        x: target.x + Math.sin(az) * r,
        y: target.y + Math.cos(az) * r,
        radiusMeters: r / CM_PER_M,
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
          radius: ring.r * CM_PER_M,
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
    renderRanking();
  }

  /* =================== 4b. RANKING POR RUMBO DE BUS ======================= */

  /* Para cada dirección de bus que cruza la isla, el mejor punto de salto y su
     ETA (tiempo de bus + tiempo en el aire). Es el "dropmap" del original. */
  const rankGroup = L.layerGroup().addTo(map);
  let ranked = [];

  function fmt1(v) {
    return Number.isFinite(v) ? v.toFixed(1).replace('.', ',') : '—';
  }

  function drawBearingRow(row) {
    rankGroup.clearLayers();
    if (!row) return;
    L.polyline(
      [
        [row.start.y, row.start.x],
        [row.end.y, row.end.x],
      ],
      { color: '#7dd3fc', weight: 5, opacity: 0.35, interactive: false },
    ).addTo(rankGroup);
    L.polyline(
      [
        [row.start.y, row.start.x],
        [row.end.y, row.end.x],
      ],
      { color: '#00d4ff', weight: 2, opacity: 0.9, dashArray: '18 14', interactive: false },
    ).addTo(rankGroup);
    L.marker([row.route.jumpPoint.y, row.route.jumpPoint.x], {
      icon: dotIcon('J', false),
      interactive: false,
      zIndexOffset: 700,
    })
      .bindTooltip(
        'Salto ' + Math.round(row.jumpFraction * 100) + ' % del bus · ' +
          fmt1(row.eta) + ' s ETA · ' + fmt1(row.air) + ' s en el aire',
        { direction: 'top' },
      )
      .addTo(rankGroup);
  }

  function renderRanking() {
    const box = document.getElementById('ranking');
    if (!box) return;
    if (!state.target) {
      ranked = [];
      rankGroup.clearLayers();
      box.hidden = true;
      box.innerHTML = '';
      return;
    }

    ranked = FLIGHT.sweepBearings(state.target, {
      stepDeg: 15,
      halfSizeM: 1300,
      samples: 45,
      offsets: [0, -0.4, 0.4],
      targetGroundZM: state.height,
    });

    box.hidden = false;
    box.innerHTML =
      '<h4>Mejores rumbos de bus</h4>' +
      ranked
        .slice(0, 8)
        .map(
          (r, i) =>
            '<div class="r-row' + (i === 0 ? ' best' : '') + '" data-bearing="' + r.bearingDeg + '" data-offset="' + r.offset + '">' +
            '<span class="r-bearing">' + r.bearingDeg + '°</span>' +
            '<span class="r-air">' + Math.round(r.distanceM) + ' m · aire ' + fmt1(r.air) + ' s</span>' +
            '<b>' + fmt1(r.eta) + ' s</b>' +
            '</div>',
        )
        .join('');

    box.querySelectorAll('.r-row').forEach((el) => {
      el.addEventListener('click', () => {
        const row = ranked.find(
          (r) => r.bearingDeg === Number(el.dataset.bearing) && Math.abs(r.offset - Number(el.dataset.offset)) < 1e-9,
        );
        drawBearingRow(row);
      });
    });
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
    renderRanking();
  });

  document.getElementById('clearAll').addEventListener('click', function () {
    state.target = null;
    if (targetMarker) {
      map.removeLayer(targetMarker);
      targetMarker = null;
    }
    render();
    renderRanking();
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
