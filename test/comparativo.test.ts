import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { comparar, soPrompt, tabelaMarkdown } from '../src/comparativo.ts';
import { gerarEsfera } from '../src/gerador.ts';
import { validarAnalise } from '../src/schema-partes.ts';
import type { AnalisePartes, Carreira } from '../src/tipos.ts';
import { IAFalsa } from './ia-falsa.ts';

const urso = (): AnalisePartes => JSON.parse(readFileSync('exemplos/urso.partes.json', 'utf8'));
const comp = (cs: Carreira[]) => cs.map(({ n, ops, total }) => ({ n, ops, total }));

test('os exemplos são análises válidas', () => {
  for (const b of ['urso', 'coelho']) {
    const v = validarAnalise(JSON.parse(readFileSync(`exemplos/${b}.partes.json`, 'utf8')));
    assert.equal(v.ok, true, b);
  }
});

test('só prompt: conta partes válidas, erros e partes que faltaram', async () => {
  const a = urso();
  // A "IA" acerta só a cabeça (esfera de 7 cm) e erra a conta do corpo; o resto não vem.
  const cabeca = comp(gerarEsfera({ diametro: 7 }).carreiras);
  const corpoErrado = comp(gerarEsfera({ diametro: 6 }).carreiras);
  corpoErrado[1]!.total = 13;
  const ia = new IAFalsa([{ partes: [{ parteId: 'cabeca', carreiras: cabeca }, { parteId: 'corpo', carreiras: corpoErrado }] }]);
  const r = await soPrompt(ia, a, 'urso');
  assert.equal(r.validas, 1);
  assert.equal(r.partes, 7);
  assert.ok(r.errosConsistencia >= 6); // 1 do corpo + 5 partes ausentes
  assert.equal(ia.pedidos.length, 1);
});

test('comparar sem IA roda só as primitivas e a tabela explica o resto', async () => {
  const rs = await comparar([{ nome: 'urso', analise: urso() }], undefined);
  assert.equal(rs.length, 3);
  const prim = rs.find((r) => r.abordagem === 'só primitivas')!;
  assert.equal(prim.validas, 7);
  const md = tabelaMarkdown(rs);
  assert.match(md, /só prompt \| não rodou \(sem chave da API\)/);
  assert.match(md, /só primitivas \| 7\/7 \(100%\)/);
});
