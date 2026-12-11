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
