#!/usr/bin/env python3
"""Genera la referencia del mapa que usa la app para alinear capturas.

Descarga los tiles de fortnite.gg, arma el mapa completo del mundo, lo pasa a
escala de grises y lo deja en `assets/map-ref.js` (data URI en base64) para que
la app pueda leerlo también abriendo el HTML con file:// (sin servidor).

Uso:
    python tools/build-map-reference.py            # versión 44-2
    python tools/build-map-reference.py 45-1       # otra temporada

Requiere Python 3 + Pillow (pip install pillow). No necesita Node.
"""
import base64
import io
import os
import sys
import urllib.request

from PIL import Image

VERSION = sys.argv[1] if len(sys.argv) > 1 else "44-2"
MIN_ZOOM = 3  # la pirámide de fortnite.gg arranca en z=3 (8x8 tiles = 2048 px)
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_JS = os.path.join(ROOT, "assets", "map-ref.js")
REF_SIZE = 512  # lado de la referencia en escala de grises
WORLD = 299926  # extensión del mundo en unidades del juego (app.js)

os.makedirs(os.path.dirname(OUT_JS), exist_ok=True)


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": "https://fortnite.gg/fortnite-map"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def build_mosaic():
    n = 2 ** MIN_ZOOM
    tile_px = 256
    im = Image.new("RGB", (n * tile_px, n * tile_px), (0, 0, 0))
    for x in range(n):
        for y in range(n):
            url = f"https://fortnite.gg/maps/{VERSION}/{MIN_ZOOM}/{x}/{y}.webp"
            try:
                tile = Image.open(io.BytesIO(fetch(url))).convert("RGB")
            except Exception as e:  # tile faltante: queda negro
                print(f"  aviso: tile {x},{y}: {e}")
                continue
            im.paste(tile, (x * tile_px, y * tile_px))
        print(f"  columna {x + 1}/{n}")
    return im


def main():
    print(f"Descargando mapa {VERSION}...")
    mosaic = build_mosaic()
    small = mosaic.resize((REF_SIZE, REF_SIZE), Image.LANCZOS).convert("L")
    buf = io.BytesIO()
    small.save(buf, format="JPEG", quality=85, optimize=True)
    data = base64.b64encode(buf.getvalue()).decode("ascii")
    js = (
        "/* Generado por tools/build-map-reference.py — no editar a mano.\n"
        f"   Mapa Battle Royale {VERSION}, {REF_SIZE}x{REF_SIZE} en gris,\n"
        f"   cubre el mundo completo de {WORLD} unidades. */\n"
        "window.MAP_REF = {\n"
        f"  version: '{VERSION}',\n"
        f"  size: {REF_SIZE},\n"
        f"  worldSize: {WORLD},\n"
        f"  data: 'data:image/jpeg;base64,{data}'\n"
        "};\n"
    )
    with open(OUT_JS, "w", encoding="utf-8") as fh:
        fh.write(js)
    print(f"OK -> {OUT_JS} ({os.path.getsize(OUT_JS) / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
