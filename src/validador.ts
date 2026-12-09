// Validador completo da Junção B: consistência (aritmética) + forma/tamanho.
// É o que roda no loop de correção da IA: os erros voltam para ela como texto.

import type { Parte, Receita } from './tipos.ts';
import { validarConsistencia } from './consistencia.ts';
import { validarTamanho } from './tamanho.ts';
import type { OpcoesTamanho } from './tamanho.ts';

export function validarReceita(receita: Receita, parte: Parte, opcoes: OpcoesTamanho = {}): string[] {
  const erros = validarConsistencia(receita.carreiras);
  // Se a conta não fecha, as medidas não fazem sentido: primeiro a IA corrige a aritmética.
  if (erros.length) return erros;
  return validarTamanho(receita, parte, opcoes);
}
