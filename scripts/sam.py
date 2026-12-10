"""Recorta cada peça com o SAM (Segment Anything, Meta), usando os contornos da IA só como pista.

Uso: .venv/Scripts/python scripts/sam.py <boneco> [<boneco> ...]
Precisa de resultados/piloto/<boneco>.segmentacao.json (npm run segmentar) e do recorte do boneco
(npm run recortar). Roda no computador (ONNX via rembg, modelo sam_vit_b baixado uma vez), sem IA de nuvem.

Para cada peça (menos a principal) em cada foto, o SAM recebe:
- a caixa do contorno da IA, um pouco folgada (a IA desenha contornos grosseiros, às vezes só um retângulo);
- um ponto positivo no meio da peça (o ponto mais fundo dentro do contorno e do boneco);
- pontos negativos no meio da peça principal e das outras peças.
Saída: resultados/piloto/sam/<boneco>-<foto>/<id>-<copia>.png (branco = peça), já cortada pelo recorte do boneco.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps
from rembg import new_session

GRADE = 1000
FOLGA = 0.12  # caixa da IA ampliada 12% de cada lado
PASTA = Path("resultados/piloto/sam")


def pares(lista):
    return [(lista[i], lista[i + 1]) for i in range(0, len(lista) - 1, 2)]


def poligono(pontos, larg, alt):
    m = Image.new("L", (larg, alt), 0)
    pts = [(x / GRADE * larg, y / GRADE * alt) for x, y in pares(pontos)]
    if len(pts) >= 3:
        ImageDraw.Draw(m).polygon(pts, fill=255)
    return np.array(m) > 0


def ponto_fundo(m):
    """Ponto mais longe da borda de uma máscara (erosões sucessivas; o que sobra por último)."""
    if not m.any():
        return None
    atual = m.copy()
    while True:
        e = atual.copy()
        e[1:, :] &= atual[:-1, :]
        e[:-1, :] &= atual[1:, :]
        e[:, 1:] &= atual[:, :-1]
        e[:, :-1] &= atual[:, 1:]
        if not e.any():
            break
        atual = e
    ys, xs = np.nonzero(atual)
    cy, cx = ys.mean(), xs.mean()
    k = int(np.argmin((ys - cy) ** 2 + (xs - cx) ** 2))
    return [int(xs[k]), int(ys[k])]


def main():
    sessao = new_session("sam", sam_model="sam_vit_b_01ec64")
    for boneco in sys.argv[1:]:
        seg = json.loads(Path(f"resultados/piloto/{boneco}.segmentacao.json").read_text(encoding="utf8"))
        raiz = next((p["id"] for p in seg["partes"] if not p.get("presaEm")), None)
        for f in seg["fotos"]:
            nome = f"{boneco}-{f['indice']}"
            foto = Path(f"fotos/{nome}.jpg")
            masc = Path(f"resultados/piloto/mascaras/{nome}.png")
            if not foto.exists() or not masc.exists():
                print(nome, "sem foto ou sem recorte; pulei")
                continue
            img = ImageOps.exif_transpose(Image.open(foto)).convert("RGB")
            img.thumbnail((1024, 1024))
            larg, alt = img.size
            bon = np.array(Image.open(masc).convert("L").resize((larg, alt))) > 127
            contornos = [c for c in f["partes"] if len(c["pontos"]) >= 6]
            dentro = {id(c): poligono(c["pontos"], larg, alt) & bon for c in contornos}
            centros = {id(c): ponto_fundo(dentro[id(c)]) for c in contornos}
            pronta = sessao.prepare_image(img)
            saida = PASTA / nome
            saida.mkdir(parents=True, exist_ok=True)
            for c in contornos:
                if c["id"] == raiz or centros[id(c)] is None:
                    continue
                xs = [x / GRADE * larg for x, _ in pares(c["pontos"])]
                ys = [y / GRADE * alt for _, y in pares(c["pontos"])]
                fx, fy = (max(xs) - min(xs)) * FOLGA, (max(ys) - min(ys)) * FOLGA
                caixa = [max(0, min(xs) - fx), max(0, min(ys) - fy), min(larg - 1, max(xs) + fx), min(alt - 1, max(ys) + fy)]
                pistas = [{"type": "rectangle", "label": 1, "data": [int(v) for v in caixa]},
                          {"type": "point", "label": 1, "data": centros[id(c)]}]
                for o in contornos:
                    if o is c or centros[id(o)] is None:
                        continue
                    pistas.append({"type": "point", "label": 0, "data": centros[id(o)]})
                m = np.array(pronta.predict(sam_prompt=pistas)[0]) > 127
                m &= bon
                Image.fromarray((m * 255).astype(np.uint8)).save(saida / f"{c['id']}-{c['copia']}.png")
                print(f"{nome} {c['id']}#{c['copia']}: SAM {m.sum()} px, contorno da IA {dentro[id(c)].sum()} px")


main()
