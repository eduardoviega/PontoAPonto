// Piloto na interface: semelhança do 3D com as fotos e ajuste automático, para um boneco com segmentação salva.
// Não chama a IA: usa a segmentação já gravada em resultados/piloto e as máscaras do recorte.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gerarFallback, gerarParte } from '../gerador.ts';
import { montarPrevia } from '../previa.ts';
import type { AnalisePartes } from '../tipos.ts';
import { ajustar, avaliar, quadrosDaFoto } from './ajuste.ts';
import { carregarMascaras } from './particao.ts';
import { converterSegmentacao, type Segmentacao } from './segmentacao.ts';

const PASTA = 'resultados/piloto';

/** Segmentação salva do boneco ("<boneco>-medido" usa a do original); sem ela, undefined (nada de IA aqui). */
export async function segmentacaoSalva(nome: string): Promise<Segmentacao | undefined> {
  const boneco = nome.replace(/-medido$/, '');
  if (!/^[a-z0-9-]+$/.test(boneco)) return undefined;
  const arq = join(PASTA, `${boneco}.segmentacao.json`);
  if (!existsSync(arq)) return undefined;
  const seg = converterSegmentacao(JSON.parse(readFileSync(arq, 'utf8')));
  await carregarMascaras(seg, boneco);
  return seg;
}

export interface Semelhanca {
  /** Nota geral (0–1): média das vistas de ½ silhueta + ½ média por peça. */
  nota: number;
  /** Silhueta inteira, média das vistas. */
  silhueta: number;
  /** Por peça: média nas vistas em que a foto mostra a peça. */
  porPeca: { id: string; nome: string; nota: number }[];
  vistas: { indice: number; vista: string; silhueta: number }[];
}

export function semelhanca(analise: AnalisePartes, seg: Segmentacao): Semelhanca {
  const ids = analise.partes.map((p) => p.id);
  const receitas = analise.partes.map((p) => (p.tipo === 'primitiva' ? gerarParte(p) : gerarFallback(p)));
  const r = avaliar(montarPrevia(analise.partes, receitas), quadrosDaFoto(seg, ids), ids);
  const soma = new Map<string, number[]>();
  for (const v of r.vistas) for (const [id, x] of Object.entries(v.porPeca)) soma.set(id, [...(soma.get(id) ?? []), x]);
  const media = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
  return {
    nota: r.nota,
    silhueta: media(r.vistas.map((v) => v.silhueta)),
    porPeca: analise.partes.filter((p) => soma.has(p.id)).map((p) => ({ id: p.id, nome: p.nome, nota: media(soma.get(p.id)!) })),
    vistas: r.vistas.map((v) => ({ indice: v.indice, vista: v.vista, silhueta: v.silhueta })),
  };
}

export function ajustarAsFotos(analise: AnalisePartes, seg: Segmentacao): { analise: AnalisePartes; antes: number; depois: number; passos: string[] } {
  const r = ajustar(analise, seg);
  return { analise: r.analise, antes: r.antes.nota, depois: r.depois.nota, passos: r.passos };
}
