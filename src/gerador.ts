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
  perfil: false,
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
    if (k === 'perfil') {
      if (!perfilValido(v)) throw new Error(`${forma} precisa de dimensoesCm.perfil com 3 a 10 diâmetros (algum > 0)`);
    } else if (typeof v !== 'number' || !(v > 0)) throw new Error(`${forma} precisa de dimensoesCm.${k} > 0`);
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
// Perfil: a silhueta (diâmetro por altura) vira carreiras. Sem IA: cada carreira tem os pontos da volta da peça
// no ponto da silhueta onde ela cai, medindo ao longo da superfície (o crochê sobe pela lateral, não na vertical).
// ---------------------------------------------------------------------------
export const perfilValido = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length >= 3 && v.length <= 10 && v.every((x) => typeof x === 'number' && x >= 0 && x <= 200) && v.some((x) => x > 0);

/**
 * Linha da silhueta em (raio, altura), do centro do fundo até o centro do topo (ou até a borda, se aberta).
 * As medidas são poucas (3 a 10): entre elas a silhueta é uma curva suave (Catmull-Rom), e onde a peça fecha
 * (diâmetro 0 na ponta) vira uma calota arredondada, como numa bola. Com retas, a peça ficava com pontas de
 * diamante e mais alta que o pedido.
 */
export function contornoDoPerfil(altura: number, diametros: readonly number[], aberto: boolean): [number, number][] {
  const n = diametros.length;
  const r = diametros.map((d) => d / 2);
  const y = (i: number): number => (altura * i) / (n - 1);
  const PASSOS = 8;
  const pts: [number, number][] = [[0, 0]];
  for (let i = 0; i < n - 1; i++) {
    const capaBaixo = i === 0 && r[0] === 0;
    const capaCima = i === n - 2 && r[n - 1] === 0;
    for (let j = i === 0 ? 0 : 1; j <= PASSOS; j++) {
      const t = j / PASSOS;
      let raio: number;
      if (capaBaixo) raio = r[1]! * Math.sqrt(Math.max(0, 1 - (1 - t) ** 2));
      else if (capaCima) raio = r[i]! * Math.sqrt(Math.max(0, 1 - t ** 2));
      else {
        const p0 = r[Math.max(0, i - 1)]!, p1 = r[i]!, p2 = r[i + 1]!, p3 = r[Math.min(n - 1, i + 2)]!;
        raio = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3);
      }
      pts.push([Math.max(0, raio), y(i) + t * (y(i + 1) - y(i))]);
    }
  }
  if (!aberto && (r.at(-1) ?? 0) > 0) pts.push([0, altura]);
  return pts;
}

const comprimentoDe = (pts: readonly [number, number][]): number =>
  pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]), 0);

/** Comprimento da silhueta ao longo da superfície (o que as carreiras percorrem). */
export const superficieDoPerfil = (altura: number, diametros: readonly number[], aberto: boolean): number =>
  comprimentoDe(contornoDoPerfil(altura, diametros, aberto));

/** Raio da silhueta depois de percorrer `s` cm pela superfície. */
function raioNoComprimento(pts: readonly [number, number][], s: number): number {
  let resto = s;
  for (let i = 1; i < pts.length; i++) {
    const [r0, y0] = pts[i - 1]!;
    const [r1, y1] = pts[i]!;
    const seg = Math.hypot(r1 - r0, y1 - y0);
    if (resto <= seg || i === pts.length - 1) return seg === 0 ? r1 : r0 + (r1 - r0) * Math.min(1, resto / seg);
    resto -= seg;
  }
  return pts.at(-1)![0];
}

/** Altura que as carreiras empilhadas dão: cada carreira mede h pela superfície; o que não vai para o lado sobe. */
function alturaEmpilhada(carreiras: readonly Carreira[], t: Tensao): number {
  const h = t.alturaCarreiraCm;
  let y = 0;
  let r0 = 0;
  for (const c of carreiras) {
    const r = c.total / t.pontosPorCm / (2 * Math.PI);
    y += Math.sqrt(Math.max(h * h - (r - r0) ** 2, (0.15 * h) ** 2));
    r0 = r;
  }
  return y;
}

/**
 * Receita a partir dos pontos de cada carreira medidos na malha 3D: anel mágico de 6 e, a cada carreira, os
 * aumentos ou diminuições até a contagem medida (no máximo dobra ou cai pela metade numa carreira, o limite do
 * ponto baixo). Peça fechada termina diminuindo até fechar.
 */
export function gerarDeContagens(contagens: readonly number[], aberto: boolean, ladoReto = 0): PecaGerada {
  const b = new Construtor();
  let inicio = 1;
  if (ladoReto > 0) {
    // Oval: corrente de base e a 1ª volta em torno dela (como gerarOval); as carreiras medidas menores que essa
    // volta ficam por conta da corrente.
    const s = ladoReto;
    b.adicionar([{ op: 'correntes', n: s + 3 }]);
    b.adicionar(
      [{ op: 'aum', n: 1 }, { op: 'pb', n: s }, { op: 'varios', n: 3 }, { op: 'pb', n: s }, { op: 'pb', n: 1 }],
      {
        obs:
          'Comece na 2ª corrente a partir da agulha. Depois dos 3 pb na última corrente, gire a peça e continue ' +
          'pelo outro lado da corrente; o último pb vai na mesma corrente do primeiro aumento.',
      },
    );
    inicio = contagens.findIndex((c) => c > b.total);
    if (inicio < 0) inicio = contagens.length;
  } else b.adicionar([{ op: 'anel', pontos: 6 }]);
  let avisouOval = false;
  for (let k = inicio; k < contagens.length; k++) {
    const alvo = Math.min(2 * b.total, Math.max(Math.ceil(b.total / 2), Math.max(6, Math.round(contagens[k]!))));
    const mudanca = alvo - b.total;
    const alternar = (b.ultima + 1) % 2 === 0;
    const oval = ladoReto > 0 ? voltaOval(b.total, mudanca, ladoReto, alternar) : undefined;
    if (oval) {
      b.adicionar(oval, avisouOval || mudanca === 0 ? {} : {
        obs: `Oval: cada volta é ponta curva, ${ladoReto} pb (lado reto), ponta curva, ${ladoReto} pb. Aumentos e diminuições só nas pontas.`,
      });
      if (mudanca !== 0) avisouOval = true;
    } else if (mudanca > 0) b.adicionar(distribuir(b.total, mudanca, 'aum', alternar));
    else if (mudanca < 0) b.adicionar(distribuir(b.total, -mudanca, 'dim', alternar));
    else b.retas(1);
  }
  const notas: string[] = [];
  if (aberto) notas.push(notaArremateAberto(b.total));
  else {
    b.fecharPorDiminuicao();
    const maior = Math.max(...b.carreiras.map((c) => c.total));
    const nota = notaEnchimento(b, b.carreiras.find((c) => c.total === maior)!.n);
    if (nota) notas.push(nota);
    notas.push(notaFechar(b.total));
  }
  return { carreiras: b.carreiras, notas, aberto };
}

/**
 * Volta do oval: ponta curva, lado reto (s pb), ponta curva, lado reto. As mudanças ficam só nas pontas. Sem volta
 * oval possível (pontas pequenas demais para as mudanças), devolve undefined e a volta é distribuída por igual.
 */
export function voltaOval(total: number, mudanca: number, s: number, alternar: boolean): Op[] | undefined {
  const pontas = total - 2 * s;
  if (pontas < 2) return undefined;
  const e1 = Math.floor(pontas / 2);
  const e2 = pontas - e1;
  const m1 = Math.trunc(mudanca / 2);
  const m2 = mudanca - m1;
  const cabe = (e: number, m: number): boolean => (m >= 0 ? m <= e : -m <= Math.floor(e / 2));
  if (!cabe(e1, m1) || !cabe(e2, m2)) return undefined;
  const ponta = (e: number, m: number): Op[] =>
    m > 0 ? distribuir(e, m, 'aum', alternar) : m < 0 ? distribuir(e, -m, 'dim', alternar) : e > 0 ? [{ op: 'pb', n: e }] : [];
  return [...ponta(e1, m1), { op: 'pb', n: s }, ...ponta(e2, m2), { op: 'pb', n: s }];
}

/** Pontos de cada lado reto do oval, quando a seção medida é achatada (uma medida 25% maior que a outra). */
export function ladoRetoDoOval(parte: Parte, tensao: Tensao): number {
  const sec = parte.secaoCm;
  if (!sec) return 0;
  const maior = Math.max(sec.largura, sec.profundidade);
  const menor = Math.min(sec.largura, sec.profundidade);
  if (maior < 1.25 * menor) return 0;
  return Math.max(1, Math.round((maior - menor) * tensao.pontosPorCm));
}

export function gerarPerfil(dim: Dimensoes, opcoes: OpcoesGerador = {}): PecaGerada {
  const t = opcoes.tensao ?? TENSAO_PADRAO;
  const aberto = opcoes.aberto ?? ABERTO_PADRAO.perfil;
  const { altura } = exigir('perfil', dim);
  const diametros = dim.perfil!;
  const pts = contornoDoPerfil(altura, diametros, aberto);
  const L = comprimentoDe(pts);
  const pontosEm = (s: number): number => Math.max(6, Math.round(2 * Math.PI * raioNoComprimento(pts, s) * t.pontosPorCm));

  const construir = (T: number): Construtor => {
    const b = new Construtor();
    b.adicionar([{ op: 'anel', pontos: 6 }]);
    for (let k = 2; k <= T; k++) {
      // Pontos no fim da carreira k; a mudança por carreira fica entre a metade e o dobro (limite do ponto baixo).
      const alvo = Math.min(2 * b.total, Math.max(Math.ceil(b.total / 2), pontosEm((k * L) / T)));
      const mudanca = alvo - b.total;
      const alternar = k % 2 === 0;
      if (mudanca > 0) b.adicionar(distribuir(b.total, mudanca, 'aum', alternar));
      else if (mudanca < 0) b.adicionar(distribuir(b.total, -mudanca, 'dim', alternar));
      else b.retas(1);
    }
    if (!aberto) b.fecharPorDiminuicao();
    return b;
  };

  // O mínimo de 6 pontos nas pontas e o arredondamento deixam a peça mais alta que a silhueta: o código empilha
  // as carreiras, confere a altura e tira carreiras até caber (no máximo 4 ajustes).
  let T = Math.max(3, Math.round(L / t.alturaCarreiraCm));
  let b = construir(T);
  for (let i = 0; i < 4; i++) {
    const real = alturaEmpilhada(b.carreiras, t);
    if (real <= altura * 1.05 || T <= 3) break;
    T = Math.max(3, Math.round(T * (altura / real)));
    b = construir(T);
  }

  const notas: string[] = [];
  if (aberto) {
    notas.push(notaArremateAberto(b.total));
  } else {
    const maior = Math.max(...b.carreiras.map((c) => c.total));
    const inicioDim = b.carreiras.find((c) => c.total === maior)!.n;
    const nota = notaEnchimento(b, inicioDim);
    if (nota) notas.push(nota);
    notas.push(notaFechar(b.total));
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
  perfil: gerarPerfil,
};

export function gerarForma(forma: Forma, dim: Dimensoes, opcoes: OpcoesGerador = {}): PecaGerada {
  return GERADORES[forma](dim, opcoes);
}

/**
 * Medidas usadas no cálculo. Numa peça achatada as medidas são as da peça já achatada, como aparece na foto:
 * a largura de lado a lado é metade da circunferência da peça em volta.
 * - esfera, cilindro, cone: "diâmetro" = largura achatada → diâmetro de cálculo = 2 × largura ÷ π;
 * - perfil: o mesmo para cada diâmetro da silhueta;
 * - oval: "comprimento" = largura achatada; o oval em volta mantém a proporção comprimento:largura e encolhe até
 *   ter 2 × comprimento de circunferência. (Antes o oval achatado ficava com a volta inteira do comprimento pedido
 *   e saía quase o dobro da largura: topete e cauda do Red com 6 cm para 3,5 pedidos.)
 */
export function dimensoesDeCalculo(parte: Pick<Parte, 'dimensoesCm' | 'achatada'>): Dimensoes {
  const d = parte.dimensoesCm;
  if (!parte.achatada) return d;
  const r2 = (x: number): number => Math.round(x * 100) / 100;
  const emVolta = (largura: number): number => r2((2 * largura) / Math.PI);
  const saida: Dimensoes = { ...d };
  if (d.diametro !== undefined) saida.diametro = emVolta(d.diametro);
  if (d.perfil) saida.perfil = d.perfil.map(emVolta);
  if (d.comprimento !== undefined && d.largura !== undefined && d.comprimento > 0) {
    const C = d.comprimento, L = Math.min(d.largura, d.comprimento);
    const k = (2 * C) / (2 * (C - L) + Math.PI * L); // volta do oval (2·reto + π·largura) = 2 × largura achatada
    saida.comprimento = r2(C * k);
    saida.largura = r2(L * k);
  }
  return saida;
}

export const NOTA_ACHATADA = 'Peça achatada: não encha. Achate com a abertura reta e costure as duas camadas da borda juntas.';

function montarReceita(parte: Parte, forma: Forma, origem: Receita['origem'], tensao: Tensao, notasExtras: string[] = []): Receita {
  const aberto = parte.achatada ? true : parte.aberto;
  const peca = parte.carreirasMedidas && parte.carreirasMedidas.length >= 2
    ? gerarDeContagens(parte.carreirasMedidas, aberto ?? false, ladoRetoDoOval(parte, tensao))
    : gerarForma(forma, dimensoesDeCalculo(parte), { tensao, ...(aberto !== undefined ? { aberto } : {}) });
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
  return dividirEmPontas(parte, montarReceita(parte, parte.forma, 'gerador', tensao));
}

/**
 * Peça achatada com várias pontas (topete de 2 penas): as primeiras carreiras são feitas em pontas separadas, que
 * depois se juntam numa volta só (como os dedos de uma luva). A peça aberta começa pela ponta solta, então as pontas
 * são as carreiras do começo; as contagens ficam as da peça inteira e cada ponta leva a sua parte delas.
 */
function dividirEmPontas(parte: Parte, r: Receita): Receita {
  const n = parte.recorte?.pontas ?? 1;
  if (n < 2 || !r.achatada) return r;
  const reais = r.carreiras.filter((c) => c.n > 0);
  const k = Math.max(1, Math.min(reais.length - 1, Math.round((1 - (parte.recorte?.divideEm ?? 0.5)) * reais.length)));
  const ultima = reais[k - 1]!;
  const porPonta = Math.max(6, Math.round(ultima.total / n));
  const carreiras = r.carreiras.map((c) => {
    if (c.n === 1) return { ...c, obs: [c.obs, `Carreiras 1 a ${k}: faça ${n} pontas separadas, cada uma com cerca de 1/${n} dos pontos (na carreira ${k}, uns ${porPonta} pontos por ponta).`].filter(Boolean).join(' ') };
    if (c.n === k + 1) return { ...c, obs: [c.obs, `Junte as ${n} pontas: trabalhe esta carreira em volta de todas, lado a lado.`].filter(Boolean).join(' ') };
    return c;
  });
  return { ...r, carreiras, notas: [...r.notas, `Peça com ${n} pontas, unidas na carreira ${k + 1}.`] };
}

/** Fallback: gera a parte com a forma básica mais próxima. */
export function gerarFallback(parte: Parte, tensao: Tensao = TENSAO_PADRAO): Receita {
  const forma = parte.tipo === 'livre' ? parte.formaMaisProxima : parte.forma;
  const aviso =
    parte.tipo === 'livre' ? [`Parte livre ("${parte.descricao}") aproximada por ${forma}; ajuste o formato ao costurar.`] : [];
  return montarReceita(parte, forma, 'fallback', tensao, aviso);
}
