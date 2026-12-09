// Schema da saída da etapa de visão (lista de partes).
// - SCHEMA_ANALISE: JSON Schema (draft 2020-12), para mandar à API como esquema da ferramenta/saída.
// - validarAnalise: mesma regra em código + o que JSON Schema não expressa
//   (ids únicos, referência de `presaEm`, comprimento ≥ largura do oval).

import { DIMENSOES_POR_FORMA, FORMAS } from './tipos.ts';
import type { AnalisePartes, Dimensoes, Forma } from './tipos.ts';

const medida = { type: 'number', exclusiveMinimum: 0, maximum: 200 } as const;

export const SCHEMA_ANALISE = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://amigurumi.local/analise-partes.schema.json',
  title: 'Análise de partes de um boneco para amigurumi',
  type: 'object',
  required: ['versao', 'alturaTotalCm', 'partes'],
  additionalProperties: false,
  properties: {
    versao: { const: 1 },
    alturaTotalCm: { ...medida, description: 'Altura desejada do amigurumi pronto, em cm.' },
    partes: {
      type: 'array',
      minItems: 1,
      maxItems: 30,
      items: {
        type: 'object',
        required: ['id', 'nome', 'tipo', 'cor', 'quantidade', 'dimensoesCm', 'posicao', 'confianca'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', pattern: '^[a-z0-9]+(-[a-z0-9]+)*$', description: 'Identificador curto, ex.: "orelha".' },
          nome: { type: 'string', minLength: 1, description: 'Nome em português, ex.: "orelha".' },
          tipo: { enum: ['primitiva', 'livre'] },
          forma: { enum: FORMAS, description: 'Obrigatório quando tipo = primitiva.' },
          descricao: { type: 'string', minLength: 1, description: 'Obrigatório quando tipo = livre.' },
          formaMaisProxima: { enum: FORMAS, description: 'Obrigatório quando tipo = livre (usado no fallback).' },
          cor: { type: 'string', minLength: 1 },
          quantidade: { type: 'integer', minimum: 1, maximum: 20 },
          aberto: { type: 'boolean', description: 'Terminar sem fechar, para encher e costurar.' },
          dimensoesCm: {
            type: 'object',
            additionalProperties: false,
            // A exigência por forma está nos `allOf` abaixo, que a API não aceita; a descrição repete a regra para o modelo.
            description:
              'Medidas em cm exigidas pela forma (ou pela formaMaisProxima): esfera → diametro; cilindro e cone → diametro e altura; ' +
              'oval → comprimento, largura e altura (as três).',
            properties: {
              diametro: { ...medida, description: 'Esfera, cilindro e cone (no cone, diâmetro da base).' },
              altura: { ...medida, description: 'Obrigatória para cilindro, cone e oval.' },
              comprimento: { ...medida, description: 'Só no oval (maior medida horizontal).' },
              largura: { ...medida, description: 'Só no oval (≤ comprimento).' },
            },
          },
          posicao: {
            type: 'object',
            required: ['presaEm', 'local'],
            additionalProperties: false,
            properties: {
              presaEm: { type: ['string', 'null'] },
              local: { type: 'string' },
            },
          },
          confianca: { type: 'number', minimum: 0, maximum: 1 },
        },
        allOf: [
          {
            if: { properties: { tipo: { const: 'primitiva' } } },
            then: { required: ['forma'] },
            else: { required: ['descricao', 'formaMaisProxima'] },
          },
          ...FORMAS.map((f) => ({
            if: {
              anyOf: [
                { properties: { tipo: { const: 'primitiva' }, forma: { const: f } }, required: ['forma'] },
                { properties: { tipo: { const: 'livre' }, formaMaisProxima: { const: f } }, required: ['formaMaisProxima'] },
              ],
            },
            then: { properties: { dimensoesCm: { required: DIMENSOES_POR_FORMA[f] } } },
          })),
        ],
      },
    },
  },
} as const;

export type Resultado<T> = { ok: true; valor: T } | { ok: false; erros: string[] };

const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ehForma = (v: unknown): v is Forma => typeof v === 'string' && (FORMAS as readonly string[]).includes(v);
const ehMedida = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 200;

const CAMPOS_PARTE = new Set([
  'id', 'nome', 'tipo', 'forma', 'descricao', 'formaMaisProxima', 'cor', 'quantidade', 'aberto', 'dimensoesCm', 'posicao', 'confianca',
]);

export function validarAnalise(dado: unknown): Resultado<AnalisePartes> {
  const erros: string[] = [];
  if (!ehObjeto(dado)) return { ok: false, erros: ['A análise deve ser um objeto JSON.'] };
  if (dado.versao !== 1) erros.push('versao deve ser 1.');
  if (!ehMedida(dado.alturaTotalCm)) erros.push('alturaTotalCm deve ser um número positivo (cm).');
  if (!Array.isArray(dado.partes) || dado.partes.length === 0) {
    erros.push('partes deve ser uma lista com pelo menos uma parte.');
    return { ok: false, erros };
  }

  const ids = new Set<string>();
  dado.partes.forEach((p: unknown, i: number) => {
    const r = `partes[${i}]`;
    if (!ehObjeto(p)) {
      erros.push(`${r}: deve ser um objeto.`);
      return;
    }
    for (const k of Object.keys(p)) if (!CAMPOS_PARTE.has(k)) erros.push(`${r}: campo desconhecido "${k}".`);

    if (typeof p.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.id)) erros.push(`${r}: id inválido.`);
    else if (ids.has(p.id)) erros.push(`${r}: id "${p.id}" repetido.`);
    else ids.add(p.id);
    if (typeof p.nome !== 'string' || p.nome.trim() === '') erros.push(`${r}: nome obrigatório.`);
    if (typeof p.cor !== 'string' || p.cor.trim() === '') erros.push(`${r}: cor obrigatória.`);
    if (!Number.isInteger(p.quantidade) || (p.quantidade as number) < 1 || (p.quantidade as number) > 20) {
      erros.push(`${r}: quantidade deve ser inteiro entre 1 e 20.`);
    }
    if (typeof p.confianca !== 'number' || p.confianca < 0 || p.confianca > 1) erros.push(`${r}: confianca deve estar entre 0 e 1.`);
    if (p.aberto !== undefined && typeof p.aberto !== 'boolean') erros.push(`${r}: aberto deve ser booleano.`);
    if (!ehObjeto(p.posicao) || typeof p.posicao.local !== 'string' || !(p.posicao.presaEm === null || typeof p.posicao.presaEm === 'string')) {
      erros.push(`${r}: posicao deve ter "presaEm" (id ou null) e "local" (texto).`);
    }

    let forma: Forma | undefined;
    if (p.tipo === 'primitiva') {
      if (!ehForma(p.forma)) erros.push(`${r}: forma deve ser uma de ${FORMAS.join(', ')}.`);
      else forma = p.forma;
    } else if (p.tipo === 'livre') {
      if (typeof p.descricao !== 'string' || p.descricao.trim() === '') erros.push(`${r}: parte livre precisa de descricao.`);
      if (!ehForma(p.formaMaisProxima)) erros.push(`${r}: parte livre precisa de formaMaisProxima (${FORMAS.join(', ')}).`);
      else forma = p.formaMaisProxima;
    } else {
      erros.push(`${r}: tipo deve ser "primitiva" ou "livre".`);
    }

    if (!ehObjeto(p.dimensoesCm)) {
      erros.push(`${r}: dimensoesCm obrigatório.`);
    } else {
      const dims = p.dimensoesCm as Record<string, unknown>;
      for (const [k, v] of Object.entries(dims)) {
        if (!['diametro', 'altura', 'comprimento', 'largura'].includes(k)) erros.push(`${r}: dimensão desconhecida "${k}".`);
        else if (!ehMedida(v)) erros.push(`${r}: dimensoesCm.${k} deve ser um número positivo.`);
      }
      if (forma) {
        for (const k of DIMENSOES_POR_FORMA[forma]) {
          if (dims[k] === undefined) {
            erros.push(`${r}: ${forma} precisa de dimensoesCm.${k} (${forma} exige ${DIMENSOES_POR_FORMA[forma].join(', ')}).`);
          }
        }
        const d = dims as Dimensoes;
        if (forma === 'oval' && ehMedida(d.comprimento) && ehMedida(d.largura) && d.comprimento < d.largura) {
          erros.push(`${r}: no oval, comprimento deve ser maior ou igual à largura.`);
        }
      }
    }
  });

  // Referências só depois de conhecer todos os ids.
  dado.partes.forEach((p: unknown, i: number) => {
    if (!ehObjeto(p) || !ehObjeto(p.posicao)) return;
    const alvo = p.posicao.presaEm;
    if (typeof alvo === 'string') {
      if (alvo === p.id) erros.push(`partes[${i}]: uma parte não pode estar presa nela mesma.`);
      else if (!ids.has(alvo)) erros.push(`partes[${i}]: presaEm "${alvo}" não corresponde a nenhuma parte.`);
    }
  });

  // A montagem precisa de uma árvore: pelo menos uma peça principal e nenhum ciclo em presaEm.
  if (erros.length === 0) {
    const pai = new Map<string, string | null>();
    for (const p of dado.partes as { id: string; posicao: { presaEm: string | null } }[]) pai.set(p.id, p.posicao.presaEm);
    if (![...pai.values()].includes(null)) erros.push('Nenhuma parte é a peça principal: pelo menos uma precisa de presaEm = null.');
    for (const id of pai.keys()) {
      const vistos = new Set<string>();
      let atual: string | null | undefined = id;
      while (typeof atual === 'string' && !vistos.has(atual)) {
        vistos.add(atual);
        atual = pai.get(atual);
      }
      if (typeof atual === 'string' && atual === id) erros.push(`A parte "${id}" está num ciclo de presaEm (uma parte presa na outra em círculo).`);
    }
  }

  return erros.length ? { ok: false, erros } : { ok: true, valor: dado as unknown as AnalisePartes };
}
