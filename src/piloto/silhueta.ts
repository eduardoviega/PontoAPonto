// Piloto: silhueta da prévia 3D vista de frente, de lado ou de costas, e a nota de semelhança com a foto.
// Reproduz o que o navegador faz (LatheGeometry, escala XZ, rotação do "cima" para o eixo, posição na origem),
// mas só projeta os triângulos numa máscara: dá para medir no servidor, sem Chrome.

import type { Previa, Vec3 } from '../previa.ts';
import { type Mascara, type Ponto, espelhar, iou, mascaraVazia, normalizar, preencherTriangulo, triangular } from './mascara.ts';

export type Vista = 'frente' | 'lado' | 'costas';

/** Rotação mínima que leva (0,1,0) até `e` (igual ao setFromUnitVectors do three.js). */
function girarDoCima(e: Vec3): (v: Vec3) => Vec3 {
  const [ex, ey, ez] = e;
  const n = Math.hypot(ex, ey, ez) || 1;
  const d: Vec3 = [ex / n, ey / n, ez / n];
  const c = d[1]; // cos = cima · d
  if (c > 1 - 1e-9) return (v) => v;
  if (c < -1 + 1e-9) return ([x, y, z]) => [-x, -y, z]; // 180° em torno de z, como o three.js
  // Eixo = cima × d = (dz, 0, −dx), normalizado; Rodrigues.
  const k: Vec3 = [d[2], 0, -d[0]];
  const kn = Math.hypot(k[0], k[2]);
  const kx = k[0] / kn, kz = k[2] / kn;
  const s = Math.sqrt(1 - c * c);
  return ([x, y, z]) => {
    const kv = kx * x + kz * z; // k · v
    const cx = -kz * y, cy = kz * x - kx * z, cz = kx * y; // k × v (com ky = 0)
    return [x * c + cx * s + kx * kv * (1 - c), y * c + cy * s, z * c + cz * s + kz * kv * (1 - c)];
  };
}

/** Pontos 3D de cada triângulo da prévia (só as peças; detalhes são finos demais para mudar a silhueta). */
export function triangulosDaPrevia(previa: Previa, lados = 24): [Vec3, Vec3, Vec3][] {
  const tris: [Vec3, Vec3, Vec3][] = [];
  for (const peca of previa.pecas) {
    const [sx, sz] = peca.escalaXZ;
    const g = ((peca.giroGraus ?? 0) * Math.PI) / 180, cg = Math.cos(g), sg = Math.sin(g);
    for (const inst of peca.instancias) {
      const girar = girarDoCima(inst.eixo);
      if (peca.recorte) {
        // Placa com o contorno medido: frente, verso e laterais.
        const e = (peca.espessura ?? 0.3) / 2;
        const no = ([x, y]: [number, number], z: number): Vec3 => {
          const [wx, wy, wz] = girar([x * cg + z * sg, y, -x * sg + z * cg]);
          return [wx + inst.origem[0], wy + inst.origem[1], wz + inst.origem[2]];
        };
        const pol = peca.recorte;
        for (const [a, b, c] of triangular(pol)) {
          tris.push([no(pol[a]!, e), no(pol[b]!, e), no(pol[c]!, e)], [no(pol[a]!, -e), no(pol[c]!, -e), no(pol[b]!, -e)]);
        }
        pol.forEach((p, k) => {
          const q = pol[(k + 1) % pol.length]!;
          tris.push([no(p, e), no(q, e), no(p, -e)], [no(q, e), no(q, -e), no(p, -e)]);
        });
        continue;
      }
      const mundo = (r: number, y: number, k: number): Vec3 => {
        const a = (2 * Math.PI * k) / lados;
        const lx = r * Math.sin(a) * sx, lz = r * Math.cos(a) * sz;
        // Giro em volta de y (igual ao Quaternion.setFromAxisAngle do three.js), depois o alinhamento do eixo.
        const [x, yy, z] = girar([lx * cg + lz * sg, y, -lx * sg + lz * cg]);
        return [x + inst.origem[0], yy + inst.origem[1], z + inst.origem[2]];
      };
      for (let i = 0; i + 1 < peca.perfil.length; i++) {
        const [r0, y0] = peca.perfil[i]!;
        const [r1, y1] = peca.perfil[i + 1]!;
        for (let k = 0; k < lados; k++) {
          const a = mundo(r0, y0, k), b = mundo(r0, y0, k + 1), c = mundo(r1, y1, k), d = mundo(r1, y1, k + 1);
          tris.push([a, b, c], [b, d, c]);
        }
      }
    }
  }
  return tris;
}

/** Coordenada de tela (x para a direita de quem olha, y para cima) em cada vista. */
const PROJECAO: Record<Vista, (p: Vec3) => [number, number]> = {
  frente: ([x, y]) => [x, y], // câmera em +z
  lado: ([, y, z]) => [-z, y], // câmera em +x (à direita de quem olha de frente)
  costas: ([x, y]) => [-x, y], // câmera em −z
};

/** Máscara da silhueta do 3D numa vista (cabe na grade 0–1000 com margem; a escala some na normalização). */
export function silhuetaDaPrevia(previa: Previa, vista: Vista, passo = 4): Mascara {
  const tris = triangulosDaPrevia(previa).map((t) => t.map(PROJECAO[vista]) as [[number, number], [number, number], [number, number]]);
  const todos = tris.flat();
  const xs = todos.map((p) => p[0]), ys = todos.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const escala = 900 / Math.max(x1 - x0, y1 - y0, 1e-6);
  const tela = ([x, y]: [number, number]): Ponto => [50 + (x - x0) * escala, 950 - (y - y0) * escala];
  const m = mascaraVazia(passo);
  for (const [a, b, c] of tris) preencherTriangulo(m, tela(a), tela(b), tela(c));
  return m;
}

/**
 * Nota de semelhança (0 a 1) entre a silhueta do boneco na foto e a do 3D: interseção sobre união, depois de pôr
 * as duas na mesma altura e centralizar. Na vista de lado não se sabe se a foto é do lado esquerdo ou direito:
 * vale a melhor das duas (espelhada ou não).
 */
export function notaSilhueta(foto: Mascara, render: Mascara, vista: Vista): number {
  const a = normalizar(foto), b = normalizar(render);
  return vista === 'lado' ? Math.max(iou(a, b), iou(a, espelhar(b))) : iou(a, b);
}
