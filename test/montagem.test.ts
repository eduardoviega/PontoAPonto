import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gerarFallback, gerarParte } from '../src/gerador.ts';
import { escreverMontagemIA, planejarMontagem } from '../src/montagem.ts';
import { corParaHex, direcaoDoLocal, montarPrevia, perfilDaReceita } from '../src/previa.ts';
import { gerarProjeto } from '../src/pipeline.ts';
import type { AnalisePartes, Parte } from '../src/tipos.ts';
import { IAFalsa } from './ia-falsa.ts';

const urso = (): AnalisePartes => JSON.parse(readFileSync('exemplos/urso.partes.json', 'utf8'));
const receitasDe = (a: AnalisePartes) => a.partes.map((p) => (p.tipo === 'primitiva' ? gerarParte(p) : gerarFallback(p)));

// --- Montagem -----------------------------------------------------------------

test('montagem do urso: sem problemas, peça principal primeiro, cada parte depois do destino', () => {
  const a = urso();
  const m = planejarMontagem(a.partes, receitasDe(a));
  assert.deepEqual(m.problemas, []);
  assert.equal(m.ordem[0]!.parteId, 'cabeca');
  const pos = new Map(m.ordem.map((c, i) => [c.parteId, i]));
  for (const c of m.ordem) if (c.presaEm) assert.ok(pos.get(c.presaEm)! < pos.get(c.parteId)!, c.parteId);
  assert.ok(m.passos.some((p) => /abertura de 18 pontos no corpo/.test(p)));
});

test('abertura maior que a parte de destino é apontada', () => {
  const a = urso();
  const perna = a.partes.find((p) => p.id === 'perna')!;
  perna.dimensoesCm = { diametro: 6, altura: 3 }; // perna mais larga que o corpo
  const m = planejarMontagem(a.partes, receitasDe(a));
  assert.ok(m.problemas.some((p) => /abertura da perna .* grande demais para o corpo/.test(p)), m.problemas.join('\n'));
});

test('IA só reescreve a montagem se mantiver os números', async () => {
  const a = urso();
  const m = planejarMontagem(a.partes, receitasDe(a));
  const boa = new IAFalsa([{ passos: m.passos.map((p) => `Agora: ${p}`) }]);
  assert.equal((await escreverMontagemIA(boa, m, 'urso')).usouIA, true);
  const inventa = new IAFalsa([{ passos: m.passos.map((p) => p.replace(/18/g, '20')) }]);
  const r = await escreverMontagemIA(inventa, m, 'urso');
  assert.equal(r.usouIA, false);
  assert.deepEqual(r.passos, m.passos);
});

// --- Prévia -------------------------------------------------------------------

test('perfil da esfera de 36 pontos: começa no centro, raio máximo ≈ 36/3/2π e fecha', () => {
  const p: Parte = { id: 'b', nome: 'b', tipo: 'primitiva', forma: 'esfera', cor: 'rosa', quantidade: 1, dimensoesCm: { diametro: 3.8 }, posicao: { presaEm: null, local: '' }, confianca: 1 };
  const perfil = perfilDaReceita(gerarParte(p));
  assert.deepEqual(perfil[0], [0, 0]);
  assert.equal(perfil.at(-1)![0], 0);
  const max = Math.max(...perfil.map(([r]) => r));
  const esperado = 36 / 3 / (2 * Math.PI);
  assert.ok(max <= esperado + 0.01 && max > esperado * 0.85, `raio ${max}`); // o enchimento arredonda as quinas
  const altura = perfil.at(-1)![1];
  assert.ok(altura > 3 && altura < 4.6, `altura ${altura}`); // perto do diâmetro pedido
  for (let i = 1; i < perfil.length; i++) assert.ok(perfil[i]![1] >= perfil[i - 1]![1]);
});

test('direção a partir do texto do local', () => {
  assert.deepEqual(direcaoDoLocal('topo da cabeça').dir, [0, 1, 0]);
  assert.ok(direcaoDoLocal('centro da frente').dir[2] > 0.9);
  assert.equal(direcaoDoLocal('laterais, logo abaixo do pescoço').lateral, true);
  assert.ok(direcaoDoLocal('lado esquerdo').dir[0] < 0);
});

test('prévia do urso: uma instância por unidade, pares espelhados', () => {
  const a = urso();
  const pv = montarPrevia(a.partes, receitasDe(a));
  assert.equal(pv.pecas.length, a.partes.length);
  for (const p of a.partes) assert.equal(pv.pecas.find((x) => x.parteId === p.id)!.instancias.length, p.quantidade, p.id);
  const orelhas = pv.pecas.find((x) => x.parteId === 'orelha')!.instancias;
  assert.equal(orelhas[0]!.origem[0], -orelhas[1]!.origem[0]);
  assert.ok(orelhas[0]!.origem[1] > 3, 'orelhas acima do centro da cabeça');
  assert.ok(pv.raioCena > 5);
});

test('cores em português viram hex; desconhecidas viram um tom estável', () => {
  assert.equal(corParaHex('Marrom'), '#7a4a2a');
  assert.equal(corParaHex('rosa claro'), '#f5c4d3');
  assert.equal(corParaHex('cor-de-burro-quando-foge'), corParaHex('cor-de-burro-quando-foge'));
});

// --- Pipeline -------------------------------------------------------------------

test('pipeline sem IA (só primitivas): tudo válido e markdown com montagem', async () => {
  const p = await gerarProjeto(urso());
  assert.ok(p.relatorio.every((r) => r.erros.length === 0));
  assert.deepEqual(p.relatorio.filter((r) => r.tipo === 'livre').map((r) => r.origem), ['fallback', 'fallback']);
  assert.match(p.markdown, /## Montagem/);
  assert.match(p.markdown, /## Materiais/);
  assert.equal(p.uso.chamadas, 0);
});

test('pipeline com IA: partes livres pela IA, montagem revisada, uso somado', async () => {
  const { gerarEsfera, gerarOval } = await import('../src/gerador.ts');
  const ia = new IAFalsa((pedido) => {
    const comp = (cs: import('../src/tipos.ts').Carreira[]) => ({ carreiras: cs.map(({ n, ops, total }) => ({ n, ops, total })), notas: ['Achate antes de costurar.'] });
    // uma carreira reta a mais: a "IA" adaptou a forma básica (cópia exata seria rejeitada)
    const variar = (cs: import('../src/tipos.ts').Carreira[]) => {
      const i = cs.findIndex((c, k) => k > 0 && c.ops.length === 1 && c.ops[0]!.op === 'pb' && (c.ops[0] as { n: number }).n === c.total);
      return [...cs.slice(0, i + 1), { ...cs[i]! }, ...cs.slice(i + 1)].map((c, k) => ({ ...c, n: cs[0]!.n === 0 ? k : k + 1 }));
    };
    if (pedido.etapa === 'parte livre: focinho') return comp(variar(gerarOval({ comprimento: 3, largura: 2, altura: 1 }, { aberto: true }).carreiras));
    if (pedido.etapa === 'parte livre: orelha') return comp(variar(gerarEsfera({ diametro: 2 }).carreiras));
    return { passos: [] }; // montagem: resposta inválida → mantém o texto-base
  });
  const vistos: string[] = [];
  // Focinho aberto, como a IA falsa responde (no exemplo ele é fechado, para o nariz bordado aparecer no 3D).
  const a = urso();
  a.partes = a.partes.map((x) => (x.id === 'focinho' && x.tipo === 'livre' ? { ...x, aberto: true } : x));
  const p = await gerarProjeto(a, { ia, aoTerminarParte: (r) => vistos.push(r.parteId) });
  assert.deepEqual(p.relatorio.filter((r) => r.tipo === 'livre').map((r) => r.origem), ['ia', 'ia']);
  assert.ok(p.relatorio.every((r) => r.erros.length === 0));
  assert.equal(p.uso.chamadas, 3);
  assert.equal(vistos.length, 7);
  assert.match(p.markdown, /escrita pela IA e validada/);
});
