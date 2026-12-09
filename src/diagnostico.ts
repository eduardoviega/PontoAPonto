// Diagnóstico por etapa: segue cada parte e cada detalhe do boneco pelas etapas da Junção B
// (visão → conversão → conferência → receita → prévia 3D) e aponta ONDE a fidelidade se perde.
//
// Cada achado tem um tipo, porque cada tipo pede uma correção diferente:
// - leitura:       a IA viu errado (forma, quantidade, cor). Corrige-se no prompt, no modelo ou na tela de ajuste.
// - representacao: a IA pode até ter visto certo, mas o formato não tem como dizer (detalhe com duas cores,
//                  boca em arco, direção de uma cauda). Corrige-se no schema e no código.
// - calculo:       a receita não bate com a medida pedida (e o 3D sai da receita, então mostra o desvio).
// - posicao:       o encaixe no 3D é uma suposição do código (posição pelo texto, direção pela superfície).
// Sem IA: é só leitura dos dados que cada etapa produziu.

import type { AnalisePartes, Detalhe, Parte } from './tipos.ts';
import type { Projeto } from './pipeline.ts';
import type { PecaPrevia, Vec3 } from './previa.ts';
import { corParaHex } from './previa.ts';
import { dimensoesDeCalculo } from './gerador.ts';
import { TENSAO_PADRAO } from './tipos.ts';
import { completarDetalhe, descreverFormato, formaPeloNome } from './detalhes.ts';

export const ETAPAS = ['visao', 'conversao', 'conferencia', 'receita', 'previa'] as const;
export type Etapa = (typeof ETAPAS)[number];
export type TipoFalha = 'leitura' | 'representacao' | 'calculo' | 'posicao';

export interface Achado {
  etapa: Etapa;
  tipo: TipoFalha;
  gravidade: 'alerta' | 'info';
  texto: string;
}

export interface LinhaDiagnostico {
  id: string;
  nome: string;
  categoria: 'parte' | 'detalhe';
  /** O que cada etapa produziu para este elemento, em uma linha. */
  etapas: Record<Etapa, string>;
  achados: Achado[];
}

export interface Diagnostico {
  linhas: LinhaDiagnostico[];
  /** Alertas por tipo: mostra qual tipo de falha domina neste boneco. */
  alertas: Record<TipoFalha, number>;
  /** A resposta bruta da visão estava guardada? (sem ela, visão e conversão não se separam). */
  brutaDisponivel: boolean;
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const ehObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const cm = (v: number): string => `${Number(v.toFixed(1)).toString().replace('.', ',')} cm`;
const pct = (v: number): string => `${Math.round(v * 100)}%`;

/** Direção em palavras, do ponto de vista de quem olha o boneco de frente (+z = frente, +x = direita de quem olha). */
export function direcaoEmPalavras(d: Vec3): string {
  const [x, y, z] = d;
  const partes: string[] = [];
  if (y > 0.35) partes.push('cima');
  if (y < -0.35) partes.push('baixo');
  if (z > 0.35) partes.push('frente');
  if (z < -0.35) partes.push('trás');
  if (x > 0.35) partes.push('direita de quem olha');
  if (x < -0.35) partes.push('esquerda de quem olha');
  const texto = partes.join(' + ') || 'indefinida';
  return Math.abs(y) < 0.3 ? `${texto} (quase horizontal)` : texto;
}

const NOME_ANGULO = (a: number): string => {
  const n = ((a % 360) + 360) % 360;
  if (n < 23 || n >= 338) return 'frente';
  if (n < 68) return 'frente-direita';
  if (n < 113) return 'direita';
  if (n < 158) return 'trás-direita';
  if (n < 203) return 'costas';
  if (n < 248) return 'trás-esquerda';
  if (n < 293) return 'esquerda';
  return 'frente-esquerda';
};

/** "preto e branco", "preto/branco", "azul, branco" → mais de uma cor num campo de cor só. */
const COR_COMPOSTA = /\s(e|com)\s|[\/,+&]/i;

function textoPosicao(p: Pick<Parte, 'posicao'>): string {
  const pos = p.posicao;
  if (pos.presaEm === null) return 'peça principal';
  const num = pos.alturaRel !== undefined ? ` · altura ${pct(pos.alturaRel)}, ${pos.anguloGraus ?? 0}° (${NOME_ANGULO(pos.anguloGraus ?? 0)})` : '';
  const dir = pos.direcao && pos.direcao !== 'superficie' ? ` · aponta: ${pos.direcao}` : '';
  return `em ${pos.presaEm}, "${pos.local}"${num}${dir}`;
}

/** Medidas que a peça 3D deveria ter, a partir da parte (forma mais próxima nas livres). */
function alvo3D(p: Parte): { altura?: number; largura?: number } {
  const forma = p.tipo === 'primitiva' ? p.forma : p.formaMaisProxima;
  // Peça achatada: o 3D a mostra achatada, então a largura comparada é a da foto (a medida pedida, sem converter).
  const d = p.achatada ? p.dimensoesCm : dimensoesDeCalculo(p);
  if (forma === 'esfera') return { altura: d.diametro, largura: d.diametro };
  if (forma === 'oval') return { altura: d.altura, largura: d.comprimento };
  if (forma === 'perfil') return { altura: d.altura, largura: d.perfil ? Math.max(...d.perfil) : undefined };
  return { altura: d.altura, largura: d.diametro };
}

function medida3D(peca: PecaPrevia): { altura: number; largura: number } {
  const altura = peca.perfil.at(-1)?.[1] ?? 0;
  const raio = Math.max(...peca.perfil.map(([r]) => r));
  return { altura, largura: 2 * raio * peca.escalaXZ[0] };
}

// ---------------------------------------------------------------------------
// Partes
// ---------------------------------------------------------------------------

function textoBrutaParte(b: Obj): string {
  const dims = ehObj(b.dimensoesMm)
    ? Object.entries(b.dimensoesMm).filter(([, v]) => typeof v === 'number' && v > 0).map(([k, v]) => `${k} ${v} mm`).join(', ')
    : '?';
  const faixas = Array.isArray(b.faixas) && b.faixas.length
    ? ` · faixas ${b.faixas.map((f) => (ehObj(f) ? `${f.cor}@${f.dePct}%` : '?')).join(', ')}` : '';
  return `${b.tipo} ${b.forma} ×${b.quantidade} · ${dims} · ${b.presaEm ? `em ${b.presaEm} ${b.alturaPct}%/${b.anguloGraus}°` : 'principal'}` +
    ` · final ${b.final}${b.achatada ? ' · achatada' : ''}${faixas} · confiança ${b.confiancaPct}%`;
}

function diagnosticarParte(p: Parte, projeto: Projeto, bruta: Obj | undefined, porId: Map<string, Parte>): LinhaDiagnostico {
  const achados: Achado[] = [];
  const add = (etapa: Etapa, tipo: TipoFalha, gravidade: Achado['gravidade'], texto: string): void => {
    achados.push({ etapa, tipo, gravidade, texto });
  };
  const forma = p.tipo === 'primitiva' ? p.forma : `livre (≈ ${p.formaMaisProxima})`;

  // 1. Visão (bruta) e 2. conversão
  let visao = 'resposta bruta não guardada (rode a visão de novo para separar visão e conversão)';
  if (bruta) {
    visao = textoBrutaParte(bruta);
    const conf = Number(bruta.confiancaPct);
    if (conf > 100 || conf < 0) add('conversao', 'leitura', 'info', `confiança ${conf}% fora de 0–100: ajustada.`);
    const ang = Number(bruta.anguloGraus);
    if (ang >= 360 || ang < 0) add('conversao', 'leitura', 'info', `ângulo ${ang}° fora de 0–359: normalizado.`);
    if (bruta.achatada === true && !p.achatada) add('conversao', 'representacao', 'info', 'lida como achatada, mas é rasa demais: virou aplique (peça aberta e plana).');
    if (bruta.achatada === true && bruta.final === 'fechado') add('conversao', 'representacao', 'info', 'achatada com final "fechado": virou aberta (peça achatada é costurada pela borda).');
    if (Array.isArray(bruta.faixas) && bruta.faixas.length > 0 && !p.faixas?.length) add('conversao', 'representacao', 'info', 'as faixas eram de uma cor só (a da peça) e foram descartadas.');
  }
  const dims = Object.entries(p.dimensoesCm)
    .map(([k, v]) => (Array.isArray(v) ? `${k} ${v.map((x) => cm(x)).join('/')}` : `${k} ${cm(v as number)}`)).join(', ');
  const conversao = `${forma} ×${p.quantidade} · ${dims} · ${textoPosicao(p)}${p.achatada ? ' · achatada' : ''}` +
    `${p.faixas?.length ? ` · faixas ${p.faixas.map((f) => `${f.cor}@${pct(f.de)}`).join(', ')}` : ''}`;

  // 3. Conferência
  let conferencia = 'sem conferência (feita antes das decisões tipadas ou modelo de decisão indisponível)';
  if (p.conferencia) {
    const c = p.conferencia;
    const qtd = c.quantidade !== undefined ? `; ${c.quantidade === 5 ? '5 ou mais' : c.quantidade} peça(s) (${pct(c.probQuantidade ?? 0)})` : '';
    conferencia = `modelo de decisão: ${c.forma} (${pct(c.probForma)}); aberta ${pct(c.probAberta)}${qtd} · ${c.concorda ? 'concorda' : 'DISCORDA'}`;
    const lidaQtd = Math.min(5, p.quantidade);
    if (c.quantidade !== undefined && c.quantidade !== lidaQtd) {
      add('conferencia', 'leitura', 'alerta', `a visão contou ${p.quantidade} e o modelo de decisão, ${c.quantidade} (${pct(c.probQuantidade ?? 0)}): confira na foto.`);
    } else if (!c.concorda) {
      add('conferencia', 'leitura', 'alerta', `o modelo de decisão discorda da visão: acha ${c.forma} (${pct(c.probForma)}).`);
    }
  }
  if (p.confianca < 0.4) add('conferencia', 'leitura', 'alerta', `confiança ${pct(p.confianca)}: leitura duvidosa.`);
  // Ímpar só vira alerta quando ninguém confirmou a contagem.
  const contagemConfirmada = p.conferencia?.quantidade !== undefined && p.conferencia.quantidade === Math.min(5, p.quantidade);
  if (p.quantidade > 1 && p.quantidade % 2 === 1 && !contagemConfirmada) {
    add('visao', 'leitura', 'alerta', `quantidade ${p.quantidade} (ímpar): confira na foto se não é uma peça só, ou um par.`);
  }

  // 4. Receita
  const rel = projeto.relatorio.find((r) => r.parteId === p.id);
  const rec = projeto.receitas.find((r) => r.parteId === p.id);
  let receita = 'sem receita';
  if (rel && rec) {
    const n = rec.carreiras.filter((c) => c.n > 0).length;
    const max = Math.max(...rec.carreiras.map((c) => c.total));
    const origem = { gerador: 'cálculo', ia: 'escrita pela IA', fallback: 'forma básica (reserva)' }[rec.origem];
    receita = `${origem} · ${n} carreiras, até ${max} pontos${rel.tentativas.length ? ` · ${rel.tentativas.length} tentativa(s)` : ''}` +
      `${rel.tecnicas?.length ? ` · técnicas: ${rel.tecnicas.join(', ')}` : ''}`;
    if (p.tipo === 'livre' && rec.origem === 'fallback') {
      const ultima = rel.tentativas.at(-1);
      const motivo = ultima?.falha ?? ultima?.erros[0] ?? 'sem IA';
      add('receita', 'calculo', 'alerta', `a IA não chegou a uma receita válida; ficou a forma básica. Último motivo: ${motivo}`);
    }
    for (const e of rel.erros) add('receita', 'calculo', 'alerta', e);
  }

  // 5. Prévia 3D
  const peca = projeto.previa.pecas.find((x) => x.parteId === p.id);
  let previa = 'não aparece no 3D';
  if (peca && peca.instancias.length) {
    const m = medida3D(peca);
    const a = alvo3D(p);
    const tolerancia = p.tipo === 'livre' ? 0.4 : 0.25;
    // Limite da tensão: o crochê não tem resolução menor que ~2 carreiras na altura e o anel de 6 pontos na largura.
    // Peça pequena que erra menos que isso não tem receita melhor com esse fio: não é erro de cálculo.
    const t = rec?.tensao ?? TENSAO_PADRAO;
    const resolucao = Math.max(2 * t.alturaCarreiraCm, 6 / t.pontosPorCm / Math.PI);
    const desvios: string[] = [];
    const noLimite: string[] = [];
    const conferir = (nome: string, feito: number, pedido: number | undefined): void => {
      if (!pedido || Math.abs(feito / pedido - 1) <= tolerancia) return;
      (Math.abs(feito - pedido) <= resolucao ? noLimite : desvios).push(`${nome} ${cm(feito)} (pedido ${cm(pedido)})`);
    };
    conferir('altura', m.altura, a.altura);
    conferir('largura', m.largura, a.largura);
    if (noLimite.length) {
      add('previa', 'calculo', 'info', `limite da tensão: ${noLimite.join(' e ')}. A diferença é menor que 2 carreiras ou que o anel inicial; ` +
        'só diminui com o boneco maior ou com linha mais fina.');
    }
    if (desvios.length) {
      add('previa', 'calculo', 'alerta', `a peça que a receita produz tem ${desvios.join(' e ')}: o desvio vem da receita, não do desenho.`);
    }
    const aberta = (peca.perfil.at(-1)?.[0] ?? 0) > 0;
    let direcao = '';
    if (p.posicao.presaEm !== null) {
      const dirs = peca.instancias.map((i) => (aberta ? direcaoEmPalavras([-i.eixo[0], -i.eixo[1], -i.eixo[2]]) : 'em pé'));
      direcao = aberta ? ` · ponta solta aponta para: ${[...new Set(dirs)].join(' | ')}` : ' · fechada, em pé encostada';
      if (p.posicao.alturaRel === undefined) {
        add('previa', 'posicao', 'info', `posição lida do texto "${p.posicao.local}" (aproximada): a visão não deu altura e ângulo.`);
      }
      const destino = porId.get(p.posicao.presaEm);
      // A ponta solta (−eixo) de uma peça presa embaixo (perna, rabo) quase sempre pende ou apoia no chão.
      const naoPende = peca.instancias.some((i) => -i.eixo[1] > -0.6);
      const temDirecao = p.posicao.direcao !== undefined && p.posicao.direcao !== 'superficie';
      if (temDirecao) {
        direcao += ` · direção pedida: ${p.posicao.direcao}`;
      } else if (aberta && !p.achatada && naoPende && (p.posicao.alturaRel ?? 0.5) <= 0.35) {
        add('previa', 'leitura', 'alerta',
          `peça aberta presa embaixo (${pct(p.posicao.alturaRel ?? 0.5)}) sem direção: sai perpendicular à superfície e não pende. ` +
          `Se na foto ela pende ou sobe, falta a "direcao" (a visão não deu; dá para escolher na tela de ajuste).`);
      } else if (aberta) {
        add('previa', 'posicao', 'info', 'sem direção: a peça sai perpendicular à superfície.');
      }
      if (destino && peca.instancias.length > 1 && p.quantidade !== peca.instancias.length) {
        add('previa', 'posicao', 'info', `${peca.instancias.length} cópias no 3D para quantidade ${p.quantidade}.`);
      }
    }
    previa = `${peca.instancias.length} cópia(s) · ${cm(m.altura)} de altura × ${cm(m.largura)} de largura${direcao}` +
      `${peca.segmentos.length > 1 ? ` · ${peca.segmentos.length} faixas de cor` : ''}`;
  }

  return { id: p.id, nome: p.nome, categoria: 'parte', etapas: { visao, conversao, conferencia, receita, previa }, achados };
}

// ---------------------------------------------------------------------------
// Detalhes
// ---------------------------------------------------------------------------

function diagnosticarDetalhe(d: Detalhe, projeto: Projeto, bruta: Obj | undefined, porId: Map<string, Parte>): LinhaDiagnostico {
  const achados: Achado[] = [];
  const add = (etapa: Etapa, tipo: TipoFalha, gravidade: Achado['gravidade'], texto: string): void => {
    achados.push({ etapa, tipo, gravidade, texto });
  };
  const visao = bruta
    ? `${bruta.material} ${bruta.forma ?? '(sem forma)'} ${bruta.cor}${Array.isArray(bruta.camadas) && bruta.camadas.length ? ` + ${bruta.camadas.map((x) => (ehObj(x) ? x.cor : '?')).join(', ')}` : ''}` +
      ` ×${bruta.quantidade} · ${bruta.tamanhoMm}${bruta.larguraMm ? ` × ${bruta.larguraMm}` : ''} mm${bruta.rotacaoGraus ? ` · giro ${bruta.rotacaoGraus}°` : ''}` +
      ` · em ${bruta.presaEm} ${bruta.alturaPct}%/${bruta.anguloGraus}° ("${bruta.local}")`
    : 'resposta bruta não guardada';
  const conversao = `${d.material} ${d.forma ?? '(sem formato)'} ${d.cor}${d.camadas?.length ? ` + ${d.camadas.map((x) => x.cor).join(', ')}` : ''}` +
    ` ×${d.quantidade} · ${cm(d.tamanhoCm)}${d.larguraCm ? ` × ${cm(d.larguraCm)}` : ''}${d.rotacaoGraus ? ` · giro ${d.rotacaoGraus}°` : ''} · ${textoPosicao(d)}`;

  const c = completarDetalhe(d);
  // O que o código deduziu (análise sem formato ou com cor composta) é suposição: aparece como info.
  for (const deducao of c.deducoes) add('conversao', 'representacao', 'info', `${deducao} (a análise não dizia).`);
  if (d.camadas?.length === undefined && COR_COMPOSTA.test(d.cor) && c.camadas.length === 0) {
    add('conversao', 'representacao', 'alerta', `a cor "${d.cor}" parece ter mais de uma cor, mas não deu para separar: o 3D pintou de ${corParaHex(d.cor)}.`);
  }
  const pelaPalavra = formaPeloNome(`${d.nome} ${d.id}`);
  if (d.forma !== undefined && d.forma !== pelaPalavra && pelaPalavra !== 'circulo' && d.forma === 'circulo') {
    add('visao', 'leitura', 'alerta', `a visão disse "círculo" para "${d.nome}", que costuma ser ${pelaPalavra}: confira na foto.`);
  }
  const destino = d.posicao.presaEm ? porId.get(d.posicao.presaEm) : undefined;
  if (destino) {
    const dd = dimensoesDeCalculo(destino);
    const tamanhoDestino = Math.max(dd.diametro ?? 0, dd.largura ?? 0, dd.comprimento ?? 0);
    // Só para círculo: linha, arco, V e oval podem ser compridos (sobrancelha de lado a lado, mancha da barriga).
    if (tamanhoDestino > 0 && c.forma === 'circulo' && d.tamanhoCm > tamanhoDestino * 0.45) {
      add('visao', 'leitura', 'alerta', `${cm(d.tamanhoCm)} numa peça de ${cm(tamanhoDestino)}: grande demais para um disco (talvez a medida seja o comprimento de uma linha).`);
    }
  }
  if (d.quantidade > 1 && d.quantidade % 2 === 1) add('visao', 'leitura', 'alerta', `quantidade ${d.quantidade} (ímpar): confira na foto.`);

  const det = projeto.previa.detalhes.find((x) => x.id === d.id);
  let previa = 'não aparece no 3D';
  if (det) {
    const forma = det.material === 'olho-de-seguranca' && c.forma === 'circulo' ? `meia esfera de ${cm(c.tamanhoCm)}` : descreverFormato(c);
    const viradas = [...new Set(det.instancias.map((i) => direcaoEmPalavras(i.eixo)))].join(' | ');
    previa = `${det.instancias.length} × ${forma} · cor ${det.cor}${det.camadas.length ? ` + ${det.camadas.map((x) => x.cor).join(', ')}` : ''} · virado para: ${viradas}`;
    if (d.posicao.alturaRel === undefined) add('previa', 'posicao', 'info', `posição lida do texto "${d.posicao.local}" (aproximada).`);
  }
  return {
    id: d.id, nome: d.nome, categoria: 'detalhe',
    etapas: { visao, conversao, conferencia: '— (o modelo de decisão só confere as partes)', receita: '— (detalhe não tem receita)', previa },
    achados,
  };
}

// ---------------------------------------------------------------------------

export function diagnosticar(analise: AnalisePartes, projeto: Projeto, bruta?: unknown): Diagnostico {
  const b = ehObj(bruta) ? bruta : undefined;
  const brutasPartes = new Map<string, Obj>();
  const brutasDetalhes = new Map<string, Obj>();
  if (b && Array.isArray(b.partes)) for (const x of b.partes) if (ehObj(x) && typeof x.id === 'string') brutasPartes.set(x.id, x);
  if (b && Array.isArray(b.detalhes)) for (const x of b.detalhes) if (ehObj(x) && typeof x.id === 'string') brutasDetalhes.set(x.id, x);
  const porId = new Map(analise.partes.map((p) => [p.id, p]));

  const linhas = [
    ...analise.partes.map((p) => diagnosticarParte(p, projeto, brutasPartes.get(p.id), porId)),
    ...(analise.detalhes ?? []).map((d) => diagnosticarDetalhe(d, projeto, brutasDetalhes.get(d.id), porId)),
  ];
  const alertas: Record<TipoFalha, number> = { leitura: 0, representacao: 0, calculo: 0, posicao: 0 };
  for (const l of linhas) for (const a of l.achados) if (a.gravidade === 'alerta') alertas[a.tipo]++;
  return { linhas, alertas, brutaDisponivel: b !== undefined };
}
