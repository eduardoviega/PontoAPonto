// Piloto, etapa 4: o código confere cada peça do 3D com a foto e ajusta formato e posição.
// Para cada vista (frente, lado, costas) monta dois "mapas de peças" no mesmo quadro (mesma altura, centralizados):
// - foto: o contorno de cada parte, pintado da maior para a menor (a menor fica por cima, como na foto);
// - 3D: a peça visível em cada pixel (com profundidade: o que fica atrás do corpo não aparece).
// Nota = média, nas vistas, de ½·(silhueta inteira) + ½·(média por peça), sempre interseção/união.
// O ajuste é uma busca por coordenadas: testa variações de cada medida de cada peça (largura em cada ponto do perfil,
// comprimento, altura e ângulo do encaixe, direção da ponta), regera a receita daquela peça e fica com o que melhora.
// O 3D avaliado sai da receita: a receita final já é a que mais se parece com a foto.

import { gerarParte } from '../gerador.ts';
import { montarPrevia, type Previa, type Vec3 } from '../previa.ts';
import type { AnalisePartes, Direcao, Parte, Receita } from '../tipos.ts';
import { DIRECOES } from '../tipos.ts';
import type { Ponto } from './mascara.ts';
import { caixaDoBoneco, mascaraDoBoneco, rotular } from './particao.ts';
import type { FotoSegmentada, Segmentacao } from './segmentacao.ts';
import { triangulosDaPrevia, type Vista } from './silhueta.ts';

const ALT = 120;
const LARG = 240;

const VISTA_DA_FOTO: Partial<Record<FotoSegmentada['vista'], Vista>> = { frente: 'frente', costas: 'costas', 'lado-direito': 'lado', 'lado-esquerdo': 'lado' };

/** Mapa de peças: índice da peça (1…n) em cada pixel, 0 = fundo. */
interface Mapa { px: Uint8Array }

interface QuadroFoto {
  indice: number;
  vista: Vista;
  mapa: Mapa;
  /** Peças que aparecem nesta foto (índices). */
  presentes: Set<number>;
  /** Foto de lado: o 3D é comparado espelhado? Decidido uma vez, pelas peças (não pela silhueta), e mantido. */
  espelhar?: boolean;
}


/** Transformação que põe a caixa (y0..y1, centro x) na altura do quadro, centralizada. */
function transformacao(c: { x0: number; y0: number; x1: number; y1: number }): (p: Ponto) => Ponto {
  const s = (ALT - 1) / Math.max(1e-6, c.y1 - c.y0);
  const cx = (c.x0 + c.x1) / 2;
  return ([x, y]) => [(x - cx) * s + LARG / 2, (y - c.y0) * s];
}

export function quadrosDaFoto(seg: Segmentacao, ids: readonly string[]): QuadroFoto[] {
  const saida: QuadroFoto[] = [];
  for (const f of seg.fotos) {
    const vista = VISTA_DA_FOTO[f.vista];
    if (!vista) continue;
    const boneco = mascaraDoBoneco(f);
    const caixa = caixaDoBoneco(f);
    if (caixa.y1 <= caixa.y0) continue;
    const { rot } = rotular(f);
    // Cada pixel do quadro volta para a grade da foto (amostragem inversa da mesma transformação do 3D).
    const s = (ALT - 1) / (caixa.y1 - caixa.y0);
    const cx = (caixa.x0 + caixa.x1) / 2;
    const mapa: Mapa = { px: new Uint8Array(LARG * ALT) };
    const presentes = new Set<number>();
    for (let j = 0; j < ALT; j++) {
      for (let i = 0; i < LARG; i++) {
        const x = (i + 0.5 - LARG / 2) / s + cx, y = (j + 0.5) / s + caixa.y0;
        const gi = Math.floor(x / boneco.passo), gj = Math.floor(y / boneco.passo);
        if (gi < 0 || gj < 0 || gi >= boneco.largura || gj >= boneco.altura) continue;
        const q = gj * boneco.largura + gi;
        if (!boneco.px[q]) continue;
        const r = rot[q]!;
        const k = r > 0 ? ids.indexOf(f.partes[r - 1]!.id) + 1 : 0;
        mapa.px[j * LARG + i] = k > 0 ? k : 255;
        if (k > 0) presentes.add(k);
      }
    }
    saida.push({ indice: f.indice, vista, mapa, presentes });
  }
  return saida;
}

const PROX: Record<Vista, (p: Vec3) => number> = { frente: (p) => p[2], lado: (p) => p[0], costas: (p) => -p[2] };
const TELA: Record<Vista, (p: Vec3) => Ponto> = {
  frente: ([x, y]) => [x, -y],
  lado: ([, y, z]) => [-z, -y],
  costas: ([x, y]) => [-x, -y],
};

/** Mapa de peças visíveis do 3D numa vista (z-buffer), no quadro; `espelhar` troca esquerda e direita. */
export function mapaDoTresD(previa: Previa, vista: Vista, ids: readonly string[], espelhar = false): Mapa {
  const tris: { pts: [Ponto, Ponto, Ponto]; z: [number, number, number]; k: number }[] = [];
  for (const peca of previa.pecas) {
    const k = ids.indexOf(peca.parteId) + 1;
    for (const t of triangulosDaPrevia({ ...previa, pecas: [peca] }, 16)) {
      tris.push({ pts: t.map(TELA[vista]) as [Ponto, Ponto, Ponto], z: t.map(PROX[vista]) as [number, number, number], k: k > 0 ? k : 255 });
    }
  }
  const mapa: Mapa = { px: new Uint8Array(LARG * ALT) };
  if (!tris.length) return mapa;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const t of tris) for (const [x, y] of t.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const tr = transformacao({ x0, y0, x1, y1 });
  const prof = new Float32Array(LARG * ALT).fill(-Infinity);
  for (const t of tris) {
    let [a, b, c] = t.pts.map(tr) as [Ponto, Ponto, Ponto];
    if (espelhar) { a = [LARG - a[0], a[1]]; b = [LARG - b[0], b[1]]; c = [LARG - c[0], c[1]]; }
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    const i0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), i1 = Math.min(LARG - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const j0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), j1 = Math.min(ALT - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = i + 0.5, y = j + 0.5;
        const w0 = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area;
        const w1 = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const z = w0 * t.z[0] + w1 * t.z[1] + w2 * t.z[2];
        const p = j * LARG + i;
        if (z > prof[p]!) { prof[p] = z; mapa.px[p] = t.k; }
      }
    }
  }
  return mapa;
}

export interface NotaVista { indice: number; vista: Vista; silhueta: number; porPeca: Record<string, number>; nota: number }

function compararMapas(foto: QuadroFoto, tresD: Mapa, ids: readonly string[]): NotaVista {
  let inter = 0, uniao = 0;
  const ip = new Map<number, number>(), up = new Map<number, number>();
  for (let i = 0; i < foto.mapa.px.length; i++) {
    const a = foto.mapa.px[i]!, b = tresD.px[i]!;
    if (a && b) inter++;
    if (a || b) uniao++;
    if (a === b && a && a !== 255) ip.set(a, (ip.get(a) ?? 0) + 1);
    if (a && a !== 255) up.set(a, (up.get(a) ?? 0) + 1);
    if (b && b !== 255 && b !== a) up.set(b, (up.get(b) ?? 0) + 1);
  }
  const porPeca: Record<string, number> = {};
  // Só as peças que a foto mostra nesta vista; uma peça que o 3D mostra e a foto não, conta como erro na silhueta dela?
  // Não: a IA pode ter esquecido de contornar. Fica só a silhueta inteira para isso.
  for (const k of foto.presentes) porPeca[ids[k - 1]!] = (ip.get(k) ?? 0) / Math.max(1, up.get(k) ?? 0);
  const valores = Object.values(porPeca);
  const silhueta = uniao ? inter / uniao : 0;
  const media = valores.length ? valores.reduce((s, x) => s + x, 0) / valores.length : silhueta;
  return { indice: foto.indice, vista: foto.vista, silhueta, porPeca, nota: 0.5 * silhueta + 0.5 * media };
}

/** Nota de cada vista; na de lado, vale o melhor entre espelhado ou não (não se sabe qual lado a foto mostra). */
export function avaliar(previa: Previa, quadros: readonly QuadroFoto[], ids: readonly string[]): { nota: number; vistas: NotaVista[] } {
  const cache = new Map<string, Mapa>();
  const mapa = (v: Vista, e: boolean): Mapa => {
    const ch = `${v}${e}`;
    if (!cache.has(ch)) cache.set(ch, mapaDoTresD(previa, v, ids, e));
    return cache.get(ch)!;
  };
  const vistas = quadros.map((q) => {
    if (q.vista !== 'lado' || q.espelhar !== undefined) return compararMapas(q, mapa(q.vista, !!q.espelhar), ids);
    const a = compararMapas(q, mapa(q.vista, false), ids);
    const b = compararMapas(q, mapa(q.vista, true), ids);
    return a.nota >= b.nota ? a : b;
  });
  return { nota: vistas.reduce((s, v) => s + v.nota, 0) / Math.max(1, vistas.length), vistas };
}

// ---------------------------------------------------------------------------------------------------------------

type Mudanca = (p: Parte) => Parte | undefined;

const comDim = (p: Parte, dims: Parte['dimensoesCm']): Parte => ({ ...p, dimensoesCm: { ...p.dimensoesCm, ...dims } } as Parte);
const comPos = (p: Parte, pos: Partial<Parte['posicao']>): Parte => ({ ...p, posicao: { ...p.posicao, ...pos } } as Parte);
const r1 = (x: number): number => Math.round(x * 10) / 10;

/** Variações a testar numa peça (passo maior no começo, menor nas passadas seguintes). */
function mudancas(p: Parte, raiz: boolean, passo: number): { nome: string; f: Mudanca }[] {
  const lista: { nome: string; f: Mudanca }[] = [];
  const perfil = p.dimensoesCm.perfil;
  if (perfil) {
    // Forma por poucos números (como nos trabalhos de superfícies de revolução): em vez de mexer em cada faixa,
    // alarga ou estreita uma região larga e suave (base, baixo, meio, cima, topo). Uma mudança que crie cintura
    // ou calombo que a medida não tinha é recusada.
    const limite = ondulacao(perfil) + 0.03;
    for (const [nome, centro] of REGIOES) {
      for (const s of [1 + passo, 1 - passo]) {
        lista.push({ nome: `largura ${nome} ×${s.toFixed(2)}`, f: (q) => {
          const atual = q.dimensoesCm.perfil!;
          const n = atual.length;
          const novo = atual.map((x, i) => {
            if (x === 0) return 0;
            const t = n > 1 ? i / (n - 1) : 0;
            const d = Math.abs(t - centro) / LARGURA_REGIAO;
            const w = d >= 1 ? 0 : Math.cos((d * Math.PI) / 2) ** 2;
            return Math.max(0.4, r1(x * (1 + (s - 1) * w)));
          });
          if (novo.every((x, i) => x === atual[i]) || ondulacao(novo) > limite) return undefined;
          return comDim(q, { perfil: novo });
        } });
      }
    }
    for (const s of [1 + passo, 1 - passo]) {
      lista.push({ nome: `largura toda ×${s.toFixed(2)}`, f: (q) => comDim(q, { perfil: q.dimensoesCm.perfil!.map((x) => (x ? Math.max(0.4, r1(x * s)) : 0)) }) });
    }
  }
  if (p.dimensoesCm.diametro !== undefined && p.tipo === 'primitiva' && p.forma === 'esfera') {
    for (const s of [1 + passo, 1 - passo]) lista.push({ nome: `diâmetro ×${s.toFixed(2)}`, f: (q) => comDim(q, { diametro: Math.max(0.6, r1(q.dimensoesCm.diametro! * s)) }) });
  }
  if (p.dimensoesCm.altura !== undefined && !raiz) {
    for (const s of [1 + passo, 1 - passo]) lista.push({ nome: `comprimento ×${s.toFixed(2)}`, f: (q) => comDim(q, { altura: Math.max(0.6, r1(q.dimensoesCm.altura! * s)) }) });
  }
  if (raiz) return lista;
  const h = p.posicao.alturaRel ?? 0.5;
  for (const d of [passo * 0.5, -passo * 0.5]) lista.push({ nome: `altura no corpo ${d > 0 ? '+' : ''}${Math.round(d * 100)}%`, f: (q) => comPos(q, { alturaRel: Math.min(1, Math.max(0, Math.round(((q.posicao.alturaRel ?? h) + d) * 100) / 100)) }) });
  for (const d of [passo * 80, -passo * 80]) lista.push({ nome: `ângulo ${d > 0 ? '+' : ''}${Math.round(d)}°`, f: (q) => comPos(q, { anguloGraus: Math.round((((q.posicao.anguloGraus ?? 0) + d) % 360 + 360) % 360) }) });
  if (p.achatada && p.posicao.giroGraus === undefined) for (const g of [45, 90, 135]) lista.push({ nome: `gira ${g}°`, f: (q) => comPos(q, { giroGraus: ((q.posicao.giroGraus ?? 0) + g) % 180 }) });
  if (p.posicao.direcao === 'fora' || p.posicao.direcao === 'frente' || p.posicao.direcao === 'tras') {
    for (const d of [passo * 60, -passo * 60]) lista.push({ nome: `inclinação ${d > 0 ? '+' : ''}${Math.round(d)}°`, f: (q) => comPos(q, { elevacaoGraus: Math.max(-85, Math.min(85, Math.round((q.posicao.elevacaoGraus ?? 0) + d))) }) });
  }
  for (const dir of DIRECOES) if (dir !== p.posicao.direcao) lista.push({ nome: `aponta ${dir}`, f: (q) => comPos(q, { direcao: dir as Direcao }) });
  return lista;
}

/** Regiões do perfil que o ajuste alarga ou estreita (posição de 0 = base a 1 = topo). */
const REGIOES: readonly [string, number][] = [['da base', 0], ['de baixo', 0.25], ['do meio', 0.5], ['de cima', 0.75], ['do topo', 1]];
/** Meia largura de cada região: cobre uns 40% da peça de cada lado, então as vizinhas se sobrepõem. */
const LARGURA_REGIAO = 0.4;

/**
 * Ondulação do perfil (0 = só sobe e depois desce): a maior "cintura", relativa à maior largura. Cintura é um
 * ponto mais estreito que o máximo dos dois lados.
 */
export function ondulacao(perfil: readonly number[]): number {
  const max = Math.max(...perfil, 1e-6);
  let pior = 0;
  for (let i = 1; i + 1 < perfil.length; i++) {
    const esq = Math.max(...perfil.slice(0, i));
    const dir = Math.max(...perfil.slice(i + 1));
    pior = Math.max(pior, (Math.min(esq, dir) - perfil[i]!) / max);
  }
  return pior;
}

/** Degraus do perfil: soma das segundas diferenças, relativa à maior largura (0 = curva suave). */
export function degraus(perfil: readonly number[]): number {
  const max = Math.max(...perfil, 1e-6);
  let s = 0;
  for (let i = 1; i + 1 < perfil.length; i++) {
    if (perfil[i - 1] === 0 || perfil[i + 1] === 0) continue; // a ponta fechando não é degrau
    s += Math.abs(perfil[i - 1]! - 2 * perfil[i]! + perfil[i + 1]!) / max;
  }
  return s;
}

/** Peso da penalidade de degraus: um degrau de 20% da largura custa 2 pontos de nota. */
const PESO_DEGRAUS = 0.1;

export interface Ajuste {
  analise: AnalisePartes;
  receitas: Receita[];
  previa: Previa;
  antes: { nota: number; vistas: NotaVista[] };
  depois: { nota: number; vistas: NotaVista[] };
  /** Mudanças aceitas, em ordem. */
  passos: string[];
}

export function ajustar(analise: AnalisePartes, seg: Segmentacao, opcoes: { passadas?: number } = {}): Ajuste {
  const ids = analise.partes.map((p) => p.id);
  const quadros = quadrosDaFoto(seg, ids);
  const partes = [...analise.partes];
  const receitas = new Map<string, Receita>();
  for (const p of partes) receitas.set(p.id, gerarParte(p));
  const montar = (): Previa => montarPrevia(partes, partes.map((p) => receitas.get(p.id)!));
  // Lado da foto de lado: o espelhamento em que as peças (não a silhueta) mais coincidem.
  const previa0 = montar();
  for (const q of quadros) {
    if (q.vista !== 'lado') continue;
    const media = (e: boolean): number => {
      const v = Object.values(compararMapas(q, mapaDoTresD(previa0, 'lado', ids, e), ids).porPeca);
      return v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
    };
    q.espelhar = media(true) > media(false);
  }
  // Peça plana: o giro vem da foto, não da busca. Ela fica de frente para a foto em que aparece maior (o rabo do
  // Red, de lado). Na busca, uma placa fina perde pontos na foto em que aparece de perfil e o ajuste escolhia um
  // meio-termo na diagonal, que não está em foto nenhuma.
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i]!;
    if (!p.achatada || p.posicao.giroGraus !== undefined) continue;
    const k = ids.indexOf(p.id) + 1;
    const contar = (m: Mapa): number => m.px.reduce((s, v) => s + (v === k ? 1 : 0), 0);
    const maior = [...quadros].sort((a, b) => contar(b.mapa) - contar(a.mapa))[0];
    if (!maior || !contar(maior.mapa)) continue;
    let melhor = 0, area = -1;
    for (const g of [0, 45, 90, 135]) {
      partes[i] = comPos(p, { giroGraus: g });
      const a = contar(mapaDoTresD(montar(), maior.vista, ids, maior.espelhar));
      if (a > area) { area = a; melhor = g; }
    }
    partes[i] = comPos(p, { giroGraus: melhor });
  }
  const antes = avaliar(montar(), quadros, ids);
  const penalidade = (): number => PESO_DEGRAUS * partes.reduce((s, p) => s + (p.dimensoesCm.perfil ? degraus(p.dimensoesCm.perfil) : 0), 0);
  let atual = antes.nota - penalidade();
  const passos: string[] = [];
  const raizId = partes.find((p) => p.posicao.presaEm === null)?.id;
  const passadas = opcoes.passadas ?? 4;
  for (let passada = 0; passada < passadas; passada++) {
    const passo = [0.3, 0.15, 0.08, 0.04][passada] ?? 0.04;
    let melhorou = false;
    // Peça principal primeiro (as outras se posicionam nela), depois as demais.
    for (let i = 0; i < partes.length; i++) {
      const p0 = partes[i]!;
      if (p0.tipo !== 'primitiva' || (p0.forma !== 'perfil' && p0.forma !== 'esfera')) continue;
      for (const m of mudancas(p0, p0.id === raizId, passo)) {
        const atualP = partes[i]!;
        const nova = m.f(atualP);
        if (!nova) continue;
        let rec: Receita;
        try { rec = gerarParte(nova); } catch { continue; }
        const velha = receitas.get(nova.id)!;
        partes[i] = nova;
        receitas.set(nova.id, rec);
        const semDesconto = avaliar(montar(), quadros, ids).nota;
        const nota = semDesconto - penalidade();
        if (nota > atual + 0.002) {
          atual = nota;
          melhorou = true;
          passos.push(`${nova.id}: ${m.nome} → ${Math.round(semDesconto * 1000) / 10}%`);
        } else {
          partes[i] = atualP;
          receitas.set(nova.id, velha);
        }
      }
    }
    if (!melhorou && passada > 0) break;
  }
  const previa = montar();
  return {
    analise: { ...analise, partes }, receitas: partes.map((p) => receitas.get(p.id)!), previa,
    antes, depois: avaliar(previa, quadros, ids), passos,
  };
}
