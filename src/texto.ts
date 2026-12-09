// Receita → texto em português (markdown).

import type { Carreira, Dimensoes, Receita } from './tipos.ts';

export const LEGENDA = [
  '**Abreviações:** pb = ponto baixo · aum = aumento (2 pb no mesmo ponto) · ' +
    'dim = diminuição invisível · pbx = ponto baixíssimo · (…) xN = repita N vezes · [n] = total de pontos.',
  'Trabalhe em espiral, sem fechar as carreiras; use um marcador no primeiro ponto.',
].join('\n');

const NOME_DIMENSAO: Record<keyof Dimensoes, string> = {
  diametro: 'diâmetro',
  altura: 'altura',
  comprimento: 'comprimento',
  largura: 'largura',
};

const fmt = (x: number): string => x.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

function linhaDimensoes(d: Dimensoes): string {
  return (Object.keys(NOME_DIMENSAO) as (keyof Dimensoes)[])
    .filter((k) => d[k] !== undefined)
    .map((k) => `${NOME_DIMENSAO[k]} ${fmt(d[k] as number)} cm`)
    .join(', ');
}

/** Junta carreiras seguidas idênticas: "Carreiras 7–12: 36 pb [36]". */
export function linhasCarreiras(carreiras: readonly Carreira[]): string[] {
  const linhas: string[] = [];
  let i = 0;
  while (i < carreiras.length) {
    const c = carreiras[i] as Carreira;
    if (c.n === 0) {
      linhas.push(`- **Base:** ${c.instrucao}.`);
      i++;
      continue;
    }
    let j = i;
    while (
      j + 1 < carreiras.length &&
      !c.obs &&
      !carreiras[j + 1]!.obs &&
      carreiras[j + 1]!.instrucao === c.instrucao &&
      carreiras[j + 1]!.total === c.total
    ) {
      j++;
    }
    const fim = carreiras[j] as Carreira;
    const rotulo = j > i ? `Carreiras ${c.n}–${fim.n}` : `Carreira ${c.n}`;
    const obs = c.obs ? ` _${c.obs}_` : '';
    linhas.push(`- **${rotulo}:** ${c.instrucao} [${c.total}]${obs}`);
    i = j + 1;
  }
  return linhas;
}

const ORIGEM: Record<Receita['origem'], string> = {
  gerador: 'gerada por cálculo',
  ia: 'escrita pela IA e validada',
  fallback: 'aproximada por forma básica',
};

export function receitaParaMarkdown(r: Receita): string {
  const qtd = r.quantidade > 1 ? ` (faça ${r.quantidade})` : '';
  return [
    `### ${r.nome[0]?.toUpperCase()}${r.nome.slice(1)}${qtd}`,
    `_${r.forma}, ${linhaDimensoes(r.dimensoesCm)} · cor: ${r.cor} · ${ORIGEM[r.origem]}_`,
    '',
    ...linhasCarreiras(r.carreiras),
    '',
    ...r.notas.map((n) => `> ${n}`),
  ].join('\n');
}

export function livroDeReceitas(titulo: string, receitas: readonly Receita[]): string {
  const cores = [...new Set(receitas.map((r) => r.cor))];
  const t = receitas[0]?.tensao;
  return [
    `# ${titulo}`,
    '',
    '## Materiais',
    `- Linha de algodão nas cores: ${cores.join(', ')}`,
    '- Agulha de crochê compatível com a linha (ex.: 2,5 mm), agulha de tapeçaria, fibra para enchimento, marcador de ponto',
    t ? `- Tensão considerada: ${fmt(t.pontosPorCm)} pontos por cm, ${fmt(t.alturaCarreiraCm)} cm por carreira` : '',
    '',
    LEGENDA,
    '',
    '## Partes',
    '',
    receitas.map(receitaParaMarkdown).join('\n\n'),
    '',
  ].join('\n');
}
