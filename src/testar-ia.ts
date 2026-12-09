// Teste rápido da configuração da IA: chave, modelo, envio de imagem e saída em JSON.
// Faz UMA chamada minúscula (uma imagem 8×8 vermelha) e, se o modelo não existir, lista os disponíveis.
//
// Uso: npm run testar-ia

import { modeloDoAmbiente } from './ia/cliente.ts';

const PNG_VERMELHO = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGO4I6eBFTEMLQkAgWxIgYLSQtIAAAAASUVORK5CYII=';

const ia = await modeloDoAmbiente();
if (!ia) {
  console.error('Nenhuma chave encontrada.');
  console.error('Copie o arquivo .env.example para .env (na pasta do projeto) e preencha GEMINI_API_KEY=sua-chave.');
  process.exit(1);
}
console.log(`Provedor: ${ia.nome}`);

console.log('Enviando um pedido de teste (até 2 minutos)…');
try {
  const inicio = Date.now();
  const r = await ia.gerarJSON({
    etapa: 'teste',
    sistema: 'Responda só com o JSON pedido.',
    texto: 'Qual é a cor desta imagem? Responda em português, uma palavra.',
    imagens: [{ base64: PNG_VERMELHO, tipo: 'image/png' }],
    schema: { type: 'object', additionalProperties: false, required: ['cor'], properties: { cor: { type: 'string' } } },
    esforco: 'low',
  });
  const cor = (r.valor as { cor?: unknown }).cor;
  console.log(`Resposta: ${JSON.stringify(r.valor)}  (${((Date.now() - inicio) / 1000).toFixed(1)} s, ${r.uso.tokensEntrada} tokens de entrada)`);
  if (typeof cor === 'string' && /vermelh/i.test(cor)) console.log('Tudo certo: chave, modelo, imagem e JSON funcionando.');
  else console.log('A chamada funcionou, mas a cor veio estranha. O modelo talvez não leia imagens: troque GEMINI_MODELO.');
} catch (e) {
  console.error(`Falhou: ${e instanceof Error ? e.message : String(e)}`);
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) await listarModelosGemini();
  process.exit(1);
}

async function listarModelosGemini(): Promise<void> {
  try {
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY! });
    const nomes: string[] = [];
    for await (const m of await ai.models.list()) {
      if (m.supportedActions?.includes('generateContent') && m.name) nomes.push(m.name.replace(/^models\//, ''));
    }
    console.error('\nModelos disponíveis para esta chave (use um "flash" no GEMINI_MODELO):');
    for (const n of nomes.filter((n) => /flash|hydrogen/i.test(n))) console.error(`  ${n}`);
    console.error('\nColoque no .env: GEMINI_MODELO=nome-do-modelo');
  } catch {
    /* sem rede ou chave inválida: a mensagem acima já explica */
  }
}
