/* =============================================================================
   tools/verify-gapless.cjs — paridad con el solver de Gapless y coherencia
   Corre con `node tools/verify-gapless.cjs`.
   ============================================================================= */
'use strict';

const G = require('../gapless.js');

let fallos = 0;
function check(nombre, ok, detalle) {
  if (!ok) fallos++;
  console.log((ok ? '  ok   ' : '  FALLA') + '  ' + nombre + (detalle === undefined ? '' : '  →  ' + detalle));
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
// las coordenadas de referencia del sitio están normalizadas [0,1]:
// se pasan a cm con el mismo marco que usa la app (mundo de 299 926 cm centrado en 0)
const W = 299926;
const HALF = W / 2;
const cm = (p) => ({ x: p.x * W - HALF, y: p.y * W - HALF });

console.log('\n1) curvas y fases (tablas del sitio)');
const br = G.PHYSICS.br;
check('tiempo a 0 m = 16,5 s', near(G.airTimeFor(0, br), 16.5, 1e-9), G.airTimeFor(0, br));
check('tiempo a 1650 m = 89,7 s', near(G.airTimeFor(1650, br), 89.7, 1e-9), G.airTimeFor(1650, br));
check('crece con la distancia', G.airTimeFor(452, br) < G.airTimeFor(1027, br),
  G.airTimeFor(452, br).toFixed(1) + ' s vs ' + G.airTimeFor(1027, br).toFixed(1) + ' s');
check('fuera de alcance = Infinity', G.airTimeFor(1701, br) === Infinity);
const fr450 = G.phaseFractions(452, br);
check('fases a 452 m ≈ [0,80 · 0,85 · 0,96]',
  near(fr450[0], 0.799, 0.01) && near(fr450[1], 0.85, 0.01) && near(fr450[2], 0.96, 0.01),
  fr450.map((v) => v.toFixed(3)).join(' / '));

console.log('\n2) paridad con el solver del sitio (corrida de referencia)');
const R = G.REFERENCE;
const plan = G.solveGapless(cm(R.busStart), cm(R.busEnd), cm(R.target), { physics: br });
check('encontró plan alcanzable', plan.ok === true);
check('distancia de vuelo 283 m', near(plan.distanceM, R.plan.flightM, 0.5), plan.distanceM.toFixed(1) + ' m');
check('tiempo en el aire 18,96 s', near(plan.air, R.plan.timeS, 0.05), plan.air.toFixed(2) + ' s');
check('salto 188,4 m antes del punto más cercano', near(plan.leadM, R.plan.leadM, 0.5), plan.leadM.toFixed(1) + ' m');
check('corrimiento 211,2 m', near(plan.offsetM, R.plan.offsetM, 0.5), plan.offsetM.toFixed(1) + ' m');
check('fases: abre a 214 m, cierra a 232 m, descenso final desde 262 m',
  near(plan.phasesM.open, 214, 1.5) && near(plan.phasesM.close, 232, 1.5) && near(plan.phasesM.drop, 262, 1.5),
  [plan.phasesM.open, plan.phasesM.close, plan.phasesM.drop].map((v) => Math.round(v)).join(' / '));

console.log('\n3) invariantes');
const suma = plan.sections.reduce((a, s) => a + s.seconds, 0);
check('aire = suma de fases', near(suma, plan.air, 1e-9), suma.toFixed(3) + ' s');
check('eta = bus + aire', near(plan.bus + plan.air, plan.eta, 1e-9), plan.eta.toFixed(2) + ' s');
check('todos los tiempos positivos', plan.sections.every((s) => s.seconds > 0));
/* el sitio barre la RECTA del bus recortada al mapa, así que el salto puede
   caer fuera del segmento marcado: lo que tiene que cumplirse es la colinealidad */
check('el salto está sobre la recta del bus', (() => {
  const a = cm(R.busStart), b = cm(R.busEnd);
  const ax = a.x, ay = a.y, bx = b.x, by = b.y;
  const dx = bx - ax, dy = by - ay;
  const len = Math.hypot(dx, dy);
  const ux = dx / len, uy = dy / len;
  const rel = (plan.jumpPoint.x - ax) * uy - (plan.jumpPoint.y - ay) * ux; // distancia a la recta
  return Math.abs(rel) < 1;
})(), 'lead ' + plan.leadM.toFixed(0) + ' m (puede caer fuera del segmento)');
check('el plan termina en el destino',
  near(plan.landingPoint.x, cm(R.target).x, 1e-9) && near(plan.landingPoint.y, cm(R.target).y, 1e-9));

console.log('\n4) límites del modelo');
/* bus horizontal pegado al borde sur; destino en el borde norte: 2 800 m de
   corrimiento perpendicular, muy por encima del alcance de 1 700 m */
const lejos = G.solveGapless({ x: -140000, y: -140000 }, { x: 140000, y: -140000 }, { x: 140000, y: 140000 }, { physics: br });
check('destino inalcanzable se informa como tal', lejos.ok === false, lejos.reason);
const reload = G.solveGapless(cm(R.busStart), cm(R.busEnd), cm(R.target), { physics: G.PHYSICS.reload });
check('Reload usa su propio alcance (780 m)', reload.maxReachM === 780 && reload.physics === 'reload',
  reload.ok ? reload.distanceM.toFixed(0) + ' m' : reload.reason);

console.log('\n' + (fallos ? 'FALLARON ' + fallos + ' chequeos' : 'todo ok'));
process.exit(fallos ? 1 : 0);
