import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { criarModeloOllama } from '../src/ia/ollama.ts';

const resposta = (corpo: unknown, status = 200): Response => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

test('Ollama: pedido local com schema, foto reduzida, keep_alive 0; lê JSON e uso', async () => {
  const pedidos: Record<string, any>[] = [];
  const ia = criarModeloOllama({
    ladoMax: 100,
    fetch: (async (url: string, init: RequestInit) => {
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      pedidos.push(JSON.parse(String(init.body)));
      return resposta({ message: { content: '{"x":3}' }, done_reason: 'stop', prompt_eval_count: 50, eval_count: 7 });
    }) as typeof fetch,
  });
  const png = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#c86' } }).png().toBuffer();
  const r = await ia.gerarJSON({
    etapa: 'teste', sistema: 's', texto: 't', temperatura: 0.2,
    imagens: [{ base64: png.toString('base64'), tipo: 'image/png' }],
    schema: { type: 'object', properties: { x: { type: 'integer', const: 3 } }, required: ['x'] },
  });
  assert.deepEqual(r.valor, { x: 3 });
  assert.deepEqual(r.uso, { chamadas: 1, tokensEntrada: 50, tokensSaida: 7, porModelo: { 'qwen2.5vl:7b': 1 } });
  const p = pedidos[0]!;
  assert.equal(p.model, 'qwen2.5vl:7b');
  assert.equal(p.keep_alive, 0);
  assert.equal(p.options.temperature, 0.2);
  assert.deepEqual(p.format.properties.x.enum, [3], 'const vira enum (schemaParaAPI)');
  const meta = await sharp(Buffer.from(p.messages[1].images[0], 'base64')).metadata();
  assert.equal(meta.width, 100, 'foto reduzida ao lado máximo');
});

test('Ollama: erros com mensagem em português (fora do ar, modelo não baixado, JSON inválido)', async () => {
  const pedido = { etapa: 'visão', sistema: 's', texto: 't', schema: { type: 'object' } };
  const fora = criarModeloOllama({ fetch: (async () => { throw new TypeError('fetch failed'); }) as typeof fetch });
  await assert.rejects(fora.gerarJSON(pedido), /não respondeu/);
  const semModelo = criarModeloOllama({ fetch: (async () => resposta({ error: 'model "qwen2.5vl:7b" not found, try pulling it first' }, 404)) as typeof fetch });
  await assert.rejects(semModelo.gerarJSON(pedido), /ollama pull qwen2\.5vl:7b/);
  const ruim = criarModeloOllama({ fetch: (async () => resposta({ message: { content: 'oi' } })) as typeof fetch });
  await assert.rejects(ruim.gerarJSON(pedido), /não é um JSON válido/);
});

test('Ollama: decisões fechadas viram um JSON só; a escolha vale 1', async () => {
  const ia = criarModeloOllama({ fetch: (async () => resposta({ message: { content: '{"forma":"oval","aberta":true,"qtd":"9"}' } })) as typeof fetch });
  const r = await ia.decidir!({
    etapa: 'conferência', texto: 'fotos',
    perguntas: {
      forma: { tipo: 'escolha', instrucoes: 'Qual forma?', opcoes: { esfera: 'bola', oval: 'ovo' } },
      aberta: { tipo: 'simnao', instrucoes: 'Aberta?' },
      qtd: { tipo: 'escolha', instrucoes: 'Quantas?', opcoes: { '1': 'uma', '2': 'duas' } },
    },
  });
  assert.deepEqual(r.respostas.forma, { tipo: 'escolha', escolha: 'oval', probabilidades: { esfera: 0, oval: 1 } });
  assert.deepEqual(r.respostas.aberta, { tipo: 'simnao', probSim: 1 });
  assert.equal(r.respostas.qtd, undefined, 'opção fora da lista fica sem resposta');
});

test('verificarOllama: no ar com o modelo, sem o modelo, fora do ar', async () => {
  const { verificarOllama } = await import('../src/ia/ollama.ts');
  const tags = (nomes: string[]) => (async () => resposta({ models: nomes.map((name) => ({ name, model: name })) })) as typeof fetch;
  assert.deepEqual(await verificarOllama({ modelo: 'qwen2.5vl:7b', fetch: tags(['qwen2.5vl:7b']) }), { ok: true });
  assert.match((await verificarOllama({ modelo: 'qwen2.5vl:7b', fetch: tags(['llama3:8b']) })).motivo!, /ollama pull qwen2\.5vl:7b/);
  assert.match((await verificarOllama({ fetch: (async () => { throw new TypeError('x'); }) as typeof fetch })).motivo!, /fora do ar/);
});

test('visão: detalhe com o mesmo id de uma parte é a mesma coisa listada duas vezes (fica a parte)', async () => {
  const { converterRespostaVisao } = await import('../src/ia/visao.ts');
  const a = converterRespostaVisao({
    partes: [{ id: 'corpo', presaEm: '' }, { id: 'olho', presaEm: 'corpo' }],
    detalhes: [{ id: 'olho', presaEm: 'corpo' }, { id: 'boca', presaEm: 'corpo' }],
  }, 8) as { detalhes: { id: string }[] };
  assert.deepEqual(a.detalhes.map((d) => d.id), ['boca']);
});
