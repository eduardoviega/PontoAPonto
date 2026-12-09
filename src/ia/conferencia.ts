// Conferência da visão com um modelo de decisão (aula 12: Jev / Gemini Decisions).
// A IA de visão é generativa: a "confiança" que ela escreve é um número inventado junto com a resposta.
// Aqui um modelo discriminativo olha as MESMAS fotos e responde perguntas fechadas sobre cada parte
// (qual a forma? termina aberta?) com probabilidades calibradas. O resultado:
// - `confianca` da parte passa a ser a probabilidade de a leitura da visão estar certa;
// - `conferencia` guarda a segunda opinião, e a tela de ajuste destaca onde as duas discordam.
// Nada é trocado sozinho: quem decide é a pessoa na tela de ajuste.

import type { AnalisePartes, Forma, Parte } from '../tipos.ts';
import { FORMAS } from '../tipos.ts';
import { ABERTO_PADRAO } from '../gerador.ts';
import type { Imagem, ModeloIA, PedidoDecisao, Uso } from './cliente.ts';

const DESCRICAO_FORMA: Record<Forma | 'livre', string> = {
  esfera: 'bola: redonda em todas as direções',
  cilindro: 'tubo reto: mesma largura do começo ao fim',
  cone: 'afina até uma ponta (chifre, bico, chapéu de bruxa)',
  oval: 'ovo ou feijão: alongada, mais comprida que larga',
  perfil: 'silhueta que alarga e estreita ao longo da altura (ovo em pé, gota, pera, sino, barril)',
  livre: 'nenhuma dessas formas serve (orelha achatada, asa, topete, forma irregular)',
};

/** Opções da pergunta de quantidade: "5" vale cinco ou mais. */
const QUANTIDADES: Record<string, string> = {
  '1': 'uma peça só', '2': 'duas (um par)', '3': 'três', '4': 'quatro', '5': 'cinco ou mais',
};
const faixaQuantidade = (q: number): string => String(Math.min(5, Math.max(1, q)));

/** Abaixo disto, a resposta do modelo de decisão contradiz o final (aberto/fechado) lido pela visão. */
export const LIMITE_FINAL = 0.3;

const formaLida = (p: Parte): Forma | 'livre' => (p.tipo === 'livre' ? 'livre' : p.forma);
const abertaLida = (p: Parte): boolean => {
  const forma = p.tipo === 'livre' ? p.formaMaisProxima : p.forma;
  return forma === 'esfera' && p.tipo === 'primitiva' ? false : (p.aberto ?? ABERTO_PADRAO[forma]);
};

export function perguntasDaAnalise(a: AnalisePartes): PedidoDecisao['perguntas'] {
  const perguntas: PedidoDecisao['perguntas'] = {};
  for (const p of a.partes) {
    const quem = `a parte "${p.nome}"${p.posicao.local ? ` (${p.posicao.local})` : ''}${p.tipo === 'livre' ? `, descrita como "${p.descricao}"` : ''}`;
    perguntas[`forma-${p.id}`] = {
      tipo: 'escolha',
      instrucoes: `Olhe ${quem} do boneco nas fotos. Qual forma de crochê descreve melhor essa parte?`,
      opcoes: Object.fromEntries([...FORMAS, 'livre'].map((f) => [f, DESCRICAO_FORMA[f as Forma | 'livre']])),
    };
    perguntas[`aberta-${p.id}`] = {
      tipo: 'simnao',
      instrucoes: `${quem[0]!.toUpperCase()}${quem.slice(1)} é costurada no boneco pela própria abertura (como braço, perna, orelha ou focinho)?`,
      seSim: 'termina aberta e é costurada pela borda',
      seNao: 'é uma peça fechada e cheia, costurada pela superfície',
    };
    // Quantidade (melhoria 3 do diagnóstico): a visão errava peças repetidas (rabo de 1 peça lido como 3).
    perguntas[`quantidade-${p.id}`] = {
      tipo: 'escolha',
      instrucoes: `Quantas peças separadas iguais a ${quem} o boneco tem? Conte só as costuradas à parte; ` +
        'uma peça só com várias pontas (rabo com três pontas, topete com mechas) conta como 1.',
      opcoes: QUANTIDADES,
    };
  }
  return perguntas;
}

export interface ResultadoConferencia {
  analise: AnalisePartes;
  uso: Uso;
  /** Partes em que o modelo de decisão discorda da visão. */
  discordancias: string[];
}

/** Aplica a segunda opinião em cada parte. Não muda forma, tipo nem final: só confiança e `conferencia`. */
export async function conferirAnalise(ia: ModeloIA, analise: AnalisePartes, imagens: Imagem[]): Promise<ResultadoConferencia> {
  if (!ia.decidir) throw new Error('Este provedor de IA não tem modelo de decisão.');
  const r = await ia.decidir({
    etapa: 'conferência',
    texto:
      'Fotos de um boneco que vai virar amigurumi (crochê em ponto baixo). ' +
      `As partes já identificadas: ${analise.partes.map((p) => p.nome).join(', ')}.`,
    imagens,
    perguntas: perguntasDaAnalise(analise),
  });
  const discordancias: string[] = [];
  const partes = analise.partes.map((p): Parte => {
    const f = r.respostas[`forma-${p.id}`];
    const a = r.respostas[`aberta-${p.id}`];
    const q = r.respostas[`quantidade-${p.id}`];
    if (f?.tipo !== 'escolha' || a?.tipo !== 'simnao') return p;
    // A quantidade é opcional: respostas antigas (e provedores que não a devolvem) seguem só com forma e final.
    const quantidade = q?.tipo === 'escolha' ? Number(q.escolha) : undefined;
    const pQuantidade = q?.tipo === 'escolha' ? (q.probabilidades[faixaQuantidade(p.quantidade)] ?? 0) : 1;
    const quantidadeBate = quantidade === undefined || quantidade === Number(faixaQuantidade(p.quantidade));
    const lida = formaLida(p);
    const aberta = abertaLida(p);
    const pForma = f.probabilidades[lida] ?? 0;
    const pFinal = aberta ? a.probSim : 1 - a.probSim;
    // No teste real (09/12/2026) a pergunta do final ficou indecisa (30–55%) mesmo em partes óbvias:
    // só conta como discordância uma contradição forte (< 30%).
    const concorda = f.escolha === lida && pFinal >= LIMITE_FINAL && quantidadeBate;
    if (!concorda) discordancias.push(p.nome);
    const arred = (x: number): number => Math.round(x * 100) / 100;
    return {
      ...p,
      // Probabilidade de a forma lida pela visão estar certa (o final só pesa quando contradiz forte).
      // A quantidade lida pesa como o final: só quando o modelo de decisão a acha improvável.
      confianca: arred((pFinal >= LIMITE_FINAL ? pForma : pForma * pFinal) * (pQuantidade >= LIMITE_FINAL ? 1 : pQuantidade)),
      conferencia: {
        forma: (f.escolha as Forma | 'livre'),
        probForma: arred(f.probabilidades[f.escolha] ?? 0),
        probAberta: arred(a.probSim),
        ...(quantidade !== undefined && q?.tipo === 'escolha'
          ? { quantidade, probQuantidade: arred(q.probabilidades[q.escolha] ?? 0) } : {}),
        concorda,
      },
    };
  });
  return { analise: { ...analise, partes }, uso: r.uso, discordancias };
}
