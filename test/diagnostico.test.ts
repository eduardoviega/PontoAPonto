import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarProjeto } from '../src/pipeline.ts';
import { direcaoEmPalavras } from '../src/diagnostico.ts';
import { completarDetalhe, formaPeloNome, separarCores } from '../src/detalhes.ts';
import { corParaHex, direcaoDaPonta, montarPrevia } from '../src/previa.ts';
import { gerarParte } from '../src/gerador.ts';
import { validarAnalise } from '../src/schema-partes.ts';
import { converterRespostaVisao } from '../src/ia/visao.ts';
import type { AnalisePartes, PartePrimitiva } from '../src/tipos.ts';

// Casos tirados do Red e do Pou.
const analise = (): AnalisePartes => ({
  versao: 1, alturaTotalCm: 12,
  partes: [
    { id: 'corpo', nome: 'corpo', tipo: 'primitiva', forma: 'esfera', cor: 'vermelho', quantidade: 1, dimensoesCm: { diametro: 12 },
      posicao: { presaEm: null, local: '' }, confianca: 0.8 },
    { id: 'rabo', nome: 'penas do rabo', tipo: 'primitiva', forma: 'cilindro', cor: 'preto', quantidade: 3, dimensoesCm: { diametro: 1.4, altura: 3.8 },
      posicao: { presaEm: 'corpo', local: 'costas', alturaRel: 0.25, anguloGraus: 180 }, confianca: 0.3, aberto: true },
  ],
  detalhes: [
    { id: 'olhos', nome: 'olhos pintados', material: 'bordado', cor: 'preto e branco', quantidade: 2, tamanhoCm: 1.6,
      posicao: { presaEm: 'corpo', local: 'frente', alturaRel: 0.6, anguloGraus: 20 } },
    { id: 'sobrancelha', nome: 'sobrancelha zangada', material: 'feltro', cor: 'preto', quantidade: 1, tamanhoCm: 5.5,
      posicao: { presaEm: 'corpo', local: 'frente', alturaRel: 0.65, anguloGraus: 0 } },
    { id: 'boca', nome: 'boca', material: 'bordado', cor: 'preto', quantidade: 1, tamanhoCm: 1, forma: 'circulo',
      posicao: { presaEm: 'corpo', local: 'frente', alturaRel: 0.4, anguloGraus: 0 } },
  ],
});

test('diagnóstico: o que falta vira alerta; o que o código deduziu vira info', async () => {
  const bruta = { partes: [{ id: 'rabo', tipo: 'primitiva', forma: 'cilindro', quantidade: 3, dimensoesMm: { diametro: 14, altura: 38 }, presaEm: 'corpo', alturaPct: 25, anguloGraus: 180, final: 'aberto', achatada: false, faixas: [], confiancaPct: 30 }], detalhes: [] };
  const p = await gerarProjeto(analise(), { bruta });
  const d = p.diagnostico!;
  assert.equal(d.brutaDisponivel, true);
  const linha = (id: string) => d.linhas.find((l) => l.id === id)!;
  const alertas = (id: string) => linha(id).achados.filter((a) => a.gravidade === 'alerta').map((a) => a.tipo);
  const infos = (id: string) => linha(id).achados.filter((a) => a.gravidade === 'info').map((a) => a.texto).join(' ');

  assert.ok(alertas('rabo').includes('leitura'), 'quantidade ímpar, confiança baixa e sem direção');
  assert.match(linha('rabo').etapas.visao, /14 mm/);
  assert.deepEqual(alertas('olhos'), [], 'cor composta foi separada em camadas');
  assert.match(infos('olhos'), /separado em fundo preto \+ branco/);
  assert.match(infos('sobrancelha'), /formato "v" deduzido/);
  assert.deepEqual(alertas('sobrancelha'), [], 'V de 5,5 cm é comprido de propósito: só círculo grande é suspeito');
  assert.ok(alertas('boca').includes('leitura'), 'a visão disse círculo para uma boca');
  assert.deepEqual(alertas('corpo'), []);

  // Com a direção dada, o alerta some e o rabo pende.
  const a = analise();
  a.partes[1]!.posicao.direcao = 'baixo';
  const p2 = await gerarProjeto(a);
  const rabo = p2.diagnostico!.linhas.find((l) => l.id === 'rabo')!;
  assert.ok(!rabo.achados.some((x) => /sem direção/.test(x.texto)));
  assert.match(rabo.etapas.previa, /baixo/);
});

test('detalhes: formato pelo nome, cores compostas e cor citada primeiro', () => {
  assert.equal(formaPeloNome('Sobrancelha Zangada'), 'v');
  assert.equal(formaPeloNome('Bordado da boca'), 'arco');
  assert.equal(formaPeloNome('Linhas dos dentes'), 'linha');
  assert.equal(formaPeloNome('Olho'), 'circulo');
  assert.deepEqual(separarCores('preto com brilho branco'), ['preto', 'branco']);
  assert.equal(corParaHex('preto e branco'), corParaHex('preto'));
  assert.equal(corParaHex('azul claro'), corParaHex('azul claro e branco'));
  const c = completarDetalhe({ id: 'b', nome: 'boca', material: 'bordado', cor: 'preto', quantidade: 1, tamanhoCm: 2, posicao: { presaEm: 'x', local: '' } });
  assert.equal(c.forma, 'arco');
  assert.equal(c.larguraCm, 0.3);
});

test('prévia: direção "baixo" faz a peça pender; detalhe leva formato, camadas e giro espelhado no par', () => {
  assert.ok(direcaoDaPonta('baixo', [0, 0, -1])[1] < -0.9);
  assert.deepEqual(direcaoDaPonta(undefined, [0, 0, 1]), [0, 0, 1]);
  const corpo: PartePrimitiva = { id: 'corpo', nome: 'corpo', tipo: 'primitiva', forma: 'esfera', cor: 'vermelho', quantidade: 1, dimensoesCm: { diametro: 10 }, posicao: { presaEm: null, local: '' }, confianca: 1 };
  const rabo: PartePrimitiva = { id: 'rabo', nome: 'rabo', tipo: 'primitiva', forma: 'cilindro', cor: 'preto', quantidade: 1, dimensoesCm: { diametro: 1.5, altura: 4 },
    posicao: { presaEm: 'corpo', local: 'costas', alturaRel: 0.3, anguloGraus: 180, direcao: 'baixo' }, confianca: 1, aberto: true };
  const partes = [corpo, rabo];
  const p = montarPrevia(partes, partes.map((x) => gerarParte(x)), [
    { id: 'sob', nome: 'sobrancelha', material: 'feltro', cor: 'preto', quantidade: 2, tamanhoCm: 2, forma: 'linha', larguraCm: 0.4, rotacaoGraus: 15,
      camadas: [{ cor: 'branco', tamanhoRel: 0.2, dx: 0, dy: 0 }], posicao: { presaEm: 'corpo', local: 'frente', alturaRel: 0.7, anguloGraus: 25 } },
  ]);
  const inst = p.pecas.find((x) => x.parteId === 'rabo')!.instancias[0]!;
  assert.ok(-inst.eixo[1] < -0.8, 'a ponta solta (−eixo) aponta para baixo');
  const det = p.detalhes[0]!;
  assert.equal(det.forma, 'linha');
  assert.equal(det.largura, 0.4);
  assert.equal(det.camadas.length, 1);
  assert.deepEqual(det.instancias.map((i) => i.rotacaoGraus), [15, -15]);
  assert.ok(det.instancias[0]!.direita[0] > 0.8, 'na frente, a direita do plano é +x');
});

test('visão: formato, largura, giro, camadas e direção chegam convertidos; schema valida', () => {
  const a = converterRespostaVisao({
    partes: [
      { id: 'corpo', nome: 'corpo', tipo: 'primitiva', forma: 'esfera', cor: 'caramelo', quantidade: 1, final: 'padrao', dimensoesMm: { diametro: 60, altura: 0, comprimento: 0, largura: 0 }, presaEm: '', local: '', alturaPct: 0, anguloGraus: 0, direcao: 'baixo', achatada: false, faixas: [], confiancaPct: 90 },
      { id: 'rabo', nome: 'rabo', tipo: 'primitiva', forma: 'cilindro', cor: 'preto', quantidade: 1, final: 'aberto', dimensoesMm: { diametro: 10, altura: 30, comprimento: 0, largura: 0 }, presaEm: 'corpo', local: 'costas', alturaPct: 30, anguloGraus: 180, direcao: 'baixo', achatada: false, faixas: [], confiancaPct: 80 },
    ],
    detalhes: [
      { id: 'olho', nome: 'olho', material: 'feltro', forma: 'circulo', cor: 'preto', camadas: [{ cor: 'branco', tamanhoPct: 25, dxPct: -15, dyPct: 70 }], quantidade: 2, tamanhoMm: 16, larguraMm: 16, rotacaoGraus: 0, presaEm: 'corpo', local: 'frente', alturaPct: 70, anguloGraus: 20 },
      { id: 'boca', nome: 'boca', material: 'bordado', forma: 'arco', cor: 'preto', camadas: [], quantidade: 1, tamanhoMm: 12, larguraMm: 2, rotacaoGraus: 190, presaEm: 'corpo', local: 'frente', alturaPct: 50, anguloGraus: 0 },
    ],
  }, 6) as AnalisePartes;
  const v = validarAnalise(a);
  assert.equal(v.ok, true, v.ok ? '' : v.erros.join(' '));
  assert.equal(a.partes[0]!.posicao.direcao, undefined, 'a peça principal não tem direção');
  assert.equal(a.partes[1]!.posicao.direcao, 'baixo');
  const [olho, boca] = a.detalhes!;
  assert.deepEqual(olho!.camadas, [{ cor: 'branco', tamanhoRel: 0.25, dx: -0.15, dy: 0.5 }], 'dy limitado a 0,5');
  assert.equal(olho!.larguraCm, undefined, 'círculo não guarda largura');
  assert.equal(boca!.larguraCm, 0.2);
  assert.equal(boca!.rotacaoGraus, -170, 'giro normalizado para −180..180');
  assert.equal(validarAnalise({ ...a, detalhes: [{ ...boca!, camadas: [{ cor: 'x', tamanhoRel: 2, dx: 0, dy: 0 }] }] }).ok, false);
  assert.equal(validarAnalise({ ...a, detalhes: [{ ...boca!, forma: 'estrela' }] }).ok, false);
});

test('direção em palavras', () => {
  assert.equal(direcaoEmPalavras([0, 0, -1]), 'trás (quase horizontal)');
  assert.equal(direcaoEmPalavras([0, -1, 0]), 'baixo');
  assert.equal(direcaoEmPalavras([0.7, 0.7, 0]), 'cima + direita de quem olha');
});
