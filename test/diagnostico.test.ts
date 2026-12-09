import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarProjeto } from '../src/pipeline.ts';
import { direcaoEmPalavras } from '../src/diagnostico.ts';
import type { AnalisePartes } from '../src/tipos.ts';

// Casos tirados do Red e do Pou: cada falha tem de cair no tipo certo.
const analise: AnalisePartes = {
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
  ],
};

test('diagnóstico separa leitura, representação e posição, elemento por elemento', async () => {
  const bruta = { partes: [{ id: 'rabo', tipo: 'primitiva', forma: 'cilindro', quantidade: 3, dimensoesMm: { diametro: 14, altura: 38 }, presaEm: 'corpo', alturaPct: 25, anguloGraus: 180, final: 'aberto', achatada: false, faixas: [], confiancaPct: 30 }], detalhes: [] };
  const p = await gerarProjeto(analise, { bruta });
  const d = p.diagnostico!;
  assert.equal(d.brutaDisponivel, true);
  const linha = (id: string) => d.linhas.find((l) => l.id === id)!;
  const tipos = (id: string) => linha(id).achados.filter((a) => a.gravidade === 'alerta').map((a) => a.tipo);

  assert.ok(tipos('rabo').includes('leitura'), 'quantidade ímpar e confiança baixa');
  assert.ok(tipos('rabo').includes('representacao'), 'peça aberta embaixo saindo na horizontal');
  assert.match(linha('rabo').etapas.visao, /14 mm/);
  assert.match(linha('rabo').etapas.previa, /trás/);
  assert.ok(tipos('olhos').includes('representacao'), 'duas cores num detalhe de uma cor');
  assert.ok(tipos('sobrancelha').includes('representacao'), 'sobrancelha não é redonda');
  assert.ok(tipos('sobrancelha').includes('leitura'), '5,5 cm numa esfera de 12 cm');
  assert.deepEqual(tipos('corpo'), []);
  assert.ok(d.alertas.representacao >= 3);

  const sem = await gerarProjeto(analise);
  assert.equal(sem.diagnostico!.brutaDisponivel, false);
});

test('direção em palavras', () => {
  assert.equal(direcaoEmPalavras([0, 0, -1]), 'trás (quase horizontal)');
  assert.equal(direcaoEmPalavras([0, -1, 0]), 'baixo');
  assert.equal(direcaoEmPalavras([0.7, 0.7, 0]), 'cima + direita de quem olha');
});
