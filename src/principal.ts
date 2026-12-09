// Detecta se o módulo foi chamado direto pela linha de comando (equivalente ao `if __name__ == "__main__"`).

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ehPrincipal = (urlDoModulo: string): boolean =>
  !!process.argv[1] && pathToFileURL(resolve(process.argv[1])).href.toLowerCase() === urlDoModulo.toLowerCase();

/** Separa argumentos soltos de opções `--nome valor`. */
export function lerArgs(args: readonly string[], comValor: readonly string[]): { soltos: string[]; opcoes: Map<string, string | true> } {
  const soltos: string[] = [];
  const opcoes = new Map<string, string | true>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith('--')) soltos.push(a);
    else if (comValor.includes(a) && i + 1 < args.length) opcoes.set(a, args[++i]!);
    else opcoes.set(a, true);
  }
  return { soltos, opcoes };
}
