"""Folha para conferir um boneco: fotos, malha 3D separada em peças e o 3D calculado da receita, nas 4 vistas.

Uso: .venv-3d/Scripts/python -m malha.ver <boneco>   → resultados/malhas/<boneco>.folha.png
Precisa de <boneco>.pecas.npz (malha.pecas) e <boneco>.previa.obj (src/zero/projeto.ts).
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

from .avaliar import rot_y
from .conferir import ler_obj
from .pecas import CORES

RAIZ = Path(__file__).resolve().parent.parent
PASTA = RAIZ / "resultados" / "malhas"
Q = 300  # tamanho de cada quadro
VISTAS = [("frente", "frente"), ("lado-direito", "lado direito"), ("costas", "costas"), ("lado-esquerdo", "lado esquerdo")]
ANGULO = {"frente": 0, "lado+": 90, "costas": 180, "lado-": -90}
LUZ = np.array([0.3, 0.5, 1.0]) / np.linalg.norm([0.3, 0.5, 1.0])


def desenhar(V: np.ndarray, F: np.ndarray, cores: np.ndarray, ang: float, caixa: tuple, vies: np.ndarray | None = None) -> Image.Image:
    """Projeção ortográfica com sombreamento simples (algoritmo do pintor: de trás para a frente). `vies` (cm, por
    face) adianta na ordem o que fica colado sobre outra peça (aplique, detalhe): pela profundidade média, o triângulo
    grande do corpo embaixo ganharia e a peça fina sairia pintada aos pedaços."""
    v = V @ rot_y(-ang).T
    x0, x1, y0, y1 = caixa
    esc = (Q - 30) / max(x1 - x0, y1 - y0)
    px = (v[:, 0] - (x0 + x1) / 2) * esc + Q / 2
    py = Q - 15 - (v[:, 1] - y0) * esc
    t = v[F]
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    luz = np.clip(np.abs(n @ LUZ), 0.25, 1.0)
    ordem = np.argsort(t[:, :, 2].mean(axis=1) + (vies if vies is not None else 0))
    im = Image.new("RGB", (Q, Q), (245, 245, 245))
    d = ImageDraw.Draw(im)
    for i in ordem:
        c = tuple(int(x * luz[i]) for x in cores[i][:3])
        f = F[i]
        d.polygon([(px[f[0]], py[f[0]]), (px[f[1]], py[f[1]]), (px[f[2]], py[f[2]])], fill=c)
    return im


def caixa_de(V: np.ndarray) -> tuple:
    r = np.max(np.linalg.norm(V[:, [0, 2]], axis=1))
    return (-r, r, V[:, 1].min(), V[:, 1].max())


def foto_da_vista(boneco: str, vista: str) -> Image.Image | None:
    rot = json.loads((PASTA / f"{boneco}.rotulos.json").read_text(encoding="utf8"))
    f = next((x for x in rot["fotos"] if x["vista"] == vista), None)
    if not f:
        return None
    im = ImageOps.exif_transpose(Image.open(RAIZ / "fotos" / f"{boneco}-{f['indice']}.jpg")).convert("RGB")
    im.thumbnail((Q, Q))
    fundo = Image.new("RGB", (Q, Q), (245, 245, 245))
    fundo.paste(im, ((Q - im.width) // 2, (Q - im.height) // 2))
    return fundo


def main() -> None:
    boneco = sys.argv[1]
    z = np.load(PASTA / f"{boneco}.pecas.npz")
    V, F, rot, inst, ids = z["vertices"], z["faces"], z["rotulo"], z["instancia"], [str(x) for x in z["ids"]]
    cores_m = np.array([CORES[(k + 3 * i) % len(CORES)] for k, i in zip(rot, inst)])
    previa = ler_obj(PASTA / f"{boneco}.previa.obj")
    Vp, Fp, Cp, Bp, base = [], [], [], [], 0
    for g, m in previa.items():
        # Cor do fio (ou do detalhe) no nome do grupo: "corpo #c8a070".
        h = g.split()[-1].lstrip("#")
        cor = tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) if len(h) == 6 else (150, 150, 150)
        Vp.append(m.vertices)
        Fp.append(m.faces + base)
        Cp += [cor] * len(m.faces)
        Bp += [0.6 if g.startswith("detalhe") else 0.4 if " colada " in f" {g} " else 0.0] * len(m.faces)
        base += len(m.vertices)
    Vp, Fp, Cp, Bp = np.vstack(Vp), np.vstack(Fp), np.array(Cp), np.array(Bp)
    cx = caixa_de(np.vstack([V, Vp]))
    folha = Image.new("RGB", (Q * 4 + 140, Q * 3 + 40), "white")
    d = ImageDraw.Draw(folha)
    fonte = ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 16) if Path("C:/Windows/Fonts/segoeui.ttf").exists() else ImageFont.load_default(size=16)
    # Mesmo ângulo que casou cada foto com a malha (malha.avaliar), para a vista bater com a foto de cima.
    mapa = json.loads(str(z["mapa"])) if "mapa" in z else {}
    for j, (vista, nome) in enumerate(VISTAS):
        ang = ANGULO[mapa.get(vista, {"frente": "frente", "costas": "costas", "lado-direito": "lado+", "lado-esquerdo": "lado-"}[vista])]
        d.text((140 + j * Q + 8, 10), nome, fill="black", font=fonte)
        foto = foto_da_vista(boneco, vista)
        if foto:
            folha.paste(foto, (140 + j * Q, 40))
        folha.paste(desenhar(V, F, cores_m, ang, cx), (140 + j * Q, 40 + Q))
        folha.paste(desenhar(Vp, Fp, Cp, ang, cx, Bp), (140 + j * Q, 40 + 2 * Q))
    for i, rotulo in enumerate(["foto", "malha 3D\n(uma cor\npor peça)", "receita\n(3D calculado,\ncores do fio)"]):
        d.multiline_text((10, 40 + i * Q + Q // 2 - 20), rotulo, fill="black", font=fonte)
    saida = PASTA / f"{boneco}.folha.png"
    folha.save(saida)
    print(saida)


if __name__ == "__main__":
    main()
