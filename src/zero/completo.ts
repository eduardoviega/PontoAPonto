// Alternativa "do zero" de ponta a ponta, para um boneco novo: das fotos à receita com montagem.
//
// Uso: npm run boneco <nome> [--altura 15] [--refazer] [--sem-ia] [--ia gemini|local]
// --ia escolhe a IA da geração inteira (padrão: AMIGURUMI_PROVEDOR do .env, ou o Gemini).
// Fotos: fotos/<nome>-1.jpg … -5.jpg (frente, costas e os dois lados dão a melhor malha; a ordem não importa).
// A altura vem do nome ("gato-12cm" → 12 cm) ou de --altura.
//
// Etapas (cada uma é pulada se o resultado já existe, a não ser com --refazer):
//   1. visão (IA): nomes, cores, detalhes e altura das peças        → resultados/visao/<nome>.partes.json
//   2. recorte do fundo (rembg, nesta máquina)                       → resultados/piloto/mascaras/
//   3. segmentação (IA): vista de cada foto e contorno das peças    → resultados/piloto/<nome>.segmentacao.json
//   4. recorte de cada peça (SAM, nesta máquina)                     → resultados/piloto/sam/
//   5. malha 3D, peças, carreiras, receita, conferência (executar.ts) → projeto "<nome>-malha"
//   6. montagem escrita pela IA (dentro da etapa 5, na receita final)
// São 3 chamadas de IA por boneco (visão, segmentação, montagem); --sem-ia só funciona se 1 e 3 já existirem.

import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { modeloDoAmbiente } from '../ia/cliente.ts';
import { analisarFoto } from '../ia/visao.ts';
import { alturaDoNome, prepararFoto } from '../lote-visao.ts';
import { registrarIA } from './salvos.ts';
import { fotosDe, lerOuSegmentar } from '../piloto/segmentar.ts';
import { executar } from './executar.ts';

export const PY = process.platform === 'win32' ? '.venv-3d/Scripts/python.exe' : '.venv-3d/bin/python';

export interface OpcoesBoneco {
  altura?: number;
  refazer?: boolean;
  semIA?: boolean;
  /** Mensagem de progresso (o servidor repassa para a tela). */
  avisar?: (msg: string) => void;
}

function python(script: string, args: string[]): void {
  const r = spawnSync(PY, [script, ...args], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  if (r.status !== 0) throw new Error(`${script} falhou:\n${(r.stderr || r.stdout).split('\n').slice(-10).join('\n')}`);
}

/** Nome aceito: letras minúsculas, números e hífens (vira nome de arquivo e endereço na interface). */
export const nomeValido = (nome: string): boolean => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(nome);

export async function bonecoCompleto(nome: string, op: OpcoesBoneco = {}): Promise<void> {
  const avisar = op.avisar ?? ((m: string) => console.log(m));
  if (!nomeValido(nome)) throw new Error(`Nome "${nome}" inválido: use letras minúsculas, números e hífens (ex.: gato-12cm).`);
  const fotos = existsSync('fotos') ? fotosDe(nome) : [];
  if (!fotos.length) throw new Error(`Nenhuma foto encontrada: coloque fotos/${nome}-1.jpg, fotos/${nome}-2.jpg… (até 5).`);
  if (fotos.length < 3) avisar(`Atenção: só ${fotos.length} foto(s). Com frente, costas e os dois lados a malha 3D fica bem mais fiel.`);
  const altura = op.altura ?? alturaDoNome(nome, 15);
  const ia = op.semIA ? undefined : await modeloDoAmbiente();
  if (!op.semIA && !ia) throw new Error('Sem IA: o provedor escolhido (AMIGURUMI_PROVEDOR) não tem chave no .env. Use --sem-ia só se a visão e a segmentação já existirem.');
  if (ia) {
    avisar(`IA desta geração: ${ia.nome}`);
    mkdirSync('resultados/malhas', { recursive: true });
    registrarIA(nome, ia.nome ?? 'IA', '.');
  }

  // 1. Visão: o que é cada peça (nome, cor, detalhes) e a altura de verdade.
  const arqVisao = join('resultados/visao', `${nome}.partes.json`);
  if (op.refazer || !existsSync(arqVisao)) {
    if (!ia) throw new Error(`Falta ${arqVisao} e a IA está desligada.`);
    avisar(`1/5 Visão: a IA lê as ${fotos.length} foto(s)…`);
    const imagens = await Promise.all(fotos.map(prepararFoto));
    const r = await analisarFoto(ia, { imagens, alturaTotalCm: altura });
    mkdirSync('resultados/visao', { recursive: true });
    writeFileSync(arqVisao, JSON.stringify(r.analise, null, 2));
    writeFileSync(join('resultados/visao', `${nome}.bruta.json`), JSON.stringify(r.bruta, null, 2));
    avisar(`   ${r.analise.partes.length} peças: ${r.analise.partes.map((p) => p.nome).join(', ')}.`);
  } else avisar('1/5 Visão: já feita.');

  // 2. Recorte do fundo.
  const mascaras = 'resultados/piloto/mascaras';
  const faltaRecorte = fotos.some((f) => !existsSync(join(mascaras, f.replace(/^fotos[\\/]/, '').replace(/\.\w+$/, '.png'))));
  if (op.refazer || faltaRecorte) {
    avisar('2/5 Recorte do fundo (rembg)…');
    python('scripts/recortar.py', [nome]);
  } else avisar('2/5 Recorte do fundo: já feito.');

  // 3. Segmentação: vista de cada foto e contorno de cada peça.
  const arqSeg = join('resultados/piloto', `${nome}.segmentacao.json`);
  if ((op.refazer || !existsSync(arqSeg)) && !ia) throw new Error(`Falta ${arqSeg} e a IA está desligada.`);
  avisar(existsSync(arqSeg) && !op.refazer ? '3/5 Segmentação: já feita.' : '3/5 Segmentação: a IA marca as peças em cada foto…');
  const seg = await lerOuSegmentar(nome, op.refazer);
  const vistas = seg.fotos.map((f) => f.vista).join(', ');
  avisar(`   vistas: ${vistas}.`);
  if (!seg.fotos.some((f) => f.vista === 'frente')) avisar('Atenção: nenhuma foto foi reconhecida como de frente; a malha usa a primeira.');

  // 4. Recorte de cada peça (SAM).
  const pastaSam = 'resultados/piloto/sam';
  const faltaSam = !existsSync(pastaSam) || !readdirSync(pastaSam).some((d) => d.startsWith(`${nome}-`));
  if (op.refazer || faltaSam) {
    avisar('4/5 Recorte das peças (SAM)…');
    python('scripts/sam.py', [nome]);
  } else avisar('4/5 Recorte das peças: já feito.');

  // 5. Malha 3D e receita (a montagem é escrita pela IA na receita final).
  avisar('5/5 Malha 3D, carreiras e receita (pode levar alguns minutos)…');
  executar(nome, !!op.refazer, { ia: !!ia, avisar });
  avisar(`Pronto: receita salva como "${nome}-malha".`);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const nome = args.find((a) => !a.startsWith('--') && !['--altura', '--ia'].includes(args[args.indexOf(a) - 1] ?? ''));
  const i = args.indexOf('--altura');
  const altura = i >= 0 ? Number(args[i + 1]) : undefined;
  const j = args.indexOf('--ia');
  if (!nome || (j >= 0 && !['gemini', 'local', 'ollama'].includes(args[j + 1] ?? ''))) {
    console.error('Uso: npm run boneco <nome> [--altura 15] [--refazer] [--sem-ia] [--ia gemini|local]');
    process.exit(2);
  }
  // Vale para todas as etapas (a segmentação abre a IA por conta própria).
  if (j >= 0) process.env.AMIGURUMI_PROVEDOR = args[j + 1] === 'gemini' ? 'gemini' : 'ollama';
  try {
    await bonecoCompleto(nome, {
      ...(altura && altura > 0 ? { altura } : {}), refazer: args.includes('--refazer'), semIA: args.includes('--sem-ia'),
    });
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
