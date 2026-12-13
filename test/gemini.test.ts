import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '@google/genai';
import { criarModeloGemini } from '../src/ia/gemini.ts';
import type { ClienteGemini } from '../src/ia/gemini.ts';
import { modeloDoAmbiente, schemaParaAPI } from '../src/ia/cliente.ts';
import { SCHEMA_ANALISE } from '../src/schema-partes.ts';
import { SCHEMA_RECEITA_LIVRE } from '../src/ia/partes-livres.ts';

type Resposta = { text?: string; candidates?: { finishReason?: string }[]; usageMetadata?: Record<string, number>; promptFeedback?: { blockReason?: string } };

/** Cliente falso: cada item é uma resposta ou um erro a lançar. */
function falso(roteiro: (Resposta | Error)[]): { cliente: ClienteGemini; pedidos: unknown[] } {
  const pedidos: unknown[] = [];
  const cliente = {
    models: {
      generateContent: async (params: unknown) => {
        pedidos.push(params);
        const r = roteiro.shift();
        if (!r) throw new Error('acabou o roteiro');
        if (r instanceof Error) throw r;
        return r;
      },
    },
  } as unknown as ClienteGemini;
  return { cliente, pedidos };
}

const pedido = {
  etapa: 'teste', sistema: 'sis', texto: 'oi', schema: { type: 'object', properties: { op: { const: 'pb' } } },
  imagens: [{ base64: 'AAAA', tipo: 'image/png' as const }, { base64: 'BBBB', tipo: 'image/jpeg' as const }],
};

test('schema para a API: sem const (o Gemini não aceita), sem palavras não suportadas', () => {
  for (const sc of [SCHEMA_ANALISE, SCHEMA_RECEITA_LIVRE]) {
    const s = JSON.stringify(schemaParaAPI(sc));
    for (const k of ['"const"', '"$schema"', '"if"', '"pattern"', '"exclusiveMinimum"', '"minLength"']) assert.ok(!s.includes(k), k);
  }
  assert.ok(JSON.stringify(schemaParaAPI(SCHEMA_RECEITA_LIVRE)).includes('"enum":["anel"]'));
});

test('Gemini: monta o pedido com imagem, sistema e JSON Schema e lê o uso', async () => {
  const { cliente, pedidos } = falso([{ text: '{"ok":true}', candidates: [{ finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3 } }]);
  const r = await criarModeloGemini({ cliente, modelo: 'gemini-x' }).gerarJSON(pedido);
  assert.deepEqual(r.valor, { ok: true });
  assert.deepEqual(r.uso, { chamadas: 1, tokensEntrada: 10, tokensSaida: 8, porModelo: { 'gemini-x': 1 } });
  const p = pedidos[0] as { model: string; contents: { parts: unknown[] }[]; config: Record<string, unknown> };
  assert.equal(p.model, 'gemini-x');
  assert.deepEqual(p.contents[0]!.parts[0], { inlineData: { mimeType: 'image/png', data: 'AAAA' } });
  assert.deepEqual(p.contents[0]!.parts[1], { inlineData: { mimeType: 'image/jpeg', data: 'BBBB' } });
  assert.deepEqual(p.contents[0]!.parts[2], { text: 'oi' });
  assert.equal(p.config.systemInstruction, 'sis');
  assert.equal(p.config.responseMimeType, 'application/json');
  assert.deepEqual(p.config.responseJsonSchema, { type: 'object', properties: { op: { enum: ['pb'] } } });
});

test('Gemini: limite (429) espera e tenta de novo', async () => {
  const { cliente, pedidos } = falso([new ApiError({ message: 'quota', status: 429 }), { text: '{"a":1}', candidates: [{ finishReason: 'STOP' }] }]);
  const r = await criarModeloGemini({ cliente, esperaBaseMs: 1, aviso: () => {} }).gerarJSON(pedido);
  assert.deepEqual(r.valor, { a: 1 });
  assert.equal(pedidos.length, 2);
});

test('Gemini: recusa, corte e JSON inválido viram ErroIA (o loop tenta de novo); 404 explica o que fazer', async () => {
  const m = (rs: (Resposta | Error)[]) => criarModeloGemini({ cliente: falso(rs).cliente, esperaBaseMs: 1, novasTentativas: 0 });
  await assert.rejects(m([{ text: '', candidates: [{ finishReason: 'SAFETY' }] }]).gerarJSON(pedido), { name: 'ErroIA', message: /recusou/ });
  await assert.rejects(m([{ text: '{', candidates: [{ finishReason: 'MAX_TOKENS' }] }]).gerarJSON(pedido), /cortada/);
  await assert.rejects(m([{ text: 'oi', candidates: [{ finishReason: 'STOP' }] }]).gerarJSON(pedido), /não é um JSON válido/);
  await assert.rejects(m([new ApiError({ message: 'not found', status: 404 })]).gerarJSON(pedido), /testar-ia/);
});

test('escolha do provedor pelas chaves do ambiente', async () => {
  const salvo = { ...process.env };
  try {
    for (const k of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE', 'AMIGURUMI_PROVEDOR', 'GEMINI_PAGO', 'GEMINI_MODELO', 'GEMINI_MODELOS', 'OLLAMA_MODELO']) delete process.env[k];
    // Padrão: Gemini; sem a chave, sem IA (não troca sozinho de provedor).
    assert.equal(await modeloDoAmbiente({ arquivoEnv: null }), undefined);
    assert.match((await modeloDoAmbiente({ arquivoEnv: null, provedor: 'ollama' }))!.nome!, /^Ollama · qwen2\.5vl:7b/, 'local não precisa de chave');
    process.env.GEMINI_API_KEY = 'x';
    process.env.ANTHROPIC_API_KEY = 'y';
    assert.match((await modeloDoAmbiente({ arquivoEnv: null }))!.nome!, /^Gemini · gemini-4-hydrogen$/);
    process.env.GEMINI_PAGO = '1';
    assert.equal((await modeloDoAmbiente({ arquivoEnv: null }))!.nome, 'Gemini · gemini-4-hydrogen (pago)');
    process.env.AMIGURUMI_PROVEDOR = 'ollama';
    assert.match((await modeloDoAmbiente({ arquivoEnv: null }))!.nome!, /^Ollama/);
    assert.match((await modeloDoAmbiente({ arquivoEnv: null, provedor: 'gemini' }))!.nome!, /^Gemini/, 'a escolha da interface vence o .env');
    process.env.AMIGURUMI_PROVEDOR = 'claude';
    assert.match((await modeloDoAmbiente({ arquivoEnv: null }))!.nome!, /^Claude/);
    delete process.env.ANTHROPIC_API_KEY;
    assert.equal(await modeloDoAmbiente({ arquivoEnv: null }), undefined, 'provedor escolhido sem chave: sem IA, não troca');
  } finally {
    process.env = salvo;
  }
});

test('.env: lê chaves do arquivo sem sobrescrever o que já está no terminal', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { carregarEnv } = await import('../src/ambiente.ts');
  const arq = join(mkdtempSync(join(tmpdir(), 'env-')), '.env');
  writeFileSync(arq, '# comentário\nTESTE_ENV_A=do-arquivo\nTESTE_ENV_B="com espaço"\nTESTE_ENV_C=\n');
  process.env.TESTE_ENV_B = 'do-terminal';
  try {
    assert.deepEqual(carregarEnv(arq), ['TESTE_ENV_A']);
    assert.equal(process.env.TESTE_ENV_A, 'do-arquivo');
    assert.equal(process.env.TESTE_ENV_B, 'do-terminal');
    assert.equal(process.env.TESTE_ENV_C, undefined, 'valor vazio não conta como chave');
    assert.deepEqual(carregarEnv(join(tmpdir(), 'nao-existe.env')), []);
  } finally {
    delete process.env.TESTE_ENV_A;
    delete process.env.TESTE_ENV_B;
  }
});

test('Gemini: limite DIÁRIO não fica esperando; erro diz a cota e quando volta', async () => {
  const { ErroLimiteDiario } = await import('../src/ia/gemini.ts');
  const msg = '{"error":{"code":429,"details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","quotaValue":"20"}]},{"retryDelay":"33577s"}]}}';
  const { cliente, pedidos } = falso([new ApiError({ message: msg, status: 429 })]);
  const m = criarModeloGemini({ cliente, modelo: 'gemini-x', esperaBaseMs: 1, aviso: () => {} });
  await assert.rejects(m.gerarJSON(pedido), (e: unknown) => {
    assert.ok(e instanceof ErroLimiteDiario);
    assert.match((e as Error).message, /20 pedidos por dia para o gemini-x/);
    assert.match((e as Error).message, /cerca de 10 h/);
    return true;
  });
  assert.equal(pedidos.length, 1, 'não tentou de novo');
});

test('cota diária: conta por modelo, respeita o limite e zera quando muda o dia no Pacífico', async () => {
  const { abrirCota, diaDoPacifico } = await import('../src/ia/cota.ts');
  let dia = '2026-12-08';
  const cota = abrirCota({ arquivo: null, limite: 2, hoje: () => dia });
  cota.registrarUso('a');
  assert.equal(cota.restantes('a'), 1);
  cota.registrarUso('a');
  assert.equal(cota.restantes('a'), 0);
  cota.marcarEsgotado('b');
  assert.equal(cota.restantes('b'), 0);
  dia = '2026-12-09';
  assert.equal(cota.restantes('a'), 2);
  assert.equal(cota.restantes('b'), 2);
  // 08/12 às 04h UTC ainda é dia 07 no Pacífico
  assert.equal(diaDoPacifico(new Date('2026-12-08T04:00:00Z')), '2026-12-07');
});

test('reserva: quando a cota diária de um modelo acaba, segue no próximo e registra quem respondeu', async () => {
  const { criarModeloGeminiComReserva } = await import('../src/ia/gemini.ts');
  const { abrirCota } = await import('../src/ia/cota.ts');
  const diario = '{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","quotaValue":"20"}';
  const chamados: string[] = [];
  const cliente = {
    models: {
      generateContent: async (params: { model: string }) => {
        chamados.push(params.model);
        if (params.model === 'm1') throw new ApiError({ message: diario, status: 429 });
        return { text: '{"ok":1}', candidates: [{ finishReason: 'STOP' }] };
      },
    },
  } as unknown as ClienteGemini;
  const avisos: string[] = [];
  const cota = abrirCota({ arquivo: null, limite: 2 });
  const ia = criarModeloGeminiComReserva({ cliente, modelos: ['m1', 'm2', 'm3'], cota, esperaBaseMs: 1, aviso: (m) => avisos.push(m) });
  const r = await ia.gerarJSON(pedido);
  assert.deepEqual(chamados, ['m1', 'm2']);
  assert.deepEqual(r.uso.porModelo, { m2: 1 });
  assert.match(avisos[0]!, /cota diária do m1 acabou; seguindo com o m2/);
  assert.equal(ia.nome, 'Gemini · m2');
  // reservar(2): m2 só tem 1 pedido sobrando, então o boneco inteiro vai para o m3
  assert.equal(ia.reservar!(2), 'm3');
  await ia.gerarJSON(pedido);
  assert.equal(chamados.at(-1), 'm3');
  // m2 e m3 esgotam: erro claro
  await ia.gerarJSON(pedido);
  await ia.gerarJSON(pedido);
  await assert.rejects(ia.gerarJSON(pedido), /todos os modelos gratuitos da reserva/);
});

test('lista de modelos: GEMINI_MODELO vai para a frente; GEMINI_MODELOS troca a lista', async () => {
  const { listaDeModelos, MODELOS_GEMINI_RESERVA } = await import('../src/ia/gemini.ts');
  assert.deepEqual(listaDeModelos({}), [...MODELOS_GEMINI_RESERVA]);
  assert.equal(listaDeModelos({ GEMINI_MODELO: 'gemini-3.5-flash' })[0], 'gemini-3.5-flash');
  assert.equal(listaDeModelos({ GEMINI_MODELO: 'gemini-3.5-flash' }).filter((m) => m === 'gemini-3.5-flash').length, 1);
  assert.deepEqual(listaDeModelos({ GEMINI_MODELOS: 'x, y' }), ['x', 'y']);
});

test('cota: trocar a chave zera a contagem (a cota é do projeto da chave); a chave não vai para o arquivo', async () => {
  const { abrirCota } = await import('../src/ia/cota.ts');
  const { mkdtempSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const arquivo = join(mkdtempSync(join(tmpdir(), 'cota-')), 'c.json');
  const a = abrirCota({ arquivo, limite: 20, hoje: () => '2026-12-08', chave: 'chave-antiga-secreta' });
  a.marcarEsgotado('m');
  assert.equal(a.restantes('m'), 0);
  assert.ok(!readFileSync(arquivo, 'utf8').includes('chave-antiga-secreta'));
  const b = abrirCota({ arquivo, limite: 20, hoje: () => '2026-12-08', chave: 'chave-nova' });
  assert.equal(b.restantes('m'), 20);
  const c = abrirCota({ arquivo, limite: 20, hoje: () => '2026-12-08', chave: 'chave-nova' });
  assert.equal(c.restantes('m'), 20);
});

test('reserva: modelo sobrecarregado (503) passa para o próximo, sem gastar a cota dele', async () => {
  const { criarModeloGeminiComReserva } = await import('../src/ia/gemini.ts');
  const { abrirCota } = await import('../src/ia/cota.ts');
  const chamados: string[] = [];
  const cliente = {
    models: {
      generateContent: async (params: { model: string }) => {
        chamados.push(params.model);
        if (params.model === 'm1') throw new ApiError({ message: '{"error":{"code":503,"message":"high demand","status":"UNAVAILABLE"}}', status: 503 });
        return { text: '{"ok":1}', candidates: [{ finishReason: 'STOP' }] };
      },
    },
  } as unknown as ClienteGemini;
  const avisos: string[] = [];
  const cota = abrirCota({ arquivo: null, limite: 5 });
  const ia = criarModeloGeminiComReserva({ cliente, modelos: ['m1', 'm2'], cota, esperaBaseMs: 1, aviso: (m) => avisos.push(m) });
  const r = await ia.gerarJSON(pedido);
  assert.equal(chamados.at(-1), 'm2');
  assert.deepEqual(r.uso.porModelo, { m2: 1 });
  assert.ok(avisos.some((a) => /m1 sobrecarregado agora \(503\); tentando o m2/.test(a)));
  assert.equal(cota.restantes('m1'), 5);
});
