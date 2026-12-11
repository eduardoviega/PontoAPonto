"""Confere a malha gerada contra as fotos: silhueta da malha em cada direção × recorte da foto (IoU).

Uso: .venv-3d/Scripts/python -m malha.avaliar <arquivo.glb> <boneco> [--imagem saida.png]
A malha não tem orientação conhecida: o código procura o giro em torno do eixo vertical que melhor casa a foto de
frente e mantém as outras vistas presas a ele (costas = +180°, lados = ±90°, cima = de cima). A nota é a média dos
IoU, na mesma normalização do piloto (altura do boneco igual, centralizado na horizontal).
"""
import argparse
import json
import math
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageOps

RAIZ = Path(__file__).resolve().parent.parent
LARG, ALT = 240, 200


def carregar(arq: Path) -> trimesh.Trimesh:
    m = trimesh.load(arq, force="mesh")
    m.apply_translation(-m.bounds.mean(axis=0))
    return m


def rot_y(graus: float) -> np.ndarray:
    a = math.radians(graus)
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def silhueta_malha(m: trimesh.Trimesh, giro: float, vista: str) -> Image.Image:
    """Silhueta ortográfica. Frente: câmera em +z olhando para -z (x para a direita, y para cima)."""
    v = m.vertices @ rot_y(giro).T
    if vista == "cima":
        xy = np.stack([v[:, 0], -v[:, 2]], axis=1)  # de cima: frente da malha embaixo da imagem
    else:
        ang = {"frente": 0, "lado+": 90, "costas": 180, "lado-": -90}[vista]
        w = v @ rot_y(-ang).T
        xy = np.stack([w[:, 0], w[:, 1]], axis=1)
    return normalizar_pontos(xy, m.faces)


def normalizar_pontos(xy: np.ndarray, faces: np.ndarray) -> Image.Image:
    x0, y0 = xy.min(axis=0)
    x1, y1 = xy.max(axis=0)
    esc = (ALT - 20) / max(y1 - y0, 1e-9)
    cx = (x0 + x1) / 2
    px = (xy[:, 0] - cx) * esc + LARG / 2
    py = (y1 - xy[:, 1]) * esc + 10
    img = Image.new("L", (LARG, ALT), 0)
    d = ImageDraw.Draw(img)
    for f in faces:
        d.polygon([(px[i], py[i]) for i in f], fill=255)
    return img


def silhueta_foto(boneco: str, indice: int) -> Image.Image:
    masc = Image.open(RAIZ / "resultados" / "piloto" / "mascaras" / f"{boneco}-{indice}.png").convert("L")
    a = np.array(masc) > 127
    ys, xs = np.nonzero(a)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    esc = (ALT - 20) / (y1 - y0)
    larg = max(1, int(round((x1 - x0) * esc)))
    rec = masc.crop((x0, y0, x1, y1)).resize((larg, ALT - 20))
    img = Image.new("L", (LARG, ALT), 0)
    img.paste(rec, (int(round(LARG / 2 - larg / 2)), 10))
    return img


def iou(a: Image.Image, b: Image.Image) -> float:
    x, y = np.array(a) > 127, np.array(b) > 127
    return float((x & y).sum() / max(1, (x | y).sum()))


def avaliar(arq: Path, boneco: str) -> dict:
    m = carregar(arq)
    seg = json.loads((RAIZ / "resultados" / "piloto" / f"{boneco}.segmentacao.json").read_text(encoding="utf8"))
    fotos = {f["indice"]: f["vista"] for f in seg["fotos"]}
    sil = {i: silhueta_foto(boneco, i) for i in fotos}
    frente = next((i for i, v in fotos.items() if v == "frente"), None)
    # Giro: o que melhor casa a frente, testando a cada 15°.
    giros = range(0, 360, 15)
    giro = max(giros, key=lambda g: iou(silhueta_malha(m, g, "frente"), sil[frente])) if frente else 0
    melhor = None
    for lado_esq in ("lado+", "lado-"):
        lado_dir = "lado-" if lado_esq == "lado+" else "lado+"
        mapa = {"frente": "frente", "costas": "costas", "lado-esquerdo": lado_esq, "lado-direito": lado_dir}  # sem "cima", como no piloto
        notas = {}
        for i, v in fotos.items():
            if v not in mapa:
                continue
            notas[i] = iou(silhueta_malha(m, giro, mapa[v]), sil[i])
        media = sum(notas.values()) / max(1, len(notas))
        if melhor is None or media > melhor["media"]:
            melhor = {"media": media, "notas": notas, "mapa": mapa}
    return {"giro": giro, "media": round(melhor["media"], 3), "porFoto": {str(i): round(x, 3) for i, x in melhor["notas"].items()},
            "vistas": {str(i): fotos[i] for i in melhor["notas"]}, "mapa": melhor["mapa"]}


def folha(arq: Path, boneco: str, r: dict, saida: Path) -> None:
    m = carregar(arq)
    quadros = []
    for i, v in r["vistas"].items():
        a = np.array(silhueta_foto(boneco, int(i))) > 127
        b = np.array(silhueta_malha(m, r["giro"], r["mapa"][v])) > 127
        rgb = np.full((ALT, LARG, 3), 255, np.uint8)
        rgb[a & ~b] = (230, 80, 80)    # só na foto: falta na malha
        rgb[b & ~a] = (70, 120, 230)   # só na malha: sobra
        rgb[a & b] = (120, 120, 120)
        q = Image.fromarray(rgb)
        ImageDraw.Draw(q).text((4, 2), f"{v} {r['porFoto'][i]:.2f}", fill=(0, 0, 0))
        quadros.append(q)
    f = Image.new("RGB", (LARG * len(quadros), ALT), "white")
    for k, q in enumerate(quadros):
        f.paste(q, (k * LARG, 0))
    f.save(saida)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("malha")
    ap.add_argument("boneco")
    ap.add_argument("--imagem")
    a = ap.parse_args()
    r = avaliar(Path(a.malha), a.boneco)
    print(json.dumps(r, ensure_ascii=False))
    if a.imagem:
        folha(Path(a.malha), a.boneco, r, Path(a.imagem))


if __name__ == "__main__":
    main()
