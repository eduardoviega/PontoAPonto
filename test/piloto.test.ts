import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { contar, eixoPrincipal, fatiar, iou, mascaraVazia, normalizar, pontosDa, preencherPoligono, type Ponto } from '../src/piloto/mascara.ts';
import { notaSilhueta, silhuetaDaPrevia } from '../src/piloto/silhueta.ts';
import { converterSegmentacao } from '../src/piloto/segmentacao.ts';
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

test('segmentação: resposta cortada é pedida de novo (mais curta); erro que não é da resposta sobe na hora', async () => {
  const { segmentarFotos, MAX_TENTATIVAS_SEGMENTACAO, LIMITE_TOKENS_SEGMENTACAO } = await import('../src/piloto/segmentacao.ts');
  const { IAFalsa } = await import('./ia-falsa.ts');
  const { ErroIA } = await import('../src/ia/cliente.ts');
  const analise: AnalisePartes = JSON.parse(readFileSync('test/dados/urso.partes.json', 'utf8'));
  const img = { base64: 'AA==', tipo: 'image/jpeg' as const };
  const resposta = { partes: [{ id: 'corpo', nome: 'corpo', quantidade: 1, construcao: 'volta', presaEm: '' }], fotos: [] };
  const ia = new IAFalsa([new ErroIA('segmentação', 'a resposta foi cortada (limite de tokens).'), resposta]);
  const r = await segmentarFotos(ia, [img], analise);
  assert.equal(ia.pedidos.length, 2);
  assert.equal(ia.pedidos[0]!.maxTokens, LIMITE_TOKENS_SEGMENTACAO);
  assert.doesNotMatch(ia.pedidos[0]!.texto, /Seja breve/);
  assert.match(ia.pedidos[1]!.texto, /Seja breve/);
  assert.equal(r.segmentacao.partes[0]!.id, 'corpo');
  // Cortada em todas: desiste depois do limite de tentativas.
  const sempre = new IAFalsa(() => new ErroIA('segmentação', 'a resposta foi cortada (limite de tokens).'));
  await assert.rejects(segmentarFotos(sempre, [img], analise), /cortada/);
  assert.equal(sempre.pedidos.length, MAX_TENTATIVAS_SEGMENTACAO);
  // Falha de rede não é repetida aqui.
  const rede = new IAFalsa(() => new Error('ECONNRESET'));
  await assert.rejects(segmentarFotos(rede, [img], analise), /ECONNRESET/);
  assert.equal(rede.pedidos.length, 1);
});
