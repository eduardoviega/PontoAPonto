// Testes das melhorias 2, 3, 5, 6, 7 e 8: temperatura, decisões tipadas, posição em números,
// detalhes e peças achatadas, cor por carreira e base de técnicas. Nenhum teste chama a API.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEMPERATURA } from '../src/ia/cliente.ts';
import type { ModeloIA, PedidoDecisao, RespostaDecisao } from '../src/ia/cliente.ts';
import { criarModeloGemini, decidirComGemini } from '../src/ia/gemini.ts';
import type { ClienteGemini } from '../src/ia/gemini.ts';
import { analisarFoto, converterRespostaVisao } from '../src/ia/visao.ts';
import { conferirAnalise, perguntasDaAnalise } from '../src/ia/conferencia.ts';
import { escreverParteLivre, lerReceitaLivre, textoPedido } from '../src/ia/partes-livres.ts';
import { dimensoesDeCalculo, gerarFallback, gerarParte } from '../src/gerador.ts';
import { validarAnalise } from '../src/schema-partes.ts';
import { validarConsistencia } from '../src/consistencia.ts';
import { aplicarFaixas, coresDasCarreiras, metrosPorCor } from '../src/cores.ts';
import { linhasCarreiras } from '../src/texto.ts';
import { planejarMontagem } from '../src/montagem.ts';
import { estimarMedidas } from '../src/medidas.ts';
import { anguloDaInstancia, montarPrevia } from '../src/previa.ts';
import { gerarProjeto } from '../src/pipeline.ts';
import { carregarTecnicas, escolherTecnicas, lerTecnica } from '../src/tecnicas.ts';
import type { AnalisePartes, Carreira, Detalhe, ParteLivre, PartePrimitiva } from '../src/tipos.ts';
import { IAFalsa } from './ia-falsa.ts';

const urso = (): AnalisePartes => JSON.parse(readFileSync('test/dados/urso.partes.json', 'utf8'));
const img = [{ base64: 'AAAA', tipo: 'image/png' as const }];

const respostaVisao = {
  partes: [
    {
      id: 'cabeca', nome: 'cabeça', tipo: 'primitiva', forma: 'esfera', descricao: '', cor: 'bege', quantidade: 1, final: 'padrao',
      dimensoesMm: { diametro: 60, altura: 0, comprimento: 0, largura: 0 }, presaEm: '', local: '', alturaPct: 0, anguloGraus: 0,
      achatada: false, faixas: [{ cor: 'bege', dePct: 0 }, { cor: 'marrom', dePct: 60 }], confiancaPct: 90,
    },
    {
      id: 'orelha', nome: 'orelha', tipo: 'primitiva', forma: 'cone', descricao: '', cor: 'marrom', quantidade: 2, final: 'fechado',
      dimensoesMm: { diametro: 25, altura: 20, comprimento: 0, largura: 0 }, presaEm: 'cabeca', local: 'topo', alturaPct: 95,
      anguloGraus: 400, achatada: true, faixas: [], confiancaPct: 70,
    },
  ],
  detalhes: [
    {
      id: 'olhos', nome: 'olhos', material: 'olho-de-seguranca', cor: 'preto', quantidade: 2, tamanhoMm: 8, presaEm: 'cabeca',
      local: 'frente', alturaPct: 55, anguloGraus: 25,
    },
  ],
};

// --- 2. Temperatura -------------------------------------------------------------

test('temperatura: baixa na visão, mais alta nas partes livres, e chega ao Gemini', async () => {
  const ia = new IAFalsa([respostaVisao]);
  await analisarFoto(ia, { imagens: img, alturaTotalCm: 10 });
  assert.equal(ia.pedidos[0]!.temperatura, TEMPERATURA.visao);
  assert.ok(TEMPERATURA.visao < TEMPERATURA.partesLivres);

  const pedidos: { config: { temperature?: number } }[] = [];
  const cliente = {
    models: {
      generateContent: async (p: { config: { temperature?: number } }) => {
        pedidos.push(p);
        return { text: '{}', candidates: [{ finishReason: 'STOP' }] };
      },
    },
  } as unknown as ClienteGemini;
  const g = criarModeloGemini({ cliente, modelo: 'x' });
  await g.gerarJSON({ etapa: 't', sistema: 's', texto: 't', schema: {}, temperatura: 0.2 });
  assert.equal(pedidos[0]!.config.temperature, 0.2);
  process.env.GEMINI_TEMPERATURA = 'padrao';
  try {
    await g.gerarJSON({ etapa: 't', sistema: 's', texto: 't', schema: {}, temperatura: 0.2 });
    assert.equal(pedidos[1]!.config.temperature, undefined, 'GEMINI_TEMPERATURA=padrao desliga');
  } finally {
    delete process.env.GEMINI_TEMPERATURA;
  }
});

// --- 3. Decisões tipadas ----------------------------------------------------------

test('Gemini Decisions: monta perguntas choice/noul com as fotos e lê as probabilidades', async () => {
  let recebido: any;
  const cliente = {
    models: {},
    decisions: {
      create: async (p: unknown) => {
        recebido = p;
        return {
          answers: {
            'forma-x': { type: 'choice', choice: 'cone', confidence: 0.8, probabilities: { esfera: 0.1, cone: 0.8, livre: 0.1 } },
            'aberta-x': { type: 'noul', confidence: 0.9, noul: 0.9 },
          },
          usage: { total_input_tokens: 1234 },
        };
      },
    },
  } as unknown as ClienteGemini;
  const r = await decidirComGemini(cliente, 'gemini-decision-1', {
    etapa: 't', texto: 'contexto', imagens: img,
    perguntas: { 'forma-x': { tipo: 'escolha', instrucoes: 'qual?', opcoes: { esfera: 'bola', cone: 'ponta' } }, 'aberta-x': { tipo: 'simnao', instrucoes: 'aberta?', seSim: 'sim' } },
  });
  assert.equal(recebido.model, 'gemini-decision-1');
  assert.equal(recebido.api_version, 'v1beta');
  assert.equal(recebido.input[0].type, 'image');
  assert.equal(recebido.input.at(-1).text, 'contexto');
  assert.equal(recebido.questions['forma-x'].type, 'choice');
  assert.equal(recebido.questions['aberta-x'].type, 'noul');
  assert.deepEqual(r.respostas['forma-x'], { tipo: 'escolha', escolha: 'cone', probabilidades: { esfera: 0.1, cone: 0.8, livre: 0.1 } });
  assert.deepEqual(r.respostas['aberta-x'], { tipo: 'simnao', probSim: 0.9 });
  assert.equal(r.uso.tokensEntrada, 1234);
  assert.equal(r.uso.tokensSaida, 0);
});

/** IA falsa com modelo de decisão programado. */
function comDecisor(respostas: unknown[], decidir: (p: PedidoDecisao) => RespostaDecisao | Error): ModeloIA & { decisoes: PedidoDecisao[] } {
  const base = new IAFalsa(respostas);
  const decisoes: PedidoDecisao[] = [];
  return {
    decisoes,
    gerarJSON: (p) => base.gerarJSON(p),
    async decidir(p) {
      decisoes.push(p);
      const r = decidir(p);
      if (r instanceof Error) throw r;
      return r;
    },
  };
}

test('conferência: a confiança vira probabilidade e a discordância é marcada (sem trocar a forma)', async () => {
  const a = urso();
  const perguntas = perguntasDaAnalise(a);
  assert.equal(Object.keys(perguntas).length, a.partes.length * 3);
  const cabeca = a.partes.find((p) => p.id === 'cabeca')!;
  const outra = a.partes.find((p) => p.quantidade === 2)!; // orelhas: o modelo de decisão vai contar 1
  const ia = comDecisor([], () => ({
    respostas: Object.fromEntries(
      a.partes.flatMap((p) => {
        const minha = p.tipo === 'livre' ? 'livre' : p.forma;
        const escolha = p.id === 'cabeca' ? 'oval' : minha;
        return [
          [`forma-${p.id}`, { tipo: 'escolha' as const, escolha, probabilidades: { [escolha]: 0.7, [minha]: p.id === 'cabeca' ? 0.2 : 0.7 } }],
          [`aberta-${p.id}`, { tipo: 'simnao' as const, probSim: p.aberto === true || (p.tipo === 'primitiva' && ['cilindro', 'cone'].includes(p.forma) && p.aberto !== false) ? 0.9 : 0.1 }],
          // A outra parte: o modelo de decisão conta 1 onde a visão leu outra quantidade.
          [`quantidade-${p.id}`, { tipo: 'escolha' as const, escolha: p.id === outra.id ? '1' : String(Math.min(5, p.quantidade)), probabilidades: { '1': 0.8, [String(Math.min(5, p.quantidade))]: p.id === outra.id ? 0.1 : 0.8 } }],
        ];
      }),
    ),
    uso: { chamadas: 1, tokensEntrada: 100, tokensSaida: 0 },
  }));
  const r = await conferirAnalise(ia, a, img);
  const c = r.analise.partes.find((p) => p.id === 'cabeca')!;
  assert.equal(c.conferencia?.concorda, false);
  assert.equal(c.conferencia?.forma, 'oval');
  assert.equal(c.tipo === 'primitiva' && c.forma, cabeca.tipo === 'primitiva' && cabeca.forma, 'a forma não muda sozinha');
  assert.ok(c.confianca < 0.3);
  const o = r.analise.partes.find((p) => p.id === outra.id)!;
  assert.deepEqual(r.discordancias, ['cabeça', outra.nome]);
  assert.equal(o.conferencia?.quantidade, 1);
  assert.equal(o.quantidade, 2, 'a quantidade não muda sozinha');
  assert.ok(o.confianca < 0.2, 'quantidade improvável derruba a confiança');
  assert.equal(r.analise.partes.find((p) => p.id === 'braco')!.conferencia?.concorda, true);
  assert.equal(validarAnalise(r.analise).ok, true);
});

test('visão: conferência roda depois da leitura; se o modelo de decisão falhar, a análise segue', async () => {
  const ia = comDecisor([respostaVisao], () => new Error('sem cota'));
  const r = await analisarFoto(ia, { imagens: img, alturaTotalCm: 10 });
  assert.deepEqual(r.conferencia, { feita: false, motivo: 'sem cota' });
  assert.equal(r.analise.partes.length, 2);
  const semConferir = comDecisor([respostaVisao], () => new Error('não devia chamar'));
  const r2 = await analisarFoto(semConferir, { imagens: img, alturaTotalCm: 10, conferir: false });
  assert.equal(r2.conferencia, undefined);
  assert.equal(semConferir.decisoes.length, 0);
});

// --- 5. Posição em números --------------------------------------------------------

test('visão: altura % e ângulo viram posicao.alturaRel e anguloGraus; detalhes em mm viram cm', () => {
  const a = converterRespostaVisao(respostaVisao, 10) as AnalisePartes;
  const v = validarAnalise(a);
  assert.equal(v.ok, true, v.ok ? '' : v.erros.join(' '));
  const [cabeca, orelha] = a.partes;
  assert.deepEqual(cabeca!.posicao, { presaEm: null, local: '' }, 'a peça principal não tem posição numérica');
  assert.deepEqual(orelha!.posicao, { presaEm: 'cabeca', local: 'topo', alturaRel: 0.95, anguloGraus: 40 });
  assert.deepEqual(cabeca!.faixas, [{ cor: 'bege', de: 0 }, { cor: 'marrom', de: 0.6 }]);
  assert.equal(orelha!.achatada, true);
  assert.equal(orelha!.aberto, true, 'achatada termina aberta');
  assert.equal(a.detalhes?.[0]?.tamanhoCm, 0.8);
  assert.equal(a.detalhes?.[0]?.posicao.anguloGraus, 25);
});

test('prévia: ângulo 90 fica à direita de quem olha (+x), 0 na frente (+z), topo em cima; o par espelha', () => {
  const cabeca: PartePrimitiva = {
    id: 'cabeca', nome: 'cabeça', tipo: 'primitiva', forma: 'esfera', cor: 'bege', quantidade: 1, dimensoesCm: { diametro: 6 },
    posicao: { presaEm: null, local: '' }, confianca: 1,
  };
  const bola = (id: string, alturaRel: number, anguloGraus: number, quantidade = 1): PartePrimitiva => ({
    id, nome: id, tipo: 'primitiva', forma: 'esfera', cor: 'preto', quantidade, dimensoesCm: { diametro: 1 },
    posicao: { presaEm: 'cabeca', local: '', alturaRel, anguloGraus }, confianca: 1,
  });
  const partes = [cabeca, bola('direita', 0.5, 90), bola('frente', 0.5, 0), bola('topo', 1, 0), bola('par', 0.6, 30, 2)];
  const p = montarPrevia(partes, partes.map((x) => gerarParte(x)));
  const centro = (id: string, k = 0) => {
    const inst = p.pecas.find((x) => x.parteId === id)!.instancias[k]!;
    return inst.origem;
  };
  assert.ok(centro('direita')[0] > 2.5 && Math.abs(centro('direita')[2]) < 0.5);
  assert.ok(centro('frente')[2] > 2.5 && Math.abs(centro('frente')[0]) < 0.5);
  assert.ok(centro('topo')[1] > 5.5);
  assert.ok(centro('par', 0)[0] > 0 && centro('par', 1)[0] < 0, 'par espelhado');
  assert.equal(anguloDaInstancia(0, 1, 2), 340, 'na linha do meio o par abre para os lados');
});

// --- 6. Achatada e detalhes ----------------------------------------------------------

test('achatada: o diâmetro é a largura achatada; a peça fica menor, aberta e com a nota', () => {
  const orelha: PartePrimitiva = {
    id: 'orelha', nome: 'orelha', tipo: 'primitiva', forma: 'cone', cor: 'marrom', quantidade: 2, dimensoesCm: { diametro: 3, altura: 2.5 },
    posicao: { presaEm: 'cabeca', local: 'topo' }, confianca: 1,
  };
  assert.equal(dimensoesDeCalculo({ ...orelha, achatada: true }).diametro, 1.91);
  const cheia = gerarParte(orelha);
  const achatada = gerarParte({ ...orelha, achatada: true });
  const max = (cs: Carreira[]) => Math.max(...cs.map((c) => c.total));
  assert.ok(max(achatada.carreiras) < max(cheia.carreiras));
  assert.equal(achatada.aberto, true);
  assert.equal(achatada.achatada, true);
  assert.ok(achatada.notas.some((n) => /não encha/.test(n)));
  const v = validarAnalise({ versao: 1, alturaTotalCm: 10, partes: [{ ...orelha, posicao: { presaEm: null, local: '' }, achatada: true, aberto: false }] });
  assert.equal(v.ok, false);
});

test('montagem: achatada costura metade dos pontos; olhos de segurança vêm antes de encher', () => {
  const a = urso();
  const orelha = a.partes.find((p) => p.id === 'orelha')!;
  orelha.achatada = true;
  orelha.aberto = true;
  const detalhes: Detalhe[] = [
    { id: 'olhos', nome: 'olhos', material: 'olho-de-seguranca', cor: 'preto', quantidade: 2, tamanhoCm: 0.8, posicao: { presaEm: 'cabeca', local: 'frente' } },
    { id: 'boca', nome: 'boca', material: 'bordado', cor: 'preto', quantidade: 1, tamanhoCm: 1, posicao: { presaEm: 'cabeca', local: 'frente' } },
  ];
  const receitas = a.partes.map((p) => (p.tipo === 'primitiva' ? gerarParte(p) : gerarFallback(p)));
  const m = planejarMontagem(a.partes, receitas, detalhes);
  const costura = m.ordem.find((c) => c.parteId === 'orelha')!;
  const r = receitas.find((x) => x.parteId === 'orelha')!;
  assert.equal(costura.pontosBorda, Math.ceil((r.aberto ? r.pontosFinais : estimarMedidas(r).pontosMax) / 2));
  assert.match(m.passos[0]!, /olho de segurança/);
  assert.ok(m.passos.some((p) => /Achate as 2 peças de orelha/.test(p)));
  assert.match(m.passos.at(-2)!, /Borde a boca/);
});

test('detalhes: validados, entram nos materiais e na prévia 3D', async () => {
  const a = urso();
  a.detalhes = [{ id: 'olhos', nome: 'olhos', material: 'olho-de-seguranca', cor: 'preto', quantidade: 2, tamanhoCm: 0.9, posicao: { presaEm: 'cabeca', local: 'frente', alturaRel: 0.55, anguloGraus: 25 } }];
  assert.equal(validarAnalise(a).ok, true);
  const sem = validarAnalise({ ...a, detalhes: [{ ...a.detalhes[0]!, posicao: { presaEm: null, local: '' } }] });
  assert.equal(sem.ok, false);
  const p = await gerarProjeto(a);
  assert.match(p.markdown, /Olhos de segurança: 2 × 9 mm preto/);
  assert.equal(p.previa.detalhes.length, 1);
  assert.equal(p.previa.detalhes[0]!.instancias.length, 2);
  const [o1, o2] = p.previa.detalhes[0]!.instancias;
  assert.ok(o1!.origem[0] * o2!.origem[0] < 0, 'um olho de cada lado');
});

// --- 7. Cor por carreira ------------------------------------------------------------------

test('cores: faixas marcam a troca na carreira certa, o texto avisa e a 3D separa as faixas', () => {
  const cabeca: PartePrimitiva = {
    id: 'cabeca', nome: 'cabeça', tipo: 'primitiva', forma: 'esfera', cor: 'bege', quantidade: 1, dimensoesCm: { diametro: 6 },
    posicao: { presaEm: null, local: '' }, confianca: 1, faixas: [{ cor: 'marrom', de: 0.5 }],
  };
  const r = gerarParte(cabeca);
  const cores = coresDasCarreiras(r);
  assert.equal(cores[0], 'bege');
  assert.equal(cores.at(-1), 'marrom');
  assert.equal(r.carreiras.filter((c) => c.cor).length, 1, 'só marca onde muda');
  const texto = linhasCarreiras(r.carreiras, r.cor).join('\n');
  assert.match(texto, /troque para o fio marrom/);
  const metros = metrosPorCor([r]);
  assert.deepEqual([...metros.keys()], ['bege', 'marrom']);
  const previa = montarPrevia([cabeca], [r]);
  assert.equal(previa.pecas[0]!.segmentos.length, 2);
  assert.equal(previa.pecas[0]!.segmentos[0]!.ate, previa.pecas[0]!.segmentos[1]!.de, 'as faixas se encostam');
  // receitas que já têm cor (escritas pela IA) não são sobrescritas
  const comCor = [{ ...r.carreiras[0]!, cor: 'azul' }, ...r.carreiras.slice(1).map((c) => ({ ...c, cor: undefined }))];
  assert.equal(aplicarFaixas(comCor as Carreira[], cabeca)[0]!.cor, 'azul');
});

test('parte livre: a IA pode mandar a cor de cada carreira', () => {
  const lida = lerReceitaLivre({ carreiras: [{ n: 1, ops: [{ op: 'anel', pontos: 6 }], total: 6, cor: ' rosa ' }], notas: [] });
  assert.equal(lida.ok && lida.valor.carreiras[0]!.cor, 'rosa');
});

// --- 8. Base de técnicas -----------------------------------------------------------------------

test('técnicas: todas as fichas têm cabeçalho e o exemplo passa no validador', () => {
  const tecnicas = carregarTecnicas();
  assert.ok(tecnicas.length >= 10);
  for (const t of tecnicas) {
    assert.ok(t.palavras.length > 0, t.nome);
    const erros = validarConsistencia(t.exemplo.map((c) => ({ ...c, instrucao: '' })));
    assert.deepEqual(erros, [], `${t.nome}: ${erros.join(' ')}`);
  }
  assert.throws(() => lerTecnica('sem cabeçalho', 'x.md'), /cabeçalho/);
});

test('técnicas: escolhe pelas palavras da parte e vai junto no pedido da parte livre', async () => {
  const orelha: ParteLivre = {
    id: 'orelha', nome: 'orelha', tipo: 'livre', descricao: 'orelha achatada e pontuda', formaMaisProxima: 'cone', cor: 'marrom',
    quantidade: 2, dimensoesCm: { diametro: 2, altura: 2.5 }, posicao: { presaEm: 'cabeca', local: 'topo' }, confianca: 1, achatada: true,
  };
  const escolhidas = escolherTecnicas(orelha).map((t) => t.nome);
  assert.equal(escolhidas[0], 'orelha-achatada');
  assert.ok(escolhidas.length <= 2);
  assert.match(textoPedido(orelha, undefined, escolherTecnicas(orelha)), /\[orelha-achatada\]/);
  assert.match(textoPedido(orelha), /ACHATADA/);
  const nada: ParteLivre = { ...orelha, nome: 'xyz', descricao: 'qwerty', achatada: false };
  assert.deepEqual(escolherTecnicas(nada), []);

  const ia = new IAFalsa(() => new Error('sem rede'));
  const r = await escreverParteLivre(ia, orelha);
  assert.deepEqual(r.tecnicas, escolhidas);
  assert.equal(ia.pedidos[0]!.temperatura, TEMPERATURA.partesLivres);
  assert.match(ia.pedidos[0]!.texto, /Técnicas da base/);
});

test('cone estreito (achatado ou fino) completa a altura com carreiras retas', () => {
  const rabo: PartePrimitiva = {
    id: 'rabo', nome: 'rabo', tipo: 'primitiva', forma: 'cone', cor: 'azul', quantidade: 1, dimensoesCm: { diametro: 1, altura: 1.2 },
    posicao: { presaEm: null, local: '' }, confianca: 1, achatada: true, aberto: true,
  };
  const r = gerarParte(rabo);
  assert.ok(r.carreiras.length >= 3, `carreiras: ${r.carreiras.length}`);
});

test('prévia: perto de 100% a peça vai para cima mesmo na ponta de um cone; par na base não se sobrepõe', () => {
  const corpo: PartePrimitiva = {
    id: 'corpo', nome: 'corpo', tipo: 'primitiva', forma: 'cone', cor: 'preto', quantidade: 1, dimensoesCm: { diametro: 4, altura: 4 },
    posicao: { presaEm: null, local: '' }, confianca: 1, aberto: false,
  };
  const cabeca: PartePrimitiva = {
    id: 'cabeca', nome: 'cabeça', tipo: 'primitiva', forma: 'esfera', cor: 'branco', quantidade: 1, dimensoesCm: { diametro: 4 },
    posicao: { presaEm: 'corpo', local: '', alturaRel: 0.9, anguloGraus: 0 }, confianca: 1,
  };
  const perna: PartePrimitiva = {
    id: 'perna', nome: 'perna', tipo: 'primitiva', forma: 'esfera', cor: 'preto', quantidade: 2, dimensoesCm: { diametro: 1.5 },
    posicao: { presaEm: 'corpo', local: '', alturaRel: 0, anguloGraus: 0 }, confianca: 1,
  };
  const partes = [corpo, cabeca, perna];
  const p = montarPrevia(partes, partes.map((x) => gerarParte(x)));
  const inst = (id: string, k = 0) => p.pecas.find((x) => x.parteId === id)!.instancias[k]!.origem;
  const c = inst('cabeca');
  assert.ok(c[1] > Math.abs(c[2]), `cabeça mais para cima que para a frente: ${c}`);
  const raioPerna = Math.max(...p.pecas.find((x) => x.parteId === 'perna')!.perfil.map(([r]) => r));
  assert.ok(Math.abs(inst('perna', 0)[0] - inst('perna', 1)[0]) >= 2 * raioPerna, 'pernas lado a lado, sem se sobrepor');
});

test('faixas são medidas de baixo para cima: no corpo que começa pela ponta de cima, a 1ª faixa fica no fim da receita', () => {
  const corpo: PartePrimitiva = {
    id: 'corpo', nome: 'corpo', tipo: 'primitiva', forma: 'cone', cor: 'rosa', quantidade: 1, dimensoesCm: { diametro: 8, altura: 12 },
    posicao: { presaEm: null, local: '' }, confianca: 1, aberto: true, faixas: [{ cor: 'verde', de: 0 }, { cor: 'rosa', de: 0.3 }],
  };
  const r = gerarParte(corpo);
  const cores = coresDasCarreiras(r);
  assert.equal(cores[0], 'rosa', 'a ponta (em cima) é rosa');
  assert.equal(cores.at(-1), 'verde', 'a base larga (embaixo) é verde');
  const previa = montarPrevia([corpo], [r]);
  assert.equal(previa.pecas[0]!.instancias[0]!.eixo[1], -1, 'a prévia também põe a ponta em cima');
});

test('detalhe em peça repetida: um em cada cópia', () => {
  const corpo: PartePrimitiva = {
    id: 'corpo', nome: 'corpo', tipo: 'primitiva', forma: 'esfera', cor: 'laranja', quantidade: 1, dimensoesCm: { diametro: 6 },
    posicao: { presaEm: null, local: '' }, confianca: 1,
  };
  const globo: PartePrimitiva = {
    id: 'globo', nome: 'globo', tipo: 'primitiva', forma: 'esfera', cor: 'branco', quantidade: 2, dimensoesCm: { diametro: 2 },
    posicao: { presaEm: 'corpo', local: '', alturaRel: 0.8, anguloGraus: 30 }, confianca: 1,
  };
  const pupila: Detalhe = { id: 'pupila', nome: 'pupila', material: 'bordado', cor: 'preto', quantidade: 2, tamanhoCm: 0.5, posicao: { presaEm: 'globo', local: 'frente', alturaRel: 0.5, anguloGraus: 0 } };
  const partes = [corpo, globo];
  const p = montarPrevia(partes, partes.map((x) => gerarParte(x)), [pupila]);
  const [a, b] = p.detalhes[0]!.instancias.map((i) => i.origem);
  assert.ok(a![0] * b![0] < 0, 'uma pupila em cada globo');
});
