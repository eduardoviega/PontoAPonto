// Validador de consistência (parte 1 do validador da Junção B).
// Confere a aritmética: cada carreira consome exatamente os pontos da anterior
// e o total declarado bate com o que as operações produzem.
// As mensagens são em português porque vão voltar para a IA no loop de correção.
// A checagem de forma/tamanho fica em tamanho.ts; validador.ts junta as duas.

import type { Carreira, Op } from './tipos.ts';
import { avaliarOps } from './ops.ts';

export function validarConsistencia(carreiras: readonly Carreira[]): string[] {
  const erros: string[] = [];
  if (carreiras.length === 0) return ['A receita não tem carreiras.'];

  let anterior: Carreira | undefined;
  carreiras.forEach((c, idx) => {
    const rotulo = c.n === 0 ? 'Base' : `Carreira ${c.n}`;
    const esperadoN = idx === 0 ? (c.n === 0 ? 0 : 1) : (anterior as Carreira).n + 1;
    if (c.n !== esperadoN) erros.push(`${rotulo}: numeração fora de ordem (esperado ${esperadoN}).`);
    if (c.ops.length === 0) {
      erros.push(`${rotulo}: carreira sem instruções.`);
      anterior = c;
      return;
    }

    erros.push(...validarOps(c.ops, rotulo, idx === 0));

    const { consome, produz } = avaliarOps(c.ops);
    const disponivel = anterior ? anterior.total : 0;
    if (consome !== disponivel) {
      erros.push(
        idx === 0
          ? `${rotulo}: a primeira carreira deve começar com anel mágico ou correntes, mas consome ${consome} pontos.`
          : `${rotulo}: as instruções usam ${consome} pontos, mas a carreira anterior tem ${disponivel}.`,
      );
    }
    if (produz !== c.total) {
      erros.push(`${rotulo}: as instruções resultam em ${produz} pontos, mas o total declarado é ${c.total}.`);
    }
    if (c.total <= 0) erros.push(`${rotulo}: total de pontos deve ser positivo.`);
    anterior = c;
  });
  return erros;
}

function validarOps(ops: readonly Op[], rotulo: string, primeira: boolean): string[] {
  const erros: string[] = [];
  const inicio = ops.some((o) => o.op === 'anel' || o.op === 'correntes');
  if (inicio && (!primeira || ops.length !== 1)) {
    erros.push(`${rotulo}: anel mágico/correntes só podem aparecer sozinhos na primeira carreira.`);
  }
  const visitar = (lista: readonly Op[]): void => {
    for (const o of lista) {
      const valor = o.op === 'anel' ? o.pontos : o.op === 'rep' ? o.vezes : o.n;
      if (!Number.isInteger(valor) || valor < 1) erros.push(`${rotulo}: quantidade inválida em "${o.op}" (${valor}).`);
      if (o.op === 'correntes' && o.n < 3) erros.push(`${rotulo}: a corrente de base precisa de pelo menos 3 correntes.`);
      if (o.op === 'varios' && o.n < 2) erros.push(`${rotulo}: "pb no mesmo ponto" precisa de pelo menos 2.`);
      if (o.op === 'rep') {
        if (o.seq.length === 0) erros.push(`${rotulo}: repetição vazia.`);
        visitar(o.seq);
      }
    }
  };
  visitar(ops);
  return erros;
}
