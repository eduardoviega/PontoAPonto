// Etapa 8: comparativo para a apresentação.
//   só prompt     → uma chamada à IA escreve todas as partes de uma vez, sem validador nem correção.
//   só primitivas → gerador + fallback, sem IA (partes livres viram a forma mais próxima).
//   Junção B      → gerador nas primitivas + IA nas livres com validador e loop de correção.
// As três recebem a MESMA análise de partes, para isolar a escrita da receita.
// Métrica principal: quantas partes saem válidas (conta certa e tamanho certo) e quantas livres
// mantêm a forma própria (não caíram na forma básica).
//
// Uso: node --experimental-strip-types src/comparativo.ts exemplos/*.partes.json [--saida resultados/comparativo.md]

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ehPrincipal, lerArgs } from './principal.ts';
import type { AnalisePartes, Parte, Receita } from './tipos.ts';
import { TENSAO_PADRAO } from './tipos.ts';
import { validarAnalise } from './schema-partes.ts';
import { validarReceita } from './validador.ts';
import { ABERTO_PADRAO } from './gerador.ts';
import { gerarProjeto } from './pipeline.ts';
import { faltouCota, lerProjetoSalvo, salvarProjeto } from './projetos.ts';
import { SCHEMA_RECEITA_LIVRE, igualAFormaBasica, lerReceitaLivre, sistemaPartesLivres } from './ia/partes-livres.ts';
import { custoEmDolares, modeloDoAmbiente, modelosUsados, usoZero } from './ia/cliente.ts';
import type { ModeloIA, Preco, Uso } from './ia/cliente.ts';

export type Abordagem = 'só prompt' | 'só primitivas' | 'Junção B';

export interface ResultadoAbordagem {
  abordagem: Abordagem;
  boneco: string;
  partes: number;
  validas: number;
  /** Partes livres que saíram com forma própria (origem "ia"). */
  livresComFormaPropria: number;
  livres: number;
  errosConsistencia: number;
  errosTamanho: number;
  uso: Uso;
  ms: number;
  /** Quando a abordagem nem rodou (ex.: sem chave). */
  observacao?: string;
}

const ehErroTamanho = (e: string): boolean => e.startsWith('Tamanho') || e.startsWith('Formato');

function contar(abordagem: Abordagem, boneco: string, partes: readonly Parte[], receitas: (Receita | undefined)[], uso: Uso, ms: number): ResultadoAbordagem {
  let validas = 0, errosConsistencia = 0, errosTamanho = 0, livresComFormaPropria = 0;
  partes.forEach((p, i) => {
    const r = receitas[i];
    if (!r) {
      errosConsistencia++;
      return;
    }
    const erros = validarReceita(r, p);
    if (erros.length === 0) validas++;
    for (const e of erros) if (ehErroTamanho(e)) errosTamanho++; else errosConsistencia++;
    // Forma própria = escrita pela IA, válida E diferente da forma básica (copiar a forma básica não conta).
    if (p.tipo === 'livre' && r.origem === 'ia' && erros.length === 0 && !igualAFormaBasica(r.carreiras, p)) livresComFormaPropria++;
  });
  return {
    abordagem, boneco, partes: partes.length, validas, livresComFormaPropria,
    livres: partes.filter((p) => p.tipo === 'livre').length, errosConsistencia, errosTamanho, uso, ms,
  };
}

// --- só prompt ------------------------------------------------------------------

const SCHEMA_SO_PROMPT = {
  type: 'object',
  additionalProperties: false,
  required: ['partes'],
  properties: {
    partes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['parteId', 'carreiras'],
        properties: { parteId: { type: 'string' }, carreiras: SCHEMA_RECEITA_LIVRE.properties.carreiras },
      },
    },
  },
} as const;

export async function soPrompt(ia: ModeloIA, analise: AnalisePartes, boneco: string): Promise<ResultadoAbordagem> {
  const inicio = Date.now();
  let uso = usoZero();
  const receitas: (Receita | undefined)[] = analise.partes.map(() => undefined);
  try {
    const r = await ia.gerarJSON({
      etapa: 'só prompt',
      sistema: sistemaPartesLivres(TENSAO_PADRAO),
      texto:
        'Escreva a receita de TODAS as partes deste amigurumi, uma entrada por parte (use o id em "parteId").\n' +
        JSON.stringify(analise.partes, null, 1),
      schema: SCHEMA_SO_PROMPT,
    });
    uso = r.uso;
    const lista = (r.valor as { partes?: { parteId?: unknown; carreiras?: unknown }[] }).partes ?? [];
    analise.partes.forEach((p, i) => {
      const item = lista.find((x) => x.parteId === p.id);
      const lida = item ? lerReceitaLivre({ carreiras: item.carreiras, notas: [] }) : undefined;
      if (!lida?.ok) return;
      const forma = p.tipo === 'primitiva' ? p.forma : p.formaMaisProxima;
      receitas[i] = {
        parteId: p.id, nome: p.nome, forma, origem: 'ia', cor: p.cor, quantidade: p.quantidade, dimensoesCm: p.dimensoesCm,
        aberto: forma === 'esfera' ? false : (p.aberto ?? ABERTO_PADRAO[forma]), tensao: TENSAO_PADRAO,
        carreiras: lida.valor.carreiras, notas: [], pontosFinais: lida.valor.carreiras.at(-1)?.total ?? 0,
      };
    });
  } catch (e) {
    return { ...contar('só prompt', boneco, analise.partes, receitas, uso, Date.now() - inicio), observacao: e instanceof Error ? e.message : String(e) };
  }
  return contar('só prompt', boneco, analise.partes, receitas, uso, Date.now() - inicio);
}

// --- só primitivas e Junção B -----------------------------------------------------

export async function soPrimitivas(analise: AnalisePartes, boneco: string): Promise<ResultadoAbordagem> {
  const inicio = Date.now();
  const p = await gerarProjeto(analise);
  return contar('só primitivas', boneco, analise.partes, p.receitas, p.uso, Date.now() - inicio);
}

export async function juncaoB(ia: ModeloIA, analise: AnalisePartes, boneco: string, salvar = false): Promise<ResultadoAbordagem> {
  const inicio = Date.now();
  // Reaproveita o projeto salvo (mesmo pipeline, mesma análise): não gasta cota de novo.
  const salvo = salvar ? lerProjetoSalvo(boneco) : undefined;
  if (salvo && JSON.stringify(salvo.analise) === JSON.stringify(analise)) {
    const p = salvo.projeto;
    return { ...contar('Junção B', boneco, analise.partes, p.receitas, p.uso, 0), observacao: 'projeto salvo reaproveitado' };
  }
  const p = await gerarProjeto(analise, { ia, titulo: `${boneco} (${String(analise.alturaTotalCm).replace('.', ',')} cm)` });
  // Guarda o projeto completo para abrir na interface (seção "Resultados salvos"), se não faltou cota no meio.
  if (faltouCota(p)) {
    return { ...contar('Junção B', boneco, analise.partes, p.receitas, p.uso, Date.now() - inicio), observacao: 'cota diária acabou no meio; rode de novo' };
  }
  if (salvar) salvarProjeto(boneco, analise, p);
  return contar('Junção B', boneco, analise.partes, p.receitas, p.uso, Date.now() - inicio);
}

/** Pedidos que um boneco gasta no pior caso: só prompt (1) + partes livres (até 3 cada) + montagem (1). */
export const pedidosEstimados = (a: AnalisePartes): number => 2 + 3 * a.partes.filter((p) => p.tipo === 'livre').length;

export async function comparar(
  analises: { nome: string; analise: AnalisePartes }[],
  ia: ModeloIA | undefined,
  opcoes: { salvarProjetos?: boolean } = {},
): Promise<ResultadoAbordagem[]> {
  const saida: ResultadoAbordagem[] = [];
  for (const { nome, analise } of analises) {
    // Com a reserva automática, escolhe um modelo com cota para o boneco inteiro: as abordagens ficam comparáveis.
    ia?.reservar?.(pedidosEstimados(analise));
    if (ia) saida.push(await soPrompt(ia, analise, nome));
    else saida.push({ ...vazio('só prompt', nome, analise), observacao: 'sem chave da API' });
    saida.push(await soPrimitivas(analise, nome));
    if (ia) saida.push(await juncaoB(ia, analise, nome, opcoes.salvarProjetos));
    else saida.push({ ...vazio('Junção B', nome, analise), observacao: 'sem chave da API' });
  }
  return saida;
}

const vazio = (abordagem: Abordagem, boneco: string, a: AnalisePartes): ResultadoAbordagem => ({
  abordagem, boneco, partes: a.partes.length, validas: 0, livresComFormaPropria: 0,
  livres: a.partes.filter((p) => p.tipo === 'livre').length, errosConsistencia: 0, errosTamanho: 0, uso: usoZero(), ms: 0,
});

// --- Relatório ---------------------------------------------------------------------

const pct = (a: number, b: number): string => (b === 0 ? '—' : `${Math.round((100 * a) / b)}%`);

export function tabelaMarkdown(rs: readonly ResultadoAbordagem[], preco?: Preco): string {
  const ordem: Abordagem[] = ['só prompt', 'só primitivas', 'Junção B'];
  const linhas = ordem.map((ab) => {
    const xs = rs.filter((r) => r.abordagem === ab);
    // Fora da conta: abordagens que não rodaram (sem chave) ou foram cortadas pela cota diária.
    const rodou = xs.filter((r) => !/sem chave|cota|DIÁRIO/i.test(r.observacao ?? ''));
    if (rodou.length === 0) return `| ${ab} | não rodou (${xs[0]?.observacao ?? 'sem dados'}) | | | | | |`;
    const s = (f: (r: ResultadoAbordagem) => number): number => rodou.reduce((t, r) => t + f(r), 0);
    const uso = rodou.reduce((u, r) => ({ chamadas: u.chamadas + r.uso.chamadas, tokensEntrada: u.tokensEntrada + r.uso.tokensEntrada, tokensSaida: u.tokensSaida + r.uso.tokensSaida }), usoZero());
    return `| ${ab} | ${s((r) => r.validas)}/${s((r) => r.partes)} (${pct(s((r) => r.validas), s((r) => r.partes))}) | ` +
      `${s((r) => r.livresComFormaPropria)}/${s((r) => r.livres)} | ${s((r) => r.errosConsistencia)} | ${s((r) => r.errosTamanho)} | ` +
      `${uso.chamadas} | US$ ${custoEmDolares(uso, preco).toFixed(3).replace(".", ",")} |`;
  });
  return [
    '| Abordagem | Partes válidas | Livres com forma própria | Erros de conta | Erros de tamanho | Chamadas à IA | Custo |',
    '|---|---|---|---|---|---|---|',
    ...linhas,
  ].join('\n');
}

// --- CLI ---------------------------------------------------------------------------

if (ehPrincipal(import.meta.url)) {
  const { soltos: arquivos, opcoes } = lerArgs(process.argv.slice(2), ['--saida']);
  const saida = opcoes.get('--saida');
  const saidaArq = typeof saida === 'string' ? saida : 'resultados/comparativo.md';
  if (arquivos.length === 0) {
    console.error('Uso: comparativo.ts <analise.partes.json ou pasta>... [--saida arquivo.md]');
    process.exit(2);
  }
  // Pastas viram todos os *.partes.json dentro delas (o PowerShell não expande curingas).
  const lista = arquivos.flatMap((a) =>
    statSync(a).isDirectory() ? readdirSync(a).filter((f) => f.endsWith('.partes.json')).sort().map((f) => join(a, f)) : [a],
  );
  const analises = lista.map((arq) => {
    const v = validarAnalise(JSON.parse(readFileSync(arq, 'utf8')));
    if (!v.ok) throw new Error(`${arq}: ${v.erros.join(' ')}`);
    return { nome: basename(arq).replace(/\.partes\.json$/, ''), analise: v.valor };
  });
  const ia = await modeloDoAmbiente();
  if (!ia) console.warn('Sem chave da API: só a abordagem "só primitivas" vai rodar.');
  const rs = await comparar(analises, ia, { salvarProjetos: true });
  const md = [
    `# Comparativo (${new Date().toLocaleDateString('pt-BR')})`,
    '',
    `Bonecos: ${analises.map((a) => a.nome).join(', ')}. Mesma análise de partes para as três abordagens. IA: ${ia?.nome ?? 'nenhuma'}.`,
    '',
    tabelaMarkdown(rs, ia?.preco),
    '',
    '## Por boneco',
    '',
    '| Boneco | Abordagem | Válidas | Livres com forma própria | Erros de conta | Erros de tamanho | Modelo | Tempo | Obs. |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rs.map((r) => `| ${r.boneco} | ${r.abordagem} | ${r.validas}/${r.partes} | ${r.livresComFormaPropria}/${r.livres} | ${r.errosConsistencia} | ${r.errosTamanho} | ${modelosUsados(r.uso) || '—'} | ${(r.ms / 1000).toFixed(1)} s | ${r.observacao ?? ''} |`),
    '',
  ].join('\n');
  mkdirSync(dirname(saidaArq), { recursive: true });
  writeFileSync(saidaArq, md);
  writeFileSync(saidaArq.replace(/\.md$/, '.json'), JSON.stringify(rs, null, 2));
  console.log(md);
  console.log(`Salvo em ${saidaArq}`);
}
