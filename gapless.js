/* =============================================================================
   gapless.js — modelo empírico de Gapless «Fortnite Drop Map»
   -----------------------------------------------------------------------------
   Portado de gapless.gg/es/tools/fortnite-map (mapa Vega 44.00). No hay física:
   son cinco tablas medidas sobre saltos reales de profesionales, más un barrido
   de la línea del bus.

     MEDIDO  = extraído del bundle que el sitio sirve (docs/evidence/gapless/)
     MODELO  = decisión de diseño nuestra para encajar en esta app

   El solver replica el del sitio paso a paso (misma parametrización, mismo
   objetivo, mismas 601 muestras) y devuelve el plan con la forma que dibuja
   esta app. Paridad verificada en tools/verify-gapless.cjs.

   Unidades: entra y sale en cm (mundo de 299 926 cm = 2 999,26 m), tiempos en s.
   Internamente trabaja en coordenadas normalizadas [0,1], igual que el original.
   ============================================================================= */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GAPLESS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* mundo de la app: cuadrado de 299 926 cm centrado en 0 */
  var WORLD_CM = 299926;
  var FRAME = { x: -WORLD_CM / 2, y: -WORLD_CM / 2, size: WORLD_CM };
  var CM_PER_M = 100;

  /* ------------------------------------------------------------------ tablas
     `curve` = [distancia_m, tiempo_s];
     `phases` = [distancia_m, a, b, c] con las fracciones del TIEMPO de vuelo:
       caída [0,a] → planeo [a,b] → caída [b,c] → descenso final [c,1].        */
  var PHYSICS = {
    br: {
      id: 'br',
      label: 'BR live (Vega 44.00)',
      busSpeedMs: 75,
      maxReachM: 1700,
      gliderOpenM: 105,
      lastKind: 'drop',
      curve: [
        [0, 16.5], [50, 16.7], [150, 17.5], [250, 18.3], [350, 20.3], [450, 23.9],
        [550, 29.1], [650, 34.7], [750, 40.1], [850, 45.9], [950, 51.5], [1050, 56.8],
        [1150, 62.6], [1250, 67.8], [1350, 73.3], [1450, 79.3], [1550, 84.9], [1650, 89.7],
      ],
      phases: [
        [50, 0.48, 0.72, 0.91], [150, 0.69, 0.8, 0.92], [250, 0.74, 0.81, 0.92],
        [350, 0.79, 0.84, 0.94], [450, 0.8, 0.85, 0.96], [550, 0.75, 0.84, 0.95],
        [650, 0.59, 0.75, 0.96], [750, 0.38, 0.61, 0.96], [850, 0.14, 0.52, 0.97],
        [950, 0.07, 0.5, 0.97], [1050, 0.04, 0.53, 0.97], [1150, 0, 0.58, 0.97],
        [1250, 0, 0.6, 0.98], [1350, 0, 0.68, 0.98], [1450, 0, 0.73, 0.99],
        [1550, 0, 0.7, 0.99], [1650, 0, 0.81, 0.99],
      ],
    },
    reload: {
      id: 'reload',
      label: 'Reload (Isla Pesadilla)',
      busSpeedMs: 54.6,
      maxReachM: 780,
      gliderOpenM: null,
      lastKind: 'glide',
      curve: [
        [50, 8], [150, 10], [250, 12], [350, 18], [450, 24], [550, 29], [650, 34], [750, 40],
      ],
      phases: [
        [50, 0.74, 1, 1], [150, 0.73, 1, 1], [250, 0.68, 1, 1], [350, 0.5, 0.9, 0.98],
        [450, 0.41, 0.87, 0.92], [550, 0.25, 0.77, 0.89], [650, 0.03, 0.7, 0.83],
        [750, 0.03, 0.83, 0.9],
      ],
    },
  };

  /* Corrida real del solver del sitio (docs/evidence/gapless/solver-run.json),
     en coordenadas normalizadas [0,1] como las usa su consola. */
  var REFERENCE = {
    label: 'solver del sitio, bus diagonal',
    busStart: { x: 0.2, y: 0.75 },
    busEnd: { x: 0.8, y: 0.25 },
    target: { x: 0.55, y: 0.55 },
    plan: { flightM: 283, timeS: 18.96, leadM: -188.4, offsetM: 211.2 },
    phasesM: { open: 214, close: 232, drop: 262 },
  };

  /* ------------------------------------------------------------- utilidades */
  function interp(table, value, idx) {
    if (!table || !table.length) return NaN;
    if (value <= table[0][0]) return table[0][idx];
    for (var i = 1; i < table.length; i++) {
      if (value <= table[i][0]) {
        var a = table[i - 1];
        var b = table[i];
        var f = (value - a[0]) / (b[0] - a[0]);
        return a[idx] + f * (b[idx] - a[idx]);
      }
    }
    var last = table[table.length - 1];
    return last[idx];
  }

  function airTimeFor(distanceM, phys) {
    var p = phys || PHYSICS.br;
    if (!(distanceM <= p.maxReachM)) return Infinity;
    return interp(p.curve, distanceM, 1);
  }

  function phaseFractions(distanceM, phys) {
    var p = phys || PHYSICS.br;
    return [interp(p.phases, distanceM, 1), interp(p.phases, distanceM, 2), interp(p.phases, distanceM, 3)];
  }

  function toNorm(p, frame) {
    var f = frame || FRAME;
    return { x: (p.x - f.x) / f.size, y: (p.y - f.y) / f.size };
  }

  function toCm(p, frame) {
    var f = frame || FRAME;
    return { x: p.x * f.size + f.x, y: p.y * f.size + f.y };
  }

  /* ------------------------------------------------------------------ solver
     Igual que `function s()` del sitio:
       1. normaliza y saca la dirección unitaria de la línea del bus;
       2. recorta la recta al cuadrado [0,1]² → parámetros p0..p1;
       3. barre 601 posiciones entre p0 y p1 minimizando
          tiempo de bus (medido desde p0) + tiempo de aire (curva).          */
  function solveGapless(busStart, busEnd, target, options) {
    var opts = Object.assign({ physics: PHYSICS.br, samples: 601, frame: FRAME }, options || {});
    var phys = opts.physics;
    var frame = opts.frame || FRAME;
    var metres = frame.size / CM_PER_M;

    var e = toNorm(busStart, frame);
    var t = toNorm(busEnd, frame);
    var r = toNorm(target, frame);

    var dx = t.x - e.x;
    var dy = t.y - e.y;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-12) return { ok: false, reachable: false, reason: 'línea de bus degenerada' };
    var ux = dx / len;
    var uy = dy / len;

    /* recorte de la recta al cuadrado unidad */
    var p0 = -Infinity;
    var p1 = Infinity;
    var axes = [[e.x, ux], [e.y, uy]];
    for (var a = 0; a < 2; a++) {
      var o = axes[a][0];
      var dir = axes[a][1];
      if (Math.abs(dir) < 1e-12) continue;
      var t1 = (0 - o) / dir;
      var t2 = (1 - o) / dir;
      p0 = Math.max(p0, Math.min(t1, t2));
      p1 = Math.min(p1, Math.max(t1, t2));
    }
    if (!isFinite(p0) || !isFinite(p1) || p1 <= p0) {
      p0 = 0;
      p1 = len;
    }

    /* proyección del destino sobre la recta (para lead y corrimiento) */
    var h = (r.x - e.x) * ux + (r.y - e.y) * uy;
    var footX = e.x + ux * h;
    var footY = e.y + uy * h;
    var offsetM =
      Math.sqrt((r.x - footX) * (r.x - footX) + (r.y - footY) * (r.y - footY)) * metres;

    var n = Math.max(2, opts.samples | 0);
    var best = null;
    for (var i = 0; i < n; i++) {
      var sPos = p0 + ((p1 - p0) * i) / (n - 1);
      var jx = e.x + ux * sPos;
      var jy = e.y + uy * sPos;
      var flightM = Math.sqrt((jx - r.x) * (jx - r.x) + (jy - r.y) * (jy - r.y)) * metres;
      var air = airTimeFor(flightM, phys);
      if (!isFinite(air)) continue;
      var busS = ((sPos - p0) * metres) / phys.busSpeedMs;
      var total = busS + air;
      if (!best || total < best.total) {
        best = { total: total, s: sPos, flightM: flightM, air: air, bus: busS, jx: jx, jy: jy };
      }
    }

    if (!best) {
      return {
        ok: false,
        reachable: false,
        offsetM: offsetM,
        reason: 'fuera de alcance (' + phys.maxReachM + ' m)',
        physics: phys.id,
        maxReachM: phys.maxReachM,
      };
    }

    var fr = phaseFractions(best.flightM, phys);
    var D = best.flightM;
    var T = best.air;
    var span = D / metres; /* distancia en unidades normalizadas */
    var nx = (r.x - best.jx) / span;
    var ny = (r.y - best.jy) / span;
    var at = function (share) {
      return toCm({ x: best.jx + nx * span * share, y: best.jy + ny * span * share }, frame);
    };

    /* fases del sitio: caída → planeo → caída → descenso final */
    var bounds = [0, fr[0], fr[1], fr[2], 1];
    var names = ['Freefall', 'Glide', 'Redive', 'Final drop'];
    var types = ['freefall', 'glide', 'cut-fall', 'glide'];
    var points = bounds.map(at);
    var segments = [];
    var sections = [];
    var marks = { open: null, close: null, drop: null };
    var tAcc = 0;
    for (var k = 0; k < 4; k++) {
      var seconds = (bounds[k + 1] - bounds[k]) * T;
      if (seconds <= 1e-6) continue;
      segments.push({ type: types[k], phase: names[k], from: points[k], to: points[k + 1], time: seconds });
      sections.push({ name: names[k], seconds: seconds, start: tAcc, end: tAcc + seconds });
      if (k === 0) marks.open = { point: points[1], t: tAcc + seconds };
      if (k === 1) marks.close = { point: points[2], t: tAcc + seconds };
      if (k === 2) marks.drop = { point: points[3], t: tAcc + seconds };
      tAcc += seconds;
    }

    return {
      ok: true,
      reachable: true,
      modelo: 'gapless',
      physics: phys.id,
      physicsLabel: phys.label,
      jumpPoint: toCm({ x: best.jx, y: best.jy }, frame),
      landingPoint: { x: target.x, y: target.y },
      deployPoint: marks.open ? marks.open.point : null,
      cutPoint: marks.close ? marks.close.point : null,
      reopenPoint: marks.drop ? marks.drop.point : null,
      segments: segments,
      sections: sections,
      /* tiempos (s) */
      bus: best.bus,
      air: T,
      eta: best.total,
      totalTime: best.total,
      t_bus: best.bus,
      t_freefall: sections.length ? sections[0].seconds : 0,
      reopenSeconds: marks.drop ? best.bus + marks.drop.t : null,
      /* geometría (m) */
      distanceM: D,
      offsetM: offsetM,
      leadM: (best.s - h) * metres,
      jumpFraction: (best.s - p0) / (p1 - p0),
      /* fases en metros y segundos (para el panel) */
      phasesM: { open: fr[0] * D, close: fr[1] * D, drop: fr[2] * D },
      phasesS: { open: fr[0] * T, close: fr[1] * T, drop: fr[2] * T, final: (1 - fr[2]) * T },
      gliderOpenM: phys.gliderOpenM,
      maxReachM: phys.maxReachM,
      metres: metres,
    };
  }

  return {
    PHYSICS: PHYSICS,
    REFERENCE: REFERENCE,
    FRAME: FRAME,
    WORLD_CM: WORLD_CM,
    CM_PER_M: CM_PER_M,
    airTimeFor: airTimeFor,
    phaseFractions: phaseFractions,
    solveGapless: solveGapless,
    toNorm: toNorm,
    toCm: toCm,
    interp: interp,
  };
});
