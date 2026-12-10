// Depuração do piloto: foto (vermelho) × 3D atual (azul) × 3D medido (verde), silhuetas normalizadas.
import sharp from 'sharp';
import { lerProjetoSalvo } from '../projetos.ts';
import { mascaraVazia, normalizar, preencherPoligono } from './mascara.ts';
import { lerOuSegmentar } from './segmentar.ts';
import { silhuetaDaPrevia, type Vista } from './silhueta.ts';
const VV: Record<string, Vista> = { frente: 'frente', costas: 'costas', 'lado-direito': 'lado', 'lado-esquerdo': 'lado' };
const boneco = process.argv[2]!, saida = process.argv[3]!;
const seg = await lerOuSegmentar(boneco);
const atual = lerProjetoSalvo(boneco)!.projeto.previa, medido = lerProjetoSalvo(`${boneco}-medido`)!.projeto.previa;
const quadros: Buffer[] = [];
for (const f of seg.fotos) {
  const v = VV[f.vista]; if (!v) continue;
  const m0 = mascaraVazia(4); if (f.boneco.length > 6) preencherPoligono(m0, f.boneco); else for (const c of f.partes) preencherPoligono(m0, c.pontos);
  const a = normalizar(m0);
  const lin = [normalizar(silhuetaDaPrevia(atual, v)), normalizar(silhuetaDaPrevia(medido, v))];
  for (const b of lin) {
    const rgb = Buffer.alloc(a.w * a.h * 3, 255);
    for (let i = 0; i < a.px.length; i++) { const x = a.px[i], y = b.px[i]; if (x && y) rgb.set([90, 90, 90], i * 3); else if (x) rgb.set([230, 60, 60], i * 3); else if (y) rgb.set([60, 120, 230], i * 3); }
    quadros.push(await sharp(rgb, { raw: { width: a.w, height: a.h, channels: 3 } }).png().toBuffer());
  }
}
const n = quadros.length / 2;
await sharp({ create: { width: 240 * n, height: 240, channels: 3, background: '#fff' } })
  .composite(quadros.map((q, i) => ({ input: q, left: Math.floor(i / 2) * 240, top: (i % 2) * 120 }))).png().toFile(saida);
