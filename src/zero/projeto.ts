// Alternativa "do zero": monta o projeto (receitas, montagem, prévia) a partir das carreiras medidas na malha 3D.
// Uso: node --experimental-strip-types src/zero/projeto.ts <boneco> [...]
// Entrada: resultados/malhas/<boneco>.carreiras.json (malha.carreiras) e, para nomes, cores e detalhes,
// resultados/visao/<boneco>.partes.json (leitura da IA). Saída: projeto salvo como "<boneco>-malha" (aparece na
// interface) e resultados/malhas/<boneco>.previa.obj (o 3D da receita, para a conferência 3D × 3D).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gerarProjeto, type Projeto } from '../pipeline.ts';
import { girarDoCima, triangulosDaPrevia } from '../piloto/silhueta.ts';
import { colarNoRelevo } from '../previa.ts';
import { salvarProjeto } from '../projetos.ts';
import { validarAnalise } from '../schema-partes.ts';
import type { AnalisePartes, Carreira, FaixaCor, Parte } from '../tipos.ts';
import { anelEmCima } from '../cores.ts';
import { modeloDoAmbiente, type ModeloIA } from '../ia/cliente.ts';
import { ajustarPrevia, bocaEDirecao, carreirasParaEncostar } from './colar.ts';

const PASTA = 'resultados/malhas';
const CARREIRA_CM = 0.35;
/** Em quais peças a prévia segue a espinha medida: "todas", "corpo" ou "nenhuma" (para comparar). */
const ESPINHA = process.env.MALHA_ESPINHA ?? 'todas';

type Vec3 = [number, number, number];

export interface PecaMedida {
  id: string;
  instancia: number;
  contagens: number[];
  comprimentosCm: number[];
  aberto: boolean;
  achatada: boolean;
  aplique?: boolean;
  origem: Vec3;
  eixo: Vec3;
  comprimentoCm: number;
  areaCm2: number;
  secao?: { larguraCm: number; profundidadeCm: number };
  /** Peça chata: direção da largura (mundo) e contorno x1, y1, … (y a partir do encaixe). */
  largura?: Vec3;
  recorte?: number[];
  /** Centro de cada carreira (mundo, cm). */
  espinha?: Vec3[];
  /** Largura/profundidade de cada carreira (corpo medido por cortes). */
  proporcoes?: number[];
}

/**
 * Giro (graus, em volta do eixo da peça) que leva o x local da prévia para a direção `w` medida na malha. O x local
 * girado por g vira (cos g, 0, −sen g) antes de alinhar o eixo (girarDoCima).
 */
export function giroPara(eixo: Vec3, w: Vec3): number {
  const girar = girarDoCima(eixo);
  const x = girar([1, 0, 0]);
  const z = girar([0, 0, 1]);
  const pw = (v: Vec3): number => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
  return Math.round((Math.atan2(-pw(z), pw(x)) * 180) / Math.PI * 10) / 10;
}

export interface CarreirasDoBoneco {
  boneco: string;
  raiz: string;
  pecas: PecaMedida[];
}

interface ParteSeg { id: string; nome: string; quantidade: number; presaEm: string }

/**
 * Até 10 medidas espaçadas ao longo da peça: diâmetro equivalente (comprimento da carreira / π) ou, na peça achatada,
 * a largura dela achatada (metade da volta), que é como o validador lê as medidas de peça achatada.
 */
export function perfilResumido(comprimentos: readonly number[], fechada: boolean, achatada = false): number[] {
  const n = comprimentos.length;
  const k = Math.max(3, Math.min(fechada ? 9 : 10, n));
  const lista = Array.from({ length: k }, (_, i) => {
    const j = Math.round((i * (n - 1)) / (k - 1));
    return Math.round((comprimentos[j]! / (achatada ? 2 : Math.PI)) * 10) / 10;
  });
  return fechada ? [...lista, 0] : lista;
}

/** Cópia espelhada (x → −x) de um encaixe: a peça do outro lado, quando a malha só separou uma. */
const espelhar = (e: { origem: Vec3; eixo: Vec3; giroGraus?: number; espinha?: Vec3[] }): { origem: Vec3; eixo: Vec3; giroGraus?: number; espinha?: Vec3[] } => ({
  origem: [-e.origem[0], e.origem[1], e.origem[2]],
  eixo: [-e.eixo[0], e.eixo[1], e.eixo[2]],
  ...(e.giroGraus !== undefined ? { giroGraus: -e.giroGraus } : {}),
  ...(e.espinha ? { espinha: e.espinha.map(([x, y, z]): Vec3 => [-x, y, z]) } : {}),
});

/**
 * Faixas de cor da leitura (altura na foto, 0 = embaixo) levadas para as carreiras medidas: a altura de cada carreira
 * é a do centro dela na malha (a espinha), não a posição na lista (na cabeça do Patrick há muitas carreiras em
 * pouca altura). Devolve faixas na posição que `aplicarFaixas` usa (fração das carreiras, invertida se o anel fica
 * em cima).
 */
export function faixasNasCarreiras(faixas: readonly FaixaCor[], p: Pick<PecaMedida, 'contagens' | 'espinha'>, parte: Pick<Parte, 'posicao' | 'aberto'>): FaixaCor[] {
  const ys = p.espinha?.map((e) => e[1]) ?? [];
  const n = p.contagens.length;
  if (ys.length < 2 || n < 2) return [...faixas];
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const falsas = p.contagens.map((total, i) => ({ n: i + 1, total, ops: [], instrucao: '' }) as unknown as Carreira);
  const inverter = anelEmCima(falsas, parte);
  const corEm = (h: number): string | undefined => [...faixas].reverse().find((f) => f.de <= h + 1e-9)?.cor;
  const linhas = p.contagens.map((_, k) => {
    const ao = k / (n - 1);
    const h = (ys[Math.min(k, ys.length - 1)]! - y0) / Math.max(1e-6, y1 - y0);
    return { pos: inverter ? 1 - ao : ao, cor: corEm(h) };
  }).sort((a, b) => a.pos - b.pos);
  const saida: FaixaCor[] = [];
  for (const l of linhas) {
    if (!l.cor || saida.at(-1)?.cor === l.cor) continue;
    saida.push({ cor: l.cor, de: saida.length ? Math.round(Math.max(0, l.pos - 0.5 / (n - 1)) * 1000) / 1000 : 0 });
  }
  return saida;
}

/**
 * Peça achatada aberta: a ponta solta (anel mágico) é a extremidade mais longe do corpo. A medida às vezes começa
 * pelo lado preso (penas do rabo do Red, que na malha se juntam num leque): vira, para a base ficar no corpo.
 */
export function pontaLonge(p: Pick<PecaMedida, 'achatada' | 'aberto' | 'origem' | 'eixo' | 'comprimentoCm'>, c: CarreirasDoBoneco): { origem: Vec3; eixo: Vec3 } {
  const raiz = c.pecas.find((x) => x.id === c.raiz);
  const eixoCorpo = raiz?.espinha?.length ? raiz.espinha : raiz ? [raiz.origem] : [];
  if (!(p.achatada && p.aberto) || !eixoCorpo.length) return { origem: p.origem, eixo: p.eixo };
  const ate = (q: Vec3): number => Math.min(...eixoCorpo.map((e) => Math.hypot(q[0] - e[0], q[1] - e[1], q[2] - e[2])));
  const outra = p.origem.map((x, i) => Number((x + p.eixo[i]! * p.comprimentoCm).toFixed(3))) as Vec3;
  if (ate(outra) <= ate(p.origem)) return { origem: p.origem, eixo: p.eixo };
  return { origem: outra, eixo: p.eixo.map((x) => -x) as Vec3 };
}

export function analiseDaMalha(c: CarreirasDoBoneco, segPartes: readonly ParteSeg[], leitura: AnalisePartes | undefined, alturaCm: number): AnalisePartes {
  const partes: Parte[] = [];
  for (const sp of segPartes) {
    const pecas = c.pecas.filter((p) => p.id === sp.id).sort((a, b) => b.areaCm2 - a.areaCm2);
    if (!pecas.length) continue;
    const base = pecas[0]!;
    const lida = leitura?.partes.find((p) => p.id === sp.id);
    const raiz = sp.id === c.raiz;
    const quantidade = Math.max(1, sp.quantidade || 1, pecas.length);
    const encaixes = pecas.map((p0) => ({ p: p0, ...pontaLonge(p0, c) })).map(({ p, origem, eixo }) => ({
      origem, eixo,
      ...(p.largura ? { giroGraus: giroPara(eixo, p.largura) } : {}),
      ...(p.espinha?.length && !(p.achatada && p.aberto) && (ESPINHA === 'todas' || (ESPINHA === 'corpo' && raiz)) ? { espinha: p.espinha } : {}),
      ...(p.proporcoes?.length && p.espinha?.length ? { proporcoes: p.proporcoes } : {}),
    }));
    while (encaixes.length < quantidade) encaixes.push(espelhar(encaixes[0]!));
    const fechada = !base.aberto;
    if (base.aplique && lida) {
      // Aplique: disco aberto com as carreiras medidas sobre o corpo, costurado por cima (a prévia o cola no corpo).
      // Altura = profundidade da calota: cada carreira anda 0,35 cm sobre a superfície, parte para fora (o raio
      // cresce) e o resto para dentro; o validador mede o comprimento ao longo do perfil, que volta a dar as carreiras.
      let fundo = 0;
      base.comprimentosCm.forEach((L, k) => {
        const dr = (L - (k ? base.comprimentosCm[k - 1]! : 0)) / (2 * Math.PI);
        fundo += Math.sqrt(Math.max(0, CARREIRA_CM ** 2 - dr * dr));
      });
      partes.push({
        id: sp.id, nome: lida.nome, tipo: 'primitiva', forma: 'perfil', cor: lida.cor, quantidade: 1,
        dimensoesCm: { altura: Math.max(0.5, Math.round(fundo * 10) / 10), perfil: perfilResumido(base.comprimentosCm, false) },
        posicao: { ...lida.posicao, presaEm: sp.presaEm || c.raiz }, aberto: true, aplique: true, confianca: 1, carreirasMedidas: base.contagens,
      } as Parte);
      continue;
    }
    partes.push({
      id: sp.id,
      nome: lida?.nome ?? sp.nome,
      tipo: 'primitiva',
      forma: 'perfil',
      cor: lida?.cor ?? 'bege',
      quantidade,
      dimensoesCm: { altura: Math.round(base.contagens.length * CARREIRA_CM * 10) / 10, perfil: perfilResumido(base.comprimentosCm, fechada, base.achatada && base.aberto) },
      posicao: { presaEm: raiz ? null : sp.presaEm || c.raiz, local: lida?.posicao.local ?? (base.aplique ? 'aplicada na superfície' : 'medida na malha') },
      aberto: base.aberto,
      ...(base.achatada && base.aberto ? { achatada: true } : {}),
      ...(base.achatada && base.aberto && base.recorte && base.recorte.length >= 6 ? { recorte: { pontos: base.recorte } } : {}),
      confianca: 1,
      carreirasMedidas: base.contagens,
      ...(lida?.faixas?.length ? { faixas: faixasNasCarreiras(lida.faixas, base, { posicao: { presaEm: raiz ? null : sp.presaEm || c.raiz, local: '' }, aberto: base.aberto }) } : {}),
      encaixes,
      ...(base.secao ? { secaoCm: { largura: base.secao.larguraCm, profundidade: base.secao.profundidadeCm } } : {}),
    } as Parte);
  }
  return { versao: 1, alturaTotalCm: alturaCm, partes, ...(leitura?.detalhes ? { detalhes: leitura.detalhes } : {}) } as AnalisePartes;
}

/** O 3D da receita como OBJ (cm), para comparar com a malha. Um grupo por peça. */
export function previaEmObj(projeto: Projeto): string {
  const linhas: string[] = [];
  let base = 1;
  for (const peca of projeto.previa.pecas) {
    const lados = 32;
    const tris = triangulosDaPrevia({ ...projeto.previa, pecas: [peca], detalhes: [] }, lados);
    // Uma cor por faixa (a bermuda verde do Patrick): no torneado e na espinha, os triângulos vêm anel a anel
    // (2 × lados por par de anéis, cópia após cópia). Placa: uma cor só.
    const porCopia = (peca.perfil.length - 1) * 2 * lados;
    const corDoTri = (t: number): string => {
      if (peca.recorte || peca.segmentos.length < 2 || tris.length !== porCopia * peca.instancias.length) return peca.cor;
      const anel = Math.floor((t % porCopia) / (2 * lados));
      return (peca.segmentos.find((s) => anel >= s.de && anel < s.ate) ?? peca.segmentos.at(-1)!).cor;
    };
    for (const cor of [...new Set(tris.map((_, t) => corDoTri(t)))]) {
      const meus = tris.filter((_, t) => corDoTri(t) === cor);
      // "colada": peça plana sobre o corpo (aplique); a folha a desenha por cima do corpo.
      linhas.push(`g ${peca.parteId}${peca.instancias.some((i) => i.relevo) ? ' colada' : ''} ${cor}`);
      for (const t of meus) for (const v of t) linhas.push(`v ${v[0].toFixed(4)} ${v[1].toFixed(4)} ${v[2].toFixed(4)}`);
      for (let i = 0; i < meus.length; i++) linhas.push(`f ${base + 3 * i} ${base + 3 * i + 1} ${base + 3 * i + 2}`);
      base += 3 * meus.length;
    }
  }
  // Detalhes (olhos, boca, bordados): disco fino encostado na superfície, um grupo "detalhe <cor hex>" cada.
  for (const det of projeto.previa.detalhes) {
    for (const inst of det.instancias) {
      const n = inst.eixo;
      const u = inst.direita;
      const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      const rx = det.forma === 'circulo' || det.material === 'olho-de-seguranca' ? det.raio : det.comprimento / 2;
      const ry = det.forma === 'circulo' || det.material === 'olho-de-seguranca' ? det.raio : (det.largura ?? det.raio) / 2;
      const c: Vec3 = [inst.origem[0] + n[0] * 0.05, inst.origem[1] + n[1] * 0.05, inst.origem[2] + n[2] * 0.05];
      linhas.push(`g detalhe ${det.cor}`);
      // Disco em anéis (dá para curvar), colado na superfície pelo relevo.
      const lados = 20, aneis = 4;
      const no = (f: number, a: number): string => {
        const p = [0, 1, 2].map((j) => c[j]! + (u[j]! * Math.cos(a) * rx + v[j]! * Math.sin(a) * ry) * f) as Vec3;
        const q = inst.relevo ? colarNoRelevo(p, inst.relevo) : p;
        return `v ${q.map((x) => x.toFixed(4)).join(' ')}`;
      };
      linhas.push(no(0, 0));
      for (let r = 1; r <= aneis; r++) for (let i = 0; i < lados; i++) linhas.push(no(r / aneis, (2 * Math.PI * i) / lados));
      const vi = (r: number, i: number): number => base + 1 + (r - 1) * lados + (i % lados);
      for (let i = 0; i < lados; i++) linhas.push(`f ${base} ${vi(1, i)} ${vi(1, i + 1)}`);
      for (let r = 1; r < aneis; r++) {
        for (let i = 0; i < lados; i++) linhas.push(`f ${vi(r, i)} ${vi(r + 1, i)} ${vi(r + 1, i + 1)}`, `f ${vi(r, i)} ${vi(r + 1, i + 1)} ${vi(r, i + 1)}`);
      }
      base += 1 + aneis * lados;
    }
  }
  return linhas.join('\n') + '\n';
}

export async function projetoDaMalha(boneco: string, ia?: ModeloIA): Promise<{ analise: AnalisePartes; projeto: Projeto }> {
  const c = JSON.parse(readFileSync(join(PASTA, `${boneco}.carreiras.json`), 'utf8')) as CarreirasDoBoneco;
  const rot = JSON.parse(readFileSync(join(PASTA, `${boneco}.rotulos.json`), 'utf8')) as { partes: ParteSeg[] };
  const leitura = JSON.parse(readFileSync(join('resultados/visao', `${boneco}.partes.json`), 'utf8')) as AnalisePartes;
  const analise = analiseDaMalha(c, rot.partes, leitura, leitura.alturaTotalCm);
  // Detalhes presos em peças que a malha não separou ficam de fora.
  if (analise.detalhes) analise.detalhes = analise.detalhes.filter((d) => analise.partes.some((p) => p.id === d.posicao.presaEm));
  const v = validarAnalise(analise);
  if (!v.ok) throw new Error(`análise da malha inválida:\n${v.erros.join('\n')}`);
  // Com IA, a montagem (ordem de costura, posições) é reescrita em texto corrido; as peças são todas medidas, então
  // a IA não escreve nenhuma receita de peça.
  // Primeiro sem IA, só para ter o corpo da receita: as peças abertas cuja boca fica fora dele ganham carreiras retas
  // até encostar (a receita e o 3D continuam iguais). A IA (montagem) entra só na versão final.
  const titulo = `${boneco} (medido na malha 3D)`;
  const rascunho = await gerarProjeto(v.valor, { titulo });
  const abertas = new Set(v.valor.partes.filter((p) => p.aberto && !p.achatada && !p.aplique && p.carreirasMedidas?.length).map((p) => p.id));
  const extras = carreirasParaEncostar(rascunho.previa, abertas, c.raiz);
  const trisCorpo = triangulosDaPrevia({ ...rascunho.previa, pecas: rascunho.previa.pecas.filter((p) => p.parteId === c.raiz), detalhes: [] }, 32);
  for (const [id, { k, direcoes }] of extras) {
    const p = v.valor.partes.find((x) => x.id === id)!;
    const pecaPrevia = rascunho.previa.pecas.find((x) => x.parteId === id)!;
    const ultima = p.carreirasMedidas!.at(-1)!;
    p.carreirasMedidas = [...p.carreirasMedidas!, ...Array<number>(k).fill(ultima)];
    p.dimensoesCm = {
      ...p.dimensoesCm,
      altura: Math.round(p.carreirasMedidas.length * CARREIRA_CM * 10) / 10,
      perfil: perfilResumido(p.carreirasMedidas.map((n) => n / 3), false),
    };
    // Espinha: as carreiras novas seguem reto da boca na direção escolhida para cada cópia (a mesma da conta).
    p.encaixes = p.encaixes?.map((e, n) => {
      if (!e.espinha?.length) return e;
      const { boca } = bocaEDirecao(pecaPrevia.perfil, e, trisCorpo);
      const t = direcoes[n] ?? direcoes[0]!;
      const mais = Array.from({ length: k }, (_, j) => [0, 1, 2].map((i) => Number((boca[i]! + t[i]! * (j + 1) * CARREIRA_CM).toFixed(3))) as Vec3);
      return { ...e, espinha: [...e.espinha, ...mais] };
    });
    console.log(`${boneco} ${id}: +${k} carreiras retas para a boca entrar no corpo`);
  }
  const projeto = extras.size || ia ? await gerarProjeto(v.valor, { titulo, ...(ia ? { ia } : {}) }) : rascunho;
  ajustarPrevia(projeto.previa, c.pecas, new Map((v.valor.detalhes ?? []).map((d) => [d.id, d.posicao.presaEm ?? c.raiz])), c.raiz);
  return { analise: v.valor, projeto };
}

if (import.meta.main) {
  mkdirSync(PASTA, { recursive: true });
  const ia = process.argv.includes('--ia') ? await modeloDoAmbiente() : undefined;
  for (const boneco of process.argv.slice(2).filter((a) => !a.startsWith('--'))) {
    const { analise, projeto } = await projetoDaMalha(boneco, ia);
    writeFileSync(join('resultados/visao', `${boneco}-malha.partes.json`), JSON.stringify(analise, null, 1));
    salvarProjeto(`${boneco}-malha`, analise, projeto);
    writeFileSync(join(PASTA, `${boneco}.previa.obj`), previaEmObj(projeto));
    for (const r of projeto.receitas) {
      console.log(`${boneco} ${r.parteId} ×${r.quantidade}: ${r.carreiras.length} carreiras, maior ${Math.max(...r.carreiras.map((x) => x.total))} pontos${r.aberto ? ', aberta' : ''}`);
    }
  }
}
