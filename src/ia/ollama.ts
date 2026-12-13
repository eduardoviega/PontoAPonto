// Provedor local: Ollama (http://127.0.0.1:11434) com um modelo de visão rodando na placa de vídeo deste computador.
// Padrão: qwen2.5vl:7b (cabe em 8 GB comprimido em 4 bits). Nada sai do computador: sem chave, sem cota.
//
// .env: AMIGURUMI_PROVEDOR=ollama (padrão), OLLAMA_MODELO=qwen2.5vl:7b, OLLAMA_URL=http://127.0.0.1:11434,
//       OLLAMA_LADO_MAX=896 (px de cada foto enviada), OLLAMA_CONTEXTO=16384 (tokens).
//
// O modelo sai da memória da placa logo depois de cada pedido (keep_alive 0): o Hunyuan3D, que gera a malha, usa a
// mesma placa e não cabe junto.

import sharp from 'sharp';
import type { Imagem, ModeloIA, PedidoDecisao, PedidoJSON, RespostaDecisao, RespostaJSON, RespostaUmaDecisao } from './cliente.ts';
import { ErroIA, schemaParaAPI } from './cliente.ts';

export const MODELO_OLLAMA_PADRAO = 'qwen2.5vl:7b';

export interface OpcoesOllama {
  modelo?: string;
  url?: string;
  /** Maior lado de cada foto enviada, em px. A visão do Qwen gasta ~1 token a cada 28×28 px: 5 fotos de 1600 px
   *  passariam de 16 mil tokens e não caberiam na placa junto com o modelo. As coordenadas são de 0 a 1000. */
  ladoMax?: number;
  contexto?: number;
  /** Para os testes: substitui o fetch. */
  fetch?: typeof fetch;
}

interface RespostaChat {
  message?: { content?: string };
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

async function reduzir(img: Imagem, ladoMax: number): Promise<string> {
  const buf = await sharp(Buffer.from(img.base64, 'base64')).rotate()
    .resize(ladoMax, ladoMax, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  return buf.toString('base64');
}

/** O Ollama está no ar e com o modelo baixado? (resposta rápida para a interface; não carrega o modelo) */
export async function verificarOllama(opcoes: { modelo?: string; url?: string; fetch?: typeof fetch } = {}): Promise<{ ok: boolean; motivo?: string }> {
  const env = process.env;
  const modelo = opcoes.modelo ?? env.OLLAMA_MODELO?.trim() ?? MODELO_OLLAMA_PADRAO;
  const url = (opcoes.url ?? env.OLLAMA_URL?.trim() ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  try {
    const r = await (opcoes.fetch ?? fetch)(`${url}/api/tags`, { signal: AbortSignal.timeout(1500) });
    const dados = (await r.json()) as { models?: { name?: string; model?: string }[] };
    const nomes = (dados.models ?? []).flatMap((m) => [m.name, m.model]).filter(Boolean) as string[];
    const tem = nomes.some((n) => n === modelo || n === `${modelo}:latest`);
    return tem ? { ok: true } : { ok: false, motivo: `modelo ${modelo} não baixado (rode: ollama pull ${modelo})` };
  } catch {
    return { ok: false, motivo: 'Ollama fora do ar (abra o Ollama)' };
  }
}

export function criarModeloOllama(opcoes: OpcoesOllama = {}): ModeloIA {
  const env = process.env;
  const modelo = opcoes.modelo ?? env.OLLAMA_MODELO?.trim() ?? MODELO_OLLAMA_PADRAO;
  const url = (opcoes.url ?? env.OLLAMA_URL?.trim() ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const ladoMax = opcoes.ladoMax ?? (Number(env.OLLAMA_LADO_MAX) || 896);
  const contexto = opcoes.contexto ?? (Number(env.OLLAMA_CONTEXTO) || 16384);
  const buscar = opcoes.fetch ?? fetch;

  async function gerarJSON(p: PedidoJSON): Promise<RespostaJSON> {
    const imagens = await Promise.all((p.imagens ?? []).map((i) => reduzir(i, ladoMax)));
    const corpo = {
      model: modelo,
      stream: false,
      keep_alive: 0,
      format: schemaParaAPI(p.schema),
      options: { num_ctx: contexto, ...(p.temperatura === undefined ? {} : { temperature: p.temperatura }) },
      messages: [
        { role: 'system', content: `${p.sistema}\n\nResponda só com o JSON pedido, sem texto fora dele.` },
        { role: 'user', content: p.texto, ...(imagens.length ? { images: imagens } : {}) },
      ],
    };
    let r: Response;
    try {
      r = await buscar(`${url}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
    } catch {
      throw new ErroIA(p.etapa, `o Ollama não respondeu em ${url}. Abra o Ollama (ícone na bandeja do Windows) ou rode "ollama serve".`);
    }
    const dados = (await r.json().catch(() => ({}))) as RespostaChat;
    if (!r.ok || dados.error) {
      const msg = dados.error ?? `HTTP ${r.status}`;
      if (/not found|pull/i.test(msg)) throw new ErroIA(p.etapa, `o modelo ${modelo} não está instalado. Rode: ollama pull ${modelo}`);
      throw new ErroIA(p.etapa, `o Ollama recusou o pedido (${msg}).`);
    }
    if (dados.done_reason === 'length') throw new ErroIA(p.etapa, 'a resposta foi cortada (limite de tokens).');
    const texto = dados.message?.content ?? '';
    let valor: unknown;
    try {
      valor = JSON.parse(texto);
    } catch {
      throw new ErroIA(p.etapa, 'a resposta não é um JSON válido.');
    }
    const uso = { chamadas: 1, tokensEntrada: dados.prompt_eval_count ?? 0, tokensSaida: dados.eval_count ?? 0, porModelo: { [modelo]: 1 } };
    return { valor, uso };
  }

  /**
   * Perguntas fechadas pelo mesmo modelo, numa resposta JSON só. O Ollama não dá probabilidade calibrada como o
   * modelo de decisão do Gemini: a escolha do modelo vale 1 e as outras opções 0 (sim/não: 1 ou 0).
   */
  async function decidir(p: PedidoDecisao): Promise<RespostaDecisao> {
    const propriedades: Record<string, unknown> = {};
    const linhas: string[] = [];
    for (const [id, q] of Object.entries(p.perguntas)) {
      if (q.tipo === 'escolha') {
        propriedades[id] = { type: 'string', enum: Object.keys(q.opcoes) };
        linhas.push(`- ${id}: ${q.instrucoes} Opções: ${Object.entries(q.opcoes).map(([k, v]) => `"${k}" (${v})`).join('; ')}.`);
      } else {
        propriedades[id] = { type: 'boolean' };
        linhas.push(`- ${id}: ${q.instrucoes} true = ${q.seSim ?? 'sim'}; false = ${q.seNao ?? 'não'}.`);
      }
    }
    const r = await gerarJSON({
      etapa: p.etapa,
      sistema: 'Você responde perguntas fechadas sobre fotos de um boneco. Para cada pergunta, escolha uma opção.',
      texto: `${p.texto}\n\nPerguntas (responda cada id):\n${linhas.join('\n')}`,
      ...(p.imagens ? { imagens: p.imagens } : {}),
      schema: { type: 'object', properties: propriedades, required: Object.keys(propriedades) },
      temperatura: 0,
    });
    const v = (r.valor ?? {}) as Record<string, unknown>;
    const respostas: Record<string, RespostaUmaDecisao> = {};
    for (const [id, q] of Object.entries(p.perguntas)) {
      if (q.tipo === 'escolha') {
        const escolha = typeof v[id] === 'string' && v[id] as string in q.opcoes ? v[id] as string : undefined;
        if (escolha) respostas[id] = { tipo: 'escolha', escolha, probabilidades: Object.fromEntries(Object.keys(q.opcoes).map((k) => [k, k === escolha ? 1 : 0])) };
      } else if (typeof v[id] === 'boolean') {
        respostas[id] = { tipo: 'simnao', probSim: v[id] ? 1 : 0 };
      }
    }
    return { respostas, uso: r.uso };
  }

  return { nome: `Ollama · ${modelo} (local)`, gerarJSON, decidir };
}
