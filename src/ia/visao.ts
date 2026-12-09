// Etapa 1: fotos → JSON de partes (formato interno: SCHEMA_ANALISE, medidas em cm).
// A IA decompõe o boneco em partes; o código converte, valida (validarAnalise) e, se houver erro,
// devolve a lista de erros para a IA corrigir (até 3 tentativas).
//
// A IA responde num formato próprio, SÓ COM NÚMEROS INTEIROS (medidas em mm, confiança em %):
// com decimais, as saídas estruturadas às vezes degeneram (ex.: 5.4375e-100 ou milhares de zeros
// até estourar o limite de tokens), como visto no Gemini em 08/12/2026. O código converte para cm.

import { validarAnalise } from '../schema-partes.ts';
import type { AnalisePartes } from '../tipos.ts';
import { FORMAS } from '../tipos.ts';
import { ErroIA, somarUso, usoZero } from './cliente.ts';
import type { Imagem, ModeloIA, Uso } from './cliente.ts';

export const MAX_TENTATIVAS_VISAO = 3;
export const MAX_FOTOS = 5;

export const SISTEMA_VISAO = `Você projeta amigurumis (bonecos de crochê em ponto baixo, trabalhados em espiral).
Recebe fotos de um boneco e o decompõe em partes que serão crochetadas separadamente e costuradas.

Para cada parte:
- tipo "primitiva" quando a parte é bem descrita por uma forma básica:
  esfera, cilindro, cone ou oval. Cada forma exige TODAS estas medidas em dimensoesMm:
    esfera   → diametro
    cilindro → diametro e altura
    cone     → diametro (da base) e altura
    oval     → comprimento, largura e altura (as TRÊS; comprimento ≥ largura; altura é a espessura de baixo a cima)
- tipo "livre" quando nenhuma forma básica serve (orelha achatada, focinho em feijão, rabo curvo, asa, pata com dedos).
  Escreva em "descricao" o formato com detalhes úteis para crochetar e escolha "formaMaisProxima"
  (com as medidas que essa forma exige), usada se a receita da parte livre falhar.
- dimensoesMm: medidas em MILÍMETROS, números inteiros (ex.: 38), proporcionais à altura total pedida
  (meça pela foto, comparando com a altura do boneco). Preencha sempre as quatro (diametro, altura, comprimento,
  largura) e use 0 nas que a forma não usa. Ex.: oval → {"diametro": 0, "altura": 45, "comprimento": 70, "largura": 55}.
- quantidade: partes repetidas (2 orelhas, 4 patas) viram UMA parte com quantidade > 1.
- presaEm: id da parte onde esta é costurada ("" só para a peça principal, normalmente o corpo ou a cabeça);
  local: onde costurar, em português, usando palavras como "topo", "base", "laterais", "frente", "esquerda", "direita".
- final: "aberto" para partes costuradas pela abertura (braços, pernas, orelhas, focinho), "fechado" para peças
  fechadas e cheias, "padrao" para usar o padrão da forma (esfera e oval fechados, cilindro e cone abertos).
- cor: nome simples em português ("marrom", "bege", "rosa claro").
- confiancaPct: de 0 a 100, quão segura é a leitura desta parte (partes escondidas ou ambíguas ficam abaixo de 60).
- id em minúsculas, com hífen (ex.: "orelha", "pata-traseira").

Ignore detalhes que não são crochetados como peça: olhos de segurança, bordados, linhas de costura.
Prefira poucas partes bem escolhidas a muitas partes pequenas.`;

// ---------------------------------------------------------------------------
// Formato da resposta da IA (só inteiros e textos)
// ---------------------------------------------------------------------------

const mm = (descricao: string) => ({ type: 'integer', description: descricao }) as const;

export const SCHEMA_VISAO_IA = {
  type: 'object',
  additionalProperties: false,
  required: ['partes'],
  properties: {
    partes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'nome', 'tipo', 'forma', 'descricao', 'cor', 'quantidade', 'final', 'dimensoesMm', 'presaEm', 'local', 'confiancaPct'],
        properties: {
          id: { type: 'string', description: 'Minúsculas com hífen, ex.: "orelha".' },
          nome: { type: 'string', description: 'Nome em português.' },
          tipo: { enum: ['primitiva', 'livre'] },
          forma: { enum: FORMAS, description: 'A forma (primitiva) ou a forma mais próxima (livre).' },
          descricao: { type: 'string', description: 'Formato da parte livre; "" para primitivas.' },
          cor: { type: 'string' },
          quantidade: { type: 'integer' },
          final: { enum: ['aberto', 'fechado', 'padrao'] },
          dimensoesMm: {
            type: 'object',
            additionalProperties: false,
            // As quatro são obrigatórias (0 = não se aplica): com campos opcionais o modelo esquecia a altura do oval.
            required: ['diametro', 'altura', 'comprimento', 'largura'],
            description:
              'Em mm, inteiros; 0 nas medidas que a forma não usa. esfera → diametro; cilindro e cone → diametro e altura; ' +
              'oval → comprimento, largura e altura.',
            properties: {
              diametro: mm('Esfera, cilindro e cone (no cone, diâmetro da base).'),
              altura: mm('Obrigatória para cilindro, cone e oval.'),
              comprimento: mm('Só no oval (maior medida horizontal).'),
              largura: mm('Só no oval (≤ comprimento).'),
            },
          },
          presaEm: { type: 'string', description: 'id da parte onde é costurada; "" para a peça principal.' },
          local: { type: 'string' },
          confiancaPct: { type: 'integer', description: '0 a 100.' },
        },
      },
    },
  },
} as const;

const ehObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const umaCasa = (x: number): number => Math.round(x * 10) / 10;

/**
 * Resposta da IA → formato interno (cm, confiança 0–1). Só converte o que reconhece; o que vier
 * estranho passa adiante para o validarAnalise reclamar com a mensagem certa.
 */
export function converterRespostaVisao(valor: unknown, alturaTotalCm: number): unknown {
  if (!ehObj(valor) || !Array.isArray(valor.partes)) return valor;
  return {
    versao: 1,
    alturaTotalCm,
    partes: valor.partes.map((p: unknown) => {
      if (!ehObj(p)) return p;
      const { tipo, forma, descricao, final, dimensoesMm, presaEm, local, confiancaPct, ...resto } = p;
      const dimensoesCm = ehObj(dimensoesMm)
        ? Object.fromEntries(
            Object.entries(dimensoesMm)
              .filter(([, v]) => v !== 0) // 0 = a forma não usa esta medida
              .map(([k, v]) => [k, typeof v === 'number' ? umaCasa(v / 10) : v]),
          )
        : dimensoesMm;
      return {
        ...resto,
        tipo,
        ...(tipo === 'livre' ? { formaMaisProxima: forma, descricao } : { forma }),
        ...(final === 'aberto' ? { aberto: true } : final === 'fechado' ? { aberto: false } : {}),
        dimensoesCm,
        posicao: { presaEm: typeof presaEm === 'string' && presaEm.trim() ? presaEm.trim() : null, local: typeof local === 'string' ? local : '' },
        confianca: typeof confiancaPct === 'number' ? Math.min(1, Math.max(0, confiancaPct / 100)) : confiancaPct,
      };
    }),
  };
}

/** As mensagens do validador falam do formato interno; traduz para o formato que a IA escreve. */
const paraFormatoIA = (erro: string): string =>
  erro
    .replace(/dimensoesCm\.(\w+) deve ser um número positivo/, 'dimensoesMm.$1 deve ser um inteiro positivo (mm)')
    .replace(/dimensoesCm/g, 'dimensoesMm')
    .replace(/formaMaisProxima/g, 'forma')
    .replace(/confianca deve estar entre 0 e 1/, 'confiancaPct deve estar entre 0 e 100')
    .replace(/presaEm = null/g, 'presaEm = ""');

// ---------------------------------------------------------------------------
// Loop
// ---------------------------------------------------------------------------

export interface ResultadoVisao {
  analise: AnalisePartes;
  tentativas: number;
  /** Erros de cada tentativa que falhou (para a tela de ajuste e para o relatório). */
  errosPorTentativa: string[][];
  uso: Uso;
}

export interface EntradaVisao {
  /** 1 a 5 fotos do MESMO boneco (frente, lado, costas, detalhes). */
  imagens: Imagem[];
  alturaTotalCm: number;
  /** Observação do usuário (ex.: "o chapéu é removível"). */
  observacao?: string;
}

export async function analisarFoto(ia: ModeloIA, e: EntradaVisao): Promise<ResultadoVisao> {
  if (e.imagens.length < 1 || e.imagens.length > MAX_FOTOS) throw new Error(`Envie de 1 a ${MAX_FOTOS} fotos do boneco.`);
  const varias = e.imagens.length > 1;
  let uso = usoZero();
  const errosPorTentativa: string[][] = [];
  let anterior: unknown;

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS_VISAO; tentativa++) {
    const partesTexto = [
      `Altura total desejada do amigurumi pronto: ${e.alturaTotalCm} cm (${Math.round(e.alturaTotalCm * 10)} mm).`,
      varias
        ? `As ${e.imagens.length} fotos mostram o MESMO boneco de ângulos diferentes. Combine as vistas numa análise só: ` +
          'não repita partes vistas em mais de uma foto, use as vistas laterais para medir profundidade (quanto o focinho, ' +
          'a barriga ou os pés saem para a frente) e as de costas para partes que não aparecem na frente (rabo, asas, laços). ' +
          'Dê confiança maior a partes confirmadas em mais de uma foto.'
        : '',
      e.observacao ? `Observação de quem enviou ${varias ? 'as fotos' : 'a foto'}: ${e.observacao}` : '',
    ];
    if (anterior !== undefined) {
      partesTexto.push(
        'Sua resposta anterior foi:',
        JSON.stringify(anterior),
        'Ela tem estes problemas; corrija todos e responda com a análise completa:',
        ...(errosPorTentativa.at(-1) ?? []).map((x) => `- ${paraFormatoIA(x)}`),
      );
    }
    let r: Awaited<ReturnType<ModeloIA['gerarJSON']>>;
    try {
      r = await ia.gerarJSON({
        etapa: 'visão',
        sistema: SISTEMA_VISAO,
        texto: partesTexto.filter(Boolean).join('\n'),
        imagens: e.imagens,
        schema: SCHEMA_VISAO_IA,
      });
    } catch (erro) {
      // Resposta cortada, recusa ou JSON inválido costumam ser esporádicos: conta como tentativa e pede de novo.
      // Outros erros (rede, chave, limite) sobem direto.
      if (!(erro instanceof ErroIA)) throw Object.assign(erro as Error, { errosPorTentativa, uso });
      errosPorTentativa.push([erro.message]);
      continue;
    }
    uso = somarUso(uso, r.uso);
    const v = validarAnalise(converterRespostaVisao(r.valor, e.alturaTotalCm));
    if (v.ok) return { analise: v.valor, tentativas: tentativa, errosPorTentativa, uso };
    errosPorTentativa.push(v.erros);
    anterior = r.valor;
  }
  throw Object.assign(new Error(`A análise da foto falhou em ${MAX_TENTATIVAS_VISAO} tentativas:\n- ${errosPorTentativa.at(-1)?.join('\n- ')}`), {
    errosPorTentativa,
    uso,
  });
}
