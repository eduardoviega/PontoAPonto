"""Carreiras de crochê medidas na malha: para cada peça, linhas de mesma distância (pela superfície) a partir do
anel mágico. Cada linha é uma carreira; o comprimento dela × pontos/cm dá os pontos da carreira.

Uso: .venv-3d/Scripts/python -m malha.carreiras <boneco>
Entrada: resultados/malhas/<boneco>.pecas.npz (malha.pecas). Saída: resultados/malhas/<boneco>.carreiras.json.

- Peça principal (corpo): fechada. Os furos onde as outras peças estavam são tampados; o anel mágico fica no
  centro da base (o boneco é feito de baixo para cima) e as carreiras sobem até fechar no alto.
- Peça presa (braço, perna, bico...): o anel mágico fica na ponta solta (o ponto mais longe da borda em que ela
  encosta no corpo) e as carreiras vão até a borda, onde a peça fica aberta para ser costurada.
- Distância pela superfície: método do calor (potpourri3d), que funciona em peça curva: as carreiras de um braço
  dobrado ficam de través em toda a curva, como na peça de verdade.
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
import potpourri3d as pp3d
import trimesh
from scipy.spatial import ConvexHull

RAIZ = Path(__file__).resolve().parent.parent
PASTA = RAIZ / "resultados" / "malhas"
PONTOS_CM = 3.0
CARREIRA_CM = 0.35
# Ajustes (variáveis de ambiente, para comparar variantes): passadas de suavização e fio esticado.
# Suavização: automática pela aspereza da malha (sem ela, a superfície lisa do Pou fica mais fiel; com ela, o pelo
# do Red e os degraus do Patrick não inflam a distância). MALHA_SUAVIZAR=n força n passadas.
SUAVIZAR_FORCADO = os.environ.get("MALHA_SUAVIZAR")
ASPERO_GRAUS = 6.0
SUAVIZAR = 30
# Tampa dos furos: "curva" (Δ²x = 0, continua a curvatura), "membrana" (Δx = 0, quase plana) ou "reta".
TAMPA = os.environ.get("MALHA_TAMPA", "curva")
ESTICAR = os.environ.get("MALHA_ESTICAR", "1") == "1"


def comprimento_da_linha(V: np.ndarray, F: np.ndarray, d: np.ndarray, nivel: float, esticado: bool | None = None) -> float:
    esticado = ESTICAR if esticado is None else esticado
    """Comprimento da linha d = nivel sobre a malha (soma dos segmentos em cada triângulo que ela cruza)."""
    a, b, c = d[F[:, 0]], d[F[:, 1]], d[F[:, 2]]
    total = 0.0
    pontos = []
    for (i, j) in ((0, 1), (1, 2), (2, 0)):
        di, dj = d[F[:, i]], d[F[:, j]]
        cruza = (di - nivel) * (dj - nivel) < 0
        t = np.where(cruza, (nivel - di) / np.where(cruza, dj - di, 1), 0)
        p = V[F[:, i]] + (V[F[:, j]] - V[F[:, i]]) * t[:, None]
        pontos.append((cruza, p))
    # Cada triângulo cruzado tem exatamente 2 arestas cruzadas: o segmento liga os dois pontos.
    (c0, p0), (c1, p1), (c2, p2) = pontos
    pts = []
    for ca, pa, cb, pb in ((c0, p0, c1, p1), (c1, p1, c2, p2), (c2, p2, c0, p0)):
        sel = ca & cb
        total += float(np.linalg.norm(pa[sel] - pb[sel], axis=1).sum())
        pts.append(pa[sel])
    del a, b, c
    if not esticado or total <= 0:
        return total
    # Fio esticado: com enchimento, a carreira passa por cima das reentrâncias (pelo, degraus de um boneco
    # "pixelado"). Mede o perímetro do contorno convexo da linha, no plano em que ela está.
    P = np.vstack(pts)
    if len(P) < 4:
        return total
    P = P - P.mean(axis=0)
    _, s, vt = np.linalg.svd(P, full_matrices=False)
    Q = P @ vt[:2].T
    try:
        h = ConvexHull(Q)
    except Exception:
        return total
    casca = Q[h.vertices]
    perimetro = float(np.linalg.norm(np.roll(casca, -1, axis=0) - casca, axis=1).sum())
    # Linha que não dá a volta (borda de peça aberta, pedaço solto): o contorno convexo dobraria o comprimento.
    return min(total, perimetro)


def fracao_na_tampa(V: np.ndarray, F: np.ndarray, d: np.ndarray, nivel: float, tampa: np.ndarray) -> float:
    """Fração do comprimento da linha d = nivel que passa pelas faces da tampa."""
    segs = np.zeros(len(F))
    pontos = []
    for (i, j) in ((0, 1), (1, 2), (2, 0)):
        di, dj = d[F[:, i]], d[F[:, j]]
        cruza = (di - nivel) * (dj - nivel) < 0
        t = np.where(cruza, (nivel - di) / np.where(cruza, dj - di, 1), 0)
        pontos.append((cruza, V[F[:, i]] + (V[F[:, j]] - V[F[:, i]]) * t[:, None]))
    (c0, p0), (c1, p1), (c2, p2) = pontos
    for ca, pa, cb, pb in ((c0, p0, c1, p1), (c1, p1, c2, p2), (c2, p2, c0, p0)):
        sel = ca & cb
        segs[sel] += np.linalg.norm(pa[sel] - pb[sel], axis=1)
    total = segs.sum()
    return float(segs[tampa].sum() / total) if total > 0 else 0.0


def resto_e_tampa(V: np.ndarray, F: np.ndarray, d: np.ndarray, nivel: float, tampa: np.ndarray) -> bool:
    """Depois do nível, a área de tampa é maior que a de tecido de verdade?"""
    alem = d[F].min(axis=1) > nivel
    area = trimesh.Trimesh(V, F, process=False).area_faces
    return float(area[alem & tampa].sum()) > float(area[alem & ~tampa].sum())


def submalha(V, F, faces):
    usados = np.unique(F[faces])
    novo = -np.ones(len(V), dtype=int)
    novo[usados] = np.arange(len(usados))
    return V[usados], novo[F[faces]]


def bordas(F: np.ndarray) -> np.ndarray:
    """Vértices na borda (arestas usadas por um triângulo só)."""
    arestas = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), axis=1)
    u, n = np.unique(arestas, axis=0, return_counts=True)
    return np.unique(u[n == 1])


def lacos_da_borda(F: np.ndarray) -> list[list[int]]:
    """Laços fechados de vértices da borda (cada furo da malha)."""
    arestas = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), axis=1)
    u, n = np.unique(arestas, axis=0, return_counts=True)
    viz: dict[int, list[int]] = {}
    for a, b in u[n == 1]:
        viz.setdefault(int(a), []).append(int(b))
        viz.setdefault(int(b), []).append(int(a))
    # Percorre arestas (não vértices): um vértice onde dois furos se tocam aparece em dois laços.
    usadas: set[tuple[int, int]] = set()
    lacos = []
    for ini in viz:
        for primeiro in viz[ini]:
            if (min(ini, primeiro), max(ini, primeiro)) in usadas:
                continue
            laco, ant, atual = [ini], ini, primeiro
            usadas.add((min(ini, primeiro), max(ini, primeiro)))
            while atual != ini and len(laco) < 100000:
                laco.append(atual)
                opcoes = [x for x in viz[atual] if (min(atual, x), max(atual, x)) not in usadas]
                if not opcoes:
                    break
                prox = opcoes[0]
                usadas.add((min(atual, prox), max(atual, prox)))
                ant, atual = atual, prox
            if atual == ini and len(laco) >= 3:
                lacos.append(laco)
    return lacos


def alisar_tampa(V: np.ndarray, F: np.ndarray, livres: np.ndarray) -> np.ndarray:
    """Posiciona os vértices da tampa para a superfície continuar lisa a partir da borda: Δ²x = 0 nos vértices
    livres, com o resto da malha fixo (a curvatura em volta do furo continua por cima dele, como o tecido faria)."""
    from scipy.sparse import coo_matrix, diags
    from scipy.sparse.linalg import spsolve
    n = len(V)
    a = np.concatenate([F[:, 0], F[:, 1], F[:, 2], F[:, 1], F[:, 2], F[:, 0]])
    b = np.concatenate([F[:, 1], F[:, 2], F[:, 0], F[:, 0], F[:, 1], F[:, 2]])
    A = coo_matrix((np.ones(len(a)), (a, b)), shape=(n, n)).tocsr()
    A.data[:] = 1.0
    grau = np.asarray(A.sum(axis=1)).ravel()
    L = diags(grau) - A
    L2 = (L @ L).tocsr() if TAMPA == "curva" else L.tocsr()
    fixos = np.setdiff1d(np.arange(n), livres)
    M = L2[livres][:, livres]
    rhs = -L2[livres][:, fixos] @ V[fixos]
    V = V.copy()
    for j in range(3):
        V[livres, j] = spsolve(M.tocsc(), rhs[:, j])
    return V


def tampar(V: np.ndarray, F: np.ndarray, aneis: int = 6) -> tuple[np.ndarray, np.ndarray]:
    """Fecha cada furo com anéis concêntricos até o centro e alisa a tampa (curva, não reta)."""
    V, F = V.copy(), F.copy()
    n_original = len(V)
    for laco in lacos_da_borda(F):
        L = np.array(laco)
        c = V[L].mean(axis=0)
        # Orientação: a tampa segue o sentido das faces vizinhas (a aresta da borda aparece num sentido só).
        a, b = L[0], L[1]
        mesmo_sentido = np.any((F[:, 0] == a) & (F[:, 1] == b) | (F[:, 1] == a) & (F[:, 2] == b) | (F[:, 2] == a) & (F[:, 0] == b))
        anterior = L
        novos_v, novas_f = [], []
        base = len(V)
        for r in range(1, aneis):
            t = r / aneis
            anel = V[L] * (1 - t) + c * t
            idx = np.arange(base, base + len(L))
            novos_v.append(anel)
            base += len(L)
            for i in range(len(L)):
                j = (i + 1) % len(L)
                novas_f += [[anterior[i], idx[i], anterior[j]], [anterior[j], idx[i], idx[j]]]
            anterior = idx
        novos_v.append(c[None, :])
        centro = base
        for i in range(len(L)):
            novas_f.append([anterior[i], centro, anterior[(i + 1) % len(L)]])
        novas_f = np.array(novas_f)
        if mesmo_sentido:
            novas_f = novas_f[:, ::-1]
        V = np.vstack([V] + novos_v)
        F = np.vstack([F, novas_f])
    if len(V) > n_original and TAMPA != "reta":
        try:
            V = alisar_tampa(V, F, np.arange(n_original, len(V)))
        except Exception:
            pass  # sem solução (malha estranha): fica a tampa reta
    return V, F


def medir_peca(V, F, modo: str, centro_raiz: np.ndarray | None = None) -> dict:
    """modo: "raiz" (corpo, fechado, anel na base), "fechada" (peça presa inteira: bola, braço fechado), "aberta"
    (peça presa aberta na borda), "achatada" (aberta, sem enchimento) ou "aplique" (remendo raso sobre o corpo)."""
    m = trimesh.Trimesh(V, F, process=True)
    # Só o maior pedaço conectado (respingos da projeção ficam de fora).
    partes = m.split(only_watertight=False)
    if len(partes) > 1:
        m = max(partes, key=lambda x: x.area)
    V, F = np.asarray(m.vertices), np.asarray(m.faces)
    borda = bordas(F)
    semente_pos = None
    # Centro da borda de encaixe (antes de tampar): o eixo da peça vai da ponta solta até ele.
    encaixe = V[borda].mean(axis=0) if len(borda) else None
    if modo == "aplique" and len(borda):
        # Aplique: anel no centro do remendo (o ponto mais longe da borda).
        da_borda = pp3d.MeshHeatMethodDistanceSolver(V, F).compute_distance_multisource(borda.tolist())
        semente_pos = V[int(np.argmax(da_borda))]
    elif modo != "raiz" and centro_raiz is not None:
        # Peça presa: anel na ponta solta, o ponto mais longe do centro do corpo (ponta do braço, sola do pé,
        # ponta do bico). "Longe da borda" falhava quando a projeção marca só a face de fora do braço.
        semente_pos = V[int(np.argmax(np.linalg.norm(V - centro_raiz, axis=1)))]
    elif len(borda) and modo != "raiz":
        da_borda = pp3d.MeshHeatMethodDistanceSolver(V, F).compute_distance_multisource(borda.tolist())
        semente_pos = V[int(np.argmax(da_borda))]
    aberto = modo in ("aberta", "achatada", "aplique")
    if not aberto:
        # Peça fechada: tampa os furos onde ela encostava em outra peça (a tampa reta vira o fechamento).
        n_faces = len(F)
        V, F = tampar(V, F)
        tampa = np.arange(len(F)) >= n_faces
        borda = bordas(F)
    else:
        tampa = np.zeros(len(F), dtype=bool)
    # Suaviza (Taubin: não encolhe) para a distância pela superfície não seguir pelos e degraus.
    ms = trimesh.Trimesh(V, F, process=False)
    trimesh.smoothing.filter_taubin(ms, lamb=0.5, nu=-0.53, iterations=SUAVIZAR) if SUAVIZAR else None
    V = np.asarray(ms.vertices)
    if semente_pos is None:
        # Corpo: anel no centro da base (o boneco é feito de baixo para cima).
        semente_pos = np.array([V[:, 0].mean(), V[:, 1].min(), V[:, 2].mean()])
    semente = int(np.argmin(np.linalg.norm(V - semente_pos, axis=1)))
    solver = pp3d.MeshHeatMethodDistanceSolver(V, F)
    aplique = modo == "aplique"
    d = solver.compute_distance(semente)
    # Aberta: até a borda (a boca da peça). Fechada: até o fim da peça, mesmo que sobre algum furo que a tampa não
    # fechou (o fio esticado passa por cima dele).
    if not aberto:
        borda = np.array([], dtype=int)
    # Peça aberta: até a distância mediana da borda (num bico em cunha, a borda de cima fica bem mais perto da
    # ponta que a de baixo; parar na mais perto deixava o bico curto).
    fim = float(np.median(d[borda])) if len(borda) else float(d.max())
    contagens, comprimentos = [], []
    k = 1
    while k * CARREIRA_CM < fim - (0 if len(borda) else CARREIRA_CM * 0.5):
        L = comprimento_da_linha(V, F, d, k * CARREIRA_CM)
        if L <= 0:
            break
        if tampa.any() and contagens and L * PONTOS_CM < 0.9 * max(contagens) and fracao_na_tampa(V, F, d, k * CARREIRA_CM, tampa) > 0.5 \
                and resto_e_tampa(V, F, d, k * CARREIRA_CM, tampa):
            # Já fechando, a volta passa mais pela tampa do que por tecido de verdade e, daqui em diante, há mais
            # tampa que tecido: a peça fecha aqui (diminuindo) e a peça presa cobre o resto (os olhos do Pou em cima
            # do corpo). Não vale antes do pico (a base do Patrick tem os furos das pernas) nem quando ainda há
            # muito tecido depois (acima dos ombros do Patrick vem a cabeça).
            break
        if len(borda) and contagens and k * CARREIRA_CM > float(d[borda].min()):
            # Passou da borda mais próxima: a linha já não dá a volta inteira (vira um arco). A boca da peça aberta
            # não estreita aqui; fica no mínimo a volta anterior.
            L = max(L, comprimentos[-1])
        comprimentos.append(round(L, 2))
        contagens.append(max(6, int(round(L * PONTOS_CM))))
        k += 1
    if len(borda) and fim - (k - 1) * CARREIRA_CM > 0.4 * CARREIRA_CM:
        # Sobrou mais que meia carreira até a borda: a última carreira é a da própria borda (a boca da peça).
        L = comprimento_da_linha(V, F, d, fim * 0.995)
        if comprimentos:
            L = max(L, comprimentos[-1])
        if L > 0:
            comprimentos.append(round(L, 2))
            contagens.append(max(6, int(round(L * PONTOS_CM))))
    if not aberto and contagens:
        # Depois da carreira mais larga, as voltas pequenas do fim (menos de 8 pontos) saem: o fechamento por
        # diminuição do gerador faz esse trecho (senão sobra um "biquinho" de carreiras de 6).
        pico = int(np.argmax(contagens))
        corte = next((n for n in range(pico + 1, len(comprimentos)) if comprimentos[n] * PONTOS_CM < 8), len(contagens))
        # Peça presa fechada não volta a crescer depois de começar a fechar: o que cresce de novo é a região do
        # encaixe (a "saia" em volta do furo tampado). Corta onde a carreira passa do menor valor desde o pico.
        # O corpo pode ter cintura (estreita e alarga de novo), então nele não vale.
        menor = contagens[pico]
        for n in range(pico + 1, corte if modo != "raiz" else pico + 1):
            if contagens[n] > menor + max(2, 0.15 * menor):
                corte = n
                break
            menor = min(menor, contagens[n])
        contagens, comprimentos = contagens[:corte], comprimentos[:corte]
    # Eixo da peça para a prévia: do anel mágico até o centro da última carreira (ou da borda).
    if encaixe is not None and modo != "raiz":
        fim_pt = encaixe
    elif len(borda):
        fim_pt = V[borda].mean(axis=0)
    else:
        fim_pt = V[int(np.argmax(d))]
    origem = V[semente]
    eixo = fim_pt - origem
    comp = float(np.linalg.norm(eixo))
    eixo = eixo / max(comp, 1e-9)
    if aplique:
        # O aplique cresce para dentro do corpo, contra a normal da superfície no centro dele.
        n = trimesh.Trimesh(V, F, process=False).vertex_normals[semente]
        eixo = -n / max(np.linalg.norm(n), 1e-9)
    # Achatada: a seção no meio é bem mais larga que grossa (PCA dos vértices perto da carreira do meio).
    meio = np.abs(d - fim / 2) < CARREIRA_CM
    achatada = False
    if meio.sum() > 10:
        P = V[meio] - V[meio].mean(axis=0)
        P = P - np.outer(P @ eixo, eixo)
        s = np.linalg.svd(P, compute_uv=False)
        achatada = bool(len(s) >= 2 and s[1] < 0.4 * s[0])
    return {
        "contagens": contagens, "comprimentosCm": comprimentos, "aberto": aberto, "achatada": modo == "achatada" or (achatada and aberto and not aplique),
        "aplique": aplique,
        "origem": [round(float(x), 3) for x in origem], "eixo": [round(float(x), 4) for x in eixo],
        "comprimentoCm": round(comp, 2), "areaCm2": round(float(m.area), 2),
    }


def medir_aplique(V: np.ndarray, F: np.ndarray, faces_corpo: np.ndarray, faces_aplique: np.ndarray) -> dict:
    """Aplique (barriga, máscara): disco crochetado do centro para a borda, costurado sobre o corpo.

    Medido na superfície do corpo (corpo + aplique, furos tampados), não só nas faces do aplique: peças na frente
    dele (o bico do Red) escondem parte do aplique nas fotos, e ele continua por baixo delas. Centro: o ponto do corpo
    mais perto do centro do aplique; carreiras até cobrir 90% do aplique."""
    Vc, Fc = submalha(V, F, np.concatenate([faces_corpo, faces_aplique]))
    Vc, Fc = tampar(Vc, Fc)
    ms = trimesh.Trimesh(Vc, Fc, process=False)
    trimesh.smoothing.filter_taubin(ms, lamb=0.5, nu=-0.53, iterations=SUAVIZAR) if SUAVIZAR else None
    Vc = np.asarray(ms.vertices)
    pa = trimesh.Trimesh(V, F[faces_aplique], process=False)
    centro = (pa.triangles_center * pa.area_faces[:, None]).sum(axis=0) / pa.area
    semente = int(np.argmin(np.linalg.norm(Vc - centro, axis=1)))
    d = pp3d.MeshHeatMethodDistanceSolver(Vc, Fc).compute_distance(semente)
    # Distância de cada vértice do aplique: o vértice mais próximo na superfície medida.
    va = V[np.unique(F[faces_aplique])]
    _, perto = trimesh.proximity.ProximityQuery(trimesh.Trimesh(Vc, Fc, process=False)).vertex(va)
    fim = float(np.quantile(d[perto], 0.9))
    contagens, comprimentos = [], []
    k = 1
    while k * CARREIRA_CM <= fim + CARREIRA_CM * 0.5:
        L = comprimento_da_linha(Vc, Fc, d, k * CARREIRA_CM)
        if L <= 0:
            break
        comprimentos.append(round(L, 2))
        contagens.append(max(6, int(round(L * PONTOS_CM))))
        k += 1
    n = ms.vertex_normals[semente]
    eixo = -n / max(np.linalg.norm(n), 1e-9)
    return {
        "contagens": contagens, "comprimentosCm": comprimentos, "aberto": True, "achatada": False, "aplique": True,
        "origem": [round(float(x), 3) for x in Vc[semente]], "eixo": [round(float(x), 4) for x in eixo],
        "comprimentoCm": round(fim, 2), "areaCm2": round(float(pa.area), 2),
    }


def main() -> None:
    boneco = sys.argv[1]
    z = np.load(PASTA / f"{boneco}.pecas.npz")
    V, F, rot, inst, ids = z["vertices"], z["faces"], z["rotulo"], z["instancia"], [str(x) for x in z["ids"]]
    rotulos = json.loads((PASTA / f"{boneco}.rotulos.json").read_text(encoding="utf8"))
    raiz = next((p["id"] for p in rotulos["partes"] if not p.get("presaEm")), ids[0])
    global SUAVIZAR
    aspereza = float(np.percentile(np.degrees(trimesh.Trimesh(V, F, process=False).face_adjacency_angles), 90))
    SUAVIZAR = int(SUAVIZAR_FORCADO) if SUAVIZAR_FORCADO is not None else (0 if aspereza < ASPERO_GRAUS else 30)
    print(f"aspereza {aspereza:.1f} graus, suavizacao {SUAVIZAR}")
    leitura = json.loads((RAIZ / "resultados" / "visao" / f"{boneco}.partes.json").read_text(encoding="utf8"))

    def modo_de(pid: str) -> str:
        if pid == raiz:
            return "raiz"
        seg = next((p for p in rotulos["partes"] if p["id"] == pid), {})
        lida = next((p for p in leitura["partes"] if p["id"] == pid), {})
        if seg.get("construcao") == "aplique":
            return "aplique"
        if seg.get("construcao") == "achatada" or lida.get("achatada"):
            return "achatada"
        return "aberta" if lida.get("aberto") else "fechada"
    apliques = [ids.index(p) for p in ids if p != raiz and modo_de(p) == "aplique"]
    centro_raiz = V[np.unique(F[rot == ids.index(raiz)])].mean(axis=0)
    pecas = []
    for k, pid in enumerate(ids):
        for i in sorted(set(inst[rot == k].tolist())):
            sel = (rot == k) & (inst == i)
            if pid == raiz:
                sel = sel | np.isin(rot, apliques)  # o corpo continua por baixo do aplique
            faces = np.nonzero(sel)[0]
            if len(faces) < 20:
                continue
            if modo_de(pid) == "aplique":
                r = medir_aplique(V, F, np.nonzero(rot == ids.index(raiz))[0], faces)
            else:
                Vs, Fs = submalha(V, F, faces)
                r = medir_peca(Vs, Fs, modo_de(pid), centro_raiz)
            r.update({"id": pid, "instancia": int(i)})
            pecas.append(r)
            print(f"{pid}#{i}: {len(r['contagens'])} carreiras, pontos {r['contagens'][:3]}…{r['contagens'][-3:]}, "
                  f"{modo_de(pid)}")
    (PASTA / f"{boneco}.carreiras.json").write_text(json.dumps({"boneco": boneco, "raiz": raiz, "pecas": pecas}, ensure_ascii=False, indent=1), encoding="utf8")


if __name__ == "__main__":
    main()
