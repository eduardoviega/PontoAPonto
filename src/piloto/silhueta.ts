// Piloto: silhueta da prévia 3D vista de frente, de lado ou de costas, e a nota de semelhança com a foto.
// Reproduz o que o navegador faz (LatheGeometry, escala XZ, rotação do "cima" para o eixo, posição na origem),
// mas só projeta os triângulos numa máscara: dá para medir no servidor, sem Chrome.

import { colarNoRelevo, type Previa, type Vec3 } from '../previa.ts';
import { type Mascara, type Ponto, espelhar, iou, mascaraVazia, normalizar, preencherTriangulo, triangular } from './mascara.ts';

export type Vista = 'frente' | 'lado' | 'costas';

/** Rotação mínima que leva (0,1,0) até `e` (igual ao setFromUnitVectors do three.js). */
export function girarDoCima(e: Vec3): (v: Vec3) => Vec3 {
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
    for (const inst of peca.instancias) {
      const g = ((inst.giroGraus ?? peca.giroGraus ?? 0) * Math.PI) / 180, cg = Math.cos(g), sg = Math.sin(g);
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
      if (inst.espinha?.length) {
        tris.push(...aneisNaEspinha(peca.perfil, inst.origem, inst.eixo, inst.espinha, sx, sz, g, lados, inst.proporcoes));
        continue;
      }
      const mundo = (r: number, y: number, k: number): Vec3 => {
        const a = (2 * Math.PI * k) / lados;
        const lx = r * Math.sin(a) * sx, lz = r * Math.cos(a) * sz;
        // Giro em volta de y (igual ao Quaternion.setFromAxisAngle do three.js), depois o alinhamento do eixo.
        const [x, yy, z] = girar([lx * cg + lz * sg, y, -lx * sg + lz * cg]);
        const p: Vec3 = [x + inst.origem[0], yy + inst.origem[1], z + inst.origem[2]];
        return inst.relevo ? colarNoRelevo(p, inst.relevo) : p;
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

/**
 * Peça com espinha medida: o anel da carreira i fica no centro medido (i ≥ 1; o anel mágico na origem), perpendicular
 * à tangente da espinha, com o raio do perfil da receita. Carreiras além das medidas seguem a última direção, com o
 * passo do perfil. O referencial é transportado ao longo da espinha (sem torcer).
 */
/** Altura de uma carreira (cm): abaixo disso entre vizinhas, a direção da espinha não é confiável. */
const CARREIRA_CM_ESPINHA = 0.35;

/**
 * Fator das semi-eixos de uma elipse de proporção `a` (largura/profundidade) com a mesma volta do círculo de raio 1
 * (Ramanujan): semi-eixos f·√a e f/√a. A carreira de crochê tem a volta fixa; o enchimento é que a deixa oval.
 */
export function fatorElipse(a: number): number {
  const s = Math.sqrt(Math.max(0.1, a));
  const A = s, B = 1 / s;
  return 2 / (3 * (A + B) - Math.sqrt((3 * A + B) * (A + 3 * B)));
}

export function aneisDaEspinha(
  perfil: readonly [number, number][], origem: Vec3, eixo: Vec3, espinha: readonly Vec3[], sx: number, sz: number, giro: number, lados: number,
  proporcoes?: readonly number[],
): Vec3[][] {
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const soma = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
  const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a: Vec3): Vec3 => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
  const cruz = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const centros: Vec3[] = [origem];
  for (let i = 1; i < perfil.length; i++) {
    if (i - 1 < espinha.length) centros.push(espinha[i - 1]!);
    else {
      const ult = centros.at(-1)!;
      const ant = centros.length > 1 ? centros.at(-2)! : soma(ult, eixo, -1);
      const dir = Math.hypot(...sub(ult, ant)) > 1e-6 ? unit(sub(ult, ant)) : unit(eixo);
      centros.push(soma(ult, dir, Math.max(0.02, perfil[i]![1] - perfil[i - 1]![1])));
    }
  }
  // A espinha medida na malha tem ruído lateral (±1 mm) e, na base achatada, carreiras quase na mesma altura: a
  // direção entre vizinhas vira quase horizontal e o anel deita. Suaviza só o desvio lateral (a altura fica) e, onde
  // as carreiras estão próximas demais para dar direção, usa o eixo da peça.
  const e = unit(eixo);
  const alt = centros.map((c) => dot(sub(c, centros[0]!), e));
  const lat = centros.map((c, i) => sub(sub(c, centros[0]!), [e[0] * alt[i]!, e[1] * alt[i]!, e[2] * alt[i]!]));
  // Janela do tamanho do anel e peso pelo raio²: um anel largo não desvia na escala menor que o próprio raio, e as
  // carreiras pequenas do fechamento (topo do Red) seguem as largas em vez de puxar o corpo para um lado.
  const suaves = centros.map((_, i) => {
    const sigma = Math.max(1.5, (0.5 * perfil[i]![0]) / CARREIRA_CM_ESPINHA);
    const raio = Math.ceil(2.5 * sigma);
    let p: Vec3 = [0, 0, 0], w = 0;
    for (let j = Math.max(0, i - raio); j <= Math.min(centros.length - 1, i + raio); j++) {
      const k = Math.exp(-((j - i) ** 2) / (2 * sigma * sigma)) * (perfil[j]![0] + 0.3) ** 2;
      p = soma(p, lat[j]!, k);
      w += k;
    }
    return soma(soma(centros[0]!, [p[0] / w, p[1] / w, p[2] / w]), e, alt[i]!);
  });
  centros.splice(0, centros.length, ...suaves);
  // Direção pela janela do tamanho do anel: um anel largo não vira mais rápido que o próprio raio (senão os anéis
  // vizinhos se cruzam e o corpo fica em faixas); um membro fino ainda acompanha a dobra.
  const tang = centros.map((_, i) => {
    const k = Math.max(1, Math.ceil(perfil[i]![0] / CARREIRA_CM_ESPINHA));
    const ia = Math.max(0, i - k), ib = Math.min(centros.length - 1, i + k);
    const t = sub(centros[ib]!, centros[ia]!);
    const passo = Math.hypot(...t);
    if (passo < 1e-6) return e;
    const w = Math.min(1, passo / ((ib - ia) * CARREIRA_CM_ESPINHA));
    return unit(soma(soma([0, 0, 0], e, 1 - w), unit(t), w));
  });
  // Referencial inicial: o x local da peça (com o giro), transportado ao longo da espinha.
  let u = girarDoCima(eixo)([Math.cos(giro), 0, -Math.sin(giro)]);
  const aneis: Vec3[][] = [];
  for (let i = 0; i < centros.length; i++) {
    const t = tang[i]!;
    u = sub(u, [t[0] * dot(u, t), t[1] * dot(u, t), t[2] * dot(u, t)]);
    if (Math.hypot(...u) < 1e-6) u = Math.abs(t[0]) < 0.9 ? unit(cruz(t, [1, 0, 0])) : unit(cruz(t, [0, 0, 1]));
    u = unit(u);
    const v = cruz(u, t);
    const r = perfil[i]![0];
    // Seção oval medida (largura/profundidade), com a mesma volta: x local = largura, z local = profundidade.
    const pr = proporcoes?.length ? proporcoes[Math.min(Math.max(i - 1, 0), proporcoes.length - 1)]! : 1;
    const f = pr === 1 ? 1 : fatorElipse(pr);
    const ex = sx * f * Math.sqrt(pr), ez = sz * f / Math.sqrt(pr);
    const anel: Vec3[] = [];
    for (let k = 0; k <= lados; k++) {
      const a = (2 * Math.PI * k) / lados;
      anel.push(soma(soma(centros[i]!, u, r * Math.sin(a) * ex), v, r * Math.cos(a) * ez));
    }
    aneis.push(anel);
  }
  return aneis;
}

/** Triângulos dos anéis de `aneisDaEspinha` (um tubo aberto nas pontas). */
export function aneisNaEspinha(
  perfil: readonly [number, number][], origem: Vec3, eixo: Vec3, espinha: readonly Vec3[], sx: number, sz: number, giro: number, lados: number,
  proporcoes?: readonly number[],
): [Vec3, Vec3, Vec3][] {
  const aneis = aneisDaEspinha(perfil, origem, eixo, espinha, sx, sz, giro, lados, proporcoes);
  const tris: [Vec3, Vec3, Vec3][] = [];
  for (let i = 0; i + 1 < aneis.length; i++) {
    for (let k = 0; k < lados; k++) {
      const a = aneis[i]![k]!, b = aneis[i]![k + 1]!, c = aneis[i + 1]![k]!, d = aneis[i + 1]![k + 1]!;
      tris.push([a, b, c], [b, d, c]);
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
