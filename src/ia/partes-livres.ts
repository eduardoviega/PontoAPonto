// Etapas 4 e 5: a IA escreve a receita de uma parte livre no formato JSON do projeto (ops + total),
// o validador confere (consistência + tamanho) e, se falhar, os erros voltam para a IA.
// Depois de 3 tentativas sem sucesso, usa o fallback (forma básica mais próxima).

import type { Carreira, Op, ParteLivre, Receita, Tensao } from '../tipos.ts';
import { TENSAO_PADRAO } from '../tipos.ts';
import { gerarEsfera, gerarFallback, gerarOval, ABERTO_PADRAO, NOTA_ACHATADA } from '../gerador.ts';
import { aplicarFaixas } from '../cores.ts';
import { escolherTecnicas, textoDasTecnicas } from '../tecnicas.ts';
import type { Tecnica } from '../tecnicas.ts';
import { instrucaoDe } from '../ops.ts';
import { validarReceita } from '../validador.ts';
import { acertarContas } from '../contas.ts';
import { alvoDaParte } from '../tamanho.ts';
import type { Resultado } from '../schema-partes.ts';
import { ErroIA, TEMPERATURA, somarUso, usoZero } from './cliente.ts';
import type { ModeloIA, Uso } from './cliente.ts';

export const MAX_TENTATIVAS = 3;

// ---------------------------------------------------------------------------
// Schema da resposta (sem recursão: dentro de "rep" só entram operações simples)
// ---------------------------------------------------------------------------

const inteiro = { type: 'integer', minimum: 1 } as const;
const opSimples = [
  { type: 'object', additionalProperties: false, required: ['op', 'pontos'], properties: { op: { const: 'anel' }, pontos: inteiro } },
  { type: 'object', additionalProperties: false, required: ['op', 'n'], properties: { op: { const: 'correntes' }, n: inteiro } },
  { type: 'object', additionalProperties: false, required: ['op', 'n'], properties: { op: { const: 'pb' }, n: inteiro } },
  { type: 'object', additionalProperties: false, required: ['op', 'n'], properties: { op: { const: 'aum' }, n: inteiro } },
  { type: 'object', additionalProperties: false, required: ['op', 'n'], properties: { op: { const: 'dim' }, n: inteiro } },
  { type: 'object', additionalProperties: false, required: ['op', 'n'], properties: { op: { const: 'varios' }, n: inteiro } },
];
const opRep = {
  type: 'object',
  additionalProperties: false,
  required: ['op', 'seq', 'vezes'],
  properties: { op: { const: 'rep' }, seq: { type: 'array', items: { anyOf: opSimples } }, vezes: inteiro },
};

export const SCHEMA_RECEITA_LIVRE = {
  type: 'object',
  additionalProperties: false,
  required: ['carreiras', 'notas'],
  properties: {
    carreiras: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['n', 'ops', 'total'],
        properties: {
          n: { type: 'integer', minimum: 0 },
          ops: { type: 'array', items: { anyOf: [...opSimples, opRep] } },
          total: inteiro,
          alca: { const: 'tras' },
          obs: { type: 'string' },
          cor: { type: 'string', description: 'Cor do fio a partir desta carreira; só onde a cor muda.' },
        },
      },
    },
    notas: { type: 'array', items: { type: 'string' }, description: 'Dicas de enchimento, fechamento e acabamento.' },
  },
} as const;

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

/** Versão compacta de uma receita (só o que a IA precisa ver no exemplo). */
const compacta = (cs: readonly Carreira[]): unknown =>
  cs.map((c) => ({ n: c.n, ops: c.ops, total: c.total, ...(c.alca ? { alca: c.alca } : {}) }));

export function sistemaPartesLivres(tensao: Tensao = TENSAO_PADRAO): string {
  return `Você escreve receitas de amigurumi (crochê em ponto baixo, em espiral) no formato JSON do projeto.

Cada carreira é { "n", "ops", "total" } (opcionais: "alca": "tras" para trabalhar só na alça de trás; "obs": observação;
"cor": a cor do fio a partir desta carreira, só nas carreiras em que a cor muda).
Operações e quantos pontos cada uma CONSOME da carreira anterior e PRODUZ:
- { "op": "anel", "pontos": k }   → consome 0, produz k (anel mágico; só na carreira 1, sozinho)
- { "op": "correntes", "n": k }   → consome 0, produz 2k − 3 (corrente de base trabalhada dos dois lados; carreira n = 0, sozinha)
- { "op": "pb", "n": k }          → consome k, produz k
- { "op": "aum", "n": k }         → consome k, produz 2k
- { "op": "dim", "n": k }         → consome 2k, produz k
- { "op": "varios", "n": k }      → consome 1, produz k (k pb no mesmo ponto)
- { "op": "rep", "seq": [...], "vezes": k } → repete a sequência k vezes (dentro de rep, só operações simples)

Regras que o validador confere:
1. Cada carreira consome EXATAMENTE o total da carreira anterior (a primeira começa com anel ou correntes).
2. "total" é exatamente o que as operações produzem.
3. Numeração seguida: 1, 2, 3… (ou 0 para a base de correntes, depois 1, 2…).
4. Tamanho: tensão de ${tensao.pontosPorCm} pontos por cm e ${tensao.alturaCarreiraCm} cm por carreira.
   A carreira mais larga e o número de carreiras precisam bater com as medidas pedidas.
5. Parte fechada termina com no máximo 12 pontos (para puxar o fio e fechar).

Boas práticas: aumente/diminua no máximo 6 pontos por carreira para a peça não ondular;
espalhe os aumentos com "rep" ("(2 pb, 1 aum) x6"); para achatar uma peça, use menos carreiras retas;
para curvar (rabo, chifre), concentre aumentos de um lado da carreira.
Antes de responder, some carreira por carreira para conferir as contas.`;
}

export function textoPedido(parte: ParteLivre, tensao: Tensao = TENSAO_PADRAO, tecnicas: readonly Tecnica[] = []): string {
  const alvo = alvoDaParte(parte, tensao.pontosPorCm);
  const base = gerarFallback(parte, tensao);
  const esfera = gerarEsfera({ diametro: 3.8 }, { tensao });
  const oval = gerarOval({ comprimento: 4, largura: 2, altura: 2 }, { tensao });
  const fechada = !alvo.aberto;
  return [
    'Exemplos de receitas corretas (geradas por cálculo):',
    `Esfera de 3,8 cm: ${JSON.stringify(compacta(esfera.carreiras))}`,
    `Oval 4 × 2 × 2 cm (base de correntes): ${JSON.stringify(compacta(oval.carreiras))}`,
    '',
    `Escreva a receita desta parte: "${parte.nome}" (cor ${parte.cor}).`,
    `Descrição do formato: ${parte.descricao}`,
    `Medidas (cm): ${JSON.stringify(parte.dimensoesCm)}. Forma básica mais próxima: ${parte.formaMaisProxima}.`,
    `Onde é costurada: ${parte.posicao.local || '—'}.`,
    `A peça termina ${fechada ? 'FECHADA (diminua até no máximo ' + alvo.fechamentoMaxPontos + ' pontos)' : 'ABERTA (para costurar pela abertura)'}.`,
    ...(parte.achatada
      ? [`Peça ACHATADA: não leva enchimento e é costurada com as duas camadas juntas. A largura achatada é ${parte.dimensoesCm.diametro ?? '?'} cm, ` +
          'então a circunferência é o dobro dessa largura; o alvo de pontos abaixo já considera isso.']
      : []),
    ...(parte.faixas?.length
      ? [`Cores de baixo para cima, com o boneco em pé (0% = ponto mais baixo da peça): ${parte.faixas.map((f) => `${f.cor} a partir de ${Math.round(f.de * 100)}%`).join(', ')}. ` +
          `Antes da primeira faixa, a cor é ${parte.cor}. Se a sua carreira 1 ficar em cima (ex.: peça que começa pela ponta de cima), ` +
          `as cores aparecem na ordem inversa. Marque "cor" nas carreiras em que o fio muda.`]
      : []),
    `Alvo de tamanho: carreira mais larga com cerca de ${Math.round(alvo.circunferenciaCm * tensao.pontosPorCm)} pontos ` +
      `e cerca de ${Math.round(alvo.superficieCm / tensao.alturaCarreiraCm)} carreiras.`,
    `Referência de TAMANHO (a forma básica mais próxima): ${JSON.stringify(compacta(base.carreiras))}`,
    'NÃO copie essa referência: a parte é livre justamente porque a forma básica não serve. Uma receita igual a ela, ' +
      'carreira por carreira, é recusada. Mude onde a peça alarga, afina, achata ou curva para seguir a descrição.',
    ...(tecnicas.length ? ['', textoDasTecnicas(tecnicas)] : []),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Leitura defensiva da resposta (a IA pode mandar qualquer coisa)
// ---------------------------------------------------------------------------

const ehObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ehInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function lerOp(v: unknown, onde: string, dentroDeRep: boolean, erros: string[]): Op | undefined {
  if (!ehObj(v) || typeof v.op !== 'string') {
    erros.push(`${onde}: operação inválida.`);
    return undefined;
  }
  switch (v.op) {
    case 'anel':
      if (!ehInt(v.pontos)) break;
      return { op: 'anel', pontos: v.pontos };
    case 'correntes': case 'pb': case 'aum': case 'dim': case 'varios':
      if (!ehInt(v.n)) break;
      return { op: v.op, n: v.n };
    case 'rep': {
      if (dentroDeRep) {
        erros.push(`${onde}: "rep" dentro de "rep" não é permitido.`);
        return undefined;
      }
      if (!Array.isArray(v.seq) || !ehInt(v.vezes)) break;
      const seq = v.seq.map((s, i) => lerOp(s, `${onde} › seq[${i}]`, true, erros));
      if (seq.some((s) => s === undefined)) return undefined;
      return { op: 'rep', seq: seq as Op[], vezes: v.vezes };
    }
    default:
      erros.push(`${onde}: operação desconhecida "${v.op}".`);
      return undefined;
  }
  erros.push(`${onde}: quantidade ausente ou não inteira em "${v.op}".`);
  return undefined;
}

export function lerReceitaLivre(valor: unknown): Resultado<{ carreiras: Carreira[]; notas: string[] }> {
  const erros: string[] = [];
  if (!ehObj(valor) || !Array.isArray(valor.carreiras)) return { ok: false, erros: ['A resposta deve ter a lista "carreiras".'] };
  const carreiras: Carreira[] = [];
  valor.carreiras.forEach((c: unknown, i: number) => {
    const onde = `carreiras[${i}]`;
    if (!ehObj(c) || !ehInt(c.n) || !ehInt(c.total) || !Array.isArray(c.ops)) {
      erros.push(`${onde}: precisa de "n" e "total" inteiros e da lista "ops".`);
      return;
    }
    const ops = c.ops.map((o, j) => lerOp(o, `${onde}.ops[${j}]`, false, erros));
    if (ops.some((o) => o === undefined)) return;
    const lista = ops as Op[];
    const alca = c.alca === 'tras' ? ('tras' as const) : undefined;
    const base = c.n === 0 && lista.length === 1 && lista[0]!.op === 'correntes';
    carreiras.push({
      n: c.n,
      ops: lista,
      total: c.total,
      ...(alca ? { alca } : {}),
      ...(typeof c.obs === 'string' && c.obs.trim() ? { obs: c.obs.trim() } : {}),
      ...(typeof c.cor === 'string' && c.cor.trim() ? { cor: c.cor.trim() } : {}),
      instrucao: base ? `faça ${(lista[0] as { n: number }).n} correntes` : instrucaoDe(lista, alca),
    });
  });
  const notas = ehObj(valor) && Array.isArray(valor.notas) ? valor.notas.filter((n): n is string => typeof n === 'string') : [];
  return erros.length ? { ok: false, erros } : { ok: true, valor: { carreiras, notas } };
}

// ---------------------------------------------------------------------------
// Loop de correção
// ---------------------------------------------------------------------------

export interface Tentativa {
  numero: number;
  erros: string[];
  /** Falha da chamada (rede, recusa, JSON inválido), quando houve. */
  falha?: string;
  /** Contas que o código acertou antes de validar (totais e pb soltos). */
  correcoes?: string[];
}

export interface ResultadoParteLivre {
  receita: Receita;
  tentativas: Tentativa[];
  uso: Uso;
  /** Técnicas da base que foram junto no pedido (aulas 6 e 7). */
  tecnicas: string[];
}

export async function escreverParteLivre(ia: ModeloIA, parte: ParteLivre, tensao: Tensao = TENSAO_PADRAO): Promise<ResultadoParteLivre> {
  let uso = usoZero();
  const tentativas: Tentativa[] = [];
  const sistema = sistemaPartesLivres(tensao);
  const tecnicas = escolherTecnicas(parte);
  const nomesTecnicas = tecnicas.map((t) => t.nome);
  const pedido = textoPedido(parte, tensao, tecnicas);
  let anterior: unknown;

  for (let numero = 1; numero <= MAX_TENTATIVAS; numero++) {
    const texto =
      anterior === undefined
        ? pedido
        : [
            pedido,
            '',
            'Sua resposta anterior foi:',
            JSON.stringify(anterior),
            'O validador encontrou estes erros. Corrija todos e mande a receita completa de novo:',
            ...(tentativas.at(-1)?.erros ?? []).map((e) => `- ${e}`),
          ].join('\n');
    let valor: unknown;
    try {
      const r = await ia.gerarJSON({
        etapa: `parte livre: ${parte.id}`, sistema, texto, schema: SCHEMA_RECEITA_LIVRE, temperatura: TEMPERATURA.partesLivres,
      });
      uso = somarUso(uso, r.uso);
      valor = r.valor;
    } catch (e) {
      // Falha de chamada não melhora com feedback: registra e cai direto no fallback.
      tentativas.push({ numero, erros: [], falha: e instanceof Error ? e.message : String(e) });
      if (!(e instanceof ErroIA)) break;
      continue;
    }

    const lida = lerReceitaLivre(valor);
    if (!lida.ok) {
      tentativas.push({ numero, erros: lida.erros });
      anterior = valor;
      continue;
    }
    // A IA cria, o código calcula: totais e pequenas diferenças de contagem são acertados aqui, não devolvidos à IA.
    const contas = acertarContas(lida.valor.carreiras);
    const correcoes = contas.correcoes.length ? { correcoes: contas.correcoes } : {};
    const receita = montarReceitaIA(parte, contas.carreiras, lida.valor.notas, tensao);
    const erros = validarReceita(receita, parte);
    // Validador de forma: uma parte livre existe justamente porque a forma básica não serve.
    // Se a IA devolver a forma básica sem mudar nada, a resposta não é aceita como "escrita pela IA".
    if (erros.length === 0 && igualAFormaBasica(receita.carreiras, parte, tensao)) {
      erros.push(
        `Forma: a receita é idêntica à forma básica (${parte.formaMaisProxima}), carreira por carreira. ` +
          `Adapte ao formato descrito ("${parte.descricao}"): mude onde ficam os aumentos e diminuições, ` +
          'quantas carreiras retas há e onde a peça alarga ou afina, mantendo o tamanho pedido.',
      );
    }
    tentativas.push({ numero, erros, ...correcoes });
    if (erros.length === 0) {
      if (contas.correcoes.length) receita.notas.push(`O código acertou a contagem de ${contas.correcoes.length} ponto(s) da receita da IA.`);
      return { receita, tentativas, uso, tecnicas: nomesTecnicas };
    }
    anterior = valor;
  }

  const ultima = tentativas.at(-1);
  const copiou = ultima?.erros.length === 1 && ultima.erros[0]!.startsWith('Forma:');
  const motivo = copiou
    ? 'ela só repetiu a forma básica'
    : (ultima?.falha ?? (ultima?.erros.length ? ultima.erros.slice(0, 2).join(' ') : 'sem resposta'));
  const receita = gerarFallback(parte, tensao);
  receita.notas.unshift(`A IA não chegou a uma receita válida em ${tentativas.length} tentativa(s) (${motivo}); usada a forma básica.`);
  return { receita, tentativas, uso, tecnicas: nomesTecnicas };
}

/** Mesma sequência de totais por carreira que a forma básica do gerador (a IA só copiou o ponto de partida). */
export function igualAFormaBasica(carreiras: readonly Carreira[], parte: ParteLivre, tensao: Tensao = TENSAO_PADRAO): boolean {
  const base = gerarFallback(parte, tensao).carreiras;
  return carreiras.length === base.length && carreiras.every((c, i) => c.total === base[i]!.total);
}

function montarReceitaIA(parte: ParteLivre, carreiras: Carreira[], notas: string[], tensao: Tensao): Receita {
  return {
    parteId: parte.id,
    nome: parte.nome,
    forma: parte.formaMaisProxima,
    origem: 'ia',
    cor: parte.cor,
    quantidade: parte.quantidade,
    dimensoesCm: parte.dimensoesCm,
    aberto: parte.achatada ? true : (parte.aberto ?? ABERTO_PADRAO[parte.formaMaisProxima]),
    tensao,
    carreiras: aplicarFaixas(carreiras, parte),
    notas: [`Parte livre: ${parte.descricao}.`, ...(parte.achatada ? [NOTA_ACHATADA] : []), ...notas],
    pontosFinais: carreiras.at(-1)?.total ?? 0,
    ...(parte.achatada ? { achatada: true } : {}),
  };
}
