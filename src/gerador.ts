// Gerador paramétrico das formas básicas (sem IA, determinístico).
//
// Convenções (crochê em espiral, ponto baixo):
//  - Circunferência máxima M = π × diâmetro × pontos/cm (múltiplo de 6 na esfera, no cilindro e no oval).
//  - Crescimento plano: +6 pontos por carreira, aumentos distribuídos "(k pb, 1 aum) x6".
//  - Diminuição espelhada: "(k pb, 1 dim) x6" até sobrarem 6.
//  - Altura: cada carreira sobe `alturaCarreiraCm` ao longo da superfície da peça.

import type { Carreira, Dimensoes, Forma, Op, Parte, Receita, Tensao } from './tipos.ts';
import { DIMENSOES_POR_FORMA, TENSAO_PADRAO } from './tipos.ts';
import { avaliarOps, instrucaoDe } from './ops.ts';
import { distribuir } from './distribuir.ts';
import { aplicarFaixas } from './cores.ts';

export interface OpcoesGerador {
  tensao?: Tensao;
  /** Terminar sem fechar. Padrão: cilindro e cone abertos; esfera e oval fechados. */
  aberto?: boolean;
  /** Pontos do anel mágico do cone (4 deixa a ponta mais fina). Padrão: 6. */
  anelInicialCone?: number;
}

export interface PecaGerada {
  carreiras: Carreira[];
  notas: string[];
  aberto: boolean;
}

export const ABERTO_PADRAO: Readonly<Record<Forma, boolean>> = {
  esfera: false,
  cilindro: true,
  cone: true,
  oval: false,
};

/** Monta carreiras conferindo a conta a cada passo (falha cedo se o gerador errar). */
class Construtor {
  readonly carreiras: Carreira[] = [];

  get total(): number {
    return this.carreiras.at(-1)?.total ?? 0;
  }

  get ultima(): number {
    return this.carreiras.at(-1)?.n ?? 0;
  }

  adicionar(opsBrutas: Op[], extra: { alca?: 'tras'; obs?: string } = {}): Carreira {
    const ops = juntarPbVizinhos(opsBrutas);
    const { consome, produz } = avaliarOps(ops);
    if (consome !== this.total) {
      throw new Error(`gerador: carreira ${this.ultima + 1} consome ${consome} pontos, mas há ${this.total}`);
    }
    const ehBase = this.carreiras.length === 0 && ops[0]?.op === 'correntes';
    const carreira: Carreira = {
      n: ehBase ? 0 : this.carreiras.length === 0 ? 1 : this.ultima + 1,
      ops,
      total: produz,
      ...(extra.alca ? { alca: extra.alca } : {}),
      ...(extra.obs ? { obs: extra.obs } : {}),
      instrucao: ehBase ? `faça ${ops[0]?.op === 'correntes' ? ops[0].n : 0} correntes` : instrucaoDe(ops, extra.alca),
    };
    this.carreiras.push(carreira);
    return carreira;
  }

  /** Aumenta até `alvo`, no máximo +6 por carreira (acima disso a peça ondula). */
  aumentarAte(alvo: number): void {
    while (this.total < alvo) {
      const i = Math.min(6, this.total, alvo - this.total);
      this.adicionar(distribuir(this.total, i, 'aum', (this.ultima + 1) % 2 === 0));
    }
  }

  retas(quantas: number, alcaNaPrimeira = false): void {
    for (let k = 0; k < quantas; k++) {
      this.adicionar([{ op: 'pb', n: this.total }], alcaNaPrimeira && k === 0 ? { alca: 'tras' } : {});
    }
  }

  /** Diminui até 6 pontos, no máximo −6 por carreira (espelho do aumento). */
  fecharPorDiminuicao(alcaNaPrimeira = false): void {
    let primeira = true;
    while (this.total > 6) {
      const i = Math.min(6, this.total - 6, Math.floor(this.total / 2));
      const ops = distribuir(this.total, i, 'dim', (this.ultima + 1) % 2 === 0);
      this.adicionar(ops, alcaNaPrimeira && primeira ? { alca: 'tras' } : {});
      primeira = false;
    }
  }
}

/** "5 pb, 5 pb" → "10 pb" (só no nível de cima; não mexe dentro de repetições). */
function juntarPbVizinhos(ops: Op[]): Op[] {
  const saida: Op[] = [];
  for (const op of ops) {
    const ultimo = saida.at(-1);
    if (op.op === 'pb' && ultimo?.op === 'pb') saida[saida.length - 1] = { op: 'pb', n: ultimo.n + op.n };
    else saida.push(op);
  }
  return saida;
}

const multiplo6 =(x: number): number => Math.max(6, Math.round(x / 6) * 6);
const pontosDaCircunferencia = (diametroCm: number, t: Tensao): number => multiplo6(Math.PI * diametroCm * t.pontosPorCm);

function exigir(forma: Forma, d: Dimensoes): Required<Pick<Dimensoes, 'diametro' | 'altura' | 'comprimento' | 'largura'>> {
  for (const k of DIMENSOES_POR_FORMA[forma]) {
    const v = d[k];
    if (typeof v !== 'number' || !(v > 0)) throw new Error(`${forma} precisa de dimensoesCm.${k} > 0`);
  }
  return { diametro: d.diametro ?? 0, altura: d.altura ?? 0, comprimento: d.comprimento ?? 0, largura: d.largura ?? 0 };
}

const notaArremateAberto = (pontos: number): string =>
  `Termine com 1 pbx (ponto baixíssimo) e deixe um fio longo para costurar. A abertura tem ${pontos} pontos.`;
const notaFechar = (pontos: number): string =>
  `Corte o fio, passe a agulha de tapeçaria pela alça da frente dos ${pontos} pontos restantes e puxe para fechar.`;

/** Carreira em que convém terminar de encher: antes de cair para 12 pontos. */
function notaEnchimento(b: Construtor, inicioDiminuicao: number): string | undefined {
  const alvo = b.carreiras.find((c) => c.n > inicioDiminuicao && c.total <= 12);
  return alvo ? `Encha com fibra antes da carreira ${alvo.n}; complete o enchimento antes de fechar.` : undefined;
}

// ---------------------------------------------------------------------------
// Esfera: aumenta → retas → diminui.
// ---------------------------------------------------------------------------
export function gerarEsfera(dim: Dimensoes, opcoes: OpcoesGerador = {}): PecaGerada {
  const t = opcoes.tensao ?? TENSAO_PADRAO;
  const { diametro } = exigir('esfera', dim);
  const M = pontosDaCircunferencia(diametro, t);
  const rodadasAumento = M / 6; // inclui o anel
  const rodadasDiminuicao = rodadasAumento - 1;
  // Meio meridiano dividido pela altura da carreira = nº total de carreiras. O meridiano sai da circunferência que a
  // receita tem de fato (M pontos, arredondado para múltiplo de 6), não do diâmetro pedido: com 2,2 cm pedidos e
  // 18 pontos (1,9 cm), contar pelo pedido punha uma carreira reta a mais e a bolinha ficava alongada.
  // O anel e o fecho são discos quase planos: juntos rendem meia carreira a menos de meridiano. Com isso a bola de
  // 18 pontos fica com 8 carreiras (6,12,18,18,18,18,12,6), como nas receitas usuais, e não 9.
  const meridiano = M / t.pontosPorCm / 2;
  const totalCarreiras = Math.max(rodadasAumento + rodadasDiminuicao, Math.round(meridiano / t.alturaCarreiraCm - 0.5));

  const b = new Construtor();
  b.adicionar([{ op: 'anel', pontos: 6 }]);
  b.aumentarAte(M);
  b.retas(totalCarreiras - rodadasAumento - rodadasDiminuicao);
  const inicioDim = b.ultima;
  b.fecharPorDiminuicao();

  const notas = [notaEnchimento(b, inicioDim), notaFechar(b.total)].filter((n): n is string => !!n);
  return { carreiras: b.carreiras, notas, aberto: false };
}

// ---------------------------------------------------------------------------
// Cilindro: fundo plano (aumenta até a base), carreira pela alça de trás, retas.
// ---------------------------------------------------------------------------
export function gerarCilindro(dim: Dimensoes, opcoes: OpcoesGerador = {}): PecaGerada {
  const t = opcoes.tensao ?? TENSAO_PADRAO;
  const aberto = opcoes.aberto ?? ABERTO_PADRAO.cilindro;
  const { diametro, altura } = exigir('cilindro', dim);
  const M = pontosDaCircunferencia(diametro, t);

  const b = new Construtor();
  b.adicionar([{ op: 'anel', pontos: 6 }]);
  b.aumentarAte(M);
  b.carreiras.at(-1)!.obs = 'Fim do fundo.';
  const paredes = Math.max(1, Math.round(altura / t.alturaCarreiraCm));
  b.retas(paredes, true);

  const notas: string[] = [];
  if (aberto) {
    notas.push('Encha de leve antes de costurar.', notaArremateAberto(b.total));
  } else {
    const inicioDim = b.ultima;
    b.fecharPorDiminuicao(true);
    const n = notaEnchimento(b, inicioDim);
    if (n) notas.push(n);
    notas.push(notaFechar(b.total));
  }
  return { carreiras: b.carreiras, notas, aberto };
}

// ---------------------------------------------------------------------------
// Cone: começa na ponta e aumenta devagar e de forma constante até a base.
// ---------------------------------------------------------------------------
export function gerarCone(dim: Dimensoes, opcoes: OpcoesGerador = {}): PecaGerada {
  const t = opcoes.tensao ?? TENSAO_PADRAO;
  const aberto = opcoes.aberto ?? ABERTO_PADRAO.cone;
  const anel = opcoes.anelInicialCone ?? 6;
  const { diametro, altura } = exigir('cone', dim);
  const M = Math.max(anel, Math.round(Math.PI * diametro * t.pontosPorCm));
  const geratriz = Math.hypot(altura, diametro / 2); // o crochê sobe pela lateral inclinada
  const T = Math.max(2, Math.round(geratriz / t.alturaCarreiraCm));

  const b = new Construtor();
  b.adicionar([{ op: 'anel', pontos: anel }]);
  for (let r = 2; r <= T && b.total < M; r++) {
    const alvo = Math.round(anel + ((M - anel) * (r - 1)) / (T - 1));
    const i = Math.min(6, b.total, Math.max(0, alvo - b.total));
    b.adicionar(distribuir(b.total, i, 'aum', r % 2 === 0));
  }
  // Cone estreito (base já cabe no anel ou chega antes do fim): completa a altura com carreiras retas.
  if (b.total >= M && b.carreiras.length < T) b.retas(T - b.carreiras.length);
  const notas: string[] = [];
  if (b.total < M) {
    // Pedido mais "achatado" que um disco: completa a base com +6 por carreira.
    b.aumentarAte(M);
    const alturaReal = Math.sqrt(Math.max(0, (b.carreiras.length * t.alturaCarreiraCm) ** 2 - (diametro / 2) ** 2));
    notas.push(`Cone muito achatado para o diâmetro pedido: a peça fica com cerca de ${alturaReal.toFixed(1)} cm de altura.`);
  }
  if (aberto) {
    notas.push(notaArremateAberto(b.total));
  } else {
    const inicioDim = b.ultima;
    b.fecharPorDiminuicao(true);
    const n = notaEnchimento(b, inicioDim);
    if (n) notas.push(n);
    notas.push(notaFechar(b.total));
  }
  return { carreiras: b.carreiras, notas, aberto };
}

// ---------------------------------------------------------------------------
// Oval: corrente de base crochetada dos dois lados; as duas pontas crescem
// como meias esferas (+3 cada) e os lados retos ficam com `s` pontos.
// ---------------------------------------------------------------------------
export function gerarOval(dim: Dimensoes, opcoes: OpcoesGerador = {}): PecaGerada {
  const t = opcoes.tensao ?? TENSAO_PADRAO;
  const aberto = opcoes.aberto ?? ABERTO_PADRAO.oval;
  const { comprimento, largura, altura } = exigir('oval', dim);
  if (comprimento < largura) throw new Error('oval: comprimento deve ser ≥ largura');

  const s = Math.max(1, Math.round((comprimento - largura) * t.pontosPorCm)); // pontos de cada lado reto
  const N = s + 3; // correntes de base
  const R = Math.max(1, Math.round((Math.PI * largura * t.pontosPorCm) / 6)); // carreiras de aumento

  // Ponta com c grupos de "(k pb, 1 x)"; k = 0 vira só "c x".
  const ponta = (k: number, c: number, x: 'aum' | 'dim'): Op[] => {
    if (k === 0) return [{ op: x, n: c }];
    const seq: Op[] = [{ op: 'pb', n: k }, { op: x, n: 1 }];
    return c === 1 ? seq : [{ op: 'rep', seq, vezes: c }];
  };
  const volta = (k: number, x: 'aum' | 'dim'): Op[] => [
    ...ponta(k, 2, x),
    { op: 'pb', n: s },
    ...ponta(k, 3, x),
    { op: 'pb', n: s },
    ...ponta(k, 1, x),
  ];

  const b = new Construtor();
  b.adicionar([{ op: 'correntes', n: N }]);
  b.adicionar(
    [{ op: 'aum', n: 1 }, { op: 'pb', n: s }, { op: 'varios', n: 3 }, { op: 'pb', n: s }, { op: 'pb', n: 1 }],
    {
      obs:
        'Comece na 2ª corrente a partir da agulha. Depois dos 3 pb na última corrente, gire a peça e continue ' +
        'pelo outro lado da corrente; o último pb vai na mesma corrente do primeiro aumento.',
    },
  );
  for (let r = 2; r <= R; r++) b.adicionar(volta(r - 2, 'aum'));

  const notas: string[] = [];
  if (aberto) {
    b.retas(Math.max(1, Math.round(altura / t.alturaCarreiraCm)));
    notas.push(notaArremateAberto(b.total));
  } else {
    const minimo = 2 * R - 1; // carreiras de aumento + diminuição espelhada
    const T = Math.max(minimo, Math.round((Math.PI * altura) / 2 / t.alturaCarreiraCm));
    b.retas(T - minimo);
    for (let r = R - 1; r >= 1; r--) b.adicionar(volta(r - 1, 'dim'));
    notas.push(
      'Encha com fibra antes de terminar.',
      `Achate a abertura no sentido do comprimento e costure os ${b.total} pontos restantes (metade de cada lado).`,
    );
  }
  return { carreiras: b.carreiras, notas, aberto };
}

// ---------------------------------------------------------------------------
// Entradas de alto nível
// ---------------------------------------------------------------------------
const GERADORES: Readonly<Record<Forma, (d: Dimensoes, o?: OpcoesGerador) => PecaGerada>> = {
  esfera: gerarEsfera,
  cilindro: gerarCilindro,
  cone: gerarCone,
  oval: gerarOval,
};

export function gerarForma(forma: Forma, dim: Dimensoes, opcoes: OpcoesGerador = {}): PecaGerada {
  return GERADORES[forma](dim, opcoes);
}

/**
 * Medidas usadas no cálculo. Numa peça achatada o "diâmetro" é a largura de lado a lado da peça achatada,
 * que é metade da circunferência: o diâmetro de cálculo (o da peça em volta) é 2 × largura ÷ π.
 */
export function dimensoesDeCalculo(parte: Pick<Parte, 'dimensoesCm' | 'achatada'>): Dimensoes {
  const d = parte.dimensoesCm;
  if (!parte.achatada || d.diametro === undefined) return d;
  return { ...d, diametro: Math.round(((2 * d.diametro) / Math.PI) * 100) / 100 };
}

export const NOTA_ACHATADA = 'Peça achatada: não encha. Achate com a abertura reta e costure as duas camadas da borda juntas.';

function montarReceita(parte: Parte, forma: Forma, origem: Receita['origem'], tensao: Tensao, notasExtras: string[] = []): Receita {
  const peca = gerarForma(forma, dimensoesDeCalculo(parte), {
    tensao,
    ...(parte.achatada ? { aberto: true } : parte.aberto !== undefined ? { aberto: parte.aberto } : {}),
  });
  return {
    parteId: parte.id,
    nome: parte.nome,
    forma,
    origem,
    cor: parte.cor,
    quantidade: parte.quantidade,
    dimensoesCm: parte.dimensoesCm,
    aberto: peca.aberto,
    tensao,
    carreiras: aplicarFaixas(peca.carreiras, parte),
    notas: [...notasExtras, ...(parte.achatada ? [NOTA_ACHATADA] : []), ...peca.notas],
    pontosFinais: peca.carreiras.at(-1)?.total ?? 0,
    ...(parte.achatada ? { achatada: true } : {}),
  };
}

/** Receita de uma parte primitiva. Partes livres vão para a IA (ou para gerarFallback). */
export function gerarParte(parte: Parte, tensao: Tensao = TENSAO_PADRAO): Receita {
  if (parte.tipo !== 'primitiva') throw new Error(`"${parte.id}" é uma parte livre: precisa da IA ou do fallback.`);
  return montarReceita(parte, parte.forma, 'gerador', tensao);
}

/** Fallback: gera a parte com a forma básica mais próxima. */
export function gerarFallback(parte: Parte, tensao: Tensao = TENSAO_PADRAO): Receita {
  const forma = parte.tipo === 'livre' ? parte.formaMaisProxima : parte.forma;
  const aviso =
    parte.tipo === 'livre' ? [`Parte livre ("${parte.descricao}") aproximada por ${forma}; ajuste o formato ao costurar.`] : [];
  return montarReceita(parte, forma, 'fallback', tensao, aviso);
}
