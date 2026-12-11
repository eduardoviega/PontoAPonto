// Alternativa "do zero", ponta a ponta, para um ou mais bonecos:
//   1. malha 3D a partir das fotos (Hunyuan3D-2mv, nesta máquina), nas duas escolhas de lado; fica a que casa
//      melhor com as fotos (malha.avaliar);
//   2. peças das fotos projetadas na malha (src/zero/rotulos.ts + malha.pecas);
//   3. carreiras medidas pela superfície de cada peça (malha.carreiras);
//   4. receita, montagem e prévia (src/zero/projeto.ts), salvas como "<boneco>-malha";
//   5. conferência 3D × 3D da receita contra a malha (malha.conferir).
// Uso: npm run malha <boneco> [...] [--refazer]   (sem --refazer, reaproveita a malha já gerada)
// Precisa: recorte (npm run recortar), segmentação (npm run segmentar) e máscaras do SAM (npm run sam).

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PY = process.platform === 'win32' ? '.venv-3d/Scripts/python.exe' : '.venv-3d/bin/python';
const PASTA = 'resultados/malhas';

function rodar(cmd: string, args: string[], env: Record<string, string> = {}): string {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 2 ** 20, env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...env } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} falhou:\n${(r.stderr || r.stdout).split('\n').slice(-15).join('\n')}`);
  return r.stdout;
}

const ultimaLinhaJSON = (saida: string): Record<string, unknown> =>
  JSON.parse(saida.trim().split('\n').filter((l) => l.startsWith('{')).at(-1)!);

export interface OpcoesExecutar {
  /** A receita final pede a montagem escrita pela IA (uma chamada). */
  ia?: boolean;
  avisar?: (msg: string) => void;
}

export function executar(boneco: string, refazer: boolean, op: OpcoesExecutar = {}): void {
  const console = { log: (m: unknown) => (op.avisar ?? globalThis.console.log)(String(m)) };
  const glb = join(PASTA, `${boneco}.glb`);
  if (refazer || !existsSync(glb)) {
    const notas: number[] = [];
    for (const [k, trocar] of [[0, false], [1, true]] as const) {
      console.log(`${boneco}: gerando a malha (lados ${trocar ? 'trocados' : 'como vieram'})…`);
      rodar(PY, ['-m', 'malha.gerar', boneco, '--saida', `${boneco}.opcao${k}`, ...(trocar ? ['--trocar-lados'] : [])]);
      const r = ultimaLinhaJSON(rodar(PY, ['-m', 'malha.avaliar', join(PASTA, `${boneco}.opcao${k}.glb`), boneco]));
      notas.push(Number(r.media));
      console.log(`  silhueta contra as fotos: ${Math.round(Number(r.media) * 100)}%`);
    }
    const melhor = notas[1]! > notas[0]! ? 1 : 0;
    copyFileSync(join(PASTA, `${boneco}.opcao${melhor}.glb`), glb);
    copyFileSync(join(PASTA, `${boneco}.opcao${melhor}.json`), join(PASTA, `${boneco}.json`));
  }
  const av = ultimaLinhaJSON(rodar(PY, ['-m', 'malha.avaliar', glb, boneco, '--imagem', join(PASTA, `${boneco}.silhuetas.png`)]));
  console.log(`${boneco}: malha × fotos ${Math.round(Number(av.media) * 100)}% (silhueta)`);
  rodar(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/zero/rotulos.ts', boneco]);
  console.log(rodar(PY, ['-m', 'malha.pecas', boneco]).trim().split('\n').at(-1));
  // Corpo medido das duas formas (carreiras horizontais e linhas de distância pela superfície); fica a receita
  // cujo 3D casa melhor com a malha. Cortes ganham no Patrick (linhas tortas na virilha); linhas no Red e no Pou.
  const medir = (corpo: string): Record<string, unknown> => {
    rodar(PY, ['-m', 'malha.carreiras', boneco], { MALHA_CORPO: corpo });
    rodar(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/zero/projeto.ts', boneco]);
    return ultimaLinhaJSON(rodar(PY, ['-m', 'malha.conferir', boneco]));
  };
  const notas: Record<string, number> = {};
  for (const corpo of ['geodesica', 'cortes']) notas[corpo] = Number(medir(corpo).nota);
  const escolhido = notas.cortes! > notas.geodesica! ? 'cortes' : 'geodesica';
  console.log(`${boneco}: corpo por linhas ${Math.round(notas.geodesica! * 100)}%, por cortes ${Math.round(notas.cortes! * 100)}% → ${escolhido}`);
  console.log(rodar(PY, ['-m', 'malha.carreiras', boneco], { MALHA_CORPO: escolhido }).trim());
  console.log(rodar(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/zero/projeto.ts', boneco, ...(op.ia ? ['--ia'] : [])]).trim());
  const conf = ultimaLinhaJSON(rodar(PY, ['-m', 'malha.conferir', boneco]));
  console.log(`${boneco}: receita × malha ${Math.round(Number(conf.nota) * 100)}% dos pontos a menos de 0,5 cm`);
  const resumo = join(PASTA, 'resumo.json');
  const todos = existsSync(resumo) ? JSON.parse(readFileSync(resumo, 'utf8')) : {};
  todos[boneco] = { silhueta: av.media, porFoto: av.porFoto, corpo: escolhido, conferencia: conf };
  writeFileSync(resumo, JSON.stringify(todos, null, 1));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const refazer = args.includes('--refazer');
  for (const b of args.filter((a) => !a.startsWith('--'))) executar(b, refazer);
}
