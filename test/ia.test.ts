import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ErroIA, schemaParaAPI } from '../src/ia/cliente.ts';
import { SCHEMA_VISAO_IA, analisarFoto, converterRespostaVisao } from '../src/ia/visao.ts';
import { escreverParteLivre, lerReceitaLivre, textoPedido } from '../src/ia/partes-livres.ts';
import { gerarEsfera, gerarOval } from '../src/gerador.ts';
import { SCHEMA_ANALISE } from '../src/schema-partes.ts';
import type { AnalisePartes, Carreira, ParteLivre } from '../src/tipos.ts';
import { IAFalsa, recusa } from './ia-falsa.ts';

/** O urso de exemplo só com as partes: estes testes conferem a conversão das partes (os detalhes têm testes próprios). */
const urso = (): AnalisePartes => {
  const { detalhes: _detalhes, ...a } = JSON.parse(readFileSync('exemplos/urso.partes.json', 'utf8')) as AnalisePartes;
  return a;
};

/** Converte uma análise interna (cm) para o formato que a IA de visão escreve (mm inteiros, %). */
const respostaIA = (a: AnalisePartes) => ({
  partes: a.partes.map((p) => ({
    id: p.id, nome: p.nome, tipo: p.tipo, forma: p.tipo === 'primitiva' ? p.forma : p.formaMaisProxima,
    descricao: p.tipo === 'livre' ? p.descricao : '', cor: p.cor, quantidade: p.quantidade,
    final: p.aberto === undefined ? 'padrao' : p.aberto ? 'aberto' : 'fechado',
    dimensoesMm: { diametro: 0, altura: 0, comprimento: 0, largura: 0, ...Object.fromEntries(Object.entries(p.dimensoesCm).map(([k, v]) => [k, Math.round((v as number) * 10)])) },
    presaEm: p.posicao.presaEm ?? '', local: p.posicao.local, confiancaPct: Math.round(p.confianca * 100),
  })),
});
const compacta = (cs: Carreira[]) => ({ carreiras: cs.map(({ n, ops, total, alca }) => ({ n, ops, total, ...(alca ? { alca } : {}) })), notas: [] });

/** Variação válida de uma receita do gerador (uma carreira reta a mais): a IA "adaptou" a forma básica. */
const variar = (cs: Carreira[]): Carreira[] => {
  const i = cs.findIndex((c, k) => k > 0 && c.ops.length === 1 && c.ops[0]!.op === 'pb' && (c.ops[0] as { n: number }).n === c.total);
  const novo = [...cs.slice(0, i + 1), { ...cs[i]! }, ...cs.slice(i + 1)];
  return novo.map((c, k) => ({ ...c, n: cs[0]!.n === 0 ? k : k + 1 }));
};

const orelha: ParteLivre = {
  id: 'orelha', nome: 'orelha', tipo: 'livre', descricao: 'orelha redonda achatada', formaMaisProxima: 'esfera',
  cor: 'marrom', quantidade: 2, dimensoesCm: { diametro: 3.8 }, posicao: { presaEm: 'cabeca', local: 'topo' }, confianca: 0.7,
};

// --- Schema para a API -------------------------------------------------------

test('schemaParaAPI tira o que as saídas estruturadas não aceitam', () => {
  const s = JSON.stringify(schemaParaAPI(SCHEMA_ANALISE));
  for (const k of ['"minimum"', '"maximum"', '"exclusiveMinimum"', '"pattern"', '"minLength"', '"if"', '"then"', '"$schema"']) {
    assert.ok(!s.includes(k), `ainda tem ${k}`);
  }
  assert.ok(s.includes('"anyOf":[{"type":"string"},{"type":"null"}]'), 'presaEm vira anyOf');
  assert.ok(s.includes('"additionalProperties":false'));
});

// --- Visão --------------------------------------------------------------------

test('visão: resposta válida na primeira tentativa', async () => {
  const ia = new IAFalsa([respostaIA(urso())]);
  const r = await analisarFoto(ia, { imagens: [{ base64: 'AAAA', tipo: 'image/png' }], alturaTotalCm: 15 });
  assert.equal(r.tentativas, 1);
  assert.equal(r.analise.partes.length, 7);
  assert.equal(ia.pedidos[0]!.imagens?.length, 1);
  assert.doesNotMatch(ia.pedidos[0]!.texto, /MESMO boneco/);
  assert.match(ia.pedidos[0]!.texto, /15 cm/);
});

test('visão: várias fotos vão juntas num pedido só, com a instrução de combinar as vistas', async () => {
  const ia = new IAFalsa([respostaIA(urso())]);
  const imgs = [1, 2, 3].map((i) => ({ base64: `F${i}`, tipo: 'image/jpeg' as const }));
  const r = await analisarFoto(ia, { imagens: imgs, alturaTotalCm: 15 });
  assert.equal(r.tentativas, 1);
  assert.equal(ia.pedidos.length, 1);
  assert.deepEqual(ia.pedidos[0]!.imagens, imgs);
  assert.match(ia.pedidos[0]!.texto, /As 3 fotos mostram o MESMO boneco/);
  const seis = [...imgs, ...imgs];
  await assert.rejects(analisarFoto(new IAFalsa([]), { imagens: seis, alturaTotalCm: 15 }), /de 1 a 5 fotos/);
});

test('visão: resposta da IA em mm inteiros e % vira a análise interna em cm e 0–1, igual à original', () => {
  const original = urso();
  assert.deepEqual(converterRespostaVisao(respostaIA(original), 15), original);
  const conv = converterRespostaVisao({ partes: [{ id: 'a', tipo: 'primitiva', forma: 'esfera', dimensoesMm: { diametro: 38, altura: 0, comprimento: 0, largura: 0 }, presaEm: '', local: '', confiancaPct: 140, final: 'padrao' }] }, 12) as AnalisePartes;
  assert.deepEqual(conv.partes[0]!.dimensoesCm, { diametro: 3.8 }, 'zeros são descartados');
  assert.equal(conv.partes[0]!.posicao.presaEm, null);
  assert.equal(conv.partes[0]!.confianca, 1);
  assert.equal(conv.alturaTotalCm, 12);
  // schema enviado à IA só tem números inteiros
  assert.ok(!JSON.stringify(SCHEMA_VISAO_IA).includes('"number"'));
});

test('visão: erro de validação volta para a IA e ela corrige', async () => {
  const ruim = respostaIA(urso());
  ruim.partes[1]!.presaEm = 'pescoco';
  const ia = new IAFalsa([ruim, respostaIA(urso())]);
  const r = await analisarFoto(ia, { imagens: [{ base64: 'AAAA', tipo: 'image/png' }], alturaTotalCm: 15 });
  assert.equal(r.tentativas, 2);
  assert.match(ia.pedidos[1]!.texto, /presaEm "pescoco" não corresponde/);
  assert.match(ia.pedidos[1]!.texto, /"dimensoesMm"/, 'a resposta anterior volta no formato da IA');
});

test('visão: resposta cortada ou recusada conta como tentativa e é pedida de novo', async () => {
  const ia = new IAFalsa([new ErroIA('visão', 'a resposta foi cortada (limite de tokens).'), respostaIA(urso())]);
  const r = await analisarFoto(ia, { imagens: [{ base64: 'AAAA', tipo: 'image/png' }], alturaTotalCm: 15 });
  assert.equal(r.tentativas, 2);
  assert.match(r.errosPorTentativa[0]![0]!, /cortada/);
  await assert.rejects(analisarFoto(new IAFalsa(() => new Error('ECONNRESET')), { imagens: [{ base64: 'A', tipo: 'image/png' }], alturaTotalCm: 15 }), /ECONNRESET/);
});

test('visão: desiste depois de 3 tentativas', async () => {
  const ia = new IAFalsa([{}, {}, {}]);
  await assert.rejects(analisarFoto(ia, { imagens: [{ base64: 'AAAA', tipo: 'image/png' }], alturaTotalCm: 15 }), /3 tentativas/);
  assert.equal(ia.pedidos.length, 3);
});

test('validarAnalise recusa ciclo em presaEm e falta de peça principal', async () => {
  const { validarAnalise } = await import('../src/schema-partes.ts');
  const a = urso();
  a.partes[0]!.posicao.presaEm = 'corpo'; // cabeça no corpo e corpo na cabeça
  const v = validarAnalise(a);
  assert.equal(v.ok, false);
  if (!v.ok) {
    assert.ok(v.erros.some((e) => e.includes('peça principal')));
    assert.ok(v.erros.some((e) => e.includes('ciclo')));
  }
});

// --- Partes livres -------------------------------------------------------------

test('lerReceitaLivre gera a instrução a partir das ops e recusa rep dentro de rep', () => {
  const ok = lerReceitaLivre(compacta(gerarOval({ comprimento: 4, largura: 2, altura: 2 }).carreiras));
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.valor.carreiras[0]!.instrucao, 'faça 9 correntes');
    assert.match(ok.valor.carreiras[2]!.instrucao, /aum/);
  }
  const ruim = lerReceitaLivre({ carreiras: [{ n: 1, total: 6, ops: [{ op: 'rep', vezes: 2, seq: [{ op: 'rep', vezes: 1, seq: [] }] }] }] });
  assert.equal(ruim.ok, false);
  assert.equal(lerReceitaLivre({ carreiras: [{ n: 1, total: 6, ops: [{ op: 'xyz', n: 1 }] }] }).ok, false);
});

test('pedido da parte livre traz os alvos de tamanho e exemplos do gerador', () => {
  const t = textoPedido(orelha);
  assert.match(t, /cerca de 36 pontos/);
  assert.match(t, /Esfera de 3,8 cm/);
  assert.match(t, /orelha redonda achatada/);
});

test('parte livre: receita válida da IA é aceita com origem "ia"', async () => {
  const ia = new IAFalsa([compacta(variar(gerarEsfera({ diametro: 3.8 }).carreiras))]);
  const r = await escreverParteLivre(ia, orelha);
  assert.equal(r.receita.origem, 'ia');
  assert.equal(r.tentativas.length, 1);
  assert.deepEqual(r.tentativas[0]!.erros, []);
  assert.equal(r.uso.chamadas, 1);
});

test('parte livre: conta pequena errada é acertada pelo código; erro grande volta para a IA', async () => {
  const certa = compacta(variar(gerarEsfera({ diametro: 3.8 }).carreiras));
  // Total declarado errado e 1 pb a mais: conta, não desenho. O código acerta sem gastar outra chamada.
  const conta = structuredClone(certa);
  conta.carreiras[1]!.total = 13;
  const r = await escreverParteLivre(new IAFalsa([conta]), orelha);
  assert.equal(r.receita.origem, 'ia');
  assert.equal(r.tentativas.length, 1);
  assert.match(r.tentativas[0]!.correcoes!.join(' '), /Carreira 2: total corrigido de 13 para 12/);
  assert.match(r.receita.notas.at(-1)!, /O código acertou a contagem/);

  // Carreira usando o dobro dos pontos: é erro de desenho, volta para a IA com a mensagem do validador.
  const errada = structuredClone(certa);
  const k = errada.carreiras.findIndex((c, i) => i > 0 && c.ops.length === 1 && c.ops[0]!.op === 'pb');
  const anterior = errada.carreiras[k - 1]!.total;
  errada.carreiras[k]!.ops = [{ op: 'pb', n: anterior * 2 }];
  const ia = new IAFalsa([errada, certa]);
  const r2 = await escreverParteLivre(ia, orelha);
  assert.equal(r2.receita.origem, 'ia');
  assert.equal(r2.tentativas.length, 2);
  assert.match(ia.pedidos[1]!.texto, new RegExp(`as instruções usam ${anterior * 2} pontos, mas a carreira anterior tem ${anterior}`));
});

test('parte livre: tamanho errado também volta (checagem de tamanho no loop)', async () => {
  const grande = compacta(gerarEsfera({ diametro: 8 }).carreiras);
  const certa = compacta(variar(gerarEsfera({ diametro: 3.8 }).carreiras));
  const ia = new IAFalsa([grande, certa]);
  const r = await escreverParteLivre(ia, orelha);
  assert.equal(r.tentativas.length, 2);
  assert.match(ia.pedidos[1]!.texto, /Tamanho:/);
});

test('parte livre: cópia da forma básica volta para a IA; se insistir, fica como forma básica', async () => {
  const copia = compacta(gerarEsfera({ diametro: 3.8 }).carreiras);
  const ia = new IAFalsa([copia, copia, copia]);
  const r = await escreverParteLivre(ia, orelha);
  assert.equal(r.receita.origem, 'fallback');
  assert.equal(r.tentativas.length, 3);
  assert.match(ia.pedidos[1]!.texto, /Forma: a receita é idêntica à forma básica/);
  assert.match(r.receita.notas[0]!, /só repetiu a forma básica/);
  const ia2 = new IAFalsa([copia, compacta(variar(gerarEsfera({ diametro: 3.8 }).carreiras))]);
  assert.equal((await escreverParteLivre(ia2, orelha)).receita.origem, 'ia');
});

test('parte livre: 3 tentativas erradas → fallback com nota', async () => {
  const errada = compacta(variar(gerarEsfera({ diametro: 3.8 }).carreiras));
  errada.carreiras[3]!.ops = [{ op: 'pb', n: 100 }];
  const ia = new IAFalsa([errada, errada, errada]);
  const r = await escreverParteLivre(ia, orelha);
  assert.equal(r.receita.origem, 'fallback');
  assert.equal(r.tentativas.length, 3);
  assert.match(r.receita.notas[0]!, /não chegou a uma receita válida em 3 tentativa/);
});

test('parte livre: recusa é tentada de novo; erro de rede cai direto no fallback', async () => {
  const certa = compacta(variar(gerarEsfera({ diametro: 3.8 }).carreiras));
  const r1 = await escreverParteLivre(new IAFalsa([recusa(), certa]), orelha);
  assert.equal(r1.receita.origem, 'ia');
  assert.match(r1.tentativas[0]!.falha!, /recusou/);

  const ia = new IAFalsa(() => new Error('ECONNRESET'));
  const r2 = await escreverParteLivre(ia, orelha);
  assert.equal(r2.receita.origem, 'fallback');
  assert.equal(ia.pedidos.length, 1);
});

test('lote: arquivo solto = 1 foto; subpasta = um boneco com até 5 fotos; altura pelo nome', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { listarBonecos, alturaDoNome } = await import('../src/lote-visao.ts');
  const raiz = mkdtempSync(join(tmpdir(), 'fotos-'));
  writeFileSync(join(raiz, 'gato-12cm.jpg'), 'x');
  writeFileSync(join(raiz, 'LEIAME.md'), 'x');
  mkdirSync(join(raiz, 'urso-15cm'));
  for (const f of ['frente.jpg', 'lado.png', 'costas.webp', 'notas.txt']) writeFileSync(join(raiz, 'urso-15cm', f), 'x');
  mkdirSync(join(raiz, 'polvo'));
  for (let i = 1; i <= 7; i++) writeFileSync(join(raiz, 'polvo', `${i}.jpg`), 'x');
  const { bonecos, avisos } = listarBonecos(raiz);
  for (let i = 1; i <= 3; i++) writeFileSync(join(raiz, `red-15cm-${i}.jpg`), 'x');
  writeFileSync(join(raiz, 'boneco-2.jpg'), 'x');
  const { bonecos: b2 } = listarBonecos(raiz);
  assert.deepEqual(b2.map((b) => [b.nome, b.arquivos.length]), [['boneco-2', 1], ['gato-12cm', 1], ['polvo', 5], ['red-15cm', 3], ['urso-15cm', 3]]);
  assert.match(b2.find((b) => b.nome === 'red-15cm')!.arquivos[2]!, /red-15cm-3\.jpg$/);
  assert.deepEqual(bonecos.map((b) => [b.nome, b.arquivos.length]), [['gato-12cm', 1], ['polvo', 5], ['urso-15cm', 3]]);
  assert.match(avisos[0]!, /polvo: 7 fotos/);
  assert.equal(alturaDoNome('urso-15cm', 10), 15);
  assert.equal(alturaDoNome('coelho 20,5 cm', 10), 20.5);
  assert.equal(alturaDoNome('polvo', 10), 10);
});

test('contas: pb tirados do fim, totais refeitos, diferença grande fica', async () => {
  const { acertarContas } = await import('../src/contas.ts');
  const r = acertarContas([
    { n: 1, ops: [{ op: 'anel', pontos: 6 }], total: 7, instrucao: '' },
    { n: 2, ops: [{ op: 'aum', n: 6 }], total: 12, instrucao: '' },
    { n: 3, ops: [{ op: 'rep', seq: [{ op: 'pb', n: 1 }, { op: 'aum', n: 1 }], vezes: 6 }, { op: 'pb', n: 2 }], total: 18, instrucao: '' },
    { n: 4, ops: [{ op: 'pb', n: 40 }], total: 40, instrucao: '' },
  ]);
  assert.deepEqual(r.carreiras.map((c) => c.total), [6, 12, 18, 40]);
  assert.deepEqual(r.carreiras[2]!.ops, [{ op: 'rep', seq: [{ op: 'pb', n: 1 }, { op: 'aum', n: 1 }], vezes: 6 }]);
  assert.match(r.carreiras[2]!.instrucao, /aum/);
  assert.equal(r.correcoes.length, 2, r.correcoes.join(' | ')); // a carreira 4 (40 de 18) não é tocada
});
