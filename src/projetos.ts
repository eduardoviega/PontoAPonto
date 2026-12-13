// Projetos salvos: o resultado completo da Junção B para cada boneco (receitas, validação, montagem,
// prévia 3D e markdown), para abrir na interface sem chamar a IA de novo.
//
//   resultados/projetos/<nome>.json   ← lido pela interface (seção "Resultados salvos")
//   resultados/projetos/<nome>.md     ← a receita em markdown
//
// Uso: npm run projetos [-- --refazer]
// Gera o projeto de cada análise em exemplos/ e resultados/visao/ que ainda não tem um. Retomável: se a cota
// diária acabar no meio de um boneco, o projeto incompleto NÃO é salvo e fica para a próxima rodada.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AnalisePartes } from './tipos.ts';
import { validarAnalise } from './schema-partes.ts';
import { gerarProjeto } from './pipeline.ts';
import { montarPrevia } from './previa.ts';
import { diagnosticar } from './diagnostico.ts';
import type { Projeto } from './pipeline.ts';
import { modeloDoAmbiente, modelosUsados } from './ia/cliente.ts';
import { listarBonecos } from './lote-visao.ts';
import { ehPrincipal, lerArgs } from './principal.ts';

export const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PASTA_PROJETOS = join(RAIZ, 'resultados', 'projetos');
export const PASTA_FOTOS = join(RAIZ, 'fotos');
const FONTES_ANALISES = [join(RAIZ, 'exemplos'), join(RAIZ, 'resultados', 'visao')];
/**
 * Exemplos internos que não entram em "Resultados salvos" (o urso serve aos testes e ao ?demo; o coelho, feito à mão
 * sem fotos, serve ao comparativo e aos testes). O comparativo recebe os arquivos pelo caminho e continua com eles.
 */
const OCULTOS = new Set(['urso', 'coelho']);

export interface ProjetoSalvo {
  nome: string;
  geradoEm: string;
  /** Caminhos das fotos relativos a fotos/ (vazio para os exemplos feitos à mão). */
  fotos: string[];
  analise: AnalisePartes;
  projeto: Projeto;
  /** Resposta bruta da visão (só ao ler; vem de resultados/visao/<nome>.bruta.json). */
  bruta?: unknown;
}

/** Análises disponíveis (exemplos e as geradas pelas fotos), por nome do boneco. */
export function listarAnalises(): { nome: string; arquivo: string }[] {
  const saida: { nome: string; arquivo: string }[] = [];
  for (const pasta of FONTES_ANALISES) {
    if (!existsSync(pasta)) continue;
    for (const f of readdirSync(pasta).sort()) {
      const nome = basename(f, '.partes.json');
      if (f.endsWith('.partes.json') && !OCULTOS.has(nome)) saida.push({ nome, arquivo: join(pasta, f) });
    }
  }
  return saida;
}

export function lerAnalise(arquivo: string): AnalisePartes {
  const v = validarAnalise(JSON.parse(readFileSync(arquivo, 'utf8')));
  if (!v.ok) throw new Error(`${arquivo}: ${v.erros.join(' ')}`);
  return v.valor;
}

/** Fotos do boneco em fotos/ (mesmo agrupamento do lote), como caminhos relativos. */
export function fotosDoBoneco(nome: string): string[] {
  if (!existsSync(PASTA_FOTOS)) return [];
  // Versão medida pelo piloto ("<boneco>-medido") ou na malha 3D ("<boneco>-malha") usa as fotos do boneco original.
  const original = nome.replace(/-(medido|malha)$/, '');
  const b = listarBonecos(PASTA_FOTOS).bonecos.find((x) => x.nome === original);
  return b ? b.arquivos.map((f) => relative(PASTA_FOTOS, f).replace(/\\/g, '/')) : [];
}

/** Uma parte livre caiu na forma básica porque a cota acabou (e não porque a IA errou)? */
export const faltouCota = (p: Projeto): boolean =>
  p.relatorio.some((r) => r.tentativas.some((t) => t.falha && /DIÁRIO|sem cota/i.test(t.falha)));

export function salvarProjeto(nome: string, analise: AnalisePartes, projeto: Projeto, pasta: string = PASTA_PROJETOS): string {
  mkdirSync(pasta, { recursive: true });
  const salvo: ProjetoSalvo = { nome, geradoEm: new Date().toISOString(), fotos: fotosDoBoneco(nome), analise, projeto };
  const arquivo = join(pasta, `${nome}.json`);
  writeFileSync(arquivo, JSON.stringify(salvo));
  writeFileSync(join(pasta, `${nome}.md`), projeto.markdown);
  return arquivo;
}

export function lerProjetoSalvo(nome: string, pasta: string = PASTA_PROJETOS): ProjetoSalvo | undefined {
  const arquivo = join(pasta, `${nome}.json`);
  if (!existsSync(arquivo)) return undefined;
  const salvo = JSON.parse(readFileSync(arquivo, 'utf8')) as ProjetoSalvo;
  // Projetos da malha salvos antes de fotosDoBoneco reconhecer "-malha" vieram sem fotos.
  if (!salvo.fotos?.length) salvo.fotos = fotosDoBoneco(nome);
  // A prévia 3D é recalculada das receitas salvas: melhorias na prévia valem para projetos antigos, sem chamar a IA.
  // Projeto medido na malha 3D (peças com encaixes) não: a prévia salva já tem os acertos medidos (aplique e
  // detalhes colados no corpo, peça achatada presa pelo encaixe), que montarPrevia sozinho não refaz.
  if (!salvo.analise.partes.some((p) => p.encaixes?.length)) {
    salvo.projeto.previa = montarPrevia(salvo.analise.partes, salvo.projeto.receitas, salvo.analise.detalhes ?? []);
  }
  // O diagnóstico também é recalculado, com a resposta bruta da visão quando ela foi guardada.
  const arqBruta = join(RAIZ, 'resultados', 'visao', `${nome}.bruta.json`);
  salvo.bruta = existsSync(arqBruta) ? JSON.parse(readFileSync(arqBruta, 'utf8')) : undefined;
  salvo.projeto.diagnostico = diagnosticar(salvo.analise, salvo.projeto, salvo.bruta);
  return salvo;
}

if (ehPrincipal(import.meta.url)) {
  const { opcoes } = lerArgs(process.argv.slice(2), []);
  const refazer = opcoes.has('--refazer');
  const ia = await modeloDoAmbiente();
  if (!ia) console.warn('Sem chave da API: as partes livres usam a forma básica (projetos "só primitivas").');

  for (const { nome, arquivo } of listarAnalises()) {
    if (!refazer && existsSync(join(PASTA_PROJETOS, `${nome}.json`))) {
      console.log(`${nome}: já tem projeto (pulando)`);
      continue;
    }
    const analise = lerAnalise(arquivo);
    const livres = analise.partes.filter((p) => p.tipo === 'livre').length;
    ia?.reservar?.(1 + 3 * livres);
    process.stdout.write(`${nome} (${livres} partes livres)… `);
    const p = await gerarProjeto(analise, { ...(ia ? { ia } : {}), titulo: `${nome} (${String(analise.alturaTotalCm).replace('.', ',')} cm)` });
    if (faltouCota(p)) {
      console.log('a cota diária acabou no meio; o projeto fica para a próxima rodada (por volta das 5h).');
      break;
    }
    salvarProjeto(nome, analise, p);
    const porIA = p.relatorio.filter((r) => r.origem === 'ia').length;
    console.log(`salvo (${porIA}/${livres} livres pela IA${p.uso.chamadas ? `; ${modelosUsados(p.uso)}` : ''})`);
  }
}
