// Receita → texto em português (markdown).

import type { Carreira, Detalhe, Dimensoes, Receita } from './tipos.ts';
import { coresDasCarreiras, metrosPorCor } from './cores.ts';
import { completarDetalhe } from './detalhes.ts';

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
  perfil: 'diâmetros de baixo para cima',
};

const fmt = (x: number): string => x.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

function linhaDimensoes(d: Dimensoes): string {
  return (Object.keys(NOME_DIMENSAO) as (keyof Dimensoes)[])
    .filter((k) => d[k] !== undefined)
    .map((k) => {
      const v = d[k];
      return Array.isArray(v) ? `${NOME_DIMENSAO[k]} ${v.map(fmt).join(' / ')} cm` : `${NOME_DIMENSAO[k]} ${fmt(v as number)} cm`;
    })
    .join(', ');
}

/**
 * Junta carreiras seguidas idênticas: "Carreiras 7–12: 36 pb [36]".
 * Com `corDaParte`, marca onde trocar o fio (uma troca de cor nunca fica no meio de um grupo).
 */
export function linhasCarreiras(carreiras: readonly Carreira[], corDaParte?: string): string[] {
  const linhas: string[] = [];
  let corAtual = corDaParte;
  const troca = (c: Carreira): string => {
    if (!c.cor || c.cor === corAtual) return '';
    const primeira = carreiras.indexOf(c) === 0;
    corAtual = c.cor;
    return primeira ? ` · **comece com o fio ${c.cor}**` : ` · **troque para o fio ${c.cor}** (na última laçada da carreira anterior)`;
  };
  let i = 0;
  while (i < carreiras.length) {
    const c = carreiras[i] as Carreira;
    if (c.n === 0) {
      linhas.push(`- **Base:** ${c.instrucao}.${troca(c)}`);
      i++;
      continue;
    }
    let j = i;
    while (
      j + 1 < carreiras.length &&
      !c.obs &&
      !carreiras[j + 1]!.obs &&
      !(carreiras[j + 1]!.cor && carreiras[j + 1]!.cor !== (c.cor ?? corAtual)) &&
      carreiras[j + 1]!.instrucao === c.instrucao &&
      carreiras[j + 1]!.total === c.total
    ) {
      j++;
    }
    const fim = carreiras[j] as Carreira;
    const rotulo = j > i ? `Carreiras ${c.n}–${fim.n}` : `Carreira ${c.n}`;
    const obs = c.obs ? ` _${c.obs}_` : '';
    linhas.push(`- **${rotulo}:** ${c.instrucao} [${c.total}]${troca(c)}${obs}`);
    i = j + 1;
  }
  return linhas;
}

/** "bege → marrom" (cores na ordem em que aparecem), ou a cor única. */
export function coresDaReceita(r: Pick<Receita, 'carreiras' | 'cor'>): string {
  const cores = coresDasCarreiras(r).filter((c, i, a) => i === 0 || c !== a[i - 1]);
  return cores.length > 1 ? `cores: ${cores.join(' → ')}` : `cor: ${r.cor}`;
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
    `_${r.forma}${r.achatada ? ' achatada' : ''}, ${linhaDimensoes(r.dimensoesCm)} · ${coresDaReceita(r)} · ${ORIGEM[r.origem]}_`,
    '',
    ...linhasCarreiras(r.carreiras, r.cor),
    '',
    ...r.notas.map((n) => `> ${n}`),
  ].join('\n');
}

const NOME_MATERIAL: Record<Detalhe['material'], string> = {
  'olho-de-seguranca': 'Olhos de segurança',
  bordado: 'Linha para bordar',
  feltro: 'Feltro',
  botao: 'Botões',
};

/** Linhas de materiais dos detalhes, agrupadas por material. */
export function materiaisDosDetalhes(detalhes: readonly Detalhe[]): string[] {
  const porMaterial = new Map<Detalhe['material'], string[]>();
  for (const d of detalhes) {
    const tam = d.material === 'olho-de-seguranca' || d.material === 'botao' ? `${fmt(d.tamanhoCm * 10)} mm` : `~${fmt(d.tamanhoCm)} cm`;
    const c = completarDetalhe(d);
    const extras = c.camadas.length ? ` + ${c.camadas.map((x) => x.cor).join(', ')}` : '';
    const item = d.material === 'bordado' ? `${c.cor}${extras} (${d.nome})` : `${d.quantidade} × ${tam} ${c.cor}${extras} (${d.nome})`;
    porMaterial.set(d.material, [...(porMaterial.get(d.material) ?? []), item]);
  }
  return [...porMaterial].map(([m, itens]) => `- ${NOME_MATERIAL[m]}: ${itens.join('; ')}`);
}

export function livroDeReceitas(titulo: string, receitas: readonly Receita[], detalhes: readonly Detalhe[] = []): string {
  const metros = metrosPorCor(receitas);
  const t = receitas[0]?.tensao;
  return [
    `# ${titulo}`,
    '',
    '## Materiais',
    `- Linha de algodão (estimativa, já com folga): ${[...metros].map(([cor, m]) => `${cor} ~${m} m`).join(', ')}`,
    '- Agulha de crochê compatível com a linha (ex.: 2,5 mm), agulha de tapeçaria, fibra para enchimento, marcador de ponto',
    ...materiaisDosDetalhes(detalhes),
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
