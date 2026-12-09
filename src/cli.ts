// Uso:
//   node --experimental-strip-types src/cli.ts exemplos/urso.partes.json [--json] [--sem-ia]
//   node --experimental-strip-types src/cli.ts --schema
// Lê a análise de partes, valida e roda o pipeline da Junção B: primitivas pelo gerador,
// partes livres pela IA com validador e loop de correção (ou fallback, sem chave ou com --sem-ia),
// montagem e receita final em markdown (ou JSON).

import { readFileSync } from 'node:fs';
import { SCHEMA_ANALISE, validarAnalise } from './schema-partes.ts';
import { gerarProjeto } from './pipeline.ts';
import { custoEmDolares, modeloDoAmbiente } from './ia/cliente.ts';

const args = process.argv.slice(2);

if (args.includes('--schema')) {
  console.log(JSON.stringify(SCHEMA_ANALISE, null, 2));
  process.exit(0);
}

const arquivo = args.find((a) => !a.startsWith('--'));
if (!arquivo) {
  console.error('Uso: cli.ts <analise.json> [--json] [--sem-ia] | --schema');
  process.exit(2);
}

const analise = validarAnalise(JSON.parse(readFileSync(arquivo, 'utf8')));
if (!analise.ok) {
  console.error('Análise inválida:\n- ' + analise.erros.join('\n- '));
  process.exit(1);
}

const ia = args.includes('--sem-ia') ? undefined : await modeloDoAmbiente();
const temLivres = analise.valor.partes.some((p) => p.tipo === 'livre');
if (!ia && temLivres) console.error('(partes livres pelo fallback: sem chave da API ou --sem-ia)');

const projeto = await gerarProjeto(analise.valor, {
  ...(ia ? { ia } : {}),
  aoTerminarParte: (r) => ia && r.tipo === 'livre' && console.error(`  ${r.nome}: ${r.origem} em ${r.tentativas.length} tentativa(s)`),
});

const comErro = projeto.relatorio.filter((r) => r.erros.length);
if (comErro.length) {
  for (const r of comErro) console.error(`Receita "${r.parteId}" não passou no validador:\n- ${r.erros.join('\n- ')}`);
  process.exit(1);
}

if (args.includes('--json')) console.log(JSON.stringify(projeto.receitas, null, 2));
else console.log(projeto.markdown);
if (projeto.uso.chamadas) console.error(`IA (${ia?.nome ?? '?'}): ${projeto.uso.chamadas} chamadas, US$ ${custoEmDolares(projeto.uso, ia?.preco).toFixed(3).replace('.', ',')}`);
