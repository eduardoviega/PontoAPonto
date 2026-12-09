// Estimativa de medidas a partir de uma receita (base da checagem de tamanho do validador).

import type { Receita } from './tipos.ts';

export interface Medidas {
  carreiras: number;
  pontosMax: number;
  circunferenciaMaxCm: number;
  /** Diâmetro equivalente (para o oval, é a circunferência dividida por π). */
  diametroMaxCm: number;
  /** Quanto a peça "anda" pela superfície: nº de carreiras × altura da carreira. */
  comprimentoSuperficieCm: number;
}

export function estimarMedidas(r: Receita): Medidas {
  const carreiras = r.carreiras.filter((c) => c.n > 0);
  const pontosMax = Math.max(...carreiras.map((c) => c.total));
  const circunferenciaMaxCm = pontosMax / r.tensao.pontosPorCm;
  return {
    carreiras: carreiras.length,
    pontosMax,
    circunferenciaMaxCm,
    diametroMaxCm: circunferenciaMaxCm / Math.PI,
    comprimentoSuperficieCm: carreiras.length * r.tensao.alturaCarreiraCm,
  };
}
