// Prévia 3D (dados para o three.js).
// Cada peça vira um sólido de revolução cujo perfil sai das próprias carreiras da receita:
// raio de cada carreira = pontos ÷ (pontos/cm) ÷ 2π, e cada carreira sobe `alturaCarreiraCm` pela superfície.
// Assim a prévia mostra a forma que a receita realmente produz (inclusive as escritas pela IA).
// As cores seguem a cor de cada carreira (trocas de fio viram faixas).
// Posição: com `alturaRel` e `anguloGraus` (lidos pela visão), a peça vai para o ponto exato da superfície da
// peça de destino; sem eles, uma heurística lê o texto de `posicao.local` ("topo", "frente", "laterais").

import type { Detalhe, Direcao, FormaDetalhe, MaterialDetalhe, Parte, Posicao, Receita } from './tipos.ts';
import { coresDasCarreiras } from './cores.ts';
import { completarDetalhe } from './detalhes.ts';

export type Vec3 = [number, number, number];

export interface InstanciaPrevia {
  /** Ponto do eixo local y = 0 (anel mágico), em cm. */
  origem: Vec3;
  /** Direção do eixo local +y (unitário). */
  eixo: Vec3;
  /** Posição medida na malha 3D (alternativa "do zero"), não calculada pela descrição. */
  medida?: true;
  /** Giro desta cópia em volta do próprio eixo (vale mais que o giro da peça): peça chata medida na malha. */
  giroGraus?: number;
  /**
   * Centro de cada carreira medido na malha (carreira 1, 2, …): o anel da carreira fica nesse ponto, perpendicular
   * à espinha, com o raio da receita. Mostra a postura da peça cheia (curvada, inclinada) sem mudar as contagens.
   */
  espinha?: Vec3[];
  /** Peça plana (aplique) colada na superfície do destino: cada vértice desce até ela (ver `colarNoRelevo`). */
  relevo?: Relevo;
}

/**
 * Superfície do destino sob o plano de uma peça plana: grade `lados`×`lados` (linha a linha, x = u, y = v) de meia
 * largura `meio` em volta da origem; d = quanto a superfície está abaixo do plano, ao longo de −n (cm).
 */
export interface Relevo {
  origem: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
  meio: number;
  lados: number;
  d: number[];
}

/** Leva um ponto (mundo) da peça plana para a superfície: desce d(x, y), interpolado na grade do relevo. */
export function colarNoRelevo(p: Vec3, r: Relevo): Vec3 {
  const q: Vec3 = [p[0] - r.origem[0], p[1] - r.origem[1], p[2] - r.origem[2]];
  const x = q[0] * r.u[0] + q[1] * r.u[1] + q[2] * r.u[2];
  const y = q[0] * r.v[0] + q[1] * r.v[1] + q[2] * r.v[2];
  const L = r.lados - 1;
  const fx = Math.min(L, Math.max(0, ((x + r.meio) / (2 * r.meio)) * L));
  const fy = Math.min(L, Math.max(0, ((y + r.meio) / (2 * r.meio)) * L));
  const i = Math.min(L - 1, Math.floor(fx)), j = Math.min(L - 1, Math.floor(fy));
  const a = fx - i, b = fy - j;
  const g = (ii: number, jj: number): number => r.d[jj * r.lados + ii]!;
  const d = (1 - a) * (1 - b) * g(i, j) + a * (1 - b) * g(i + 1, j) + (1 - a) * b * g(i, j + 1) + a * b * g(i + 1, j + 1);
  return [p[0] - r.n[0] * d, p[1] - r.n[1] * d, p[2] - r.n[2] * d];
}

/** Trecho do perfil com uma cor: pontos `de` até `ate` (inclusive). */
export interface SegmentoCor {
  cor: string;
  de: number;
  ate: number;
}

export interface PecaPrevia {
  parteId: string;
  nome: string;
  cor: string;
  /** Pares [raio, y] em cm, do anel mágico até a última carreira. */
  perfil: [number, number][];
  /** Faixas de cor ao longo do perfil (uma só quando a peça tem uma cor). */
  segmentos: SegmentoCor[];
  /** Escala aplicada nos eixos locais x e z (o oval é achatado num sentido; a peça achatada, no outro). */
  escalaXZ: [number, number];
  /** Giro em volta do próprio eixo, aplicado antes de alinhar o eixo (peça achatada virada para outro lado). */
  giroGraus?: number;
  /**
   * Peça achatada com contorno medido: polígono no plano local (x de lado a lado, y ao longo do eixo, no mesmo
   * sentido do perfil), desenhado com `espessura` em z no lugar do torneado. Mesma altura e largura da receita.
   */
  recorte?: [number, number][];
  espessura?: number;
  instancias: InstanciaPrevia[];
}

export interface InstanciaDetalhe extends InstanciaPrevia {
  /** Direção "direita de quem olha" no plano da superfície (com o giro 0). */
  direita: Vec3;
  /** Giro no plano, já espelhado na segunda peça do par. */
  rotacaoGraus: number;
}

/** Olho, bordado, feltro ou botão: uma forma plana (ou meia esfera, no olho) encostada na superfície. */
export interface DetalhePrevia {
  id: string;
  nome: string;
  material: MaterialDetalhe;
  forma: FormaDetalhe;
  cor: string;
  /** Medida maior (diâmetro, comprimento) e menor (largura, espessura do traço), em cm. */
  comprimento: number;
  largura: number;
  raio: number;
  espessura: number;
  camadas: { cor: string; tamanhoRel: number; dx: number; dy: number }[];
  /** origem = ponto da superfície; eixo = direção para fora da peça. */
  instancias: InstanciaDetalhe[];
}

export interface Previa {
  pecas: PecaPrevia[];
  detalhes: DetalhePrevia[];
  /** Raio da esfera que envolve o boneco (para posicionar a câmera). */
  raioCena: number;
}

// ---------------------------------------------------------------------------
// Perfil
// ---------------------------------------------------------------------------

export function perfilDaReceita(r: Receita): [number, number][] {
  const { pontosPorCm: ppc, alturaCarreiraCm: h } = r.tensao;
  const carreiras = r.carreiras.filter((c) => c.n > 0);
  const raio = (pontos: number): number => pontos / ppc / (2 * Math.PI);
  const comecaComCorrentes = r.carreiras[0]?.n === 0;
  // O oval começa na corrente, mas os pontos dos dois lados dela fecham o centro: a base não tem furo. O ponto da
  // corrente fica no centro (mesma quantidade de pontos no perfil: a espinha medida casa carreira a carreira).
  const pts: [number, number][] = [[0, 0]];
  let y = 0;
  // A 1ª carreira em volta da corrente sai do centro, como um disco (base plana, sem ponta).
  let rAnterior = 0;
  const lista = carreiras.slice(comecaComCorrentes ? 1 : 0);
  lista.forEach((c, i) => {
    const rc = raio(c.total);
    const dr = rc - rAnterior;
    // A carreira mede h ao longo da superfície; o que não vai para o lado sobe.
    let sobe = Math.sqrt(Math.max(h * h - dr * dr, (0.15 * h) ** 2));
    // Fechamento: as últimas carreiras pequenas (≤ 12 pontos, diminuindo) são puxadas pelo fio e ficam quase planas;
    // sem isto o topo da peça fechada saía com uma ponta.
    if (!r.aberto && i >= lista.length - 3 && c.total <= 12 && dr < 0) sobe = Math.min(sobe, 0.3 * h);
    y += sobe;
    pts.push([rc, y]);
    rAnterior = rc;
  });
  if (!r.aberto) pts.push([0, y + 0.05]); // fio puxado fecha a peça
  // A peça de perfil já sai com a silhueta suave da foto: o enchimento só arredonda as quinas (1 passada).
  const final = r.aberto ? pts : encher(pts, r.forma === 'perfil' ? 1 : undefined, comecaComCorrentes ? 2 : 1);
  return final.map(([a, b]) => [Number(a.toFixed(3)), Number(b.toFixed(3))]);
}

/**
 * Simula o enchimento de uma peça fechada: os aumentos de +6 por carreira fazem discos planos
 * e as carreiras retas fazem um tubo; a fibra arredonda as quinas. Suaviza os raios
 * (mantendo as pontas) e recalcula a altura com o mesmo comprimento de carreira.
 */
function encher(pts: [number, number][], passadasFixas?: number, baseFixa = 1): [number, number][] {
  let r = pts.map(([x]) => x);
  // Peças grandes têm muitas carreiras retas (a esfera de 12 cm vira um "barril" sem enchimento):
  // o número de passadas cresce com o número de carreiras.
  const passadas = passadasFixas ?? Math.max(4, Math.round(pts.length / 2.5));
  for (let passada = 0; passada < passadas; passada++) {
    // A base e o fechamento ficam como estão: no oval, a 1ª carreira em volta da corrente é um disco plano; no topo,
    // a última carreira é puxada pelo fio e fecha plana. Suavizadas, elas subiam e viravam uma ponta.
    r = r.map((x, i) => (i < baseFixa || i >= r.length - 2 ? x : (r[i - 1]! + 2 * x + r[i + 1]!) / 4));
  }
  const saida: [number, number][] = [[r[0]!, 0]];
  for (let i = 1; i < pts.length; i++) {
    const passo = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    const dr = r[i]! - r[i - 1]!;
    // Mesmo mínimo de subida que perfilDaReceita (15%): com 30%, a base reta (carreiras crescendo para o lado)
    // virava um cone e o corpo ficava pontudo embaixo.
    let sobe = Math.sqrt(Math.max(passo * passo - dr * dr, (0.15 * passo) ** 2));
    // Fechamento como cúpula: nas últimas carreiras, diminuindo, a superfície só fica mais plana perto do topo (subida
    // por cm de raio nunca maior que na carreira anterior). Sem isto, a suavização fazia um degrau no topo da cabeça.
    const drAnterior = i >= 2 ? r[i - 1]! - r[i - 2]! : 0;
    if (i >= pts.length - 4 && dr < 0 && drAnterior < 0) {
      const inclinacao = (saida[i - 1]![1] - saida[i - 2]![1]) / -drAnterior;
      sobe = Math.min(sobe, inclinacao * -dr);
    }
    saida.push([r[i]!, saida[i - 1]![1] + sobe]);
  }
  return saida;
}

// ---------------------------------------------------------------------------
// Cores
// ---------------------------------------------------------------------------

const CORES: [string, string][] = [
  ['rosa claro', '#f5c4d3'], ['azul claro', '#9cc3ea'], ['verde claro', '#a8d5a2'], ['cinza claro', '#c7ccd2'],
  ['azul marinho', '#243b6b'], ['verde escuro', '#2f6b3a'], ['marrom claro', '#a7774a'], ['marrom escuro', '#4f2f1a'],
  ['marrom', '#7a4a2a'], ['bege', '#d9bf94'], ['creme', '#f1e6c8'], ['caramelo', '#b5752e'], ['branco', '#f4f4f2'],
  ['preto', '#2a2a2e'], ['rosa', '#ee9bb6'], ['vermelho', '#c8322f'], ['vinho', '#7b2035'], ['azul', '#3d6fc4'],
  ['verde', '#4c9a52'], ['amarelo', '#f2cf3c'], ['mostarda', '#c9a227'], ['laranja', '#e8842c'], ['cinza', '#9aa0a6'],
  ['roxo', '#7d55b0'], ['lilas', '#b9a0dc'], ['dourado', '#c9a23c'], ['salmao', '#f19c80'], ['turquesa', '#3fb8af'],
];

const semAcento = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function corParaHex(nome: string): string {
  const n = semAcento(nome);
  // A cor citada primeiro vence ("preto e branco" → preto); a ordem da tabela só desempata ("azul claro" antes de "azul").
  let melhor: { pos: number; hex: string } | undefined;
  for (const [k, hex] of CORES) {
    const pos = n.indexOf(k);
    if (pos >= 0 && (!melhor || pos < melhor.pos)) melhor = { pos, hex };
  }
  if (melhor) return melhor.hex;
  // Cor desconhecida: tom estável derivado do nome.
  let hash = 0;
  for (const ch of n) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  return `hsl(${hue}, 45%, 60%)`;
}

/**
 * Faixas de cor do perfil. O ponto i do perfil é o topo de uma carreira; a faixa entre os pontos i−1 e i
 * tem a cor dessa carreira. O primeiro ponto (anel) e o fechamento seguem a carreira vizinha.
 */
export function segmentosDaReceita(r: Receita, nPontos: number): SegmentoCor[] {
  const todas = coresDasCarreiras(r);
  const cores = r.carreiras.map((c, i) => ({ c, cor: todas[i]! })).filter((x) => x.c.n > 0).map((x) => corParaHex(x.cor));
  const comecaComCorrentes = r.carreiras[0]?.n === 0;
  // Cor de cada ponto do perfil, na mesma ordem em que perfilDaReceita os cria.
  const corDoPonto = (i: number): string => {
    const k = comecaComCorrentes ? i : i - 1;
    return cores[Math.max(0, Math.min(cores.length - 1, k))] ?? corParaHex(r.cor);
  };
  const segmentos: SegmentoCor[] = [];
  for (let i = 1; i < nPontos; i++) {
    const cor = corDoPonto(i);
    const ultimo = segmentos.at(-1);
    if (ultimo && ultimo.cor === cor) ultimo.ate = i;
    else segmentos.push({ cor, de: i - 1, ate: i });
  }
  return segmentos.length ? segmentos : [{ cor: corParaHex(r.cor), de: 0, ate: Math.max(0, nPontos - 1) }];
}

// ---------------------------------------------------------------------------
// Posicionamento
// ---------------------------------------------------------------------------

const somar = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const escalar = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const ponto = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norma = (a: Vec3): number => Math.hypot(...a);
const unit = (a: Vec3): Vec3 => {
  const n = norma(a);
  return n < 1e-9 ? [0, 1, 0] : escalar(a, 1 / n);
};

/** Direção (a partir do centro da parte de destino) lida do texto de `local`. */
export function direcaoDoLocal(local: string): { dir: Vec3; lateral: boolean } {
  const t = semAcento(local);
  let d: Vec3 = [0, 0, 0];
  const tem = (re: RegExp): boolean => re.test(t);
  if (tem(/\b(topo|cima|alto|superior|acima)\b/)) d = somar(d, [0, 1, 0]);
  if (tem(/\b(pescoco|ombros?)\b/)) d = somar(d, [0, 1, 0]); // "logo abaixo do pescoço" fica no alto da peça
  if (tem(/\bbase\b|\b(pes|chao)\b/)) d = somar(d, [0, -1.5, 0]);
  else if (tem(/\b(baixo|abaixo|embaixo|inferior)\b/)) d = somar(d, [0, -1, 0]);
  if (tem(/\b(frente|frontal|rosto|focinho)\b/)) d = somar(d, [0, 0, 1.5]);
  if (tem(/\b(tras|traseira|costas|atras)\b/)) d = somar(d, [0, 0, -1.5]);
  const lateral = tem(/\b(lado|lados|lateral|laterais|esquerd\w*|direit\w*)\b/);
  if (lateral) d = somar(d, [tem(/\besquerd/) && !tem(/\bdireit/) ? -1 : 1, 0, 0]);
  if (norma(d) < 1e-9) d = [0, 0, 1];
  return { dir: unit(d), lateral };
}

interface Medida {
  altura: number;
  raio: number;
}

/** Raio do perfil e a inclinação da superfície (dr, dy) na altura local y. */
function noPerfil(perfil: readonly [number, number][], y: number): { r: number; dr: number; dy: number } {
  for (let i = 1; i < perfil.length; i++) {
    const [r0, y0] = perfil[i - 1]!;
    const [r1, y1] = perfil[i]!;
    if (y <= y1 || i === perfil.length - 1) {
      const t = y1 > y0 ? Math.min(1, Math.max(0, (y - y0) / (y1 - y0))) : 1;
      return { r: r0 + (r1 - r0) * t, dr: r1 - r0, dy: y1 - y0 };
    }
  }
  return { r: perfil[0]?.[0] ?? 0, dr: 0, dy: 1 };
}

/** Ângulo da k-ésima peça de um grupo: em par, a segunda é espelhada (direita ↔ esquerda de quem olha). */
export function anguloDaInstancia(angulo: number, k: number, quantidade: number): number {
  if (quantidade < 2) return angulo;
  const lado = k % 2 === 0 ? 1 : -1;
  const par = Math.floor(k / 2);
  // Ângulo na linha do meio (frente ou costas) não tem espelho: abre 20° para cada lado.
  const base = Math.abs(Math.sin((angulo * Math.PI) / 180)) < 0.1 ? angulo + 20 : angulo;
  const espelhado = lado === 1 ? base : 360 - base;
  return espelhado + lado * par * 20;
}

/**
 * Ponto da superfície da peça de destino onde a peça (ou o detalhe) encosta, e a direção para fora (d).
 * Usa a posição em números quando há e quando a peça de destino está em pé; senão, o texto de `local`.
 */
function encaixe(
  pos: Posicao, k: number, quantidade: number, destino: PecaPrevia, mDestino: Medida, base: InstanciaPrevia, umPorDestino: boolean,
  raioPeca = 0,
): { superficie: Vec3; d: Vec3 } {
  const emPe = Math.abs(base.eixo[1]) > 0.9;
  if (!emPe && base.medida) return encaixeMedido(pos, k, quantidade, destino, mDestino, base);
  if (pos.alturaRel !== undefined && emPe && !umPorDestino) {
    const sobe = base.eixo[1] > 0;
    const y = (sobe ? pos.alturaRel : 1 - pos.alturaRel) * mDestino.altura;
    const { r, dr, dy } = noPerfil(destino.perfil, y);
    const a = (anguloDaInstancia(pos.anguloGraus ?? 0, k, quantidade) * Math.PI) / 180;
    // 0° = frente (+z), 90° = à direita de quem olha (+x).
    const horizontal: Vec3 = [Math.sin(a), 0, Math.cos(a)];
    const [sx, sz] = destino.escalaXZ;
    let dx = horizontal[0] * r * sx;
    // Par perto de um polo estreito (pernas sob um corpo fechado): afasta para os lados o bastante para não se sobreporem.
    if (quantidade > 1 && Math.abs(dx) < raioPeca * 1.1) dx = Math.sign(horizontal[0] || 1) * raioPeca * 1.1;
    const superficie = somar(somar(base.origem, escalar(base.eixo, y)), [dx, 0, horizontal[2] * r * sz]);
    // Normal do sólido de revolução: (dy, −dr) no plano (raio, eixo).
    const n = Math.hypot(dr, dy) || 1;
    const normal = unit(somar(escalar(horizontal, dy / n), escalar(base.eixo, -dr / n)));
    // Média com a direção do centro da peça até o ponto: perto da ponta de um cone a normal aponta para o lado,
    // mas "90% da altura" quer dizer "em cima" (o capuz do Puro Osso ia parar na frente do corpo).
    const centro = somar(base.origem, escalar(base.eixo, mDestino.altura / 2));
    const lado = unit(somar(normal, unit(somar(superficie, escalar(centro, -1)))));
    // Perto de 0% ou 100% a peça vai para o polo (base ou topo), não para o lado: peso 0 até 20/80%, 0,75 em 0/100%
    // (nunca 1, para um par de pernas na base não cair no mesmo ponto).
    const h = pos.alturaRel;
    const w = 0.75 * Math.min(1, Math.max(0, (Math.abs(h - 0.5) - 0.3) / 0.2));
    const topo = sobe ? base.eixo : escalar(base.eixo, -1);
    const polo = h >= 0.5 ? topo : escalar(topo, -1);
    const d = unit(somar(escalar(lado, 1 - w), escalar(polo, w)));
    return { superficie, d };
  }

  const { dir, lateral } = direcaoDoLocal(pos.local);
  let d: Vec3 = [...dir];
  if (umPorDestino) {
    // Ex.: uma mão em cada braço: segue a direção em que o braço aponta.
    d = unit(somar(escalar(base.eixo, -1), escalar(dir, 0.3)));
  } else if (quantidade > 1) {
    const lado = k % 2 === 0 ? 1 : -1;
    const par = Math.floor(k / 2);
    const pares = Math.ceil(quantidade / 2);
    d = lateral || Math.abs(d[0]) > 0.01 ? [Math.abs(d[0]) * lado || lado * 0.6, d[1], d[2]] : [lado * 0.5, d[1], d[2] || 0.2];
    if (pares > 1) d = [d[0], d[1], d[2] + (par - (pares - 1) / 2) * 0.9];
    d = unit(d);
  }
  // Centro e extensão da peça de destino na direção d.
  const centro = somar(base.origem, escalar(base.eixo, mDestino.altura / 2));
  const alinh = Math.abs(ponto(d, base.eixo));
  const extensao = alinh * (mDestino.altura / 2) + (1 - alinh) * mDestino.raio;
  return { superficie: somar(centro, escalar(d, extensao)), d };
}

/**
 * Destino com a posição medida na malha e inclinado (o globo ocular do Pou): a direção sai do centro da peça pelo
 * ângulo (0° = frente, 90° = direita de quem olha) e pela altura (0,5 = no meio, 1 = em cima, 0 = embaixo), no
 * referencial do mundo, e o ponto é onde essa direção sai do sólido da peça.
 */
function encaixeMedido(pos: Posicao, k: number, quantidade: number, destino: PecaPrevia, mDestino: Medida, base: InstanciaPrevia): { superficie: Vec3; d: Vec3 } {
  const a = (anguloDaInstancia(pos.anguloGraus ?? direcaoEmGraus(pos.local), k, quantidade) * Math.PI) / 180;
  const e = ((pos.alturaRel ?? 0.5) - 0.5) * Math.PI;
  const d = unit([Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]);
  const centro = somar(base.origem, escalar(base.eixo, mDestino.altura / 2));
  const dentro = (p: Vec3): boolean => {
    const rel = somar(p, escalar(base.origem, -1));
    const y = ponto(rel, base.eixo);
    if (y < 0 || y > mDestino.altura) return false;
    return norma(somar(rel, escalar(base.eixo, -y))) <= noPerfil(destino.perfil, y).r;
  };
  const passo = Math.max(mDestino.altura, mDestino.raio) / 200;
  let t = 0;
  while (t < 2 * Math.max(mDestino.altura, mDestino.raio) && dentro(somar(centro, escalar(d, t + passo)))) t += passo;
  return { superficie: somar(centro, escalar(d, t)), d };
}

/** Ângulo aproximado de um local escrito ("frente", "lado direito"...), quando a posição não tem o número. */
function direcaoEmGraus(local: string): number {
  const { dir } = direcaoDoLocal(local);
  return norma([dir[0], 0, dir[2]]) < 0.1 ? 0 : (Math.atan2(dir[0], dir[2]) * 180) / Math.PI;
}

const ESPESSURA: Record<MaterialDetalhe, number> = { 'olho-de-seguranca': 0, bordado: 0.04, feltro: 0.08, botao: 0.15 };

/**
 * Direção da ponta solta da peça. "superficie" (ou nada) mantém a perpendicular d; as outras viram direções do
 * mundo, inclinadas um pouco para fora da peça de destino para não atravessá-la.
 */
export function direcaoDaPonta(direcao: Direcao | undefined, d: Vec3, elevacaoGraus?: number): Vec3 {
  if (!direcao || direcao === 'superficie') return d;
  const hd: Vec3 = [d[0], 0, d[2]];
  const h = norma(hd) < 0.15 ? ([0, 0, 1] as Vec3) : unit(hd);
  if (elevacaoGraus !== undefined && (direcao === 'fora' || direcao === 'frente' || direcao === 'tras')) {
    const base: Vec3 = direcao === 'fora' ? h : direcao === 'frente' ? unit([h[0] * 0.3, 0, 1]) : unit([h[0] * 0.3, 0, -1]);
    const a = (elevacaoGraus * Math.PI) / 180;
    return unit(somar(escalar(base, Math.cos(a)), [0, Math.sin(a), 0]));
  }
  switch (direcao) {
    case 'baixo': return unit(somar([0, -1, 0], escalar(h, 0.35)));
    case 'cima': return unit(somar([0, 1, 0], escalar(h, 0.35)));
    case 'fora': return h;
    case 'frente': return unit([h[0] * 0.3, 0, 1]);
    case 'tras': return unit([h[0] * 0.3, 0, -1]);
  }
}

/** "Direita de quem olha" no plano tangente: cima × normal (na face de frente, +x). */
function direitaNoPlano(n: Vec3): Vec3 {
  const v: Vec3 = [n[2], 0, -n[0]];
  return norma(v) < 1e-3 ? [1, 0, 0] : unit(v);
}

export function montarPrevia(partes: readonly Parte[], receitas: readonly Receita[], detalhes: readonly Detalhe[] = []): Previa {
  const receitaDe = new Map(receitas.map((r) => [r.parteId, r]));
  const medidas = new Map<string, Medida>();
  const pecas = new Map<string, PecaPrevia>();

  for (const p of partes) {
    const r = receitaDe.get(p.id);
    if (!r) continue;
    const perfil = perfilDaReceita(r);
    medidas.set(p.id, { altura: perfil.at(-1)?.[1] ?? 0, raio: Math.max(...perfil.map(([x]) => x)) });
    let escalaXZ: [number, number] = [1, 1];
    if (r.forma === 'oval' && r.dimensoesCm.comprimento && r.dimensoesCm.largura) {
      const k = Math.sqrt(r.dimensoesCm.comprimento / r.dimensoesCm.largura);
      escalaXZ = [k, 1 / k];
    }
    // Peça achatada: as duas camadas encostam e a largura vira meia volta (π·r = 2r · π/2), fina no eixo local z.
    if (r.achatada || p.achatada) escalaXZ = [Math.PI / 2, 0.25];
    // Corpo oval medido na malha: achata na proporção da seção (x = largura, z = profundidade).
    if (p.secaoCm && p.carreirasMedidas && !p.achatada) {
      const { largura: l, profundidade: q } = p.secaoCm;
      if (Math.max(l, q) >= 1.25 * Math.min(l, q)) {
        const k = Math.sqrt(l / q);
        escalaXZ = [k, 1 / k];
      }
    }
    const recorte = p.achatada && p.recorte && p.recorte.pontos.length >= 6 ? recorteNaPeca(p.recorte.pontos, perfil, !!r.aberto) : undefined;
    pecas.set(p.id, {
      ...(recorte ?? {}),
      parteId: p.id, nome: p.nome, cor: corParaHex(p.cor), perfil, segmentos: segmentosDaReceita(r, perfil.length), escalaXZ,
      ...(p.posicao.giroGraus ? { giroGraus: p.posicao.giroGraus } : {}), instancias: [],
    });
  }

  // Posição medida na malha (alternativa "do zero"): vale como está.
  const medidasNaMalha = new Set<string>();
  for (const p of partes) {
    const peca = pecas.get(p.id);
    if (!peca || !p.encaixes?.length) continue;
    for (const e of p.encaixes) {
      peca.instancias.push({
        origem: e.origem, eixo: e.eixo, medida: true,
        ...(e.giroGraus !== undefined ? { giroGraus: e.giroGraus } : {}),
        ...(e.espinha?.length ? { espinha: e.espinha } : {}),
      });
    }
    medidasNaMalha.add(p.id);
  }
  // Em largura a partir das peças principais, para o destino já estar posicionado.
  const fila = partes.filter((p) => p.posicao.presaEm === null && !medidasNaMalha.has(p.id));
  // Peça principal em pé, com a parte mais larga embaixo (é onde o boneco se apoia). A receita pode
  // começar pela base ou pela ponta (ex.: o corpo do Patrick começa na ponta da cabeça): vira se preciso.
  fila.forEach((p, i) => {
    const peca = pecas.get(p.id);
    const m = medidas.get(p.id);
    if (!peca || !m) return;
    const larguraEmCima = parteLargaEmCima(peca.perfil);
    peca.instancias.push(larguraEmCima ? { origem: [i * 12, m.altura, 0], eixo: [0, -1, 0] } : { origem: [i * 12, 0, 0], eixo: [0, 1, 0] });
  });
  const feitos = new Set([...fila.map((p) => p.id), ...medidasNaMalha]);
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (const p of partes) {
      const destinoId = p.posicao.presaEm;
      if (feitos.has(p.id) || destinoId === null || !feitos.has(destinoId)) continue;
      posicionar(p, pecas.get(destinoId), medidas.get(destinoId), pecas.get(p.id), medidas.get(p.id));
      feitos.add(p.id);
      mudou = true;
    }
  }

  const detalhesPrevia: DetalhePrevia[] = [];
  for (const det of detalhes) {
    const destino = det.posicao.presaEm ? pecas.get(det.posicao.presaEm) : undefined;
    const mDestino = det.posicao.presaEm ? medidas.get(det.posicao.presaEm) : undefined;
    const base = destino?.instancias[0];
    if (!destino || !mDestino || !base) continue;
    const c = completarDetalhe(det);
    const raio = c.tamanhoCm / 2;
    const espessura = det.material === 'olho-de-seguranca' ? raio : ESPESSURA[det.material];
    const instancias: InstanciaDetalhe[] = [];
    // Destino repetido (ex.: um bordado em cada um dos 2 globos oculares): reparte os detalhes entre as cópias.
    const copias = destino.instancias.length;
    const repartir = copias > 1 && det.quantidade % copias === 0;
    const porCopia = repartir ? det.quantidade / copias : det.quantidade;
    // Par espelhado (olhos, sobrancelhas): as duas peças não podem se sobrepor. Com o ângulo lido pequeno (15°),
    // as sobrancelhas do Patrick viravam uma só no meio da testa. Abre o ângulo até a distância entre os centros
    // dar a largura da peça na horizontal (linhas bordadas ganham 0,4 cm de folga entre si).
    const rot = (c.rotacaoGraus * Math.PI) / 180;
    const larguraH = c.forma === 'linha' || c.forma === 'arco'
      ? c.tamanhoCm * Math.abs(Math.cos(rot)) + 0.4
      : Math.max(c.larguraCm * Math.abs(Math.cos(rot)), c.tamanhoCm * Math.abs(Math.sin(rot)));
    let posPar = det.posicao;
    if (porCopia === 2 && det.posicao.anguloGraus !== undefined) {
      for (let extra = 0; extra <= 60; extra += 2) {
        const pos = { ...det.posicao, anguloGraus: det.posicao.anguloGraus + extra };
        const a0 = encaixe(pos, 0, 2, destino, mDestino, base, false).superficie;
        const a1 = encaixe(pos, 1, 2, destino, mDestino, base, false).superficie;
        posPar = pos;
        if (norma(somar(a0, escalar(a1, -1))) >= larguraH) break;
      }
    }
    for (const b of repartir ? destino.instancias : [base]) {
      for (let k = 0; k < porCopia; k++) {
        // 3 ou mais iguais com uma posição só (estampa, pintas): uma altura só não forma coluna, então ficam
        // espalhados em volta da peça, a partir do ângulo lido; até 2, o par espelhado de sempre (olhos).
        const { superficie, d } = porCopia >= 3
          ? encaixe({ ...det.posicao, anguloGraus: ((det.posicao.anguloGraus ?? 0) + (360 * k) / porCopia) % 360 }, 0, 1, destino, mDestino, b, false)
          : encaixe(posPar, k, porCopia, destino, mDestino, b, false);
        // No par, a segunda peça é espelhada: o giro também.
        const espelhar = det.quantidade > 1 && instancias.length % 2 === 1;
        instancias.push({ origem: arred(superficie), eixo: arred(d), direita: arred(direitaNoPlano(d)), rotacaoGraus: espelhar ? -c.rotacaoGraus : c.rotacaoGraus });
      }
    }
    detalhesPrevia.push({
      id: det.id, nome: det.nome, material: det.material, forma: c.forma, cor: corParaHex(c.cor),
      comprimento: c.tamanhoCm, largura: c.larguraCm, raio, espessura,
      camadas: c.camadas.map((x) => ({ ...x, cor: corParaHex(x.cor) })), instancias,
    });
  }

  let raioCena = 1;
  for (const peca of pecas.values()) {
    const m = medidas.get(peca.parteId)!;
    for (const inst of peca.instancias) {
      const centro = somar(inst.origem, escalar(inst.eixo, m.altura / 2));
      raioCena = Math.max(raioCena, norma(centro) + Math.max(m.altura / 2, m.raio));
    }
  }
  return { pecas: [...pecas.values()], detalhes: detalhesPrevia, raioCena: Number(raioCena.toFixed(2)) };
}

function posicionar(p: Parte, destino?: PecaPrevia, mDestino?: Medida, peca?: PecaPrevia, m?: Medida): void {
  if (!destino || !mDestino || !peca || !m || destino.instancias.length === 0) return;
  const umPorDestino = destino.instancias.length > 1 && destino.instancias.length === p.quantidade;
  // Decidido uma vez, antes da tampa da peça aberta mudar o perfil (senão a 2ª cópia parecia fechada).
  const fechada = (peca.perfil.at(-1)?.[0] ?? 0) === 0;
  const [rBorda, yBorda] = peca.perfil.at(-1) ?? [m.raio, m.altura];
  let tampar = false;

  for (let k = 0; k < p.quantidade; k++) {
    const base = destino.instancias[umPorDestino ? k : 0]!;
    const enc = encaixe(p.posicao, k, p.quantidade, destino, mDestino, base, umPorDestino, m.raio);
    const superficie = enc.superficie;
    const d = direcaoDaPonta(p.posicao.direcao, enc.d, p.posicao.elevacaoGraus);
    if (fechada && p.posicao.direcao && p.posicao.direcao !== 'superficie') {
      // Peça fechada com direção dada (rabo cheio caído, chifre): cresce da superfície para a direção pedida.
      peca.instancias.push({ origem: arred(somar(superficie, escalar(d, -m.altura * 0.12))), eixo: arred(d) });
    } else if (fechada) {
      // Peça fechada e cheia (cabeça, olho, caveira): fica em pé, encostada e um pouco afundada no destino.
      const cima: Vec3 = [0, 1, 0];
      const alinhCima = Math.abs(ponto(d, cima));
      const extensaoPeca = alinhCima * (m.altura / 2) + (1 - alinhCima) * m.raio;
      const centroPeca = somar(superficie, escalar(d, extensaoPeca * 0.75));
      peca.instancias.push({ origem: arred(somar(centroPeca, [0, -m.altura / 2, 0])), eixo: cima });
    } else if (ehAplique(p)) {
      // Aplique (barriga, mancha): casca curva que acompanha o destino (calota de esfera com o raio dele), em vez de
      // um disco plano que, largo como a barriga do Red, sai para fora do corpo.
      if (k === 0) {
        // Raio do destino na altura do aplique: distância do ponto da superfície ao eixo do destino.
        const rel = somar(superficie, escalar(base.origem, -1));
        const radial = somar(rel, escalar(base.eixo, -ponto(rel, base.eixo)));
        peca.perfil = calota(peca.perfil, Math.max(norma(radial), mDestino.raio * 0.5));
        peca.segmentos = [{ cor: peca.cor, de: 0, ate: peca.perfil.length - 1 }];
      }
      peca.instancias.push({ origem: arred(somar(superficie, escalar(enc.d, 0.08))), eixo: arred(escalar(enc.d, -1)) });
    } else {
      // Peça aberta (braço, bico, orelha): cresce de fora para dentro, com a abertura enfiada no destino. Inclinada
      // (braço caído) ou presa onde o destino faz curva, a borda da abertura sairia da superfície e mostraria o oco:
      // afunda 70% do raio dela e a abertura ganha uma tampa plana (no boneco, é a costura no destino).
      tampar = rBorda > 0 && !peca.recorte;
      const afundar = Math.min(Math.max(m.altura * 0.1, rBorda * 0.7), m.altura * 0.45);
      const origem = somar(superficie, escalar(d, m.altura - afundar));
      peca.instancias.push({ origem: arred(origem), eixo: arred(escalar(d, -1)) });
    }
  }
  if (tampar) {
    peca.perfil = [...peca.perfil, [0, yBorda]];
    const ultimo = peca.segmentos.at(-1);
    if (ultimo) ultimo.ate = peca.perfil.length - 1;
  }
}

/**
 * Contorno medido (cm, y do encaixe até a ponta) no espaço da peça: a altura e a largura passam a ser as da receita
 * (o 3D continua mostrando o que a receita faz) e y segue o sentido do perfil (peça aberta começa pela ponta solta).
 */
function recorteNaPeca(pontos: number[], perfil: [number, number][], aberto: boolean): { recorte: [number, number][]; espessura: number } {
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < pontos.length; i += 2) pts.push([pontos[i]!, pontos[i + 1]!]);
  const H = perfil.at(-1)?.[1] ?? 1;
  const rMax = Math.max(...perfil.map(([x]) => x), 0.1);
  const comp = Math.max(...pts.map((p) => p[1]), 0.1);
  const xMin = Math.min(...pts.map((p) => p[0])), xMax = Math.max(...pts.map((p) => p[0]));
  // Largura da peça achatada = meia volta da maior carreira (π·r).
  const sx = (Math.PI * rMax) / Math.max(0.1, xMax - xMin);
  const recorte = pts.map(([x, y]): [number, number] => [Number((x * sx).toFixed(3)), Number((aberto ? H * (1 - y / comp) : (H * y) / comp).toFixed(3))]);
  return { recorte, espessura: Number(Math.max(0.25, rMax * 0.45).toFixed(3)) };
}

/** Peça aberta e rasa (altura ≤ 1/4 da maior medida): costurada por cima do destino, como barriga ou mancha. */
export function ehAplique(p: Parte): boolean {
  if (p.aplique) return true;
  if (p.tipo !== 'primitiva' || !p.aberto || p.achatada) return false;
  const d = p.dimensoesCm;
  const maior = Math.max(d.diametro ?? 0, d.comprimento ?? 0, d.largura ?? 0);
  return (p.forma === 'oval' || p.forma === 'esfera') && (d.altura ?? 0) > 0 && (d.altura ?? 0) <= maior / 4;
}

/** Calota fina com o mesmo raio de borda do aplique, curvada para o destino (raio R); y cresce para dentro. */
function calota(perfil: [number, number][], R: number): [number, number][] {
  const rMax = Math.min(Math.max(...perfil.map(([r]) => r)), R * 0.97);
  const n = 10;
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const r = (rMax * i) / n;
    pts.push([Number(r.toFixed(3)), Number((R - Math.sqrt(R * R - r * r)).toFixed(3))]);
  }
  return pts;
}

/** A metade de cima do perfil é mais larga que a de baixo (média dos raios ponderada pela altura)? */
function parteLargaEmCima(perfil: [number, number][]): boolean {
  const altura = perfil.at(-1)?.[1] ?? 0;
  if (altura <= 0) return false;
  let soma = 0;
  let pesos = 0;
  for (const [r, y] of perfil) {
    soma += r * r * y;
    pesos += r * r;
  }
  return pesos > 0 && soma / pesos > altura * 0.55;
}

const arred = (v: Vec3): Vec3 => [Number(v[0].toFixed(3)), Number(v[1].toFixed(3)), Number(v[2].toFixed(3))];
