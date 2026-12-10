// Piloto: transforma os contornos da segmentação numa análise de partes, medindo tudo pelo código.
// - Escala: a altura do contorno do boneco na foto de frente = altura total pedida (cada foto tem a sua escala).
// - Peça principal: perfil (larguras de baixo para cima) da foto de frente; a profundidade vem da foto de lado,
//   e o diâmetro usado é o da circunferência equivalente (crochê é redondo: o que muda é quantos pontos dá a volta).
// - Outras peças: eixo principal do contorno, larguras ao longo dele, ponto de encaixe na peça de destino,
//   altura e ângulo nela, direção da ponta solta.
// A cor, as faixas e os detalhes continuam vindo da leitura atual (mesmos ids).

import type { AnalisePartes, Detalhe, Direcao, Parte, Recorte } from '../tipos.ts';
import { type Mascara, type Ponto, caixaDe, contornoExterno, eixoPrincipal, fatiar, mascaraVazia, pontosDa, preencherPoligono, simplificar } from './mascara.ts';
import type { ContornoParte, FotoSegmentada, Segmentacao } from './segmentacao.ts';
import { caixaDoBoneco, regiao } from './particao.ts';

const N = 8; // medidas por silhueta (peça fechada: 8 + as 2 pontas = 10, o máximo do perfil)
const PASSO = 4;
const r1 = (x: number): number => Math.round(x * 10) / 10;

const mascaraDe = (pts: readonly Ponto[]): Mascara => preencherPoligono(mascaraVazia(PASSO), pts);

/** cm por unidade (0–1000) em cada foto, pela altura do contorno do boneco nas vistas em pé. */
function escalas(seg: Segmentacao, alturaCm: number): Map<number, number> {
  const m = new Map<number, number>();
  for (const f of seg.fotos) {
    if (f.vista === 'cima' || f.vista === 'outra' || (f.boneco.length < 3 && !f.mascara)) continue;
    const c = caixaDoBoneco(f);
    if (c.y1 > c.y0) m.set(f.indice, alturaCm / (c.y1 - c.y0));
  }
  return m;
}

const fotoDa = (seg: Segmentacao, ...vistas: FotoSegmentada['vista'][]): FotoSegmentada | undefined =>
  vistas.map((v) => seg.fotos.find((f) => f.vista === v)).find(Boolean);

/** Fecha a ponta (0) quando a largura nela é pequena: a peça termina arredondada ali. */
const pontas = (ds: number[], fecharInicio: boolean, fecharFim: boolean): number[] => {
  const max = Math.max(...ds);
  const out = ds.map(r1);
  if (fecharInicio && ds[0]! < max * 0.45) out[0] = 0;
  if (fecharFim && ds.at(-1)! < max * 0.45) out[out.length - 1] = 0;
  return out;
};

/** Larguras horizontais de baixo para cima (eixo vertical da foto). */
function perfilVertical(pontos: Ponto[], n: number): { larguras: number[]; altura: number } {
  const eixo = { centro: pontos.reduce<Ponto>((s, p) => [s[0] + p[0] / pontos.length, s[1] + p[1] / pontos.length], [0, 0]), dir: [0, -1] as Ponto, perp: [1, 0] as Ponto };
  const f = fatiar(pontos, eixo, n, PASSO);
  return { larguras: f.larguras, altura: f.fim - f.inicio };
}

interface Geometria {
  f: FotoSegmentada;
  k: number;
  pontos: Ponto[];
  area: number;
  destPts: Ponto[];
  destCaixa: { x0: number; y0: number; x1: number; y1: number };
  encaixe: Ponto;
  livre: Ponto;
  /** Larguras (unidades da foto) do encaixe até a ponta solta. */
  doEncaixe: number[];
  comprimento: number;
  /** Fração da peça que fica fora do contorno da peça de destino nesta foto. */
  foraDoDestino: number;
}

function contarDentro(pts: readonly Ponto[], m: Mascara): number {
  let n = 0;
  for (const [x, y] of pts) if (m.px[Math.floor(y / m.passo) * m.largura + Math.floor(x / m.passo)]) n++;
  return n;
}

/** Eixo da peça numa foto; a ponta de encaixe é a que fica mais perto do centro da peça de destino. */
function geometria(f: FotoSegmentada, c: ContornoParte, dest: ContornoParte | undefined, k: number, raizId: string): Geometria {
  const doPoligono = pontosDa(mascaraDe(c.pontos));
  const daRegiao = regiao(f, c);
  // Peça toda escondida (sem pixel próprio): fica o contorno da IA.
  const pontos = daRegiao.length >= 4 ? daRegiao : doPoligono;
  const destPts = dest ? regiao(f, dest, dest.id === raizId) : [];
  const destCaixa = destPts.length ? caixaDe(destPts) : caixaDoBoneco(f);
  const destCentro: Ponto = [(destCaixa.x0 + destCaixa.x1) / 2, (destCaixa.y0 + destCaixa.y1) / 2];
  // Eixo: a direção em que a peça sai do destino (do centro dele para o centro da peça). Sem destino, o eixo mais
  // comprido. O eixo mais comprido engana em peça larga e curta (o bico do Red, de lado, é mais alto que comprido).
  const pca = eixoPrincipal(pontos);
  const rx = pca.centro[0] - destCentro[0], ry = pca.centro[1] - destCentro[1];
  const rn = Math.hypot(rx, ry);
  const eixo = destPts.length && rn > PASSO ? { centro: pca.centro, dir: [rx / rn, ry / rn] as Ponto, perp: [-ry / rn, rx / rn] as Ponto } : pca;
  const fat = fatiar(pontos, eixo, N, PASSO);
  const ponta = (t: number): Ponto => [eixo.centro[0] + eixo.dir[0] * t, eixo.centro[1] + eixo.dir[1] * t];
  const dist = (p: Ponto): number => Math.hypot(p[0] - destCentro[0], p[1] - destCentro[1]);
  const noInicio = dist(ponta(fat.inicio)) <= dist(ponta(fat.fim));
  return {
    f, k, pontos, destPts, destCaixa,
    area: pontos.length * k * k * (c.inteira ? 1 : 0.6),
    encaixe: ponta(noInicio ? fat.inicio : fat.fim),
    livre: ponta(noInicio ? fat.fim : fat.inicio),
    doEncaixe: noInicio ? fat.larguras : [...fat.larguras].reverse(),
    comprimento: (fat.fim - fat.inicio) * k,
    foraDoDestino: dest ? 1 - contarDentro(pontos, mascaraDe(dest.pontos)) / Math.max(1, pontos.length) : 1,
  };
}

/** Posição de um ponto da foto na peça de destino: altura relativa e ângulo (frente: asin; costas: 180 + asin). */
function posicaoNa(g: Geometria, p: Ponto): { alturaRel: number; anguloGraus: number } {
  const { destCaixa, destPts } = g;
  const alturaRel = Math.min(1, Math.max(0, (destCaixa.y1 - p[1]) / Math.max(1, destCaixa.y1 - destCaixa.y0)));
  const linha = destPts.filter((q) => Math.abs(q[1] - p[1]) <= PASSO * 2);
  const cx = linha.length ? linha.reduce((s, q) => s + q[0], 0) / linha.length : (destCaixa.x0 + destCaixa.x1) / 2;
  const meia = linha.length ? (Math.max(...linha.map((q) => q[0])) - Math.min(...linha.map((q) => q[0]))) / 2 : (destCaixa.x1 - destCaixa.x0) / 2;
  let u = Math.min(1, Math.max(-1, (p[0] - cx) / Math.max(1, meia)));
  // Peça ao lado do destino (o centro dela fora do destino, na linha dele): presa na lateral. O encaixe medido cai
  // para dentro quando o recorte da peça invade um pouco o corpo.
  if (g.pontos?.length) { // detalhes chamam sem pontos
    const c: Ponto = [g.pontos.reduce((s, q) => s + q[0], 0) / g.pontos.length, g.pontos.reduce((s, q) => s + q[1], 0) / g.pontos.length];
    const lc = destPts.filter((q) => Math.abs(q[1] - c[1]) <= PASSO * 2).map((q) => q[0]);
    if (lc.length && (c[0] < Math.min(...lc) || c[0] > Math.max(...lc)) && Math.abs(u) > 0.3) u = Math.sign(u);
  }
  const a = (Math.asin(u) * 180) / Math.PI;
  const v = g.f.vista;
  const ang = v === 'costas' ? 180 + a : v === 'frente' ? a : v === 'lado-direito' ? 90 : 270;
  return { alturaRel: Math.round(alturaRel * 100) / 100, anguloGraus: Math.round(((ang % 360) + 360) % 360) };
}

/**
 * Contorno de uma peça achatada no plano dela (cm): x de lado a lado, y do encaixe (0) até a ponta solta.
 * Também conta as pontas: faixas perto da ponta solta em que a peça aparece em 2 ou mais pedaços separados.
 */
function recorteDe(g: Geometria): Recorte | undefined {
  if (g.pontos.length < 6) return undefined;
  // Eixo: do centro da peça de destino para o centro da peça (a direção em que ela sai do corpo). O eixo mais
  // comprido da peça engana quando ela tem pontas lado a lado (o topete de 2 penas é mais largo que alto).
  const cx = g.pontos.reduce((s, p) => s + p[0], 0) / g.pontos.length, cy = g.pontos.reduce((s, p) => s + p[1], 0) / g.pontos.length;
  const dx0 = cx - (g.destCaixa.x0 + g.destCaixa.x1) / 2, dy0 = cy - (g.destCaixa.y0 + g.destCaixa.y1) / 2;
  const n = Math.hypot(dx0, dy0);
  if (n < PASSO) return undefined;
  const u: Ponto = [dx0 / n, dy0 / n], v: Ponto = [-u[1], u[0]];
  // Encaixe: o ponto da peça mais para trás nesse eixo, na linha do centro.
  const tMin = Math.min(...g.pontos.map((p) => (p[0] - cx) * u[0] + (p[1] - cy) * u[1]));
  const ex = cx + u[0] * tMin, ey = cy + u[1] * tMin;
  const local = ([x, y]: Ponto): Ponto => [((x - ex) * v[0] + (y - ey) * v[1]) * g.k, Math.max(0, ((x - ex) * u[0] + (y - ey) * u[1]) * g.k)];
  const contorno = simplificar(contornoExterno(g.pontos, PASSO), PASSO * 0.9).map(local);
  if (contorno.length < 3) return undefined;
  // Pontas: em cada faixa ao longo do eixo, quantos pedaços separados (vão maior que 1,5 célula).
  const comp = Math.max(...contorno.map((p) => p[1]));
  const FAIXAS = 16;
  const pedacos: number[] = [];
  const pl = g.pontos.map(local);
  for (let k = 0; k < FAIXAS; k++) {
    const y0 = (comp * k) / FAIXAS, y1 = (comp * (k + 1)) / FAIXAS;
    const xs = pl.filter((p) => p[1] >= y0 && p[1] < y1).map((p) => p[0]).sort((a, b) => a - b);
    let c = xs.length ? 1 : 0;
    for (let i = 1; i < xs.length; i++) if (xs[i]! - xs[i - 1]! > PASSO * 1.5 * g.k) c++;
    pedacos.push(c);
  }
  // Bloco contínuo de faixas com 2+ pedaços que vai até a ponta solta (ignora a última faixa, às vezes vazia).
  let inicio = FAIXAS;
  for (let k = FAIXAS - 1; k >= 0; k--) {
    if (pedacos[k]! >= 2) inicio = k;
    else if (k < FAIXAS - 2) break;
  }
  const blocoPontas = pedacos.slice(inicio).filter((c) => c >= 2);
  const pontas = blocoPontas.length >= FAIXAS * 0.25 ? Math.round(blocoPontas.reduce((s, c) => s + c, 0) / blocoPontas.length) : 1;
  return {
    pontos: contorno.flatMap(([x, y]) => [r1(x), r1(y)]),
    ...(pontas > 1 ? { pontas, divideEm: Math.round((inicio / FAIXAS) * 100) / 100 } : {}),
  };
}

/**
 * Detalhe (olho, sobrancelha, boca) medido no contorno que a IA desenhou: tamanho e largura pelos eixos do contorno,
 * giro pelo eixo maior, altura e ângulo pelo centro dele na peça onde está. Forma, material, cor e camadas ficam os da
 * leitura. A cópia 0 (à direita de quem olha) dá a posição; o par espelha.
 */
function medirDetalhe(
  d: Detalhe, fotos: (FotoSegmentada | undefined)[], esc: Map<number, number>,
  contorno: (f: FotoSegmentada | undefined, id: string) => ContornoParte | undefined, raizId: string,
): { detalhe: Detalhe; nota: string } | undefined {
  for (const f of fotos) {
    if (!f || !esc.has(f.indice)) continue;
    const c = (f.detalhes ?? []).filter((x) => x.id === d.id).sort((a, b) => a.copia - b.copia)[0];
    if (!c) continue;
    const k = esc.get(f.indice)!;
    const pontos = pontosDa(mascaraDe(c.pontos));
    if (pontos.length < 2) continue;
    const e = eixoPrincipal(pontos);
    const t = pontos.map(([x, y]) => (x - e.centro[0]) * e.dir[0] + (y - e.centro[1]) * e.dir[1]);
    const s = pontos.map(([x, y]) => (x - e.centro[0]) * e.perp[0] + (y - e.centro[1]) * e.perp[1]);
    const maior = (Math.max(...t) - Math.min(...t) + PASSO) * k, menor = (Math.max(...s) - Math.min(...s) + PASSO) * k;
    // Giro visto de frente, anti-horário a partir da horizontal, entre −90° e 90°.
    let giro = (Math.atan2(-e.dir[1], e.dir[0]) * 180) / Math.PI;
    if (giro > 90) giro -= 180;
    if (giro <= -90) giro += 180;
    const destC = d.posicao.presaEm ? contorno(f, d.posicao.presaEm) : undefined;
    const destPts = destC ? regiao(f, destC, destC.id === raizId) : [];
    const g = { f, destPts, destCaixa: destPts.length ? caixaDe(destPts) : caixaDoBoneco(f) } as Geometria;
    const pos = posicaoNa(g, e.centro);
    const circulo = !d.forma || d.forma === 'circulo';
    const tamanhoCm = r1(Math.max(0.3, circulo ? (maior + menor) / 2 : maior));
    const detalhe: Detalhe = {
      ...d, tamanhoCm,
      ...(circulo ? {} : { larguraCm: r1(Math.max(0.1, menor)), rotacaoGraus: Math.round(giro) }),
      posicao: { ...d.posicao, ...pos },
    };
    return {
      detalhe,
      nota: `${d.id} (detalhe): ${tamanhoCm} cm${circulo ? '' : ` × ${r1(menor)} cm, giro ${Math.round(giro)}°`}, na foto ${f.indice} (${f.vista}): altura ${Math.round(pos.alturaRel * 100)}%, ${pos.anguloGraus}°.`,
    };
  }
  return undefined;
}

export interface Medicao {
  analise: AnalisePartes;
  /** Uma linha por parte: de onde veio cada número (para o relatório). */
  notas: string[];
}

export function medirAnalise(seg: Segmentacao, base: AnalisePartes): Medicao {
  const alturaCm = base.alturaTotalCm;
  const esc = escalas(seg, alturaCm);
  const notas: string[] = [];
  const frente = fotoDa(seg, 'frente');
  const lado = fotoDa(seg, 'lado-direito', 'lado-esquerdo');
  const costas = fotoDa(seg, 'costas');
  if (!frente || !esc.has(frente.indice)) throw new Error('A segmentação não tem foto de frente com o contorno do boneco.');

  const porId = new Map(base.partes.map((p) => [p.id, p]));
  const infoSeg = new Map(seg.partes.map((p) => [p.id, p]));
  const raiz = base.partes.find((p) => p.posicao.presaEm === null) ?? base.partes[0]!;
  const partes: Parte[] = [];

  // Contorno de uma parte numa foto (cópia 0 de preferência).
  const contorno = (f: FotoSegmentada | undefined, id: string): ContornoParte | undefined =>
    f?.partes.filter((c) => c.id === id).sort((a, b) => a.copia - b.copia)[0];

  // --- peça principal -------------------------------------------------------------------------
  const cRaizF = contorno(frente, raiz.id);
  if (cRaizF) {
    const kf = esc.get(frente.indice)!;
    const pf = perfilVertical(regiao(frente, cRaizF, true), N);
    const cRaizL = contorno(lado, raiz.id);
    const pl = cRaizL && lado && esc.has(lado.indice) ? perfilVertical(regiao(lado, cRaizL, true), N) : undefined;
    const kl = lado ? esc.get(lado.indice) ?? kf : kf;
    const diam = pf.larguras.map((w, i) => {
      const larg = w * kf;
      const prof = pl ? pl.larguras[i]! * kl : larg;
      return Math.sqrt((larg * larg + prof * prof) / 2);
    });
    // Base plana (o boneco se apoia nela); topo fechado: a última faixa medida ainda tem largura, mas a peça termina
    // arredondada ali (sem isto o topo sai reto, como um balde).
    const perfil = [...diam.map(r1), 0];
    partes.push({
      ...(raiz as Parte), tipo: 'primitiva', forma: 'perfil', aberto: false,
      dimensoesCm: { altura: r1(pf.altura * kf), perfil },
      confianca: 1,
    } as Parte);
    delete (partes.at(-1) as { descricao?: string }).descricao;
    delete (partes.at(-1) as { formaMaisProxima?: string }).formaMaisProxima;
    delete (partes.at(-1) as { conferencia?: unknown }).conferencia;
    notas.push(`${raiz.id}: perfil da foto ${frente.indice} (frente)${pl ? ` com profundidade da foto ${lado!.indice}` : ''}: ${perfil.join(' / ')} cm, altura ${r1(pf.altura * kf)} cm.`);
  } else {
    partes.push(raiz);
    notas.push(`${raiz.id}: sem contorno de frente; mantida a leitura atual.`);
  }

  // --- demais peças ------------------------------------------------------------------------------
  const ids = [...new Set([...base.partes.map((p) => p.id), ...seg.partes.map((p) => p.id)])].filter((id) => id !== raiz.id);
  for (const id of ids) {
    const antiga = porId.get(id);
    const info = infoSeg.get(id);
    if (!info && antiga) { partes.push(antiga); notas.push(`${id}: a segmentação não achou; mantida a leitura atual.`); continue; }
    if (!info) continue;
    const destinoId = info.presaEm && (porId.has(info.presaEm) || infoSeg.has(info.presaEm)) ? info.presaEm : raiz.id;

    const base0 = antiga ?? ({ id, nome: info.nome, tipo: 'primitiva', forma: 'esfera', cor: 'branco', quantidade: 1, dimensoesCm: { diametro: 1 }, posicao: { presaEm: destinoId, local: '' }, confianca: 1 } as Parte);
    const comum = { id, nome: base0.nome, cor: base0.cor, ...(base0.faixas ? { faixas: base0.faixas } : {}), quantidade: info.quantidade, confianca: 1 };

    // A peça em cada vista útil: frente/costas (largura e ângulo em volta) e lado (o quanto ela se projeta).
    const vistas = [frente, costas, lado].filter((f): f is FotoSegmentada => !!f && esc.has(f.indice))
      .map((f) => ({ f, c: contorno(f, id) }))
      .filter((x): x is { f: FotoSegmentada; c: ContornoParte } => !!x.c)
      .map((x) => geometria(x.f, x.c, contorno(x.f, destinoId), esc.get(x.f.indice)!, raiz.id));
    if (!vistas.length) { if (antiga) { partes.push(antiga); notas.push(`${id}: sem contorno utilizável; mantida a leitura atual.`); } continue; }
    const ehLado = (g: Geometria): boolean => g.f.vista === 'lado-direito' || g.f.vista === 'lado-esquerdo';
    const fb = vistas.filter((g) => !ehLado(g)).sort((a, b) => b.area - a.area)[0];
    const sd = vistas.find(ehLado);

    if (info.construcao === 'aplique') {
      const g = fb ?? sd!;
      const c = caixaDe(g.pontos);
      const w = (c.x1 - c.x0) * g.k, h = (c.y1 - c.y0) * g.k;
      const centro: Ponto = [(c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2];
      partes.push({
        ...comum, tipo: 'primitiva', forma: 'oval', aberto: true,
        dimensoesCm: { comprimento: r1(Math.max(w, h)), largura: r1(Math.min(w, h)), altura: 0.5 },
        posicao: { presaEm: destinoId, local: base0.posicao.local, ...posicaoNa(g, centro) },
      } as Parte);
      notas.push(`${id}: aplique ${r1(Math.max(w, h))} × ${r1(Math.min(w, h))} cm, medido na foto ${g.f.indice} (${g.f.vista}).`);
      continue;
    }

    // Comprimento e direção: na foto de lado quando a peça se projeta para fora do corpo nela (bico, rabo, topete:
    // de frente ou de costas eles apontam para a câmera e a perspectiva engana); senão, na vista mais comprida.
    // A vista em que a peça mais fica para fora do destino é a que a mostra de perfil (bico e rabo de lado, braço
    // aberto de frente); empate (diferença < 10%), a mais comprida.
    const g = [...vistas].sort((a, b) => (Math.abs(b.foraDoDestino - a.foraDoDestino) >= 0.1 ? b.foraDoDestino - a.foraDoDestino : b.comprimento - a.comprimento))[0]!;
    const outra = (ehLado(g) ? fb : sd) ?? undefined;
    const dx = g.livre[0] - g.encaixe[0], dy = g.livre[1] - g.encaixe[1];
    // Peça vista de frente que não aparece de costas (ou vice-versa) fica na frente (atrás) do boneco.
    const naFrente = vistas.some((v) => v.f.vista === 'frente') && (!vistas.some((v) => v.f.vista === 'costas') ||
      (vistas.find((v) => v.f.vista === 'frente')!.area >= vistas.find((v) => v.f.vista === 'costas')!.area));
    // Inclinação da ponta na foto (y da imagem cresce para baixo): 0 = horizontal, −90 = para baixo.
    const elev = Math.round((Math.atan2(-dy, Math.abs(dx)) * 180) / Math.PI);
    let direcao: Direcao;
    let elevacaoGraus: number | undefined;
    if (Math.abs(elev) > 70) direcao = dy > 0 ? 'baixo' : 'cima';
    else {
      direcao = ehLado(g) ? (naFrente ? 'frente' : 'tras') : 'fora';
      elevacaoGraus = elev;
    }

    // Altura no destino pela vista escolhida; ângulo em volta pela vista de frente/costas.
    const pos = posicaoNa(g, g.encaixe);
    if (ehLado(g) && fb) pos.anguloGraus = posicaoNa(fb, fb.encaixe).anguloGraus;

    // Largura: a vista escolhida dá a largura num sentido; a outra vista, no outro. Peça redonda usa a
    // circunferência equivalente; achatada usa a maior (é a face plana).
    const achatada = info.construcao === 'achatada';
    const wG = Math.max(...g.doEncaixe), wO = outra ? Math.max(...outra.doEncaixe) * outra.k / g.k : wG;
    const r = wO / Math.max(wG, 1e-6);
    const fator = achatada ? Math.max(1, r) : Math.sqrt((1 + r * r) / 2);
    const diam = g.doEncaixe.map((w) => w * g.k * fator);
    // Aberta quando costurada pela borda: achatada, ou base larga no encaixe (bico, braço). Senão, fechada e cheia.
    const aberta = achatada || g.doEncaixe[0]! >= wG * 0.75; // bola encostada (olho do Pou) estreita no encaixe: fechada
    // Peça aberta começa pela ponta solta (anel) e termina na abertura; fechada começa no encaixe.
    // Fechada e solta: ponta nas duas extremidades (as larguras medidas são do meio de cada trecho).
    const perfil = aberta ? pontas([...diam].reverse(), true, false) : [0, ...diam.map(r1), 0];
    // Fechada, quase tão comprida quanto larga e sem cintura: é uma bola (olho do Pou). A esfera do gerador sai redonda;
    // o perfil, com o contorno de poucos pontos da IA, saía torto.
    const maxD = Math.max(...diam);
    // Diferença média entre as larguras medidas e as de um círculo do mesmo diâmetro, nos mesmos pontos.
    const desvioCirculo = diam.reduce((s, w, k) => {
      const t = (k + 0.5) / diam.length;
      return s + Math.abs(w - maxD * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)));
    }, 0) / diam.length / maxD;
    if (!aberta && !achatada && g.comprimento / maxD > 0.8 && g.comprimento / maxD < 1.25 && desvioCirculo < 0.1) {
      const d = r1((g.comprimento + maxD) / 2);
      partes.push({
        ...comum, tipo: 'primitiva', forma: 'esfera', aberto: false,
        dimensoesCm: { diametro: d },
        posicao: { presaEm: destinoId, local: base0.posicao.local, ...pos },
      } as Parte);
      notas.push(`${id}: bola de ${d} cm (comprimento ${r1(g.comprimento)} × largura ${r1(maxD)} cm, foto ${g.f.indice}, ${g.f.vista}): altura ${Math.round(pos.alturaRel * 100)}%, ${pos.anguloGraus}°.`);
      continue;
    }
    // Peça achatada: contorno real, na vista em que ela aparece maior (a face larga).
    // Vista do recorte: a que mostra mais pontas; empate, a de maior área (a face larga).
    const candidatosRecorte = achatada ? vistas.map((v) => ({ v, r: recorteDe(v) })).filter((x): x is { v: Geometria; r: Recorte } => !!x.r)
      .sort((a, b) => (b.r.pontas ?? 1) - (a.r.pontas ?? 1) || b.v.area - a.v.area) : [];
    const face = candidatosRecorte[0]?.v;
    const recorte = candidatosRecorte[0]?.r;
    partes.push({
      ...comum, tipo: 'primitiva', forma: 'perfil', aberto: aberta, ...(achatada ? { achatada: true } : {}),
      ...(recorte ? { recorte } : {}),
      dimensoesCm: { altura: r1(Math.max(g.comprimento, 0.6)), perfil },
      posicao: { presaEm: destinoId, local: base0.posicao.local, ...pos, direcao, ...(elevacaoGraus !== undefined ? { elevacaoGraus } : {}) },
    } as Parte);
    notas.push(`${id}: ${achatada ? 'achatada, ' : ''}${aberta ? 'aberta' : 'fechada'}, perfil ${perfil.join(' / ')} cm, comprimento ${r1(g.comprimento)} cm ` +
      `(foto ${g.f.indice}, ${g.f.vista}${outra ? `; largura cruzada da foto ${outra.f.indice}` : ''}): altura ${Math.round(pos.alturaRel * 100)}%, ${pos.anguloGraus}°, aponta ${direcao}${elevacaoGraus !== undefined ? ` (${elevacaoGraus}°)` : ''}` +
      (recorte ? `; recorte de ${recorte.pontos.length / 2} pontos da foto ${face!.f.indice}${(recorte.pontas ?? 1) > 1 ? `, ${recorte.pontas} pontas a partir de ${Math.round((recorte.divideEm ?? 0) * 100)}%` : ''}` : '') + '.');
  }

  // Detalhes presos em peças que sumiram vão para a peça principal.
  const existentes = new Set(partes.map((p) => p.id));
  const detalhes = (base.detalhes ?? []).map((d0) => {
    const d = d0.posicao.presaEm && !existentes.has(d0.posicao.presaEm) ? { ...d0, posicao: { ...d0.posicao, presaEm: raiz.id } } : d0;
    const medido = medirDetalhe(d, [frente, costas, lado], esc, contorno, raiz.id);
    if (!medido) return d;
    notas.push(medido.nota);
    return medido.detalhe;
  });
  return { analise: { ...base, partes, ...(detalhes.length ? { detalhes } : {}) }, notas };
}
