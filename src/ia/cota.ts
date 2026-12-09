// Registro do uso diário de cada modelo na camada gratuita do Gemini (20 pedidos por dia por modelo).
// Fica em resultados/.cota-gemini.json (fora do git) e zera sozinho quando muda o dia no horário do
// Pacífico, que é quando o Google zera a cota. Conta só os pedidos feitos por este programa.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const LIMITE_DIARIO_PADRAO = 20;
export const ARQUIVO_COTA = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'resultados', '.cota-gemini.json');

interface Registro {
  /** Dia no horário do Pacífico (AAAA-MM-DD). */
  dia: string;
  /** Impressão digital da chave (SHA-256 truncado, nunca a chave): a cota é do projeto da chave. */
  chave?: string;
  usados: Record<string, number>;
  /** Modelos que a API já disse estarem sem cota hoje. */
  esgotados: string[];
}

export const diaDoPacifico = (agora: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(agora);

export interface Cota {
  restantes(modelo: string): number;
  registrarUso(modelo: string): void;
  marcarEsgotado(modelo: string): void;
  resumo(): Record<string, number>;
}

/** Impressão digital curta da chave, para saber se ela mudou sem guardar a chave em disco. */
export const digitalDaChave = (chave: string | undefined): string | undefined =>
  chave ? createHash('sha256').update(chave).digest('hex').slice(0, 12) : undefined;

/** `arquivo: null` guarda só na memória (testes). */
export function abrirCota(opcoes: { arquivo?: string | null; limite?: number; hoje?: () => string; chave?: string } = {}): Cota {
  const arquivo = opcoes.arquivo === undefined ? ARQUIVO_COTA : opcoes.arquivo;
  const limite = opcoes.limite ?? LIMITE_DIARIO_PADRAO;
  const hoje = opcoes.hoje ?? (() => diaDoPacifico());

  const chave = digitalDaChave(opcoes.chave);
  const vazio = (): Registro => ({ dia: hoje(), ...(chave ? { chave } : {}), usados: {}, esgotados: [] });
  let reg: Registro = vazio();
  if (arquivo && existsSync(arquivo)) {
    try {
      reg = JSON.parse(readFileSync(arquivo, 'utf8')) as Registro;
    } catch {
      reg = vazio();
    }
  }
  const atual = (): Registro => {
    if (reg.dia !== hoje() || (chave && reg.chave !== chave)) reg = vazio(); // virou o dia ou trocou a chave: cota nova
    return reg;
  };
  const salvar = (): void => {
    if (!arquivo) return;
    try {
      mkdirSync(dirname(arquivo), { recursive: true });
      writeFileSync(arquivo, JSON.stringify(reg, null, 1));
    } catch {
      /* sem gravar: a cota continua valendo na memória */
    }
  };

  return {
    restantes(modelo) {
      const r = atual();
      return r.esgotados.includes(modelo) ? 0 : Math.max(0, limite - (r.usados[modelo] ?? 0));
    },
    registrarUso(modelo) {
      const r = atual();
      r.usados[modelo] = (r.usados[modelo] ?? 0) + 1;
      salvar();
    },
    marcarEsgotado(modelo) {
      const r = atual();
      if (!r.esgotados.includes(modelo)) r.esgotados.push(modelo);
      salvar();
    },
    resumo() {
      return { ...atual().usados };
    },
  };
}
