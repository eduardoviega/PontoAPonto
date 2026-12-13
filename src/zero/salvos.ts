// Bonecos gerados pela malha 3D, como a interface os mostra: a nota da conferência receita × malha, a IA que
// gerou e a exclusão de todos os arquivos de um boneco (para gerar de novo com o mesmo nome).

import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nomeValido } from './completo.ts';

export interface Conferencia {
  /** Fração dos pontos da receita a menos de 0,5 cm da malha (0 a 1). */
  nota: number;
  porPeca: Record<string, { nota: number; mediaCm: number }>;
}

export interface InfoMalha {
  conferencia?: Conferencia;
  /** Nome da IA que leu as fotos e marcou as peças (ex.: "Gemini · gemini-4-hydrogen (pago)"). */
  ia?: string;
  /** URL da malha 3D das fotos, separada em peças (em cm, no mesmo lugar da prévia da receita). */
  malha?: string;
}

/** Nome do boneco a partir do nome da receita ("pou-8cm-malha" → "pou-8cm"). */
export const bonecoDaReceita = (nome: string): string => nome.replace(/-malha$/, '');

const lerJSON = (arq: string): unknown => {
  try {
    return existsSync(arq) ? JSON.parse(readFileSync(arq, 'utf8')) : undefined;
  } catch {
    return undefined;
  }
};

/** Malha das fotos separada em peças (malha/pecas.py): cm, frente em +z, base da peça principal na origem. */
export const arquivoMalha = (boneco: string, raiz: string): string => join(raiz, 'resultados', 'malhas', `${boneco}.pecas.glb`);

export function infoMalha(nomeReceita: string, raiz: string): InfoMalha {
  const b = bonecoDaReceita(nomeReceita);
  const conf = lerJSON(join(raiz, 'resultados', 'malhas', `${b}.conferencia.json`)) as Conferencia | undefined;
  const ia = lerJSON(join(raiz, 'resultados', 'malhas', `${b}.ia.json`)) as { ia?: string } | undefined;
  return {
    ...(conf && typeof conf.nota === 'number' ? { conferencia: { nota: conf.nota, porPeca: conf.porPeca ?? {} } } : {}),
    ...(ia?.ia ? { ia: ia.ia } : {}),
    ...(existsSync(arquivoMalha(b, raiz)) ? { malha: `/malhas/${b}.pecas.glb` } : {}),
  };
}

/** Guarda qual IA gerou o boneco (chamado no começo da geração). */
export function registrarIA(boneco: string, ia: string, raiz: string): void {
  writeFileSync(join(raiz, 'resultados', 'malhas', `${boneco}.ia.json`), JSON.stringify({ ia, em: new Date().toISOString() }, null, 1));
}

const escaparRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Apaga tudo de um boneco: fotos, leitura da IA, segmentação, recortes, malha e receita. Só nomes exatos do boneco
 * ("pou-8cm-1.jpg" é do "pou-8cm"; "pou-8cm-2-1.jpg" é do "pou-8cm-2" e fica). Devolve os caminhos apagados.
 */
export function excluirBoneco(boneco: string, raiz: string): string[] {
  if (!nomeValido(boneco)) throw new Error(`Nome inválido: "${boneco}".`);
  const b = escaparRegex(boneco);
  const regras: [string, RegExp][] = [
    ['fotos', new RegExp(`^${b}-\\d+\\.\\w+$`)],
    ['resultados/visao', new RegExp(`^${b}(-malha)?\\.[\\w.-]+$`)],
    ['resultados/piloto', new RegExp(`^${b}\\.[\\w.-]+$`)],
    ['resultados/piloto/mascaras', new RegExp(`^${b}-\\d+\\.png$`)],
    ['resultados/piloto/sam', new RegExp(`^${b}-\\d+$`)],
    ['resultados/malhas', new RegExp(`^${b}\\.[\\w.-]+$`)],
    ['resultados/projetos', new RegExp(`^${b}-malha\\.(json|md)$`)],
  ];
  const apagados: string[] = [];
  for (const [pasta, re] of regras) {
    const dir = join(raiz, pasta);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!re.test(f)) continue;
      rmSync(join(dir, f), { recursive: true, force: true });
      apagados.push(`${pasta}/${f}`);
    }
  }
  // Tira o boneco do resumo das malhas.
  const arqResumo = join(raiz, 'resultados', 'malhas', 'resumo.json');
  const resumo = lerJSON(arqResumo) as Record<string, unknown> | undefined;
  if (resumo && boneco in resumo) {
    delete resumo[boneco];
    writeFileSync(arqResumo, JSON.stringify(resumo, null, 1));
  }
  return apagados;
}
