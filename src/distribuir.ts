// Distribui aumentos ou diminuições o mais uniformemente possível numa carreira.
//   distribuir(12, 6, 'aum')  → (1 pb, 1 aum) x6
//   distribuir(10, 3, 'aum')  → (2 pb, 1 aum) x2, (1 pb, 1 aum)  … (soma sempre fecha)
// `escalonar` divide o primeiro intervalo entre o início e o fim da carreira,
// para que os aumentos não se empilhem (evita a peça ficar com cara de hexágono).

import type { Op } from './tipos.ts';

export type TipoMudanca = 'aum' | 'dim';

export function distribuir(pontos: number, mudancas: number, tipo: TipoMudanca, escalonar = false): Op[] {
  if (!Number.isInteger(pontos) || pontos <= 0) throw new Error(`pontos inválidos: ${pontos}`);
  if (!Number.isInteger(mudancas) || mudancas < 0) throw new Error(`nº de ${tipo} inválido: ${mudancas}`);
  if (mudancas === 0) return [{ op: 'pb', n: pontos }];

  const custo = tipo === 'aum' ? 1 : 2; // pontos da carreira anterior gastos por mudança
  const livres = pontos - custo * mudancas;
  if (livres < 0) {
    throw new Error(`não cabem ${mudancas} ${tipo} em ${pontos} pontos`);
  }

  // Intervalos de pb antes de cada mudança, espalhando o resto (Bresenham).
  const base = Math.floor(livres / mudancas);
  const resto = livres % mudancas;
  const intervalos: number[] = [];
  for (let j = 0; j < mudancas; j++) {
    const extra = Math.floor(((j + 1) * resto) / mudancas) - Math.floor((j * resto) / mudancas);
    intervalos.push(base + extra);
  }

  let pbFinal = 0;
  const primeiro = intervalos[0] ?? 0;
  if (escalonar && primeiro >= 2) {
    const antes = Math.floor(primeiro / 2);
    intervalos[0] = antes;
    pbFinal = primeiro - antes;
  }

  // Compacta intervalos iguais consecutivos em repetições.
  const ops: Op[] = [];
  let i = 0;
  while (i < intervalos.length) {
    const g = intervalos[i] as number;
    let vezes = 1;
    while (i + vezes < intervalos.length && intervalos[i + vezes] === g) vezes++;
    ops.push(...unidade(g, tipo, vezes));
    i += vezes;
  }
  if (pbFinal > 0) ops.push({ op: 'pb', n: pbFinal });
  return ops;
}

function unidade(pbAntes: number, tipo: TipoMudanca, vezes: number): Op[] {
  if (pbAntes === 0) return [{ op: tipo, n: vezes }];
  const seq: Op[] = [{ op: 'pb', n: pbAntes }, { op: tipo, n: 1 }];
  return vezes === 1 ? seq : [{ op: 'rep', seq, vezes }];
}
