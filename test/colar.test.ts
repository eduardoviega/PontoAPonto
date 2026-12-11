import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dentro, relevoSobre } from '../src/zero/colar.ts';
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

test('faixas da foto vão para as carreiras pela altura medida, não pela posição na lista', async () => {
  const { faixasNasCarreiras } = await import('../src/zero/projeto.ts');
  const { aplicarFaixas, coresDasCarreiras } = await import('../src/cores.ts');
  // 10 carreiras: as 5 primeiras em 1 cm de altura, as outras 5 em 9 cm (cabeça comprida).
  const ys = [0, 0.25, 0.5, 0.75, 1, 3, 5, 7, 9, 10];
  for (const contagens of [[6, 12, 18, 24, 30, 30, 30, 30, 30, 30], [30, 30, 30, 30, 30, 30, 24, 18, 12, 6]]) {
    const p = { contagens, espinha: ys.map((y): [number, number, number] => [0, y, 0]) };
    const parte = { cor: 'rosa', posicao: { presaEm: null, local: '' }, aberto: false };
    const faixas = faixasNasCarreiras([{ cor: 'verde', de: 0 }, { cor: 'rosa', de: 0.25 }], p, parte);
    const carreiras = contagens.map((total, i) => ({ n: i + 1, total, ops: [], instrucao: '' })) as never[];
    const cores = coresDasCarreiras({ cor: 'rosa', carreiras: aplicarFaixas(carreiras, { ...parte, faixas }) });
    // Até 2,5 cm (25% de 10) ficam as carreiras 1–5, não só as 2 ou 3 primeiras.
    assert.deepEqual(cores, ['verde', 'verde', 'verde', 'verde', 'verde', 'rosa', 'rosa', 'rosa', 'rosa', 'rosa'], contagens.join(','));
  }
});

test('dentro: ponto dentro e fora de uma esfera fechada', () => {
  const tris = esfera(5);
  assert.ok(dentro([0, 0, 0], tris));
  assert.ok(dentro([4.5, 0.3, 0.2], tris));
  assert.ok(!dentro([5.5, 0, 0], tris));
  assert.ok(!dentro([0, 9, 0], tris));
});
