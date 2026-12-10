// Piloto: segmenta as fotos de um boneco (1 chamada de IA) e desenha os contornos por cima das fotos para conferir.
// Uso: node --experimental-strip-types src/piloto/segmentar.ts red-15cm [--refazer]
// Saída: resultados/piloto/<boneco>.segmentacao.json e <boneco>.contornos.jpg

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { modeloDoAmbiente } from '../ia/cliente.ts';
import { prepararFoto } from '../lote-visao.ts';
import type { AnalisePartes } from '../tipos.ts';
import { converterSegmentacao, segmentarFotos, type Segmentacao } from './segmentacao.ts';
import { carregarMascaras } from './particao.ts';

export const PASTA_PILOTO = 'resultados/piloto';
const CORES = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45', '#9a6324', '#469990'];

export const fotosDe = (boneco: string): string[] =>
  readdirSync('fotos').filter((f) => f.startsWith(`${boneco}-`) && /\.(jpe?g|png|webp)$/i.test(f)).sort().map((f) => join('fotos', f));

/** Segmentação do boneco (da IA, salva) com as máscaras do recorte automático, quando houver. */
export async function lerOuSegmentar(boneco: string, refazer = false): Promise<Segmentacao> {
  const seg = await lerOuSegmentarSoIA(boneco, refazer);
  await carregarMascaras(seg, boneco);
  return seg;
}

async function lerOuSegmentarSoIA(boneco: string, refazer: boolean): Promise<Segmentacao> {
  const arquivo = join(PASTA_PILOTO, `${boneco}.segmentacao.json`);
  if (!refazer && existsSync(arquivo)) return converterSegmentacao(JSON.parse(readFileSync(arquivo, 'utf8')));
  const ia = await modeloDoAmbiente();
  if (!ia) throw new Error('Sem chave de IA no .env.');
  const analise: AnalisePartes = JSON.parse(readFileSync(join('resultados/visao', `${boneco}.partes.json`), 'utf8'));
  const imagens = await Promise.all(fotosDe(boneco).map(prepararFoto));
  const r = await segmentarFotos(ia, imagens, analise);
  mkdirSync(PASTA_PILOTO, { recursive: true });
  writeFileSync(arquivo, JSON.stringify(r.bruta, null, 1));
  console.log(`${boneco}: segmentação salva (${r.uso.chamadas} chamada(s), ${r.uso.tokensEntrada} tokens de entrada).`);
  return r.segmentacao;
}

/** Folha com as fotos e os contornos (boneco em branco tracejado, cada parte numa cor). */
export async function desenharContornos(boneco: string, seg: Segmentacao): Promise<string> {
  const lado = 360;
  const ids = [...new Set(seg.fotos.flatMap((f) => f.partes.map((p) => p.id)))];
  const fotos = fotosDe(boneco);
  const quadros = await Promise.all(fotos.map(async (arq, i) => {
    const f = seg.fotos.find((x) => x.indice === i + 1);
    const pol = (pts: [number, number][], cor: string, extra = '') =>
      `<polygon points="${pts.map(([x, y]) => `${(x * lado) / 1000},${(y * lado) / 1000}`).join(' ')}" fill="${cor}" stroke="${cor}" stroke-width="2" ${extra || 'fill-opacity="0.25"'}/>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}">
      ${f ? pol(f.boneco, '#ffffff', 'stroke-dasharray="6 4" fill-opacity="0"') : ''}
      ${(f?.partes ?? []).map((p) => pol(p.pontos, CORES[ids.indexOf(p.id) % CORES.length]!)).join('')}
      ${(f?.detalhes ?? []).map((d) => pol(d.pontos, '#00ffff', 'fill-opacity="0.15" stroke-dasharray="3 2"')).join('')}
      <rect x="0" y="0" width="${lado}" height="22" fill="#000" fill-opacity="0.6"/>
      <text x="6" y="16" font-family="sans-serif" font-size="14" fill="#fff">${i + 1}: ${f?.vista ?? '?'}</text></svg>`;
    return sharp(arq).rotate().resize(lado, lado, { fit: 'fill' }).composite([{ input: Buffer.from(svg) }]).jpeg().toBuffer();
  }));
  const legenda = `<svg xmlns="http://www.w3.org/2000/svg" width="${lado * quadros.length}" height="28">${ids.map((id, k) =>
    `<rect x="${8 + k * 150}" y="8" width="14" height="14" fill="${CORES[k % CORES.length]}"/><text x="${28 + k * 150}" y="20" font-family="sans-serif" font-size="13">${id}</text>`).join('')}</svg>`;
  const saida = join(PASTA_PILOTO, `${boneco}.contornos.jpg`);
  await sharp({ create: { width: lado * quadros.length, height: lado + 28, channels: 3, background: '#fff' } })
    .composite([...quadros.map((q, i) => ({ input: q, left: i * lado, top: 0 })), { input: Buffer.from(legenda), left: 0, top: lado }])
    .jpeg({ quality: 85 }).toFile(saida);
  return saida;
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('segmentar.ts')) {
  const [boneco, ...resto] = process.argv.slice(2);
  if (!boneco) throw new Error('Informe o boneco, ex.: red-15cm');
  const seg = await lerOuSegmentar(boneco, resto.includes('--refazer'));
  console.log(seg.fotos.map((f) => `foto ${f.indice}: ${f.vista}, ${f.boneco.length} pts no boneco, partes ${f.partes.map((p) => `${p.id}#${p.copia}(${p.pontos.length})`).join(' ')}`).join('\n'));
  console.log(seg.partes.map((p) => `${p.id}: ×${p.quantidade} ${p.construcao} presa em "${p.presaEm}"`).join('\n'));
  console.log('Contornos:', await desenharContornos(boneco, seg));
}
