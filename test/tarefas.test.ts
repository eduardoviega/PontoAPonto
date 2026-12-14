import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { nomeValido } from '../src/zero/completo.ts';
import { RAIZ } from '../src/projetos.ts';
import { ErroTarefa, fotosExistem, iniciarTarefa, receitaSalva, retomarTarefa, salvarFotos } from '../src/zero/tarefas.ts';

test('nomeValido: minúsculas, números e hífens', () => {
  assert.equal(nomeValido('gato-12cm'), true);
  assert.equal(nomeValido('Gato'), false);
  assert.equal(nomeValido('gato 12'), false);
  assert.equal(nomeValido('-gato'), false);
  assert.equal(nomeValido('../x'), false);
});

test('salvarFotos grava JPEG numerado e fotosExistem reconhece o nome', async () => {
  const pasta = mkdtempSync(join(tmpdir(), 'fotos-'));
  try {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#c86' } }).png().toBuffer();
    const img = { base64: png.toString('base64'), tipo: 'image/png' as const };
    await salvarFotos('teste-5cm', [img, img], pasta);
    assert.deepEqual(readdirSync(pasta).sort(), ['teste-5cm-1.jpg', 'teste-5cm-2.jpg']);
    assert.equal((await sharp(join(pasta, 'teste-5cm-1.jpg')).metadata()).format, 'jpeg');
    assert.equal(fotosExistem('teste-5cm', pasta), true);
    assert.equal(fotosExistem('teste', pasta), false); // "teste-5cm-1" não é foto do boneco "teste"
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test('iniciarTarefa recusa nome inválido, altura fora do intervalo e nome já usado', async () => {
  const img = { base64: 'AA==', tipo: 'image/jpeg' as const };
  await assert.rejects(iniciarTarefa('Nome Ruim', 10, [img]), (e: unknown) => e instanceof ErroTarefa && e.status === 400);
  await assert.rejects(iniciarTarefa('gato-12cm', 0, [img]), (e: unknown) => e instanceof ErroTarefa && e.status === 400);
  // Nome já usado = já tem receita salva: uma receita própria do teste (não depende dos bonecos de quem usa o sistema).
  // Só fotos com o nome (sem receita) não bloqueiam: são trocadas pelas novas.
  const nome = `teste-nome-usado-${process.pid}`;
  const pastaProjetos = join(RAIZ, 'resultados', 'projetos');
  const receita = join(pastaProjetos, `${nome}-malha.json`);
  mkdirSync(pastaProjetos, { recursive: true });
  writeFileSync(receita, '{}');
  try {
    assert.equal(receitaSalva(nome), true);
    assert.equal(receitaSalva(`${nome}-outro`), false);
    await assert.rejects(iniciarTarefa(nome, 8, [img]), (e: unknown) => e instanceof ErroTarefa && e.status === 409 && /exclua/.test(e.message));
  } finally {
    rmSync(receita, { force: true });
  }
});

test('retomarTarefa: sem geração anterior com erro não há o que tentar de novo', () => {
  assert.throws(() => retomarTarefa('nunca-gerado-123'), (e: unknown) => e instanceof ErroTarefa && e.status === 404 && /Envie as fotos de novo/.test(e.message));
});
