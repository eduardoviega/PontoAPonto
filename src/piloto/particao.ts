// Piloto: partes no nível do pixel. A máscara do boneco vem do recorte automático (rembg, scripts/recortar.py) e é
// exata; os contornos da IA só dizem QUAL parte é cada pixel:
// - pixel do boneco dentro de um ou mais contornos → o contorno menor (o bico fica por cima do corpo, como na foto);
// - pixel do boneco fora de todos → o mesmo rótulo do vizinho mais perto (crescimento de região);
// - pixel de contorno fora do boneco → descartado (a IA contornou um pouco de fundo).
// Sem máscara (boneco sem recorte), vale o contorno do boneco desenhado pela IA.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { type Caixa, type Mascara, type Ponto, GRADE, caixaDe, mascaraVazia, preencherPoligono } from './mascara.ts';
import type { ContornoParte, FotoSegmentada, Segmentacao } from './segmentacao.ts';

export const PASSO = 4;
export const PASTA_MASCARAS = 'resultados/piloto/mascaras';

/** Lê as máscaras do recorte (uma por foto, mesmo nome da foto) para a grade 0–1000. */
export async function carregarMascaras(seg: Segmentacao, boneco: string): Promise<void> {
  const n = Math.ceil(GRADE / PASSO);
  for (const f of seg.fotos) {
    const arq = join(PASTA_MASCARAS, `${boneco}-${f.indice}.png`);
    if (!existsSync(arq)) continue;
    const px = await sharp(arq).resize(n, n, { fit: 'fill' }).greyscale().raw().toBuffer();
    const m = mascaraVazia(PASSO);
    for (let i = 0; i < m.px.length; i++) m.px[i] = px[i]! > 127 ? 1 : 0;
    f.mascara = m;
  }
}

/** Máscara do boneco inteiro: o recorte, ou o contorno da IA (ou a união das partes, se ele for só uma caixa). */
export function mascaraDoBoneco(f: FotoSegmentada): Mascara {
  if (f.mascara) return f.mascara;
  const m = mascaraVazia(PASSO);
  if (f.boneco.length > 6) return preencherPoligono(m, f.boneco);
  for (const c of f.partes) preencherPoligono(m, c.pontos);
  return m;
}

export function caixaDoBoneco(f: FotoSegmentada): Caixa {
  const m = mascaraDoBoneco(f);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let j = 0; j < m.altura; j++) {
    for (let i = 0; i < m.largura; i++) {
      if (!m.px[j * m.largura + i]) continue;
      x0 = Math.min(x0, i); x1 = Math.max(x1, i + 1); y0 = Math.min(y0, j); y1 = Math.max(y1, j + 1);
    }
  }
  return x1 > x0 ? { x0: x0 * m.passo, y0: y0 * m.passo, x1: x1 * m.passo, y1: y1 * m.passo } : caixaDe(f.boneco.length ? f.boneco : [[0, 0], [GRADE, GRADE]]);
}

interface Rotulos { rot: Int16Array; poligonos: Mascara[] }
const cache = new WeakMap<FotoSegmentada, Rotulos>();

/** Rótulo de cada pixel do boneco: índice do contorno em `f.partes` + 1 (0 = fundo). */
export function rotular(f: FotoSegmentada): Rotulos {
  const pronto = cache.get(f);
  if (pronto) return pronto;
  const boneco = mascaraDoBoneco(f);
  const { largura: L, altura: A } = boneco;
  const poligonos = f.partes.map((c) => preencherPoligono(mascaraVazia(PASSO), c.pontos));
  const areas = poligonos.map((m) => m.px.reduce((s, v) => s + v, 0));
  const rot = new Int16Array(L * A);
  for (let p = 0; p < rot.length; p++) {
    if (!boneco.px[p]) continue;
    let melhor = -1;
    for (let k = 0; k < poligonos.length; k++) if (poligonos[k]!.px[p] && (melhor < 0 || areas[k]! < areas[melhor]!)) melhor = k;
    if (melhor >= 0) rot[p] = melhor + 1;
  }
  // Crescimento de região: o que ficou sem rótulo dentro do boneco herda o do vizinho (em ondas, como uma distância).
  if (poligonos.length) {
    let fila: number[] = [];
    for (let p = 0; p < rot.length; p++) if (rot[p]! > 0) fila.push(p);
    while (fila.length) {
      const prox: number[] = [];
      for (const p of fila) {
        const i = p % L, j = (p - i) / L;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= L || jj >= A) continue;
          const q = jj * L + ii;
          if (boneco.px[q] && rot[q] === 0) { rot[q] = rot[p]!; prox.push(q); }
        }
      }
      fila = prox;
    }
  }
  const r = { rot, poligonos };
  cache.set(f, r);
  return r;
}

/**
 * Pixels (centros, coordenadas 0–1000) de um contorno no boneco. A peça principal (`inclusivo`) também fica com as
 * peças que estão por cima dela (bico, olho): a largura do corpo passa por baixo delas.
 */
export function regiao(f: FotoSegmentada, c: ContornoParte, inclusivo = false): Ponto[] {
  const { rot, poligonos } = rotular(f);
  const k = f.partes.indexOf(c);
  const meu = poligonos[k];
  const m = mascaraDoBoneco(f);
  const pts: Ponto[] = [];
  for (let p = 0; p < rot.length; p++) {
    const dono = rot[p]!;
    if (!dono) continue;
    if (dono === k + 1 || (inclusivo && meu?.px[p])) {
      const i = p % m.largura, j = (p - i) / m.largura;
      pts.push([(i + 0.5) * m.passo, (j + 0.5) * m.passo]);
    }
  }
  return pts;
}

/** Mapa de rótulos convertido em ids (para o ajuste): 0 = fundo, -1 = boneco sem parte. */
export function idDoPixel(f: FotoSegmentada, p: number): string | undefined {
  const { rot } = rotular(f);
  const r = rot[p]!;
  return r > 0 ? f.partes[r - 1]!.id : undefined;
}
