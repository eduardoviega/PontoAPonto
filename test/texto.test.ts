import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarCilindro, gerarEsfera, gerarOval } from '../src/gerador.ts';
import { linhasCarreiras } from '../src/texto.ts';

test('carreiras retas iguais são agrupadas', () => {
  const linhas = linhasCarreiras(gerarEsfera({ diametro: 3.8 }).carreiras);
  assert.ok(linhas.includes('- **Carreiras 7–12:** 36 pb [36]'));
  assert.equal(linhas[0], '- **Carreira 1:** 6 pb no anel mágico [6]');
});

test('alça de trás aparece na instrução', () => {
  const linhas = linhasCarreiras(gerarCilindro({ diametro: 2, altura: 2 }).carreiras);
  assert.ok(linhas.some((l) => l.includes('pela alça de trás: 18 pb [18]')));
});

test('oval mostra a base e junta pb vizinhos', () => {
  const linhas = linhasCarreiras(gerarOval({ comprimento: 7, largura: 5.5, altura: 5 }).carreiras);
  assert.equal(linhas[0], '- **Base:** faça 8 correntes.');
  // "5 pb, 3 pb no mesmo ponto" é legítimo; "5 pb, 7 pb" não.
  assert.ok(linhas.every((l) => !/\d+ pb, \d+ pb(?! no mesmo)/.test(l)), 'não deve haver "x pb, y pb"');
});
