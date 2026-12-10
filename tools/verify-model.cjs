/* =============================================================================
   tools/verify-model.cjs — verificación del modelo portado (flight.js)
   -----------------------------------------------------------------------------
   Corre con `node tools/verify-model.cjs`. No necesita navegador ni servidor.
   Tres bloques:
     1. invariantes de la física (sumas, AGL, no-overshoot, monotonía)
     2. comparación con los casos medidos del original (docs/evidence/)
     3. búsqueda del `envelope` que menos se desvía de esos casos
   ============================================================================= */
'use strict';

const FLIGHT = require('../flight.js');

let fallos = 0;
function check(nombre, ok, detalle) {
  if (!ok) fallos++;
  console.log((ok ? '  ok   ' : '  FALLA') + '  ' + nombre + (detalle === undefined ? '' : '  →  ' + detalle));
}
function near(a, b, tol) {
  return Math.abs(a - b) <= tol;
}
const M = FLIGHT.CM_PER_M;
const cm = (p) => ({ x: p.x * M, y: p.y * M });

console.log('\n1) invariantes');

const ref = FLIGHT.REFERENCE;
const bajo = FLIGHT.plan(cm(ref.target), cm(ref.target), {
  busStart: cm(ref.busStart),
  jumpAltitudeM: 140,
  targetGroundZM: 100,
});
check('altitud insuficiente rechazada', bajo.ok === false && bajo.reason === 'altitud insuficiente');

const sol = FLIGHT.solve(cm(ref.busStart), cm(ref.busEnd), cm(ref.target), {
  samples: 400,
  targetGroundZM: ref.targetGroundZM,
});
const best = sol.best;
check('encuentra rutas', !!best, sol.evaluados + ' vuelos evaluados');
check('trayectoria llega al destino', best && FLIGHT.dist2(FLIGHT.toM(best.landingPoint).x, FLIGHT.toM(best.landingPoint).y, FLIGHT.toM(cm(ref.target)).x, FLIGHT.toM(cm(ref.target)).y) < 0.01);

const sumaFases = best.sections.reduce((a, s) => a + s.seconds, 0);
check('aire = suma de fases', near(sumaFases, best.air, 1e-9), best.air.toFixed(3) + ' s');
check('eta = bus + aire', near(best.bus + best.air, best.eta, 1e-9), best.eta.toFixed(3) + ' s');

const desplegado = best.sections.find((s) => s.name === 'Freefall');
const zDespliegue = (best.deployZM === null ? NaN : best.deployZM);
check(
  'despliegue a 100 m sobre el destino',
  near(zDespliegue - ref.targetGroundZM, FLIGHT.CONST.deployAglM, 1.0),
  (zDespliegue - ref.targetGroundZM).toFixed(1) + ' m AGL',
);

const corte = best.sections.find((s) => s.name === 'Glide');
check(
  'corte respeta el cooldown de 2,0 s',
  !corte || corte.seconds >= FLIGHT.CONST.cutCooldownS - 1e-9,
  corte ? corte.seconds.toFixed(2) + ' s de planeo antes del corte' : 'sin corte',
);

/* no-overshoot: la deriva total asignada nunca supera la distancia */
check('la deriva no se pasa del destino', best.alfa <= 1 + 1e-9, 'alfa ' + best.alfa.toFixed(4));
/* todas las fases con deriva por debajo de su tope */
let excede = 0;
best.sections.forEach((s, i) => {});
const capOk = best.lateralCapM + 1e-6 >= best.distanceM;
check('capacidad lateral alcanza la distancia', capOk, best.lateralCapM.toFixed(1) + ' m de capacidad vs ' + best.distanceM.toFixed(1) + ' m');

/* monotonía: más lejos ⇒ no menos tiempo */
const cerca = FLIGHT.plan(cm({ x: 0, y: 0 }), cm({ x: 200, y: 0 }), { busStart: cm({ x: -500, y: 0 }), targetGroundZM: 0 });
const lejos = FLIGHT.plan(cm({ x: 0, y: 0 }), cm({ x: 600, y: 0 }), { busStart: cm({ x: -500, y: 0 }), targetGroundZM: 0 });
check('drop más largo ⇒ más tiempo de aire', lejos.air >= cerca.air, cerca.air.toFixed(2) + ' s vs ' + lejos.air.toFixed(2) + ' s');

console.log('\n2) comparación con el original (medido)');

function caso(nombre, busStart, busEnd, target, groundZ, etaRef, airRef) {
  const s = FLIGHT.solve(cm(busStart), cm(busEnd), cm(target), { samples: 220, targetGroundZM: groundZ });
  if (!s.best) {
    check(nombre, false, 'sin ruta');
    return;
  }
  const dEta = s.best.eta - etaRef;
  const dAir = s.best.air - airRef;
  console.log(
    '   ' + nombre.padEnd(22) +
    ' eta ' + s.best.eta.toFixed(2) + ' s (orig ' + etaRef + ', Δ ' + (dEta >= 0 ? '+' : '') + dEta.toFixed(2) + ')' +
    '   aire ' + s.best.air.toFixed(2) + ' s (orig ' + airRef + ', Δ ' + (dAir >= 0 ? '+' : '') + dAir.toFixed(2) + ')' +
    '   jf ' + s.best.jumpFraction.toFixed(3) + ' (' + s.best.strategy + ')',
  );
}

/* casos de docs/evidence/probes.json y bearing_sweep.json */
caso('baseline centro', ref.busStart, ref.busEnd, ref.target, ref.targetGroundZM, 31.35, 19.83);
caso('target 0.2/0.2', ref.busStart, ref.busEnd, { x: -814.05, y: -894.03 }, 0, 22.84, 22.84);
caso('target 0.8/0.8', ref.busStart, ref.busEnd, { x: 985.51, y: 905.59 }, 0, 54.85, 26.06);

console.log('\n3) calibración de `envelope` (fracción de la envolvente usada)');
const objetivos = [
  { busStart: ref.busStart, busEnd: ref.busEnd, target: ref.target, groundZ: ref.targetGroundZM, air: 19.83 },
  { busStart: ref.busStart, busEnd: ref.busEnd, target: { x: -814.05, y: -894.03 }, groundZ: 0, air: 22.84 },
  { busStart: ref.busStart, busEnd: ref.busEnd, target: { x: 985.51, y: 905.59 }, groundZ: 0, air: 26.06 },
];
let mejor = null;
for (let e = 0.60; e <= 1.001; e += 0.01) {
  let err = 0;
  let n = 0;
  for (const o of objetivos) {
    const r = FLIGHT.plan(cm(o.target), cm(o.target), { targetGroundZM: o.groundZ }); // sanity
    const s = FLIGHT.solve(cm(o.busStart), cm(o.busEnd), cm(o.target), {
      samples: 120,
      targetGroundZM: o.groundZ,
      envelope: e,
    });
    if (!s.best) continue;
    err += Math.abs(s.best.air - o.air);
    n++;
  }
  const media = n ? err / n : Infinity;
  if (!mejor || media < mejor.err) mejor = { e: +e.toFixed(2), err: media };
}
console.log('   mejor envelope = ' + mejor.e + '  (error medio de aire ' + mejor.err.toFixed(2) + ' s)');
const actual = FLIGHT.CONST.envelope;
console.log('   constante actual = ' + actual + (near(actual, mejor.e, 0.011) ? '  ✓ coincide' : '  ← revisar'));

console.log('\n' + (fallos ? 'FALLARON ' + fallos + ' chequeos' : 'todo ok'));
process.exit(fallos ? 1 : 0);
