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
import { ajustar, avaliar, quadrosDaFoto } from './ajuste.ts';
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
const linhas: string[] = ['# Piloto: medir a foto', '', 'Silhueta inteira (interseção/união com o contorno do boneco na foto):', '',
  '| Boneco | Vista | Atual (IA mede) | Medido (código mede) | Medido e ajustado |', '|---|---|---|---|---|'];
const porPeca: string[] = ['', 'Por peça (média das vistas; ½ silhueta + ½ média das peças, cada peça comparada com o próprio contorno):', '',
  '| Boneco | Atual | Medido | Medido e ajustado |', '|---|---|---|---|'];
const detalhes: string[] = [];
for (const boneco of bonecos) {
  const seg = await lerOuSegmentar(boneco);
  const salvo = lerProjetoSalvo(boneco);
  if (!salvo) throw new Error(`Sem projeto salvo de ${boneco} em resultados/projetos.`);
  const base: AnalisePartes = JSON.parse(readFileSync(join('resultados/visao', `${boneco}.partes.json`), 'utf8'));
  const { analise: medida, notas: origem } = medirAnalise(seg, base);
  writeFileSync(join(PASTA_PILOTO, `${boneco}.medida.json`), JSON.stringify(medida, null, 1));
  // Etapa 4: o código confere cada peça com a foto e ajusta formato e posição.
  const aj = ajustar(medida, seg);
  const analise = aj.analise;
  writeFileSync(join(PASTA_PILOTO, `${boneco}.ajustada.json`), JSON.stringify(analise, null, 1));
  // Também em resultados/visao, para a interface listar "<boneco>-medido" ao lado do original.
  writeFileSync(join('resultados/visao', `${boneco}-medido.partes.json`), JSON.stringify(analise, null, 1));
  const projeto = await gerarProjeto(analise, { titulo: `${boneco} (medido)` });
  salvarProjeto(`${boneco}-medido`, analise, projeto);

  const antes = notas(seg, salvo.projeto.previa);
  const soMedido = notas(seg, (await gerarProjeto(medida)).previa);
  const depois = notas(seg, projeto.previa);
  antes.forEach((a, i) => linhas.push(`| ${boneco} | ${a.foto}: ${a.vista} | ${pct(a.nota)} | ${pct(soMedido[i]!.nota)} | ${pct(depois[i]!.nota)} |`));
  const m = (xs: { nota: number }[]): string => pct(media(xs.map((x) => x.nota)));
  linhas.push(`| **${boneco}** | **média** | **${m(antes)}** | **${m(soMedido)}** | **${m(depois)}** |`);
  // Nota por peça do fluxo atual: os ids da leitura antiga são os mesmos.
  const idsAtual = salvo.analise.partes.map((p) => p.id);
  const atualPorPeca = avaliar(salvo.projeto.previa, quadrosDaFoto(seg, idsAtual), idsAtual).nota;
  porPeca.push(`| ${boneco} | ${pct(atualPorPeca)} | ${pct(aj.antes.nota)} | ${pct(aj.depois.nota)} |`);
  detalhes.push('', `## ${boneco}`, '', 'Medida:', '', ...origem.map((n) => `- ${n}`), '', `Ajuste (${aj.passos.length} mudanças aceitas):`, '',
    ...aj.passos.map((n) => `- ${n}`), '', 'Por peça depois do ajuste:', '',
    ...aj.depois.vistas.map((v) => `- foto ${v.indice} (${v.vista}): silhueta ${pct(v.silhueta)}; ${Object.entries(v.porPeca).map(([k, x]) => `${k} ${pct(x)}`).join(', ')}`));
  console.log(`${boneco}: silhueta atual ${m(antes)} → medido ${m(soMedido)} → ajustado ${m(depois)}; por peça ${pct(atualPorPeca)} → ${pct(aj.antes.nota)} → ${pct(aj.depois.nota)}`);
}
writeFileSync(join(PASTA_PILOTO, 'piloto.md'), [...linhas, ...porPeca, ...detalhes, ''].join('\n'));
console.log(readFileSync(join(PASTA_PILOTO, 'piloto.md'), 'utf8'));
