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
  // Recorte do boneco de lado (como o do rembg): corpo + bico.
  const mascaraLado = preencherPoligono(preencherPoligono(mascaraVazia(4), corpoL), retangulo(150, 490, 240, 550));
  seg.fotos[1]!.mascara = mascaraLado;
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

test('degraus: curva suave quase não pesa, degrau pesa', async () => {
  const { degraus } = await import('../src/piloto/ajuste.ts');
  assert.ok(degraus([4, 5, 5.5, 5.5, 5, 4, 0]) < 0.5);
  assert.ok(degraus([4, 8, 4, 8, 4, 0]) > 2);
});

test('ajuste: peça deslocada na foto puxa a peça do 3D para lá e não piora a nota', async () => {
  const { ajustar } = await import('../src/piloto/ajuste.ts');
  const corpo = circulo(500, 550, 300);
  const olhoFoto = circulo(500, 220, 70, 12);
  const seg = converterSegmentacao({
    partes: [{ id: 'corpo', nome: 'Corpo', quantidade: 1, construcao: 'volta', presaEm: '' }, { id: 'bola', nome: 'Bola', quantidade: 1, construcao: 'volta', presaEm: 'corpo' }],
    fotos: [{ indice: 1, vista: 'frente', boneco: [...corpo, ...olhoFoto].flat(), partes: [{ id: 'corpo', copia: 0, inteira: true, pontos: corpo.flat() }, { id: 'bola', copia: 0, inteira: true, pontos: olhoFoto.flat() }] }],
  });
  const analise: AnalisePartes = {
    alturaTotalCm: 10, partes: [
      { id: 'corpo', nome: 'Corpo', tipo: 'primitiva', forma: 'perfil', aberto: false, cor: 'rosa', quantidade: 1, dimensoesCm: { altura: 8, perfil: [5, 7, 8, 7, 5, 0] }, posicao: { presaEm: null, local: '' }, confianca: 1 },
      { id: 'bola', nome: 'Bola', tipo: 'primitiva', forma: 'esfera', cor: 'branco', quantidade: 1, dimensoesCm: { diametro: 2 }, posicao: { presaEm: 'corpo', local: '', alturaRel: 0.6, anguloGraus: 0 }, confianca: 1 },
    ],
  } as AnalisePartes;
  const r = ajustar(analise, seg, { passadas: 2 });
  assert.ok(r.depois.nota >= r.antes.nota);
  assert.ok((r.analise.partes[1]!.posicao.alturaRel ?? 0) > 0.6, 'a bola sobe em direção ao topo, como na foto');
});

test('triangulação de um polígono côncavo (L) cobre a área certa', async () => {
  const { triangular } = await import('../src/piloto/mascara.ts');
  const L: Ponto[] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 3], [0, 3]];
  const tris = triangular(L);
  const area = tris.reduce((s, [a, b, c]) => s + Math.abs((L[b]![0] - L[a]![0]) * (L[c]![1] - L[a]![1]) - (L[b]![1] - L[a]![1]) * (L[c]![0] - L[a]![0])) / 2, 0);
  assert.equal(tris.length, 4);
  assert.ok(Math.abs(area - 6) < 1e-9, `área ${area}`);
});

test('contorno externo segue a borda de um bloco de células', async () => {
  const { contornoExterno } = await import('../src/piloto/mascara.ts');
  const pts: Ponto[] = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) pts.push([(i + 0.5) * 4, (j + 0.5) * 4]);
  const c = contornoExterno(pts, 4);
  assert.equal(c.length, 12, 'só as células da borda');
});

test('inclinação: −90° aponta para baixo e 0° na horizontal', async () => {
  const { direcaoDaPonta } = await import('../src/previa.ts');
  const baixo = direcaoDaPonta('fora', [1, 0, 0], -90);
  assert.ok(baixo[1] < -0.99);
  const horiz = direcaoDaPonta('fora', [1, 0.3, 0], 0);
  assert.ok(Math.abs(horiz[1]) < 1e-9 && horiz[0] > 0.99);
});

test('peça achatada com 2 pontas ganha a instrução de fazer as pontas e juntá-las', async () => {
  const p = { id: 'topete', nome: 'Topete', tipo: 'primitiva', forma: 'perfil', aberto: true, achatada: true, cor: 'vermelho', quantidade: 1,
    dimensoesCm: { altura: 4, perfil: [1.5, 2.5, 3, 3.2, 3] }, recorte: { pontos: [0, 0, 1, 0, 1, 4, 0, 4], pontas: 2, divideEm: 0.5 },
    posicao: { presaEm: 'corpo', local: 'topo' }, confianca: 1 } as Parte;
  const r = gerarParte(p);
  const textos = r.carreiras.map((c) => c.obs ?? '').join(' ');
  assert.match(textos, /faça 2 pontas separadas/);
  assert.match(textos, /Junte as 2 pontas/);
});

test('ondulação: perfil de ovo é 0; perfil com cintura é recusado pelo ajuste', async () => {
  const { ondulacao } = await import('../src/piloto/ajuste.ts');
  assert.equal(ondulacao([3.6, 4.9, 5.3, 5.3, 5.2, 4.7, 4, 2.5, 0]), 0);
  const cintura = ondulacao([5.1, 6, 5.7, 5.7, 5.9, 5.5, 4.9, 3.5, 0]);
  assert.ok(cintura > 0.03, `cintura ${cintura}`);
});

test('peça principal esquecida pela IA vira a foto inteira, não o contorno do boneco (que pode estar errado)', () => {
  // Pou pelo modelo lite: só os olhos contornados e o "boneco" só em volta deles (metade de cima).
  const olho = [[400, 160], [500, 160], [500, 340], [400, 340]];
  const seg = converterSegmentacao({
    partes: [{ id: 'corpo', nome: 'Corpo', quantidade: 1, construcao: 'volta', presaEm: '' }, { id: 'olho', nome: 'Olho', quantidade: 2, construcao: 'volta', presaEm: 'corpo' }],
    fotos: [{ indice: 1, vista: 'frente', boneco: [300, 160, 620, 160, 620, 340, 300, 340], partes: [{ id: 'olho', copia: 0, inteira: true, pontos: olho.flat() }], detalhes: [] }],
  });
  const corpo = seg.fotos[0]!.partes.find((p) => p.id === 'corpo')!;
  assert.equal(corpo.aproximado, true);
  assert.deepEqual(corpo.pontos, [[0, 0], [1000, 0], [1000, 1000], [0, 1000]]);
});
