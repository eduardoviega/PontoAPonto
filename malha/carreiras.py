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
from scipy.ndimage import gaussian_filter1d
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
# Corpo: "cortes" (carreiras horizontais, como o corpo é feito de baixo para cima) ou "geodesica".
CORPO = os.environ.get("MALHA_CORPO", "cortes")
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


def pontos_da_linha(V: np.ndarray, F: np.ndarray, d: np.ndarray, nivel: float) -> np.ndarray:
    """Pontos onde a linha d = nivel cruza as arestas da malha."""
    pts = []
    for (i, j) in ((0, 1), (1, 2), (2, 0)):
        di, dj = d[F[:, i]], d[F[:, j]]
        cruza = (di - nivel) * (dj - nivel) < 0
        t = (nivel - di[cruza]) / (dj[cruza] - di[cruza])
        pts.append(V[F[cruza, i]] + (V[F[cruza, j]] - V[F[cruza, i]]) * t[:, None])
    return np.vstack(pts) if pts else np.zeros((0, 3))


def centro_da_linha(V: np.ndarray, F: np.ndarray, d: np.ndarray, nivel: float) -> list[float]:
    """Centro da linha d = nivel (a "espinha" da peça passa por ele)."""
    P = pontos_da_linha(V, F, d, nivel)
    c = P.mean(axis=0) if len(P) else np.zeros(3)
    return [round(float(x), 3) for x in c]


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


def espinha_suave(espinha: list, sigma: float = 2.0, eixos: tuple[int, ...] = (0, 2)) -> list:
    """Centros das carreiras suavizados (gaussiana ao longo das carreiras) nas coordenadas `eixos`.

    O centro de um corte pula até 0,6 cm de uma carreira para a outra (degraus da malha em voxel, o ombro onde o
    braço encosta); a prévia inclina o anel para seguir o pulo, e o corpo sai torcido."""
    if len(espinha) < 3:
        return espinha
    E = np.array(espinha, dtype=float)
    for k in eixos:
        E[:, k] = gaussian_filter1d(E[:, k], sigma, mode="nearest")
    return [[round(float(x), 3) for x in e] for e in E]


def perimetro_esticado(P: np.ndarray) -> float:
    if len(P) < 4:
        return 0.0
    try:
        h = ConvexHull(P)
    except Exception:
        return 0.0
    c = P[h.vertices]
    return float(np.linalg.norm(np.roll(c, -1, axis=0) - c, axis=1).sum())


def medir_corpo_por_cortes(V: np.ndarray, F: np.ndarray, tampa: np.ndarray) -> dict:
    """Corpo em pé, feito de baixo para cima: carreiras horizontais. Contorno esticado de cortes a cada 0,05 cm;
    perfil (raio equivalente × altura) com a base e o topo planos; uma carreira a cada 0,35 cm ao longo do perfil.
    Fecha antes do topo quando, dali para cima, há mais tampa que tecido (olhos do Pou em cima do corpo)."""
    m = trimesh.Trimesh(V, F, process=False)
    # Base e topo pelo tecido, não pelas tampas: a tampa curva do furo de cada perna fica pendurada abaixo da base
    # do Patrick, e começar por ela fazia uma base em tigela (com as pernas engolidas) no lugar da base reta.
    tecido = V[np.unique(F[~tampa])] if tampa.any() else V
    y0, y1 = float(tecido[:, 1].min()), float(tecido[:, 1].max())
    alturas = np.arange(y0 + 0.02, y1 - 0.02, 0.05)
    linhas, para_3d, faces = trimesh.intersections.mesh_multiplane(m, [0, y0, 0], [0, 1, 0], alturas - y0)
    # Contorno só do tecido: a tampa do furo de uma perna (curva, pendurada abaixo da base) fazia a base crescer
    # devagar, em tigela. A tampa continua contando para decidir onde a peça fecha (frac_tampa).
    if tampa.any():
        mt = trimesh.Trimesh(V, F[~tampa], process=False)
        linhas_t, para_3d, _ = trimesh.intersections.mesh_multiplane(mt, [0, y0, 0], [0, 1, 0], alturas - y0)
    else:
        linhas_t = linhas
    area = m.area_faces
    raio, frac_tampa, resto_tampa, secoes, centros = [], [], [], [], []
    acima_t = np.array([float(area[(V[F].min(axis=1)[:, 1] > y) & tampa].sum()) for y in alturas])
    acima_r = np.array([float(area[(V[F].min(axis=1)[:, 1] > y) & ~tampa].sum()) for y in alturas])
    for k, (seg, fi) in enumerate(zip(linhas, faces)):
        if len(seg) == 0 or len(linhas_t[k]) < 3:
            raio.append(0.0); frac_tampa.append(0.0); resto_tampa.append(False); secoes.append(None)
            centros.append(None)
            continue
        P = linhas_t[k].reshape(-1, 2)
        raio.append(perimetro_esticado(P) / (2 * np.pi))
        comp = np.linalg.norm(seg[:, 0] - seg[:, 1], axis=1)
        frac_tampa.append(float(comp[tampa[fi]].sum() / max(comp.sum(), 1e-9)))
        resto_tampa.append(bool(acima_t[k] > acima_r[k]))
        # Largura e profundidade no mundo (x e z), não no referencial 2D do corte.
        W = trimesh.transform_points(np.column_stack([P, np.zeros(len(P))]), para_3d[k])
        secoes.append((float(np.ptp(W[:, 0])), float(np.ptp(W[:, 2]))))
        centros.append(W.mean(axis=0))
    raio = np.array(raio)
    # Perfil de baixo para cima: centro da base, cortes, centro do topo.
    perfil = [(0.0, y0)] + list(zip(raio.tolist(), alturas.tolist())) + [(0.0, y1)]
    pr = np.array(perfil)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pr, axis=0), axis=1))])
    contagens, comprimentos, espinha, proporcoes = [], [], [], []
    k = 1
    maior = 0
    while k * CARREIRA_CM < s[-1] - CARREIRA_CM * 0.5:
        alvo = k * CARREIRA_CM
        i = int(np.searchsorted(s, alvo))
        t = (alvo - s[i - 1]) / max(s[i] - s[i - 1], 1e-9)
        r = pr[i - 1, 0] + t * (pr[i, 0] - pr[i - 1, 0])
        y = pr[i - 1, 1] + t * (pr[i, 1] - pr[i - 1, 1])
        j = int(np.clip(np.searchsorted(alturas, y), 0, len(alturas) - 1))
        L = 2 * np.pi * r
        if contagens and L * PONTOS_CM < 0.9 * maior and frac_tampa[j] > 0.5 and resto_tampa[j]:
            break  # fecha aqui: daqui para cima é quase só tampa (a peça presa cobre o resto)
        comprimentos.append(round(float(L), 2))
        contagens.append(max(6, int(round(L * PONTOS_CM))))
        c = centros[j] if centros[j] is not None else np.array([0.0, y, 0.0])
        espinha.append([round(float(c[0]), 3), round(float(y), 3), round(float(c[2]), 3)])
        proporcoes.append(secoes[j][0] / max(secoes[j][1], 1e-6) if secoes[j] else 1.0)
        maior = max(maior, contagens[-1])
        k += 1
    pico = int(np.argmax(contagens)) if contagens else 0
    corte = next((n for n in range(pico + 1, len(comprimentos)) if comprimentos[n] * PONTOS_CM < 8), len(contagens))
    contagens, comprimentos, espinha = contagens[:corte], comprimentos[:corte], espinha[:corte]
    # Proporção largura/profundidade de cada carreira (suavizada, entre 0,6 e 1,8): a prévia desenha a carreira como
    # elipse com a mesma volta. Com círculo, o tronco do Patrick (largo por causa da base dos braços) estufava para a
    # frente e para trás e o perfil ondulava na bermuda, que é redonda.
    proporcoes = np.clip(gaussian_filter1d(np.log(np.clip(proporcoes[:corte], 0.3, 3.0)), 3.0, mode="nearest"), np.log(0.6), np.log(1.8)) if corte else []
    # Seção típica: mediana da proporção largura/profundidade nas fatias do meio (20% a 80% da altura), com o tamanho
    # da fatia mais larga. A fatia mais larga sozinha engana (no Patrick, os ombros com as tampas dos braços).
    meio = [secoes[j] for j in range(len(alturas)) if secoes[j] and 0.2 <= (alturas[j] - y0) / (y1 - y0) <= 0.8]
    jp = int(np.argmax(raio))
    sec = None
    if meio and secoes[jp]:
        prop = float(np.median([a / max(b, 1e-6) for a, b in meio]))
        media = float(np.sqrt(secoes[jp][0] * secoes[jp][1]))
        sec = (media * np.sqrt(prop), media / np.sqrt(prop))
    base = V[V[:, 1] < y0 + 0.3]
    origem = np.array([base[:, 0].mean(), y0, base[:, 2].mean()]) if len(base) else np.array([0.0, y0, 0.0])
    return {
        "contagens": contagens, "comprimentosCm": comprimentos, "aberto": False, "achatada": False, "aplique": False,
        "origem": [round(float(x), 3) for x in origem], "eixo": [0.0, 1.0, 0.0],
        "comprimentoCm": round(y1 - y0, 2), "areaCm2": round(float(m.area), 2), "espinha": espinha_suave(espinha),
        "proporcoes": [round(float(np.exp(x)), 3) for x in proporcoes],
        **({"secao": {"larguraCm": round(sec[0], 2), "profundidadeCm": round(sec[1], 2)}} if sec else {}),
    }


def medir_membro_por_fatias(V: np.ndarray, F: np.ndarray, origem: np.ndarray, eixo: np.ndarray) -> tuple[list[int], list[float], list[list[float]]]:
    """Membro (braço, perna) medido por fatias perpendiculares ao eixo, da ponta até o encaixe.

    Para a peça presa que a projeção deixou aberta (a borda de cima do braço do Patrick ficou com o rótulo do corpo):
    as linhas pela superfície não dão a volta inteira e a tampa do furo, enorme, encerra a peça cedo. A fatia não
    precisa de volta fechada: o fio esticado em volta dos pontos dela é a carreira. A ponta é o círculo do anel
    mágico (+6 por carreira, como na superfície) até a primeira fatia; a peça termina quando a fatia, já passado o
    pico, cai abaixo de 90% dele (daí em diante a fatia sai do membro e entra no corpo)."""
    m = trimesh.Trimesh(V, F, process=False)
    a = (V - origem) @ eixo
    fim = float(a.max())
    passos = np.arange(CARREIRA_CM, fim, CARREIRA_CM)
    if not len(passos):
        return [], [], []
    linhas, para_3d, _ = trimesh.intersections.mesh_multiplane(m, origem, eixo, passos)
    comps, centros = [], []
    for seg, T in zip(linhas, para_3d):
        if len(seg) < 3:
            comps.append(0.0)
            centros.append(None)
            continue
        P = seg.reshape(-1, 2)  # já no plano da fatia
        comps.append(perimetro_esticado(P))
        centros.append(trimesh.transform_points(np.column_stack([P, np.zeros(len(P))]), T).mean(axis=0))
    contagens, comprimentos, espinha = [], [], []
    primeira = next((i for i, c in enumerate(comps) if c > 0), None)
    if primeira is None:
        return [], [], []
    # Ponta: anel mágico e aumentos de 6 até a primeira fatia (o círculo da ponta).
    n = 6
    while n <= comps[primeira] * PONTOS_CM - 4:
        contagens.append(n)
        comprimentos.append(round(n / PONTOS_CM, 2))
        espinha.append([round(float(x), 3) for x in origem])
        n += 6
    pico = 0.0
    for c, ce in zip(comps[primeira:], centros[primeira:]):
        if c <= 0:
            break
        if pico and c < 0.9 * pico and c < comprimentos[-1]:
            break
        pico = max(pico, c)
        comprimentos.append(round(c, 2))
        contagens.append(max(6, int(round(c * PONTOS_CM))))
        espinha.append([round(float(x), 3) for x in ce])
    return contagens, comprimentos, espinha


def encostar_no_corpo(membro: dict, corpo: dict, maximo_cm: float = 4.0) -> None:
    """Prolonga o membro (mesma volta da última carreira) até a boca dele chegar na superfície do corpo da receita.

    O braço do Patrick sai do ombro, que na malha é largo; o corpo da receita é redondo e não faz esse ombro. Sem
    prolongar, a boca do braço fica a 1–2 cm do corpo e não há onde costurar. A boca passa a ficar 0,3 cm dentro
    do corpo (a costura)."""
    if not membro["contagens"] or not corpo.get("espinha"):
        return
    E = np.array(corpo["espinha"], dtype=float)
    R = np.array(corpo["comprimentosCm"], dtype=float) / (2 * np.pi)
    sx = sz = 1.0
    if corpo.get("secao"):
        prop = corpo["secao"]["larguraCm"] / max(corpo["secao"]["profundidadeCm"], 1e-6)
        if prop >= 1.25:
            sx, sz = np.sqrt(prop), 1 / np.sqrt(prop)

    def dentro(p: np.ndarray) -> bool:
        j = int(np.argmin(np.abs(E[:, 1] - p[1])))
        if p[1] < E[0, 1] or p[1] > E[-1, 1]:
            return False
        dx, dz = (p[0] - E[j, 0]) / sx, (p[2] - E[j, 2]) / sz
        return float(np.hypot(dx, dz)) < R[j] - 0.3
    o, e = np.array(membro["origem"]), np.array(membro["eixo"])
    p = np.array(membro["espinha"][-1], dtype=float) if membro.get("espinha") else o + e * len(membro["contagens"]) * CARREIRA_CM
    # O tubo de crochê dobra: o prolongamento vai na horizontal, para o centro do corpo na altura da boca (o eixo
    # do braço do Patrick sobe quase paralelo à cabeça afinando e nunca a encontraria).
    j = int(np.argmin(np.abs(E[:, 1] - p[1])))
    d = np.array([E[j, 0] - p[0], 0.0, E[j, 2] - p[2]])
    if np.linalg.norm(d) < 1e-6:
        return
    d = d / np.linalg.norm(d)
    novos = []
    while not dentro(p) and len(novos) * CARREIRA_CM < maximo_cm:
        p = p + d * CARREIRA_CM
        novos.append(p.copy())
    if not novos or len(novos) * CARREIRA_CM >= maximo_cm:
        return  # já encosta, ou não encontra o corpo: deixa como medido
    for q in novos:
        membro["contagens"].append(membro["contagens"][-1])
        membro["comprimentosCm"].append(membro["comprimentosCm"][-1])
        membro["espinha"].append([round(float(x), 3) for x in q])
    membro["comprimentoCm"] = round(membro["comprimentoCm"] + len(novos) * CARREIRA_CM, 2)
    membro["prolongadoCarreiras"] = len(novos)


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
    # Centro da borda de encaixe (antes de tampar): o eixo da peça vai da ponta solta até ele. Média ao longo do
    # laço maior, pesada pelo comprimento das arestas: a média simples dos vértices puxa para os trechos em degrau.
    encaixe = None
    if len(borda):
        lacos = [l for l in lacos_da_borda(F) if len(l) >= 3]
        if lacos:
            P = V[max(lacos, key=lambda l: np.linalg.norm(np.diff(V[l + [l[0]]], axis=0), axis=1).sum())]
            Q = np.roll(P, -1, axis=0)
            pesos = np.linalg.norm(Q - P, axis=1)
            encaixe = ((P + Q) / 2 * pesos[:, None]).sum(axis=0) / max(pesos.sum(), 1e-9)
        else:
            encaixe = V[borda].mean(axis=0)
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
    V0, F0 = V, F
    if not aberto:
        # Peça fechada: tampa os furos onde ela encostava em outra peça (a tampa reta vira o fechamento).
        n_faces = len(F)
        V, F = tampar(V, F)
        tampa = np.arange(len(F)) >= n_faces
        borda = bordas(F)
    else:
        tampa = np.zeros(len(F), dtype=bool)
    area_f = trimesh.Trimesh(V, F, process=False).area_faces
    if modo == "fechada" and semente_pos is not None and tampa.any() and area_f[tampa].sum() > 0.4 * area_f[~tampa].sum():
        # Membro que a projeção deixou aberto (a tampa seria quase metade da peça): medido por fatias, aberto e
        # costurado pela boca (braço do Patrick). Eixo: a direção mais comprida da peça, da ponta para o centro.
        # Na malha original: a suavização com a tampa enorme arrasta o braço mais de 1 cm, e a fatia não precisa
        # dela (o fio esticado já ignora os degraus).
        Vo = V0[np.unique(F0)]
        c = Vo.mean(axis=0)
        _, sv, vt = np.linalg.svd(Vo - c, full_matrices=False)
        eixo = vt[0] if sv[0] > 1.3 * sv[1] else (c - semente_pos)
        eixo = eixo / max(np.linalg.norm(eixo), 1e-9)
        if (c - semente_pos) @ eixo < 0:
            eixo = -eixo
        # A ponta é o ponto da peça mais adiantado no sentido contrário ao eixo, perto da semente.
        a = (Vo - semente_pos) @ eixo
        origem = semente_pos + eixo * float(a.min())
        contagens, comprimentos, espinha = medir_membro_por_fatias(V0, F0, origem, eixo)
        comp = len(comprimentos) * CARREIRA_CM
        return {
            "contagens": contagens, "comprimentosCm": comprimentos, "aberto": True, "achatada": False, "aplique": False,
            "membro": True,
            "origem": [round(float(x), 3) for x in origem], "eixo": [round(float(x), 4) for x in eixo],
            "comprimentoCm": round(comp, 2), "areaCm2": round(float(m.area), 2), "espinha": espinha_suave(espinha, 1.5, (0, 1, 2)),
        }
    # Suaviza (Taubin: não encolhe) para a distância pela superfície não seguir pelos e degraus.
    ms = trimesh.Trimesh(V, F, process=False)
    trimesh.smoothing.filter_taubin(ms, lamb=0.5, nu=-0.53, iterations=SUAVIZAR) if SUAVIZAR else None
    V = np.asarray(ms.vertices)
    if semente_pos is None:
        # Corpo: anel no centro da base (o boneco é feito de baixo para cima).
        semente_pos = np.array([V[:, 0].mean(), V[:, 1].min(), V[:, 2].mean()])
    if modo == "raiz" and CORPO == "cortes":
        return medir_corpo_por_cortes(V, F, tampa)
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
    contagens, comprimentos, espinha = [], [], []
    k = 1
    while k * CARREIRA_CM < fim - (0 if len(borda) else CARREIRA_CM * 0.5):
        L = comprimento_da_linha(V, F, d, k * CARREIRA_CM)
        if L <= 0:
            break
        no_corpo = modo == "raiz"
        if tampa.any() and contagens and fracao_na_tampa(V, F, d, k * CARREIRA_CM, tampa) > 0.5 and (
                not no_corpo or (L * PONTOS_CM < 0.9 * max(contagens) and resto_e_tampa(V, F, d, k * CARREIRA_CM, tampa))):
            # Peça presa fechada (braço, olho): o encaixe é onde ela termina; a volta já passa mais pela tampa
            # do encaixe do que por tecido, então fecha aqui e é costurada.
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
        espinha.append(centro_da_linha(V, F, d, k * CARREIRA_CM))
        k += 1
    if len(borda) and fim - (k - 1) * CARREIRA_CM > 0.4 * CARREIRA_CM:
        # Sobrou mais que meia carreira até a borda: a última carreira é a da própria borda (a boca da peça).
        L = comprimento_da_linha(V, F, d, fim * 0.995)
        if comprimentos:
            L = max(L, comprimentos[-1])
        if L > 0:
            comprimentos.append(round(L, 2))
            contagens.append(max(6, int(round(L * PONTOS_CM))))
            espinha.append(centro_da_linha(V, F, d, fim * 0.995))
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
        contagens, comprimentos, espinha = contagens[:corte], comprimentos[:corte], espinha[:corte]
    # Seção do corpo na carreira mais larga: largura (lado a lado, x) e profundidade (frente-costas, z). Corpo
    # achatado vira oval na receita (começa com corrente).
    secao = None
    if modo == "raiz" and contagens:
        P = pontos_da_linha(V, F, d, (int(np.argmax(contagens)) + 1) * CARREIRA_CM)
        if len(P) > 10:
            secao = {"larguraCm": round(float(np.ptp(P[:, 0])), 2), "profundidadeCm": round(float(np.ptp(P[:, 2])), 2)}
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
    if modo == "fechada" and len(contagens) >= 3:
        # Peça presa "fechada" mas chata (braço triangular do Patrick): na carreira mais larga, a linha é bem mais
        # larga que grossa. Vira achatada: feita em voltas, achatada sem enchimento e costurada aberta pela base.
        P = pontos_da_linha(V, F, d, (int(np.argmax(contagens)) + 1) * CARREIRA_CM)
        if len(P) > 10:
            Q = P - P.mean(axis=0)
            Q = Q - np.outer(Q @ eixo, eixo)
            s = np.linalg.svd(Q, compute_uv=False)
            if len(s) >= 2 and s[1] < 0.45 * s[0]:
                modo, aberto, achatada = "achatada", True, True
    plana = {}
    if modo == "achatada":
        # Peça chata (pena, rabo, braço do Patrick): no plano dela (o da peça medida, sem a tampa), o contorno visto
        # de frente. O eixo vai da ponta (anel mágico) ao centro desse contorno e a largura fica perpendicular, no
        # mesmo plano: num triângulo costurado pela lateral (o braço do Patrick), o eixo aponta para o meio da
        # costura e o contorno sai simétrico. O laço da borda não serve: a borda de cima do braço pode ficar com o
        # rótulo do corpo, e o laço dá a volta nela. Contorno de y = 0 no encaixe até a ponta.
        Vo = V[np.unique(F[~tampa])] if tampa.any() else V
        c = Vo.mean(axis=0)
        _, _, vt = np.linalg.svd(Vo - c, full_matrices=False)
        e1, e2 = vt[0], vt[1]
        P2 = np.stack([(Vo - c) @ e1, (Vo - c) @ e2], axis=1)
        t2 = np.array([(origem - c) @ e1, (origem - c) @ e2])
        try:
            h2 = ConvexHull(P2)
            pol = P2[h2.vertices]
            x, y = pol[:, 0], pol[:, 1]
            cr = x * np.roll(y, -1) - np.roll(x, -1) * y
            g2 = np.array([((x + np.roll(x, -1)) * cr).sum(), ((y + np.roll(y, -1)) * cr).sum()]) / (3 * cr.sum())
        except Exception:
            g2 = P2.mean(axis=0)
        dir2 = (g2 - t2) / max(np.linalg.norm(g2 - t2), 1e-9)
        eixo = dir2[0] * e1 + dir2[1] * e2
        w = -dir2[1] * e1 + dir2[0] * e2
        # O sinal da largura é arbitrário: aponta para cima (ou para a frente, se for horizontal), e as duas cópias
        # espelhadas (braço esquerdo e direito) ficam com o mesmo contorno.
        if abs(w[1]) > 0.2 and w[1] < 0 or abs(w[1]) <= 0.2 and w[2] < 0:
            w = -w
        rel = Vo - origem
        ao_longo = rel @ eixo
        comp = float(max(ao_longo.max(), 1e-3))
        # Contorno de verdade (silhueta dos triângulos no plano), não o convexo: as três penas do rabo do Red
        # sumiam dentro do contorno convexo.
        relv = V - origem
        Qv = np.column_stack([relv @ w, ao_longo.max() - relv @ eixo])
        contorno = silhueta_plana(Qv, F[~tampa] if tampa.any() else F)
        if contorno is not None:
            plana = {"largura": [round(float(x), 4) for x in w],
                     "recorte": [round(float(x), 3) for x in contorno.reshape(-1)]}
    return {
        **plana,
        "contagens": contagens, "comprimentosCm": comprimentos, "aberto": aberto, "achatada": modo == "achatada" or (achatada and aberto and not aplique),
        "aplique": aplique,
        "origem": [round(float(x), 3) for x in origem], "eixo": [round(float(x), 4) for x in eixo],
        "comprimentoCm": round(comp, 2), "areaCm2": round(float(m.area), 2), "espinha": espinha,
        **({"secao": secao} if secao else {}),
    }


def silhueta_plana(Q: np.ndarray, F: np.ndarray, px: float = 0.04) -> np.ndarray | None:
    """Contorno externo (cm) da sombra dos triângulos F com vértices 2D Q: rasteriza, fecha frestas e simplifica."""
    import cv2
    if len(F) == 0:
        return None
    lo = Q.min(axis=0) - 0.2
    tam = np.ceil((Q.max(axis=0) - lo) / px).astype(int) + 2
    mascara = np.zeros((int(tam[1]), int(tam[0])), np.uint8)
    pix = np.round((Q - lo) / px).astype(np.int32)
    cv2.fillPoly(mascara, [t for t in pix[F]], 255)
    mascara = cv2.morphologyEx(mascara, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    contornos, _ = cv2.findContours(mascara, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contornos:
        return None
    c = max(contornos, key=cv2.contourArea)
    c = cv2.approxPolyDP(c, 0.03 / px, True).reshape(-1, 2).astype(float)
    if len(c) < 3:
        return None
    return c * px + lo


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
                  f"{'achatada' if r['achatada'] else modo_de(pid)}")
    corpo = next((p for p in pecas if p["id"] == raiz), None)
    # O prolongamento até o corpo é feito depois, no corpo da receita (src/zero/colar.ts), seguindo a direção da
    # própria peça; o daqui (na horizontal) fazia uma dobra de ombro nos braços do Patrick.
    if corpo and os.environ.get("MALHA_ENCOSTAR_PY") == "1":
        for p in pecas:
            if p.pop("membro", False):
                encostar_no_corpo(p, corpo)
                if p.get("prolongadoCarreiras"):
                    print(f"{p['id']}#{p['instancia']}: +{p['prolongadoCarreiras']} carreiras para encostar no corpo")
    for p in pecas:
        p.pop("membro", None)
    (PASTA / f"{boneco}.carreiras.json").write_text(json.dumps({"boneco": boneco, "raiz": raiz, "pecas": pecas}, ensure_ascii=False, indent=1), encoding="utf8")


if __name__ == "__main__":
    main()
