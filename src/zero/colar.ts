// Cola na superfície o que é plano: aplique (barriga) e detalhes (olhos, sobrancelha). Num corpo redondo, uma forma
// plana larga sai para fora nas pontas (a sobrancelha de 7,5 cm do Red ficava 1 cm solta). O relevo guarda, numa
// grade no plano da peça, quanto a superfície do destino está abaixo desse plano; quem desenha empurra cada vértice.

import type { Previa, Relevo, Vec3 } from '../previa.ts';
import { triangulosDaPrevia } from '../piloto/silhueta.ts';

type Tri = [Vec3, Vec3, Vec3];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cruz = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };

/** Distância ao longo de `dir` até o triângulo (Möller–Trumbore), ou Infinity. */
function raio(o: Vec3, dir: Vec3, [a, b, c]: Tri): number {
  const e1 = sub(b, a), e2 = sub(c, a);
  const p = cruz(dir, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return Infinity;
  const s = sub(o, a);
  const uu = dot(s, p) / det;
  if (uu < 0 || uu > 1) return Infinity;
  const q = cruz(s, e1);
  const vv = dot(dir, q) / det;
  if (vv < 0 || uu + vv > 1) return Infinity;
  const t = dot(e2, q) / det;
  return t > 0 ? t : Infinity;
}

/**
 * Relevo da superfície `tris` sob o plano (origem, n) numa grade `lados`×`lados` de meia largura `meio` (cm).
 * d > 0: a superfície está d cm abaixo do plano (para dentro). `folga` deixa a peça um pouco por fora.
 */
export function relevoSobre(tris: readonly Tri[], origem: Vec3, n: Vec3, meio: number, folga = 0, lados = 13): Relevo {
  const nn = unit(n);
  const u = unit(cruz(Math.abs(nn[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], nn));
  const v = cruz(nn, u);
  const alto = meio * 2 + 3;
  const desce: Vec3 = [-nn[0], -nn[1], -nn[2]];
  const d: (number | null)[] = [];
  for (let j = 0; j < lados; j++) {
    for (let i = 0; i < lados; i++) {
      const x = -meio + (2 * meio * i) / (lados - 1), y = -meio + (2 * meio * j) / (lados - 1);
      const o: Vec3 = [0, 1, 2].map((k) => origem[k]! + u[k]! * x + v[k]! * y + nn[k]! * alto) as Vec3;
      let t = Infinity;
      for (const tri of tris) t = Math.min(t, raio(o, desce, tri));
      d.push(Number.isFinite(t) ? t - alto - folga : null);
    }
  }
  // Ponto fora do destino (o raio não acerta): o valor do vizinho mais perto que acertou.
  const cheio = d.map((x, k) => {
    if (x !== null) return x;
    const [i0, j0] = [k % lados, Math.floor(k / lados)];
    let melhor = 0, dist = Infinity;
    d.forEach((y, m) => {
      if (y === null) return;
      const e = (m % lados - i0) ** 2 + (Math.floor(m / lados) - j0) ** 2;
      if (e < dist) { dist = e; melhor = y; }
    });
    return melhor;
  });
  const r3 = (a: Vec3): Vec3 => a.map((x) => Number(x.toFixed(4))) as Vec3;
  return { origem: r3(origem), u: r3(u), v: r3(v), n: r3(nn), meio: Number(meio.toFixed(3)), lados, d: cheio.map((x) => Number(x.toFixed(3))) };
}

/** O que `ajustarPrevia` precisa de cada peça medida na malha. */
export interface Medida {
  id: string;
  aplique?: boolean;
  achatada: boolean;
  aberto: boolean;
  origem: Vec3;
  eixo: Vec3;
  comprimentoCm: number;
}

/**
 * Acertos da prévia medida na malha, depois de montada:
 * - aplique (barriga): no centro medido, disco plano colado no corpo da receita (não a calota pela posição lida);
 * - peça achatada aberta (rabo, topete): presa pelo encaixe, não pela ponta (a receita sai mais curta que a malha e
 *   a placa ficava solta do corpo);
 * - detalhes: colados na superfície do destino.
 */
export function ajustarPrevia(previa: Previa, medidas: readonly Medida[], destinoDoDetalhe: ReadonlyMap<string, string>, raiz: string): void {
  const cache = new Map<string, Tri[]>();
  const superficie = (id: string): Tri[] => {
    if (!cache.has(id)) cache.set(id, triangulosDaPrevia({ ...previa, pecas: previa.pecas.filter((p) => p.parteId === id), detalhes: [] }, 32));
    return cache.get(id)!;
  };
  for (const peca of previa.pecas) {
    const minhas = medidas.filter((m) => m.id === peca.parteId);
    const ap = minhas.find((m) => m.aplique);
    if (ap) {
      const tris = superficie(raiz);
      const n = normalPerto(tris, ap.origem);
      // O raio da receita é medido sobre a superfície; no plano (antes de colar) fica R·sen(r/R), R = raio local
      // do corpo, senão o disco colado sai maior que o aplique.
      const todos = tris.flat();
      const centro = [0, 1, 2].map((k) => todos.reduce((s, v) => s + v[k]!, 0) / todos.length) as Vec3;
      const R = Math.max(1, Math.hypot(...sub(ap.origem, centro)));
      peca.perfil = peca.perfil.map(([r]): [number, number] => [Number((R * Math.sin(Math.min(r / R, Math.PI / 2))).toFixed(3)), 0]);
      const rMax = Math.max(...peca.perfil.map(([r]) => r));
      peca.instancias = [{ origem: ap.origem, eixo: [-n[0], -n[1], -n[2]], medida: true, relevo: relevoSobre(tris, ap.origem, n, rMax * 1.05 + 0.2, 0.1) }];
      continue;
    }
    if (!peca.recorte || (peca.perfil.at(-1)?.[0] ?? 0) === 0) continue;
    const H = peca.perfil.at(-1)![1];
    for (const inst of peca.instancias) {
      // A medida desta cópia: a de origem mais perto (a cópia espelhada casa com a medida espelhada).
      let melhor: Medida | undefined, dist = Infinity;
      for (const m of minhas) {
        for (const sx of [1, -1]) {
          const e = Math.hypot(inst.origem[0] - sx * m.origem[0], inst.origem[1] - m.origem[1], inst.origem[2] - m.origem[2]);
          if (e < dist) { dist = e; melhor = m; }
        }
      }
      if (!melhor || dist > 0.5) continue;
      const k = melhor.comprimentoCm - H;
      inst.origem = [0, 1, 2].map((i) => Number((inst.origem[i]! + inst.eixo[i]! * k).toFixed(3))) as Vec3;
    }
  }
  for (const det of previa.detalhes) {
    const destino = destinoDoDetalhe.get(det.id);
    if (!destino) continue;
    const tris = superficie(destino);
    const meio = Math.max(det.comprimento, det.largura) * 0.6 + 0.2;
    for (const inst of det.instancias) {
      // A IA marcou o detalhe olhando a foto (de lado, na altura do boneco): cola na horizontal, na direção em que
      // ele foi visto. Pela normal da peça, um detalhe na curva de baixo da barriga (as flores do short do Patrick)
      // ia para baixo dela e, de frente, virava um risco.
      const h = Math.hypot(inst.eixo[0], inst.eixo[2]);
      if (h > 0.3) {
        inst.eixo = [Number((inst.eixo[0] / h).toFixed(4)), 0, Number((inst.eixo[2] / h).toFixed(4))];
        inst.direita = [inst.eixo[2], 0, -inst.eixo[0]];
      }
      inst.relevo = relevoSobre(tris, inst.origem, inst.eixo, meio, 0.02);
    }
  }
}

/** Normal para fora da superfície perto de p: média das normais dos triângulos a menos de 1,5 cm, viradas para fora. */
function normalPerto(tris: readonly Tri[], p: Vec3): Vec3 {
  const todos = tris.flat();
  const centro = [0, 1, 2].map((k) => todos.reduce((s, v) => s + v[k]!, 0) / todos.length) as Vec3;
  let soma: Vec3 = [0, 0, 0];
  for (const [a, b, c] of tris) {
    const m: Vec3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    if (Math.hypot(...sub(m, p)) > 1.5) continue;
    let nf = cruz(sub(b, a), sub(c, a)); // tamanho = 2 × área
    if (dot(nf, sub(m, centro)) < 0) nf = [-nf[0], -nf[1], -nf[2]];
    soma = [soma[0] + nf[0], soma[1] + nf[1], soma[2] + nf[2]];
  }
  return Math.hypot(...soma) > 1e-9 ? unit(soma) : unit(sub(p, centro));
}
