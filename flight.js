/* =============================================================================
   flight.js — modelo de vuelo medido de LandingTutorial Copilot v2
   -----------------------------------------------------------------------------
   Portado de la ingeniería inversa del sitio (release BR CL 61084164). Cada
   constante está etiquetada:

     MEDIDO  = sale del asset del juego o de una respuesta real de su solver
               (evidencia en docs/evidence/).
     MODELO  = decisión de diseño nuestra para completar lo que el servidor no
               expone (su solver es propietario y no publica su cinemática).

   Diferencias con el modelo "Titan" que ya tenía app.js:
     · El bus vuela a 800 m y a 75 m/s (no 850 / 73,3 uTitan).
     · El despliegue es a 100 m sobre el suelo y la reapertura no baja de 35 m.
     · Velocidades del asset: picada 60 m/s de descenso / 24 de deriva,
       planeo 18 / 20, redespliegue 18 de deriva.
     · Se respeta el cooldown de corte del planeador (2,0 s).
     · No hay reparto fijo 58/28/8/6: el tiempo sale de la geometría del vuelo.

   Unidades: el modelo trabaja en METROS. Las coordenadas del mapa están en
   centímetros (el mundo de teselas mide 299926 cm = 2999,26 m; medido en su
   alignment.json), así que acá se convierte en la frontera.
   ============================================================================= */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FLIGHT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CM_PER_M = 100; // 1 m = 100 unidades del mapa (cm)

  var CONST = {
    /* --- medido: flight-44-00-61084164-r1.json (asset del build) --- */
    busAltitudeM: 800,
    busSpeedMps: 75,
    diveDescentMinMps: 12,
    diveDescentMaxMps: 60,
    diveLateralMaxMps: 24,
    glideDescentMinMps: 5,
    glideDescentMaxMps: 18, // = physicsNotes.maxLowGlideSpeed del solver
    glideLateralMaxMps: 20,
    redeployLateralMaxMps: 18,
    deployAglM: 100, // = deployTraceM
    reopenMinAglM: 35, // = deployLowLimitM
    cutCooldownS: 2.0, // = glider_cut.initialCooldownSeconds (GliderRelease_Data)
    openTimeS: 1.0,
    scanWorldZM: 370,

    /* --- modelo: calibrado contra el vuelo de referencia --- */
    envelope: 0.79, // fracción de la envolvente de velocidad que se usa (ver tools/verify-model.cjs)
    reopenTimeS: 0.5,
    glideAfterReopenMps: 18,
  };

  /* Vuelo de referencia (docs/evidence/solve_result.json), en metros:
     bus de (-874.03,-534.05) a (1045.5,455.7), destino (85.73,5.81) z=5.24.
     eta 31.35 · bus 11.52 · aire 19.83 · freefall 14.20 · glide 5.63.       */
  var REFERENCE = {
    label: 'baseline CL 61084164',
    busStart: { x: -874.03, y: -534.05 },
    busEnd: { x: 1045.5, y: 455.7 },
    target: { x: 85.73, y: 5.81 },
    targetGroundZM: 5.24,
    etaS: 31.35,
    busS: 11.52,
    airS: 19.83,
    jumpFraction: 0.4,
  };

  var STRATEGIES = { traditional: 'Sin cortar', immediate: 'Corte inmediato', late: 'Corte tardío' };

  /* ------------------------------------------------------------------ utils */
  function dist2(ax, ay, bx, by) {
    var dx = bx - ax;
    var dy = by - ay;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function toM(p) {
    return { x: p.x / CM_PER_M, y: p.y / CM_PER_M };
  }

  function toCm(p) {
    return { x: p.x * CM_PER_M, y: p.y * CM_PER_M };
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  /* --------------------------------------------------- perfil de una pierna
     Cada fase consume una franja de altitud (m) y baja a una tasa (m/s). El
     tiempo sale de esa franja; la deriva máxima es tasa_de_deriva × tiempo.   */
  function leg(opts) {
    var t = opts.descentM / opts.descentMps;
    return {
      name: opts.name,
      seconds: t,
      descentM: opts.descentM,
      descentMps: opts.descentM > 0 ? opts.descentM / t : 0,
      lateralCapM: opts.lateralMps * t,
      lateralMps: opts.lateralMps,
    };
  }

  /* Construye la secuencia de fases para una altitud y una estrategia dadas.
     `slow` ≥ 1 frena todas las tasas de descenso: baja más lento para tener
     más tiempo (y por lo tanto más deriva disponible) en drops largos.       */
  function buildPhases(altM, opts) {
    var env = opts.envelope;
    var slow = opts.slow;
    var diveV = (CONST.diveDescentMaxMps * env) / slow;
    var diveLat = CONST.diveLateralMaxMps * env;
    var glideV = (CONST.glideDescentMaxMps * env) / slow;
    var glideLat = CONST.glideLateralMaxMps * env;
    var rediveLat = CONST.redeployLateralMaxMps * env;

    var phases = [];
    var alt = altM;

    /* 1. caída libre hasta el AGL de despliegue */
    var deployAgl = Math.min(CONST.deployAglM, Math.max(10, alt - 10));
    var dh1 = Math.max(0, alt - deployAgl);
    if (dh1 > 0) {
      phases.push(leg({ name: 'Freefall', descentM: dh1, descentMps: diveV, lateralMps: diveLat }));
      alt -= dh1;
    }

    /* 2. apertura del planeador */
    var openM = Math.min(alt, glideV * CONST.openTimeS);
    phases.push(leg({ name: 'Glider opening', descentM: openM, descentMps: glideV, lateralMps: 0 }));
    alt -= openM;

    var strategy = opts.strategy;
    if (strategy === 'immediate' || strategy === 'late') {
      /* 3. planeo hasta el corte (mínimo: cooldown del planeador) */
      var glideTarget = strategy === 'immediate' ? CONST.cutCooldownS : Math.max(CONST.cutCooldownS, 4);
      var glideM = Math.min(alt - CONST.reopenMinAglM, glideV * glideTarget);
      if (glideM > 0) {
        phases.push(leg({ name: 'Glide', descentM: glideM, descentMps: glideV, lateralMps: glideLat }));
        alt -= glideM;
      }
      /* 4. repliegue: caída rápida con deriva limitada */
      var rediveM = Math.max(0, alt - CONST.reopenMinAglM);
      if (rediveM > 0) {
        phases.push(leg({ name: 'Redive', descentM: rediveM, descentMps: diveV, lateralMps: rediveLat }));
        alt -= rediveM;
      }
      /* 5. reapertura */
      var reopenM = Math.min(alt, glideV * CONST.reopenTimeS);
      if (reopenM > 0) {
        phases.push(leg({ name: 'Redeployment', descentM: reopenM, descentMps: glideV, lateralMps: glideLat }));
        alt -= reopenM;
      }
      /* 6. planeo final hasta el suelo */
      if (alt > 0) phases.push(leg({ name: 'Final glide', descentM: alt, descentMps: glideV, lateralMps: glideLat }));
    } else {
      /* sin corte: un solo planeo hasta el suelo */
      if (alt > 0) phases.push(leg({ name: 'Final glide', descentM: alt, descentMps: glideV, lateralMps: glideLat }));
    }

    var air = 0;
    var cap = 0;
    for (var i = 0; i < phases.length; i++) {
      air += phases[i].seconds;
      cap += phases[i].lateralCapM;
    }
    return { phases: phases, airS: air, lateralCapM: cap };
  }

  /* Reparte la distancia horizontal entre las fases según su capacidad. */
  function allocate(phases, distanceM) {
    var cap = 0;
    var i;
    for (i = 0; i < phases.length; i++) cap += phases[i].lateralCapM;
    if (cap <= 0) return { ok: distanceM < 1e-9, share: 0 };
    var share = distanceM / cap;
    for (i = 0; i < phases.length; i++) {
      phases[i].lateralM = phases[i].lateralCapM * share;
      phases[i].lateralMps = phases[i].seconds > 0 ? phases[i].lateralM / phases[i].seconds : 0;
    }
    return { ok: share <= 1 + 1e-9, share: share };
  }

  /* ------------------------------------------------------------- plan de vuelo
     jump/target: {x,y} en centímetros. Devuelve el plan completo con las
     mismas claves que usaba el modelo Titan para que el dibujo no cambie.     */
  function plan(jump, target, options) {
    var opts = Object.assign(
      {
        targetGroundZM: 0,
        strategy: 'immediate',
        envelope: CONST.envelope,
        jumpAltitudeM: CONST.busAltitudeM,
      },
      options || {},
    );

    var j = toM(jump);
    var t = toM(target);
    var distanceM = dist2(j.x, j.y, t.x, t.y);
    var altM = opts.jumpAltitudeM - opts.targetGroundZM;

    if (altM <= CONST.deployAglM * 0.5) {
      return { ok: false, reachable: false, reason: 'altitud insuficiente', distanceM: distanceM };
    }

    /* bisecta el frenado mínimo que permite cubrir la distancia */
    var lo = 1;
    var hi = 1;
    var built = null;
    for (var k = 0; k < 40; k++) {
      built = buildPhases(altM, { envelope: opts.envelope, slow: hi, strategy: opts.strategy });
      if (built.lateralCapM >= distanceM) break;
      hi *= 1.25;
      if (hi > 40) break;
    }
    if (!built || built.lateralCapM < distanceM) {
      return { ok: false, reachable: false, reason: 'fuera de alcance', distanceM: distanceM, airS: built && built.airS };
    }
    if (built.lateralCapM > distanceM * 1.0001) {
      /* refinamiento: el frenado justo necesario */
      for (var s = 0; s < 24; s++) {
        var mid = (lo + hi) / 2;
        var probe = buildPhases(altM, { envelope: opts.envelope, slow: mid, strategy: opts.strategy });
        if (probe.lateralCapM >= distanceM) hi = mid;
        else lo = mid;
      }
      built = buildPhases(altM, { envelope: opts.envelope, slow: hi, strategy: opts.strategy });
    }

    var alloc = allocate(built.phases, distanceM);
    var n = { x: distanceM > 0 ? (t.x - j.x) / distanceM : 0, y: distanceM > 0 ? (t.y - j.y) / distanceM : 0 };

    /* traza: un punto por fase, en cm */
    var cursor = { x: j.x, y: j.y };
    var z = altM;
    var tAbs = 0;
    var segments = [];
    var sections = [];
    var marks = { deploy: null, cut: null, reopen: null };
    var glideDistanceM = 0;

    for (var i = 0; i < built.phases.length; i++) {
      var ph = built.phases[i];
      if (ph.seconds <= 0) continue;
      var from = { x: cursor.x, y: cursor.y };
      cursor = { x: cursor.x + n.x * ph.lateralM, y: cursor.y + n.y * ph.lateralM };
      var fromZ = z;
      z -= ph.descentM;

      if (ph.name === 'Freefall') marks.deploy = { point: cursor, t: tAbs + ph.seconds, z: z, fromZ: fromZ };
      if (ph.name === 'Glide') marks.cut = { point: cursor, t: tAbs + ph.seconds, z: z };
      if (ph.name === 'Redeployment') marks.reopen = { point: cursor, t: tAbs + ph.seconds, z: z };
      if (ph.name !== 'Freefall') glideDistanceM += ph.lateralM;

      var type = ph.name === 'Freefall' ? 'freefall' : ph.name === 'Redive' ? 'cut-fall' : 'glide';
      /* `zero` marca las fases sin deriva (la apertura): no dibujan tramo */
      segments.push({
        type: type,
        phase: ph.name,
        from: toCm(from),
        to: toCm(cursor),
        time: ph.seconds,
        descentM: ph.descentM,
        zero: ph.lateralM <= 1e-6,
      });
      sections.push({ name: ph.name, seconds: ph.seconds, start: tAbs, end: tAbs + ph.seconds });
      tAbs += ph.seconds;
    }

    if (!marks.cut && (opts.strategy === 'immediate' || opts.strategy === 'late')) {
      /* sin planeo previo al corte: el corte cae al abrir */
      marks.cut = { point: marks.deploy ? marks.deploy.point : cursor, t: marks.deploy ? marks.deploy.t : tAbs, z: marks.deploy ? marks.deploy.z : z };
    }

    var tBus = opts.busStart
      ? dist2(toM(opts.busStart).x, toM(opts.busStart).y, j.x, j.y) / CONST.busSpeedMps
      : 0;

    return {
      ok: true,
      reachable: true,
      strategy: opts.strategy,
      method: opts.strategy === 'traditional' ? 'traditional' : 'cut',
      jumpPoint: toCm(j),
      landingPoint: toCm(t),
      deployPoint: marks.deploy ? toCm(marks.deploy.point) : null,
      cutPoint: marks.cut ? toCm(marks.cut.point) : null,
      reopenPoint: marks.reopen ? toCm(marks.reopen.point) : null,
      segments: segments,
      sections: sections,
      /* --- tiempos (s) --- */
      bus: tBus,
      air: tAbs,
      totalTime: tBus + tAbs,
      eta: tBus + tAbs,
      t_bus: tBus,
      t_freefall: sections.length ? sections[0].seconds : 0,
      reopenSeconds: marks.reopen ? tBus + marks.reopen.t : null,
      /* --- geometría (m) --- */
      distanceM: distanceM,
      glideDistanceM: glideDistanceM,
      deployAglM: CONST.deployAglM,
      /* --- diagnósticos del modelo --- */
      slow: hi,
      envelope: opts.envelope,
      jumpAltitudeM: opts.jumpAltitudeM,
      alfa: alloc.share,
      lateralCapM: built.lateralCapM,
      deployZM: marks.deploy ? marks.deploy.z + opts.targetGroundZM : null,
    };
  }

  /* --------------------------------------------------------------- búsqueda
     Barre puntos de salto sobre la línea del bus y devuelve las mejores rutas
     ordenadas por ETA total (bus + aire), que es el criterio medido en el
     original. `samples` = 400 mantiene la paridad con el modelo anterior.      */
  function solve(busStart, busEnd, target, options) {
    var opts = Object.assign({ samples: 400, maxRoutes: 3, minSepT: 0.03, strategy: 'auto' }, options || {});
    var s = toM(busStart);
    var e = toM(busEnd);
    var dx = e.x - s.x;
    var dy = e.y - s.y;
    var len2 = dx * dx + dy * dy;
    if (len2 === 0) return { routes: [], best: null, evaluados: 0 };

    var tProj = clamp(((toM(target).x - s.x) * dx + (toM(target).y - s.y) * dy) / len2, 0, 1);
    var strategies =
      opts.strategy === 'auto' ? ['immediate', 'late', 'traditional'] : [opts.strategy];

    var all = [];
    var ts = [tProj];
    for (var k = 0; k < opts.samples; k++) ts.push(k / (opts.samples - 1));

    for (var i = 0; i < ts.length; i++) {
      var tFrac = ts[i];
      var jumpM = { x: s.x + dx * tFrac, y: s.y + dy * tFrac };
      for (var st = 0; st < strategies.length; st++) {
        var p = plan(toCm(jumpM), target, {
          busStart: busStart,
          targetGroundZM: opts.targetGroundZM || 0,
          strategy: strategies[st],
          jumpAltitudeM: opts.jumpAltitudeM || CONST.busAltitudeM,
          envelope: opts.envelope || CONST.envelope,
        });
        if (p.ok) all.push(Object.assign({}, p, { t: tFrac, jumpFraction: tFrac }));
      }
    }

    all.sort(function (a, b) {
      return a.eta - b.eta;
    });

    var out = [];
    for (var m = 0; m < all.length && out.length < opts.maxRoutes; m++) {
      if (out.every(function (r) { return Math.abs(r.t - all[m].t) >= opts.minSepT; })) out.push(all[m]);
    }

    return { routes: out, best: out[0] || null, evaluados: all.length, tProj: tProj };
  }

  /* ------------------------------------------------- línea de bus por rumbo
     Reconstruye el "dropmap" del original (que está detrás de un login):
     para cada rumbo, la mejor línea que cruza la isla por el centro.          */
  function busLineForBearing(bearingDeg, halfSizeM, center, offset) {
    var c = center || { x: 0, y: 0 };
    var th = (bearingDeg * Math.PI) / 180;
    var dx = Math.cos(th);
    var dy = Math.sin(th);
    /* corrimiento perpendicular: el original también barre offsets laterales */
    if (offset) {
      c = { x: c.x - dy * halfSizeM * offset, y: c.y + dx * halfSizeM * offset };
    }
    var lo = -1e9;
    var hi = 1e9;
    var pairs = [
      [c.x, dx],
      [c.y, dy],
    ];
    for (var i = 0; i < 2; i++) {
      var o = pairs[i][0];
      var d = pairs[i][1];
      if (Math.abs(d) < 1e-9) continue;
      var u1 = (-halfSizeM - o) / d;
      var u2 = (halfSizeM - o) / d;
      lo = Math.max(lo, Math.min(u1, u2));
      hi = Math.min(hi, Math.max(u1, u2));
    }
    return [
      { x: c.x + dx * lo, y: c.y + dy * lo },
      { x: c.x + dx * hi, y: c.y + dy * hi },
    ];
  }

  function sweepBearings(target, options) {
    var opts = Object.assign(
      { stepDeg: 15, halfSizeM: 1300, samples: 60, top: 8, offsets: [0], topRoutes: 1 },
      options || {},
    );
    var rows = [];
    for (var b = 0; b < 360; b += opts.stepDeg) {
      for (var k = 0; k < opts.offsets.length; k++) {
        var off = opts.offsets[k];
        var line = busLineForBearing(b, opts.halfSizeM, null, off);
        var res = solve(toCm(line[0]), toCm(line[1]), target, {
          samples: opts.samples,
          maxRoutes: 1,
          targetGroundZM: opts.targetGroundZM || 0,
        });
        if (!res.best) continue;
        rows.push({
          bearingDeg: b,
          offset: off,
          start: toCm(line[0]),
          end: toCm(line[1]),
          eta: res.best.eta,
          bus: res.best.bus,
          air: res.best.air,
          distanceM: res.best.distanceM,
          jumpFraction: res.best.jumpFraction,
          strategy: res.best.strategy,
          route: res.best,
        });
      }
    }
    rows.sort(function (a, b) {
      return a.eta - b.eta;
    });
    return rows;
  }

  /* ------------------------------------------------------- cobertura de suelo
     El original mide, alrededor del destino, 36 aproximaciones con radio de
     8 m. Eso necesita datos de colisión que este repo no tiene: sin sampler
     devuelve `measured:false` en vez de inventar un número.                   */
  function coverage(target, sampler, options) {
    var opts = Object.assign({ bearings: 36, radiusM: 8, goalCoverage: 0.28 }, options || {});
    if (typeof sampler !== 'function') {
      return {
        measured: false,
        reason: 'sin datos de colisión en este repo (el original usa su grilla de 2033² a 1,28 m)',
        radiusM: opts.radiusM,
        totalBearings: opts.bearings,
        clearBearings: null,
        coverage: null,
        goalMet: null,
      };
    }
    var clear = 0;
    for (var k = 0; k < opts.bearings; k++) {
      var th = (2 * Math.PI * k) / opts.bearings;
      var ok = sampler({
        x: target.x + Math.cos(th) * opts.radiusM,
        y: target.y + Math.sin(th) * opts.radiusM,
        azimuthDeg: (360 * k) / opts.bearings,
        radiusM: opts.radiusM,
      });
      if (ok) clear++;
    }
    var cov = clear / opts.bearings;
    return {
      measured: true,
      radiusM: opts.radiusM,
      totalBearings: opts.bearings,
      clearBearings: clear,
      coverage: cov,
      goalMet: cov >= opts.goalCoverage,
    };
  }

  /* Radio del anillo de salto (m): el punto desde el que se llega exacto con
     la envoltura completa, sin frenar. Deriva del asset, no del modelo.      */
  function jumpRingRadiusM(targetAltitudeM, options) {
    var opts = Object.assign({ jumpAltitudeM: CONST.busAltitudeM, deployAglM: CONST.deployAglM }, options || {});
    var dh1 = Math.max(0, opts.jumpAltitudeM - targetAltitudeM - opts.deployAglM);
    var dive = (CONST.diveLateralMaxMps * dh1) / CONST.diveDescentMaxMps;
    var glide = (CONST.glideLateralMaxMps * opts.deployAglM) / CONST.glideDescentMaxMps;
    return dive + glide;
  }

  function deployRingRadiusM(options) {
    var opts = Object.assign({ deployAglM: CONST.deployAglM }, options || {});
    return (CONST.glideLateralMaxMps * opts.deployAglM) / CONST.glideDescentMaxMps;
  }

  return {
    CONST: CONST,
    REFERENCE: REFERENCE,
    STRATEGIES: STRATEGIES,
    CM_PER_M: CM_PER_M,
    toM: toM,
    toCm: toCm,
    dist2: dist2,
    plan: plan,
    solve: solve,
    sweepBearings: sweepBearings,
    busLineForBearing: busLineForBearing,
    coverage: coverage,
    jumpRingRadiusM: jumpRingRadiusM,
    deployRingRadiusM: deployRingRadiusM,
  };
});
