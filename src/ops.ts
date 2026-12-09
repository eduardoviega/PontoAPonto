// Contagem e texto das operações de uma carreira.

import type { Carreira, Op } from './tipos.ts';

export interface Contagem {
  consome: number;
  produz: number;
}

export function avaliarOp(op: Op): Contagem {
  switch (op.op) {
    case 'anel':
      return { consome: 0, produz: op.pontos };
    case 'correntes':
      return { consome: 0, produz: 2 * op.n - 3 };
    case 'pb':
      return { consome: op.n, produz: op.n };
    case 'aum':
      return { consome: op.n, produz: 2 * op.n };
    case 'dim':
      return { consome: 2 * op.n, produz: op.n };
    case 'varios':
      return { consome: 1, produz: op.n };
    case 'rep': {
      const c = avaliarOps(op.seq);
      return { consome: c.consome * op.vezes, produz: c.produz * op.vezes };
    }
  }
}

export function avaliarOps(ops: readonly Op[]): Contagem {
  let consome = 0;
  let produz = 0;
  for (const op of ops) {
    const c = avaliarOp(op);
    consome += c.consome;
    produz += c.produz;
  }
  return { consome, produz };
}

export function opParaTexto(op: Op): string {
  switch (op.op) {
    case 'anel':
      return `${op.pontos} pb no anel mágico`;
    case 'correntes':
      return `${op.n} correntes`;
    case 'pb':
      return `${op.n} pb`;
    case 'aum':
      return `${op.n} aum`;
    case 'dim':
      return `${op.n} dim`;
    case 'varios':
      return `${op.n} pb no mesmo ponto`;
    case 'rep':
      return `(${opsParaTexto(op.seq)}) x${op.vezes}`;
  }
}

export function opsParaTexto(ops: readonly Op[]): string {
  return ops.map(opParaTexto).join(', ');
}

export function instrucaoDe(ops: readonly Op[], alca?: Carreira['alca']): string {
  const texto = opsParaTexto(ops);
  return alca === 'tras' ? `pela alça de trás: ${texto}` : texto;
}
