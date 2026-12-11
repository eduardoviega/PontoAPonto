// Exporta, para cada foto do boneco, qual peça é cada pixel (recorte do rembg + máscaras do SAM + contornos da IA),
// para a malha 3D receber as peças por projeção (malha/pecas.py).
// Uso: node --experimental-strip-types src/zero/rotulos.ts <boneco> [...]
// Saída: resultados/malhas/<boneco>.rotulos.json

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { carregarMascaras, mascaraDoBoneco, rotular } from '../piloto/particao.ts';
import { converterSegmentacao } from '../piloto/segmentacao.ts';

export interface RotulosFoto {
  indice: number;
  vista: string;
  largura: number;
  altura: number;
  /** Rótulo k (1..n) = pecas[k-1]; 0 = fundo; 255 = boneco sem peça. */
  pecas: { id: string; copia: number }[];
  /** Pixels linha a linha, em base64 (1 byte por pixel). */
  px: string;
}

export async function rotulosDoBoneco(boneco: string): Promise<{ boneco: string; partes: unknown; fotos: RotulosFoto[] }> {
  const seg = converterSegmentacao(JSON.parse(readFileSync(join('resultados/piloto', `${boneco}.segmentacao.json`), 'utf8')));
  await carregarMascaras(seg, boneco);
  const fotos = seg.fotos.map((f) => {
    const { rot } = rotular(f);
    const m = mascaraDoBoneco(f);
    const px = new Uint8Array(rot.length);
    for (let p = 0; p < rot.length; p++) px[p] = rot[p]! > 0 ? rot[p]! : m.px[p] ? 255 : 0;
    return {
      indice: f.indice, vista: f.vista, largura: m.largura, altura: m.altura,
      pecas: f.partes.map((c) => ({ id: c.id, copia: c.copia })),
      px: Buffer.from(px).toString('base64'),
    };
  });
  return { boneco, partes: seg.partes, fotos };
}

if (import.meta.main) {
  mkdirSync('resultados/malhas', { recursive: true });
  for (const boneco of process.argv.slice(2)) {
    const r = await rotulosDoBoneco(boneco);
    writeFileSync(join('resultados/malhas', `${boneco}.rotulos.json`), JSON.stringify(r));
    console.log(`${boneco}: ${r.fotos.length} fotos`);
  }
}
