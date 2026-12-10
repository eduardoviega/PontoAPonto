import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contar, eixoPrincipal, fatiar, iou, mascaraVazia, normalizar, pontosDa, preencherPoligono, type Ponto } from '../src/piloto/mascara.ts';
import { notaSilhueta, silhuetaDaPrevia } from '../src/piloto/silhueta.ts';
import { converterSegmentacao } from '../src/piloto/segmentacao.ts';
import { medirAnalise } from '../src/piloto/medir.ts';
import { montarPrevia } from '../src/previa.ts';
import { gerarParte } from '../src/gerador.ts';
import type { AnalisePartes, Parte } from '../src/tipos.ts';

const retangulo = (x0: number, y0: number, x1: number, y1: number): Ponto[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const circulo = (cx: number, cy: number, r: number, n = 32): Ponto[] =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)] as Ponto);

test('polígono preenchido tem a área certa', () => {
  const m = preencherPoligono(mascaraVazia(4), retangulo(100, 100, 300, 200));
  assert.ok(Math.abs(contar(m) * 16 - 200 * 100) <= 200 * 4 + 100 * 4);
});

test('eixo principal e larguras de um retângulo deitado', () => {
  const pts = pontosDa(preencherPoligono(mascaraVazia(4), retangulo(100, 400, 500, 480)));
  const e = eixoPrincipal(pts);
  assert.ok(Math.abs(e.dir[1]) < 0.05, 'eixo horizontal');
  const f = fatiar(pts, e, 5, 4);
  assert.ok(Math.abs(f.fim - f.inicio - 400) < 12);
  for (const w of f.larguras) assert.ok(Math.abs(w - 80) <= 8, `largura ${w}`);
});

test('silhuetas iguais em escalas diferentes dão nota 1; diferentes dão menos', () => {
  const a = preencherPoligono(mascaraVazia(4), circulo(500, 500, 300));
  const b = preencherPoligono(mascaraVazia(4), circulo(300, 300, 150));
  assert.ok(iou(normalizar(a), normalizar(b)) > 0.9);
  const c = preencherPoligono(mascaraVazia(4), retangulo(200, 450, 800, 550));
  assert.ok(iou(normalizar(a), normalizar(c)) < 0.5);
});

test('a silhueta 3D de uma esfera bate com um círculo na foto', () => {
  const p: Parte = { id: 'corpo', nome: 'Corpo', tipo: 'primitiva', forma: 'esfera', cor: 'vermelho', quantidade: 1, dimensoesCm: { diametro: 8 }, posicao: { presaEm: null, local: '' }, confianca: 1 } as Parte;
  const previa = montarPrevia([p], [gerarParte(p)]);
  const foto = preencherPoligono(mascaraVazia(4), circulo(500, 500, 300));
  assert.ok(notaSilhueta(foto, silhuetaDaPrevia(previa, 'frente'), 'frente') > 0.85);
});

test('medição: corpo vira perfil na escala da altura e o bico, visto de lado, aponta para a frente', () => {
  const corpoF = circulo(500, 500, 300), corpoL = circulo(500, 500, 300);
  const seg = converterSegmentacao({
    partes: [{ id: 'corpo', nome: 'Corpo', quantidade: 1, construcao: 'volta', presaEm: '' }, { id: 'bico', nome: 'Bico', quantidade: 1, construcao: 'volta', presaEm: 'corpo' }],
    fotos: [
      { indice: 1, vista: 'frente', boneco: corpoF.flat(), partes: [{ id: 'corpo', copia: 0, inteira: true, pontos: corpoF.flat() }, { id: 'bico', copia: 0, inteira: true, pontos: circulo(500, 520, 60, 12).flat() }] },
      { indice: 2, vista: 'lado-direito', boneco: corpoL.flat(), partes: [{ id: 'corpo', copia: 0, inteira: true, pontos: corpoL.flat() }, { id: 'bico', copia: 0, inteira: true, pontos: retangulo(150, 490, 240, 550).flat() }] },
    ],
  });
  const base: AnalisePartes = {
    alturaTotalCm: 12, partes: [
      { id: 'corpo', nome: 'Corpo', tipo: 'primitiva', forma: 'esfera', cor: 'vermelho', quantidade: 1, dimensoesCm: { diametro: 10 }, posicao: { presaEm: null, local: '' }, confianca: 0.8 },
      { id: 'bico', nome: 'Bico', tipo: 'primitiva', forma: 'cone', cor: 'amarelo', quantidade: 1, dimensoesCm: { diametro: 2, altura: 2 }, posicao: { presaEm: 'corpo', local: 'frente' }, confianca: 0.8 },
    ],
  } as AnalisePartes;
  const { analise } = medirAnalise(seg, base);
  const corpo = analise.partes.find((p) => p.id === 'corpo')!;
  assert.equal(corpo.tipo === 'primitiva' && corpo.forma, 'perfil');
  assert.ok(Math.abs((corpo.dimensoesCm.altura ?? 0) - 12) < 0.5);
  const maior = Math.max(...(corpo.dimensoesCm.perfil ?? []));
  assert.ok(Math.abs(maior - 12) < 1, `diâmetro ${maior}`);
  const bico = analise.partes.find((p) => p.id === 'bico')!;
  assert.equal(bico.posicao.direcao, 'frente');
  assert.ok(bico.posicao.anguloGraus !== undefined && (bico.posicao.anguloGraus < 20 || bico.posicao.anguloGraus > 340));
  assert.ok(Math.abs((bico.dimensoesCm.altura ?? 0) - 1.8) < 0.5, `comprimento ${bico.dimensoesCm.altura}`);
});
