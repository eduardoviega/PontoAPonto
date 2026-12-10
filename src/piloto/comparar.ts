// Piloto: compara o fluxo atual (IA dá as medidas) com o fluxo medido (IA só contorna, código mede).
// Nota de silhueta = interseção sobre união entre o contorno do boneco na foto e a silhueta do 3D na mesma vista.
// Uso: node --experimental-strip-types src/piloto/comparar.ts pou-8cm red-15cm patrick-20cm
// Grava resultados/piloto/<boneco>.medida.json, o projeto "<boneco>-medido" (abre na interface) e piloto.md.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gerarProjeto } from '../pipeline.ts';
import { lerProjetoSalvo, salvarProjeto } from '../projetos.ts';
import type { Previa } from '../previa.ts';
import type { AnalisePartes } from '../tipos.ts';
import { mascaraVazia, preencherPoligono } from './mascara.ts';
import { medirAnalise } from './medir.ts';
import type { Segmentacao } from './segmentacao.ts';
import { lerOuSegmentar, PASTA_PILOTO } from './segmentar.ts';
import { notaSilhueta, silhuetaDaPrevia, type Vista } from './silhueta.ts';

const VISTA_DA_FOTO: Record<string, Vista | undefined> = { frente: 'frente', costas: 'costas', 'lado-direito': 'lado', 'lado-esquerdo': 'lado' };

export function notas(seg: Segmentacao, previa: Previa): { foto: number; vista: string; nota: number }[] {
  const saida: { foto: number; vista: string; nota: number }[] = [];
  for (const f of seg.fotos) {
    const v = VISTA_DA_FOTO[f.vista];
    if (!v || f.boneco.length < 3) continue;
    // Contorno do boneco grosseiro (uma caixa): usa a união dos contornos das partes.
    const foto = mascaraVazia(4);
    if (f.boneco.length > 6) preencherPoligono(foto, f.boneco);
    else for (const c of f.partes) preencherPoligono(foto, c.pontos);
    saida.push({ foto: f.indice, vista: f.vista, nota: notaSilhueta(foto, silhuetaDaPrevia(previa, v), v) });
  }
  return saida;
}

const media = (xs: number[]): number => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const pct = (x: number): string => `${Math.round(x * 100)}%`;

const bonecos = process.argv.slice(2);
if (!bonecos.length) throw new Error('Informe os bonecos, ex.: pou-8cm red-15cm');
mkdirSync(PASTA_PILOTO, { recursive: true });
const linhas: string[] = ['# Piloto: medir a foto', '', '| Boneco | Vista | Atual (IA mede) | Medido (código mede) |', '|---|---|---|---|'];
const detalhes: string[] = [];
for (const boneco of bonecos) {
  const seg = await lerOuSegmentar(boneco);
  const salvo = lerProjetoSalvo(boneco);
  if (!salvo) throw new Error(`Sem projeto salvo de ${boneco} em resultados/projetos.`);
  const base: AnalisePartes = JSON.parse(readFileSync(join('resultados/visao', `${boneco}.partes.json`), 'utf8'));
  const { analise, notas: origem } = medirAnalise(seg, base);
  writeFileSync(join(PASTA_PILOTO, `${boneco}.medida.json`), JSON.stringify(analise, null, 1));
  // Também em resultados/visao, para a interface listar "<boneco>-medido" ao lado do original.
  writeFileSync(join('resultados/visao', `${boneco}-medido.partes.json`), JSON.stringify(analise, null, 1));
  const projeto = await gerarProjeto(analise, { titulo: `${boneco} (medido)` });
  salvarProjeto(`${boneco}-medido`, analise, projeto);

  const antes = notas(seg, salvo.projeto.previa);
  const depois = notas(seg, projeto.previa);
  antes.forEach((a, i) => linhas.push(`| ${boneco} | ${a.foto}: ${a.vista} | ${pct(a.nota)} | ${pct(depois[i]!.nota)} |`));
  linhas.push(`| **${boneco}** | **média** | **${pct(media(antes.map((x) => x.nota)))}** | **${pct(media(depois.map((x) => x.nota)))}** |`);
  detalhes.push('', `## ${boneco}`, '', ...origem.map((n) => `- ${n}`));
  console.log(`${boneco}: atual ${pct(media(antes.map((x) => x.nota)))} → medido ${pct(media(depois.map((x) => x.nota)))}`);
}
writeFileSync(join(PASTA_PILOTO, 'piloto.md'), [...linhas, ...detalhes, ''].join('\n'));
console.log(readFileSync(join(PASTA_PILOTO, 'piloto.md'), 'utf8'));
