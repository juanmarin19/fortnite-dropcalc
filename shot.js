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

  function hexColor(c) {
    const to = (v) => ('0' + Math.round(v).toString(16)).slice(-2);
    return '#' + to(c[0]) + to(c[1]) + to(c[2]);
  }

/* ======================= 2. DETECCIÓN DE LA LÍNEA ======================= */

  /* La ruta del bus se dibuja en el mapa del juego como una línea punteada
     cian brillante con flechitas. La detección busca esa recta: primero arma
     una máscara de píxeles cian brillantes (sin confundirla con el mar) y
     después busca la recta con más apoyo (RANSAC), que es la ruta.          */
  function detectBusLine(image, debug) {
    const W = image.width | 0;
    const H = image.height | 0;
    const data = image.data;
    const N = W * H;
    const diag = Math.hypot(W, H);

    /* 1) máscara de píxeles cian brillantes */
    const pts = [];
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        const p = (row + x) * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        if (g > 115 && b > 120 && g - r > 70 && b - r > 80 && b >= g - 25) {
          pts.push(x, y);
        }
      }
    }
    const m = pts.length / 2;
    if (debug) debug.push({ mask: m });
    if (m < 120) return { ok: false };

    /* 2) RANSAC sobre la máscara */
    const fit = fitLineRansac(pts, m, W, H, diag);
    if (debug) {
      debug.push({
        ransac: fit
          ? { inliers: fit.inliers.length, span: Math.round(fit.span), width: +fit.width.toFixed(1), thinness: +fit.thinness.toFixed(2) }
          : null,
      });
    }
    if (!fit) return { ok: false };

    /* 3) color medio de la línea y puntaje */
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
    const color = [Math.round(sumR / nIn), Math.round(sumG / nIn), Math.round(sumB / nIn)];
    const maxC = Math.max(color[0], color[1], color[2]);
    const sat = maxC > 0 ? (maxC - Math.min(color[0], color[1], color[2])) / maxC : 0;
    const spanNorm = fit.span / diag;
    let score = Math.pow(Math.min(1, spanNorm), 1.8) * Math.min(1, nIn / 250) * (0.4 + 0.6 * sat);

    /* una línea de verdad es fina: si el color llena una zona (agua, nubes), la
       "finura" cae y el candidato se descarta. */
    if (fit.thinness < 0.26) return { ok: false };

    /* los bordes de la UI y del mapa están pegados a los bordes de la imagen */
    const midX = (fit.a.x + fit.b.x) / 2;
    const midY = (fit.a.y + fit.b.y) / 2;
    const edge = Math.min(midX, W - midX, midY, H - midY) / Math.min(W, H);
    if (edge < 0.05) score *= 0.3;

    if (nIn < 120 || spanNorm < 0.3 || score <= 0.12) return { ok: false };

    return {
      ok: true,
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

  /* Recta con más apoyo (RANSAC) sobre un array plano [x0,y0,x1,y1,...].
     Devuelve la recta refinada por mínimos cuadrados, sus extremos (percentiles
     de la proyección) y los índices de píxeles inliers.                     */
  function fitLineRansac(flat, m, W, H, diag) {
    let seed = 987654321;
    const rnd = function () {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const TOL = 3.2;
    const iterations = 700;
    let best = null;
    for (let it = 0; it < iterations; it++) {
      const i1 = (rnd() * m) | 0;
      const i2 = (rnd() * m) | 0;
      if (i1 === i2) continue;
      const x1 = flat[i1 * 2];
      const y1 = flat[i1 * 2 + 1];
      const dx = flat[i2 * 2] - x1;
      const dy = flat[i2 * 2 + 1] - y1;
      const len2 = dx * dx + dy * dy;
      if (len2 < 2500) continue; // par de puntos demasiado cerca
      const len = Math.sqrt(len2);
      const ux = dx / len;
      const uy = dy / len;
      let inl = 0;
      for (let k = 0; k < m; k++) {
        const px = flat[k * 2] - x1;
        const py = flat[k * 2 + 1] - y1;
        const d = -px * uy + py * ux;
        if (d < TOL && d > -TOL) inl++;
      }
      if (!best || inl > best.inl) {
        best = { inl: inl, cx: x1, cy: y1, ux: ux, uy: uy };
        if (inl > m * 0.75) break;
      }
    }
    if (!best || best.inl < 120) return null;

    /* refinar con los inliers del mejor modelo (2 pasadas de mínimos cuadrados) */
    let cx = best.cx;
    let cy = best.cy;
    let ux = best.ux;
    let uy = best.uy;
    let inliers = [];
    let span = 0;
    for (let pass = 0; pass < 2; pass++) {
      let scx = 0;
      let scy = 0;
      let count = 0;
      for (let k = 0; k < m; k++) {
        const x = flat[k * 2];
        const y = flat[k * 2 + 1];
        const d = -(x - cx) * uy + (y - cy) * ux;
        if (d < TOL && d > -TOL) {
          scx += x;
          scy += y;
          count++;
        }
      }
      if (count < 3) return null;
      scx /= count;
      scy /= count;
      let cxx = 0;
      let cyy = 0;
      let cxy = 0;
      for (let k = 0; k < m; k++) {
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

      /* extremos e inliers finales */
      inliers = [];
      const proj = [];
      const idx = [];
      for (let k = 0; k < m; k++) {
        const x = flat[k * 2];
        const y = flat[k * 2 + 1];
        const d = -(x - cx) * uy + (y - cy) * ux;
        if (d < TOL && d > -TOL) {
          inliers.push(y * W + x);
          proj.push((x - cx) * ux + (y - cy) * uy);
          idx.push(k);
        }
      }
      if (proj.length < 120) return null;
      const sorted = proj.slice().sort(function (a, b) {
        return a - b;
      });
      const lo = sorted[Math.floor(sorted.length * 0.005)];
      const hi = sorted[Math.floor(sorted.length * 0.995)];
      span = hi - lo;
      if (pass === 1) {
        /* ancho: p90 de la distancia a la recta de todos los puntos cercanos, y
           "finura": proporción de los píxeles del entorno que están sobre la
           recta. Una línea fina tiene finura alta; una mancha de color (agua,
           nubes) tiene píxeles por todos lados y finura baja.               */
        const perp = [];
        let near = 0;
        let band = 0;
        for (let k = 0; k < m; k++) {
          const x = flat[k * 2];
          const y = flat[k * 2 + 1];
          const d = Math.abs(-(x - cx) * uy + (y - cy) * ux);
          if (d < 14) {
            band++;
            if (d < TOL) near++;
          }
          if (d < 14) perp.push(d);
        }
        perp.sort(function (a, b) {
          return a - b;
        });
        const p90 = perp.length ? perp[Math.floor(perp.length * 0.9)] : 2;
        const width = Math.max(1, 2 * p90);
        const thinness = band > 0 ? near / band : 0;
        if (width > diag * 0.02) return null;
        return {
          a: { x: cx + ux * lo, y: cy + uy * lo },
          b: { x: cx + ux * hi, y: cy + uy * hi },
          ux: ux,
          uy: uy,
          span: span,
          width: width,
          thinness: thinness,
          inliers: inliers,
          count: inliers.length,
        };
      }
    }
    return null;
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
    $('shotApply').disabled = !line;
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
      line: line,
      transform: transform,
      pxToNatural: nw / w,
      naturalW: nw,
      naturalH: nh,
      analyzedAt: Date.now(),
    };
    shot.manual = null;
    shot.manualMode = false;
    shot.flipped = false;

    els.editor.style.opacity = '1';
    renderPreview();
    updateButtons();

    if (line.ok) {
      setStatus(
        'Línea del bus detectada (color ' +
          hexColor(line.color) +
          '). Revisá la alineación con "Ajustar sobre el mapa" si hace falta.',
        'ok',
      );
    } else {
      setStatus('No pude detectar la línea del bus. Probá otra captura o marcá la línea a mano.', 'warn');
    }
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
