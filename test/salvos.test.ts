import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bonecoDaReceita, excluirBoneco, infoMalha, registrarIA } from '../src/zero/salvos.ts';

function raizFalsa(): string {
  const raiz = mkdtempSync(join(tmpdir(), 'salvos-'));
  const arquivos = [
    'fotos/pou-8cm-1.jpg', 'fotos/pou-8cm-2.jpg', 'fotos/pou-8cm-2-1.jpg',
    'resultados/visao/pou-8cm-malha.json', 'resultados/visao/pou-8cm.bruta.json', 'resultados/visao/pou-8cm-2-malha.json',
    'resultados/piloto/pou-8cm.seg.json', 'resultados/piloto/mascaras/pou-8cm-1.png',
    'resultados/malhas/pou-8cm.glb', 'resultados/malhas/pou-8cm.pecas.glb', 'resultados/malhas/pou-8cm.opcao0.vista-back.png', 'resultados/malhas/pou-8cm.conferencia.json', 'resultados/malhas/pou-8cm-2.glb',
    'resultados/projetos/pou-8cm-malha.json', 'resultados/projetos/pou-8cm-malha.md', 'resultados/projetos/pou-8cm-2-malha.json',
  ];
  for (const a of arquivos) {
    mkdirSync(join(raiz, a, '..'), { recursive: true });
    writeFileSync(join(raiz, a), '{}');
  }
  mkdirSync(join(raiz, 'resultados/piloto/sam/pou-8cm-1'), { recursive: true });
  writeFileSync(join(raiz, 'resultados/malhas/pou-8cm.conferencia.json'), JSON.stringify({ nota: 0.97, porPeca: { corpo: { nota: 0.95, mediaCm: 0.1 } } }));
  writeFileSync(join(raiz, 'resultados/malhas/resumo.json'), JSON.stringify({ 'pou-8cm': 1, 'pou-8cm-2': 2 }));
  return raiz;
}

test('nome do boneco a partir da receita', () => {
  assert.equal(bonecoDaReceita('pou-8cm-malha'), 'pou-8cm');
  assert.equal(bonecoDaReceita('pou-8cm'), 'pou-8cm');
});

test('info da malha: nota da conferência e IA usada', () => {
  const raiz = raizFalsa();
  try {
    assert.deepEqual(infoMalha('pou-8cm-malha', raiz), { conferencia: { nota: 0.97, porPeca: { corpo: { nota: 0.95, mediaCm: 0.1 } } }, malha: '/malhas/pou-8cm.pecas.glb' });
    registrarIA('pou-8cm', 'Gemini · teste', raiz);
    assert.equal(infoMalha('pou-8cm-malha', raiz).ia, 'Gemini · teste');
    assert.deepEqual(infoMalha('nao-existe-malha', raiz), {});
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('excluir apaga só os arquivos do boneco, não os de nome parecido', () => {
  const raiz = raizFalsa();
  try {
    const apagados = excluirBoneco('pou-8cm', raiz);
    assert.equal(apagados.length, 13);
    for (const a of ['fotos/pou-8cm-1.jpg', 'resultados/malhas/pou-8cm.opcao0.vista-back.png', 'resultados/projetos/pou-8cm-malha.md', 'resultados/piloto/sam/pou-8cm-1', 'resultados/malhas/pou-8cm.glb']) {
      assert.ok(!existsSync(join(raiz, a)), `${a} devia ter sido apagado`);
    }
    for (const a of ['fotos/pou-8cm-2-1.jpg', 'resultados/visao/pou-8cm-2-malha.json', 'resultados/malhas/pou-8cm-2.glb', 'resultados/projetos/pou-8cm-2-malha.json']) {
      assert.ok(existsSync(join(raiz, a)), `${a} é de outro boneco e devia ficar`);
    }
    assert.deepEqual(JSON.parse(readFileSync(join(raiz, 'resultados/malhas/resumo.json'), 'utf8')), { 'pou-8cm-2': 2 });
    assert.deepEqual(excluirBoneco('pou-8cm', raiz), []);
    assert.throws(() => excluirBoneco('../fotos', raiz), /inválido/);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});
