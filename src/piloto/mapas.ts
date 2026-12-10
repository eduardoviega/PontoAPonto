// Depuração do piloto: mapas de peças da foto e do 3D (normal e espelhado), lado a lado, por vista.
// Uso: node --experimental-strip-types src/piloto/mapas.ts <boneco> <saida.png>
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { gerarParte } from '../gerador.ts';
import { montarPrevia } from '../previa.ts';
import { quadrosDaFoto, mapaDoTresD } from './ajuste.ts';
import { lerOuSegmentar } from './segmentar.ts';
const [b, saida] = process.argv.slice(2);
const a = JSON.parse(readFileSync(`resultados/piloto/${b}.ajustada.json`, 'utf8'));
const ids = a.partes.map((p: any) => p.id);
const previa = montarPrevia(a.partes, a.partes.map((p: any) => gerarParte(p)));
const qs = quadrosDaFoto(await lerOuSegmentar(b!), ids);
const COR = [[0,0,0],[220,40,40],[240,200,0],[230,190,150],[40,160,40],[60,60,220],[200,0,200]];
const img = async (px: Uint8Array) => { const rgb = Buffer.alloc(px.length * 3, 255); px.forEach((v, i) => { if (v) rgb.set(v === 255 ? [150,150,150] : COR[v % COR.length]!, i * 3); }); return sharp(rgb, { raw: { width: 240, height: 120, channels: 3 } }).png().toBuffer(); };
const l: Buffer[] = [];
for (const q of qs) { l.push(await img(q.mapa.px)); l.push(await img(mapaDoTresD(previa, q.vista, ids, false).px)); l.push(await img(mapaDoTresD(previa, q.vista, ids, true).px)); }
await sharp({ create: { width: 720, height: 120 * qs.length, channels: 3, background: '#fff' } }).composite(l.map((x, i) => ({ input: x, left: (i % 3) * 240, top: Math.floor(i / 3) * 120 }))).png().toFile(saida!);
console.log(ids.join(' '));
