import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SCHEMA_ANALISE, validarAnalise } from '../src/schema-partes.ts';

const exemplo = (): any => JSON.parse(readFileSync(new URL('../exemplos/urso.partes.json', import.meta.url), 'utf8'));

const erros = (dado: unknown): string[] => {
  const r = validarAnalise(dado);
  return r.ok ? [] : r.erros;
};

test('exemplo do urso é válido', () => {
  assert.deepEqual(erros(exemplo()), []);
});

test('primitiva sem forma e livre sem formaMaisProxima', () => {
  const a = exemplo();
  delete a.partes[0].forma;
  delete a.partes[2].formaMaisProxima;
  const e = erros(a);
  assert.ok(e.some((x) => x.startsWith('partes[0]: forma')));
  assert.ok(e.some((x) => x.startsWith('partes[2]: parte livre precisa de formaMaisProxima')));
});

test('dimensões obrigatórias por forma', () => {
  const a = exemplo();
  a.partes[4].dimensoesCm = { diametro: 2 }; // cilindro sem altura
  assert.ok(erros(a).some((x) => x.includes('cilindro precisa de dimensoesCm.altura')));
});

test('confiança fora de 0–1, id repetido e campo desconhecido', () => {
  const a = exemplo();
  a.partes[0].confianca = 1.4;
  a.partes[1].id = 'cabeca';
  a.partes[3].textura = 'pelúcia';
  const e = erros(a);
  assert.ok(e.some((x) => x.includes('confianca')));
  assert.ok(e.some((x) => x.includes('repetido')));
  assert.ok(e.some((x) => x.includes('campo desconhecido "textura"')));
});

test('presaEm precisa apontar para uma parte existente', () => {
  const a = exemplo();
  a.partes[4].posicao.presaEm = 'tronco';
  assert.ok(erros(a).some((x) => x.includes('presaEm "tronco"')));
});

test('oval com comprimento menor que a largura', () => {
  const a = exemplo();
  a.partes[1].dimensoesCm = { comprimento: 3, largura: 5, altura: 2 };
  assert.ok(erros(a).some((x) => x.includes('comprimento deve ser maior')));
});

test('JSON Schema exige as mesmas dimensões que o validador', () => {
  const regras = SCHEMA_ANALISE.properties.partes.items.allOf.slice(1) as any[];
  const porForma = Object.fromEntries(
    regras.map((r) => [r.if.anyOf[0].properties.forma.const, r.then.properties.dimensoesCm.required]),
  );
  assert.deepEqual(porForma, {
    esfera: ['diametro'],
    cilindro: ['diametro', 'altura'],
    cone: ['diametro', 'altura'],
    oval: ['comprimento', 'largura', 'altura'],
    perfil: ['altura', 'perfil'],
  });
});
