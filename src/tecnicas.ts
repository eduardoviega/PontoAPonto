// Base de técnicas de amigurumi (item 8; aulas 6 e 7).
// Cada técnica é um arquivo em tecnicas/, com cabeçalho no estilo de uma skill (nome, descricao, palavras)
// e um exemplo no formato JSON do projeto. Para cada parte livre, a recuperação compara o nome e a descrição
// da parte com as palavras-chave e devolve só as técnicas que combinam: a IA recebe o conhecimento do ofício
// de que precisa, sem lotar o pedido com a base inteira. É uma recuperação por palavras (sem embeddings):
// a base é pequena e assim a escolha é previsível e testável.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Carreira, Parte } from './tipos.ts';

export const PASTA_TECNICAS = join(dirname(fileURLToPath(import.meta.url)), '..', 'tecnicas');
/** Quantas técnicas vão, no máximo, junto com o pedido de uma parte. */
export const MAX_TECNICAS = 2;

export interface Tecnica {
  nome: string;
  descricao: string;
  palavras: string[];
  /** Texto da técnica (sem o cabeçalho e sem o exemplo). */
  texto: string;
  /** Exemplo no formato do projeto (sem `instrucao`). */
  exemplo: Omit<Carreira, 'instrucao'>[];
}

export const normalizar = (s: string): string =>
  ` ${s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** Lê um arquivo de técnica. Lança erro com o nome do arquivo se o formato estiver errado. */
export function lerTecnica(conteudo: string, arquivo = 'técnica'): Tecnica {
  const m = conteudo.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${arquivo}: falta o cabeçalho entre "---".`);
  const cab = Object.fromEntries(
    m[1]!.split('\n').map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]),
  ) as Record<string, string>;
  if (!cab.nome || !cab.descricao || !cab.palavras) throw new Error(`${arquivo}: o cabeçalho precisa de nome, descricao e palavras.`);
  const corpo = m[2]!;
  const bloco = corpo.match(/```json\n([\s\S]*?)\n```/);
  if (!bloco) throw new Error(`${arquivo}: falta o exemplo em \`\`\`json.`);
  return {
    nome: cab.nome,
    descricao: cab.descricao,
    palavras: cab.palavras.split(',').map((p) => normalizar(p).trim()).filter(Boolean),
    texto: corpo.replace(bloco[0], '').trim(),
    exemplo: JSON.parse(bloco[1]!),
  };
}

let cache: Tecnica[] | undefined;

export function carregarTecnicas(pasta: string = PASTA_TECNICAS): Tecnica[] {
  if (pasta === PASTA_TECNICAS && cache) return cache;
  const lista = existsSync(pasta)
    ? readdirSync(pasta)
        .filter((f) => f.endsWith('.md') && f !== 'LEIAME.md')
        .sort()
        .map((f) => lerTecnica(readFileSync(join(pasta, f), 'utf8'), f))
    : [];
  if (pasta === PASTA_TECNICAS) cache = lista;
  return lista;
}

/** Texto da parte usado na busca: nome, descrição e as marcas que mudam a técnica. */
function textoDaParte(parte: Parte): string {
  return normalizar(
    [parte.nome, parte.tipo === 'livre' ? parte.descricao : '', parte.achatada ? 'achatada' : '', parte.faixas?.length ? 'duas cores' : ''].join(' '),
  );
}

/** Pontuação = quantas palavras-chave da técnica aparecem no texto da parte. */
export function pontuar(t: Tecnica, texto: string): number {
  return t.palavras.filter((p) => texto.includes(` ${p} `)).length;
}

export function escolherTecnicas(parte: Parte, tecnicas: readonly Tecnica[] = carregarTecnicas(), max = MAX_TECNICAS): Tecnica[] {
  const texto = textoDaParte(parte);
  return tecnicas
    .map((t, i) => ({ t, i, pontos: pontuar(t, texto) }))
    .filter((x) => x.pontos > 0)
    .sort((a, b) => b.pontos - a.pontos || a.i - b.i)
    .slice(0, max)
    .map((x) => x.t);
}

/** Bloco que vai no pedido à IA. */
export function textoDasTecnicas(tecnicas: readonly Tecnica[]): string {
  return [
    'Técnicas da base de técnicas de amigurumi que combinam com esta parte. Use o que servir; as regras e o tamanho pedido continuam valendo:',
    ...tecnicas.map((t) => `\n[${t.nome}] ${t.descricao}\n${t.texto}\nExemplo: ${JSON.stringify(t.exemplo)}`),
  ].join('\n');
}
