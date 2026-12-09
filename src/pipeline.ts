// Orquestra a Junção B a partir da análise já ajustada pelo usuário:
// primitivas → gerador; livres → IA + validador + loop de correção (ou fallback, sem IA);
// depois montagem, prévia 3D e o texto final da receita.

import type { AnalisePartes, Parte, Receita, Tensao } from './tipos.ts';
import { TENSAO_PADRAO } from './tipos.ts';
import { gerarFallback, gerarParte } from './gerador.ts';
import { validarReceita } from './validador.ts';
import { escreverParteLivre } from './ia/partes-livres.ts';
import type { Tentativa } from './ia/partes-livres.ts';
import { somarUso, usoZero } from './ia/cliente.ts';
import type { ModeloIA, Uso } from './ia/cliente.ts';
import { escreverMontagemIA, planejarMontagem } from './montagem.ts';
import type { Montagem } from './montagem.ts';
import { montarPrevia } from './previa.ts';
import type { Previa } from './previa.ts';
import { livroDeReceitas } from './texto.ts';
import { diagnosticar } from './diagnostico.ts';
import type { Diagnostico } from './diagnostico.ts';

export interface RelatorioParte {
  parteId: string;
  nome: string;
  tipo: Parte['tipo'];
  origem: Receita['origem'];
  tentativas: Tentativa[];
  /** Erros que sobraram no validador final (deve ser vazio). */
  erros: string[];
  /** Técnicas da base que foram junto no pedido da parte livre. */
  tecnicas?: string[];
}

export interface Projeto {
  titulo: string;
  receitas: Receita[];
  relatorio: RelatorioParte[];
  montagem: Montagem;
  previa: Previa;
  markdown: string;
  uso: Uso;
  /** Onde a fidelidade se perde, etapa por etapa (sem IA). */
  diagnostico?: Diagnostico;
}

export interface OpcoesProjeto {
  /** Sem IA: partes livres usam o fallback (modo "só primitivas"). */
  ia?: ModeloIA;
  tensao?: Tensao;
  titulo?: string;
  /** Resposta bruta da visão, para o diagnóstico separar o que a IA disse do que a conversão fez. */
  bruta?: unknown;
  /** Chamado ao terminar cada parte (para mostrar progresso). */
  aoTerminarParte?: (r: RelatorioParte) => void;
}

export async function gerarProjeto(analise: AnalisePartes, opcoes: OpcoesProjeto = {}): Promise<Projeto> {
  const tensao = opcoes.tensao ?? TENSAO_PADRAO;
  const titulo = opcoes.titulo ?? `Amigurumi (${String(analise.alturaTotalCm).replace('.', ',')} cm)`;
  let uso = usoZero();

  // Partes livres em paralelo (são independentes); primitivas são instantâneas.
  const resultados = await Promise.all(
    analise.partes.map(async (p): Promise<{ receita: Receita; tentativas: Tentativa[]; tecnicas?: string[] }> => {
      let saida: { receita: Receita; tentativas: Tentativa[]; tecnicas?: string[] };
      if (p.tipo === 'primitiva') saida = { receita: gerarParte(p, tensao), tentativas: [] };
      else if (opcoes.ia) {
        const r = await escreverParteLivre(opcoes.ia, p, tensao);
        uso = somarUso(uso, r.uso);
        saida = r;
      } else saida = { receita: gerarFallback(p, tensao), tentativas: [] };
      opcoes.aoTerminarParte?.(relatorioDe(p, saida.receita, saida.tentativas, saida.tecnicas));
      return saida;
    }),
  );

  const receitas = resultados.map((r) => r.receita);
  const relatorio = analise.partes.map((p, i) => relatorioDe(p, receitas[i]!, resultados[i]!.tentativas, resultados[i]!.tecnicas));
  const detalhes = analise.detalhes ?? [];

  const montagem = planejarMontagem(analise.partes, receitas, detalhes);
  if (opcoes.ia) {
    const m = await escreverMontagemIA(opcoes.ia, montagem, titulo);
    montagem.passos = m.passos;
    uso = somarUso(uso, m.uso);
  }

  const markdown = [
    livroDeReceitas(titulo, receitas, detalhes).trimEnd(),
    '',
    '## Montagem',
    '',
    ...montagem.passos.map((p, i) => `${i + 1}. ${p}`),
    ...(montagem.problemas.length ? ['', '**Atenção:**', ...montagem.problemas.map((p) => `- ${p}`)] : []),
    ...(montagem.avisos.length ? ['', ...montagem.avisos.map((a) => `> ${a}`)] : []),
    '',
  ].join('\n');

  const projeto: Projeto = { titulo, receitas, relatorio, montagem, previa: montarPrevia(analise.partes, receitas, detalhes), markdown, uso };
  projeto.diagnostico = diagnosticar(analise, projeto, opcoes.bruta);
  return projeto;
}

function relatorioDe(p: Parte, receita: Receita, tentativas: Tentativa[], tecnicas?: string[]): RelatorioParte {
  return {
    parteId: p.id, nome: p.nome, tipo: p.tipo, origem: receita.origem, tentativas, erros: validarReceita(receita, p),
    ...(tecnicas?.length ? { tecnicas } : {}),
  };
}
