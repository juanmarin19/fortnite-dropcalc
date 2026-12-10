/* =============================================================================
   Fortnite Drop Calculator — alineación automática de capturas
   -----------------------------------------------------------------------------
   Dada una captura del mapa del juego, calcula la transformación que la ubica
   sobre el mapa de la app, sin intervención del usuario:

       worldX = ox + s * px        (px = píxel de la captura de análisis)
       worldY = oy - s * py

   Cómo:
     · Se compara la captura contra una referencia embebida del mapa
       (assets/map-ref.js, generada desde los tiles) usando dos señales:
       intensidad en gris y bordes (Sobel). La combinación es invariante a
       cambios lineales de brillo/contraste, así que funciona aunque el render
       del juego no sea idéntico a los tiles.
     · Se prueban muchas escalas posibles; para cada una, el mejor
       desplazamiento por correlación cruzada normalizada (NCC) sobre bordes
       suavizados (búsqueda gruesa). Después se refinan las mejores candidatas
       en resoluciones cada vez más finas, verificando con gris + bordes.
     · Todo es correlación de imágenes: no hay backend ni IA.
   ============================================================================= */
(function () {
  'use strict';

  const WORLD = 299926; // extensión del mundo (igual que app.js)
  const HALF = 149963;
  const LEVELS = [128, 256, 512];
  const REF_SIZE = 512;
  const FINAL_LEVEL = 512;

  /* Rango de escala a probar (unidades del mundo por píxel de análisis).
     Cubre desde un mapa muy ampliado hasta una captura con paneles grandes. */
  const S_MIN = 40;
  const S_MAX = 500;
  const S_COUNT = 24;

  const TOP_CANDIDATES = 6;
  const MIN_OK = 0.32; // debajo de esto no se puede ubicar la captura
  const MIN_CONFIDENT = 0.4; // desde acá la alineación se considera confiable

  const state = {
    ref: null,
    ready: null,
    last: null,
  };

  /* ======================= IMAGEN: gris y bordes ========================== */

  function grayFromImageData(data, w, h) {
    const out = new Float32Array(w * h);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) / 255;
    }
    return out;
  }

  function sobel(gray, w, h) {
    const out = new Float32Array(w * h);
    let max = 1e-6;
    for (let y = 1; y < h - 1; y++) {
      let p = y * w + 1;
      for (let x = 1; x < w - 1; x++, p++) {
        const tl = gray[p - w - 1];
        const tc = gray[p - w];
        const tr = gray[p - w + 1];
        const ml = gray[p - 1];
        const mr = gray[p + 1];
        const bl = gray[p + w - 1];
        const bc = gray[p + w];
        const br = gray[p + w + 1];
        const gx = tr + 2 * mr + br - (tl + 2 * ml + bl);
        const gy = bl + 2 * bc + br - (tl + 2 * tc + tr);
        const v = Math.sqrt(gx * gx + gy * gy);
        out[p] = v;
        if (v > max) max = v;
      }
    }
    for (let i = 0; i < out.length; i++) out[i] /= max;
    return out;
  }

  /* Desenfoque de caja 3x3 (para que la búsqueda gruesa tolere 1-2 px). */
  function blur3(src, w, h) {
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const l = x > 0 ? src[row + x - 1] : src[row + x];
        const c = src[row + x];
        const r = x < w - 1 ? src[row + x + 1] : c;
        tmp[row + x] = (l + c + r) / 3;
      }
    }
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const up = y > 0 ? row - w : row;
      const dn = y < h - 1 ? row + w : row;
      for (let x = 0; x < w; x++) {
        out[row + x] = (tmp[up + x] + tmp[row + x] + tmp[dn + x]) / 3;
      }
    }
    return out;
  }

  function refPrepared(img, size) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, size, size);
    const d = ctx.getImageData(0, 0, size, size);
    return grayFromImageData(d.data, size, size);
  }

  /* ======================= INICIALIZACIÓN ================================ */

  function init() {
    if (state.ready) return state.ready;
    state.ready = new Promise(function (resolve) {
      const M = window.MAP_REF;
      if (!M || !M.data) {
        resolve(false);
        return;
      }
      const img = new Image();
      img.onload = function () {
        try {
          const refSize = M.size || REF_SIZE;
          const levels = {};
          for (let i = 0; i < LEVELS.length; i++) {
            const L = LEVELS[i];
            const gray = refPrepared(img, L);
            const edge = sobel(gray, L, L);
            levels[L] = {
              size: L,
              gray: gray,
              edge: edge,
              edgeBlur: blur3(edge, L, L),
            };
          }
          state.ref = { levels: levels, size: refSize };
          resolve(true);
        } catch (e) {
          resolve(false);
        }
      };
      img.onerror = function () {
        resolve(false);
      };
      img.src = M.data;
    });
    return state.ready;
  }

  function ensureRef() {
    return init();
  }

  /* ======================= NCC =========================================== */

  function ncc(refArr, R, tpl, tw, th, ox, oy, step) {
    let n = 0;
    let st = 0;
    let st2 = 0;
    let sr = 0;
    let sr2 = 0;
    let str = 0;
    for (let j = 0; j < th; j += step) {
      const rBase = (oy + j) * R + ox;
      const tBase = j * tw;
      for (let i = 0; i < tw; i += step) {
        const t = tpl[tBase + i];
        const r = refArr[rBase + i];
        st += t;
        st2 += t * t;
        sr += r;
        sr2 += r * r;
        str += t * r;
        n++;
      }
    }
    if (n < 16) return -1;
    const cov = str - (st * sr) / n;
    const vt = st2 - (st * st) / n;
    const vr = sr2 - (sr * sr) / n;
    const den = Math.sqrt(vt * vr);
    return den > 1e-12 ? cov / den : -1;
  }

  function renderTemplate(srcCanvas, crop, tw, th) {
    const c = document.createElement('canvas');
    c.width = tw;
    c.height = th;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(srcCanvas, crop.x0, crop.y0, crop.w, crop.h, 0, 0, tw, th);
    const d = ctx.getImageData(0, 0, tw, th);
    const gray = grayFromImageData(d.data, tw, th);
    const edge = sobel(gray, tw, th);
    return { gray: gray, edge: edge, edgeBlur: blur3(edge, tw, th) };
  }

  /* ======================= BÚSQUEDA ====================================== */

  function pickLevel(crop, s) {
    let best = null;
    for (let i = 0; i < LEVELS.length; i++) {
      const L = LEVELS[i];
      if (!state.ref.levels[L]) continue;
      const tw = Math.round((crop.w * s * L) / WORLD);
      const th = Math.round((crop.h * s * L) / WORLD);
      if (tw < 24 || th < 24) continue;
      if (tw > L - 2 || th > L - 2) continue;
      const cost = ((L - tw) * (L - th) * tw * th) / 64;
      if (cost > 120e6) continue;
      const discriminative = Math.min(tw, th) >= 40;
      if (!best) best = { L: L, tw: tw, th: th, cost: cost, good: discriminative };
      else if (discriminative && !best.good) best = { L: L, tw: tw, th: th, cost: cost, good: discriminative };
      else if (discriminative === best.good && cost < best.cost)
        best = { L: L, tw: tw, th: th, cost: cost, good: discriminative };
    }
    return best;
  }

  function refineOffset(level, tpl, tw, th, ox, oy, radius, useGray) {
    const R = level;
    const refArr = useGray ? state.ref.levels[R].gray : state.ref.levels[R].edge;
    const tplArr = useGray ? tpl.gray : tpl.edge;
    const maxX = R - tw;
    const maxY = R - th;
    let best = { v: -1, ox: ox, oy: oy };
    for (let dy = -radius; dy <= radius; dy++) {
      const y = oy + dy;
      if (y < 0 || y > maxY) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const x = ox + dx;
        if (x < 0 || x > maxX) continue;
        const v = ncc(refArr, R, tplArr, tw, th, x, y, 1);
        if (v > best.v) best = { v: v, ox: x, oy: y };
      }
    }
    return best;
  }

  /* Score combinado (bordes + gris) en el nivel final. */
  function combinedScore(level, tpl, tw, th, ox, oy) {
    const R = level;
    const e = ncc(state.ref.levels[R].edge, R, tpl.edge, tw, th, ox, oy, 1);
    const g = ncc(state.ref.levels[R].gray, R, tpl.gray, tw, th, ox, oy, 1);
    return 0.6 * e + 0.4 * g;
  }

  function coarseSearch(level, tpl, tw, th) {
    const R = level;
    const refEdge = state.ref.levels[R].edgeBlur;
    const tplEdge = tpl.edgeBlur;
    const maxX = R - tw;
    const maxY = R - th;
    let best = null;
    for (let oy = 0; oy <= maxY; oy += 2) {
      for (let ox = 0; ox <= maxX; ox += 2) {
        const v = ncc(refEdge, R, tplEdge, tw, th, ox, oy, 2);
        if (!best || v > best.v) best = { v: v, ox: ox, oy: oy };
      }
    }
    return best;
  }

  /* ======================= ALINEACIÓN =================================== */

  /* Se prueban varios recortes: si la captura tiene paneles/márgenes grandes,
     un recorte más chico evita meter UI en la comparación; si el mapa ocupa
     casi todo el cuadro, un recorte más grande da más precisión. */
  const CROPS = [
    { x0: 0.2, y0: 0.15, x1: 0.8, y1: 0.85 },
    { x0: 0.1, y0: 0.07, x1: 0.9, y1: 0.93 },
    { x0: 0.28, y0: 0.22, x1: 0.72, y1: 0.78 },
  ];

  function align(imageData, sourceCanvas) {
    const results = [];
    const t0 = Date.now();
    let chain = Promise.resolve();
    CROPS.forEach(function (frac) {
      chain = chain.then(function () {
        if (results.length) {
          const bestSoFar = results.reduce(function (a, b) {
            return b.score > a.score ? b : a;
          });
          if (bestSoFar.score >= 0.72) return null; // ya es confiable
        }
        return alignOnce(imageData, sourceCanvas, frac).then(function (r) {
          if (r && r.ok) results.push(Object.assign({}, r, { cropFrac: frac }));
        });
      });
    });
    return chain.then(function () {
      const final = results.reduce(function (a, b) {
        return !a || b.score > a.score ? b : a;
      }, null);
      if (!final) {
        return { ok: false, reason: 'sin-alineacion', ms: Date.now() - t0, attempts: CROPS.length };
      }
      /* un candidato de recorte más grande suele ser más preciso: si hay dos
         con score parecido, elegir el que usa más mapa */
      const near = results.filter(function (r) {
        return final.score - r.score < 0.04;
      });
      const better = near.reduce(function (a, b) {
        return !a || b.template[0] > a.template[0] ? b : a;
      }, null);
      const chosen = better && better.score >= final.score - 0.04 ? better : final;
      chosen.ms = Date.now() - t0;
      chosen.attempts = results.length;
      state.last = chosen;
      return chosen;
    });
  }

  function alignOnce(imageData, sourceCanvas, frac) {
    return ensureRef().then(function (okRef) {
      if (!okRef) return { ok: false, reason: 'sin-referencia' };
      const W = imageData.width;
      const H = imageData.height;
      const crop = {
        x0: Math.round(W * frac.x0),
        y0: Math.round(H * frac.y0),
        w: Math.round(W * (frac.x1 - frac.x0)),
        h: Math.round(H * (frac.y1 - frac.y0)),
      };
      const t0 = Date.now();

      /* 1) barrido de escalas */
      const candidates = [];
      for (let i = 0; i < S_COUNT; i++) {
        const s = S_MIN * Math.pow(S_MAX / S_MIN, i / (S_COUNT - 1));
        const lvl = pickLevel(crop, s);
        if (!lvl) continue;
        const tpl = renderTemplate(sourceCanvas, crop, lvl.tw, lvl.th);
        const coarse = coarseSearch(lvl.L, tpl, lvl.tw, lvl.th);
        if (!coarse) continue;
        /* afinar el desplazamiento de cada candidata antes de comparar */
        const ref = refineOffset(lvl.L, tpl, lvl.tw, lvl.th, coarse.ox, coarse.oy, 4, false);
        candidates.push({
          s: s,
          L: lvl.L,
          tw: lvl.tw,
          th: lvl.th,
          ox: ref.ox,
          oy: ref.oy,
          v: ref.v,
        });
      }
      if (!candidates.length) return { ok: false, reason: 'sin-candidatos' };
      candidates.sort(function (a, b) {
        return b.v - a.v;
      });

      /* 2) refinar escala y posición de las mejores */
      let best = null;
      const sFactors = [0.94, 0.97, 1, 1.03, 1.06];
      const top = candidates.slice(0, TOP_CANDIDATES);
      for (let c = 0; c < top.length; c++) {
        const cand = top[c];
        for (let f = 0; f < sFactors.length; f++) {
          const s = cand.s * sFactors[f];
          const lvl = pickLevel(crop, s);
          if (!lvl) continue;
          const tpl = renderTemplate(sourceCanvas, crop, lvl.tw, lvl.th);
          const predX = Math.round((cand.ox * lvl.L) / cand.L);
          const predY = Math.round((cand.oy * lvl.L) / cand.L);
          const ref = refineOffset(lvl.L, tpl, lvl.tw, lvl.th, predX, predY, 2, false);
          const ref2 = refineOffset(lvl.L, tpl, lvl.tw, lvl.th, ref.ox, ref.oy, 1, false);
          const score = 0.75 * ref2.v + 0.25 * ncc(state.ref.levels[lvl.L].gray, lvl.L, tpl.gray, lvl.tw, lvl.th, ref2.ox, ref2.oy, 2);
          if (
            !best ||
            score > best.score + 1e-4 ||
            (Math.abs(score - best.score) <= 1e-4 && Math.min(lvl.tw, lvl.th) > Math.min(best.tw, best.th))
          ) {
            best = {
              s: s,
              L: lvl.L,
              tw: lvl.tw,
              th: lvl.th,
              ox: ref2.ox,
              oy: ref2.oy,
              score: score,
            };
          }
        }
      }
      if (!best) return { ok: false, reason: 'sin-refinado' };

      /* 3) verificación final en 512, con score combinado bordes + gris */
      if (state.ref.levels[FINAL_LEVEL]) {
        const factors = [0.985, 0.9925, 1, 1.0075, 1.015];
        let finalBest = best;
        let finalScore = -1;
        for (let f = 0; f < factors.length; f++) {
          const s = best.s * factors[f];
          const tw = Math.round((crop.w * s * FINAL_LEVEL) / WORLD);
          const th = Math.round((crop.h * s * FINAL_LEVEL) / WORLD);
          if (tw < 24 || th < 24 || tw > FINAL_LEVEL - 2 || th > FINAL_LEVEL - 2) continue;
          const tpl = renderTemplate(sourceCanvas, crop, tw, th);
          const predX = Math.round((best.ox * FINAL_LEVEL) / best.L);
          const predY = Math.round((best.oy * FINAL_LEVEL) / best.L);
          const ref = refineOffset(FINAL_LEVEL, tpl, tw, th, predX, predY, 2, false);
          const sc = combinedScore(FINAL_LEVEL, tpl, tw, th, ref.ox, ref.oy);
          if (sc > finalScore) {
            finalScore = sc;
            finalBest = { s: s, L: FINAL_LEVEL, tw: tw, th: th, ox: ref.ox, oy: ref.oy, score: sc };
          }
        }
        best = finalBest;
        best.score = finalScore;
      }

      /* 4) transformación captura -> mundo */
      const L = best.L;
      const f = (best.tw / crop.w + best.th / crop.h) / 2; // px ref por px análisis
      const sWorld = (f * WORLD) / L;
      const oxWorld = -HALF + (best.ox - crop.x0 * f) * (WORLD / L);
      const oyWorld = HALF - (best.oy - crop.y0 * f) * (WORLD / L);
      const result = {
        ok: best.score >= MIN_OK,
        confident: best.score >= MIN_CONFIDENT,
        s: sWorld,
        ox: oxWorld,
        oy: oyWorld,
        score: best.score,
        level: L,
        template: [best.tw, best.th],
        crop: [crop.x0, crop.y0, crop.w, crop.h],
        candidates: candidates.slice(0, 6).map(function (c) {
          return { s: +c.s.toFixed(2), L: c.L, tw: c.tw, v: +c.v.toFixed(3) };
        }),
        ms: Date.now() - t0,
      };
      state.last = result;
      return result;
    });
  }

  window.MAPALIGN = {
    init: init,
    align: align,
    MIN_OK: MIN_OK,
    MIN_CONFIDENT: MIN_CONFIDENT,
    state: state,
    toWorld: function (result, p) {
      return { x: result.ox + result.s * p.x, y: result.oy - result.s * p.y };
    },
    /* para tests: NCC combinado de una transformación dada */
    scoreTransform: function (imageData, sourceCanvas, s, ox, oy) {
      return ensureRef().then(function (okRef) {
        if (!okRef) return null;
        const W = imageData.width;
        const H = imageData.height;
        const crop = {
          x0: Math.round(W * CROPS[0].x0),
          y0: Math.round(H * CROPS[0].y0),
          w: Math.round(W * (CROPS[0].x1 - CROPS[0].x0)),
          h: Math.round(H * (CROPS[0].y1 - CROPS[0].y0)),
        };
        const L = FINAL_LEVEL;
        const f = (s * L) / WORLD;
        const tw = Math.round(crop.w * f);
        const th = Math.round(crop.h * f);
        if (tw < 24 || th < 24 || tw > L - 2 || th > L - 2) {
          return { error: 'template-fuera-de-rango', tw: tw, th: th };
        }
        const tpl = renderTemplate(sourceCanvas, crop, tw, th);
        const oxRef = Math.round(((ox + s * crop.x0 + HALF) * L) / WORLD);
        const oyRef = Math.round(((HALF - oy + s * crop.y0) * L) / WORLD);
        let best = { v: -1 };
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const x = oxRef + dx;
            const y = oyRef + dy;
            if (x < 0 || y < 0 || x + tw > L || y + th > L) continue;
            const e = ncc(state.ref.levels[L].edge, L, tpl.edge, tw, th, x, y, 1);
            const g = ncc(state.ref.levels[L].gray, L, tpl.gray, tw, th, x, y, 1);
            const v = 0.6 * e + 0.4 * g;
            if (v > best.v) best = { v: v, ox: x, oy: y };
          }
        }
        return { score: best.v, ox: best.ox, oy: best.oy, tw: tw, th: th };
      });
    },
  };
})();
