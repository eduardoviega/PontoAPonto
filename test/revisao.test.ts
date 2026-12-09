import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IAFalsa } from './ia-falsa.ts';
import { converterRevisao, escreverCaminho, revisarPrevia } from '../src/ia/revisao.ts';
import { validarAnalise } from '../src/schema-partes.ts';
import type { AnalisePartes } from '../src/tipos.ts';

const urso = (): AnalisePartes => {
  const a: AnalisePartes = JSON.parse(readFileSync('exemplos/urso.partes.json', 'utf8'));
  a.detalhes = [{ id: 'boca', nome: 'boca', material: 'bordado', cor: 'preto', quantidade: 1, tamanhoCm: 1,
    posicao: { presaEm: 'focinho', local: 'frente', alturaRel: 0.5, anguloGraus: 0 } }];
  return a;
};
const img = { base64: 'AAAA', tipo: 'image/jpeg' as const };
const c = (campo: string, texto = '', numero = 0) => ({ campo, texto, numero });

test('revisão: correções convertidas (mm → cm, % → fração), testadas uma a uma; inválidas são recusadas', () => {
  const a = urso();
  const r = converterRevisao({
    diferencas: [
      { alvo: 'orelha', problema: 'são duas orelhas mais baixas e para fora', correcoes: [c('alturaPct', '', 70), c('direcao', 'fora'), c('quantidade', '', 2)] },
      { alvo: 'cabeca', problema: 'cabeça oval', correcoes: [c('forma', 'oval')] },
      { alvo: 'boca', problema: 'a boca é um sorriso', correcoes: [c('forma', 'arco'), c('tamanhoMm', '', 14), c('direcao', 'baixo')] },
      { alvo: 'cauda', problema: 'falta o rabinho', correcoes: [] },
    ],
    outras: ['o chapéu tem uma fita'],
  }, a);
  const [orelha, cabeca, boca] = r.diferencas;
  assert.deepEqual(orelha!.correcoes.map((x) => [x.caminho, x.valor]), [['posicao.alturaRel', 0.7], ['posicao.direcao', 'fora']], 'quantidade igual não vira correção');
  assert.equal(cabeca!.correcoes.length, 0, 'oval sem comprimento e largura deixa a análise inválida');
  assert.match(cabeca!.recusadas[0]!, /forma = oval/);
  assert.deepEqual(boca!.correcoes.map((x) => [x.caminho, x.valor]), [['forma', 'arco'], ['tamanhoCm', 1.4]]);
  assert.match(boca!.recusadas[0]!, /direção: não se aplica a um detalhe/);
  assert.match(boca!.correcoes[1]!.descricao, /tamanho: 1 cm → 1,4 cm/);
  assert.deepEqual(r.outras, ['o chapéu tem uma fita', 'cauda: falta o rabinho'], 'id desconhecido vira observação');

  // Aplicar todas as correções aceitas mantém a análise válida.
  for (const d of r.diferencas) {
    const alvo = (d.categoria === 'parte' ? a.partes : a.detalhes!).find((x) => x.id === d.alvo)!;
    for (const x of d.correcoes) escreverCaminho(alvo as unknown as Record<string, unknown>, x.caminho, x.valor);
  }
  assert.equal(validarAnalise(a).ok, true);
});

test('revisão: fotos primeiro, vistas depois, leitura no texto', async () => {
  const ia = new IAFalsa([{ diferencas: [], outras: [] }]);
  const r = await revisarPrevia(ia, {
    fotos: [img, img],
    vistas: [{ vista: 'frente', imagem: img }, { vista: 'lado', imagem: img }, { vista: 'costas', imagem: img }],
    analise: urso(),
  });
  assert.deepEqual(r.diferencas, []);
  const pedido = ia.pedidos[0]!;
  assert.equal(pedido.imagens?.length, 5);
  assert.match(pedido.texto, /As 2 primeira\(s\) imagem\(ns\) são fotos/);
  assert.match(pedido.texto, /frente, lado \(visto da direita de quem olha de frente\), costas/);
  assert.match(pedido.texto, /"id":"orelha"/);
  assert.doesNotMatch(pedido.texto, /confianca/);
});
