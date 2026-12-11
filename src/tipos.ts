// Tipos centrais do projeto.
// Tudo o que a IA produz (partes) e tudo o que o gerador produz (receitas) passa por aqui.

export type Forma = 'esfera' | 'cilindro' | 'cone' | 'oval' | 'perfil';
export const FORMAS: readonly Forma[] = ['esfera', 'cilindro', 'cone', 'oval', 'perfil'];

/** Dimensões obrigatórias de cada forma (em cm). */
export const DIMENSOES_POR_FORMA: Readonly<Record<Forma, readonly (keyof Dimensoes)[]>> = {
  esfera: ['diametro'],
  cilindro: ['diametro', 'altura'],
  cone: ['diametro', 'altura'], // diâmetro da base
  oval: ['comprimento', 'largura', 'altura'],
  // Silhueta livre (ovo, gota, pera, sino): diâmetros medidos de baixo para cima em alturas igualmente espaçadas.
  perfil: ['altura', 'perfil'],
};

/** Tensão do ponto: quantos pontos cabem em 1 cm e quanto mede a altura de 1 carreira. */
export interface Tensao {
  pontosPorCm: number;
  alturaCarreiraCm: number;
}
export const TENSAO_PADRAO: Tensao = { pontosPorCm: 3, alturaCarreiraCm: 0.35 };

export interface Dimensoes {
  diametro?: number;
  altura?: number;
  comprimento?: number;
  largura?: number;
  /**
   * Só na forma "perfil": diâmetros (cm) de baixo para cima, em 3 a 10 alturas igualmente espaçadas de 0 a `altura`.
   * 0 nas pontas = a peça fecha ali; o primeiro valor > 0 = fundo plano desse diâmetro.
   */
  perfil?: number[];
}

export interface Posicao {
  /** id da parte onde esta é costurada (null = peça principal). */
  presaEm: string | null;
  /** Descrição livre, ex.: "topo da cabeça, lado esquerdo". */
  local: string;
  /** Altura na parte de destino, de 0 (base) a 1 (topo). Quando existe, a prévia 3D usa este número e não o texto. */
  alturaRel?: number;
  /**
   * Ângulo ao redor da parte de destino, visto de cima, em graus: 0 = frente, 90 = à direita de quem olha a foto,
   * 180 = costas, 270 = à esquerda de quem olha. Peças em par (quantidade 2) usam o ângulo de uma e espelham a outra.
   */
  anguloGraus?: number;
  /**
   * Para onde a ponta solta da peça aponta (perna, rabo, orelha, braço). Sem isto, ou com "superficie", a peça sai
   * perpendicular à superfície onde encosta. "fora" = para o lado, na horizontal; "baixo" = pende.
   */
  direcao?: Direcao;
  /**
   * Giro da peça em volta do próprio eixo, em graus. Importa na peça achatada: com 0 a face larga fica na direção
   * "direita de quem olha" do eixo; com 90 vira um quarto de volta (o leque do rabo visto de lado).
   */
  giroGraus?: number;
  /**
   * Inclinação da ponta em graus, com direcao "fora", "frente" ou "tras": 0 = na horizontal, −90 = para baixo,
   * 90 = para cima (o braço do Patrick sai a uns −35°). Sem isto, a ponta sai na horizontal.
   */
  elevacaoGraus?: number;
}

export type Direcao = 'superficie' | 'baixo' | 'cima' | 'fora' | 'frente' | 'tras';
export const DIRECOES: readonly Direcao[] = ['superficie', 'baixo', 'cima', 'fora', 'frente', 'tras'];

/** Trecho de uma parte com outra cor, medido ao longo da peça (0 = começo, no anel mágico; 1 = fim). */
export interface FaixaCor {
  cor: string;
  /** Onde a faixa começa (0 a 1); vai até a faixa seguinte ou o fim da peça. */
  de: number;
}

/** Segunda opinião de um modelo de decisão (Gemini Decisions), com probabilidades calibradas. */
export interface Conferencia {
  /** Forma mais provável segundo o modelo de decisão ("livre" = nenhuma forma básica serve). */
  forma: Forma | 'livre';
  /** Probabilidade dessa forma (0 a 1). */
  probForma: number;
  /** Probabilidade de a peça terminar aberta (0 a 1). */
  probAberta: number;
  /** Quantas peças iguais o modelo de decisão vê (5 = cinco ou mais) e com que probabilidade. */
  quantidade?: number;
  probQuantidade?: number;
  /** A leitura da IA de visão bate com a do modelo de decisão (forma, final e quantidade)? */
  concorda: boolean;
}

interface ParteBase {
  id: string;
  nome: string;
  cor: string;
  quantidade: number;
  dimensoesCm: Dimensoes;
  posicao: Posicao;
  /** 0 a 1: quão segura a IA está desta leitura (a tela de ajuste destaca as baixas). */
  confianca: number;
  /** Terminar sem fechar (para encher e costurar). Se ausente, usa o padrão da forma. */
  aberto?: boolean;
  /**
   * Peça achatada (orelha, asa, aba): não leva enchimento e é costurada fechada, com as duas camadas juntas.
   * As medidas são da peça achatada: o "diâmetro" é a largura de lado a lado.
   */
  achatada?: boolean;
  /**
   * Aplique (barriga, mancha): disco aberto costurado por cima do destino pela borda; não é uma abertura encaixada
   * (a montagem não compara a borda com a circunferência do destino). Só a alternativa "do zero" marca.
   */
  aplique?: boolean;
  /** Contorno real da peça achatada, medido na foto (para o 3D e para a divisão em pontas). */
  recorte?: Recorte;
  /**
   * Pontos de cada carreira medidos na malha 3D (alternativa "do zero"): a carreira k tem `contagens[k]` pontos no
   * fim. Quando existe, vale mais que as medidas: a receita segue estas contagens.
   */
  carreirasMedidas?: number[];
  /**
   * Onde cada cópia da peça fica, medido na malha (cm, eixo y para cima, frente em +z, centro da base do corpo na
   * origem): o ponto do anel mágico e a direção em que a peça cresce. Quando existe, a prévia usa isto em vez de
   * calcular pela posição descrita.
   */
  encaixes?: { origem: [number, number, number]; eixo: [number, number, number]; giroGraus?: number; espinha?: [number, number, number][]; proporcoes?: number[] }[];
  /**
   * Seção da peça na carreira mais larga, medida na malha: largura (lado a lado) e profundidade (frente-costas).
   * Achatada (uma passa a outra em 25% ou mais) com `carreirasMedidas`: a receita começa com corrente (oval) e os
   * aumentos e diminuições ficam nas pontas curvas, para os lados retos manterem o oval.
   */
  secaoCm?: { largura: number; profundidade: number };
  /** Trocas de cor ao longo da peça (a primeira faixa começa em 0). Sem faixas, a peça toda usa `cor`. */
  faixas?: FaixaCor[];
  /** Conferência do modelo de decisão, quando houve. */
  conferencia?: Conferencia;
}

export interface PartePrimitiva extends ParteBase {
  tipo: 'primitiva';
  forma: Forma;
}

export interface ParteLivre extends ParteBase {
  tipo: 'livre';
  descricao: string;
  /** Usada no fallback quando a IA não consegue uma receita válida em 3 tentativas. */
  formaMaisProxima: Forma;
}

export type Parte = PartePrimitiva | ParteLivre;

/** Acabamentos que não são crochetados como peça. */
export type MaterialDetalhe = 'olho-de-seguranca' | 'bordado' | 'feltro' | 'botao';
export const MATERIAIS_DETALHE: readonly MaterialDetalhe[] = ['olho-de-seguranca', 'bordado', 'feltro', 'botao'];

/**
 * Formato do detalhe, visto de frente: circulo; oval; arco (sorriso; virado 180° fica triste); linha (traço reto,
 * listra, dente); v (dois traços unidos no meio, como sobrancelha zangada).
 */
export type FormaDetalhe = 'circulo' | 'oval' | 'arco' | 'linha' | 'v';
export const FORMAS_DETALHE: readonly FormaDetalhe[] = ['circulo', 'oval', 'arco', 'linha', 'v'];

/** Camada pintada/bordada por cima do detalhe (pupila, brilho do olho), em frações do tamanho do detalhe. */
export interface CamadaDetalhe {
  cor: string;
  /** Diâmetro da camada ÷ tamanho do detalhe (0–1). */
  tamanhoRel: number;
  /** Deslocamento do centro, em frações do tamanho: x para a direita de quem olha, y para cima (−0,5 a 0,5). */
  dx: number;
  dy: number;
}

/** Detalhe aplicado sobre uma parte: olho de segurança, bordado, recorte de feltro, botão. Não tem receita. */
export interface Detalhe {
  id: string;
  nome: string;
  material: MaterialDetalhe;
  /** Cor principal (a de fundo, quando há camadas). */
  cor: string;
  quantidade: number;
  /** Medida maior do detalhe, em cm: diâmetro do círculo, comprimento do oval, da linha, do arco ou do V. */
  tamanhoCm: number;
  /** Formato visto de frente (sem: círculo). */
  forma?: FormaDetalhe;
  /** Medida menor, em cm: largura do oval ou espessura do traço (linha, arco, V). */
  larguraCm?: number;
  /** Giro no plano da superfície, em graus (anti-horário, como visto de frente). O par espelha. */
  rotacaoGraus?: number;
  /** Até 3 camadas por cima (ex.: olho preto com brilho branco). */
  camadas?: CamadaDetalhe[];
  posicao: Posicao;
}

/**
 * Contorno de uma peça achatada, em cm, no plano dela: x de um lado a outro (0 = eixo), y ao longo do eixo, de 0
 * (encaixe no corpo) até o comprimento medido. Lista plana x1, y1, x2, y2, …
 */
export interface Recorte {
  pontos: number[];
  /** Quantas pontas a peça tem na extremidade solta (topete de 2 penas = 2). */
  pontas?: number;
  /** Fração do comprimento, a partir do encaixe, em que a peça se divide nas pontas. */
  divideEm?: number;
}

/** Saída da etapa de visão (e entrada da tela de ajuste). */
export interface AnalisePartes {
  versao: 1;
  alturaTotalCm: number;
  partes: Parte[];
  /** Olhos, bordados, feltro e botões (sem receita de crochê). */
  detalhes?: Detalhe[];
}

// ---------------------------------------------------------------------------
// Receita
// ---------------------------------------------------------------------------

/**
 * Operações de uma carreira (crochê em espiral, ponto baixo).
 * Cada operação consome pontos da carreira anterior e produz pontos novos:
 *   anel      → consome 0, produz `pontos`         (anel mágico)
 *   correntes → consome 0, produz 2n − 3 bases     (corrente trabalhada dos dois lados, início do oval)
 *   pb        → consome n, produz n
 *   aum       → consome n, produz 2n               (2 pb no mesmo ponto)
 *   dim       → consome 2n, produz n               (diminuição invisível)
 *   varios    → consome 1, produz n                (n pb no mesmo ponto)
 *   rep       → repete `seq` `vezes` vezes
 */
export type Op =
  | { op: 'anel'; pontos: number }
  | { op: 'correntes'; n: number }
  | { op: 'pb'; n: number }
  | { op: 'aum'; n: number }
  | { op: 'dim'; n: number }
  | { op: 'varios'; n: number }
  | { op: 'rep'; seq: Op[]; vezes: number };

export interface Carreira {
  /** 0 = corrente de base (oval); 1, 2, 3… = carreiras. */
  n: number;
  ops: Op[];
  /** Total de pontos ao fim da carreira (na base: nº de bases disponíveis). */
  total: number;
  /** Trabalhar só na alça de trás (cria a "quina" do fundo plano). */
  alca?: 'tras';
  /** Observação para quem crocheta. */
  obs?: string;
  /** Cor do fio a partir desta carreira (só quando muda; sem cor, segue a da carreira anterior ou a da parte). */
  cor?: string;
  /** Texto em português gerado a partir de `ops`. */
  instrucao: string;
}

export type OrigemReceita = 'gerador' | 'ia' | 'fallback';

export interface Receita {
  parteId: string;
  nome: string;
  forma: Forma;
  origem: OrigemReceita;
  cor: string;
  quantidade: number;
  dimensoesCm: Dimensoes;
  aberto: boolean;
  tensao: Tensao;
  carreiras: Carreira[];
  notas: string[];
  /** Pontos na última carreira: usado para conferir a costura entre partes. */
  pontosFinais: number;
  /** Peça achatada (sem enchimento, costurada com as duas camadas juntas). */
  achatada?: boolean;
}
