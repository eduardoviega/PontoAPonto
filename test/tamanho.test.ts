import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarFallback, gerarParte } from '../src/gerador.ts';
import { validarTamanho } from '../src/tamanho.ts';
import { validarReceita } from '../src/validador.ts';
import type { Dimensoes, Forma, Parte, Receita } from '../src/tipos.ts';

const parte = (forma: Forma, dimensoesCm: Dimensoes, aberto?: boolean): Parte => ({
  id: 'p', nome: 'p', tipo: 'primitiva', forma, cor: 'x', quantidade: 1, dimensoesCm,
  posicao: { presaEm: null, local: '' }, confianca: 1, ...(aberto !== undefined ? { aberto } : {}),
});

const varrer = (): Parte[] => {
  const ps: Parte[] = [];
  for (let d = 1; d <= 15; d += 0.5) {
    ps.push(parte('esfera', { diametro: d }));
    for (const a of [0.5, 2, 5, 12]) {
      for (const aberto of [true, false]) {
        ps.push(parte('cilindro', { diametro: d, altura: a }, aberto));
        ps.push(parte('cone', { diametro: d, altura: a }, aberto));
      }
    }
  }
  for (let l = 1; l <= 10; l += 0.5) {
    for (const extra of [0, 1, 4]) {
      for (const a of [0.5, 2, 6]) {
        for (const aberto of [true, false]) ps.push(parte('oval', { comprimento: l + extra, largura: l, altura: a }, aberto));
      }
    }
  }
  return ps;
};

test('toda receita do gerador passa na checagem de tamanho', () => {
  for (const p of varrer()) {
    const erros = validarReceita(gerarParte(p), p);
    assert.deepEqual(erros, [], `${p.tipo === 'primitiva' ? p.forma : ''} ${JSON.stringify(p.dimensoesCm)} aberto=${p.aberto}`);
  }
});

test('receita de outro tamanho é apontada com a faixa aceitável', () => {
  const pedida = parte('esfera', { diametro: 4 });
  const grande = gerarParte(parte('esfera', { diametro: 8 }));
  const erros = validarTamanho(grande, pedida);
  assert.equal(erros.length, 2);
  assert.match(erros[0]!, /mais larga tem 78 pontos.*cerca de 38 pontos.*Aumente menos.*entre \d+ e \d+ pontos/);
  assert.match(erros[1]!, /Tire carreiras/);

  const pequena = gerarParte(parte('esfera', { diametro: 2 }));
  const e2 = validarTamanho(pequena, pedida);
  assert.ok(e2.some((e) => e.includes('Aumente mais')));
  assert.ok(e2.some((e) => e.includes('Acrescente carreiras')));
});

test('cilindro alto demais: só o comprimento falha', () => {
  const pedida = parte('cilindro', { diametro: 3, altura: 4 });
  const erros = validarTamanho(gerarParte(parte('cilindro', { diametro: 3, altura: 10 })), pedida);
  assert.equal(erros.length, 1);
  assert.match(erros[0]!, /carreiras/);
});

test('peça fechada que não diminui no fim', () => {
  const pedida = parte('cilindro', { diametro: 3, altura: 4 }, false);
  const aberta = gerarParte(parte('cilindro', { diametro: 3, altura: 5.5 }, true)); // mesmo nº de carreiras, sem fechar
  const erros = validarTamanho(aberta, pedida);
  assert.ok(erros.some((e) => /Formato: a parte é fechada.*30 pontos/.test(e)), erros.join('\n'));
});

test('parte livre usa a forma mais próxima, com tolerância maior', () => {
  const livre: Parte = {
    id: 'orelha', nome: 'orelha', tipo: 'livre', descricao: 'orelha achatada', formaMaisProxima: 'esfera',
    cor: 'x', quantidade: 1, dimensoesCm: { diametro: 4 }, posicao: { presaEm: null, local: '' }, confianca: 0.7,
  };
  assert.deepEqual(validarReceita(gerarFallback(livre), livre), []);
  // 30% maior: falha como primitiva, passa como livre.
  const maior = gerarParte(parte('esfera', { diametro: 5.2 }));
  assert.ok(validarTamanho(maior, parte('esfera', { diametro: 4 })).length > 0);
  assert.deepEqual(validarTamanho(maior, livre), []);
});

test('validarReceita mostra só a aritmética quando ela está errada', () => {
  const p = parte('esfera', { diametro: 4 });
  const r: Receita = gerarParte(p);
  const quebrada = { ...r, carreiras: r.carreiras.map((c, i) => (i === 1 ? { ...c, total: c.total + 1 } : c)) };
  const erros = validarReceita(quebrada, p);
  assert.ok(erros.length > 0);
  assert.ok(erros.every((e) => !e.startsWith('Tamanho') && !e.startsWith('Formato')));
});
