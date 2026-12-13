import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { nomeValido } from '../src/zero/completo.ts';
import { PASTA_FOTOS } from '../src/projetos.ts';
import { ErroTarefa, fotosExistem, iniciarTarefa, salvarFotos } from '../src/zero/tarefas.ts';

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
  // Nome já usado: uma foto própria do teste em fotos/ (não depende das fotos de quem usa o sistema).
  const nome = `teste-nome-usado-${process.pid}`;
  const foto = join(PASTA_FOTOS, `${nome}-1.jpg`);
  mkdirSync(PASTA_FOTOS, { recursive: true });
  writeFileSync(foto, '');
  try {
    await assert.rejects(iniciarTarefa(nome, 8, [img]), (e: unknown) => e instanceof ErroTarefa && e.status === 409);
  } finally {
    rmSync(foto, { force: true });
  }
});
