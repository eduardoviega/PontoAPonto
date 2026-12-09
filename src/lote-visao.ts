// Roda a etapa de visão num lote de fotos (o conjunto de ~15 bonecos de teste).
// Cada boneco pode ter UMA foto ou ATÉ 5 fotos, de duas formas:
//
//   fotos/gato-12cm.jpg                ← boneco com uma foto
//   fotos/red-15cm-1.jpg … -5.jpg      ← mesmo nome com -1, -2… no fim = um boneco com várias fotos
//   fotos/urso-15cm/frente.jpg         ← ou uma subpasta por boneco
//
// As fotos são reduzidas para no máximo 1600 px (JPEG) antes de ir para a IA: fotos de celular
// (ex.: 2992 px, ~2,7 MB) somariam ~18 MB por boneco, perto do limite de envio do Gemini.
//
// A altura vem do nome do arquivo ou da subpasta ("urso-15cm" → 15 cm); sem ela, usa --altura (padrão 15).
// Para cada boneco salva <saida>/<nome>.partes.json (entrada do comparativo) e escreve um resumo.
//
// Uso: node --experimental-strip-types src/lote-visao.ts fotos/ [--altura 15] [--saida resultados/visao] [--refazer]
// Bonecos que já têm <nome>.partes.json na saída são pulados (a cota gratuita é de 20 pedidos por dia).

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { ErroLimiteDiario } from './ia/gemini.ts';
import sharp from 'sharp';
import { extname, join, basename } from 'node:path';
import { MAX_FOTOS, analisarFoto } from './ia/visao.ts';
import { custoEmDolares, modeloDoAmbiente, modelosUsados, somarUso, usoZero } from './ia/cliente.ts';
import type { Imagem, TipoImagem } from './ia/cliente.ts';
import { ehPrincipal, lerArgs } from './principal.ts';

const TIPO: Record<string, TipoImagem> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };
const LADO_MAX = 1600;

/** Lê a foto já girada pela orientação da câmera (EXIF) e reduzida para no máximo LADO_MAX px, em JPEG. */
export async function prepararFoto(arquivo: string): Promise<Imagem> {
  const dados = await sharp(arquivo).rotate().resize(LADO_MAX, LADO_MAX, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  return { base64: dados.toString('base64'), tipo: 'image/jpeg' };
}

export interface Boneco {
  nome: string;
  arquivos: string[];
}

const ehImagem = (f: string): boolean => !!TIPO[extname(f).toLowerCase()];

/** "red-15cm-3" → "red-15cm" (número de 1 ou 2 dígitos no fim, depois de -, _ ou espaço). */
const semNumeroFinal = (nome: string): string | undefined => nome.match(/^(.+?)[-_ ]\(?(\d{1,2})\)?$/)?.[1];

/**
 * Subpastas = um boneco com as fotos dela. Arquivos soltos com o mesmo nome e um número no fim
 * (red-15cm-1, red-15cm-2…) = um boneco; os demais arquivos soltos = um boneco por foto.
 */
export function listarBonecos(pasta: string): { bonecos: Boneco[]; avisos: string[] } {
  const bonecos: Boneco[] = [];
  const avisos: string[] = [];
  const limitar = (nome: string, fotos: string[]): string[] => {
    if (fotos.length > MAX_FOTOS) avisos.push(`${nome}: ${fotos.length} fotos; só as ${MAX_FOTOS} primeiras (em ordem) serão usadas.`);
    return fotos.slice(0, MAX_FOTOS);
  };
  const soltas: string[] = [];
  for (const item of readdirSync(pasta).sort()) {
    const caminho = join(pasta, item);
    if (statSync(caminho).isDirectory()) {
      const fotos = readdirSync(caminho).filter(ehImagem).sort().map((f) => join(caminho, f));
      if (fotos.length) bonecos.push({ nome: item, arquivos: limitar(item, fotos) });
    } else if (ehImagem(item)) soltas.push(item);
  }
  const grupos = new Map<string, string[]>();
  for (const f of soltas) {
    const base = semNumeroFinal(basename(f, extname(f)));
    if (base) grupos.set(base, [...(grupos.get(base) ?? []), f]);
  }
  const usadas = new Set<string>();
  for (const [base, fotos] of grupos) {
    if (fotos.length < 2) continue; // "boneco-2.jpg" sozinho continua sendo um boneco com esse nome
    const ordem = (f: string): number => Number(basename(f, extname(f)).match(/(\d{1,2})\)?$/)?.[1]);
    fotos.sort((a, b) => ordem(a) - ordem(b)).forEach((f) => usadas.add(f));
    bonecos.push({ nome: base, arquivos: limitar(base, fotos.map((f) => join(pasta, f))) });
  }
  for (const f of soltas) if (!usadas.has(f)) bonecos.push({ nome: basename(f, extname(f)), arquivos: [join(pasta, f)] });
  bonecos.sort((a, b) => a.nome.localeCompare(b.nome));
  return { bonecos, avisos };
}

export const alturaDoNome = (nome: string, padrao: number): number =>
  Number(nome.match(/(\d+(?:[.,]\d+)?)\s*cm/i)?.[1]?.replace(',', '.') ?? padrao);

if (ehPrincipal(import.meta.url)) {
  const { soltos, opcoes } = lerArgs(process.argv.slice(2), ['--altura', '--saida'])
  const refazer = opcoes.has('--refazer');;
  const pasta = soltos[0];
  if (!pasta) {
    console.error('Uso: lote-visao.ts <pasta-de-fotos> [--altura 15] [--saida resultados/visao]');
    process.exit(2);
  }
  const ia = await modeloDoAmbiente();
  if (!ia) {
    console.error('Nenhuma chave encontrada: preencha GEMINI_API_KEY no arquivo .env (modelo em .env.example).');
    process.exit(1);
  }
  const alturaPadrao = Number(opcoes.get('--altura') ?? 15);
  const saida = String(opcoes.get('--saida') ?? 'resultados/visao');
  mkdirSync(saida, { recursive: true });

  const { bonecos: todos, avisos } = listarBonecos(pasta);
  // Retomável: bonecos já analisados não gastam cota de novo (a camada gratuita tem 20 pedidos por dia).
  const jaFeitos = todos.filter((b) => !refazer && existsSync(join(saida, `${b.nome}.partes.json`)));
  const bonecos = todos.filter((b) => !jaFeitos.includes(b));
  if (jaFeitos.length) console.log(`Já analisados (pulando; use --refazer para repetir): ${jaFeitos.map((b) => b.nome).join(', ')}`);
  if (todos.length && bonecos.length === 0) {
    console.log('Nada novo para analisar.');
    process.exit(0);
  }
  for (const a of avisos) console.warn(`Aviso: ${a}`);
  if (bonecos.length === 0) {
    console.error(`Nenhuma foto em ${pasta}. Coloque arquivos .jpg/.png/.webp soltos ou uma subpasta por boneco.`);
    process.exit(1);
  }

  // O resumo acumula entre rodadas (o lote é retomável): uma linha por boneco, a mais recente vale.
  const arqLinhas = join(saida, 'resumo.json');
  const linhasPorBoneco: Record<string, string> = existsSync(arqLinhas) ? JSON.parse(readFileSync(arqLinhas, 'utf8')) : {};
  let usoTotal = usoZero();
  for (const b of bonecos) {
    const altura = alturaDoNome(b.nome, alturaPadrao);
    const imagens: Imagem[] = await Promise.all(b.arquivos.map(prepararFoto));
    process.stdout.write(`${b.nome} (${b.arquivos.length} foto${b.arquivos.length > 1 ? 's' : ''}, ${altura} cm)… `);
    const inicio = Date.now();
    ia.reservar?.(3); // até 3 tentativas no mesmo modelo
    try {
      const r = await analisarFoto(ia, { imagens, alturaTotalCm: altura });
      usoTotal = somarUso(usoTotal, r.uso);
      writeFileSync(join(saida, `${b.nome}.partes.json`), JSON.stringify(r.analise, null, 2));
      // Resposta da IA antes da conversão, para o diagnóstico por etapa.
      writeFileSync(join(saida, `${b.nome}.bruta.json`), JSON.stringify(r.bruta, null, 2));
      const ps = r.analise.partes;
      const conf = ps.reduce((t, p) => t + p.confianca, 0) / ps.length;
      const baixas = ps.filter((p) => p.confianca < 0.6).length;
      const livres = ps.filter((p) => p.tipo === 'livre').length;
      linhasPorBoneco[b.nome] = `| ${b.nome} | ${b.arquivos.length} | ${ps.length} | ${livres} | ${r.tentativas} | ${conf.toFixed(2).replace('.', ',')} | ${baixas} | ${modelosUsados(r.uso)} | ${((Date.now() - inicio) / 1000).toFixed(1)} s | |`;
      console.log(`${ps.length} partes, ${r.tentativas} tentativa(s)`);
    } catch (e) {
      const msg = e instanceof Error ? e.message.split('\n')[0] : String(e);
      usoTotal = somarUso(usoTotal, (e as { uso?: typeof usoTotal }).uso ?? usoZero());
      linhasPorBoneco[b.nome] = `| ${b.nome} | ${b.arquivos.length} | — | — | — | — | — | — | ${((Date.now() - inicio) / 1000).toFixed(1)} s | ${msg} |`;
      console.log(`falhou: ${msg}`);
      if (e instanceof ErroLimiteDiario) {
        console.log('Parando o lote: sem cota hoje. Rode "npm run visao" de novo depois; os bonecos prontos serão pulados.');
        break;
      }
    }
  }
  writeFileSync(arqLinhas, JSON.stringify(linhasPorBoneco, null, 1));
  const nomes = todos.map((b) => b.nome).filter((n) => linhasPorBoneco[n]);
  const ok = nomes.filter((n) => existsSync(join(saida, `${n}.partes.json`))).length;
  const md = [
    `# Visão → JSON: ${todos.length} bonecos (${ia.nome ?? 'IA'})`,
    '',
    `${ok} de ${todos.length} análises válidas · nesta rodada: ${usoTotal.chamadas} chamadas, US$ ${custoEmDolares(usoTotal, ia.preco).toFixed(2).replace('.', ',')}`,
    '',
    '| Boneco | Fotos | Partes | Livres | Tentativas | Confiança média | Partes com confiança < 0,6 | Modelo | Tempo | Erro |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...nomes.map((n) => linhasPorBoneco[n]!),
    '',
    `Próximo passo: revisar as análises em ${saida}/ e rodar o comparativo com elas.`,
    '',
  ].join('\n');
  writeFileSync(join(saida, 'resumo.md'), md);
  console.log('\n' + md);
}
