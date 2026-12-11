"""Separa a malha nas peças de crochê, projetando nela as peças marcadas nas fotos.

Uso: .venv-3d/Scripts/python -m malha.pecas <boneco>
Entrada: resultados/malhas/<boneco>.glb (malha.gerar), <boneco>.rotulos.json (src/zero/rotulos.ts) e a altura do
boneco (resultados/visao/<boneco>.partes.json). Saída: resultados/malhas/<boneco>.pecas.npz (malha em cm, rótulo
de cada face e instância) e <boneco>.pecas.glb (malha colorida por peça, para conferir).

Como: a malha é girada para ficar de frente (o giro que melhor casa a foto de frente, malha.avaliar) e posta em cm
pela altura. Em cada foto, cada vértice visível (nenhuma face na frente dele) vota na peça do pixel em que cai,
com peso maior quando a superfície está de frente para a câmera. Vértices que nenhuma foto vê herdam o rótulo do
vizinho; uma suavização tira os rótulos soltos. Cada peça repetida (dois braços) vira instâncias pelas partes
conectadas.
"""
import base64
import json
import sys
from collections import Counter, deque
from pathlib import Path

import numpy as np
import trimesh

from .avaliar import ALT, LARG, avaliar, carregar, rot_y

RAIZ = Path(__file__).resolve().parent.parent
PASTA = RAIZ / "resultados" / "malhas"
DIRECOES = {"frente": 0, "lado+": 90, "costas": 180, "lado-": -90}
CORES = [(220, 60, 90), (60, 170, 90), (60, 100, 220), (240, 150, 30), (150, 60, 190), (0, 190, 200), (130, 130, 130), (200, 200, 60)]


def tamanho_foto(boneco: str, indice: int) -> tuple[int, int]:
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(RAIZ / "fotos" / f"{boneco}-{indice}.jpg"))
    return im.size


def votar(m: trimesh.Trimesh, giro: float, vista_malha: str, foto: dict, tam: tuple[int, int]) -> list[tuple[int, str, float]]:
    """(vértice, id da peça, peso) para os vértices visíveis nesta foto."""
    W, H = tam
    L, A = foto["largura"], foto["altura"]
    px = np.frombuffer(base64.b64decode(foto["px"]), dtype=np.uint8).reshape(A, L)
    ids = [p["id"] for p in foto["pecas"]]
    # Foto: caixa do boneco em pixels reais (a grade é 0–1000 esticada na largura e na altura da foto).
    js, is_ = np.nonzero(px > 0)
    xs, ys = (is_ + 0.5) * W / L, (js + 0.5) * H / A
    fx0, fx1, fy0, fy1 = xs.min(), xs.max(), ys.min(), ys.max()
    esc_f = (ALT - 20) / (fy1 - fy0)
    # Malha nesta vista: x para a direita, y para cima, z para a câmera.
    ang = DIRECOES[vista_malha]
    R = rot_y(-ang) @ rot_y(giro)
    v = m.vertices @ R.T
    mx0, mx1, my0, my1 = v[:, 0].min(), v[:, 0].max(), v[:, 1].min(), v[:, 1].max()
    esc_m = (ALT - 20) / (my1 - my0)
    qx = (v[:, 0] - (mx0 + mx1) / 2) * esc_m + LARG / 2
    qy = (my1 - v[:, 1]) * esc_m + 10
    # Volta para a foto: mesmo quadro normalizado (altura igual, centralizado).
    fx = (qx - LARG / 2) / esc_f + (fx0 + fx1) / 2
    fy = (qy - 10) / esc_f + fy0
    gi = np.clip((fx * L / W).astype(int), 0, L - 1)
    gj = np.clip((fy * A / H).astype(int), 0, A - 1)
    rot = px[gj, gi]
    # Visibilidade: raio do vértice em direção à câmera (+z da vista) não pode bater em outra face.
    cam = R.T @ np.array([0.0, 0.0, 1.0])
    normais = m.vertex_normals
    frente = normais @ cam
    cand = np.nonzero(frente > 0.05)[0]
    origens = m.vertices[cand] + cam * (m.scale * 1e-3)
    bate = m.ray.intersects_any(origens, np.repeat(cam[None, :], len(cand), axis=0))
    votos = []
    for k, vi in enumerate(cand):
        if bate[k]:
            continue
        r = int(rot[vi])
        if r == 0 or r == 255:
            continue
        votos.append((int(vi), ids[r - 1], float(frente[vi])))
    return votos


def dividir(centros: np.ndarray, faces: np.ndarray, k: int) -> list[np.ndarray]:
    """k-means (início nos pontos mais afastados entre si) nos centros das faces de um pedaço."""
    sem = [int(np.argmax(np.linalg.norm(centros - centros.mean(axis=0), axis=1)))]
    while len(sem) < k:
        d = np.min([np.linalg.norm(centros - centros[i], axis=1) for i in sem], axis=0)
        sem.append(int(np.argmax(d)))
    c = centros[sem].copy()
    for _ in range(30):
        g = np.argmin(np.stack([np.linalg.norm(centros - x, axis=1) for x in c]), axis=0)
        c = np.array([centros[g == j].mean(axis=0) for j in range(k)])
    return [faces[g == j] for j in range(k)]


def espessura(m: trimesh.Trimesh, faces: np.ndarray, passo: int = 2) -> np.ndarray:
    """Espessura da malha em cada face: raio para dentro (contra a normal) até a outra parede. Calculada em uma
    face a cada `passo` e espalhada para as outras pela vizinhança."""
    amostra = faces[::passo]
    c, n = m.triangles_center[amostra], m.face_normals[amostra]
    esp = np.full(len(m.faces), np.nan)
    loc, ir, _ = m.ray.intersects_location(c - n * 1e-4 * m.scale, -n, multiple_hits=False)
    d = np.full(len(amostra), np.nan)
    d[ir] = np.linalg.norm(loc - c[ir], axis=1)
    esp[amostra] = d
    viz = [[] for _ in range(len(m.faces))]
    for a, b in m.face_adjacency:
        viz[a].append(b)
        viz[b].append(a)
    alvo = set(faces.tolist())
    for _ in range(6):
        falta = [f for f in alvo if np.isnan(esp[f])]
        if not falta:
            break
        for f in falta:
            vs = [esp[g] for g in viz[f] if not np.isnan(esp[g])]
            if vs:
                esp[f] = float(np.mean(vs))
    # Mediana na vizinhança: um raio que escapa por um furo não vira uma ilha fina.
    suave = esp.copy()
    for f in faces:
        vs = [esp[g] for g in viz[f] if not np.isnan(esp[g])] + ([esp[f]] if not np.isnan(esp[f]) else [])
        if vs:
            suave[f] = float(np.median(vs))
    return suave


def afinar_raiz(m: trimesh.Trimesh, rot_f: np.ndarray, k_raiz: int, presas: list[int], fracao: float = 0.4) -> np.ndarray:
    """Trechos finos marcados como corpo e encostados numa peça presa passam para essa peça.

    A projeção das fotos marca só o que aparece: a parte de dentro do braço do Patrick e o toquinho na base das
    penas do Red ficam como corpo. São finos perto do corpo (espessura < `fracao` da mediana do corpo) e encostam
    na peça certa; a ponta fina de uma cabeça não encosta em nenhuma peça e fica no corpo."""
    faces_raiz = np.nonzero(rot_f == k_raiz)[0]
    if not len(faces_raiz) or not presas:
        return rot_f
    esp = espessura(m, faces_raiz)
    limite = fracao * float(np.nanmedian(esp[faces_raiz]))
    finas = faces_raiz[np.nan_to_num(esp[faces_raiz], nan=np.inf) < limite]
    if not len(finas):
        return rot_f
    s = set(finas.tolist())
    arestas = [(a, b) for a, b in m.face_adjacency if a in s and b in s]
    rot = rot_f.copy()
    for comp in trimesh.graph.connected_components(arestas, nodes=finas, min_len=1):
        cs = set(comp.tolist())
        toques = Counter(int(rot_f[b]) for a, b in m.face_adjacency if a in cs and b not in cs)
        toques.update(int(rot_f[a]) for a, b in m.face_adjacency if b in cs and a not in cs)
        candidatos = [(n, k) for k, n in toques.items() if k in presas]
        if candidatos:
            rot[comp] = max(candidatos)[1]
    return rot


def limpar_presas(m: trimesh.Trimesh, rot_f: np.ndarray, k_raiz: int, presas: list[int]) -> np.ndarray:
    """Trechos grossos marcados como peça presa voltam para o corpo.

    O contrário de `afinar_raiz`: a foto de lado vê o braço do Patrick de perfil, e a máscara dele cobre a lateral
    do corpo atrás; o voto marca essa lateral como braço e a peça vira um leque enorme. A peça presa de verdade é
    fina (o raio para dentro atravessa só o braço, ~2,5 cm); a lateral do corpo é grossa (o raio atravessa o corpo,
    ~10 cm). Volta para o corpo a face mais grossa que 2,5× a espessura típica da peça (quartil de baixo) e que
    0,6× a mediana do corpo. Peça que é saliência do corpo (olho do Pou) tem espessura parecida em toda parte e
    não perde nada."""
    if not presas:
        return rot_f
    todas = np.arange(len(m.faces))
    esp = espessura(m, todas)
    corpo = float(np.nanmedian(esp[rot_f == k_raiz]))
    rot = rot_f.copy()
    for k in presas:
        sel = np.nonzero(rot_f == k)[0]
        if len(sel) < 20:
            continue
        tipica = float(np.nanpercentile(esp[sel], 25))
        limite = max(2.5 * tipica, 0.6 * corpo)
        grossas = sel[np.nan_to_num(esp[sel], nan=0.0) > limite]
        if not len(grossas):
            continue
        # Só os trechos grossos que encostam no corpo: uma ilha grossa no meio do braço (raio que escapou por uma
        # fresta) fica no braço; tirá-la abriria um furo na peça.
        g = set(grossas.tolist())
        arestas = [(a, b) for a, b in m.face_adjacency if a in g and b in g]
        for comp in trimesh.graph.connected_components(arestas, nodes=grossas, min_len=1):
            cs = set(comp.tolist())
            if any((a in cs and rot_f[b] == k_raiz) or (b in cs and rot_f[a] == k_raiz) for a, b in m.face_adjacency):
                rot[comp] = k_raiz
    return rot


def absorver_ilhas(m: trimesh.Trimesh, rot_f: np.ndarray, k_raiz: int, fracao: float = 0.02) -> np.ndarray:
    """Ilhas pequenas de corpo (menos de `fracao` da área do corpo) cercadas por outra peça passam para ela.

    São ruído do voto (uma face do braço que uma foto marcou como corpo); deixadas como corpo, viram furos na peça,
    e a tampa desses furos confunde a medida (a carreira "passa pela tampa" e a peça fecha cedo)."""
    sel = np.nonzero(rot_f == k_raiz)[0]
    if not len(sel):
        return rot_f
    s = set(sel.tolist())
    arestas = [(a, b) for a, b in m.face_adjacency if a in s and b in s]
    comps = sorted(trimesh.graph.connected_components(arestas, nodes=sel, min_len=1), key=len, reverse=True)
    area_raiz = m.area_faces[sel].sum()
    rot = rot_f.copy()
    for comp in comps[1:]:
        if m.area_faces[comp].sum() >= fracao * area_raiz:
            continue
        cs = set(comp.tolist())
        toques = Counter(int(rot_f[b]) for a, b in m.face_adjacency if a in cs and b not in cs)
        toques.update(int(rot_f[a]) for a, b in m.face_adjacency if b in cs and a not in cs)
        if toques:
            rot[comp] = toques.most_common(1)[0][0]
    return rot


def pedacos_do_corte(m: trimesh.Trimesh, y: float) -> list[float]:
    """Perímetro de cada pedaço fechado do corte horizontal da malha na altura y (maior primeiro)."""
    seg = trimesh.intersections.mesh_plane(m, [0, 1, 0], [0, y, 0])
    if not len(seg):
        return []
    chaves = np.round(seg.reshape(-1, 3), 5)
    _, idx = np.unique(chaves, axis=0, return_inverse=True)
    idx = idx.reshape(-1, 2)
    pai = list(range(int(idx.max()) + 1))

    def raiz(a: int) -> int:
        while pai[a] != a:
            pai[a] = pai[pai[a]]
            a = pai[a]
        return a
    for a, b in idx:
        pai[raiz(int(a))] = raiz(int(b))
    comp = np.linalg.norm(seg[:, 0] - seg[:, 1], axis=1)
    soma = Counter()
    for (a, _), c in zip(idx, comp):
        soma[raiz(int(a))] += float(c)
    return sorted(soma.values(), reverse=True)


def separar_pernas(m: trimesh.Trimesh, rot_f: np.ndarray, k_raiz: int, presas: list[int]) -> np.ndarray:
    """Abaixo da altura em que o boneco vira um pedaço só, as faces de corpo passam para a peça presa mais perto.

    O short do Patrick esconde o alto das pernas nas fotos, e o rótulo de perna cobre só o pé (0,8 cm de 1,7): o
    corpo começava dentro das pernas, com base em tigela, e as pernas saíam curtas e escondidas. O corte horizontal
    mostra onde o corpo começa de verdade: até ali há dois pedaços parecidos (as pernas). Boneco sem pernas (Pou,
    Red) é um pedaço só desde a base, e nada muda."""
    if not presas:
        return rot_f
    y0, y1 = float(m.vertices[:, 1].min()), float(m.vertices[:, 1].max())
    corte = None
    for y in np.arange(y0 + 0.05, y0 + 0.3 * (y1 - y0), 0.1):
        p = pedacos_do_corte(m, y)
        if len(p) >= 2 and p[1] > 0.3 * p[0]:
            corte = y
        elif p:
            break
    if corte is None:
        return rot_f
    c = m.triangles_center
    baixo = np.nonzero((rot_f == k_raiz) & (c[:, 1] < corte + 0.05))[0]
    alvo = np.nonzero(np.isin(rot_f, presas) & (c[:, 1] < corte + 0.5))[0]
    if not len(baixo) or not len(alvo):
        return rot_f
    rot = rot_f.copy()
    from scipy.spatial import cKDTree
    _, j = cKDTree(c[alvo]).query(c[baixo])
    rot[baixo] = rot_f[alvo[j]]
    return rot


def vizinhos(m: trimesh.Trimesh) -> list[list[int]]:
    viz = [[] for _ in range(len(m.vertices))]
    for a, b in m.edges_unique:
        viz[a].append(b)
        viz[b].append(a)
    return viz


def main() -> None:
    boneco = sys.argv[1]
    arq = PASTA / f"{boneco}.glb"
    r = avaliar(arq, boneco)
    m = carregar(arq)
    rotulos = json.loads((PASTA / f"{boneco}.rotulos.json").read_text(encoding="utf8"))
    partes = rotulos["partes"]
    raiz = next((p["id"] for p in partes if not p.get("presaEm")), partes[0]["id"])
    analise = json.loads((RAIZ / "resultados" / "visao" / f"{boneco}.partes.json").read_text(encoding="utf8"))
    altura_cm = float(analise["alturaTotalCm"])

    soma: list[Counter] = [Counter() for _ in range(len(m.vertices))]
    for foto in rotulos["fotos"]:
        vista = r["mapa"].get(foto["vista"])
        if not vista:
            continue
        for vi, pid, peso in votar(m, r["giro"], vista, foto, tamanho_foto(boneco, foto["indice"])):
            soma[vi][pid] += peso
    rot = [c.most_common(1)[0][0] if c else None for c in soma]
    viz = vizinhos(m)
    # Herda do vizinho (em ondas) o rótulo de quem nenhuma foto viu.
    fila = deque(i for i, x in enumerate(rot) if x is not None)
    while fila:
        i = fila.popleft()
        for j in viz[i]:
            if rot[j] is None:
                rot[j] = rot[i]
                fila.append(j)
    rot = [x or raiz for x in rot]
    # Suavização: maioria entre o vértice e os vizinhos, 3 passadas.
    for _ in range(3):
        novo = list(rot)
        for i, vs in enumerate(viz):
            c = Counter(rot[j] for j in vs)
            c[rot[i]] += 1
            novo[i] = c.most_common(1)[0][0]
        rot = novo

    ids = [p["id"] for p in partes]
    rot_v = np.array([ids.index(x) for x in rot])
    # Rótulo da face: maioria dos 3 vértices (empate: o primeiro).
    rf = []
    for f in m.faces:
        c = Counter(rot_v[f])
        rf.append(c.most_common(1)[0][0])
    rot_f = np.array(rf)
    k_raiz = ids.index(raiz)
    construcao = {p["id"]: p.get("construcao", "volta") for p in partes}
    presas = [k for k, x in enumerate(ids) if x != raiz and construcao.get(x) != "aplique"]
    rot_f = afinar_raiz(m, rot_f, k_raiz, presas)
    rot_f = limpar_presas(m, rot_f, k_raiz, presas)
    rot_f = separar_pernas(m, rot_f, k_raiz, presas)
    rot_f = absorver_ilhas(m, rot_f, k_raiz)
    # Instâncias: partes conectadas de cada peça; pedaços pequenos (< 15% da maior) voltam para a peça principal.
    inst = np.zeros(len(m.faces), dtype=int)
    adj = m.face_adjacency
    for k, pid in enumerate(ids):
        sel = np.nonzero(rot_f == k)[0]
        if not len(sel):
            continue
        s = set(sel.tolist())
        arestas = [(a, b) for a, b in adj if a in s and b in s]
        comp = trimesh.graph.connected_components(arestas, nodes=sel, min_len=1)
        comp = sorted(comp, key=len, reverse=True)
        quant = next((p.get("quantidade", 1) for p in partes if p["id"] == pid), 1)
        # Cópias que se encostam (os dois olhos do Pou) formam um pedaço só: divide o maior em k grupos.
        grandes = [c for c in comp if len(c) >= 0.15 * len(comp[0])]
        if pid != raiz and len(grandes) < quant:
            falta = quant - len(grandes) + 1
            comp = sorted(dividir(m.triangles_center[np.asarray(comp[0])], np.asarray(comp[0]), falta) + comp[1:], key=len, reverse=True)
        for n, c in enumerate(comp):
            if pid == raiz or construcao.get(pid) == "aplique":
                # A peça principal é uma só, mesmo que a projeção a deixe em pedaços; o aplique também (a barriga
                # do Red fica em duas manchas porque o bico esconde o meio dela).
                inst[c] = 0
            elif n >= quant or len(c) < 0.15 * len(comp[0]):
                rot_f[c] = k_raiz
            else:
                inst[c] = n

    # Os pedaços pequenos que voltaram para a peça principal viram ilhas soltas dela (no Mordecai, a cabeça tinha
    # manchas nos pés e a receita da cabeça ia até o chão): passam para a peça em volta, na cópia do vizinho.
    novo = absorver_ilhas(m, rot_f, k_raiz)
    mudou = np.nonzero(novo != rot_f)[0]
    if len(mudou):
        viz_f = [[] for _ in range(len(m.faces))]
        for a, b in m.face_adjacency:
            viz_f[a].append(b)
            viz_f[b].append(a)
        ms = set(mudou.tolist())
        for f in mudou:
            iguais = [inst[g] for g in viz_f[f] if novo[g] == novo[f] and g not in ms]
            inst[f] = Counter(iguais).most_common(1)[0][0] if iguais else 0
        rot_f = novo

    # Em cm, de frente (+z), com o centro da base da peça principal na origem.
    v = m.vertices @ rot_y(r["giro"]).T
    esc = altura_cm / (v[:, 1].max() - v[:, 1].min())
    v = v * esc
    vr = v[np.unique(m.faces[rot_f == k_raiz])]
    v = v - np.array([vr[:, 0].mean(), v[:, 1].min(), vr[:, 2].mean()])
    np.savez(PASTA / f"{boneco}.pecas.npz", vertices=v, faces=m.faces, rotulo=rot_f, instancia=inst,
             ids=np.array(ids), giro=r["giro"], escala=esc, mapa=json.dumps(r["mapa"]))
    cores = np.array([CORES[(k + 3 * i) % len(CORES)] + (255,) for k, i in zip(rot_f, inst)], dtype=np.uint8)
    trimesh.Trimesh(vertices=v, faces=m.faces, face_colors=cores, process=False).export(PASTA / f"{boneco}.pecas.glb")
    resumo = Counter(f"{ids[k]}#{i}" for k, i in zip(rot_f, inst))
    print(json.dumps({"boneco": boneco, "escala_cm": round(esc, 3), "faces": dict(resumo)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
