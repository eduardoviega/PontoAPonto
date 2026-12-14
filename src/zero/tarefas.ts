// Tarefas da alternativa "do zero" disparadas pela interface: salva as fotos e roda src/zero/completo.ts num
// processo separado (a malha 3D ocupa a GPU por alguns minutos). Uma tarefa por vez; o progresso fica em memória.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Imagem, Provedor } from '../ia/cliente.ts';
import { PASTA_FOTOS, RAIZ } from '../projetos.ts';
import { nomeValido } from './completo.ts';
import { excluirBoneco } from './salvos.ts';

export type EstadoTarefa = 'rodando' | 'pronto' | 'erro';

export interface Tarefa {
  nome: string;
  estado: EstadoTarefa;
  linhas: string[];
  inicio: number;
  fim?: number;
  erro?: string;
  /** Para retomar depois de um erro com as mesmas escolhas. */
  alturaCm: number;
  provedor?: Provedor;
}

const tarefas = new Map<string, Tarefa>();

export const tarefaDe = (nome: string): Tarefa | undefined => tarefas.get(nome);
export const tarefaRodando = (): Tarefa | undefined => [...tarefas.values()].find((t) => t.estado === 'rodando');

export class ErroTarefa extends Error {
  readonly status: number;
  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.status = status;
  }
}

/** Salva as fotos como fotos/<nome>-1.jpg … (JPEG, já giradas pela orientação da câmera). */
export async function salvarFotos(nome: string, imagens: readonly Imagem[], pasta = PASTA_FOTOS): Promise<string[]> {
  mkdirSync(pasta, { recursive: true });
  const saida: string[] = [];
  for (const [i, img] of imagens.entries()) {
    const arq = join(pasta, `${nome}-${i + 1}.jpg`);
    await sharp(Buffer.from(img.base64, 'base64')).rotate().jpeg({ quality: 92 }).toFile(arq);
    saida.push(arq);
  }
  return saida;
}

/** O boneco já tem receita gerada pela malha (aparece em "Resultados salvos")? */
export function receitaSalva(nome: string, raiz = RAIZ): boolean {
  return existsSync(join(raiz, 'resultados', 'projetos', `${nome}-malha.json`));
}

export function fotosExistem(nome: string, pasta = PASTA_FOTOS): boolean {
  return existsSync(pasta) && readdirSync(pasta).some((f) => f.startsWith(`${nome}-`) && /^\d+\.\w+$/.test(f.slice(nome.length + 1)));
}

/**
 * Começa a tarefa: valida, salva as fotos e roda o fluxo completo. Lança ErroTarefa (com o status HTTP) quando não
 * dá para começar.
 */
export async function iniciarTarefa(nome: string, alturaCm: number, imagens: readonly Imagem[], provedor?: Provedor): Promise<Tarefa> {
  if (!nomeValido(nome)) throw new ErroTarefa(400, 'Nome inválido: use letras minúsculas, números e hífens (ex.: gato-12cm).');
  if (!(alturaCm > 0 && alturaCm <= 200)) throw new ErroTarefa(400, 'Informe a altura desejada em cm (entre 1 e 200).');
  const outra = tarefaRodando();
  if (outra) throw new ErroTarefa(409, `Já há uma malha sendo gerada ("${outra.nome}"). Espere terminar.`);
  if (receitaSalva(nome)) {
    throw new ErroTarefa(409, `Já existe um boneco salvo com o nome "${nome}". Escolha outro nome ou exclua o salvo em "Resultados salvos".`);
  }
  // Sem receita salva, o que houver com esse nome (fotos antigas, etapas de uma geração que não terminou) é trocado
  // pelas fotos novas: sobras de outras fotos seriam puladas como "etapas prontas" e misturariam os dois bonecos.
  if (fotosExistem(nome)) excluirBoneco(nome, RAIZ);
  await salvarFotos(nome, imagens);
  return rodar(nome, alturaCm, provedor);
}

/**
 * Tenta de novo uma geração que deu erro (resposta da IA cortada, modelo sobrecarregado), com as fotos já salvas e as
 * mesmas escolhas. As etapas que já terminaram ficam salvas e são puladas: só a que falhou (e as seguintes) rodam.
 */
export function retomarTarefa(nome: string): Tarefa {
  const anterior = tarefas.get(nome);
  if (!anterior) throw new ErroTarefa(404, `Nenhuma geração de "${nome}" para tentar de novo. Envie as fotos de novo.`);
  if (anterior.estado !== 'erro') throw new ErroTarefa(409, `A geração de "${nome}" não terminou com erro.`);
  const outra = tarefaRodando();
  if (outra) throw new ErroTarefa(409, `Já há uma malha sendo gerada ("${outra.nome}"). Espere terminar.`);
  if (!fotosExistem(nome)) throw new ErroTarefa(404, `As fotos de "${nome}" não estão mais salvas. Envie de novo.`);
  return rodar(nome, anterior.alturaCm, anterior.provedor);
}

function rodar(nome: string, alturaCm: number, provedor?: Provedor): Tarefa {
  const t: Tarefa = { nome, estado: 'rodando', linhas: [], inicio: Date.now(), alturaCm, ...(provedor ? { provedor } : {}) };
  tarefas.set(nome, t);
  const filho = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/zero/completo.ts', nome, '--altura', String(alturaCm)], {
    cwd: RAIZ,
    // O provedor escolhido vale para o processo inteiro (todas as etapas com IA usam o mesmo).
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', HF_HUB_OFFLINE: process.env.HF_HUB_OFFLINE ?? '1', ...(provedor ? { AMIGURUMI_PROVEDOR: provedor } : {}) },
  });
  let resto = '';
  const receber = (dado: Buffer): void => {
    const texto = resto + dado.toString('utf8');
    const partes = texto.split(/\r?\n/);
    resto = partes.pop() ?? '';
    // Linhas em JSON (resumos internos das etapas) não vão para a tela.
    for (const l of partes) if (l.trim() && !l.startsWith('{')) t.linhas.push(l);
  };
  filho.stdout.on('data', receber);
  filho.stderr.on('data', receber);
  filho.on('close', (codigo) => {
    if (resto.trim() && !resto.startsWith('{')) t.linhas.push(resto);
    t.fim = Date.now();
    t.estado = codigo === 0 ? 'pronto' : 'erro';
    if (codigo !== 0) t.erro = t.linhas.at(-1) ?? `O processo terminou com código ${codigo}.`;
  });
  return t;
}
