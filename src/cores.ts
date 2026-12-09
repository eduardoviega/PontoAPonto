// Cores por carreira (item 7): a cor é um campo da carreira, e não só uma nota de texto.
// - As primitivas recebem as cores das `faixas` da parte (ex.: metade de baixo bege, de cima marrom).
// - As partes livres podem trazer a cor de cada carreira escrita pela IA.
// Com isso a receita avisa onde trocar o fio, a prévia 3D mostra as trocas e os materiais estimam
// quantos metros de linha cada cor precisa.

import type { Carreira, Parte, Receita } from './tipos.ts';

/** Cor de cada carreira (a cor vale da carreira em que aparece até a próxima troca). */
export function coresDasCarreiras(r: Pick<Receita, 'carreiras' | 'cor'>): string[] {
  let atual = r.cor;
  return r.carreiras.map((c) => (atual = c.cor ?? atual));
}

/**
 * Marca a cor nas carreiras a partir das faixas da parte, pela posição ao longo da peça
 * (carreira 1 = 0, última = 1). Só marca onde a cor muda. Não mexe em receitas que já têm cores.
 */
export function aplicarFaixas(carreiras: Carreira[], parte: Pick<Parte, 'cor' | 'faixas'>): Carreira[] {
  if (!parte.faixas?.length || carreiras.some((c) => c.cor)) return carreiras;
  const numeradas = carreiras.filter((c) => c.n > 0);
  const ultima = Math.max(1, numeradas.length - 1);
  let anterior = parte.cor;
  return carreiras.map((c) => {
    if (c.n === 0) return c; // a base de correntes segue a cor da carreira 1
    const pos = numeradas.indexOf(c) / ultima;
    const faixa = [...parte.faixas!].reverse().find((f) => f.de <= pos + 1e-9);
    const cor = faixa?.cor ?? parte.cor;
    if (cor === anterior) return c;
    anterior = cor;
    return { ...c, cor };
  });
}

/** Fio gasto por ponto baixo: ~2,5 cm na tensão de 3 pontos/cm (estimativa; cresce com pontos mais largos). */
export const fioPorPontoCm = (pontosPorCm: number): number => 7.5 / pontosPorCm;
/** Folga para arremates, costura e trocas de cor. */
export const FOLGA_FIO = 1.2;

/** Metros de linha por cor, somando todas as partes (com as quantidades). Arredonda para cima. */
export function metrosPorCor(receitas: readonly Receita[]): Map<string, number> {
  const cm = new Map<string, number>();
  for (const r of receitas) {
    const cores = coresDasCarreiras(r);
    const porPonto = fioPorPontoCm(r.tensao.pontosPorCm);
    r.carreiras.forEach((c, i) => {
      const cor = cores[i]!;
      cm.set(cor, (cm.get(cor) ?? 0) + c.total * porPonto * r.quantidade);
    });
  }
  return new Map([...cm].map(([cor, x]) => [cor, Math.max(1, Math.ceil((x * FOLGA_FIO) / 100))]));
}
