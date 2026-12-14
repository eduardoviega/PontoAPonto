// Cliente de IA usado pelo projeto.
// Todo o resto do código fala com a interface `ModeloIA`, então os testes usam uma IA falsa
// e só este arquivo conhece o SDK da Anthropic. A chave fica no backend (variável de ambiente).

import Anthropic from '@anthropic-ai/sdk';
import { ARQUIVO_ENV, carregarEnv } from '../ambiente.ts';

export const MODELO_PADRAO = 'claude-opus-5-5';

export type TipoImagem = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
export interface Imagem {
  base64: string;
  tipo: TipoImagem;
}

export interface PedidoJSON {
  /** Para os registros e mensagens de erro (ex.: "visão", "parte livre: orelha"). */
  etapa: string;
  sistema: string;
  texto: string;
  /** Uma ou mais imagens (ex.: o mesmo boneco de frente, de lado e de costas), na ordem em que vão para o modelo. */
  imagens?: Imagem[];
  /** JSON Schema da resposta. Restrições que a API não aceita são removidas automaticamente. */
  schema: Record<string, unknown>;
  esforco?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /**
   * Temperatura de amostragem (aula 5): baixa para extrair dados (visão), mais alta para criar (partes livres).
   * Só o Gemini usa; o Claude segue o padrão do modelo.
   */
  temperatura?: number;
  /** Limite de tokens da resposta (com o raciocínio), quando a etapa precisa de mais que o padrão do provedor. */
  maxTokens?: number;
}

/** Temperatura de cada etapa. GEMINI_TEMPERATURA=padrao no .env desliga (usa o padrão do modelo). */
export const TEMPERATURA = { visao: 0.2, partesLivres: 0.7, montagem: 0.3, revisao: 0.2 } as const;

// ---------------------------------------------------------------------------
// Decisões tipadas (aula 12: Jev / Gemini Decisions)
// ---------------------------------------------------------------------------

/** Pergunta fechada: escolha entre opções, ou sim/não. */
export type PerguntaDecisao =
  | { tipo: 'escolha'; instrucoes: string; opcoes: Record<string, string> }
  | { tipo: 'simnao'; instrucoes: string; seSim?: string; seNao?: string };

export interface PedidoDecisao {
  etapa: string;
  /** Contexto comum a todas as perguntas (vai depois das imagens). */
  texto: string;
  imagens?: Imagem[];
  /** Perguntas por id (o id volta nas respostas). */
  perguntas: Record<string, PerguntaDecisao>;
}

export type RespostaUmaDecisao =
  | { tipo: 'escolha'; escolha: string; probabilidades: Record<string, number> }
  | { tipo: 'simnao'; probSim: number };

export interface RespostaDecisao {
  respostas: Record<string, RespostaUmaDecisao>;
  uso: Uso;
}

export interface Uso {
  chamadas: number;
  tokensEntrada: number;
  tokensSaida: number;
  /** Chamadas por modelo (com a reserva automática, mais de um modelo pode responder). */
  porModelo?: Record<string, number>;
}

export interface RespostaJSON {
  valor: unknown;
  uso: Uso;
}

export interface Preco {
  /** US$ por milhão de tokens. */
  entrada: number;
  saida: number;
}

export interface ModeloIA {
  /** Ex.: "Gemini · gemini-4-hydrogen" (aparece na interface e nos relatórios). */
  readonly nome?: string;
  /**
   * Com a reserva automática: escolhe um modelo que ainda tenha pelo menos `pedidos` na cota do dia,
   * para um trabalho (ex.: um boneco do comparativo) não trocar de modelo no meio. Devolve o modelo escolhido.
   */
  reservar?(pedidos: number): string | undefined;
  readonly preco?: Preco;
  gerarJSON(pedido: PedidoJSON): Promise<RespostaJSON>;
  /** Perguntas fechadas com probabilidade calibrada (só no Gemini, com o modelo de decisão). */
  decidir?(pedido: PedidoDecisao): Promise<RespostaDecisao>;
}

export class ErroIA extends Error {
  constructor(etapa: string, motivo: string) {
    super(`IA (${etapa}): ${motivo}`);
    this.name = 'ErroIA';
  }
}

export const usoZero = (): Uso => ({ chamadas: 0, tokensEntrada: 0, tokensSaida: 0 });
export const somarUso = (a: Uso, b: Uso): Uso => {
  const porModelo: Record<string, number> = { ...a.porModelo };
  for (const [m, n] of Object.entries(b.porModelo ?? {})) porModelo[m] = (porModelo[m] ?? 0) + n;
  return {
    chamadas: a.chamadas + b.chamadas,
    tokensEntrada: a.tokensEntrada + b.tokensEntrada,
    tokensSaida: a.tokensSaida + b.tokensSaida,
    ...(Object.keys(porModelo).length ? { porModelo } : {}),
  };
};

/** "gemini-4-hydrogen ×5, gemini-3.6-flash ×2" (para relatórios). */
export const modelosUsados = (u: Uso): string =>
  Object.entries(u.porModelo ?? {}).map(([m, n]) => `${m} ×${n}`).join(', ');

/** Preço do Claude Opus 5.5 (US$ por milhão de tokens). */
export const PRECO_CLAUDE: Preco = { entrada: 4, saida: 20 };
export const custoEmDolares = (u: Uso, preco: Preco = PRECO_CLAUDE): number =>
  (u.tokensEntrada * preco.entrada + u.tokensSaida * preco.saida) / 1e6;

// ---------------------------------------------------------------------------
// Schema para a API
// ---------------------------------------------------------------------------

/** Palavras do JSON Schema que as saídas estruturadas não aceitam (o código confere depois). */
const NAO_SUPORTADAS = new Set([
  // (o Gemini também não aceita `const`: vira `enum` de um valor, aceito pelos dois provedores)
  '$schema', '$id', 'title', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'if', 'then', 'else',
]);

/**
 * Deixa um JSON Schema no subconjunto aceito pelas saídas estruturadas:
 * tira restrições numéricas/de texto e condicionais, troca `type: [a, b]` por `anyOf`, `const` por `enum`
 * e remove `allOf` que só tinham condicionais. A validação completa continua no código.
 */
export function schemaParaAPI(no: unknown): unknown {
  if (Array.isArray(no)) return no.map(schemaParaAPI);
  if (typeof no !== 'object' || no === null) return no;
  const saida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(no)) {
    if (NAO_SUPORTADAS.has(k)) continue;
    if (k === 'allOf') {
      const resto = (v as unknown[]).map(schemaParaAPI).filter((s) => s && typeof s === 'object' && Object.keys(s).length > 0);
      if (resto.length) saida.allOf = resto;
      continue;
    }
    if (k === 'const') {
      saida.enum = [v];
      continue;
    }
    if (k === 'type' && Array.isArray(v)) {
      saida.anyOf = v.map((t) => ({ type: t }));
      continue;
    }
    // `properties` é um mapa de nomes: não pode perder chaves que coincidem com palavras reservadas.
    if (k === 'properties' && typeof v === 'object' && v !== null) {
      saida.properties = Object.fromEntries(Object.entries(v).map(([nome, s]) => [nome, schemaParaAPI(s)]));
      continue;
    }
    saida[k] = schemaParaAPI(v);
  }
  return saida;
}

// ---------------------------------------------------------------------------
// Implementação com o SDK da Anthropic
// ---------------------------------------------------------------------------

export interface OpcoesClaude {
  modelo?: string;
  cliente?: Anthropic;
}

/** Cria o cliente real. Lança erro se não houver credencial configurada. */
export function criarModeloClaude(opcoes: OpcoesClaude = {}): ModeloIA {
  const cliente = opcoes.cliente ?? new Anthropic();
  const modelo = opcoes.modelo ?? process.env.AMIGURUMI_MODELO ?? MODELO_PADRAO;

  return {
    nome: `Claude · ${modelo}`,
    preco: PRECO_CLAUDE,
    async gerarJSON(p: PedidoJSON): Promise<RespostaJSON> {
      const conteudo: Anthropic.Beta.BetaContentBlockParam[] = [];
      for (const img of p.imagens ?? []) {
        conteudo.push({ type: 'image', source: { type: 'base64', media_type: img.tipo, data: img.base64 } });
      }
      conteudo.push({ type: 'text', text: p.texto });

      // Streaming evita timeout em respostas longas; o fallback do servidor cobre recusas indevidas.
      const resposta = await cliente.beta.messages
        .stream({
          model: modelo,
          max_tokens: 32000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: p.sistema,
          output_config: {
            effort: p.esforco ?? 'high',
            format: { type: 'json_schema', schema: schemaParaAPI(p.schema) as Record<string, unknown> },
          },
          messages: [{ role: 'user', content: conteudo }],
        })
        .finalMessage();

      const uso: Uso = {
        chamadas: 1,
        tokensEntrada:
          resposta.usage.input_tokens + (resposta.usage.cache_read_input_tokens ?? 0) + (resposta.usage.cache_creation_input_tokens ?? 0),
        tokensSaida: resposta.usage.output_tokens,
        porModelo: { [modelo]: 1 },
      };
      if (resposta.stop_reason === 'refusal') throw new ErroIA(p.etapa, 'o modelo recusou o pedido.');
      if (resposta.stop_reason === 'max_tokens') throw new ErroIA(p.etapa, 'a resposta foi cortada (limite de tokens).');

      const texto = resposta.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('');
      try {
        return { valor: JSON.parse(texto), uso };
      } catch {
        throw new ErroIA(p.etapa, 'a resposta não é um JSON válido.');
      }
    },
  };
}

/** Provedores de IA. Uma geração usa um só, do começo ao fim (não mistura). */
export const PROVEDORES = ['gemini', 'ollama', 'claude'] as const;
export type Provedor = (typeof PROVEDORES)[number];
export const ehProvedor = (x: unknown): x is Provedor => typeof x === 'string' && (PROVEDORES as readonly string[]).includes(x);

/** Provedor padrão: AMIGURUMI_PROVEDOR no .env; sem ele, o Gemini. */
export function provedorPadrao(env: NodeJS.ProcessEnv = process.env): Provedor {
  const p = env.AMIGURUMI_PROVEDOR?.trim().toLowerCase();
  return ehProvedor(p) ? p : 'gemini';
}

/**
 * IA do provedor pedido (padrão: provedorPadrao), lendo antes o .env da raiz do projeto:
 * - gemini: precisa de GEMINI_API_KEY. Com GEMINI_PAGO=1 (faturamento ativo na chave) usa só o GEMINI_MODELO
 *   (padrão gemini-4-hydrogen), sem limite diário e sem cair para modelos mais fracos; sem ele, a reserva
 *   automática entre os modelos da camada gratuita (20 pedidos por dia por modelo);
 * - ollama: modelo local (qwen2.5vl:7b), sem chave;
 * - claude: precisa de ANTHROPIC_API_KEY.
 * `undefined` se o provedor pedido não tem chave.
 */
export async function modeloDoAmbiente(opcoes: { arquivoEnv?: string | null; provedor?: Provedor } = {}): Promise<ModeloIA | undefined> {
  // As chaves podem estar no .env da raiz do projeto (null = não ler o arquivo, usado nos testes).
  if (opcoes.arquivoEnv !== null) carregarEnv(opcoes.arquivoEnv ?? ARQUIVO_ENV);
  const env = process.env;
  const provedor = opcoes.provedor ?? provedorPadrao(env);
  const temGemini = !!(env.GEMINI_API_KEY || env.GOOGLE_API_KEY);
  const temClaude = !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE);
  try {
    if (provedor === 'ollama') {
      const { criarModeloOllama } = await import('./ollama.ts');
      return criarModeloOllama();
    }
    if (provedor === 'claude') return temClaude ? criarModeloClaude() : undefined;
    if (!temGemini) return undefined;
    const { criarModeloGeminiComReserva, MODELO_GEMINI_PADRAO } = await import('./gemini.ts');
    if (geminiPago(env)) {
      const { abrirCota } = await import('./cota.ts');
      // Pago: um modelo só, sem limite diário (a cota em memória só marca um 429 diário de verdade).
      return criarModeloGeminiComReserva({
        modelos: [env.GEMINI_MODELO?.trim() || MODELO_GEMINI_PADRAO],
        cota: abrirCota({ arquivo: null, limite: Number.POSITIVE_INFINITY }),
        pago: true,
      });
    }
    return criarModeloGeminiComReserva();
  } catch {
    return undefined;
  }
}

export const geminiPago = (env: NodeJS.ProcessEnv = process.env): boolean => /^(1|sim|true)$/i.test(env.GEMINI_PAGO?.trim() ?? '');

export interface SituacaoProvedor {
  id: Provedor;
  /** Ex.: "Gemini · gemini-4-hydrogen (pago)", "Local · qwen2.5vl:7b". */
  nome: string;
  disponivel: boolean;
  /** Por que não está disponível (para a interface). */
  motivo?: string;
}

/** Gemini e local (o Claude fica só pelo .env): se dá para usar cada um agora. */
export async function situacaoDosProvedores(): Promise<SituacaoProvedor[]> {
  carregarEnv(ARQUIVO_ENV);
  const env = process.env;
  const temGemini = !!(env.GEMINI_API_KEY || env.GOOGLE_API_KEY);
  const { verificarOllama, MODELO_OLLAMA_PADRAO } = await import('./ollama.ts');
  const modeloLocal = env.OLLAMA_MODELO?.trim() || MODELO_OLLAMA_PADRAO;
  const local = await verificarOllama();
  const modeloGemini = env.GEMINI_MODELO?.trim() || 'gemini-4-hydrogen';
  return [
    {
      id: 'gemini',
      nome: geminiPago(env) ? `Gemini · ${modeloGemini} (pago)` : 'Gemini · camada gratuita (20 pedidos/dia por modelo)',
      disponivel: temGemini,
      ...(temGemini ? {} : { motivo: 'falta GEMINI_API_KEY no .env' }),
    },
    { id: 'ollama', nome: `Local · ${modeloLocal} (Ollama)`, disponivel: local.ok, ...(local.ok ? {} : { motivo: local.motivo }) },
  ];
}
