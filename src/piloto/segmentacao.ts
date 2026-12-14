// Piloto: a IA separa o boneco em partes em cada foto (contornos), sem dar nenhuma medida.
// Recebe a lista de partes da análise atual (ids estáveis, para os detalhes continuarem valendo) e pode corrigir a
// contagem e o tipo de construção. Coordenadas inteiras de 0 a 1000 (x para a direita, y para baixo), como as
// caixas do Gemini; com decimais o modelo degenerava (veja a visão).

import type { AnalisePartes } from '../tipos.ts';
import type { Imagem, ModeloIA, Uso } from '../ia/cliente.ts';
import { ErroIA, TEMPERATURA, somarUso, usoZero } from '../ia/cliente.ts';
import type { Mascara, Ponto } from './mascara.ts';

export const VISTAS_FOTO = ['frente', 'lado-direito', 'lado-esquerdo', 'costas', 'cima', 'outra'] as const;
export type VistaFoto = (typeof VISTAS_FOTO)[number];
export const CONSTRUCOES = ['volta', 'achatada', 'aplique'] as const;
export type Construcao = (typeof CONSTRUCOES)[number];

export interface ContornoParte {
  id: string;
  /** 0 = a peça à direita de quem olha (ou a única); 1 = a outra do par. */
  copia: number;
  /** A peça aparece inteira nesta foto (não escondida atrás de outra)? */
  inteira: boolean;
  pontos: Ponto[];
  /** Contorno posto pelo código (a IA não contornou a peça principal nesta foto): vale o que sobra do boneco. */
  aproximado?: boolean;
  /** Máscara da peça recortada pelo SAM (scripts/sam.py), quando existe; vale mais que o contorno. */
  sam?: Mascara;
}

export interface ContornoDetalhe { id: string; copia: number; pontos: Ponto[] }

export interface FotoSegmentada {
  indice: number;
  vista: VistaFoto;
  boneco: Ponto[];
  partes: ContornoParte[];
  /** Contornos dos detalhes (olhos, sobrancelhas, boca); segmentações antigas não têm. */
  detalhes?: ContornoDetalhe[];
  /** Máscara exata do boneco (recorte automático), quando existe. Não vem da IA. */
  mascara?: Mascara;
}

export interface ParteSegmentada {
  id: string;
  nome: string;
  quantidade: number;
  construcao: Construcao;
  presaEm: string;
}

export interface Segmentacao {
  fotos: FotoSegmentada[];
  partes: ParteSegmentada[];
}

const poligono = (descricao: string) => ({
  type: 'array', items: { type: 'integer' },
  description: `${descricao} Lista plana x1, y1, x2, y2, … em inteiros de 0 a 1000 (x da esquerda para a direita, y de cima para baixo), 16 a 40 pontos seguindo a borda.`,
});

export const SCHEMA_SEGMENTACAO = {
  type: 'object',
  required: ['fotos', 'partes'],
  additionalProperties: false,
  properties: {
    partes: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'nome', 'quantidade', 'construcao', 'presaEm'],
        properties: {
          id: { type: 'string' }, nome: { type: 'string' },
          quantidade: { type: 'integer', description: 'Quantas peças iguais e separadas o boneco tem.' },
          construcao: { type: 'string', enum: CONSTRUCOES },
          presaEm: { type: 'string', description: 'id da parte onde está costurada; "" na peça principal.' },
        },
      },
    },
    fotos: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['indice', 'vista', 'boneco', 'partes', 'detalhes'],
        properties: {
          indice: { type: 'integer', description: 'Posição da foto, começando em 1.' },
          vista: { type: 'string', enum: VISTAS_FOTO },
          boneco: poligono('Contorno do boneco inteiro, sem a sombra e sem a superfície onde ele está.'),
          partes: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['id', 'copia', 'inteira', 'pontos'],
              properties: {
                id: { type: 'string' },
                copia: { type: 'integer', description: '0 = a peça à direita de quem olha a foto (ou a única), 1 = a outra.' },
                inteira: { type: 'boolean', description: 'false se parte da peça está escondida atrás de outra.' },
                pontos: poligono('Contorno só desta peça, como aparece na foto.'),
              },
            },
          },
          detalhes: {
            type: 'array',
            description: 'Detalhes da lista (olhos, sobrancelhas, boca, bordados) visíveis nesta foto.',
            items: {
              type: 'object', additionalProperties: false,
              required: ['id', 'copia', 'pontos'],
              properties: {
                id: { type: 'string' },
                copia: { type: 'integer', description: '0 = o da direita de quem olha a foto (ou o único), 1 = o outro.' },
                pontos: {
                  type: 'array', items: { type: 'integer' },
                  description: 'Contorno do detalhe: x1, y1, x2, y2, … em inteiros de 0 a 1000, 6 a 16 pontos seguindo a borda dele.',
                },
              },
            },
          },
        },
      },
    },
  },
} as const;

export const SISTEMA_SEGMENTACAO = [
  'Você separa fotos de um boneco (amigurumi ou pelúcia) nas peças que serão crocheteadas.',
  'NÃO dê medidas: só diga onde cada peça está em cada foto, contornando a borda dela com um polígono.',
  'Para cada foto: a vista (frente, lado-direito, lado-esquerdo, costas, cima ou outra), o contorno do boneco inteiro',
  '(sem sombra e sem a superfície de apoio) e o contorno de cada peça visível. Peças em par: uma entrada por cópia,',
  'copia 0 = a que fica à direita de quem olha a foto. Contorne a peça inteira mesmo onde ela encosta em outra;',
  'se uma parte dela estiver escondida, contorne o que aparece e marque inteira = false.',
  'Na lista "partes", confira cada peça da leitura atual: a quantidade real (uma peça com várias pontas conta 1),',
  'a construção ("volta" = crochetada em volta e cheia; "achatada" = feita em volta e achatada, sem enchimento,',
  'como orelha ou asa; "aplique" = peça rasa costurada por cima, como barriga ou mancha) e onde está presa.',
  'Use os ids da leitura atual. Pode acrescentar uma peça que faltou (id novo) ou deixar de fora uma que não existe.',
  'Olhos, sobrancelhas, bocas e bordados não são peças: contorne cada um em "detalhes" de cada foto em que aparece,',
  'com o id da lista de detalhes (copia 0 = o da direita de quem olha).',
].join('\n');

const ehObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function pontosDe(v: unknown): Ponto[] {
  if (!Array.isArray(v)) return [];
  const nums = v.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).map((x) => Math.min(1000, Math.max(0, x)));
  const pts: Ponto[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i]!, nums[i + 1]!]);
  return pts;
}

export function converterSegmentacao(valor: unknown): Segmentacao {
  const v = ehObj(valor) ? valor : {};
  const partes: ParteSegmentada[] = (Array.isArray(v.partes) ? v.partes : []).filter(ehObj).map((p) => ({
    id: String(p.id ?? ''), nome: String(p.nome ?? p.id ?? ''),
    quantidade: Math.max(1, Math.round(Number(p.quantidade) || 1)),
    construcao: (CONSTRUCOES as readonly string[]).includes(String(p.construcao)) ? (p.construcao as Construcao) : 'volta',
    presaEm: String(p.presaEm ?? ''),
  })).filter((p) => p.id);
  const fotos: FotoSegmentada[] = (Array.isArray(v.fotos) ? v.fotos : []).filter(ehObj).map((f, i) => ({
    indice: Number(f.indice) || i + 1,
    vista: (VISTAS_FOTO as readonly string[]).includes(String(f.vista)) ? (f.vista as VistaFoto) : 'outra',
    boneco: pontosDe(f.boneco),
    partes: (Array.isArray(f.partes) ? f.partes : []).filter(ehObj).map((c) => ({
      id: String(c.id ?? ''), copia: Number(c.copia) === 1 ? 1 : 0, inteira: c.inteira !== false, pontos: pontosDe(c.pontos),
    })).filter((c) => c.id && c.pontos.length >= 3),
    detalhes: (Array.isArray(f.detalhes) ? f.detalhes : []).filter(ehObj).map((c) => ({
      id: String(c.id ?? ''), copia: Number(c.copia) === 1 ? 1 : 0, pontos: pontosDe(c.pontos),
    })).filter((c) => c.id && c.pontos.length >= 3),
  }));
  // A IA às vezes contorna só as peças presas e esquece a principal. Sem ela, o resto do boneco ficaria com as
  // peças presas (o braço engoliria o corpo). A principal passa a ser tudo o que não é de outra peça: a foto
  // inteira, que o recorte do fundo limita ao boneco. O contorno do boneco dado pela mesma IA não serve: quando ela
  // esquece o corpo, costuma errar também o contorno (no Pou, só em volta dos olhos), e a metade de baixo ficava
  // sem peça.
  const raiz = partes.find((p) => !p.presaEm)?.id;
  if (raiz) {
    for (const f of fotos) {
      if (f.partes.some((c) => c.id === raiz)) continue;
      const tudo: Ponto[] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];
      f.partes.push({ id: raiz, copia: 0, inteira: true, pontos: tudo, aproximado: true });
    }
  }
  return { fotos, partes };
}

/** Tentativas da segmentação quando a resposta vem cortada, recusada ou com JSON inválido. */
export const MAX_TENTATIVAS_SEGMENTACAO = 3;
/**
 * A resposta da segmentação é a maior do fluxo (contornos de cada peça e detalhe em até 5 fotos, mais o raciocínio):
 * com o limite padrão de 16 mil tokens ela às vezes vinha cortada.
 */
export const LIMITE_TOKENS_SEGMENTACAO = 32000;

export async function segmentarFotos(ia: ModeloIA, imagens: Imagem[], analise: AnalisePartes): Promise<{ segmentacao: Segmentacao; bruta: unknown; uso: Uso }> {
  const lista = analise.partes.map((p) => `- ${p.id}: ${p.nome}, quantidade ${p.quantidade}${p.posicao.presaEm ? `, presa em ${p.posicao.presaEm}` : ' (peça principal)'}`);
  let uso = usoZero();
  for (let tentativa = 1; ; tentativa++) {
    try {
      const r = await ia.gerarJSON({
        etapa: 'segmentação',
        sistema: SISTEMA_SEGMENTACAO,
        texto: [`São ${imagens.length} fotos do mesmo boneco, na ordem.`, 'Leitura atual das peças:', ...lista,
          'Detalhes (contorne em "detalhes"):', ...(analise.detalhes ?? []).map((d) => `- ${d.id}: ${d.nome}, quantidade ${d.quantidade}`),
          // Na nova tentativa, pede contornos mais curtos (a anterior não coube no limite).
          ...(tentativa > 1 ? ['Seja breve: contornos com poucos pontos (6 a 10) bastam.'] : [])].join('\n'),
        imagens,
        schema: SCHEMA_SEGMENTACAO as unknown as Record<string, unknown>,
        temperatura: TEMPERATURA.visao,
        maxTokens: LIMITE_TOKENS_SEGMENTACAO,
      });
      uso = somarUso(uso, r.uso);
      return { segmentacao: converterSegmentacao(r.valor), bruta: r.valor, uso };
    } catch (e) {
      // Resposta cortada, recusa ou JSON inválido costumam ser esporádicos: pede de novo (como na visão).
      // Erro de rede, cota ou chave não melhora repetindo: sobe na hora.
      if (!(e instanceof ErroIA) || tentativa >= MAX_TENTATIVAS_SEGMENTACAO) throw e;
      console.log(`IA (segmentação): ${e.message.replace(/^.*?: /, '')} Tentando de novo (${tentativa + 1}/${MAX_TENTATIVAS_SEGMENTACAO})…`);
    }
  }
}
