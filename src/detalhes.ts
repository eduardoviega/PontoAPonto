// Detalhes completos: formato, medidas, giro e camadas, com o que falta deduzido de forma explícita.
// A visão nova manda tudo; análises antigas (ou editadas à mão) podem não ter formato nem camadas.
// O que for deduzido fica listado em `deducoes`, para o diagnóstico mostrar que é suposição do código.

import type { CamadaDetalhe, Detalhe, FormaDetalhe } from './tipos.ts';

export interface DetalheCompleto extends Detalhe {
  forma: FormaDetalhe;
  larguraCm: number;
  rotacaoGraus: number;
  camadas: CamadaDetalhe[];
  /** O que não veio da análise e foi deduzido aqui. */
  deducoes: string[];
}

const semAcento = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Formato provável pelo nome, para análises que não dizem a forma. */
export function formaPeloNome(nome: string): FormaDetalhe {
  const n = semAcento(nome);
  if (/sobrancelh/.test(n)) return /zangad|brav|raiva|furios|irritad/.test(n) ? 'v' : 'linha';
  if (/boca|sorriso|cilio|sorrindo/.test(n)) return 'arco';
  if (/dente|listra|linha|risco|costura|bigode|traco|contorno|ruga/.test(n)) return 'linha';
  if (/mancha|bochecha|blush|faixa/.test(n)) return 'oval';
  return 'circulo';
}

/** "preto e branco", "preto/branco", "preto com brilho branco" → ['preto', 'branco']. */
export function separarCores(cor: string): string[] {
  return cor
    .split(/\s+e\s+|\s+com\s+(?:brilho\s+|detalhe\s+)?|[\/,+&]/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** Largura padrão de cada formato, em frações do tamanho (traço fino nas linhas). */
const LARGURA_PADRAO: Record<FormaDetalhe, number> = { circulo: 1, oval: 0.6, arco: 0.15, linha: 0.15, v: 0.18 };

export function completarDetalhe(d: Detalhe): DetalheCompleto {
  const deducoes: string[] = [];
  let forma = d.forma;
  if (!forma) {
    forma = formaPeloNome(`${d.nome} ${d.id}`);
    if (forma !== 'circulo') deducoes.push(`formato "${forma}" deduzido do nome`);
  }
  const larguraCm = forma === 'circulo' ? d.tamanhoCm : d.larguraCm ?? Math.max(0.1, Number((d.tamanhoCm * LARGURA_PADRAO[forma]).toFixed(2)));
  if (forma !== 'circulo' && d.larguraCm === undefined) deducoes.push(`largura ${larguraCm} cm deduzida`);

  let cor = d.cor;
  let camadas = d.camadas ?? [];
  const cores = separarCores(d.cor);
  if (cores.length > 1 && camadas.length === 0) {
    // Cor composta sem camadas (análise antiga): a primeira é o fundo; as outras viram brilhos/pupilas pequenas.
    cor = cores[0]!;
    camadas = cores.slice(1, 4).map((c, i) => ({ cor: c, tamanhoRel: 0.28, dx: i === 0 ? -0.15 : 0.12, dy: i === 0 ? 0.2 : -0.12 }));
    deducoes.push(`"${d.cor}" separado em fundo ${cor} + ${camadas.map((c) => c.cor).join(', ')} por cima`);
  }
  return { ...d, cor, forma, larguraCm, rotacaoGraus: d.rotacaoGraus ?? 0, camadas, deducoes };
}

const NOME_FORMA: Record<FormaDetalhe, string> = { circulo: 'círculo', oval: 'oval', arco: 'arco', linha: 'linha', v: 'V' };
const cm = (v: number): string => `${Number(v.toFixed(1)).toString().replace('.', ',')} cm`;

/** "arco de 1,6 × 0,2 cm" / "círculo de 0,8 cm", para a montagem e o diagnóstico. */
export function descreverFormato(d: DetalheCompleto): string {
  const medida = d.forma === 'circulo' ? cm(d.tamanhoCm) : `${cm(d.tamanhoCm).replace(' cm', '')} × ${cm(d.larguraCm)}`;
  const giro = d.rotacaoGraus ? `, inclinado ${d.rotacaoGraus}°` : '';
  const camadas = d.camadas.length ? `, com ${d.camadas.map((c) => c.cor).join(' e ')} por cima` : '';
  return `${NOME_FORMA[d.forma]} de ${medida}${giro}${camadas}`;
}
