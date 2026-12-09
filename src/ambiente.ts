// Lê o arquivo .env da raiz do projeto (chaves da API e configurações), com o leitor que já vem no Node.
// O .env fica fora do git (.gitignore); o modelo para copiar é o .env.example.
// Variáveis já definidas no terminal têm prioridade sobre o arquivo.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const ARQUIVO_ENV = join(dirname(fileURLToPath(import.meta.url)), '..', '.env');

/** Carrega o .env (uma vez por caminho). Devolve os nomes das variáveis que vieram do arquivo. */
const carregados = new Set<string>();
export function carregarEnv(arquivo: string = ARQUIVO_ENV): string[] {
  if (carregados.has(arquivo) || !existsSync(arquivo)) return [];
  carregados.add(arquivo);
  const valores = parseEnv(readFileSync(arquivo, 'utf8'));
  const usados: string[] = [];
  for (const [nome, valor] of Object.entries(valores)) {
    if (process.env[nome] === undefined && valor !== '') {
      process.env[nome] = valor;
      usados.push(nome);
    }
  }
  return usados;
}
