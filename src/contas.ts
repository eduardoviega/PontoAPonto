// Acerto das contas de uma receita escrita pela IA (melhoria 3 do diagnóstico, 09/12/2026).
// Princípio do projeto: a IA cria, o código calcula. Nos bonecos de teste, 3 de 4 receitas livres caíram na forma
// básica por conta errada (total declarado com 1 a mais, carreira usando 28 pontos de uma de 24), e devolver o erro
// à IA não adiantava: ela repetia a mesma conta. Aqui o código refaz a aritmética antes de validar:
// 1. o total de cada carreira passa a ser o que as instruções produzem (o declarado é só a conta da IA);
// 2. se uma carreira usa poucos pontos a mais ou a menos que a anterior tem, o código põe ou tira pb soltos.
// Diferenças grandes (mais de 20% da carreira) são erro de desenho, não de conta: ficam para a IA corrigir.

import type { Carreira, Op } from './tipos.ts';
import { avaliarOps, instrucaoDe } from './ops.ts';

export interface ContasAcertadas {
  carreiras: Carreira[];
  /** Uma frase por acerto, em português (vai para o relatório da parte). */
  correcoes: string[];
}

/** Maior diferença (fração da carreira anterior) que ainda é tratada como erro de conta. */
export const LIMITE_ACERTO = 0.2;

/** Põe (delta > 0) ou tira (delta < 0) pb soltos de uma carreira, começando pelo fim. Sem pb suficientes, undefined. */
function ajustarPb(ops: readonly Op[], delta: number): Op[] | undefined {
  const novos = ops.map((o) => ({ ...o }) as Op);
  if (delta > 0) {
    const ultimo = [...novos].reverse().find((o) => o.op === 'pb');
    if (ultimo && ultimo.op === 'pb') ultimo.n += delta;
    else novos.push({ op: 'pb', n: delta });
    return novos;
  }
  let falta = -delta;
  for (let i = novos.length - 1; i >= 0 && falta > 0; i--) {
    const o = novos[i]!;
    if (o.op !== 'pb') continue;
    const tira = Math.min(o.n, falta);
    o.n -= tira;
    falta -= tira;
  }
  if (falta > 0) return undefined;
  const limpos = novos.filter((o) => !(o.op === 'pb' && o.n === 0));
  return limpos.length ? limpos : undefined;
}

export function acertarContas(carreiras: readonly Carreira[]): ContasAcertadas {
  const correcoes: string[] = [];
  const saida: Carreira[] = [];
  let anterior: number | undefined;
  for (const c of carreiras) {
    const rotulo = c.n === 0 ? 'Base' : `Carreira ${c.n}`;
    let ops = c.ops;
    const inicio = ops.some((o) => o.op === 'anel' || o.op === 'correntes');
    if (anterior !== undefined && !inicio) {
      const { consome } = avaliarOps(ops);
      const delta = anterior - consome;
      if (delta !== 0 && Math.abs(delta) <= Math.max(1, Math.round(anterior * LIMITE_ACERTO))) {
        const ajustadas = ajustarPb(ops, delta);
        if (ajustadas) {
          ops = ajustadas;
          correcoes.push(`${rotulo}: ${Math.abs(delta)} pb a ${delta > 0 ? 'mais' : 'menos'} para usar os ${anterior} pontos da carreira anterior.`);
        }
      }
    }
    const { produz } = avaliarOps(ops);
    if (produz !== c.total && produz > 0) correcoes.push(`${rotulo}: total corrigido de ${c.total} para ${produz}.`);
    const total = produz > 0 ? produz : c.total;
    const mudou = ops !== c.ops;
    saida.push({ ...c, ops, total, ...(mudou ? { instrucao: instrucaoDe(ops, c.alca) } : {}) });
    anterior = total;
  }
  return { carreiras: saida, correcoes };
}
