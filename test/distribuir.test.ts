import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distribuir } from '../src/distribuir.ts';
import { avaliarOps, opsParaTexto } from '../src/ops.ts';

test('aumentos uniformes viram uma repetição', () => {
  assert.equal(opsParaTexto(distribuir(6, 6, 'aum')), '6 aum');
  assert.equal(opsParaTexto(distribuir(12, 6, 'aum')), '(1 pb, 1 aum) x6');
  assert.equal(opsParaTexto(distribuir(30, 6, 'dim')), '(3 pb, 1 dim) x6');
});

test('escalonar divide o primeiro intervalo entre começo e fim', () => {
  assert.equal(opsParaTexto(distribuir(18, 6, 'aum', true)), '1 pb, 1 aum, (2 pb, 1 aum) x5, 1 pb');
  assert.equal(opsParaTexto(distribuir(36, 6, 'dim', true)), '2 pb, 1 dim, (4 pb, 1 dim) x5, 2 pb');
});

test('com resto, a conta sempre fecha (todas as combinações até 60 pontos)', () => {
  for (const tipo of ['aum', 'dim'] as const) {
    for (let p = 1; p <= 60; p++) {
      const max = tipo === 'aum' ? p : Math.floor(p / 2);
      for (let i = 0; i <= max; i++) {
        for (const esc of [false, true]) {
          const { consome, produz } = avaliarOps(distribuir(p, i, tipo, esc));
          assert.equal(consome, p, `${tipo} p=${p} i=${i}`);
          assert.equal(produz, tipo === 'aum' ? p + i : p - i, `${tipo} p=${p} i=${i}`);
        }
      }
    }
  }
});

test('recusa mudanças que não cabem', () => {
  assert.throws(() => distribuir(6, 7, 'aum'));
  assert.throws(() => distribuir(6, 4, 'dim'));
  assert.throws(() => distribuir(0, 0, 'aum'));
});
