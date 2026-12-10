// Piloto "medir a foto" (10/12/2026): geometria de máscaras, sem IA.
// A IA só aponta ONDE está cada parte (um contorno em coordenadas 0–1000 da foto); tudo o que é medida sai daqui:
// largura ao longo do eixo, comprimento, ponto de encaixe, direção. Princípio: a IA interpreta, o código mede.

export type Ponto = [number, number];

/** Máscara binária em grade fixa (coordenadas 0–1000 reduzidas por `passo`). */
export interface Mascara {
  largura: number;
  altura: number;
  passo: number;
  px: Uint8Array;
}

export const GRADE = 1000;

export function mascaraVazia(passo = 4): Mascara {
  const n = Math.ceil(GRADE / passo);
  return { largura: n, altura: n, passo, px: new Uint8Array(n * n) };
}

/** Preenche um polígono (regra par-ímpar, por linhas de varredura). */
export function preencherPoligono(m: Mascara, pontos: readonly Ponto[]): Mascara {
  if (pontos.length < 3) return m;
  const { largura, altura, passo, px } = m;
  for (let j = 0; j < altura; j++) {
    const y = (j + 0.5) * passo;
    const xs: number[] = [];
    for (let i = 0; i < pontos.length; i++) {
      const [x1, y1] = pontos[i]!;
      const [x2, y2] = pontos[(i + 1) % pontos.length]!;
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil(xs[k]! / passo - 0.5));
      const i1 = Math.min(largura - 1, Math.floor(xs[k + 1]! / passo - 0.5));
      for (let i = i0; i <= i1; i++) px[j * largura + i] = 1;
    }
  }
  return m;
}

/** Triângulo preenchido (usado para "fotografar" o 3D). */
export function preencherTriangulo(m: Mascara, a: Ponto, b: Ponto, c: Ponto): void {
  const { largura, altura, passo, px } = m;
  const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) / passo));
  const maxX = Math.min(largura - 1, Math.ceil(Math.max(a[0], b[0], c[0]) / passo));
  const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) / passo));
  const maxY = Math.min(altura - 1, Math.ceil(Math.max(a[1], b[1], c[1]) / passo));
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-9) return;
  for (let j = minY; j <= maxY; j++) {
    for (let i = minX; i <= maxX; i++) {
      const x = (i + 0.5) * passo, y = (j + 0.5) * passo;
      const w0 = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area;
      const w1 = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) px[j * largura + i] = 1;
    }
  }
}

export function contar(m: Mascara): number {
  let n = 0;
  for (const v of m.px) n += v;
  return n;
}

/** Pontos (centros das células cheias), em coordenadas 0–1000. */
export function pontosDa(m: Mascara): Ponto[] {
  const saida: Ponto[] = [];
  for (let j = 0; j < m.altura; j++) {
    for (let i = 0; i < m.largura; i++) if (m.px[j * m.largura + i]) saida.push([(i + 0.5) * m.passo, (j + 0.5) * m.passo]);
  }
  return saida;
}

export interface Caixa { x0: number; y0: number; x1: number; y1: number }

export function caixaDe(pontos: readonly Ponto[]): Caixa {
  const xs = pontos.map((p) => p[0]), ys = pontos.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export interface Eixo {
  centro: Ponto;
  /** Direção unitária do eixo principal (a peça é mais comprida nela). */
  dir: Ponto;
  /** Perpendicular unitária. */
  perp: Ponto;
}

/** Eixo principal (análise de componentes principais dos pontos). */
export function eixoPrincipal(pontos: readonly Ponto[]): Eixo {
  const n = pontos.length;
  const cx = pontos.reduce((s, p) => s + p[0], 0) / n;
  const cy = pontos.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pontos) {
    sxx += (x - cx) ** 2;
    syy += (y - cy) ** 2;
    sxy += (x - cx) * (y - cy);
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const dir: Ponto = [Math.cos(ang), Math.sin(ang)];
  return { centro: [cx, cy], dir, perp: [-dir[1], dir[0]] };
}

export interface Fatias {
  /** Posição ao longo do eixo (0–1000) do começo e do fim da peça. */
  inicio: number;
  fim: number;
  /** Largura (unidades 0–1000) no meio de cada um dos `n` trechos iguais do começo ao fim (não nas pontas). */
  larguras: number[];
}

/**
 * Larguras da peça perpendiculares ao eixo, em `n` posições. O eixo vai de `inicio` a `fim` medidos a partir do
 * centro ao longo de `dir` (negativo = para trás). Cada largura é a extensão dos pontos numa faixa fina do eixo.
 */
export function fatiar(pontos: readonly Ponto[], eixo: Eixo, n: number, passo: number): Fatias {
  const t = pontos.map(([x, y]) => (x - eixo.centro[0]) * eixo.dir[0] + (y - eixo.centro[1]) * eixo.dir[1]);
  const s = pontos.map(([x, y]) => (x - eixo.centro[0]) * eixo.perp[0] + (y - eixo.centro[1]) * eixo.perp[1]);
  const inicio = Math.min(...t), fim = Math.max(...t);
  // Faixa fina (uma linha da grade e meia): a largura é a daquela altura, não a maior das vizinhas.
  const faixa = passo * 0.75;
  const larguras: number[] = [];
  for (let k = 0; k < n; k++) {
    const alvo = inicio + ((fim - inicio) * (k + 0.5)) / n;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < t.length; i++) {
      if (Math.abs(t[i]! - alvo) <= faixa) {
        lo = Math.min(lo, s[i]!);
        hi = Math.max(hi, s[i]!);
      }
    }
    larguras.push(hi >= lo ? hi - lo + passo : (larguras.at(-1) ?? 0));
  }
  return { inicio, fim, larguras };
}

/** Recorta a máscara na caixa e reamostra para `alt` linhas, centrada pela largura: para comparar silhuetas. */
export function normalizar(m: Mascara, alt = 120): { w: number; h: number; px: Uint8Array } {
  const pts = pontosDa(m);
  if (!pts.length) return { w: alt, h: alt, px: new Uint8Array(alt * alt) };
  const c = caixaDe(pts);
  const hOrig = c.y1 - c.y0 + m.passo;
  const escala = alt / hOrig;
  const w = alt * 2;
  const px = new Uint8Array(w * alt);
  const cx = (c.x0 + c.x1) / 2;
  for (const [x, y] of pts) {
    // Cada célula cobre um quadrado de `passo`; pinta a área correspondente na grade nova.
    const j0 = Math.floor((y - m.passo / 2 - c.y0 + m.passo / 2) * escala);
    const j1 = Math.ceil((y + m.passo / 2 - c.y0 + m.passo / 2) * escala);
    const i0 = Math.floor((x - m.passo / 2 - cx) * escala + w / 2);
    const i1 = Math.ceil((x + m.passo / 2 - cx) * escala + w / 2);
    for (let j = Math.max(0, j0); j < Math.min(alt, j1); j++) for (let i = Math.max(0, i0); i < Math.min(w, i1); i++) px[j * w + i] = 1;
  }
  return { w, h: alt, px };
}

/** Interseção sobre união de duas silhuetas normalizadas (0 a 1). */
export function iou(a: { px: Uint8Array }, b: { px: Uint8Array }): number {
  let inter = 0, uniao = 0;
  for (let i = 0; i < a.px.length; i++) {
    const x = a.px[i]!, y = b.px[i]!;
    if (x && y) inter++;
    if (x || y) uniao++;
  }
  return uniao ? inter / uniao : 0;
}

export function espelhar(n: { w: number; h: number; px: Uint8Array }): { w: number; h: number; px: Uint8Array } {
  const px = new Uint8Array(n.px.length);
  for (let j = 0; j < n.h; j++) for (let i = 0; i < n.w; i++) px[j * n.w + i] = n.px[j * n.w + (n.w - 1 - i)]!;
  return { ...n, px };
}

/**
 * Contorno externo de um conjunto de células (centros numa grade de lado `passo`), em ordem, pelo traçado de vizinhos
 * de Moore. Buracos são ignorados; só a maior região conectada é seguida (a que contém a célula mais alta à esquerda).
 */
export function contornoExterno(pts: readonly Ponto[], passo: number): Ponto[] {
  if (pts.length < 3) return [...pts];
  const is = pts.map((p) => Math.round(p[0] / passo - 0.5)), js = pts.map((p) => Math.round(p[1] / passo - 0.5));
  const i0 = Math.min(...is) - 1, j0 = Math.min(...js) - 1;
  const L = Math.max(...is) - i0 + 2, A = Math.max(...js) - j0 + 2;
  const g = new Uint8Array(L * A);
  is.forEach((i, k) => { g[(js[k]! - j0) * L + (i - i0)] = 1; });
  const cheio = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < L && j < A && g[j * L + i] === 1;
  // Começo: primeira célula cheia lendo linha a linha.
  let inicio = -1;
  for (let p = 0; p < g.length && inicio < 0; p++) if (g[p]) inicio = p;
  const viz: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const si = inicio % L, sj = (inicio - si) / L;
  const saida: Ponto[] = [];
  let ci = si, cj = sj, dir = 6; // chegou "de cima"
  for (let passos = 0; passos < 20000; passos++) {
    saida.push([(ci + i0 + 0.5) * passo, (cj + j0 + 0.5) * passo]);
    let achou = false;
    for (let k = 0; k < 8; k++) {
      const d = (dir + 6 + k) % 8; // começa à esquerda de onde veio
      const [di, dj] = viz[d]!;
      if (cheio(ci + di, cj + dj)) { ci += di; cj += dj; dir = d; achou = true; break; }
    }
    if (!achou || (ci === si && cj === sj && saida.length > 2)) break;
  }
  return saida;
}

/** Simplifica uma linha fechada (Douglas–Peucker), mantendo desvios maiores que `tol`. */
export function simplificar(poly: readonly Ponto[], tol: number): Ponto[] {
  if (poly.length < 5) return [...poly];
  const aberta = (cadeia: readonly Ponto[]): Ponto[] => {
    if (cadeia.length < 3) return [...cadeia];
    const [x1, y1] = cadeia[0]!, [x2, y2] = cadeia.at(-1)!;
    const len = Math.hypot(x2 - x1, y2 - y1) || 1e-9;
    let pior = -1, dist = tol;
    for (let k = 1; k + 1 < cadeia.length; k++) {
      const [x, y] = cadeia[k]!;
      const d = Math.abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / len;
      if (d > dist) { dist = d; pior = k; }
    }
    if (pior < 0) return [cadeia[0]!, cadeia.at(-1)!];
    return [...aberta(cadeia.slice(0, pior + 1)).slice(0, -1), ...aberta(cadeia.slice(pior))];
  };
  // Corta a linha fechada no ponto mais longe do primeiro e simplifica as duas metades.
  let longe = 0, dMax = 0;
  poly.forEach((p, k) => { const d = Math.hypot(p[0] - poly[0]![0], p[1] - poly[0]![1]); if (d > dMax) { dMax = d; longe = k; } });
  const ida = aberta(poly.slice(0, longe + 1));
  const volta = aberta([...poly.slice(longe), poly[0]!]);
  return [...ida.slice(0, -1), ...volta.slice(0, -1)];
}

/** Triângulos de um polígono simples (corte de orelhas); índices dos vértices. */
export function triangular(poly: readonly Ponto[]): [number, number, number][] {
  const n = poly.length;
  if (n < 3) return [];
  const area = poly.reduce((s, p, k) => { const q = poly[(k + 1) % n]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  const idx = Array.from({ length: n }, (_, k) => k);
  if (area < 0) idx.reverse(); // anti-horário
  const tris: [number, number, number][] = [];
  const cruz = (a: Ponto, b: Ponto, c: Ponto): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const dentro = (p: Ponto, a: Ponto, b: Ponto, c: Ponto): boolean => cruz(a, b, p) >= 0 && cruz(b, c, p) >= 0 && cruz(c, a, p) >= 0;
  let guarda = 0;
  while (idx.length > 3 && guarda++ < 5000) {
    let cortou = false;
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k + idx.length - 1) % idx.length]!, ib = idx[k]!, ic = idx[(k + 1) % idx.length]!;
      const a = poly[ia]!, b = poly[ib]!, c = poly[ic]!;
      if (cruz(a, b, c) <= 0) continue; // vértice côncavo
      if (idx.some((q) => q !== ia && q !== ib && q !== ic && dentro(poly[q]!, a, b, c))) continue;
      tris.push([ia, ib, ic]);
      idx.splice(k, 1);
      cortou = true;
      break;
    }
    if (!cortou) break; // polígono degenerado: o que sobrou vai em leque
  }
  for (let k = 1; k + 1 < idx.length; k++) tris.push([idx[0]!, idx[k]!, idx[k + 1]!]);
  return tris;
}
