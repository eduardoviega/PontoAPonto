import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarConsistencia } from '../src/consistencia.ts';
import { gerarEsfera } from '../src/gerador.ts';
import type { Carreira, Op } from '../src/tipos.ts';

const c = (n: number, ops: Op[], total: number): Carreira => ({ n, ops, total, instrucao: '' });

test('receita correta não tem erros', () => {
  assert.deepEqual(validarConsistencia(gerarEsfera({ diametro: 4 }).carreiras), []);
});

test('total declarado errado é apontado com o número da carreira', () => {
  const erros = validarConsistencia([
    c(1, [{ op: 'anel', pontos: 6 }], 6),
    c(2, [{ op: 'aum', n: 6 }], 13),
  ]);
  assert.equal(erros.length, 1);
  assert.match(erros[0]!, /Carreira 2: .*12 pontos.*13/);
});

test('instruções que usam mais pontos do que existem', () => {
  const erros = validarConsistencia([
    c(1, [{ op: 'anel', pontos: 6 }], 6),
    c(2, [{ op: 'rep', seq: [{ op: 'pb', n: 1 }, { op: 'aum', n: 1 }], vezes: 6 }], 18),
  ]);
  assert.ok(erros.some((e) => /usam 12 pontos.*anterior tem 6/.test(e)));
});

test('primeira carreira precisa começar do zero; anel no meio é erro', () => {
  assert.ok(validarConsistencia([c(1, [{ op: 'pb', n: 6 }], 6)]).some((e) => e.includes('anel mágico ou correntes')));
  const erros = validarConsistencia([
    c(1, [{ op: 'anel', pontos: 6 }], 6),
    c(2, [{ op: 'anel', pontos: 6 }], 6),
  ]);
  assert.ok(erros.some((e) => e.includes('só podem aparecer')));
});

test('numeração, quantidades inválidas e repetição vazia', () => {
  const erros = validarConsistencia([
    c(1, [{ op: 'anel', pontos: 6 }], 6),
    c(3, [{ op: 'pb', n: 6 }], 6),
    c(4, [{ op: 'rep', seq: [], vezes: 0 }, { op: 'pb', n: 1.5 }], 6),
  ]);
  assert.ok(erros.some((e) => e.includes('numeração')));
  assert.ok(erros.some((e) => e.includes('repetição vazia')));
  assert.ok(erros.some((e) => e.includes('quantidade inválida')));
});

test('receita vazia', () => {
  assert.deepEqual(validarConsistencia([]), ['A receita não tem carreiras.']);
});
