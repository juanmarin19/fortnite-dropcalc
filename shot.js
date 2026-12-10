/* =============================================================================
   Fortnite Drop Calculator — la ruta del bus desde una captura
   -----------------------------------------------------------------------------
   Flujo: marcás el destino en el mapa, subís una captura del mapa con la ruta
   del bus, la app detecta la línea (sin importar el color: busca el color más
   "uniforme y alargado" de la imagen), la ubica sobre el mapa y calcula la
   mejor ruta con el mismo modelo de app.js.

   · La detección es en el navegador y no usa ningún servicio externo.
   · La captura se ubica sola con una estimación inicial y después se puede
     correr/escalar a mano sobre el mapa (dos esquinas arrastrables).
   · Todo el estado vive en memoria; no se sube nada a ningún servidor.
   ============================================================================= */
(function () {
  'use strict';

  const D = window.DROPCALC;
  if (!D || !window.L) return;

  const MAX_ANALYSIS = 1100; // lado máximo del canvas de análisis (px)
  const MIN_SAMPLE = 0.00055; // fracción mínima de píxeles de un color candidato
  const MAX_SAMPLE = 0.09; // fracción máxima (un color que ocupa mucho no es una línea)

  /* ======================= 1. GEOMETRÍA =================================== */

  /* transform = { s, ox, oy }:  worldX = ox + s*px   ·   worldY = oy - s*py
     (las imágenes tienen y hacia abajo y el mapa y hacia arriba).            */
  function worldOf(t, p) {
    return { x: t.ox + t.s * p.x, y: t.oy - t.s * p.y };
  }

  function boundsOf(t, imgW, imgH) {
    return L.latLngBounds(
      [t.oy - t.s * imgH, t.ox], // suroeste
      [t.oy, t.ox + t.s * imgW], // noreste
    );
  }

  function viewRect() {
    const v = D.world.VIEW_BOUNDS; // [[sur, oeste], [norte, este]]
    return { x0: v[0][1], y0: v[0][0], x1: v[1][1], y1: v[1][0] };
  }

  /* Estimación inicial: la captura (que muestra el mapa) entra "cubriendo" el
     encuadre de la isla que usa la app, centrada. Después se puede ajustar. */
  function defaultTransform(imgW, imgH) {
    const r = viewRect();
    const s = Math.max((r.x1 - r.x0) / imgW, (r.y1 - r.y0) / imgH);
    const cx = (r.x0 + r.x1) / 2;
    const cy = (r.y0 + r.y1) / 2;
    return { s: s, ox: cx - (s * imgW) / 2, oy: cy + (s * imgH) / 2 };
  }

  /* Recorte de un segmento infinito al rectángulo del mundo (BOUNDS). */
  function clipToWorld(a, b) {
    const W = D.world.HALF;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (!dx && !dy) return null;
    let t0 = -Infinity;
    let t1 = Infinity;
    const p = [-dx, dx, -dy, dy];
    const q = [a.x + W, W - a.x, a.y + W, W - a.y];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return null;
      } else {
        const r = q[i] / p[i];
        if (p[i] < 0) {
          if (r > t1) return null;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return null;
          if (r < t1) t1 = r;
        }
      }
    }
    return [
      { x: a.x + t0 * dx, y: a.y + t0 * dy },
      { x: a.x + t1 * dx, y: a.y + t1 * dy },
    ];
  }

/* ======================= 2. DETECCIÓN DE LA LÍNEA ======================= */

  /* La ruta del bus se dibuja en el mapa del juego como una línea punteada
     cian brillante con flechitas. La detección arma una máscara de píxeles
     cian brillantes y busca rectas con apoyo (RANSAC). Como el mapa tiene
     lagos/ríos cian que también forman manchas, se prueban **varias** rectas
     candidatas (quitando los píxeles ya explicados por cada una) y se elige la
     que parece una ruta: larga, fina y de color bien saturado.              */
  function detectBusLine(image, debug) {
    const W = image.width | 0;
    const H = image.height | 0;
    const data = image.data;
    const N = W * H;
    const diag = Math.hypot(W, H);

    /* 1) máscara de píxeles cian brillantes */
    const mask = new Uint8Array(N);
    for (let i = 0, p = 0; i < N; i++, p += 4) {
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      if (g > 115 && b > 120 && g - r > 70 && b - r > 80 && b >= g - 25) mask[i] = 1;
    }

    /* 2) descartar manchas grandes: los lagos/ríos cian también entran en la
       máscara, pero son regiones rellenas; los tramos de la ruta son
       piececitas chicas (guiones/flechitas). */
    const MAX_BLOB = 900;
    const seen = new Uint8Array(N);
    const stack = new Int32Array(N);
    const keep = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!mask[i] || seen[i]) continue;
      let sp = 0;
      stack[sp++] = i;
      seen[i] = 1;
      let area = 0;
      const cells = [];
      while (sp > 0) {
        const p = stack[--sp];
        area++;
        if (area <= MAX_BLOB) cells.push(p);
        const x = p % W;
        const y = (p / W) | 0;
        if (x > 0 && mask[p - 1] && !seen[p - 1]) {
          seen[p - 1] = 1;
          stack[sp++] = p - 1;
        }
        if (x < W - 1 && mask[p + 1] && !seen[p + 1]) {
          seen[p + 1] = 1;
          stack[sp++] = p + 1;
        }
        if (y > 0 && mask[p - W] && !seen[p - W]) {
          seen[p - W] = 1;
          stack[sp++] = p - W;
        }
        if (y < H - 1 && mask[p + W] && !seen[p + W]) {
          seen[p + W] = 1;
          stack[sp++] = p + W;
        }
      }
      if (area <= MAX_BLOB) {
        for (let k = 0; k < cells.length; k++) keep[cells[k]] = 1;
      }
    }

    /* 3) puntos para RANSAC */
    const pts = [];
    for (let i = 0; i < N; i++) {
      if (!keep[i]) continue;
      pts.push(i % W, (i / W) | 0);
    }
    const m = pts.length / 2;
    if (debug) debug.push({ mask: m });
    if (m < 100) return { ok: false };

    /* 4) RANSAC en varias pasadas (cada una descarta sus inliers) */
    const fits = fitLinesRansac(pts, m, W, H, diag, 5);
    if (debug) {
      debug.push({
        ransac: fits.map(function (f) {
          return {
            inliers: f.inliers.length,
            span: Math.round(f.span),
            width: +f.width.toFixed(1),
            thinness: +f.thinness.toFixed(2),
          };
        }),
      });
    }
    if (!fits.length) return { ok: false };

    /* 3) puntuar cada recta como "ruta del bus" */
    let best = null;
    for (let i = 0; i < fits.length; i++) {
      const fit = fits[i];
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let k = 0; k < fit.inliers.length; k++) {
        const p = fit.inliers[k] * 4;
        sumR += data[p];
        sumG += data[p + 1];
        sumB += data[p + 2];
      }
      const nIn = fit.inliers.length;
      if (nIn < 100) continue;
      const color = [Math.round(sumR / nIn), Math.round(sumG / nIn), Math.round(sumB / nIn)];
      const maxC = Math.max(color[0], color[1], color[2]);
      const sat = maxC > 0 ? (maxC - Math.min(color[0], color[1], color[2])) / maxC : 0;
      const spanNorm = fit.span / diag;
      if (spanNorm < 0.28) continue;
      if (fit.thinness < 0.26) continue;
      if (fit.width > diag * 0.02) continue;
      /* una ruta es fina y "limpia" (poca máscara alrededor de la recta); una
         línea que cruza un lago cian tiene mucha máscara en la banda. */
      const thinFactor = 0.25 + 0.75 * Math.min(1, fit.thinness);
      const widthFactor = 0.3 + 0.7 * Math.min(1, 5 / Math.max(1, fit.width));
      let score =
        Math.pow(spanNorm, 1.7) *
        Math.min(1, nIn / 300) *
        (0.35 + 0.65 * sat) *
        thinFactor *
        widthFactor;
      const midX = (fit.a.x + fit.b.x) / 2;
      const midY = (fit.a.y + fit.b.y) / 2;
      const edge = Math.min(midX, W - midX, midY, H - midY) / Math.min(W, H);
      if (edge < 0.05) score *= 0.3;
      if (score <= 0.045) continue;
      if (!best || score > best.score) {
        best = {
          a: fit.a,
          b: fit.b,
          color: color,
          width: fit.width,
          score: score,
          count: nIn,
          length: fit.span,
          direction: { x: fit.ux, y: fit.uy },
        };
      }
    }
    if (!best) return { ok: false };
    return Object.assign({ ok: true }, best);
  }

  /* Busca hasta `rounds` rectas con apoyo. En cada pasada se descartan los
     inliers de la mejor recta para que la siguiente pueda encontrar otra
     estructura (por ejemplo, la ruta cuando un lago cian ya fue explicado). */
  function fitLinesRansac(flat, m, W, H, diag, rounds) {
    let seed = 987654321;
    const rnd = function () {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const TOL = 3.2;
    const active = new Uint8Array(m);
    active.fill(1);
    const out = [];
    for (let round = 0; round < rounds; round++) {
      /* puntos activos disponibles */
      let activeCount = 0;
      for (let k = 0; k < m; k++) if (active[k]) activeCount++;
      if (activeCount < 120) break;

      /* RANSAC */
      let best = null;
      const iterations = 900;
      for (let it = 0; it < iterations; it++) {
        const i1 = (rnd() * m) | 0;
        const i2 = (rnd() * m) | 0;
        if (i1 === i2 || !active[i1] || !active[i2]) continue;
        const x1 = flat[i1 * 2];
        const y1 = flat[i1 * 2 + 1];
        const dx = flat[i2 * 2] - x1;
        const dy = flat[i2 * 2 + 1] - y1;
        const len2 = dx * dx + dy * dy;
        if (len2 < 2500) continue;
        const len = Math.sqrt(len2);
        const ux = dx / len;
        const uy = dy / len;
        let inl = 0;
        for (let k = 0; k < m; k++) {
          if (!active[k]) continue;
          const px = flat[k * 2] - x1;
          const py = flat[k * 2 + 1] - y1;
          const d = -px * uy + py * ux;
          if (d < TOL && d > -TOL) inl++;
        }
        if (!best || inl > best.inl) {
          best = { inl: inl, cx: x1, cy: y1, ux: ux, uy: uy };
          if (inl > activeCount * 0.8) break;
        }
      }
      if (!best || best.inl < 120) break;

      /* refinar por mínimos cuadrados sobre los inliers activos */
      let cx = best.cx;
      let cy = best.cy;
      let ux = best.ux;
      let uy = best.uy;
      let inliers = [];
      let span = 0;
      let width = 1;
      let thinness = 0;
      let loT = 0;
      let hiT = 0;
      let okFit = false;
      for (let pass = 0; pass < 2; pass++) {
        let scx = 0;
        let scy = 0;
        let count = 0;
        for (let k = 0; k < m; k++) {
          if (!active[k]) continue;
          const x = flat[k * 2];
          const y = flat[k * 2 + 1];
          const d = -(x - cx) * uy + (y - cy) * ux;
          if (d < TOL && d > -TOL) {
            scx += x;
            scy += y;
            count++;
          }
        }
        if (count < 3) break;
        scx /= count;
        scy /= count;
        let cxx = 0;
        let cyy = 0;
        let cxy = 0;
        for (let k = 0; k < m; k++) {
          if (!active[k]) continue;
          const x = flat[k * 2];
          const y = flat[k * 2 + 1];
          const d = -(x - cx) * uy + (y - cy) * ux;
          if (d < TOL && d > -TOL) {
            cxx += (x - scx) * (x - scx);
            cyy += (y - scy) * (y - scy);
            cxy += (x - scx) * (y - scy);
          }
        }
        const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
        ux = Math.cos(theta);
        uy = Math.sin(theta);
        cx = scx;
        cy = scy;

        inliers = [];
        const proj = [];
        for (let k = 0; k < m; k++) {
          if (!active[k]) continue;
          const x = flat[k * 2];
          const y = flat[k * 2 + 1];
          const d = -(x - cx) * uy + (y - cy) * ux;
          if (d < TOL && d > -TOL) {
            inliers.push(y * W + x);
            proj.push((x - cx) * ux + (y - cy) * uy);
          }
        }
        if (proj.length < 120) break;
        const sorted = proj.slice().sort(function (a, b) {
          return a - b;
        });
        const lo = sorted[Math.floor(sorted.length * 0.005)];
        const hi = sorted[Math.floor(sorted.length * 0.995)];
        loT = lo;
        hiT = hi;
        span = hi - lo;
        if (pass === 1) {
          const perp = [];
          let near = 0;
          let band = 0;
          for (let k = 0; k < m; k++) {
            if (!active[k]) continue;
            const x = flat[k * 2];
            const y = flat[k * 2 + 1];
            const d = Math.abs(-(x - cx) * uy + (y - cy) * ux);
            if (d < 14) {
              band++;
              if (d < TOL) near++;
              perp.push(d);
            }
          }
          perp.sort(function (a, b) {
            return a - b;
          });
          const p90 = perp.length ? perp[Math.floor(perp.length * 0.9)] : 2;
          width = Math.max(1, 2 * p90);
          thinness = band > 0 ? near / band : 0;
          okFit = true;
        }
      }
      if (!okFit || inliers.length < 120) break;

      out.push({
        a: { x: cx + ux * loT, y: cy + uy * loT },
        b: { x: cx + ux * hiT, y: cy + uy * hiT },
        ux: ux,
        uy: uy,
        span: span,
        width: width,
        thinness: thinness,
        inliers: inliers,
      });

      /* descartar los píxeles que explica esta recta, para la próxima pasada */
      for (let k = 0; k < m; k++) {
        if (!active[k]) continue;
        const x = flat[k * 2];
        const y = flat[k * 2 + 1];
        const d = -(x - cx) * uy + (y - cy) * ux;
        if (d < TOL && d > -TOL) active[k] = 0;
      }
    }
    return out;
  }

  /* ======================= 2b. SENTIDO DEL BUS =========================== */

  /* La ruta se dibuja como una cadena de flechitas que apuntan hacia donde va
     el bus. Cada flechita es ancha atrás y angosta adelante, así que mirando
     cómo varía el "ancho" del trazo a lo largo de la línea se puede saber el
     sentido de avance. Devuelve { dir: 1 | -1 | 0, confidence } relativo a la
     dirección a->b de la línea detectada. */
  function detectBusDirection(image, line) {
    const empty = { dir: 0, confidence: 0 };
    if (!line || !line.a || !line.b) return empty;
    const W = image.width | 0;
    const H = image.height | 0;
    const data = image.data;
    const ax = line.a.x;
    const ay = line.a.y;
    const vx = line.b.x - ax;
    const vy = line.b.y - ay;
    const len = Math.hypot(vx, vy);
    if (len < 60) return empty;
    const ux = vx / len;
    const uy = vy / len;
    const BAND = 24;
    const PAD = 24;
    const tMin = -PAD;
    const tMax = len + PAD;
    const binSize = 2;
    const nb = Math.max(8, Math.ceil((tMax - tMin) / binSize));
    const binW = (tMax - tMin) / nb;
    const width = new Float32Array(nb);
    const pixT = [];
    const pixP = [];
    const pixB = [];

    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        const p = (row + x) * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        if (!(g > 115 && b > 120 && g - r > 70 && b - r > 80 && b >= g - 25)) continue;
        const px = x - ax;
        const py = y - ay;
        const t = px * ux + py * uy;
        if (t < tMin || t > tMax) continue;
        const perp = Math.abs(-px * uy + py * ux);
        if (perp > BAND) continue;
        const bin = Math.min(nb - 1, Math.max(0, Math.floor((t - tMin) / binW)));
        if (perp > width[bin]) width[bin] = perp;
        pixT.push(t);
        pixP.push(perp);
        pixB.push(bin);
      }
    }
    if (pixT.length < 150) return empty;

    /* ancho típico de los guiones (mediana) y umbral de "flechita" */
    const ws = [];
    for (let i = 0; i < nb; i++) if (width[i] > 0) ws.push(width[i]);
    if (ws.length < 10) return empty;
    ws.sort(function (a, b) {
      return a - b;
    });
    const median = ws[Math.floor(ws.length / 2)];
    const wideThreshold = Math.max(median * 1.3, median + 1);

    /* juntar bins anchos en regiones y, en cada una, ver para qué lado está la
       parte ancha (atrás) respecto de la parte angosta (adelante) */
    let vote = 0;
    let weight = 0;
    let runStart = -1;
    const tightWide = Math.max(median * 1.4, median + 1);
    const flush = function (from, to) {
      if (to < from) return;
      let n = 0;
      let sumT = 0;
      let wideN = 0;
      let wideT = 0;
      for (let k = 0; k < pixT.length; k++) {
        const b = pixB[k];
        if (b < from || b > to) continue;
        n++;
        sumT += pixT[k];
        if (pixP[k] > tightWide) {
          wideN++;
          wideT += pixT[k];
        }
      }
      if (n < 12 || wideN < 4) return;
      /* si la parte ancha (base de la flechita) está antes que el promedio,
         la flechita apunta hacia +t */
      const delta = sumT / n - wideT / wideN;
      if (Math.abs(delta) < 0.4) return;
      vote += delta > 0 ? n : -n;
      weight += n;
    };
    for (let i = 0; i <= nb; i++) {
      const isWide = i < nb && width[i] > wideThreshold;
      if (isWide && runStart < 0) runStart = i;
      if (!isWide && runStart >= 0) {
        flush(runStart, i - 1);
        runStart = -1;
      }
    }
    if (weight < 80) return empty;
    const confidence = Math.min(1, Math.abs(vote) / weight);
    if (confidence < 0.12) return { dir: 0, confidence: confidence, width: median, arrows: weight };
    return { dir: vote > 0 ? 1 : -1, confidence: confidence, width: median, arrows: weight };
  }

  /* Para capturas grandes (1080p/4K) el sentido se lee mejor analizando la
     imagen a mayor resolución que la usada para alinear (hasta 2x). */
  function buildDirectionDetail(img, naturalW, analysisW) {
    if (!img) return null;
    const f = Math.min(2, naturalW / analysisW);
    if (!(f > 1.05)) return null;
    const dw = Math.round(analysisW * f);
    const dh = Math.round((dw * img.naturalHeight) / naturalW);
    if (dw * dh > 6e6 || !dw || !dh) return null;
    const c = document.createElement('canvas');
    c.width = dw;
    c.height = dh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, dw, dh);
    return { f: dw / analysisW, width: dw, height: dh, imageData: ctx.getImageData(0, 0, dw, dh) };
  }

  function directionFor(an, line) {
    if (!line || !line.a || !line.b) return { dir: 0, confidence: 0 };
    const d = an.detail;
    if (d) {
      const scaled = {
        a: { x: line.a.x * d.f, y: line.a.y * d.f },
        b: { x: line.b.x * d.f, y: line.b.y * d.f },
      };
      return detectBusDirection(d.imageData, scaled);
    }
    return detectBusDirection(an.imageData, line);
  }

  /* ======================= 3. ESTADO Y DOM ================================ */

  const shot = {
    img: null,
    dataURL: '',
    fileName: '',
    analysis: null, // { width, height, imageData, line, transform, pxToNatural }
    manual: null, // línea marcada a mano {a, b}
    manualMode: false,
    flipped: false,
    adjust: null,
    opacity: 0.55,
  };

  const $ = (id) => document.getElementById(id);

  const els = {
    modal: $('shotModal'),
    drop: $('shotDrop'),
    editor: $('shotEditor'),
    canvas: $('shotCanvas'),
    status: $('shotStatus'),
    file: $('shotFile'),
    pick: $('shotPick'),
    adjustBar: $('shotAdjustBar'),
    adjOpacity: $('adjOpacity'),
    adjApply: $('adjApply'),
    adjCancel: $('adjCancel'),
    adjFlip: $('adjFlip'),
  };

  function setStatus(text, kind) {
    els.status.textContent = text;
    els.status.className = 'shot-status' + (kind ? ' shot-status--' + kind : '');
  }

  function currentLine() {
    if (shot.manual && shot.manual.a && shot.manual.b) return shot.manual;
    if (shot.manualMode) return null;
    return shot.analysis && shot.analysis.line && shot.analysis.line.ok ? shot.analysis.line : null;
  }

  function updateButtons() {
    const line = currentLine();
    const an = shot.analysis;
    const aligning = !!(an && an.aligning);
    const failed = !!(an && an.alignDone && an.alignResult && !an.alignResult.ok);
    $('shotApply').disabled = !line || aligning || failed;
    $('shotAdjust').disabled = !shot.img;
    $('shotManual').textContent = shot.manualMode ? 'Cancelar marcado a mano' : 'Marcar la línea a mano';
  }

  /* ======================= 4. CARGA DE LA IMAGEN ========================== */

  function openModal() {
    els.modal.hidden = false;
    if (shot.img) {
      els.drop.hidden = true;
      els.editor.hidden = false;
      renderPreview();
      updateButtons();
    } else {
      els.drop.hidden = false;
      els.editor.hidden = true;
    }
  }

  function closeModal() {
    els.modal.hidden = true;
  }

  function readFile(file) {
    if (!file || !/^image\//i.test(file.type || '')) {
      setStatus('El archivo no es una imagen.', 'warn');
      return;
    }
    const reader = new FileReader();
    reader.onload = function () {
      loadImageURL(String(reader.result), file.name);
    };
    reader.onerror = function () {
      setStatus('No pude leer el archivo.', 'warn');
    };
    reader.readAsDataURL(file);
  }

  function loadImageURL(url, name) {
    const img = new Image();
    img.onload = function () {
      shot.img = img;
      shot.dataURL = url;
      shot.fileName = name || '';
      shot.manual = null;
      shot.manualMode = false;
      shot.flipped = false;
      analyze();
    };
    img.onerror = function () {
      els.drop.hidden = false;
      els.editor.hidden = true;
      setStatus('No pude abrir la imagen.', 'warn');
    };
    img.src = url;
    els.drop.hidden = true;
    els.editor.hidden = false;
    els.editor.style.opacity = '0.6';
  }

  function analyze() {
    const img = shot.img;
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    const k = Math.min(1, MAX_ANALYSIS / Math.max(nw, nh));
    const w = Math.max(1, Math.round(nw * k));
    const h = Math.max(1, Math.round(nh * k));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    let imageData = null;
    try {
      imageData = ctx.getImageData(0, 0, w, h);
    } catch (e) {
      setStatus('El navegador no me deja leer los píxeles de esta imagen.', 'warn');
      return;
    }

    const line = detectBusLine(imageData);
    let transform = defaultTransform(nw, nh);

    shot.analysis = {
      width: w,
      height: h,
      imageData: imageData,
      canvas: canvas,
      line: line,
      direction: { dir: 0, confidence: 0 },
      detail: null,
      transform: transform,
      pxToNatural: nw / w,
      naturalW: nw,
      naturalH: nh,
      alignResult: null,
      aligning: false,
      analyzedAt: Date.now(),
    };
    shot.analysis.detail = buildDirectionDetail(img, nw, w);
    const direction = shot.analysis.line.ok ? directionFor(shot.analysis, line) : { dir: 0, confidence: 0 };
    shot.analysis.direction = direction;
    shot.manual = null;
    shot.manualMode = false;
    /* si las flechitas indican el sentido, el bus arranca en ese extremo */
    shot.flipped = !!(direction.dir !== 0 && direction.confidence >= 0.12 && direction.dir < 0);

    els.editor.style.opacity = '1';
    renderPreview();
    updateButtons();

    if (line.ok) {
      setStatus('Línea del bus detectada. Alineando la captura con el mapa…', 'ok');
    } else {
      setStatus('No pude detectar la línea del bus. Probá otra captura o marcá la línea a mano.', 'warn');
    }
    startAutoAlign();
  }

  /* Lanza la alineación automática contra la referencia embebida del mapa. */
  function startAutoAlign() {
    const an = shot.analysis;
    if (!an) return;
    if (!window.MAPALIGN) {
      an.alignDone = true;
      an.alignResult = null;
      updateButtons();
      return;
    }
    an.aligning = true;
    an.alignDone = false;
    updateButtons();
    window.MAPALIGN.align(an.imageData, an.canvas)
      .then(function (res) {
        if (!shot.analysis || shot.analysis !== an) return;
        an.aligning = false;
        an.alignDone = true;
        an.alignResult = res;
        if (res && res.ok) {
          /* la transformación viene en píxeles de análisis; la app usa px
             naturales de la imagen */
          const k = an.naturalW / an.width;
          an.transform = { s: res.s / k, ox: res.ox, oy: res.oy };
          if (shot.adjust) applyTransformToAdjust(res);
          const pct = Math.round(res.score * 100);
          const dir = an.direction;
          const dirNote =
            dir && dir.dir !== 0 && dir.confidence >= 0.12 ? ' Sentido del bus detectado.' : '';
          if (res.confident) {
            setStatus('Captura ubicada automáticamente en el mapa. Ruta lista.' + dirNote, 'ok');
          } else {
            setStatus(
              'Captura ubicada automáticamente. Si la ruta no coincide, ajustá la captura a mano.' +
                dirNote,
              'warn',
            );
          }
        } else {
          setStatus(
            'No pude ubicar la captura automáticamente. Probá con la captura completa del mapa o usá "Ajustar sobre el mapa".',
            'warn',
          );
        }
        renderPreview();
        updateButtons();
      })
      .catch(function (e) {
        an.aligning = false;
        an.alignDone = true;
        setStatus('Error alineando la captura: ' + String(e && e.message ? e.message : e), 'warn');
        updateButtons();
      });
  }

  /* Cuando termina la alineación estando en modo ajuste, mueve la capa. */
  function applyTransformToAdjust(res) {
    const adj = shot.adjust;
    if (!adj) return;
    const an = shot.analysis;
    const k = an.naturalW / an.width;
    const t = adj.t;
    t.s = res.s / k;
    t.ox = res.ox;
    t.oy = res.oy;
    const b = boundsOf(t, adj.imgW, adj.imgH);
    adj.imageLayer.setBounds(b);
    adj.rect.setBounds(b);
    adj.handles[0].setLatLng(b.getNorthEast());
    adj.handles[1].setLatLng(b.getSouthWest());
    updateAdjustLine();
  }

  /* ======================= 5. VISTA PREVIA ================================ */

  function renderPreview() {
    const img = shot.img;
    const an = shot.analysis;
    if (!img || !an) return;
    const maxW = 780;
    const maxH = 470;
    const k = Math.min(maxW / an.naturalW, maxH / an.naturalH);
    const cw = Math.max(1, Math.round(an.naturalW * k));
    const ch = Math.max(1, Math.round(an.naturalH * k));
    const canvas = els.canvas;
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);

    /* coordenadas de análisis -> canvas de la vista previa */
    const sx = cw / an.width;
    const sy = ch / an.height;
    const line = currentLine();
    if (line && line.a && line.b) {
      const a = { x: line.a.x * sx, y: line.a.y * sy };
      const b = { x: line.b.x * sx, y: line.b.y * sy };
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.35)';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.strokeStyle = '#00d4ff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.fillStyle = '#00d4ff';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      for (const p of [a, b]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    } else if (shot.manualMode && shot.manual && shot.manual.a) {
      ctx.save();
      ctx.fillStyle = '#00d4ff';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(shot.manual.a.x * sx, shot.manual.a.y * sy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    if (shot.manualMode) {
      setStatus(
        shot.manual
          ? 'Listo. Ahora usá la ruta o ajustala sobre el mapa.'
          : 'Marcá el inicio y el fin de la línea del bus sobre la captura.',
        'warn',
      );
    }
  }

  els.canvas.addEventListener('click', function (e) {
    if (!shot.manualMode || !shot.analysis) return;
    const rect = els.canvas.getBoundingClientRect();
    const an = shot.analysis;
    const x = ((e.clientX - rect.left) / rect.width) * an.width;
    const y = ((e.clientY - rect.top) / rect.height) * an.height;
    if (!shot.manual || shot.manual.b) {
      shot.manual = { a: { x: x, y: y }, b: null, color: null, ok: true, manual: true };
    } else {
      shot.manual.b = { x: x, y: y };
      /* intentar leer el sentido del bus también con la línea marcada a mano */
      if (shot.analysis) {
        const dir = directionFor(shot.analysis, shot.manual);
        shot.analysis.direction = dir;
        shot.flipped = !!(dir.dir !== 0 && dir.confidence >= 0.12 && dir.dir < 0);
      }
    }
    renderPreview();
    updateButtons();
  });

  /* ======================= 6. APLICAR LA RUTA ============================= */

  /* Convierte una línea de la captura (en px del canvas de análisis) a la línea
     del bus en coordenadas del mapa, recortada al mundo. */
  function lineToWorld(transform, pxToNatural, line, flipped) {
    if (!line || !line.a || !line.b) return null;
    const A = worldOf(transform, { x: line.a.x * pxToNatural, y: line.a.y * pxToNatural });
    const B = worldOf(transform, { x: line.b.x * pxToNatural, y: line.b.y * pxToNatural });
    const clip = clipToWorld(A, B);
    if (!clip) return null;
    let start = clip[0];
    let end = clip[1];
    if (flipped) {
      const tmp = start;
      start = end;
      end = tmp;
    }
    return { start: start, end: end };
  }

  function worldLineFromAnalysis(transform, pxToNatural) {
    return lineToWorld(transform, pxToNatural, currentLine(), shot.flipped);
  }

  function applyLine() {
    const an = shot.analysis;
    if (!an) return;
    const wl = worldLineFromAnalysis(an.transform, an.pxToNatural);
    if (!wl) {
      setStatus('No hay una línea para aplicar.', 'warn');
      return;
    }
    cleanupAdjust();
    closeModal();
    D.applyBusLine(wl.start, wl.end);
  }

  /* ======================= 7. MODO AJUSTE SOBRE EL MAPA =================== */

  function enterAdjust() {
    const an = shot.analysis;
    if (!an || !shot.img) return;
    closeModal();
    if (shot.adjust) cleanupAdjust(false);

    const imgW = an.naturalW;
    const imgH = an.naturalH;
    const t = an.transform;
    const bounds = boundsOf(t, imgW, imgH);

    const adj = {
      t: t,
      imgW: imgW,
      imgH: imgH,
      imageLayer: L.imageOverlay(shot.dataURL, bounds, {
        opacity: shot.opacity,
        interactive: false,
      }).addTo(D.map),
      rect: L.rectangle(bounds, {
        color: '#22d3ee',
        weight: 1.5,
        dashArray: '7 5',
        fill: false,
        interactive: false,
      }).addTo(D.map),
      linePreview: L.polyline([], {
        color: '#f472b6',
        weight: 3,
        dashArray: '9 7',
        interactive: false,
      }).addTo(D.map),
      handles: [],
    };
    adj.handles.push(makeHandle('ne', adj));
    adj.handles.push(makeHandle('sw', adj));
    shot.adjust = adj;
    D.state.locked = true;
    els.adjustBar.hidden = false;
    els.adjOpacity.value = String(Math.round(shot.opacity * 100));
    const hintEl = document.getElementById('hint');
    if (hintEl) hintEl.textContent = 'Ajustá la captura sobre el mapa y aplicá la ruta';
    zoomToAdjust();
    updateAdjustLine();
  }

  function zoomToAdjust() {
    const adj = shot.adjust;
    if (!adj) return;
    const b = boundsOf(adj.t, adj.imgW, adj.imgH);
    const pad = b.pad(0.15);
    D.map.fitBounds(pad, { animate: false });
  }

  function makeHandle(which, adj) {
    const b = boundsOf(adj.t, adj.imgW, adj.imgH);
    const ll = which === 'ne' ? b.getNorthEast() : b.getSouthWest();
    const marker = L.marker(ll, {
      draggable: true,
      zIndexOffset: 2000,
      icon: L.divIcon({
        className: 'shot-handle',
        html: '<div class="shot-handle-dot"></div>',
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      }),
    }).addTo(D.map);
    marker.on('drag', function () {
      onHandleDrag(which, adj);
    });
    return marker;
  }

  function onHandleDrag(which, adj) {
    const t = adj.t;
    const ll = which === 'ne' ? adj.handles[0].getLatLng() : adj.handles[1].getLatLng();
    if (which === 'ne') {
      const s = (ll.lng - t.ox) / adj.imgW;
      if (s > 0.0005) {
        t.s = s;
        t.oy = ll.lat;
      }
    } else {
      t.ox = ll.lng;
      const s = (t.oy - ll.lat) / adj.imgH;
      if (s > 0.0005) t.s = s;
    }
    const b = boundsOf(t, adj.imgW, adj.imgH);
    adj.imageLayer.setBounds(b);
    adj.rect.setBounds(b);
    if (which !== 'ne') adj.handles[0].setLatLng(b.getNorthEast());
    if (which !== 'sw') adj.handles[1].setLatLng(b.getSouthWest());
    updateAdjustLine();
  }

  function updateAdjustLine() {
    const adj = shot.adjust;
    if (!adj) return;
    const an = shot.analysis;
    const wl = worldLineFromAnalysis(adj.t, an.pxToNatural);
    if (!wl) {
      adj.linePreview.setLatLngs([]);
      return;
    }
    adj.linePreview.setLatLngs([
      [wl.start.y, wl.start.x],
      [wl.end.y, wl.end.x],
    ]);
  }

  function cleanupAdjust(reopen) {
    if (shot.adjust) {
      const adj = shot.adjust;
      if (adj.imageLayer) D.map.removeLayer(adj.imageLayer);
      if (adj.rect) D.map.removeLayer(adj.rect);
      if (adj.linePreview) D.map.removeLayer(adj.linePreview);
      adj.handles.forEach(function (h) {
        D.map.removeLayer(h);
      });
      shot.adjust = null;
    }
    D.state.locked = false;
    els.adjustBar.hidden = true;
    if (reopen) openModal();
  }

  /* ======================= 8. EVENTOS ===================================== */

  $('captureBus').addEventListener('click', openModal);
  $('shotClose').addEventListener('click', closeModal);
  els.pick.addEventListener('click', function () {
    els.file.click();
  });
  els.file.addEventListener('change', function () {
    if (els.file.files && els.file.files[0]) readFile(els.file.files[0]);
    els.file.value = '';
  });
  $('shotApply').addEventListener('click', applyLine);
  $('shotAdjust').addEventListener('click', enterAdjust);
  $('shotManual').addEventListener('click', function () {
    shot.manualMode = !shot.manualMode;
    if (!shot.manualMode) shot.manual = null;
    else shot.manual = null;
    renderPreview();
    updateButtons();
  });
  els.adjApply.addEventListener('click', applyLine);
  els.adjCancel.addEventListener('click', function () {
    cleanupAdjust(true);
  });
  els.adjFlip.addEventListener('click', function () {
    shot.flipped = !shot.flipped;
    updateAdjustLine();
  });
  els.adjOpacity.addEventListener('input', function () {
    shot.opacity = Number(els.adjOpacity.value) / 100;
    if (shot.adjust && shot.adjust.imageLayer) shot.adjust.imageLayer.setOpacity(shot.opacity);
  });

  /* arrastrar y soltar sobre el modal */
  ['shotDrop', 'shotModal'].forEach(function (id) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('dragover', function (e) {
      e.preventDefault();
      if (els.drop) els.drop.classList.add('dragover');
    });
    el.addEventListener('dragleave', function () {
      if (els.drop) els.drop.classList.remove('dragover');
    });
    el.addEventListener('drop', function (e) {
      e.preventDefault();
      if (els.drop) els.drop.classList.remove('dragover');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) {
        els.drop.hidden = true;
        els.editor.hidden = false;
        readFile(f);
      }
    });
  });

  /* pegar desde el portapapeles */
  document.addEventListener('paste', function (e) {
    if (els.modal.hidden) return;
    const items = e.clipboardData && e.clipboardData.items ? e.clipboardData.items : [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.indexOf('image/') === 0) {
        const f = items[i].getAsFile();
        if (f) {
          els.drop.hidden = true;
          els.editor.hidden = false;
          readFile(f);
          e.preventDefault();
          return;
        }
      }
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (shot.adjust) cleanupAdjust(false);
    else if (!els.modal.hidden) closeModal();
  });

  /* ======================= 9. API PARA PRUEBAS ============================ */

  window.BUSSHOT = {
    detectBusLine: detectBusLine,
    detectBusDirection: detectBusDirection,
    defaultTransform: defaultTransform,
    clipToWorld: clipToWorld,
    lineToWorld: lineToWorld,
    worldOf: worldOf,
    boundsOf: boundsOf,
    open: openModal,
    close: closeModal,
    analyze: analyze,
    apply: applyLine,
    adjust: enterAdjust,
    loadImageURL: loadImageURL,
    file: readFile,
    state: shot,
    /* Espera a que termine la alineación automática (tests). */
    waitAligned: function (timeout) {
      const limit = timeout || 20000;
      const t0 = Date.now();
      return new Promise(function (resolve) {
        const timer = setInterval(function () {
          const an = shot.analysis;
          if (an && an.alignDone) {
            clearInterval(timer);
            resolve(an.alignResult);
          } else if (Date.now() - t0 > limit) {
            clearInterval(timer);
            resolve(null);
          }
        }, 50);
      });
    },
    /* Carga una dataURL y devuelve la línea detectada (para tests). */
    analyzeDataURL: function (url) {
      return new Promise(function (resolve, reject) {
        loadImageURL(url, 'test');
        const t0 = Date.now();
        const timer = setInterval(function () {
          if (shot.analysis && shot.analysis.analyzedAt > t0 - 5000 && shot.analysis.imageData) {
            clearInterval(timer);
            resolve(shot.analysis.line);
          } else if (Date.now() - t0 > 15000) {
            clearInterval(timer);
            reject(new Error('timeout analizando la imagen'));
          }
        }, 50);
      });
    },
  };
})();


