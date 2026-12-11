// Etapa 6: montagem.
// O código confere se cada parte cabe onde vai ser costurada (pela circunferência das aberturas)
// e monta a ordem e o texto-base das instruções. A IA pode reescrever o texto (escreverMontagemIA),
// mas os números e a ordem vêm daqui.

import type { Detalhe, Parte, Receita } from './tipos.ts';
import { estimarMedidas } from './medidas.ts';
import type { ModeloIA, Uso } from './ia/cliente.ts';
import { TEMPERATURA, usoZero } from './ia/cliente.ts';
import { completarDetalhe, descreverFormato } from './detalhes.ts';
import { ehAplique } from './previa.ts';

/** Abertura maior que esta fração da circunferência máxima da parte de destino não assenta direito. */
export const FRACAO_MAX_ABERTURA = 0.8;

export interface Costura {
  parteId: string;
  nome: string;
  presaEm: string | null;
  local: string;
  quantidade: number;
  aberto: boolean;
  /** Peça achatada: as duas camadas da borda são costuradas juntas, então a costura mede metade da abertura. */
  achatada?: boolean;
  /** Pontos da borda que será costurada (abertura; numa peça fechada, a carreira mais larga). */
  pontosBorda: number;
  bordaCm: number;
  /** Circunferência máxima da parte de destino (cm). */
  destinoCm?: number;
}

export interface Montagem {
  /** Ordem de costura: da peça principal para as pontas (cada parte depois daquela em que é presa). */
  ordem: Costura[];
  problemas: string[];
  avisos: string[];
  passos: string[];
}

const cm = (x: number): string => x.toFixed(1).replace('.', ',');
/** Artigo pela terminação ("cabeça" → a, "braço" → o). Heurística simples; erra em casos como "mapa". */
const artigo = (nome: string): string => (/(a|ã|as)$/.test(nome.trim().split(' ')[0] ?? '') ? 'a' : 'o');

export function planejarMontagem(partes: readonly Parte[], receitas: readonly Receita[], detalhes: readonly Detalhe[] = []): Montagem {
  const porId = new Map(receitas.map((r) => [r.parteId, r]));
  const parteDe = new Map(partes.map((p) => [p.id, p]));
  const problemas: string[] = [];
  const avisos: string[] = [];

  // Ordem em largura a partir das peças principais.
  const filhos = new Map<string | null, Parte[]>();
  for (const p of partes) {
    const k = p.posicao.presaEm;
    filhos.set(k, [...(filhos.get(k) ?? []), p]);
  }
  const ordemPartes: Parte[] = [];
  const fila: (string | null)[] = [null];
  while (fila.length) {
    const atual = fila.shift()!;
    for (const f of filhos.get(atual) ?? []) {
      ordemPartes.push(f);
      fila.push(f.id);
    }
  }

  const ordem: Costura[] = [];
  for (const p of ordemPartes) {
    const r = porId.get(p.id);
    if (!r) {
      problemas.push(`A parte "${p.nome}" não tem receita.`);
      continue;
    }
    const m = estimarMedidas(r);
    // Achatada: a borda dobra ao meio e a costura pega as duas camadas juntas (metade dos pontos de cada lado).
    const borda = r.aberto ? r.pontosFinais : m.pontosMax;
    const pontosBorda = r.achatada ? Math.ceil(borda / 2) : borda;
    const bordaCm = pontosBorda / r.tensao.pontosPorCm;
    const destino = p.posicao.presaEm ? porId.get(p.posicao.presaEm) : undefined;
    const destinoCm = destino ? estimarMedidas(destino).circunferenciaMaxCm : undefined;
    ordem.push({
      parteId: p.id, nome: p.nome, presaEm: p.posicao.presaEm, local: p.posicao.local, quantidade: p.quantidade,
      aberto: r.aberto, ...(r.achatada ? { achatada: true } : {}), pontosBorda, bordaCm, ...(destinoCm !== undefined ? { destinoCm } : {}),
    });

    // Aplique é costurado por cima pela borda: a borda não precisa caber numa circunferência do destino.
    if (destino && destinoCm !== undefined && r.aberto && !ehAplique(p)) {
      const nomeDestino = parteDe.get(destino.parteId)?.nome ?? destino.parteId;
      if (bordaCm > destinoCm * FRACAO_MAX_ABERTURA) {
        problemas.push(
          `A abertura d${artigo(p.nome)} ${p.nome} (${pontosBorda} pontos, ${cm(bordaCm)} cm) é grande demais para ` +
            `${artigo(nomeDestino)} ${nomeDestino} (circunferência máxima de ${cm(destinoCm)} cm). ` +
            `Diminua ${artigo(p.nome)} ${p.nome} ou aumente ${artigo(nomeDestino)} ${nomeDestino}.`,
        );
      } else if (bordaCm > destinoCm * 0.6) {
        avisos.push(
          `A abertura d${artigo(p.nome)} ${p.nome} (${cm(bordaCm)} cm) ocupa boa parte d${artigo(nomeDestino)} ${nomeDestino} ` +
            `(${cm(destinoCm)} cm): costure com a peça bem cheia para não franzir.`,
        );
      }
    }
  }

  // Partes iguais costuradas juntas no mesmo destino: a ordem da receita já está certa, só avisa da simetria.
  for (const c of ordem) {
    if (c.quantidade > 1) avisos.push(`Prenda as ${c.quantidade} peças de "${c.nome}" com alfinetes antes de costurar, para conferir a simetria.`);
  }

  return { ordem, problemas, avisos, passos: passosBase(ordem, parteDe, detalhes) };
}

const mmOuCm = (d: Detalhe): string => (d.tamanhoCm < 2 ? `${Math.round(d.tamanhoCm * 10)} mm` : `${cm(d.tamanhoCm)} cm`);

/** Passo de um detalhe (olho, bordado, feltro, botão) sobre a parte de destino. */
function passoDetalhe(bruto: Detalhe, destino: string): string {
  const d = completarDetalhe(bruto);
  const onde = `n${artigo(destino)} ${destino}${d.posicao.local ? ` (${d.posicao.local})` : ''}`;
  const qtd = d.quantidade > 1 ? `${d.quantidade} ` : '';
  const camadas = d.camadas.length ? ` Por cima, ${d.material === 'bordado' ? 'borde' : 'aplique'} ${d.camadas.map((c) => `um ponto ${c.cor}`).join(' e ')} (brilho/pupila).` : '';
  switch (d.material) {
    case 'olho-de-seguranca':
      return `Antes de encher ${artigo(destino)} ${destino}, encaixe ${qtd ? `os ${qtd}` : 'o '}${d.nome} (olho de segurança ${d.cor} de ${mmOuCm(d)}) ${onde} e trave por dentro.`;
    case 'bordado':
      return `Borde ${artigo(d.nome)} ${d.nome} com linha ${d.cor} ${onde}: ${descreverFormato(d)}.${camadas}`;
    case 'feltro':
      return `Recorte ${qtd}${d.nome} em feltro ${d.cor} (${descreverFormato(d)}) e costure ou cole ${onde}.${camadas}`;
    case 'botao':
      return `Costure ${qtd ? `os ${qtd}` : 'o '}${d.nome} (botão ${d.cor} de ${mmOuCm(d)}) ${onde}.`;
  }
}

function passosBase(ordem: readonly Costura[], parteDe: Map<string, Parte>, detalhes: readonly Detalhe[] = []): string[] {
  const passos: string[] = [];
  // Olhos de segurança travam por dentro: vão antes de encher e fechar a peça. Os outros detalhes vão no fim.
  const nomeDe = (id: string | null): string => (id ? (parteDe.get(id)?.nome ?? id) : '');
  for (const d of detalhes) if (d.material === 'olho-de-seguranca') passos.push(passoDetalhe(d, nomeDe(d.posicao.presaEm)));
  for (const c of ordem) {
    if (!c.presaEm) continue;
    const destino = parteDe.get(c.presaEm)?.nome ?? c.presaEm;
    const qtd = c.quantidade > 1 ? `as ${c.quantidade} peças de ${c.nome}` : `${artigo(c.nome)} ${c.nome}`;
    const onde = c.local ? ` (${c.local})` : '';
    passos.push(
      c.achatada
        ? `Achate ${qtd} sem encher e costure n${artigo(destino)} ${destino}${onde}, pegando as duas camadas da borda juntas (${c.pontosBorda} pontos).`
        : c.aberto
        ? `Encha ${qtd} e costure pela abertura de ${c.pontosBorda} pontos n${artigo(destino)} ${destino}${onde}, ponto a ponto, com o fio deixado no arremate.`
        : `Costure ${qtd} n${artigo(destino)} ${destino}${onde}, passando a agulha pela carreira mais larga (${c.pontosBorda} pontos) e pela superfície da outra peça.`,
    );
  }
  for (const d of detalhes) if (d.material !== 'olho-de-seguranca') passos.push(passoDetalhe(d, nomeDe(d.posicao.presaEm)));
  passos.push('Esconda as pontas dos fios por dentro da peça e corte rente.');
  return passos;
}

// ---------------------------------------------------------------------------
// Texto das instruções escrito pela IA (opcional)
// ---------------------------------------------------------------------------

const SCHEMA_PASSOS = {
  type: 'object',
  additionalProperties: false,
  required: ['passos'],
  properties: { passos: { type: 'array', items: { type: 'string' } } },
} as const;

/**
 * Pede à IA uma versão mais clara dos passos. Aceita só se mantiver um passo por costura
 * e citar os mesmos números de pontos; senão fica com o texto-base.
 */
export async function escreverMontagemIA(ia: ModeloIA, m: Montagem, nomeBoneco: string): Promise<{ passos: string[]; uso: Uso; usouIA: boolean }> {
  try {
    const r = await ia.gerarJSON({
      etapa: 'montagem',
      esforco: 'low',
      temperatura: TEMPERATURA.montagem,
      sistema:
        'Você revisa instruções de montagem de amigurumi em português, para iniciantes. ' +
        'Reescreva cada passo de forma clara e acolhedora, mantendo a mesma ordem, um passo por item, ' +
        'e TODOS os números (pontos, quantidades) exatamente como estão. Não invente peças nem medidas.',
      texto: `Boneco: ${nomeBoneco}\nPassos:\n${m.passos.map((p, i) => `${i + 1}. ${p}`).join('\n')}`,
      schema: SCHEMA_PASSOS,
    });
    const v = r.valor as { passos?: unknown };
    const passos = Array.isArray(v.passos) ? v.passos.filter((p): p is string => typeof p === 'string') : [];
    const numeros = (t: string): string => (t.match(/\d+/g) ?? []).join(',');
    const ok = passos.length === m.passos.length && passos.every((p, i) => numeros(p) === numeros(m.passos[i]!));
    return ok ? { passos, uso: r.uso, usouIA: true } : { passos: m.passos, uso: r.uso, usouIA: false };
  } catch {
    return { passos: m.passos, uso: usoZero(), usouIA: false };
  }
}
