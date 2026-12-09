import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dimensoesDeCalculo, gerarParte } from '../src/gerador.ts';
import { perfilDaReceita, montarPrevia } from '../src/previa.ts';
import { validarReceita } from '../src/validador.ts';
import { validarAnalise } from '../src/schema-partes.ts';
import { converterRespostaVisao } from '../src/ia/visao.ts';
import { converterRevisao } from '../src/ia/revisao.ts';
import { gerarProjeto } from '../src/pipeline.ts';
import type { AnalisePartes, Parte, PartePrimitiva } from '../src/tipos.ts';

const peca = (dimensoesCm: PartePrimitiva['dimensoesCm'], extra: Partial<PartePrimitiva> = {}): PartePrimitiva => ({
  id: 'corpo', nome: 'corpo', tipo: 'primitiva', forma: 'perfil', cor: 'marrom', quantidade: 1, dimensoesCm,
  posicao: { presaEm: null, local: '' }, confianca: 1, ...extra,
});
const medidas = (p: Parte) => {
  const r = gerarParte(p);
  const perfil = perfilDaReceita(r);
  return { r, altura: perfil.at(-1)![1], largura: 2 * Math.max(...perfil.map(([x]) => x)) };
};

test('perfil: a silhueta vira carreiras com altura e largura dentro de 12% do pedido, e passa no validador', () => {
  const casos = [
    { altura: 7, perfil: [4, 6, 6.4, 5.6, 4, 1.5, 0] }, // pera com fundo plano
    { altura: 6, perfil: [0, 4.2, 6, 4.2, 0] }, // limão
    { altura: 8, perfil: [0, 3, 5, 6.5, 7.5, 6, 0] }, // mais larga em cima (cabeça)
    { altura: 12, perfil: [0, 8, 10, 9, 6, 0] },
  ];
  for (const d of casos) {
    const p = peca(d);
    const m = medidas(p);
    assert.deepEqual(validarReceita(m.r, p), [], JSON.stringify(d));
    assert.ok(Math.abs(m.altura / d.altura - 1) <= 0.12, `altura ${m.altura} para ${d.altura}`);
    assert.ok(Math.abs(m.largura / Math.max(...d.perfil) - 1) <= 0.12, `largura ${m.largura}`);
  }
  // A carreira mais larga cai onde a silhueta é mais larga (pera: embaixo; cabeça: em cima).
  const pera = gerarParte(peca(casos[0]!)).carreiras.map((c) => c.total);
  assert.ok(pera.indexOf(Math.max(...pera)) < pera.length / 2);
  const gota = gerarParte(peca(casos[2]!)).carreiras.map((c) => c.total);
  assert.ok(gota.indexOf(Math.max(...gota)) > gota.length / 2);
});

test('perfil aberto termina na borda pedida; schema exige 3 a 10 diâmetros', () => {
  const p = peca({ altura: 5, perfil: [2, 3, 4, 5] }, { aberto: true });
  const r = gerarParte(p);
  assert.equal(r.aberto, true);
  assert.ok(Math.abs(r.carreiras.at(-1)!.total - Math.round(Math.PI * 5 * 3)) <= 3);
  const a = (perfil: unknown): AnalisePartes => ({ versao: 1, alturaTotalCm: 7, partes: [peca({ altura: 7, perfil } as never)] });
  assert.equal(validarAnalise(a([4, 6, 0])).ok, true);
  assert.equal(validarAnalise(a([4, 6])).ok, false);
  assert.equal(validarAnalise(a([0, 0, 0])).ok, false);
  assert.equal(validarAnalise({ versao: 1, alturaTotalCm: 7, partes: [peca({ altura: 7 })] }).ok, false, 'perfil sem silhueta');
});

test('peça achatada: oval mantém a proporção e fica com 2 × largura de volta; 3D mostra a largura da foto', () => {
  const d = dimensoesDeCalculo({ dimensoesCm: { comprimento: 3.4, largura: 1.2, altura: 2.8 }, achatada: true });
  const volta = 2 * (d.comprimento! - d.largura!) + Math.PI * d.largura!;
  assert.ok(Math.abs(volta - 6.8) < 0.05, `volta ${volta}`);
  assert.ok(Math.abs(d.comprimento! / d.largura! - 3.4 / 1.2) < 0.05);
  const pena: Parte = {
    id: 'pena', nome: 'pena', tipo: 'primitiva', forma: 'oval', cor: 'vermelho', quantidade: 1, achatada: true, aberto: true,
    dimensoesCm: { comprimento: 3.4, largura: 1.2, altura: 2.8 }, posicao: { presaEm: 'corpo', local: 'topo', alturaRel: 1, anguloGraus: 0 }, confianca: 1,
  };
  const corpo = peca({ altura: 7, perfil: [4, 6, 6.4, 5.6, 4, 1.5, 0] });
  const partes = [corpo, pena];
  const previa = montarPrevia(partes, partes.map((x) => gerarParte(x)));
  const p3d = previa.pecas.find((x) => x.parteId === 'pena')!;
  const largura = 2 * Math.max(...p3d.perfil.map(([r]) => r)) * p3d.escalaXZ[0];
  assert.ok(Math.abs(largura / 3.4 - 1) < 0.25, `largura 3D ${largura} para 3,4`);
});

test('visão: perfil em mm vira cm; "achatada" rasa vira aplique aberto', () => {
  const base = { tipo: 'primitiva', cor: 'vermelho', quantidade: 1, final: 'padrao', presaEm: '', local: '', alturaPct: 0, anguloGraus: 0, direcao: 'superficie', faixas: [], confiancaPct: 90 };
  const a = converterRespostaVisao({
    partes: [
      { ...base, id: 'corpo', nome: 'corpo', forma: 'perfil', achatada: false, dimensoesMm: { diametro: 0, altura: 70, comprimento: 0, largura: 0, perfil: [40, 60, 64, 56, 40, 15, 0] } },
      { ...base, id: 'barriga', nome: 'barriga', forma: 'oval', achatada: true, presaEm: 'corpo', local: 'frente', alturaPct: 30,
        dimensoesMm: { diametro: 0, altura: 8, comprimento: 50, largura: 40, perfil: [] } },
      { ...base, id: 'olho', nome: 'olho', forma: 'esfera', achatada: false, presaEm: 'corpo', local: 'frente', alturaPct: 60,
        dimensoesMm: { diametro: 12, altura: 0, comprimento: 0, largura: 0, perfil: [5, 6, 7] } },
    ],
    detalhes: [],
  }, 7) as AnalisePartes;
  assert.equal(validarAnalise(a).ok, true);
  assert.deepEqual(a.partes[0]!.dimensoesCm, { altura: 7, perfil: [4, 6, 6.4, 5.6, 4, 1.5, 0] });
  const barriga = a.partes[1]!;
  assert.equal(barriga.achatada, undefined);
  assert.equal(barriga.aberto, true);
  assert.deepEqual(a.partes[2]!.dimensoesCm, { diametro: 1.2 }, 'perfil fora da forma perfil é ignorado');
});

test('revisão: forma "perfil" com a silhueta passa junta; sozinha seria recusada', () => {
  const a: AnalisePartes = JSON.parse(readFileSync('exemplos/urso.partes.json', 'utf8'));
  const c = (campo: string, texto = '', numero = 0) => ({ campo, texto, numero });
  const r = converterRevisao({
    diferencas: [{ alvo: 'corpo', problema: 'o corpo é uma pera', correcoes: [c('forma', 'perfil'), c('perfilMm', '40; 60; 64; 50; 0'), c('alturaMm', '', 70)] }],
    outras: [],
  }, a);
  const corr = r.diferencas[0]!.correcoes.map((x) => [x.caminho, x.valor]);
  assert.deepEqual(corr, [['forma', 'perfil'], ['dimensoesCm.perfil', [4, 6, 6.4, 5, 0]], ['dimensoesCm.altura', 7]]);
  const so = converterRevisao({ diferencas: [{ alvo: 'corpo', problema: 'x', correcoes: [c('forma', 'perfil')] }], outras: [] }, a);
  assert.equal(so.diferencas[0]!.correcoes.length, 0);
});

test('diagnóstico: peça pequena que erra menos que a resolução do fio é "limite da tensão" (info)', async () => {
  const a: AnalisePartes = {
    versao: 1, alturaTotalCm: 6,
    partes: [
      peca({ altura: 5, perfil: [0, 4, 5, 4, 0] }),
      { id: 'olho', nome: 'olho', tipo: 'primitiva', forma: 'esfera', cor: 'branco', quantidade: 2, dimensoesCm: { diametro: 1 },
        posicao: { presaEm: 'corpo', local: 'frente', alturaRel: 0.7, anguloGraus: 25 }, confianca: 1 },
    ],
  };
  const p = await gerarProjeto(a);
  const olho = p.diagnostico!.linhas.find((l) => l.id === 'olho')!;
  assert.ok(olho.achados.some((x) => x.gravidade === 'info' && /limite da tensão/.test(x.texto)), JSON.stringify(olho.achados));
  assert.ok(!olho.achados.some((x) => x.gravidade === 'alerta' && x.tipo === 'calculo'));
});
