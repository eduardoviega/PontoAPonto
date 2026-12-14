// Implementação de `ModeloIA` com o Google Gemini (SDK oficial @google/genai).
// Escolhido porque a API do Claude é cobrada à parte do plano Pro; o Gemini tem camada gratuita.
// Na camada gratuita o Google pode usar o conteúdo para melhorar os produtos e os limites por minuto são baixos,
// por isso há novas tentativas automáticas em caso de 429/503.

import { ApiError, GoogleGenAI } from '@google/genai';
import { ErroIA, schemaParaAPI } from './cliente.ts';
import type { ModeloIA, PedidoDecisao, PedidoJSON, RespostaDecisao, RespostaJSON, RespostaUmaDecisao } from './cliente.ts';
import { abrirCota } from './cota.ts';
import type { Cota } from './cota.ts';

/**
 * Gratuito na camada free e rápido: em 08/12/2026 respondeu em ~3 s, contra 60–80 s do gemini-3.8-flash
 * (fila da camada gratuita), e escreveu as partes livres do coelho de exemplo válidas na 1ª tentativa.
 * Troque com GEMINI_MODELO no .env.
 */
export const MODELO_GEMINI_PADRAO = 'gemini-4-hydrogen';

const RECUSAS = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY', 'RECITATION']);
const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Modelo de decisão (aula 12): responde perguntas fechadas com probabilidade, sem tokens de saída. Troque com GEMINI_MODELO_DECISAO. */
export const MODELO_DECISAO_PADRAO = 'gemini-decision-1';

/** O pedaço do SDK que usamos (permite injetar um falso nos testes). */
export type ClienteGemini = Pick<GoogleGenAI, 'models'> & Partial<Pick<GoogleGenAI, 'decisions'>>;

/** Temperatura do pedido, a não ser que GEMINI_TEMPERATURA=padrao desligue. */
const temperaturaDe = (p: PedidoJSON): { temperature?: number } =>
  p.temperatura === undefined || process.env.GEMINI_TEMPERATURA?.trim().toLowerCase() === 'padrao' ? {} : { temperature: p.temperatura };

export interface OpcoesGemini {
  apiKey?: string;
  cliente?: ClienteGemini;
  modelo?: string;
  /** Tentativas extras quando a API responde 429 (limite) ou 5xx. */
  novasTentativas?: number;
  esperaBaseMs?: number;
  /** Tempo máximo de cada chamada (ms). */
  limiteMs?: number;
  /** Onde avisar das esperas (padrão: terminal), para nada parecer travado. */
  aviso?: (mensagem: string) => void;
  /** Modelo de decisão (padrão: GEMINI_MODELO_DECISAO ou MODELO_DECISAO_PADRAO). */
  modeloDecisao?: string;
}

export function criarModeloGemini(opcoes: OpcoesGemini = {}): ModeloIA {
  const apiKey = opcoes.apiKey ?? process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
  if (!opcoes.cliente && !apiKey) throw new Error('Defina GEMINI_API_KEY.');
  // O SDK repete pedidos sozinho e em silêncio (até 5 vezes, esperas de até 60 s); desligamos isso e
  // fazemos as novas tentativas aqui, avisando no terminal.
  const ai: ClienteGemini = opcoes.cliente ?? new GoogleGenAI({ apiKey: apiKey!, httpOptions: { retryOptions: { attempts: 1 } } });
  const limiteMs = opcoes.limiteMs ?? 120_000;
  const aviso = opcoes.aviso ?? ((m: string) => console.error(m));
  const modelo = opcoes.modelo ?? process.env.GEMINI_MODELO ?? MODELO_GEMINI_PADRAO;
  // 503 "alta demanda" pode durar minutos na camada gratuita: 5 novas tentativas (5 + 10 + 20 + 40 + 80 s).
  const novasTentativas = opcoes.novasTentativas ?? 5;
  const esperaBase = opcoes.esperaBaseMs ?? 5000;

  return {
    nome: `Gemini · ${modelo}`,
    preco: { entrada: 0, saida: 0 }, // camada gratuita
    async gerarJSON(p: PedidoJSON): Promise<RespostaJSON> {
      const partes: ({ text: string } | { inlineData: { mimeType: string; data: string } })[] = [];
      for (const img of p.imagens ?? []) partes.push({ inlineData: { mimeType: img.tipo, data: img.base64 } });
      partes.push({ text: p.texto });

      for (let tentativa = 0; ; tentativa++) {
        try {
          const r = await ai.models.generateContent({
            model: modelo,
            contents: [{ role: 'user', parts: partes }],
            config: {
              systemInstruction: p.sistema,
              responseMimeType: 'application/json',
              responseJsonSchema: schemaParaAPI(p.schema),
              ...temperaturaDe(p),
              // Uma análise ou receita usa poucos milhares de tokens (com o raciocínio). Um limite menor faz um
              // eventual loop do modelo falhar em segundos, e não em minutos, e a nova tentativa vem logo.
              maxOutputTokens: p.maxTokens ?? 16000,
              httpOptions: { timeout: limiteMs },
            },
          });
          const uso = {
            chamadas: 1,
            tokensEntrada: r.usageMetadata?.promptTokenCount ?? 0,
            tokensSaida: (r.usageMetadata?.candidatesTokenCount ?? 0) + (r.usageMetadata?.thoughtsTokenCount ?? 0),
            porModelo: { [modelo]: 1 },
          };
          if (r.promptFeedback?.blockReason) throw new ErroIA(p.etapa, `o pedido foi bloqueado (${r.promptFeedback.blockReason}).`);
          const fim = String(r.candidates?.[0]?.finishReason ?? '');
          if (RECUSAS.has(fim)) throw new ErroIA(p.etapa, `o modelo recusou o pedido (${fim}).`);
          if (fim === 'MAX_TOKENS') throw new ErroIA(p.etapa, 'a resposta foi cortada (limite de tokens).');
          const texto = r.text ?? '';
          try {
            return { valor: JSON.parse(texto), uso };
          } catch {
            throw new ErroIA(p.etapa, 'a resposta não é um JSON válido.');
          }
        } catch (e) {
          // Limite DIÁRIO (20 pedidos por modelo na camada gratuita): esperar segundos não adianta.
          if (e instanceof ApiError && e.status === 429 && limiteDiario(e.message)) throw new ErroLimiteDiario(modelo, e.message);
          if (e instanceof ApiError && (e.status === 429 || e.status >= 500) && tentativa < novasTentativas) {
            const ms = esperaBase * 2 ** tentativa;
            aviso(
              `  Gemini (${p.etapa}): ${e.status === 429 ? 'limite da camada gratuita' : `erro ${e.status} do servidor`}; ` +
                `tentando de novo em ${Math.round(ms / 1000)} s (${tentativa + 1}/${novasTentativas})…`,
            );
            await espera(ms);
            continue;
          }
          if (e instanceof Error && /abort|timeout|timed out/i.test(e.name + e.message)) {
            throw new ErroIA(p.etapa, `sem resposta em ${Math.round(limiteMs / 1000)} s (o modelo pode estar sobrecarregado).`);
          }
          if (e instanceof ApiError) throw new Error(mensagemDeErro(e, modelo));
          throw e;
        }
      }
    },
    decidir: (p: PedidoDecisao) => decidirComGemini(ai, opcoes.modeloDecisao ?? process.env.GEMINI_MODELO_DECISAO ?? MODELO_DECISAO_PADRAO, p, limiteMs),
  };
}

/** Uma chamada ao Gemini Decisions: todas as perguntas avaliadas sobre a mesma entrada (fotos + texto). */
export async function decidirComGemini(ai: ClienteGemini, modelo: string, p: PedidoDecisao, limiteMs = 120_000): Promise<RespostaDecisao> {
  if (!ai.decisions) throw new Error('Este SDK do Gemini não tem a API de decisões (atualize o @google/genai).');
  const entrada = [
    ...(p.imagens ?? []).map((img) => ({ type: 'image' as const, data: img.base64, mime_type: img.tipo })),
    { type: 'text' as const, text: p.texto },
  ];
  const perguntas = Object.fromEntries(
    Object.entries(p.perguntas).map(([id, q]) => [
      id,
      q.tipo === 'escolha'
        ? { type: 'choice' as const, instructions: q.instrucoes, criteria: q.opcoes }
        : {
            type: 'noul' as const,
            instructions: q.instrucoes,
            ...(q.seSim || q.seNao ? { criteria: { ...(q.seSim ? { true_description: q.seSim } : {}), ...(q.seNao ? { false_description: q.seNao } : {}) } } : {}),
          },
    ]),
  );
  let r: Awaited<ReturnType<NonNullable<ClienteGemini['decisions']>['create']>>;
  try {
    // A API de decisões só responde na v1beta (a versão padrão do SDK dá 404), testado em 09/12/2026.
    r = await ai.decisions.create({ model: modelo, api_version: 'v1beta', input: entrada, questions: perguntas }, { timeout: limiteMs });
  } catch (e) {
    if (e instanceof ApiError && e.status === 429 && limiteDiario(e.message)) throw new ErroLimiteDiario(modelo, e.message);
    if (e instanceof ApiError) throw new Error(mensagemDeErro(e, modelo));
    throw e;
  }
  const respostas: Record<string, RespostaUmaDecisao> = {};
  for (const [id, a] of Object.entries(r.answers ?? {})) {
    if (a.type === 'choice') respostas[id] = { tipo: 'escolha', escolha: a.choice, probabilidades: a.probabilities };
    else if (a.type === 'noul') respostas[id] = { tipo: 'simnao', probSim: a.noul };
  }
  if (Object.keys(respostas).length === 0) {
    const motivo = r.prompt_feedback?.block_reason ? ` (bloqueado: ${r.prompt_feedback.block_reason})` : '';
    throw new ErroIA(p.etapa, `o modelo de decisão não respondeu${motivo}.`);
  }
  return {
    respostas,
    uso: { chamadas: 1, tokensEntrada: r.usage?.total_input_tokens ?? 0, tokensSaida: 0, porModelo: { [modelo]: 1 } },
  };
}

// ---------------------------------------------------------------------------
// Reserva automática: vários modelos gratuitos, cada um com a sua cota diária
// ---------------------------------------------------------------------------

/**
 * Ordem testada em 08/12/2026 com a chave do projeto (tempo de uma chamada pequena):
 * hydrogen ~3 s · 3.6-flash 1,8 s · 3.5-flash 1,6 s · 3.8-flash 84 s · 3.7-flash 92 s · 3.5-flash-lite 0,8 s (mais simples).
 * O gemini-2.5-flash já foi aposentado (404).
 */
export const MODELOS_GEMINI_RESERVA = [
  'gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite',
] as const;

export interface OpcoesReserva extends Omit<OpcoesGemini, 'modelo'> {
  /** Ordem de preferência. Padrão: GEMINI_MODELOS (separados por vírgula) ou MODELOS_GEMINI_RESERVA, com GEMINI_MODELO na frente. */
  modelos?: string[];
  cota?: Cota;
  /** Faturamento ativo (GEMINI_PAGO=1): o nome e as mensagens não falam em camada gratuita. */
  pago?: boolean;
}

export function listaDeModelos(env: NodeJS.ProcessEnv = process.env): string[] {
  const lista = env.GEMINI_MODELOS ? env.GEMINI_MODELOS.split(',').map((m) => m.trim()).filter(Boolean) : [...MODELOS_GEMINI_RESERVA];
  const preferido = env.GEMINI_MODELO?.trim();
  return preferido ? [preferido, ...lista.filter((m) => m !== preferido)] : lista;
}

/**
 * Um `ModeloIA` que usa o primeiro modelo da lista com cota no dia e passa para o próximo quando a cota
 * diária acaba (contada localmente e confirmada pela própria API). Cada resposta registra o modelo em `uso.porModelo`.
 */
export function criarModeloGeminiComReserva(opcoes: OpcoesReserva = {}): ModeloIA {
  const modelos = opcoes.modelos ?? listaDeModelos();
  const cota = opcoes.cota ?? abrirCota({ chave: opcoes.apiKey ?? process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY });
  const aviso = opcoes.aviso ?? ((m: string) => console.error(m));
  const clientes = new Map<string, ModeloIA>();
  const cliente = (m: string): ModeloIA => {
    if (!clientes.has(m)) clientes.set(m, criarModeloGemini({ ...opcoes, modelo: m }));
    return clientes.get(m)!;
  };
  let fixo: string | undefined;
  const disponivel = (pular: ReadonlySet<string> = new Set()): string | undefined =>
    (fixo && !pular.has(fixo) && cota.restantes(fixo) > 0 ? fixo : modelos.find((m) => !pular.has(m) && cota.restantes(m) > 0));

  return {
    get nome() {
      const m = disponivel();
      return m ? `Gemini · ${m}${opcoes.pago ? ' (pago)' : ''}` : 'Gemini · sem cota hoje';
    },
    preco: { entrada: 0, saida: 0 },
    reservar(pedidos: number) {
      fixo = modelos.find((m) => cota.restantes(m) >= pedidos) ?? modelos.find((m) => cota.restantes(m) > 0);
      return fixo;
    },
    async gerarJSON(p: PedidoJSON): Promise<RespostaJSON> {
      // Modelos sobrecarregados neste pedido (503 mesmo depois das novas tentativas): passa para o próximo da reserva.
      const pulados = new Set<string>();
      for (;;) {
        const m = disponivel(pulados);
        if (!m) {
          throw new ErroLimiteDiario(
            modelos.join(', '),
            'todos os modelos da reserva estão sem cota hoje',
          );
        }
        try {
          const r = await cliente(m).gerarJSON(p);
          cota.registrarUso(m);
          return r;
        } catch (e) {
          if (!(e instanceof ErroLimiteDiario)) {
            if (e instanceof ErroIA) cota.registrarUso(m); // a chamada aconteceu (e contou na cota)
            if (e instanceof Error && /\b503\b|UNAVAILABLE|high demand/i.test(e.message)) {
              pulados.add(m);
              const proximo = disponivel(pulados);
              if (proximo) {
                aviso(`  Gemini: ${m} sobrecarregado agora (503); tentando o ${proximo}.`);
                continue;
              }
            }
            throw e;
          }
          cota.marcarEsgotado(m);
          if (fixo === m) fixo = undefined;
          const proximo = disponivel();
          aviso(`  Gemini: cota diária do ${m} acabou${proximo ? `; seguindo com o ${proximo}` : ''}.`);
        }
      }
    },
    async decidir(p: PedidoDecisao): Promise<RespostaDecisao> {
      // O modelo de decisão tem cota própria; não entra na reserva dos modelos generativos.
      const modelo = opcoes.modeloDecisao ?? process.env.GEMINI_MODELO_DECISAO ?? MODELO_DECISAO_PADRAO;
      if (cota.restantes(modelo) <= 0) throw new ErroLimiteDiario(modelo, `sem cota hoje para ${modelo}`);
      const cli = cliente(modelos[0] ?? MODELO_GEMINI_PADRAO);
      try {
        const r = await cli.decidir!(p);
        cota.registrarUso(modelo);
        return r;
      } catch (e) {
        if (e instanceof ErroLimiteDiario) cota.marcarEsgotado(modelo);
        throw e;
      }
    },
  };
}

const limiteDiario = (mensagem: string): boolean => /PerDay/i.test(mensagem);

/** Cota diária esgotada: o lote e o comparativo param na hora, em vez de gastar minutos em esperas inúteis. */
export class ErroLimiteDiario extends Error {
  readonly segundosParaVoltar: number | undefined;
  constructor(modelo: string, detalhes: string) {
    const cota = detalhes.match(/"quotaValue":\s*"(\d+)"/)?.[1];
    const s = Number(detalhes.match(/"retryDelay":\s*"(\d+)s"/)?.[1]);
    const quando = Number.isFinite(s) ? ` Volta em cerca de ${Math.ceil(s / 3600)} h` : ' Volta à meia-noite do Pacífico';
    super(
      detalhes.startsWith('todos')
        ? `Gemini: todos os modelos gratuitos da reserva (${modelo}) estão sem cota hoje. A cota volta por volta das 5h em Brasília.`
        : `Gemini: limite DIÁRIO da camada gratuita atingido (${cota ?? '?'} pedidos por dia para o ${modelo}).` +
            `${quando} (por volta das 5h em Brasília), ou troque o GEMINI_MODELO no .env: cada modelo tem a sua cota.`,
    );
    this.name = 'ErroLimiteDiario';
    this.segundosParaVoltar = Number.isFinite(s) ? s : undefined;
  }
}

function mensagemDeErro(e: ApiError, modelo: string): string {
  if (e.status === 400 && /api key/i.test(e.message)) return 'Gemini: chave da API inválida. Confira GEMINI_API_KEY no .env.';
  if (e.status === 403) return 'Gemini: a chave não tem permissão para este modelo/projeto.';
  if (e.status === 404) return `Gemini: modelo "${modelo}" não encontrado. Rode "npm run testar-ia" para ver os modelos disponíveis e coloque GEMINI_MODELO no .env.`;
  if (e.status === 429) return 'Gemini: limite por minuto da camada gratuita atingido. Espere alguns minutos e tente de novo.';
  return `Gemini: erro ${e.status}: ${e.message}`;
}
