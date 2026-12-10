"""Recorta o boneco do fundo em cada foto (rembg, roda no computador, sem IA de nuvem).

Uso: .venv/Scripts/python scripts/recortar.py <boneco> [<boneco> ...]
Saída: resultados/piloto/mascaras/<foto>.png (branco = boneco), na orientação da foto já girada (EXIF).
O modelo isnet-general-use separa melhor objeto de superfície que o u2net padrão.
"""
import sys
from pathlib import Path

from PIL import Image, ImageOps
from rembg import new_session, remove

PASTA = Path("resultados/piloto/mascaras")
PASTA.mkdir(parents=True, exist_ok=True)
sessao = new_session("isnet-general-use")
for boneco in sys.argv[1:]:
    for foto in sorted(Path("fotos").glob(f"{boneco}-*.jpg")):
        img = ImageOps.exif_transpose(Image.open(foto)).convert("RGB")
        img.thumbnail((1024, 1024))
        mascara = remove(img, session=sessao, only_mask=True)
        mascara.point(lambda v: 255 if v > 127 else 0).save(PASTA / f"{foto.stem}.png")
        print(foto.name, "ok")
