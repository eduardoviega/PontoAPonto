"""Conferência 3D × 3D: o 3D calculado da receita (prévia) contra a malha do boneco, em cm.

Uso: .venv-3d/Scripts/python -m malha.conferir <boneco>
Entrada: resultados/malhas/<boneco>.pecas.npz (malha em cm, com peças) e <boneco>.previa.obj (src/zero/projeto.ts).
Saída: resultados/malhas/<boneco>.conferencia.json.

- Distância média nos dois sentidos (receita → malha e malha → receita), sobre pontos sorteados nas superfícies.
- Nota (0–1): fração dos pontos a menos de 0,5 cm (pouco mais que uma carreira) da outra superfície.
- Por peça: distância da prévia de cada peça até a parte da malha com o mesmo rótulo.
"""
import json
import sys
from pathlib import Path

import numpy as np
import trimesh

RAIZ = Path(__file__).resolve().parent.parent
PASTA = RAIZ / "resultados" / "malhas"
TOLERANCIA_CM = 0.5
AMOSTRAS = 20000


def ler_obj(arq: Path) -> dict[str, trimesh.Trimesh]:
    grupos, v, faces, atual = {}, [], {}, None
    for linha in arq.read_text().splitlines():
        if linha.startswith("g "):
            atual = linha[2:].strip()
            faces.setdefault(atual, [])
        elif linha.startswith("v "):
            v.append([float(x) for x in linha.split()[1:4]])
        elif linha.startswith("f "):
            faces[atual].append([int(x) - 1 for x in linha.split()[1:4]])
    V = np.array(v)
    for g, f in faces.items():
        F = np.array(f)
        usados = np.unique(F)
        novo = -np.ones(len(V), dtype=int)
        novo[usados] = np.arange(len(usados))
        grupos[g] = trimesh.Trimesh(V[usados], novo[F], process=True)
    return grupos


def distancia(de: trimesh.Trimesh, para: trimesh.Trimesh, n: int) -> np.ndarray:
    pts, _ = trimesh.sample.sample_surface(de, n, seed=1)
    _, d, _ = trimesh.proximity.closest_point(para, pts)
    return d


def main() -> None:
    boneco = sys.argv[1]
    z = np.load(PASTA / f"{boneco}.pecas.npz")
    V, F, rot, ids = z["vertices"], z["faces"], z["rotulo"], [str(x) for x in z["ids"]]
    malha = trimesh.Trimesh(V, F, process=True)
    # Uma peça pode vir em vários grupos (um por cor): junta pelo id.
    juntos: dict[str, list] = {}
    for g, m in ler_obj(PASTA / f"{boneco}.previa.obj").items():
        if not g.startswith("detalhe"):
            juntos.setdefault(g.split()[0], []).append(m)
    previa = {k: trimesh.util.concatenate(v) if len(v) > 1 else v[0] for k, v in juntos.items()}
    receita = trimesh.util.concatenate(list(previa.values()))
    ida = distancia(receita, malha, AMOSTRAS)
    volta = distancia(malha, receita, AMOSTRAS)
    res = {
        "boneco": boneco,
        "receitaParaMalhaCm": round(float(ida.mean()), 2),
        "malhaParaReceitaCm": round(float(volta.mean()), 2),
        "nota": round(float((np.concatenate([ida, volta]) < TOLERANCIA_CM).mean()), 3),
        "porPeca": {},
    }
    for pid, m in previa.items():
        if pid not in ids:
            continue
        sel = np.nonzero(rot == ids.index(pid))[0]
        if len(sel) < 10:
            continue
        parte = trimesh.Trimesh(V, F[sel], process=True)
        a = distancia(m, parte, 4000)
        b = distancia(parte, m, 4000)
        res["porPeca"][pid] = {
            "mediaCm": round(float((a.mean() + b.mean()) / 2), 2),
            "nota": round(float((np.concatenate([a, b]) < TOLERANCIA_CM).mean()), 3),
        }
    (PASTA / f"{boneco}.conferencia.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf8")
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
