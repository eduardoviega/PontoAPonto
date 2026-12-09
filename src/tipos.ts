// Tipos centrais do projeto.
// Tudo o que a IA produz (partes) e tudo o que o gerador produz (receitas) passa por aqui.

export type Forma = 'esfera' | 'cilindro' | 'cone' | 'oval';
export const FORMAS: readonly Forma[] = ['esfera', 'cilindro', 'cone', 'oval'];

/** Dimensões obrigatórias de cada forma (em cm). */
export const DIMENSOES_POR_FORMA: Readonly<Record<Forma, readonly (keyof Dimensoes)[]>> = {
  esfera: ['diametro'],
  cilindro: ['diametro', 'altura'],
  cone: ['diametro', 'altura'], // diâmetro da base
  oval: ['comprimento', 'largura', 'altura'],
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
}

export interface Posicao {
  /** id da parte onde esta é costurada (null = peça principal). */
  presaEm: string | null;
  /** Descrição livre, ex.: "topo da cabeça, lado esquerdo". */
  local: string;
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

/** Saída da etapa de visão (e entrada da tela de ajuste). */
export interface AnalisePartes {
  versao: 1;
  alturaTotalCm: number;
  partes: Parte[];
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
}
