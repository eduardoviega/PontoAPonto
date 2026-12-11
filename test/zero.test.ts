import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarDeContagens, gerarParte } from '../src/gerador.ts';
import { validarConsistencia } from '../src/consistencia.ts';
import { montarPrevia } from '../src/previa.ts';
import { validarAnalise } from '../src/schema-partes.ts';
import { analiseDaMalha, perfilResumido, type CarreirasDoBoneco } from '../src/zero/projeto.ts';
import type { Parte } from '../src/tipos.ts';

test('gerarDeContagens segue as contagens medidas e fecha a peça', () => {
  const contagens = [6, 12, 18, 24, 24, 24, 18, 12];
  const peca = gerarDeContagens(contagens, false);
  const totais = peca.carreiras.map((c) => c.total);
  assert.deepEqual(totais.slice(0, contagens.length), contagens);
  assert.ok(totais.at(-1)! <= 6, 'peça fechada termina com poucos pontos');
  assert.equal(peca.aberto, false);
});

test('gerarDeContagens respeita o limite do ponto baixo (no máximo dobra ou cai pela metade)', () => {
  const peca = gerarDeContagens([6, 40, 5], true);
  const totais = peca.carreiras.map((c) => c.total);
  assert.deepEqual(totais, [6, 12, 6]);
  assert.equal(peca.aberto, true);
});

test('parte com carreirasMedidas gera receita consistente com essas contagens', () => {
  const parte = {
    id: 'braco', nome: 'Braço', tipo: 'primitiva', forma: 'perfil', cor: 'rosa', quantidade: 2,
    dimensoesCm: { altura: 1.4, perfil: [2, 3, 3, 3] },
    posicao: { presaEm: 'corpo', local: 'lado' }, aberto: true, confianca: 1,
    carreirasMedidas: [6, 9, 9, 8],
  } as Parte;
  const r = gerarParte(parte);
  assert.deepEqual(r.carreiras.map((c) => c.total), [6, 9, 9, 8]);
  assert.equal(r.pontosFinais, 8);
  assert.deepEqual(validarConsistencia(r.carreiras), []);
});

test('perfilResumido: até 10 diâmetros, zero no fim da peça fechada', () => {
  const comp = Array.from({ length: 30 }, (_, i) => Math.PI * (1 + i / 10));
  const aberto = perfilResumido(comp, false);
  assert.equal(aberto.length, 10);
  assert.equal(aberto[0], 1);
  const fechado = perfilResumido(comp, true);
  assert.equal(fechado.length, 10);
  assert.equal(fechado.at(-1), 0);
});

test('analiseDaMalha: válida, com encaixes espelhados para a cópia que faltou', () => {
  const c: CarreirasDoBoneco = {
    boneco: 'teste', raiz: 'corpo',
    pecas: [
      { id: 'corpo', instancia: 0, contagens: [6, 12, 18, 24, 24, 18, 12], comprimentosCm: [2, 4, 6, 8, 8, 6, 4], aberto: false, achatada: false, origem: [0, 0, 0], eixo: [0, 1, 0], comprimentoCm: 3, areaCm2: 50 },
      { id: 'braco', instancia: 0, contagens: [6, 9, 9], comprimentosCm: [2, 3, 3], aberto: true, achatada: false, origem: [3, 2, 0], eixo: [-1, 0, 0], comprimentoCm: 1, areaCm2: 5 },
    ],
  };
  const seg = [
    { id: 'corpo', nome: 'Corpo', quantidade: 1, presaEm: '' },
    { id: 'braco', nome: 'Braço', quantidade: 2, presaEm: 'corpo' },
  ];
  const a = analiseDaMalha(c, seg, undefined, 3);
  const v = validarAnalise(a);
  assert.ok(v.ok, v.ok ? '' : v.erros.join('\n'));
  const braco = a.partes.find((p) => p.id === 'braco')!;
  assert.equal(braco.quantidade, 2);
  assert.deepEqual(braco.encaixes![1], { origem: [-3, 2, 0], eixo: [1, 0, 0] });

  const receitas = a.partes.map((p) => gerarParte(p));
  const previa = montarPrevia(a.partes, receitas);
  const pb = previa.pecas.find((p) => p.parteId === 'braco')!;
  assert.deepEqual(pb.instancias.map((i) => i.origem), [[3, 2, 0], [-3, 2, 0]]);
  assert.deepEqual(previa.pecas.find((p) => p.parteId === 'corpo')!.instancias, [{ origem: [0, 0, 0], eixo: [0, 1, 0], medida: true }]);
});

test('corpo achatado: receita começa com corrente e mantém os lados retos (mudanças só nas pontas)', () => {
  const parte = {
    id: 'corpo', nome: 'Corpo', tipo: 'primitiva', forma: 'perfil', cor: 'rosa', quantidade: 1,
    dimensoesCm: { altura: 3, perfil: [6, 8, 8, 0] },
    posicao: { presaEm: null, local: 'base' }, aberto: false, confianca: 1,
    carreirasMedidas: [7, 14, 20, 28, 36, 40, 40, 34, 28],
    secaoCm: { largura: 8, profundidade: 5 },
  } as Parte;
  const r = gerarParte(parte);
  assert.equal(r.carreiras[0]!.ops[0]!.op, 'correntes');
  assert.deepEqual(validarConsistencia(r.carreiras), []);
  const s = 9; // (8 − 5) × 3
  assert.equal(r.carreiras[1]!.total, 2 * s + 6);
  // Uma volta de aumento do oval tem os dois lados retos de s pb sem aumento.
  const volta = r.carreiras.find((c) => c.total === 36)!;
  assert.equal(volta.ops.filter((o) => o.op === 'pb' && 'n' in o && o.n === s).length >= 2, true);
  assert.equal(Math.max(...r.carreiras.map((c) => c.total)), 40);
});

test('giroPara: o x local da placa, girado e alinhado ao eixo, aponta para a largura medida', async () => {
  const { giroPara } = await import('../src/zero/projeto.ts');
  const { girarDoCima } = await import('../src/piloto/silhueta.ts');
  const casos: [[number, number, number], [number, number, number]][] = [
    [[0, 1, 0], [1, 0, 0]], [[0, 1, 0], [0, 0, 1]], [[1, 0, 0], [0, 0, -1]], [[0, -0.6, 0.8], [1, 0, 0]], [[0.3, 0.9, 0.3], [0.7071, 0, -0.7071]],
  ];
  for (const [eixo, wBruto] of casos) {
    const n = Math.hypot(...eixo);
    const e = eixo.map((x) => x / n) as [number, number, number];
    // w perpendicular ao eixo.
    const dot = wBruto[0] * e[0] + wBruto[1] * e[1] + wBruto[2] * e[2];
    const wp = wBruto.map((x, i) => x - dot * e[i]!) as [number, number, number];
    const wn = Math.hypot(...wp);
    const w = wp.map((x) => x / wn) as [number, number, number];
    const g = (giroPara(e, w) * Math.PI) / 180;
    const v = girarDoCima(e)([Math.cos(g), 0, -Math.sin(g)]);
    assert.ok(v[0] * w[0] + v[1] * w[1] + v[2] * w[2] > 0.99, `eixo ${eixo} w ${wBruto}: ${v}`);
  }
});
