/* =============================================================================
   Fortnite Drop Calculator — calculadora de drops del bus
   -----------------------------------------------------------------------------
   Todo el cálculo corre en el navegador: no hay backend ni API.

   Dos modelos de vuelo, seleccionables desde la barra:

   A) 'lt' — LandingTutorial Copilot v2 (POR DEFECTO, en flight.js)
      Constantes medidas del asset del juego (release BR CL 61084164) por
      ingeniería inversa de su solver (ver docs/landingtutorial-rea.md):
        bus 800 m a 75 m/s · picada 60 m/s de descenso y 24 de deriva ·
        planeo 18 / 20 · despliegue a 100 m AGL · reapertura ≥ 35 m AGL ·
        cooldown de corte 2,0 s.
      Fases: caída libre → apertura → [planeo → corte → repliegue → reapertura]
      → planeo final. El vuelo se reparte por geometría (cada fase consume una
      franja de altitud y aporta deriva según su capacidad) y, si el destino
      está lejos, se frena el descenso hasta que la distancia entra en el sobre.
      Las rutas se ordenan por ETA total = tiempo de bus + tiempo en el aire.

   B) 'titan' — réplica de Titan Dropcalc (el modelo original de este repo)
     · 400 puntos candidatos sobre la línea del bus (t = l / 399) más la
       proyección del destino; se dibuja UNA sola ruta, la mejor.
     · Vuelo: si la distancia al destino es <= 100 uTitan, una sola caída libre;
       si no, se reparte 58% freefall / 28% glide / 8% cut-fall / 6% glide final.
     · Velocidades: bus 73.3 · caída libre 48 · planeo 34 (uTitan/s); verticales
       120/40 con el bus a 850, y 1 uTitan = 104 unidades del juego.
   ============================================================================= */
(function () {
  'use strict';

  /* ======================= 1. MODELO (idéntico al original) ================= */

  const U = 104; // unidad base: i = distancia / 104
  const V_BUS = 73.3; // divisor de velocidad del bus
  const V_FREE = 48; // caída libre y cut-fall
  const V_GLIDE = 34; // planeo
  const V_FREE_V = 120; // caída vertical (libre)
  const V_GLIDE_V = 40; // caída vertical planeando (paridad con el original)
  const BUS_ALTITUDE = 850; // altitud del bus sobre el suelo
  const CANDIDATES = 400; // muestras sobre la línea del bus
  /* Qué ruta se considera la mejor:
       'titan'   = la del bus más cercano al destino (lo que hace el original).
       'minTime' = la de tiempo total de llegada mínimo.                        */
  const SELECT_MODE = 'titan';
  const FR = { ff: 0.58, glide1: 0.28, cut: 0.08, glide2: 0.06 };

  /* Modelo activo: 'lt' (flight.js, constantes medidas del asset) o 'titan'
     (la réplica original de este repo). */
  const MODEL = 'lt';

  const ROUTE_COLOR = '#5b7fff'; // color de la única ruta dibujada

  /* d(e, t, r) = { x: e.x + t.x*r*104, y: e.y + t.y*r*104 }  — línea 101-103 */
  function d(p, n, r) {
    return { x: p.x + n.x * r * U, y: p.y + n.y * r * U };
  }

  /* Evalúa un punto de salto concreto. Si el salto coincide con el destino
     (o === 0) cae en vertical desde la altura del bus. — líneas 449-490 */
  function evaluate(jump, landing, busStart) {
    const dx = landing.x - jump.x;
    const dy = landing.y - jump.y;
    const o = Math.sqrt(dx * dx + dy * dy);
    const t_bus =
      Math.sqrt(Math.pow(jump.x - busStart.x, 2) + Math.pow(jump.y - busStart.y, 2)) / U / V_BUS;

    if (o === 0) {
      /* salto encima del destino: sólo caída vertical desde el bus */
      const tFall = BUS_ALTITUDE / V_FREE_V;
      return {
        jumpPoint: jump,
        deployPoint: null,
        cutPoint: null,
        reopenPoint: null,
        landingPoint: landing,
        totalTime: t_bus + tFall,
        t_bus: t_bus,
        t_freefall: tFall,
        reopenSeconds: null,
        segments: [],
        reachable: true,
      };
    }

    const n = { x: dx / o, y: dy / o };
    const i = o / U;

    let c = t_bus;
    let deployPoint = null;
    let cutPoint = null;
    let reopenPoint = null;
    let reopenSeconds = null; // instante en que se llega al punto de reapertura
    const segments = [];

    if (i <= 100) {
      /* rama corta: una sola caída libre */
      const r = i / V_FREE;
      c += r;
      segments.push({ type: 'freefall', from: jump, to: landing, time: r });
    } else {
      /* reparto fijo 58 / 28 / 8 / 6 */
      const rFF = FR.ff * i;
      const rGL = FR.glide1 * i;
      const rCF = FR.cut * i;
      const rGL2 = FR.glide2 * i;

      const tFF = rFF / V_FREE;
      c += tFF;
      deployPoint = d(jump, n, rFF);
      segments.push({ type: 'freefall', from: jump, to: deployPoint, time: tFF });

      const tGL = rGL / V_GLIDE;
      c += tGL;
      cutPoint = d(deployPoint, n, rGL);
      segments.push({ type: 'glide', from: deployPoint, to: cutPoint, time: tGL });

      const tCF = rCF / V_FREE;
      c += tCF;
      reopenPoint = d(cutPoint, n, rCF);
      reopenSeconds = c; // acá se llega al marcador de reapertura
      segments.push({ type: 'cut-fall', from: cutPoint, to: reopenPoint, time: tCF });

      const tGL2 = rGL2 / V_GLIDE;
      c += tGL2;
      segments.push({ type: 'glide', from: reopenPoint, to: landing, time: tGL2 });
    }

    return {
      jumpPoint: jump,
      deployPoint: deployPoint,
      cutPoint: cutPoint,
      reopenPoint: reopenPoint,
      landingPoint: landing,
      totalTime: c,
      t_bus: t_bus,
      t_freefall: segments[0].time,
      reopenSeconds: reopenSeconds,
      segments: segments,
      reachable: true,
    };
  }

  /* Barrido de 400 candidatos (+ la proyección del destino) y selección de la
     mejor ruta: se evalúan todos y gana el que corresponde según SELECT_MODE.
     Devuelve una lista de 1 elemento para no tocar el resto del dibujo.      */
  function computeRoutes(landing, busStart, busEnd) {
    const dx = busEnd.x - busStart.x;
    const dy = busEnd.y - busStart.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return [];

    /* t del destino proyectado sobre el bus: con SELECT_MODE 'titan' es el
       criterio de orden. */
    const tProj = Math.max(
      0,
      Math.min(1, ((landing.x - busStart.x) * dx + (landing.y - busStart.y) * dy) / len2),
    );

    let best = null;
    for (const t of [tProj, ...Array.from({ length: CANDIDATES }, (_, l) => l / (CANDIDATES - 1))]) {
      const jump = { x: busStart.x + dx * t, y: busStart.y + dy * t };
      const ev = evaluate(jump, landing, busStart);
      if (!ev) continue;
      const candidate = Object.assign({}, ev, { t: t, jumpPoint: jump });
      if (
        !best ||
        (SELECT_MODE === 'titan'
          ? Math.abs(candidate.t - tProj) < Math.abs(best.t - tProj)
          : candidate.totalTime < best.totalTime)
      ) {
        best = candidate;
      }
    }
    return best ? [best] : [];
  }

  /* Etiqueta del original: bus + caída libre + primer planeo.
     OJO: eso es el instante en que se CORTA el planeador, y el marcador está
     dibujado en el punto de REAPERTURA, que se alcanza t_cutfall más tarde. */
  function originalLabelSeconds(route) {
    const g = route.segments.find((s) => s.type === 'glide' && s.to !== route.landingPoint);
    return Math.round(route.t_freefall + route.t_bus + (g ? g.time : 0));
  }

  /* Qué muestra el rótulo del marcador Re-Open:
       'reopen' = el instante real en que se llega a ese marcador (por defecto).
       'titan'  = la fórmula original, que apunta al corte del planeador y por eso
                  queda corta en t_cutfall: 1,5 s en el caso de prueba (dice 22,9 s
                  para un punto que se alcanza a los 24,5 s).                    */
  const BADGE_MODE = 'reopen';

  function reopenLabelSeconds(route) {
    if (route.reopenSeconds == null) return originalLabelSeconds(route);
    return BADGE_MODE === 'titan' ? originalLabelSeconds(route) : Math.round(route.reopenSeconds);
  }

  /* ======================= 2. MAPA ========================================= */

  const WORLD = 299926; // extensión del mundo de teselas (≈ 2,9 km), misma escala que Titan
  const HALF = 149963;
  const BOUNDS = [
    [-HALF, -HALF],
    [HALF, HALF],
  ];

  /* Encuadre inicial: la isla tal como la encuadra fortnite.gg en su mapa BR
     (MapCfg.bounds = [14.67, 22.22, 199.06, 214.57] en su espacio de 256),
     convertida a uTitan. Así no se ven los bordes vacíos del cuadrado.       */
  const VIEW_BOUNDS = [
    [-101424, -132776],
    [123930, 83253],
  ];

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

  /* ---- Teselas -------------------------------------------------------------
     Se enlazan directo desde fortnite.gg, que son las más nítidas para esta
     isla (su z=3 ya la cubre con 8x8 teselas). Su pirámide va de z=3 a z=8.
     Cuando Fortnite cambie de temporada hay que actualizar TILE_VERSION mirando
     `window.Data.map` en fortnite.gg o la versión cargada en su mapa BR.       */
  const TILE_VERSION = '44-2'; // mapa actual Battle Royale (temporada 44)

  const capaFgg = L.tileLayer(
    'https://fortnite.gg/maps/' + TILE_VERSION + '/{z}/{x}/{y}.webp',
    {
      tileSize: 256,
      minZoom: 0,
      maxZoom: 7,
      minNativeZoom: 3, // su pirámide empieza en z=3
      maxNativeZoom: 7,
      bounds: BOUNDS,
      noWrap: true,
      keepBuffer: 2,
      updateWhenIdle: true,
    },
  );
  capaFgg.addTo(map);

  map.fitBounds(VIEW_BOUNDS, { padding: [12, 12], animate: false });

  /* ======================= 3. DIBUJO ====================================== */

  const layers = {
    landing: null,
    busStart: null,
    busEnd: null,
    busLine: null,
    routes: [],
  };

  function pinIcon(color, label) {
    const badge = label
      ? '<div class="mk-badge" style="border:1px solid ' + color + '">' + label + '</div>'
      : '';
    return L.divIcon({
      className: '',
      html:
        '<div class="mk-icon">' +
        '<svg class="mk-pin" width="28" height="40" viewBox="0 0 28 40">' +
        '<path d="M14,38 C14,38 26,22 26,14 A12,12 0 0,0 2,14 C2,22 14,38 14,38 Z" fill="' +
        color +
        '" stroke="#fff" stroke-width="2"/>' +
        '<circle cx="14" cy="14" r="5" fill="#fff"/></svg>' +
        badge +
        '</div>',
      iconSize: [28, label ? 60 : 40],
      iconAnchor: [14, 40],
    });
  }

  function busPointIcon(color) {
    return L.divIcon({
      className: '',
      html:
        '<div style="width:18px;height:18px;background:' +
        color +
        ';border:2px solid #fff;border-radius:50%;box-shadow:0 0 8px ' +
        color +
        '80;"></div>',
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });
  }

  /* Iconos de los marcadores: los mismos archivos que usa el original
     (vendor/icons/paraplu.png y cut.png, arte de titandropm.com) y con el mismo
     tamaño, sombra y opacidad. kind = 'paraplu' (se despliega) | 'cut' (se corta). */
  function iconMarker(size, kind, badgeColor, badgeText, dim) {
    const img =
      '<img src="vendor/icons/' +
      kind +
      '.png" alt="" style="width:' +
      size +
      'px;height:' +
      size +
      'px;object-fit:contain;filter:drop-shadow(0 0 4px rgba(0,0,0,0.5));' +
      (dim ? 'opacity:0.7;' : '') +
      '">';
    return L.divIcon({
      className: '',
      html:
        '<div class="mk-icon">' +
        img +
        (badgeText
          ? '<div class="mk-badge" style="border:1px solid ' +
            badgeColor +
            '">' +
            badgeText +
            '</div>'
          : '') +
        '</div>',
      iconSize: [size, badgeText ? size + 20 : size],
      iconAnchor: [size / 2, size / 2],
    });
  }

  function clearRoutes() {
    layers.routes.forEach((l) => map.removeLayer(l));
    layers.routes = [];
  }

  /* Trazado de la única ruta (la mejor). Los estilos son los que usaba el
     original para la ruta principal: picada y planeo en azul discontinuo, el
     corte en azul sólido y el planeo final en gris discontinuo.            */
  function drawRoutes(routes) {
    clearRoutes();
    const route = routes[0];
    if (!route) return;

    route.segments.forEach(function (seg) {
      /* el modelo 'lt' arma los puntos sobre la marcha: se compara por
         coordenadas y no por referencia */
      const isLastGlide =
        seg.type === 'glide' &&
        Math.abs(seg.to.x - route.landingPoint.x) < 0.5 &&
        Math.abs(seg.to.y - route.landingPoint.y) < 0.5;
      let dash = '10,8';
      let weight = 3;
      let opacity = 0.9;
      let color = ROUTE_COLOR;
      if (seg.type === 'cut-fall') {
        dash = null;
        weight = 2.5;
      } else if (isLastGlide) {
        dash = '6,5';
        weight = 2;
        opacity = 0.7;
        color = '#94a3b8';
      }
      layers.routes.push(
        L.polyline(
          [
            [seg.from.y, seg.from.x],
            [seg.to.y, seg.to.x],
          ],
          {
            color: color,
            weight: weight,
            opacity: opacity,
            dashArray: dash,
            lineCap: 'round',
            lineJoin: 'round',
          },
        ).addTo(map),
      );
    });

    /* SALTAR: el punto del bus donde hay que tirarse */
    layers.routes.push(
      L.marker([route.jumpPoint.y, route.jumpPoint.x], {
        interactive: false,
        zIndexOffset: 1300,
        icon: L.divIcon({
          className: '',
          html:
            '<div class="mk-icon"><div class="mk-jump"></div>' +
            '<div class="mk-badge" style="border:1px solid #00d4ff">SALTAR</div></div>',
          iconSize: [20, 40],
          iconAnchor: [10, 10],
        }),
      }).addTo(map),
    );

    /* DEPLOY: donde se abre el planeador */
    if (route.deployPoint) {
      layers.routes.push(
        L.marker([route.deployPoint.y, route.deployPoint.x], {
          interactive: false,
          zIndexOffset: 1250,
          icon: iconMarker(32, 'paraplu', '#22c55e', 'DEPLOY', false),
        }).addTo(map),
      );
    }

    /* CORTE: donde se corta el planeador */
    if (route.cutPoint) {
      layers.routes.push(
        L.marker([route.cutPoint.y, route.cutPoint.x], {
          interactive: false,
          zIndexOffset: 1100,
          icon: iconMarker(32, 'cut', '#a3e635', 'CORTE', false),
        }).addTo(map),
      );
    }

    /* Re-Open: instante en que se llega al marcador de reapertura */
    if (route.reopenPoint) {
      layers.routes.push(
        L.marker([route.reopenPoint.y, route.reopenPoint.x], {
          interactive: false,
          zIndexOffset: 1150,
          icon: L.divIcon({
            className: '',
            html:
              '<div class="mk-reopen"><div class="ring"></div>' +
              '<div class="lbl">Reabre ~' +
              reopenLabelSeconds(route) +
              's</div></div>',
            iconSize: [14, 36],
            iconAnchor: [7, 7],
          }),
        }).addTo(map),
      );
    }
  }

  /* Tiempos de la ruta, en segundos desde el inicio de la línea del bus. */
  function routeTimes(route) {
    if (!route) return null;
    const out = {
      jump: route.t_bus,
      deploy: null,
      cut: null,
      reopen: route.reopenSeconds,
      land: route.totalTime,
      direct: !route.deployPoint,
    };
    if (route.deployPoint) {
      out.deploy = route.t_bus + route.segments[0].time;
      out.cut = out.deploy + route.segments[1].time;
    }
    return out;
  }

  function drawLanding(p) {
    if (layers.landing) map.removeLayer(layers.landing);
    layers.landing = L.marker([p.y, p.x], {
      icon: pinIcon(state.color, 'LANDING'),
      zIndexOffset: 1400,
    }).addTo(map);
  }

  function drawBusPoint(which, p) {
    const old = which === 'start' ? layers.busStart : layers.busEnd;
    if (old) map.removeLayer(old);
    const color = which === 'start' ? '#00c8ff' : '#5b7fff';
    const mk = L.marker([p.y, p.x], {
      icon: busPointIcon(color),
      draggable: true,
      zIndexOffset: 800,
    }).addTo(map);
    mk.on('dragend', function () {
      const ll = mk.getLatLng();
      if (which === 'start') state.busStart = { x: ll.lng, y: ll.lat };
      else state.busEnd = { x: ll.lng, y: ll.lat };
      drawBusLine();
      recompute();
    });
    if (which === 'start') layers.busStart = mk;
    else layers.busEnd = mk;
  }

  /* Línea del bus: halo + trazo discontinuo — líneas 418-437 */
  function drawBusLine() {
    if (layers.busLine) map.removeLayer(layers.busLine);
    const a = state.busStart;
    const b = state.busEnd;
    if (!a || !b) return;
    layers.busLine = L.layerGroup([
      L.polyline(
        [
          [a.y, a.x],
          [b.y, b.x],
        ],
        { color: '#00d4ff', weight: 12, opacity: 0.2, lineCap: 'round', lineJoin: 'round' },
      ),
      L.polyline(
        [
          [a.y, a.x],
          [b.y, b.x],
        ],
        {
          color: '#00d4ff',
          weight: 5,
          opacity: 0.9,
          lineCap: 'round',
          lineJoin: 'round',
          dashArray: '18, 14',
        },
      ),
    ]).addTo(map);
  }

  /* ======================= 4. ESTADO E INTERACCIÓN ======================== */

  const state = {
    landing: null,
    busStart: null,
    busEnd: null,
    color: '#ef4444', // color por defecto del destino (línea 337)
    mode: 2, // 2 = destino, 3 = puntos del bus, 4 = ruta calculada
    routes: [],
    locked: false, // true mientras se ajusta una captura (shot.js)
    model: MODEL, // 'lt' (flight.js) | 'titan'
    metrics: null, // métricas del último vuelo calculado
  };

  const $ = (id) => document.getElementById(id);

  const HINTS = {
    dest: 'Clic en el mapa: destino',
    bus1: 'Clic: punto 1 del bus',
    bus2: 'Clic: punto 2 del bus',
    done: 'Clic en el mapa: nuevo destino',
  };

  function setHint() {
    $('hint').textContent =
      state.mode === 2
        ? HINTS.dest
        : state.mode === 3
          ? state.busStart
            ? HINTS.bus2
            : HINTS.bus1
          : HINTS.done;
  }

  /* ---------- resumen de la ruta (tiempos desde el inicio del bus) --------- */
  function fmtSeconds(v) {
    return v == null ? '—' : v.toFixed(1).replace('.', ',') + ' s';
  }

  function renderSummary() {
    const box = $('summary');
    const route = state.routes[0];
    const hasBus = !!(state.busStart && state.busEnd);
    if ($('flipBus')) $('flipBus').hidden = !hasBus;
    if (!box) return;
    if (!route) {
      box.hidden = true;
      return;
    }
    const t = routeTimes(route);
    $('sJump').textContent = fmtSeconds(t.jump);
    $('sDeploy').textContent = t.direct ? 'caída directa' : fmtSeconds(t.deploy);
    $('sCut').textContent = t.direct ? '—' : fmtSeconds(t.cut);
    $('sReopen').textContent = t.direct ? '—' : fmtSeconds(t.reopen);
    $('sLand').textContent = fmtSeconds(t.land);
    box.hidden = false;
    renderModelRows();
  }

  /* Filas propias del modelo medido: ETA total, desglose y estrategia. El
     modelo Titan no las tiene porque su cinemática es otra. */
  function renderModelRows() {
    const host = $('summaryModel');
    if (!host) return;
    const m = state.metrics;
    const valido = m && m.reachable && (m.modelo === 'lt' || m.modelo === 'gapless');
    if (!valido) {
      host.innerHTML = '';
      host.hidden = true;
      return;
    }
    host.hidden = false;

    const fila = (etiqueta, valor, total) =>
      '<div class="summary-row' + (total ? ' summary-row--total' : '') + '"><span>' + etiqueta +
      '</span><b>' + valor + '</b></div>';
    const metros = (v) => Math.round(v) + ' m';
    let html = fila('ETA total', fmtSeconds(m.eta), true) + fila('Bus', fmtSeconds(m.bus)) +
      fila('En el aire', fmtSeconds(m.air));

    if (m.modelo === 'lt') {
      html +=
        fila('Salto en el bus', Math.round(m.jumpFraction * 100) + ' %') +
        fila('Distancia', metros(m.distanceM)) +
        fila('Estrategia',
          m.strategy === 'immediate' ? 'corte inmediato' : m.strategy === 'late' ? 'corte tardío' : 'sin cortar');
    } else {
      /* Gapless: el sitio informa el salto en METROS respecto del punto más
         cercano, y las fases como distancia recorrida. */
      const lead = m.leadM;
      html +=
        fila('Salto del bus',
          Math.abs(lead) < 25 ? 'en el punto más cercano'
            : metros(Math.abs(lead)) + (lead < 0 ? ' antes' : ' después')) +
        fila('Distancia', metros(m.distanceM)) +
        fila('Planeador abre', metros(m.phasesM.open)) +
        fila('Planeador cierra', metros(m.phasesM.close)) +
        fila('Descenso final', metros(m.distanceM - m.phasesM.drop) + ' · ~' +
          fmtSeconds(m.phasesS.final)) +
        fila('Modelo', m.physicsLabel || 'Gapless');
    }
    host.innerHTML = html;
  }

  function recompute() {
    if (!state.landing || !state.busStart || !state.busEnd) {
      state.routes = [];
      state.metrics = null;
      clearRoutes();
      renderSummary();
      return;
    }

    if (state.model === 'lt' && window.FLIGHT) {
      /* modelo medido: barrido de 400 saltos × 3 estrategias, ordenado por ETA */
      const sol = window.FLIGHT.solve(state.busStart, state.busEnd, state.landing, {
        samples: CANDIDATES,
        maxRoutes: 1,
      });
      state.routes = sol.routes;
      state.metrics = sol.best
        ? Object.assign({}, sol.best, { evaluados: sol.evaluados, modelo: 'lt' })
        : { modelo: 'lt', reachable: false, reason: 'sin ruta alcanzable' };
    } else if (state.model === 'gapless' && window.GAPLESS) {
      /* modelo empírico: tablas medidas de pros + barrido de 601 posiciones */
      const plan = window.GAPLESS.solveGapless(state.busStart, state.busEnd, state.landing);
      state.routes = plan.ok ? [plan] : [];
      state.metrics = plan.ok ? plan : { modelo: 'gapless', reachable: false, reason: plan.reason };
    } else {
      state.routes = computeRoutes(state.landing, state.busStart, state.busEnd);
      state.metrics = state.routes.length
        ? Object.assign({}, state.routes[0], { modelo: 'titan' })
        : { modelo: 'titan', reachable: false, reason: 'sin ruta' };
    }

    drawRoutes(state.routes);
    renderSummary();
  }

  function resetBus() {
    if (layers.busStart) map.removeLayer(layers.busStart);
    if (layers.busEnd) map.removeLayer(layers.busEnd);
    if (layers.busLine) map.removeLayer(layers.busLine);
    layers.busStart = layers.busEnd = layers.busLine = null;
    state.busStart = state.busEnd = null;
    state.routes = [];
    clearRoutes();
    renderSummary();
    setHint();
  }

  function resetAll() {
    resetBus();
    if (layers.landing) map.removeLayer(layers.landing);
    layers.landing = null;
    state.landing = null;
    state.mode = 2;
    setHint();
  }

  /* Cargar un destino + línea de bus de golpe (usado por la API de prueba). */
  function load(dest, busStart, busEnd) {
    resetAll();
    state.landing = dest;
    drawLanding(dest);
    state.busStart = busStart;
    state.busEnd = busEnd;
    drawBusPoint('start', busStart);
    drawBusPoint('end', busEnd);
    drawBusLine();
    state.mode = 4;
    recompute();
    setHint();
  }

  /* Aplica una línea de bus ya calculada (por ejemplo, la detectada en una
     captura, ver shot.js) conservando el destino que haya marcado el usuario. */
  function applyBusLine(busStart, busEnd) {
    resetBus();
    state.busStart = busStart;
    state.busEnd = busEnd;
    drawBusPoint('start', busStart);
    drawBusPoint('end', busEnd);
    drawBusLine();
    state.mode = state.landing ? 4 : 2;
    recompute();
    setHint();
    return state.routes[0] || null;
  }

  /* Da vuelta el sentido del bus (el tiempo se mide desde el inicio del bus). */
  function flipBus() {
    if (!state.busStart || !state.busEnd) return;
    const a = state.busStart;
    state.busStart = state.busEnd;
    state.busEnd = a;
    drawBusPoint('start', state.busStart);
    drawBusPoint('end', state.busEnd);
    drawBusLine();
    recompute();
    setHint();
  }

  /* Mismo comportamiento que las líneas 656-674, con dos cambios: si ya hay una
     línea de bus (por ejemplo, de una captura) se conserva al cambiar el
     destino, y se puede recolocar el destino sin borrar el bus. */
  map.on('click', function (e) {
    if (state.locked) return;
    const t = { x: e.latlng.lng, y: e.latlng.lat };

    if (state.mode === 2) {
      if (!state.busStart || !state.busEnd) resetBus();
      state.landing = t;
      drawLanding(t);
      if (state.busStart && state.busEnd) {
        state.mode = 4;
        recompute();
      } else {
        state.mode = 3;
      }
      setHint();
      return;
    }

    if (state.mode === 3) {
      if (!state.busStart) {
        state.busStart = t;
        drawBusPoint('start', t);
        setHint();
        return;
      }
      state.busEnd = t;
      drawBusPoint('end', t);
      drawBusLine();
      recompute();
      state.mode = 4;
      setHint();
      return;
    }

    /* modo 4: nuevo destino conservando la línea del bus si existe */
    state.landing = t;
    drawLanding(t);
    if (state.busStart && state.busEnd) {
      recompute();
    } else {
      resetBus();
      state.mode = 3;
    }
    setHint();
  });

  /* ======================= 5. BOTONES ===================================== */

  $('clearAll').addEventListener('click', resetAll);
  $('clearBus').addEventListener('click', function () {
    resetBus();
    if (state.landing) state.mode = 3;
    setHint();
  });
  $('flipBus').addEventListener('click', flipBus);

  /* Selector de modelo: recalcula con el elegido. */
  const modelSelect = $('model');
  if (modelSelect) {
    modelSelect.value = state.model;
    modelSelect.addEventListener('change', function () {
      state.model = this.value;
      recompute();
    });
  }

  setHint();

  /* API mínima para verificar desde la consola o con Playwright */
  window.DROPCALC = {
    computeRoutes: computeRoutes,
    evaluate: evaluate,
    routeTimes: routeTimes,
    originalLabelSeconds: originalLabelSeconds,
    reopenLabelSeconds: reopenLabelSeconds,
    state: state,
    map: map,
    capas: { fgg: capaFgg },
    world: { WORLD: WORLD, HALF: HALF, BOUNDS: BOUNDS, VIEW_BOUNDS: VIEW_BOUNDS },
    load: load,
    model: function (m) {
      if (m) {
        state.model = m;
        if (modelSelect) modelSelect.value = m;
        recompute();
      }
      return state.model;
    },
    metrics: function () {
      return state.metrics;
    },
    applyBusLine: applyBusLine,
    flipBus: flipBus,
    resetAll: resetAll,
    /* Caso de referencia del original (docs/evidence/solve_result.json):
       eta 31,35 s · bus 11,52 · aire 19,83. */
    loadReference: function () {
      load({ x: 8573, y: 581 }, { x: -87403, y: -53405 }, { x: 104550, y: 45570 });
    },
    /* Caso de prueba: destino al sur, bus de oeste a este */
    loadDemo: function () {
      load(
        { x: -17866, y: -55064 },
        { x: -104856, y: 24896 },
        { x: 91676, y: 14937 },
      );
    },
  };
})();
