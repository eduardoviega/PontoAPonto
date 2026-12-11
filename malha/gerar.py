"""Gera a malha 3D do boneco a partir das fotos (Hunyuan3D-2mv, rodando nesta máquina).

Pesos: ferramentas/modelos/tencent/Hunyuan3D-2mv/<pasta do modelo>/ (config.yaml + model.fp16.safetensors).
Uso: .venv-3d/Scripts/python -m malha.gerar <boneco> [--modelo turbo|completo] [--trocar-lados]
Entrada: fotos/<boneco>-N.jpg, o recorte de cada foto (resultados/piloto/mascaras/) e as vistas de cada foto
(resultados/piloto/<boneco>.segmentacao.json). Saída: resultados/malhas/<boneco>.glb e <boneco>.json (vistas usadas).

Vistas do modelo: front, left (o boneco olha para a esquerda da imagem), back, right. Qual das fotos de lado é a
"left" depende de como a foto foi tirada; --trocar-lados inverte a escolha (malha.avaliar escolhe a melhor).
"""
import argparse
import json
import sys
import time
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ / "ferramentas" / "Hunyuan3D-2"))
import os  # noqa: E402

# Pesos baixados para ferramentas/modelos (fora do git), não para o cache do usuário.
os.environ.setdefault("HY3DGEN_MODELS", str(RAIZ / "ferramentas" / "modelos"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")  # pesos já baixados em ferramentas/modelos; não consulta o Hugging Face

import numpy as np  # noqa: E402
import torch  # noqa: E402
from PIL import Image, ImageOps  # noqa: E402

PASTA = RAIZ / "resultados" / "malhas"
SUBPASTAS = {"turbo": "hunyuan3d-dit-v2-mv-turbo", "completo": "hunyuan3d-dit-v2-mv"}


def recortada(boneco: str, indice: int) -> Image.Image:
    """Foto com o fundo transparente (recorte do rembg), cortada no boneco com folga e centralizada num quadrado."""
    foto = ImageOps.exif_transpose(Image.open(RAIZ / "fotos" / f"{boneco}-{indice}.jpg")).convert("RGB")
    foto.thumbnail((1024, 1024))
    masc = Image.open(RAIZ / "resultados" / "piloto" / "mascaras" / f"{boneco}-{indice}.png").convert("L").resize(foto.size)
    rgba = foto.copy()
    rgba.putalpha(masc)
    caixa = masc.getbbox()
    if caixa is None:
        raise SystemExit(f"{boneco}-{indice}: recorte vazio")
    x0, y0, x1, y1 = caixa
    lado = int(max(x1 - x0, y1 - y0) * 1.15)
    quadro = Image.new("RGBA", (lado, lado), (255, 255, 255, 0))
    quadro.paste(rgba.crop(caixa), ((lado - (x1 - x0)) // 2, (lado - (y1 - y0)) // 2))
    return quadro.resize((512, 512), Image.LANCZOS)


def vistas_do_boneco(boneco: str, trocar: bool) -> dict:
    seg = json.loads((RAIZ / "resultados" / "piloto" / f"{boneco}.segmentacao.json").read_text(encoding="utf8"))
    por_vista = {}
    for f in seg["fotos"]:
        por_vista.setdefault(f["vista"], f["indice"])
    escolha = {}
    if "frente" in por_vista:
        escolha["front"] = por_vista["frente"]
    if "costas" in por_vista:
        escolha["back"] = por_vista["costas"]
    lados = [por_vista[v] for v in ("lado-esquerdo", "lado-direito") if v in por_vista]
    if len(lados) == 2:
        a, b = (lados[1], lados[0]) if trocar else (lados[0], lados[1])
        escolha["left"], escolha["right"] = a, b
    elif len(lados) == 1:
        escolha["right" if trocar else "left"] = lados[0]
    return escolha


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("boneco")
    ap.add_argument("--modelo", choices=list(SUBPASTAS), default="turbo")
    ap.add_argument("--trocar-lados", action="store_true")
    ap.add_argument("--saida", default=None, help="nome do arquivo (sem extensão); padrão: o boneco")
    a = ap.parse_args()

    from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline
    from hy3dgen.shapegen.postprocessors import DegenerateFaceRemover, FaceReducer, FloaterRemover

    escolha = vistas_do_boneco(a.boneco, a.trocar_lados)
    imagens = {k: recortada(a.boneco, i) for k, i in escolha.items()}
    PASTA.mkdir(parents=True, exist_ok=True)
    nome = a.saida or a.boneco
    for k, im in imagens.items():
        im.save(PASTA / f"{nome}.vista-{k}.png")

    pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
        "tencent/Hunyuan3D-2mv", subfolder=SUBPASTAS[a.modelo], variant="fp16", use_safetensors=True
    )
    if a.modelo == "turbo":
        pipe.enable_flashvdm()
    inicio = time.time()
    malha = pipe(
        image=imagens,
        num_inference_steps=5 if a.modelo == "turbo" else 30,
        octree_resolution=256,
        num_chunks=8000,
        generator=torch.manual_seed(1234),
        output_type="trimesh",
    )[0]
    segundos = time.time() - inicio
    malha = FloaterRemover()(malha)
    malha = DegenerateFaceRemover()(malha)
    malha = FaceReducer()(malha, max_facenum=40000)
    malha.export(PASTA / f"{nome}.glb")
    info = {"boneco": a.boneco, "modelo": a.modelo, "vistas": escolha, "segundos": round(segundos, 1),
            "vertices": int(len(malha.vertices)), "faces": int(len(malha.faces))}
    (PASTA / f"{nome}.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf8")
    print(json.dumps(info, ensure_ascii=False))
    print(f"memória de vídeo máxima: {torch.cuda.max_memory_allocated() / 2**30:.1f} GB")


if __name__ == "__main__":
    main()
