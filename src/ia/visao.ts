// Etapa 1: fotos → JSON de partes (formato interno: SCHEMA_ANALISE, medidas em cm).
// A IA decompõe o boneco em partes; o código converte, valida (validarAnalise) e, se houver erro,
// devolve a lista de erros para a IA corrigir (até 3 tentativas).
//
// A IA responde num formato próprio, SÓ COM NÚMEROS INTEIROS (medidas em mm, confiança em %):
// com decimais, as saídas estruturadas às vezes degeneram (ex.: 5.4375e-100 ou milhares de zeros
// até estourar o limite de tokens), como visto no Gemini em 08/12/2026. O código converte para cm.

import { validarAnalise } from '../schema-partes.ts';
import type { AnalisePartes } from '../tipos.ts';
import { DIRECOES, FORMAS, FORMAS_DETALHE, MATERIAIS_DETALHE } from '../tipos.ts';
import { ErroIA, TEMPERATURA, somarUso, usoZero } from './cliente.ts';
import type { Imagem, ModeloIA, Uso } from './cliente.ts';
import { conferirAnalise } from './conferencia.ts';

export const MAX_TENTATIVAS_VISAO = 3;
export const MAX_FOTOS = 5;

export const SISTEMA_VISAO = `Você projeta amigurumis (bonecos de crochê em ponto baixo, trabalhados em espiral).
Recebe fotos de um boneco e o decompõe em partes que serão crochetadas separadamente e costuradas.

Para cada parte:
- tipo "primitiva" quando a parte é bem descrita por uma forma básica:
  esfera, cilindro, cone, oval ou perfil. Cada forma exige TODAS estas medidas em dimensoesMm:
    esfera   → diametro
    cilindro → diametro e altura
    cone     → diametro (da base) e altura
    oval     → comprimento, largura e altura (as TRÊS; comprimento ≥ largura; altura é a espessura de baixo a cima)
    perfil   → altura e perfil (a silhueta: diâmetros de baixo para cima)
  Use "perfil" para peças redondas em volta cuja largura muda ao longo da altura de um jeito que bola, tubo, cone e
  oval não descrevem: ovo em pé, gota, pera, sino, barril, corpo mais largo embaixo. Prefira "perfil" para a peça
  principal (corpo, cabeça) sempre que ela não for claramente uma bola ou um tubo reto.
  perfil = de 5 a 8 diâmetros em mm, medidos na silhueta da foto em alturas igualmente espaçadas, da base (primeiro)
  ao topo (último). Use 0 na ponta onde a peça fecha arredondada (topo de uma gota → último 0); um primeiro valor
  maior que 0 é um fundo plano desse diâmetro. Ex.: corpo em pera de 70 mm, fundo plano →
  {"altura": 70, "perfil": [40, 60, 64, 56, 40, 15, 0]}.
- tipo "livre" quando nenhuma forma básica serve (orelha achatada, focinho em feijão, rabo curvo, asa, pata com dedos).
  Escreva em "descricao" o formato com detalhes úteis para crochetar e escolha "formaMaisProxima"
  (com as medidas que essa forma exige), usada se a receita da parte livre falhar.
- dimensoesMm: medidas em MILÍMETROS, números inteiros (ex.: 38), proporcionais à altura total pedida
  (meça pela foto, comparando com a altura do boneco). Preencha sempre as quatro (diametro, altura, comprimento,
  largura) e use 0 nas que a forma não usa; perfil = [] quando a forma não é "perfil".
  Ex.: oval → {"diametro": 0, "altura": 45, "comprimento": 70, "largura": 55, "perfil": []}.
- quantidade: partes repetidas (2 orelhas, 4 patas) viram UMA parte com quantidade > 1.
- presaEm: id da parte onde esta é costurada ("" só para a peça principal, normalmente o corpo ou a cabeça);
  local: onde costurar, em português, usando palavras como "topo", "base", "laterais", "frente", "esquerda", "direita".
- alturaPct e anguloGraus: a posição em números na parte de destino (presaEm).
    alturaPct: 0 = base da parte de destino, 50 = meio, 100 = topo.
    anguloGraus: visto de cima, 0 = frente, 90 = à direita de quem olha a foto, 180 = costas, 270 = à esquerda de quem olha.
    Peças em par (quantidade 2): dê o ângulo da que fica à direita de quem olha; a outra é espelhada.
    Ex.: olhos no rosto, um pouco acima do meio → alturaPct 60, anguloGraus 25. Orelhas no topo → alturaPct 95, anguloGraus 60.
    Para a peça principal use 0 e 0.
- direcao: para onde a ponta solta da peça aponta, olhando as fotos: "baixo" (pende: perna, rabo caído, braço solto),
  "cima" (orelha em pé, topete, rabo levantado), "fora" (para o lado, na horizontal: braço aberto),
  "frente" (focinho, bico), "tras" (rabo esticado para trás), "superficie" (sai reta da superfície; use na dúvida).
  Peça principal → "superficie".
- achatada: true para peças finas, sem enchimento, feitas em volta e achatadas, com as duas camadas da borda
  costuradas juntas (orelha achatada, asa, aba, nadadeira, pena). Nesse caso as medidas são da peça achatada como
  aparece na foto: a largura de lado a lado vai no diâmetro (ou no comprimento, se a forma for oval; ou nos diâmetros
  do perfil) e a altura é da borda costurada até a ponta.
  Aplique plano (barriga, mancha, máscara costurada por cima) NÃO é achatada: é uma peça aberta e rasa, com
  altura pequena (a espessura do aplique, 3 a 8 mm) e final "aberto".
- faixas: trocas de cor ao longo da peça, DE BAIXO PARA CIMA como na foto (0 = ponto mais baixo da peça,
  100 = mais alto). dePct = altura onde a cor começa. Ex.: cabeça com a metade de baixo bege e a de cima marrom →
  [{"cor": "bege", "dePct": 0}, {"cor": "marrom", "dePct": 50}]; corpo com short verde embaixo e o resto rosa →
  [{"cor": "verde", "dePct": 0}, {"cor": "rosa", "dePct": 30}]. Peça de uma cor só → [].
- final: "aberto" para partes costuradas pela abertura (braços, pernas, orelhas, focinho), "fechado" para peças
  fechadas e cheias, "padrao" para usar o padrão da forma (esfera e oval fechados, cilindro e cone abertos).
- cor: nome simples em português ("marrom", "bege", "rosa claro").
- confiancaPct: de 0 a 100, quão segura é a leitura desta parte (partes escondidas ou ambíguas ficam abaixo de 60).
- id em minúsculas, com hífen (ex.: "orelha", "pata-traseira").

Detalhes que NÃO são crochetados como peça vão em "detalhes", não em "partes":
- material "olho-de-seguranca" (olhos e focinhos de plástico), "bordado" (boca, sobrancelha, bochecha bordada),
  "feltro" (recortes colados ou costurados), "botao".
- forma, como aparece de frente: "circulo" (olho, botão, bolinha), "oval" (mancha, bochecha, olho alongado),
  "arco" (boca sorrindo, cílio curvo; rotacaoGraus 180 = boca triste), "linha" (traço reto: boca reta, dente, listra,
  sobrancelha reta), "v" (dois traços unidos no meio, mais baixo no centro: sobrancelha zangada).
- tamanhoMm: a medida MAIOR (diâmetro do círculo; comprimento do oval, da linha, do arco ou do V, de ponta a ponta).
  larguraMm: a medida menor (largura do oval ou espessura do traço; no círculo, igual ao tamanho).
- rotacaoGraus: giro do desenho visto de frente, anti-horário (0 = deitado na horizontal). Em par, dê o da direita de
  quem olha; o outro é espelhado. Ex.: sobrancelha inclinada subindo para fora → 15.
- cor: a cor de FUNDO, uma só. Se o detalhe tem mais de uma cor (olho preto com brilho branco, olho branco com pupila
  preta pintada), use "camadas": cada camada é um círculo por cima, com cor, tamanhoPct (diâmetro em % do tamanho do
  detalhe), dxPct e dyPct (deslocamento do centro em % do tamanho: dx para a direita de quem olha, dy para cima,
  de −50 a 50). Ex.: olho preto com brilho → cor "preto", camadas [{"cor": "branco", "tamanhoPct": 25, "dxPct": -15, "dyPct": 20}].
  Pupila que é um detalhe à parte (outro feltro, outro olho de segurança) é outro detalhe, não camada.
- presaEm: id da parte onde vai (nunca ""); local, alturaPct e anguloGraus como nas partes.
Olho grande feito de crochê (bolinha costurada) é parte; olho de plástico ou bordado é detalhe.
Prefira poucas partes bem escolhidas a muitas partes pequenas.`;

// ---------------------------------------------------------------------------
// Formato da resposta da IA (só inteiros e textos)
// ---------------------------------------------------------------------------

const mm = (descricao: string) => ({ type: 'integer', description: descricao }) as const;

export const SCHEMA_VISAO_IA = {
  type: 'object',
  additionalProperties: false,
  required: ['partes', 'detalhes'],
  properties: {
    partes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id', 'nome', 'tipo', 'forma', 'descricao', 'cor', 'quantidade', 'final', 'dimensoesMm', 'presaEm', 'local',
          'alturaPct', 'anguloGraus', 'direcao', 'achatada', 'faixas', 'confiancaPct',
        ],
        properties: {
          id: { type: 'string', description: 'Minúsculas com hífen, ex.: "orelha".' },
          nome: { type: 'string', description: 'Nome em português.' },
          tipo: { enum: ['primitiva', 'livre'] },
          forma: { enum: FORMAS, description: 'A forma (primitiva) ou a forma mais próxima (livre).' },
          descricao: { type: 'string', description: 'Formato da parte livre; "" para primitivas.' },
          cor: { type: 'string' },
          quantidade: { type: 'integer' },
          final: { enum: ['aberto', 'fechado', 'padrao'] },
          dimensoesMm: {
            type: 'object',
            additionalProperties: false,
            // As quatro são obrigatórias (0 = não se aplica): com campos opcionais o modelo esquecia a altura do oval.
            required: ['diametro', 'altura', 'comprimento', 'largura', 'perfil'],
            description:
              'Em mm, inteiros; 0 nas medidas que a forma não usa. esfera → diametro; cilindro e cone → diametro e altura; ' +
              'oval → comprimento, largura e altura; perfil → altura e perfil.',
            properties: {
              diametro: mm('Esfera, cilindro e cone (no cone, diâmetro da base).'),
              altura: mm('Obrigatória para cilindro, cone e oval.'),
              comprimento: mm('Só no oval (maior medida horizontal).'),
              largura: mm('Só no oval (≤ comprimento).'),
              perfil: {
                type: 'array', items: { type: 'integer' },
                description: 'Só no perfil: 5 a 8 diâmetros em mm, de baixo para cima, em alturas igualmente espaçadas; [] nas outras formas.',
              },
            },
          },
          presaEm: { type: 'string', description: 'id da parte onde é costurada; "" para a peça principal.' },
          local: { type: 'string' },
          alturaPct: { type: 'integer', description: 'Altura na parte de destino: 0 = base, 100 = topo.' },
          anguloGraus: { type: 'integer', description: '0 = frente, 90 = direita de quem olha, 180 = costas, 270 = esquerda de quem olha.' },
          direcao: { enum: DIRECOES, description: 'Para onde a ponta solta aponta; "superficie" na dúvida e na peça principal.' },
          achatada: { type: 'boolean', description: 'Peça fina, sem enchimento (orelha achatada, asa, aba).' },
          faixas: {
            type: 'array',
            description: 'Trocas de cor do começo ao fim da peça; [] para uma cor só.',
            items: {
              type: 'object', additionalProperties: false, required: ['cor', 'dePct'],
              properties: { cor: { type: 'string' }, dePct: { type: 'integer', description: '0 a 100.' } },
            },
          },
          confiancaPct: { type: 'integer', description: '0 a 100.' },
        },
      },
    },
    detalhes: {
      type: 'array',
      description: 'Olhos de segurança, bordados, feltro e botões (não são crochetados).',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id', 'nome', 'material', 'forma', 'cor', 'camadas', 'quantidade', 'tamanhoMm', 'larguraMm', 'rotacaoGraus',
          'presaEm', 'local', 'alturaPct', 'anguloGraus',
        ],
        properties: {
          id: { type: 'string' },
          nome: { type: 'string' },
          material: { enum: MATERIAIS_DETALHE },
          forma: { enum: FORMAS_DETALHE, description: 'Como aparece de frente.' },
          cor: { type: 'string', description: 'Cor de fundo (uma só).' },
          camadas: {
            type: 'array',
            description: 'Círculos pintados por cima (brilho, pupila pintada); [] se tem uma cor só.',
            items: {
              type: 'object', additionalProperties: false, required: ['cor', 'tamanhoPct', 'dxPct', 'dyPct'],
              properties: {
                cor: { type: 'string' },
                tamanhoPct: { type: 'integer', description: 'Diâmetro em % do tamanho do detalhe.' },
                dxPct: { type: 'integer', description: '−50 a 50, para a direita de quem olha.' },
                dyPct: { type: 'integer', description: '−50 a 50, para cima.' },
              },
            },
          },
          quantidade: { type: 'integer' },
          tamanhoMm: mm('Medida maior: diâmetro do círculo ou comprimento do oval, linha, arco ou V.'),
          larguraMm: mm('Medida menor: largura do oval ou espessura do traço.'),
          rotacaoGraus: { type: 'integer', description: 'Giro visto de frente, anti-horário; 0 = horizontal.' },
          presaEm: { type: 'string', description: 'id da parte onde o detalhe vai.' },
          local: { type: 'string' },
          alturaPct: { type: 'integer' },
          anguloGraus: { type: 'integer' },
        },
      },
    },
  },
} as const;

const ehObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const umaCasa = (x: number): number => Math.round(x * 10) / 10;
const pct = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(100, Math.max(0, v))) / 100 : undefined;
const graus = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(((v % 360) + 360) % 360) : undefined;

/** presaEm + local + posição em números (a peça principal não tem posição numérica). */
function posicaoDe(presaEm: unknown, local: unknown, alturaPct: unknown, anguloGraus: unknown, direcao?: unknown): Record<string, unknown> {
  const destino = typeof presaEm === 'string' && presaEm.trim() ? presaEm.trim() : null;
  const alturaRel = destino ? pct(alturaPct) : undefined;
  const angulo = destino ? graus(anguloGraus) : undefined;
  // "superficie" é o comportamento padrão: não precisa ser guardado.
  const dir = destino && typeof direcao === 'string' && direcao !== 'superficie' ? direcao : undefined;
  return {
    presaEm: destino,
    local: typeof local === 'string' ? local : '',
    ...(alturaRel !== undefined ? { alturaRel } : {}),
    ...(angulo !== undefined ? { anguloGraus: angulo } : {}),
    ...(dir !== undefined ? { direcao: dir } : {}),
  };
}

const limitar = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/** Camadas em % → frações; descarta as que não têm cor ou tamanho. */
function camadasDe(v: unknown): { cor: string; tamanhoRel: number; dx: number; dy: number }[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const lista = v
    .filter((c): c is Record<string, unknown> => ehObj(c) && typeof c.cor === 'string' && c.cor.trim() !== '' && typeof c.tamanhoPct === 'number' && c.tamanhoPct > 0)
    .slice(0, 3)
    .map((c) => ({
      cor: (c.cor as string).trim(),
      tamanhoRel: limitar(Math.round(c.tamanhoPct as number) / 100, 0.01, 1),
      dx: limitar(Math.round(Number(c.dxPct) || 0) / 100, -0.5, 0.5),
      dy: limitar(Math.round(Number(c.dyPct) || 0) / 100, -0.5, 0.5),
    }));
  return lista.length ? lista : undefined;
}

/** Faixas em % → frações em ordem, sem repetições; uma faixa só da cor da parte não é troca nenhuma. */
function faixasDe(v: unknown, corDaParte: unknown): { cor: string; de: number }[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const lista = v
    .filter((f): f is { cor: string; dePct: number } => ehObj(f) && typeof f.cor === 'string' && f.cor.trim() !== '' && typeof f.dePct === 'number')
    .map((f) => ({ cor: f.cor.trim(), de: pct(f.dePct)! }))
    .sort((a, b) => a.de - b.de)
    .filter((f, i, a) => i === 0 || (f.de > a[i - 1]!.de && f.cor !== a[i - 1]!.cor));
  if (lista.length === 0 || (lista.length === 1 && lista[0]!.cor === corDaParte)) return undefined;
  return lista;
}

/**
 * Resposta da IA → formato interno (cm, confiança 0–1). Só converte o que reconhece; o que vier
 * estranho passa adiante para o validarAnalise reclamar com a mensagem certa.
 */
export function converterRespostaVisao(valor: unknown, alturaTotalCm: number): unknown {
  if (!ehObj(valor) || !Array.isArray(valor.partes)) return valor;
  return {
    versao: 1,
    alturaTotalCm,
    partes: valor.partes.map((p: unknown) => {
      if (!ehObj(p)) return p;
      const { tipo, forma, descricao, final, dimensoesMm, presaEm, local, confiancaPct, alturaPct, anguloGraus, direcao, achatada, faixas, ...resto } = p;
      const dimensoesCm = ehObj(dimensoesMm)
        ? Object.fromEntries(
            Object.entries(dimensoesMm)
              // 0 (ou [] no perfil) = a forma não usa esta medida; o perfil só vale na forma "perfil".
              .filter(([k, v]) => v !== 0 && !(Array.isArray(v) && (v.length === 0 || forma !== 'perfil')) && !(k === 'perfil' && forma !== 'perfil'))
              .map(([k, v]) => [k, typeof v === 'number' ? umaCasa(v / 10) : Array.isArray(v) ? v.map((x) => (typeof x === 'number' ? umaCasa(x / 10) : x)) : v]),
          )
        : dimensoesMm;
      // "Achatada" rasa demais é aplique (barriga, mancha): peça aberta e plana, não tubo achatado.
      const larguraMax = ehObj(dimensoesCm)
        ? Math.max(0, ...Object.entries(dimensoesCm).filter(([k]) => k !== 'altura').flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((v): v is number => typeof v === 'number'))
        : 0;
      const altura = ehObj(dimensoesCm) && typeof dimensoesCm.altura === 'number' ? dimensoesCm.altura : undefined;
      const aplique = achatada === true && altura !== undefined && larguraMax > 0 && altura < larguraMax * 0.25;
      return {
        ...resto,
        tipo,
        ...(tipo === 'livre' ? { formaMaisProxima: forma, descricao } : { forma }),
        // Peça achatada termina sempre aberta: as duas camadas da borda são costuradas juntas.
        ...(aplique ? { aberto: true } : achatada === true ? { achatada: true, aberto: true } : final === 'aberto' ? { aberto: true } : final === 'fechado' ? { aberto: false } : {}),
        ...(faixasDe(faixas, resto.cor) ? { faixas: faixasDe(faixas, resto.cor) } : {}),
        dimensoesCm,
        posicao: posicaoDe(presaEm, local, alturaPct, anguloGraus, direcao),
        confianca: typeof confiancaPct === 'number' ? Math.min(1, Math.max(0, confiancaPct / 100)) : confiancaPct,
      };
    }),
    ...(Array.isArray(valor.detalhes) && valor.detalhes.length
      ? {
          // Detalhe com o mesmo id de uma parte é a mesma coisa listada duas vezes (o modelo local pôs os olhos do
          // Pou nas partes e nos detalhes, e insistiu nas 3 tentativas): fica a parte.
          detalhes: valor.detalhes.filter((d: unknown) => !(ehObj(d) && (valor.partes as unknown[]).some((p) => ehObj(p) && p.id === d.id))).map((d: unknown) => {
            if (!ehObj(d)) return d;
            const { tamanhoMm, larguraMm, rotacaoGraus, camadas, presaEm, local, alturaPct, anguloGraus, ...resto } = d;
            const tamanhoCm = typeof tamanhoMm === 'number' ? umaCasa(tamanhoMm / 10) : tamanhoMm;
            // Círculo: a largura é o próprio diâmetro (não guarda). Rotação 0 é o padrão.
            const larguraCm = typeof larguraMm === 'number' && larguraMm > 0 && resto.forma !== 'circulo' ? Math.max(0.1, umaCasa(larguraMm / 10)) : undefined;
            const rot = typeof rotacaoGraus === 'number' && Number.isFinite(rotacaoGraus) ? Math.round(((rotacaoGraus + 180) % 360 + 360) % 360 - 180) : 0;
            const cams = camadasDe(camadas);
            return {
              ...resto,
              tamanhoCm,
              ...(larguraCm !== undefined ? { larguraCm } : {}),
              ...(rot !== 0 ? { rotacaoGraus: rot } : {}),
              ...(cams ? { camadas: cams } : {}),
              posicao: posicaoDe(presaEm, local, alturaPct, anguloGraus),
            };
          }),
        }
      : {}),
  };
}

/** As mensagens do validador falam do formato interno; traduz para o formato que a IA escreve. */
const paraFormatoIA = (erro: string): string =>
  erro
    .replace(/dimensoesCm\.(\w+) deve ser um número positivo/, 'dimensoesMm.$1 deve ser um inteiro positivo (mm)')
    .replace(/dimensoesCm/g, 'dimensoesMm')
    .replace(/formaMaisProxima/g, 'forma')
    .replace(/confianca deve estar entre 0 e 1/, 'confiancaPct deve estar entre 0 e 100')
    .replace(/tamanhoCm deve ser um número positivo/, 'tamanhoMm deve ser um inteiro positivo (mm)')
    .replace(/larguraCm deve ser um número positivo/, 'larguraMm deve ser um inteiro positivo (mm)')
    .replace(/tamanhoRel \(0–1\), dx e dy \(−0,5 a 0,5\)/, 'tamanhoPct (1–100), dxPct e dyPct (−50 a 50)')
    .replace(/posicao\.alturaRel deve estar entre 0 \(base\) e 1 \(topo\)/, 'alturaPct deve estar entre 0 e 100')
    .replace(/"de" entre 0 e 1/, '"dePct" entre 0 e 100')
    .replace(/posicao\.anguloGraus/g, 'anguloGraus')
    .replace(/presaEm = null/g, 'presaEm = ""');

// ---------------------------------------------------------------------------
// Loop
// ---------------------------------------------------------------------------

export interface ResultadoVisao {
  analise: AnalisePartes;
  tentativas: number;
  /** Erros de cada tentativa que falhou (para a tela de ajuste e para o relatório). */
  errosPorTentativa: string[][];
  uso: Uso;
  /** Conferência com o modelo de decisão (quando o provedor tem um). */
  conferencia?: { feita: true; discordancias: string[] } | { feita: false; motivo: string };
  /** Resposta da IA como veio (mm, %, graus), antes da conversão: o diagnóstico compara as duas. */
  bruta?: unknown;
}

export interface EntradaVisao {
  /** 1 a 5 fotos do MESMO boneco (frente, lado, costas, detalhes). */
  imagens: Imagem[];
  alturaTotalCm: number;
  /** Observação do usuário (ex.: "o chapéu é removível"). */
  observacao?: string;
  /** Conferir as partes com o modelo de decisão, se houver (padrão: sim). */
  conferir?: boolean;
}

export async function analisarFoto(ia: ModeloIA, e: EntradaVisao): Promise<ResultadoVisao> {
  if (e.imagens.length < 1 || e.imagens.length > MAX_FOTOS) throw new Error(`Envie de 1 a ${MAX_FOTOS} fotos do boneco.`);
  const varias = e.imagens.length > 1;
  let uso = usoZero();
  const errosPorTentativa: string[][] = [];
  let anterior: unknown;

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS_VISAO; tentativa++) {
    const partesTexto = [
      `Altura total desejada do amigurumi pronto: ${e.alturaTotalCm} cm (${Math.round(e.alturaTotalCm * 10)} mm).`,
      varias
        ? `As ${e.imagens.length} fotos mostram o MESMO boneco de ângulos diferentes. Combine as vistas numa análise só: ` +
          'não repita partes vistas em mais de uma foto, use as vistas laterais para medir profundidade (quanto o focinho, ' +
          'a barriga ou os pés saem para a frente) e as de costas para partes que não aparecem na frente (rabo, asas, laços). ' +
          'Dê confiança maior a partes confirmadas em mais de uma foto.'
        : '',
      e.observacao ? `Observação de quem enviou ${varias ? 'as fotos' : 'a foto'}: ${e.observacao}` : '',
    ];
    if (anterior !== undefined) {
      partesTexto.push(
        'Sua resposta anterior foi:',
        JSON.stringify(anterior),
        'Ela tem estes problemas; corrija todos e responda com a análise completa:',
        ...(errosPorTentativa.at(-1) ?? []).map((x) => `- ${paraFormatoIA(x)}`),
      );
    }
    let r: Awaited<ReturnType<ModeloIA['gerarJSON']>>;
    try {
      r = await ia.gerarJSON({
        etapa: 'visão',
        sistema: SISTEMA_VISAO,
        texto: partesTexto.filter(Boolean).join('\n'),
        imagens: e.imagens,
        schema: SCHEMA_VISAO_IA,
        temperatura: TEMPERATURA.visao,
      });
    } catch (erro) {
      // Resposta cortada, recusa ou JSON inválido costumam ser esporádicos: conta como tentativa e pede de novo.
      // Outros erros (rede, chave, limite) sobem direto.
      if (!(erro instanceof ErroIA)) throw Object.assign(erro as Error, { errosPorTentativa, uso });
      errosPorTentativa.push([erro.message]);
      continue;
    }
    uso = somarUso(uso, r.uso);
    const v = validarAnalise(converterRespostaVisao(r.valor, e.alturaTotalCm));
    if (v.ok) {
      const resultado: ResultadoVisao = { analise: v.valor, tentativas: tentativa, errosPorTentativa, uso, bruta: r.valor };
      if (e.conferir === false || !ia.decidir) return resultado;
      try {
        const c = await conferirAnalise(ia, v.valor, e.imagens);
        return { ...resultado, analise: c.analise, uso: somarUso(uso, c.uso), conferencia: { feita: true, discordancias: c.discordancias } };
      } catch (erro) {
        // A conferência é um extra: se o modelo de decisão falhar (cota, indisponível), segue com a leitura da visão.
        return { ...resultado, conferencia: { feita: false, motivo: erro instanceof Error ? erro.message : String(erro) } };
      }
    }
    errosPorTentativa.push(v.erros);
    anterior = r.valor;
  }
  throw Object.assign(new Error(`A análise da foto falhou em ${MAX_TENTATIVAS_VISAO} tentativas:\n- ${errosPorTentativa.at(-1)?.join('\n- ')}`), {
    errosPorTentativa,
    uso,
  });
}
