// Revisão visual (melhoria 2 do diagnóstico, 09/12/2026).
// O diagnóstico mostrou que o maior gargalo é a LEITURA: a visão erra e nada no sistema percebe, porque o código só
// confere a aritmética. Aqui o sistema "se olha": a interface fotografa a prévia 3D nas vistas de frente, lado e
// costas, e a IA compara essas imagens com as fotos do boneco. Cada diferença vem com correções concretas
// (campo e valor) sobre a análise. O código converte (mm → cm, % → fração), aplica cada correção numa cópia e só
// oferece as que mantêm a análise válida. Nada é trocado sozinho: a pessoa escolhe na tela quais aplicar.

import type { AnalisePartes, Detalhe, Parte } from '../tipos.ts';
import { DIRECOES, FORMAS, FORMAS_DETALHE, MATERIAIS_DETALHE } from '../tipos.ts';
import { validarAnalise } from '../schema-partes.ts';
import type { Imagem, ModeloIA, Uso } from './cliente.ts';
import { TEMPERATURA } from './cliente.ts';

/** Campos que a revisão pode corrigir, com o caminho na análise e a conversão do valor que a IA manda. */
const CAMPOS_PARTE = {
  quantidade: { caminho: 'quantidade', tipo: 'inteiro' },
  forma: { caminho: 'forma', tipo: 'texto' },
  cor: { caminho: 'cor', tipo: 'texto' },
  diametroMm: { caminho: 'dimensoesCm.diametro', tipo: 'mm' },
  alturaMm: { caminho: 'dimensoesCm.altura', tipo: 'mm' },
  comprimentoMm: { caminho: 'dimensoesCm.comprimento', tipo: 'mm' },
  larguraMm: { caminho: 'dimensoesCm.largura', tipo: 'mm' },
  perfilMm: { caminho: 'dimensoesCm.perfil', tipo: 'lista' },
  alturaPct: { caminho: 'posicao.alturaRel', tipo: 'pct' },
  anguloGraus: { caminho: 'posicao.anguloGraus', tipo: 'angulo' },
  direcao: { caminho: 'posicao.direcao', tipo: 'texto' },
  aberto: { caminho: 'aberto', tipo: 'simnao' },
  achatada: { caminho: 'achatada', tipo: 'simnao' },
} as const;

const CAMPOS_DETALHE = {
  quantidade: { caminho: 'quantidade', tipo: 'inteiro' },
  forma: { caminho: 'forma', tipo: 'texto' },
  cor: { caminho: 'cor', tipo: 'texto' },
  material: { caminho: 'material', tipo: 'texto' },
  tamanhoMm: { caminho: 'tamanhoCm', tipo: 'mm' },
  larguraMm: { caminho: 'larguraCm', tipo: 'mm' },
  rotacaoGraus: { caminho: 'rotacaoGraus', tipo: 'giro' },
  alturaPct: { caminho: 'posicao.alturaRel', tipo: 'pct' },
  anguloGraus: { caminho: 'posicao.anguloGraus', tipo: 'angulo' },
} as const;

type TipoValor = 'inteiro' | 'texto' | 'mm' | 'pct' | 'angulo' | 'giro' | 'simnao' | 'lista';
const CAMPOS_IA = [...new Set([...Object.keys(CAMPOS_PARTE), ...Object.keys(CAMPOS_DETALHE)])];

/** Uma correção já convertida para a análise: `caminho` como "posicao.alturaRel", valor em cm/fração. */
export interface Correcao {
  caminho: string;
  valor: string | number | boolean | number[];
  /** Como mostrar na tela ("altura na peça: 30% → 15%"). */
  descricao: string;
}

export interface Diferenca {
  alvo: string;
  categoria: 'parte' | 'detalhe';
  nome: string;
  problema: string;
  correcoes: Correcao[];
  /** Correções que a IA sugeriu mas o código recusou (valor fora do formato, análise inválida). */
  recusadas: string[];
}

export interface ResultadoRevisao {
  diferencas: Diferenca[];
  /** Observações que não viram correção (peça que falta, peça a mais). */
  outras: string[];
  uso: Uso;
}

export const VISTAS_REVISAO = ['frente', 'lado', 'costas'] as const;
export type VistaRevisao = (typeof VISTAS_REVISAO)[number];

/** Formato da resposta: só inteiros e texto, todos os campos sempre presentes (o Gemini erra menos assim). */
export const SCHEMA_REVISAO_IA = {
  type: 'object',
  required: ['diferencas', 'outras'],
  additionalProperties: false,
  properties: {
    diferencas: {
      type: 'array',
      maxItems: 8,
      items: {
        type: 'object',
        required: ['alvo', 'problema', 'correcoes'],
        additionalProperties: false,
        properties: {
          alvo: { type: 'string', description: 'id da parte ou do detalhe, exatamente como na análise.' },
          problema: { type: 'string', description: 'O que está diferente entre a foto e o 3D, em uma frase.' },
          correcoes: {
            type: 'array',
            maxItems: 4,
            items: {
              type: 'object',
              required: ['campo', 'texto', 'numero'],
              additionalProperties: false,
              properties: {
                campo: { type: 'string', enum: CAMPOS_IA },
                texto: { type: 'string', description: 'Valor de campos de texto (forma, cor, direcao, material, aberto/achatada: "sim" ou "nao"; perfilMm: diâmetros em mm separados por ";"); senão "".' },
                numero: { type: 'integer', description: 'Valor de campos numéricos (mm, %, graus, quantidade); senão 0.' },
              },
            },
          },
        },
      },
    },
    outras: {
      type: 'array', maxItems: 5, items: { type: 'string' },
      description: 'Diferenças que não são correção de campo: peça que falta no 3D, peça que sobra.',
    },
  },
} as const;

export const SISTEMA_REVISAO = [
  'Você revisa a leitura de um boneco que vai virar amigurumi (crochê).',
  'Recebe as fotos do boneco, imagens da prévia 3D feita a partir da leitura atual e a leitura em JSON.',
  'Compare foto e 3D elemento por elemento e aponte o que está DIFERENTE de verdade: quantidade de peças, forma, cor,',
  'tamanho relativo (diferença maior que 20%), onde a peça está presa e para onde aponta, formato e lugar dos detalhes',
  '(olhos, boca, sobrancelhas).',
  'Ignore: a textura do crochê, sombras e tons de cor, a base marrom do 3D, pequenas diferenças de proporção.',
  'O 3D é feito de formas simples; não aponte que a peça "não é exatamente igual", só o que um ajuste de campo resolve.',
  'Para cada diferença, dê as correções em campos da análise. Convenções:',
  '- alturaPct: 0 = base da peça onde está presa, 100 = topo. anguloGraus: 0 = frente, 90 = direita de quem olha,',
  '  180 = costas, 270 = esquerda de quem olha.',
  `- direcao (para onde aponta a ponta solta): ${DIRECOES.join(', ')}.`,
  `- forma de parte: ${FORMAS.join(', ')}. forma de detalhe: ${FORMAS_DETALHE.join(', ')}. material: ${MATERIAIS_DETALHE.join(', ')}.`,
  '- medidas em milímetros inteiros (campos terminados em Mm); rotacaoGraus de −180 a 180, anti-horário visto de frente.',
  '- forma "perfil" = silhueta medida: se a parte na foto é um ovo em pé, gota, pera ou sino e o 3D está errado por isso,',
  '  corrija forma = "perfil" E perfilMm = 5 a 8 diâmetros em mm de baixo para cima (0 na ponta onde fecha), mais alturaMm.',
  'Use os ids exatamente como na análise. No máximo 8 diferenças, as mais importantes primeiro. Se 3D e foto batem, diferencas = [].',
].join('\n');

const ehObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function lerCaminho(obj: unknown, caminho: string): unknown {
  return caminho.split('.').reduce<unknown>((o, k) => (ehObj(o) ? o[k] : undefined), obj);
}

/** Aplica uma correção num objeto (muta). Cria o objeto intermediário se faltar. */
export function escreverCaminho(obj: Record<string, unknown>, caminho: string, valor: unknown): void {
  const chaves = caminho.split('.');
  let o = obj;
  for (const k of chaves.slice(0, -1)) {
    if (!ehObj(o[k])) o[k] = {};
    o = o[k] as Record<string, unknown>;
  }
  o[chaves.at(-1)!] = valor;
}

function converterValor(tipo: TipoValor, texto: string, numero: number): string | number | boolean | number[] | undefined {
  const t = texto.trim().toLowerCase();
  switch (tipo) {
    case 'lista': {
      // Silhueta do perfil: diâmetros em mm no texto, separados por ";" → cm.
      const xs = t.split(/[;,\s]+/).filter(Boolean).map(Number);
      return xs.length >= 3 && xs.every((x) => Number.isFinite(x) && x >= 0) ? xs.map((x) => Math.round(x) / 10) : undefined;
    }
    case 'texto': return t || undefined;
    case 'simnao': return t === 'sim' ? true : t === 'nao' || t === 'não' ? false : undefined;
    case 'inteiro': return Number.isInteger(numero) && numero >= 1 && numero <= 20 ? numero : undefined;
    case 'mm': return numero >= 1 ? Math.round(numero) / 10 : undefined;
    case 'pct': return numero >= 0 && numero <= 100 ? Math.round(numero) / 100 : undefined;
    case 'angulo': return ((Math.round(numero) % 360) + 360) % 360;
    case 'giro': { const g = ((Math.round(numero) % 360) + 540) % 360 - 180; return g; }
  }
}

const mostrar = (v: unknown, tipo: TipoValor): string => {
  if (v === undefined) return '—';
  if (Array.isArray(v)) return `${v.map((x) => String(x).replace('.', ',')).join(' / ')} cm`;
  if (tipo === 'mm') return `${String(v).replace('.', ',')} cm`;
  if (tipo === 'pct') return `${Math.round((v as number) * 100)}%`;
  if (tipo === 'angulo' || tipo === 'giro') return `${v}°`;
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  return String(v);
};

const NOME_CAMPO: Record<string, string> = {
  quantidade: 'quantidade', forma: 'forma', cor: 'cor', material: 'material', diametroMm: 'diâmetro', alturaMm: 'altura',
  comprimentoMm: 'comprimento', larguraMm: 'largura', tamanhoMm: 'tamanho', alturaPct: 'altura na peça',
  anguloGraus: 'ângulo', direcao: 'direção', perfilMm: 'silhueta (diâmetros de baixo para cima)', aberto: 'termina aberta', achatada: 'achatada', rotacaoGraus: 'rotação',
};

/**
 * Converte a resposta da IA em diferenças com correções aplicáveis. Cada correção é testada sozinha numa cópia da
 * análise; se a análise ficar inválida (ex.: forma "oval" sem as três medidas), ela vai para `recusadas`.
 */
export function converterRevisao(valor: unknown, analise: AnalisePartes): Omit<ResultadoRevisao, 'uso'> {
  const diferencas: Diferenca[] = [];
  const outras = ehObj(valor) && Array.isArray(valor.outras) ? valor.outras.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [];
  const lista = ehObj(valor) && Array.isArray(valor.diferencas) ? valor.diferencas : [];
  for (const d of lista) {
    if (!ehObj(d) || typeof d.alvo !== 'string') continue;
    const iParte = analise.partes.findIndex((p) => p.id === d.alvo);
    const iDet = (analise.detalhes ?? []).findIndex((x) => x.id === d.alvo);
    if (iParte < 0 && iDet < 0) {
      if (typeof d.problema === 'string') outras.push(`${d.alvo}: ${d.problema}`);
      continue;
    }
    const categoria = iParte >= 0 ? 'parte' : 'detalhe';
    const alvo: Parte | Detalhe = iParte >= 0 ? analise.partes[iParte]! : analise.detalhes![iDet]!;
    const campos: Record<string, { caminho: string; tipo: TipoValor }> = categoria === 'parte' ? CAMPOS_PARTE : CAMPOS_DETALHE;
    const correcoes: Correcao[] = [];
    const recusadas: string[] = [];
    const candidatas: (Correcao & { nome: string; tipo: TipoValor })[] = [];
    for (const c of Array.isArray(d.correcoes) ? d.correcoes : []) {
      if (!ehObj(c) || typeof c.campo !== 'string') continue;
      const def = campos[c.campo];
      const nome = NOME_CAMPO[c.campo] ?? c.campo;
      if (!def) { recusadas.push(`${nome}: não se aplica a ${categoria === 'parte' ? 'uma parte' : 'um detalhe'}.`); continue; }
      // Forma de parte: só entre as primitivas (parte livre muda de formaMaisProxima, não de tipo).
      const caminho = def.caminho === 'forma' && iParte >= 0 && analise.partes[iParte]!.tipo === 'livre' ? 'formaMaisProxima' : def.caminho;
      const v = converterValor(def.tipo, typeof c.texto === 'string' ? c.texto : '', typeof c.numero === 'number' ? c.numero : NaN);
      if (v === undefined) { recusadas.push(`${nome}: valor inválido.`); continue; }
      const antes = lerCaminho(alvo, caminho);
      if (JSON.stringify(antes) === JSON.stringify(v)) continue;
      candidatas.push({ caminho, valor: v, descricao: `${nome}: ${mostrar(antes, def.tipo)} → ${mostrar(v, def.tipo)}`, nome, tipo: def.tipo });
    }
    // Aplica numa cópia e valida. Primeiro todas juntas (forma "perfil" só vale junto com a silhueta);
    // se o conjunto falhar, testa uma a uma e recusa só as que quebram a análise.
    const testar = (lista: typeof candidatas): ReturnType<typeof validarAnalise> => {
      const copia = structuredClone(analise);
      const alvoCopia = (categoria === 'parte' ? copia.partes[iParte] : copia.detalhes![iDet]) as unknown as Record<string, unknown>;
      for (const c of lista) escreverCaminho(alvoCopia, c.caminho, c.valor);
      return validarAnalise(copia);
    };
    const tirar = ({ nome: _n, tipo: _t, ...c }: (typeof candidatas)[number]): Correcao => c;
    if (candidatas.length && testar(candidatas).ok) correcoes.push(...candidatas.map(tirar));
    else {
      for (const c of candidatas) {
        const ok = testar([c]);
        if (ok.ok) correcoes.push(tirar(c));
        else recusadas.push(`${c.nome} = ${mostrar(c.valor, c.tipo)}: ${ok.erros[0]}`);
      }
    }
    diferencas.push({
      alvo: d.alvo, categoria, nome: alvo.nome,
      problema: typeof d.problema === 'string' ? d.problema : '', correcoes, recusadas,
    });
  }
  return { diferencas, outras };
}

/** Leitura compacta da análise para o prompt (sem conferência nem confiança, que só distraem). */
function analiseParaPrompt(a: AnalisePartes): string {
  const partes = a.partes.map((p) => {
    const { conferencia: _c, confianca: _k, ...resto } = p;
    return resto;
  });
  return JSON.stringify({ alturaTotalCm: a.alturaTotalCm, partes, detalhes: a.detalhes ?? [] });
}

export async function revisarPrevia(
  ia: ModeloIA,
  entrada: { fotos: Imagem[]; vistas: { vista: VistaRevisao; imagem: Imagem }[]; analise: AnalisePartes },
): Promise<ResultadoRevisao> {
  const { fotos, vistas, analise } = entrada;
  const texto = [
    `As ${fotos.length} primeira(s) imagem(ns) são fotos do boneco.`,
    `As ${vistas.length} seguintes são a prévia 3D feita a partir da leitura atual, nesta ordem: ` +
      `${vistas.map((v) => (v.vista === 'lado' ? 'lado (visto da direita de quem olha de frente)' : v.vista)).join(', ')}.`,
    'Leitura atual (JSON):',
    analiseParaPrompt(analise),
  ].join('\n');
  const r = await ia.gerarJSON({
    etapa: 'revisão visual',
    sistema: SISTEMA_REVISAO,
    texto,
    imagens: [...fotos, ...vistas.map((v) => v.imagem)],
    schema: SCHEMA_REVISAO_IA as unknown as Record<string, unknown>,
    temperatura: TEMPERATURA.revisao,
  });
  return { ...converterRevisao(r.valor, analise), uso: r.uso };
}
