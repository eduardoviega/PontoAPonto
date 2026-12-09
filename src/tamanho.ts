// Validador de forma/tamanho (parte 2 do validador da Junção B).
// Compara as medidas estimadas da receita (src/medidas.ts) com as dimensões pedidas para a parte.
// Usa o mesmo modelo geométrico do gerador, então as receitas do gerador sempre passam;
// o alvo principal são as receitas que a IA escreve para as partes livres.
// As mensagens são em português e dizem a faixa aceitável, porque voltam para a IA no loop de correção.

import type { Forma, Parte, Receita } from './tipos.ts';
import { ABERTO_PADRAO, dimensoesDeCalculo, superficieDoPerfil } from './gerador.ts';
import { estimarMedidas } from './medidas.ts';

export interface OpcoesTamanho {
  /** Desvio relativo aceito para partes primitivas. Padrão: 0,2 (20%). */
  toleranciaPrimitiva?: number;
  /** Desvio relativo aceito para partes livres (a forma real foge da primitiva). Padrão: 0,35. */
  toleranciaLivre?: number;
}

/** Folgas mínimas: meio grupo de aumentos na circunferência e 2 carreiras no comprimento. */
const FOLGA_MIN_PONTOS = 6;
const FOLGA_MIN_CARREIRAS = 2;
/** Uma peça fechada termina com poucos pontos para puxar o fio (o oval termina na forma da carreira 1). */
const FECHAMENTO_MAX_PONTOS = 12;

export interface AlvoTamanho {
  forma: Forma;
  aberto: boolean;
  /** Circunferência máxima esperada, em cm. */
  circunferenciaCm: number;
  /** Comprimento esperado ao longo da superfície (da 1ª à última carreira), em cm. */
  superficieCm: number;
  /** Máximo de pontos aceito na última carreira se a peça for fechada. */
  fechamentoMaxPontos: number;
}

const formaDe = (p: Parte): Forma => (p.tipo === 'primitiva' ? p.forma : p.formaMaisProxima);

/** Medidas que a parte deveria ter, pelo mesmo modelo geométrico do gerador. */
export function alvoDaParte(parte: Parte, pontosPorCm: number): AlvoTamanho {
  const forma = formaDe(parte);
  // A esfera do gerador é sempre fechada.
  const aberto = forma === 'esfera' ? false : parte.achatada ? true : (parte.aberto ?? ABERTO_PADRAO[forma]);
  const calc = dimensoesDeCalculo(parte);
  const { diametro = 0, altura = 0, comprimento = 0, largura = 0 } = calc;
  const fundo = diametro / 2; // raio do disco do fundo/tampa
  switch (forma) {
    case 'esfera':
      return { forma, aberto, circunferenciaCm: Math.PI * diametro, superficieCm: (Math.PI * diametro) / 2, fechamentoMaxPontos: FECHAMENTO_MAX_PONTOS };
    case 'cilindro':
      return {
        forma, aberto, circunferenciaCm: Math.PI * diametro,
        superficieCm: fundo + altura + (aberto ? 0 : fundo),
        fechamentoMaxPontos: FECHAMENTO_MAX_PONTOS,
      };
    case 'cone':
      return {
        forma, aberto, circunferenciaCm: Math.PI * diametro,
        superficieCm: Math.hypot(altura, fundo) + (aberto ? 0 : fundo),
        fechamentoMaxPontos: FECHAMENTO_MAX_PONTOS,
      };
    case 'perfil': {
      const perfil = calc.perfil ?? [];
      return {
        forma, aberto, circunferenciaCm: Math.PI * Math.max(0, ...perfil),
        superficieCm: superficieDoPerfil(altura, perfil, aberto),
        fechamentoMaxPontos: FECHAMENTO_MAX_PONTOS,
      };
    }
    case 'oval': {
      const reto = Math.max(0, comprimento - largura);
      return {
        forma, aberto,
        // Dois lados retos + duas pontas semicirculares.
        circunferenciaCm: 2 * reto + Math.PI * largura,
        // Fechado: meia volta pela altura, mas nunca menos que crescer e diminuir a largura.
        superficieCm: aberto ? largura / 2 + altura : Math.max((Math.PI * altura) / 2, largura),
        fechamentoMaxPontos: Math.round(2 * reto * pontosPorCm) + FECHAMENTO_MAX_PONTOS,
      };
    }
  }
}

const cm = (x: number): string => x.toFixed(1).replace('.', ',');

/** Faixa inteira [min, max] em torno de `esperado`. */
function faixa(esperado: number, tolerancia: number, folgaMin: number): [number, number] {
  const folga = Math.max(esperado * tolerancia, folgaMin);
  return [Math.max(1, Math.ceil(esperado - folga)), Math.floor(esperado + folga)];
}

/** Confere se a receita tem o tamanho e o formato pedidos para a parte. Lista vazia = ok. */
export function validarTamanho(receita: Receita, parte: Parte, opcoes: OpcoesTamanho = {}): string[] {
  if (!receita.carreiras.some((c) => c.n > 0)) return ['A receita não tem carreiras para medir.'];
  const t = receita.tensao;
  const tol = parte.tipo === 'livre' ? (opcoes.toleranciaLivre ?? 0.35) : (opcoes.toleranciaPrimitiva ?? 0.2);
  const alvo = alvoDaParte(parte, t.pontosPorCm);
  const m = estimarMedidas(receita);
  const erros: string[] = [];

  const pontosEsperados = alvo.circunferenciaCm * t.pontosPorCm;
  const [pMin, pMax] = faixa(pontosEsperados, tol, FOLGA_MIN_PONTOS);
  if (m.pontosMax < pMin || m.pontosMax > pMax) {
    erros.push(
      `Tamanho: a carreira mais larga tem ${m.pontosMax} pontos (${cm(m.circunferenciaMaxCm)} cm de circunferência), ` +
        `mas a parte pede cerca de ${Math.round(pontosEsperados)} pontos (${cm(alvo.circunferenciaCm)} cm). ` +
        `${m.pontosMax < pMin ? 'Aumente mais' : 'Aumente menos'}: o máximo deve ficar entre ${pMin} e ${pMax} pontos.`,
    );
  }

  const carreirasEsperadas = alvo.superficieCm / t.alturaCarreiraCm;
  const [cMin, cMax] = faixa(carreirasEsperadas, tol, FOLGA_MIN_CARREIRAS);
  if (m.carreiras < cMin || m.carreiras > cMax) {
    erros.push(
      `Tamanho: a receita tem ${m.carreiras} carreiras (${cm(m.comprimentoSuperficieCm)} cm ao longo da peça), ` +
        `mas a parte pede cerca de ${Math.round(carreirasEsperadas)} (${cm(alvo.superficieCm)} cm). ` +
        `${m.carreiras < cMin ? 'Acrescente' : 'Tire'} carreiras: o total deve ficar entre ${cMin} e ${cMax}.`,
    );
  }

  // Formato: peça fechada precisa terminar estreita. Em partes livres só vale se a visão disse "fechada".
  const conferirFechamento = parte.tipo === 'primitiva' || parte.aberto === false;
  const final = receita.carreiras.at(-1)!.total;
  if (!alvo.aberto && conferirFechamento && final > alvo.fechamentoMaxPontos) {
    erros.push(
      `Formato: a parte é fechada, mas a última carreira tem ${final} pontos. ` +
        `Diminua até no máximo ${alvo.fechamentoMaxPontos} pontos para fechar a peça.`,
    );
  }
  return erros;
}
