import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarCilindro, gerarCone, gerarEsfera, gerarFallback, gerarForma, gerarOval, gerarParte } from '../src/gerador.ts';
import { validarConsistencia } from '../src/consistencia.ts';
import { estimarMedidas } from '../src/medidas.ts';
import { FORMAS, TENSAO_PADRAO } from '../src/tipos.ts';
import type { Carreira, Dimensoes, Forma, Parte, Receita, Tensao } from '../src/tipos.ts';

const totais = (cs: Carreira[]): number[] => cs.filter((c) => c.n > 0).map((c) => c.total);

const receitaDe = (forma: Forma, dims: Dimensoes, tensao: Tensao = TENSAO_PADRAO, aberto?: boolean): Receita => {
  const peca = gerarForma(forma, dims, { tensao, ...(aberto !== undefined ? { aberto } : {}) });
  return {
    parteId: 'x', nome: 'x', forma, origem: 'gerador', cor: 'x', quantidade: 1, dimensoesCm: dims,
    aberto: peca.aberto, tensao, carreiras: peca.carreiras, notas: peca.notas, pontosFinais: peca.carreiras.at(-1)!.total,
  };
};

// --- Esfera -----------------------------------------------------------------

test('esfera de 36 pontos reproduz a bolinha clássica (6→36, 6 retas, 36→6)', () => {
  const { carreiras } = gerarEsfera({ diametro: 3.8 });
  assert.deepEqual(totais(carreiras), [6, 12, 18, 24, 30, 36, 36, 36, 36, 36, 36, 36, 30, 24, 18, 12, 6]);
  assert.equal(carreiras[0]!.instrucao, '6 pb no anel mágico');
  assert.equal(carreiras[1]!.instrucao, '6 aum');
  assert.equal(carreiras.at(-1)!.instrucao, '6 dim');
});

test('esfera: circunferência máxima é múltiplo de 6 e bate com o diâmetro (±meio grupo)', () => {
  for (let d = 1.5; d <= 15; d += 0.5) {
    const m = estimarMedidas(receitaDe('esfera', { diametro: d }));
    assert.equal(m.pontosMax % 6, 0);
    assert.ok(Math.abs(m.diametroMaxCm - d) <= 3 / (Math.PI * 3) + 1e-9, `d=${d} → ${m.diametroMaxCm}`);
    // nº de carreiras ≈ meio meridiano da circunferência feita / altura da carreira − meia carreira (anel e fecho)
    const esperado = Math.max(2 * (m.pontosMax / 6) - 1, Math.round(m.pontosMax / 3 / 2 / 0.35 - 0.5));
    assert.equal(m.carreiras, esperado, `d=${d}`);
  }
});

test('esfera simétrica: aumentos e diminuições espelhados', () => {
  const t = totais(gerarEsfera({ diametro: 6 }).carreiras);
  const max = Math.max(...t);
  const subida = t.slice(0, t.indexOf(max) + 1);
  const descida = t.slice(t.lastIndexOf(max)).reverse();
  assert.deepEqual(descida, subida);
});

// --- Cilindro ---------------------------------------------------------------

test('cilindro: fundo plano, 1ª parede pela alça de trás, nº de paredes pela altura', () => {
  const { carreiras, aberto } = gerarCilindro({ diametro: 2, altura: 4 });
  assert.equal(aberto, true);
  const max = Math.max(...totais(carreiras));
  const primeiraParede = carreiras.findIndex((c) => c.alca === 'tras');
  assert.equal(carreiras[primeiraParede - 1]!.total, max);
  const paredes = carreiras.slice(primeiraParede);
  assert.equal(paredes.length, Math.round(4 / 0.35));
  assert.ok(paredes.every((c) => c.total === max));
});

test('cilindro fechado diminui até 6 com a 1ª diminuição pela alça de trás', () => {
  const { carreiras, aberto } = gerarCilindro({ diametro: 3, altura: 3 }, { aberto: false });
  assert.equal(aberto, false);
  assert.equal(carreiras.at(-1)!.total, 6);
  assert.equal(carreiras.filter((c) => c.alca === 'tras').length, 2);
});

// --- Cone -------------------------------------------------------------------

test('cone: cresce sem saltos (0 a 6 por carreira) até π·D·pontos/cm', () => {
  const { carreiras } = gerarCone({ diametro: 4, altura: 5 });
  const t = totais(carreiras);
  for (let i = 1; i < t.length; i++) {
    const delta = t[i]! - t[i - 1]!;
    assert.ok(delta >= 0 && delta <= 6, `carreira ${i + 1}: +${delta}`);
  }
  assert.equal(t.at(-1), Math.round(Math.PI * 4 * 3));
  assert.equal(t.length, Math.round(Math.hypot(5, 2) / 0.35));
});

test('cone muito achatado completa a base e avisa a altura real', () => {
  const peca = gerarCone({ diametro: 10, altura: 1 });
  assert.equal(totais(peca.carreiras).at(-1), Math.round(Math.PI * 10 * 3));
  assert.ok(peca.notas.some((n) => n.includes('achatado')));
});

test('cone com anel de 4 pontos (ponta fina)', () => {
  const { carreiras } = gerarCone({ diametro: 2, altura: 3 }, { anelInicialCone: 4 });
  assert.equal(carreiras[0]!.instrucao, '4 pb no anel mágico');
});

// --- Oval -------------------------------------------------------------------

test('oval: corrente de base, carreira 1 com 2N pontos e pontas crescendo +6 por carreira', () => {
  const { carreiras } = gerarOval({ comprimento: 4, largura: 2, altura: 2 });
  const s = Math.round((4 - 2) * 3);
  const N = s + 3;
  assert.equal(carreiras[0]!.n, 0);
  assert.equal(carreiras[0]!.instrucao, `faça ${N} correntes`);
  assert.equal(carreiras[1]!.total, 2 * N);
  assert.ok(carreiras[1]!.obs?.includes('outro lado'));
  assert.equal(carreiras[2]!.total - carreiras[1]!.total, 6);
});

test('oval: perímetro máximo ≈ estádio 2(C−L) + π·L', () => {
  for (const [c, l] of [[3, 2], [7, 5.5], [10, 4], [6, 6]] as const) {
    const m = estimarMedidas(receitaDe('oval', { comprimento: c, largura: l, altura: 3 }));
    const esperado = (2 * (c - l) + Math.PI * l) * 3;
    assert.ok(Math.abs(m.pontosMax - esperado) <= 4, `${c}x${l}: ${m.pontosMax} vs ${esperado.toFixed(1)}`);
  }
});

test('oval fechado volta ao formato da carreira 1; aberto termina no máximo', () => {
  const fechado = gerarOval({ comprimento: 5, largura: 3, altura: 3 });
  assert.equal(fechado.carreiras.at(-1)!.total, fechado.carreiras[1]!.total);
  const aberto = gerarOval({ comprimento: 5, largura: 3, altura: 1 }, { aberto: true });
  const t = totais(aberto.carreiras);
  assert.equal(t.at(-1), Math.max(...t));
});

test('oval recusa comprimento menor que a largura', () => {
  assert.throws(() => gerarOval({ comprimento: 2, largura: 3, altura: 1 }));
});

// --- Propriedades gerais ----------------------------------------------------

test('todas as formas passam no validador de consistência (vários tamanhos e tensões)', () => {
  const tensoes: Tensao[] = [TENSAO_PADRAO, { pontosPorCm: 4, alturaCarreiraCm: 0.3 }, { pontosPorCm: 2.5, alturaCarreiraCm: 0.45 }];
  let n = 0;
  for (const tensao of tensoes) {
    for (let a = 1; a <= 12; a += 0.7) {
      const casos: Record<Forma, Dimensoes> = {
        esfera: { diametro: a },
        cilindro: { diametro: a, altura: a * 1.3 },
        cone: { diametro: a, altura: a * 1.1 },
        oval: { comprimento: a * 1.5, largura: a, altura: a * 0.8 },
        perfil: { altura: a * 1.2, perfil: [a * 0.6, a, a * 0.9, a * 0.4, 0] },
      };
      for (const forma of FORMAS) {
        for (const aberto of [true, false]) {
          const r = receitaDe(forma, casos[forma], tensao, aberto);
          assert.deepEqual(validarConsistencia(r.carreiras), [], `${forma} ${JSON.stringify(casos[forma])}`);
          n++;
        }
      }
    }
  }
  assert.ok(n > 100);
});

test('gerador é determinístico', () => {
  assert.deepEqual(gerarOval({ comprimento: 6, largura: 4, altura: 3 }), gerarOval({ comprimento: 6, largura: 4, altura: 3 }));
});

test('dimensão faltando gera erro claro', () => {
  assert.throws(() => gerarCilindro({ diametro: 2 }), /altura/);
});

// --- Partes e fallback -----------------------------------------------------

const posicao = { presaEm: null, local: 'x' };

test('gerarParte só aceita primitivas; fallback usa a forma mais próxima', () => {
  const livre: Parte = {
    id: 'focinho', nome: 'focinho', tipo: 'livre', descricao: 'feijão achatado', formaMaisProxima: 'oval',
    cor: 'bege', quantidade: 1, dimensoesCm: { comprimento: 3, largura: 2, altura: 1 }, posicao, confianca: 0.6,
  };
  assert.throws(() => gerarParte(livre), /livre/);
  const r = gerarFallback(livre);
  assert.equal(r.origem, 'fallback');
  assert.equal(r.forma, 'oval');
  assert.ok(r.notas[0]!.includes('feijão achatado'));
  assert.equal(r.pontosFinais, r.carreiras.at(-1)!.total);
});

test('aberto vem da parte quando informado', () => {
  const braco: Parte = {
    id: 'braco', nome: 'braço', tipo: 'primitiva', forma: 'cilindro', aberto: false,
    cor: 'marrom', quantidade: 2, dimensoesCm: { diametro: 2, altura: 4 }, posicao, confianca: 0.9,
  };
  const r = gerarParte(braco);
  assert.equal(r.aberto, false);
  assert.equal(r.pontosFinais, 6);
});
