import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relevoSobre } from '../src/zero/colar.ts';
import { colarNoRelevo, type Vec3 } from '../src/previa.ts';

/** Esfera de raio R (triângulos) centrada na origem. */
function esfera(R: number, n = 40): [Vec3, Vec3, Vec3][] {
  const p = (i: number, j: number): Vec3 => {
    const t = (Math.PI * i) / n, f = (2 * Math.PI * j) / n;
    return [R * Math.sin(t) * Math.cos(f), R * Math.cos(t), R * Math.sin(t) * Math.sin(f)];
  };
  const tris: [Vec3, Vec3, Vec3][] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) tris.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
  return tris;
}

test('colar: um ponto do plano tangente desce até a esfera', () => {
  const R = 5;
  const r = relevoSobre(esfera(R), [0, 0, R], [0, 0, 1], 3);
  for (const [x, y] of [[0, 0], [2, 0], [0, -2.5], [1.5, 1.5]] as const) {
    const q = colarNoRelevo([x, y, R], r);
    assert.ok(Math.abs(Math.hypot(...q) - R) < 0.08, `(${x}, ${y}) ficou a ${Math.hypot(...q).toFixed(3)} do centro`);
    assert.ok(Math.abs(q[0] - x) < 1e-9 && Math.abs(q[1] - y) < 1e-9, 'só desce ao longo da normal');
  }
});

test('colar: a folga deixa a peça por fora da superfície', () => {
  const r = relevoSobre(esfera(5), [0, 0, 5], [0, 0, 1], 2, 0.1);
  const q = colarNoRelevo([0, 0, 5], r);
  assert.ok(Math.abs(q[2] - 5.1) < 0.03);
});
