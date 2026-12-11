// Schema da saída da etapa de visão (lista de partes).
// - SCHEMA_ANALISE: JSON Schema (draft 2020-12), para mandar à API como esquema da ferramenta/saída.
// - validarAnalise: mesma regra em código + o que JSON Schema não expressa
//   (ids únicos, referência de `presaEm`, comprimento ≥ largura do oval).

import { DIMENSOES_POR_FORMA, DIRECOES, FORMAS, FORMAS_DETALHE, MATERIAIS_DETALHE } from './tipos.ts';
import { perfilValido } from './gerador.ts';
import type { AnalisePartes, Dimensoes, Forma } from './tipos.ts';

const medida = { type: 'number', exclusiveMinimum: 0, maximum: 200 } as const;
const fracao = { type: 'number', minimum: 0, maximum: 1 } as const;

const POSICAO = {
  type: 'object',
  required: ['presaEm', 'local'],
  additionalProperties: false,
  properties: {
    presaEm: { type: ['string', 'null'] },
    local: { type: 'string' },
    alturaRel: { ...fracao, description: 'Altura na parte de destino: 0 = base, 1 = topo.' },
    anguloGraus: {
      type: 'number', minimum: 0, maximum: 360,
      description: 'Visto de cima: 0 = frente, 90 = à direita de quem olha, 180 = costas, 270 = à esquerda de quem olha.',
    },
    direcao: { enum: DIRECOES, description: 'Para onde a ponta solta aponta; "superficie" = perpendicular à superfície.' },
    giroGraus: { type: 'number', minimum: 0, maximum: 360, description: 'Giro da peça em volta do próprio eixo (peça achatada).' },
    elevacaoGraus: { type: 'number', minimum: -90, maximum: 90, description: 'Inclinação da ponta (fora/frente/tras): 0 = horizontal, −90 = baixo, 90 = cima.' },
  },
} as const;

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
          achatada: { type: 'boolean', description: 'Peça achatada, sem enchimento (orelha, asa, aba).' },
          recorte: {
            type: 'object', description: 'Contorno real da peça achatada, medido na foto (cm).',
            properties: { pontos: { type: 'array', items: { type: 'number' } }, pontas: { type: 'integer', minimum: 1 }, divideEm: { type: 'number', minimum: 0, maximum: 1 } },
          },
          faixas: {
            type: 'array',
            maxItems: 8,
            description: 'Trocas de cor ao longo da peça (0 = anel mágico, 1 = fim).',
            items: {
              type: 'object', required: ['cor', 'de'], additionalProperties: false,
              properties: { cor: { type: 'string', minLength: 1 }, de: fracao },
            },
          },
          conferencia: {
            type: 'object',
            required: ['forma', 'probForma', 'probAberta', 'concorda'],
            additionalProperties: false,
            properties: {
              forma: { enum: [...FORMAS, 'livre'] }, probForma: fracao, probAberta: fracao,
              quantidade: { type: 'integer', minimum: 1, maximum: 5 }, probQuantidade: fracao, concorda: { type: 'boolean' },
            },
          },
          dimensoesCm: {
            type: 'object',
            additionalProperties: false,
            // A exigência por forma está nos `allOf` abaixo, que a API não aceita; a descrição repete a regra para o modelo.
            description:
              'Medidas em cm exigidas pela forma (ou pela formaMaisProxima): esfera → diametro; cilindro e cone → diametro e altura; ' +
              'oval → comprimento, largura e altura (as três); perfil → altura e perfil (diâmetros de baixo para cima).',
            properties: {
              diametro: { ...medida, description: 'Esfera, cilindro e cone (no cone, diâmetro da base).' },
              altura: { ...medida, description: 'Obrigatória para cilindro, cone e oval.' },
              comprimento: { ...medida, description: 'Só no oval (maior medida horizontal).' },
              largura: { ...medida, description: 'Só no oval (≤ comprimento).' },
              perfil: {
                type: 'array', minItems: 3, maxItems: 10, items: { type: 'number', minimum: 0, maximum: 200 },
                description: 'Só no perfil: diâmetros de baixo para cima em alturas igualmente espaçadas (0 na ponta = fecha ali).',
              },
            },
          },
          posicao: POSICAO,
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
    detalhes: {
      type: 'array',
      maxItems: 30,
      description: 'Olhos de segurança, bordados, feltro e botões: vão sobre uma parte e não têm receita.',
      items: {
        type: 'object',
        required: ['id', 'nome', 'material', 'cor', 'quantidade', 'tamanhoCm', 'posicao'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' },
          nome: { type: 'string', minLength: 1 },
          material: { enum: MATERIAIS_DETALHE },
          cor: { type: 'string', minLength: 1 },
          quantidade: { type: 'integer', minimum: 1, maximum: 20 },
          tamanhoCm: { ...medida, description: 'Medida maior: diâmetro do círculo ou comprimento do oval, linha, arco ou V.' },
          forma: { enum: FORMAS_DETALHE },
          larguraCm: { ...medida, description: 'Medida menor: largura do oval ou espessura do traço.' },
          rotacaoGraus: { type: 'number', minimum: -180, maximum: 360, description: 'Giro no plano, anti-horário visto de frente.' },
          camadas: {
            type: 'array', maxItems: 3,
            items: {
              type: 'object', required: ['cor', 'tamanhoRel', 'dx', 'dy'], additionalProperties: false,
              properties: {
                cor: { type: 'string', minLength: 1 },
                tamanhoRel: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
                dx: { type: 'number', minimum: -0.5, maximum: 0.5 },
                dy: { type: 'number', minimum: -0.5, maximum: 0.5 },
              },
            },
          },
          posicao: POSICAO,
        },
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
  'achatada', 'aplique', 'faixas', 'conferencia', 'recorte', 'carreirasMedidas', 'encaixes', 'secaoCm',
]);
const CAMPOS_DETALHE = new Set(['id', 'nome', 'material', 'cor', 'quantidade', 'tamanhoCm', 'forma', 'larguraCm', 'rotacaoGraus', 'camadas', 'posicao']);
const ehFracao = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** `posicao` de uma parte ou detalhe: presaEm, local e, opcionalmente, alturaRel e anguloGraus. */
function errosPosicao(pos: unknown, r: string): string[] {
  if (!ehObjeto(pos) || typeof pos.local !== 'string' || !(pos.presaEm === null || typeof pos.presaEm === 'string')) {
    return [`${r}: posicao deve ter "presaEm" (id ou null) e "local" (texto).`];
  }
  const erros: string[] = [];
  for (const k of Object.keys(pos)) if (!['presaEm', 'local', 'alturaRel', 'anguloGraus', 'direcao', 'giroGraus', 'elevacaoGraus'].includes(k)) erros.push(`${r}: posicao tem campo desconhecido "${k}".`);
  if (pos.direcao !== undefined && !(DIRECOES as readonly unknown[]).includes(pos.direcao)) erros.push(`${r}: posicao.direcao deve ser um de ${DIRECOES.join(', ')}.`);
  if (pos.alturaRel !== undefined && !ehFracao(pos.alturaRel)) erros.push(`${r}: posicao.alturaRel deve estar entre 0 (base) e 1 (topo).`);
  if (pos.anguloGraus !== undefined && !(typeof pos.anguloGraus === 'number' && pos.anguloGraus >= 0 && pos.anguloGraus <= 360)) {
    erros.push(`${r}: posicao.anguloGraus deve estar entre 0 e 360.`);
  }
  return erros;
}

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
    if (p.achatada !== undefined && typeof p.achatada !== 'boolean') erros.push(`${r}: achatada deve ser booleano.`);
    if (p.aplique !== undefined && typeof p.aplique !== 'boolean') erros.push(`${r}: aplique deve ser booleano.`);
    if (p.carreirasMedidas !== undefined && (!Array.isArray(p.carreirasMedidas) || p.carreirasMedidas.length < 2 ||
      p.carreirasMedidas.some((x) => !Number.isInteger(x) || x < 1 || x > 2000))) erros.push(`${r}: carreirasMedidas deve ser uma lista de contagens inteiras.`);
    if (p.secaoCm !== undefined && (!ehObjeto(p.secaoCm) || typeof p.secaoCm.largura !== 'number' || typeof p.secaoCm.profundidade !== 'number' ||
      !(p.secaoCm.largura > 0) || !(p.secaoCm.profundidade > 0))) erros.push(`${r}: secaoCm deve ter largura e profundidade positivas.`);
    if (p.encaixes !== undefined && (!Array.isArray(p.encaixes) || p.encaixes.some((e) => !ehObjeto(e) ||
      !Array.isArray(e.origem) || e.origem.length !== 3 || !Array.isArray(e.eixo) || e.eixo.length !== 3 ||
      [...e.origem, ...e.eixo].some((x) => typeof x !== 'number' || !Number.isFinite(x))))) erros.push(`${r}: encaixes deve ter origem e eixo com 3 números cada.`);
    if (p.recorte !== undefined && (!ehObjeto(p.recorte) || !Array.isArray(p.recorte.pontos) || p.recorte.pontos.length < 6 ||
      p.recorte.pontos.some((x) => typeof x !== 'number' || !Number.isFinite(x)))) erros.push(`${r}: recorte.pontos deve ter ao menos 3 pontos (x, y).`);
    if (p.achatada === true && p.aberto === false) erros.push(`${r}: uma peça achatada termina aberta (as bordas são costuradas juntas).`);
    erros.push(...errosPosicao(p.posicao, r));
    if (p.faixas !== undefined) {
      if (!Array.isArray(p.faixas) || p.faixas.length > 8) erros.push(`${r}: faixas deve ser uma lista com até 8 trocas de cor.`);
      else {
        let anterior = -1;
        p.faixas.forEach((f: unknown, j: number) => {
          if (!ehObjeto(f) || typeof f.cor !== 'string' || f.cor.trim() === '' || !ehFracao(f.de)) {
            erros.push(`${r}: faixas[${j}] precisa de "cor" e de "de" entre 0 e 1.`);
            return;
          }
          if (f.de <= anterior) erros.push(`${r}: as faixas de cor devem estar em ordem crescente de "de".`);
          anterior = f.de;
        });
      }
    }
    if (p.conferencia !== undefined) {
      const c = p.conferencia;
      if (!ehObjeto(c) || !(ehForma(c.forma) || c.forma === 'livre') || !ehFracao(c.probForma) || !ehFracao(c.probAberta) || typeof c.concorda !== 'boolean' ||
        (c.quantidade !== undefined && !(Number.isInteger(c.quantidade) && (c.quantidade as number) >= 1 && (c.quantidade as number) <= 5)) ||
        (c.probQuantidade !== undefined && !ehFracao(c.probQuantidade))) {
        erros.push(`${r}: conferencia inválida.`);
      }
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
        if (k === 'perfil') {
          if (!perfilValido(v)) erros.push(`${r}: dimensoesCm.perfil deve ter de 3 a 10 diâmetros (cm, ≥ 0, algum maior que 0).`);
        } else if (!['diametro', 'altura', 'comprimento', 'largura'].includes(k)) erros.push(`${r}: dimensão desconhecida "${k}".`);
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

  if (dado.detalhes !== undefined) {
    if (!Array.isArray(dado.detalhes)) erros.push('detalhes deve ser uma lista.');
    else {
      const idsDetalhe = new Set<string>();
      dado.detalhes.forEach((d: unknown, i: number) => {
        const r = `detalhes[${i}]`;
        if (!ehObjeto(d)) {
          erros.push(`${r}: deve ser um objeto.`);
          return;
        }
        for (const k of Object.keys(d)) if (!CAMPOS_DETALHE.has(k)) erros.push(`${r}: campo desconhecido "${k}".`);
        if (typeof d.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.id)) erros.push(`${r}: id inválido.`);
        else if (idsDetalhe.has(d.id) || ids.has(d.id)) erros.push(`${r}: id "${d.id}" repetido.`);
        else idsDetalhe.add(d.id);
        if (typeof d.nome !== 'string' || d.nome.trim() === '') erros.push(`${r}: nome obrigatório.`);
        if (typeof d.cor !== 'string' || d.cor.trim() === '') erros.push(`${r}: cor obrigatória.`);
        if (!(MATERIAIS_DETALHE as readonly unknown[]).includes(d.material)) erros.push(`${r}: material deve ser um de ${MATERIAIS_DETALHE.join(', ')}.`);
        if (!Number.isInteger(d.quantidade) || (d.quantidade as number) < 1 || (d.quantidade as number) > 20) {
          erros.push(`${r}: quantidade deve ser inteiro entre 1 e 20.`);
        }
        if (!ehMedida(d.tamanhoCm)) erros.push(`${r}: tamanhoCm deve ser um número positivo.`);
        if (d.forma !== undefined && !(FORMAS_DETALHE as readonly unknown[]).includes(d.forma)) erros.push(`${r}: forma deve ser um de ${FORMAS_DETALHE.join(', ')}.`);
        if (d.larguraCm !== undefined && !ehMedida(d.larguraCm)) erros.push(`${r}: larguraCm deve ser um número positivo.`);
        if (d.rotacaoGraus !== undefined && !(typeof d.rotacaoGraus === 'number' && d.rotacaoGraus >= -180 && d.rotacaoGraus <= 360)) {
          erros.push(`${r}: rotacaoGraus deve estar entre −180 e 360.`);
        }
        if (d.camadas !== undefined) {
          if (!Array.isArray(d.camadas) || d.camadas.length > 3) erros.push(`${r}: camadas deve ser uma lista de até 3.`);
          else d.camadas.forEach((c: unknown, j: number) => {
            const ok = ehObjeto(c) && typeof c.cor === 'string' && c.cor.trim() !== '' && typeof c.tamanhoRel === 'number' && c.tamanhoRel > 0 && c.tamanhoRel <= 1 &&
              typeof c.dx === 'number' && Math.abs(c.dx) <= 0.5 && typeof c.dy === 'number' && Math.abs(c.dy) <= 0.5 &&
              Object.keys(c).every((k) => ['cor', 'tamanhoRel', 'dx', 'dy'].includes(k));
            if (!ok) erros.push(`${r}: camadas[${j}] precisa de cor, tamanhoRel (0–1), dx e dy (−0,5 a 0,5).`);
          });
        }
        erros.push(...errosPosicao(d.posicao, r));
        const alvo = ehObjeto(d.posicao) ? d.posicao.presaEm : null;
        if (typeof alvo !== 'string' || !ids.has(alvo)) erros.push(`${r}: um detalhe precisa estar preso numa parte (presaEm com o id da parte).`);
      });
    }
  }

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
