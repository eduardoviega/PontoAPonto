// Backend HTTP (node:http, sem framework: são poucas rotas e nenhuma dependência extra).
// A chave da API fica só aqui, lida do ambiente; o navegador nunca a vê.
//
//   GET  /                → interface (web/)
//   GET  /api/status      → { iaDisponivel, modelo }
//   GET  /api/exemplo     → análise do urso de exemplo
//   GET  /api/salvos      → bonecos com análise e/ou projeto salvos (seção "Resultados salvos")
//   GET  /api/salvos/<nome>          → projeto salvo (receitas, validação, prévia 3D), sem chamar a IA
//   GET  /api/salvos/<nome>/analise  → só a análise (para ajustar e gerar de novo)
//   DELETE /api/salvos/<nome>        → apaga tudo do boneco (fotos, leitura, malha, receita)
//   POST /api/revisar                → revisão visual: fotos + vistas do 3D → diferenças com correções
//   GET  /fotos/<arquivo>            → fotos de teste (só imagens da pasta fotos/)
//   GET  /malhas/<boneco>.pecas.glb  → malha 3D das fotos separada em peças (para ver ao lado da receita)
//   POST /api/analisar    → { imagens: [{ base64, tipo }] (1 a 5), alturaTotalCm, observacao? } → resultado da visão
//   POST /api/receita     → { analise, usarIA } → projeto completo (receitas, relatório, montagem, prévia, markdown)
//
// Uso: node --experimental-strip-types src/servidor.ts   (porta: PORT, padrão 3000)

import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarAnalise } from './schema-partes.ts';
import { MAX_FOTOS, analisarFoto } from './ia/visao.ts';
import { ehProvedor, modeloDoAmbiente, modelosUsados, provedorPadrao, situacaoDosProvedores } from './ia/cliente.ts';
import type { Imagem, ModeloIA, TipoImagem } from './ia/cliente.ts';
import { gerarProjeto } from './pipeline.ts';
import { ehPrincipal } from './principal.ts';
import { ajustarAsFotos, segmentacaoSalva, semelhanca } from './piloto/servico.ts';
import { PASTA_FOTOS, fotosDoBoneco, lerAnalise, lerProjetoSalvo, listarAnalises } from './projetos.ts';
import { VISTAS_REVISAO, revisarPrevia, type VistaRevisao } from './ia/revisao.ts';
import { ErroTarefa, iniciarTarefa, tarefaDe, tarefaRodando } from './zero/tarefas.ts';
import { arquivoMalha, bonecoDaReceita, excluirBoneco, infoMalha } from './zero/salvos.ts';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(RAIZ, 'web');
const LIMITE_CORPO = 40 * 1024 * 1024; // até 5 fotos (a interface já reduz cada uma antes de enviar)
const TIPOS_IMAGEM: readonly TipoImagem[] = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
};

class ErroHTTP extends Error {
  readonly status: number;
  readonly detalhes: string[] | undefined;
  constructor(status: number, mensagem: string, detalhes?: string[]) {
    super(mensagem);
    this.status = status;
    this.detalhes = detalhes;
  }
}

async function lerJSON(req: IncomingMessage): Promise<Record<string, unknown>> {
  const partes: Buffer[] = [];
  let tamanho = 0;
  for await (const pedaco of req) {
    tamanho += (pedaco as Buffer).length;
    if (tamanho > LIMITE_CORPO) throw new ErroHTTP(413, 'Envio grande demais (máximo 40 MB no total). Reduza as fotos e tente de novo.');
    partes.push(pedaco as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(partes).toString('utf8'));
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new ErroHTTP(400, 'O corpo do pedido não é um JSON válido.');
  }
}

function responder(res: ServerResponse, status: number, corpo: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(corpo));
}

/** Aceita `imagens: [{ base64, tipo }]` (1 a 5) ou o formato antigo `{ imagemBase64, tipo }`. */
function lerImagens(c: Record<string, unknown>): Imagem[] {
  const brutas = Array.isArray(c.imagens) ? c.imagens : typeof c.imagemBase64 === 'string' ? [{ base64: c.imagemBase64, tipo: c.tipo }] : [];
  if (brutas.length === 0) throw new ErroHTTP(400, 'Envie pelo menos uma foto.');
  if (brutas.length > MAX_FOTOS) throw new ErroHTTP(400, `Envie no máximo ${MAX_FOTOS} fotos do mesmo boneco.`);
  return brutas.map((b: unknown, i: number) => {
    const img = b as { base64?: unknown; tipo?: unknown };
    if (typeof img.base64 !== 'string' || !img.base64) throw new ErroHTTP(400, `A foto ${i + 1} veio vazia.`);
    if (!TIPOS_IMAGEM.includes(img.tipo as TipoImagem)) throw new ErroHTTP(400, `Foto ${i + 1}: formato não suportado; use JPG, PNG, WEBP ou GIF.`);
    return { base64: img.base64, tipo: img.tipo as TipoImagem };
  });
}

/**
 * Um cartão por boneco: tem análise, tem receita salva, fotos e um resumo da validação. Só os gerados pela malha 3D
 * (<nome>-malha): a interface desta versão não tem mais o fluxo "Analisar foto".
 */
function listarSalvos() {
  return listarAnalises().filter(({ nome }) => nome.endsWith('-malha')).map(({ nome, arquivo }) => {
    const analise = lerAnalise(arquivo);
    const p = lerProjetoSalvo(nome);
    const info = infoMalha(nome, RAIZ);
    const livres = analise.partes.filter((x) => x.tipo === 'livre').length;
    return {
      nome,
      alturaTotalCm: analise.alturaTotalCm,
      partes: analise.partes.length,
      livres,
      fotos: fotosDoBoneco(nome).map((f) => `/fotos/${f.split('/').map(encodeURIComponent).join('/')}`),
      temProjeto: !!p,
      ...(info.conferencia ? { nota: info.conferencia.nota } : {}),
      ...(info.ia ? { ia: info.ia } : {}),
      ...(p
        ? {
            geradoEm: p.geradoEm,
            livresPelaIA: p.projeto.relatorio.filter((r) => r.tipo === 'livre' && r.origem === 'ia').length,
            validas: p.projeto.relatorio.filter((r) => r.erros.length === 0).length,
            modelos: modelosUsados(p.projeto.uso),
          }
        : {}),
    };
  });
}

/** Só imagens, só dentro de fotos/. */
async function servirFoto(res: ServerResponse, caminho: string): Promise<void> {
  const arquivo = join(PASTA_FOTOS, normalize(caminho));
  if (!arquivo.startsWith(PASTA_FOTOS) || !/\.(jpe?g|png|webp|gif)$/i.test(arquivo)) throw new ErroHTTP(404, 'Não encontrado.');
  try {
    const dados = await readFile(arquivo);
    res.writeHead(200, { 'content-type': MIME[extname(arquivo).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'max-age=3600' });
    res.end(dados);
  } catch {
    throw new ErroHTTP(404, 'Não encontrado.');
  }
}

async function servirArquivo(res: ServerResponse, caminho: string): Promise<void> {
  const relativo = normalize(caminho === '/' ? '/index.html' : caminho).replace(/^([/\\])+/, '');
  const arquivo = join(WEB, relativo);
  if (!arquivo.startsWith(WEB)) throw new ErroHTTP(404, 'Não encontrado.');
  try {
    const dados = await readFile(arquivo);
    // no-cache: o navegador confere a cada carga (sem isso guardava o app.js antigo depois de uma mudança).
    res.writeHead(200, { 'content-type': MIME[extname(arquivo)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(dados);
  } catch {
    throw new ErroHTTP(404, 'Não encontrado.');
  }
}

export function criarServidor(ia: ModeloIA | undefined) {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (req.method === 'GET' && url.pathname === '/api/status') {
        // Provedores que dá para escolher na interface (Gemini e local) e o padrão do .env.
        const provedores = await situacaoDosProvedores();
        return responder(res, 200, {
          iaDisponivel: provedores.some((p) => p.disponivel), modelo: ia?.nome ?? null, padrao: provedorPadrao(), provedores,
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/exemplo') {
        return responder(res, 200, JSON.parse(await readFile(join(RAIZ, 'exemplos', 'urso.partes.json'), 'utf8')));
      }
      if (req.method === 'POST' && url.pathname === '/api/analisar') {
        if (!ia) throw new ErroHTTP(503, 'A IA não está configurada no servidor: o provedor do .env (AMIGURUMI_PROVEDOR) não tem chave. Corrija e reinicie.');
        const c = await lerJSON(req);
        const imagens = lerImagens(c);
        const altura = Number(c.alturaTotalCm);
        if (!(altura > 0 && altura <= 200)) throw new ErroHTTP(400, 'Informe a altura desejada em cm (entre 1 e 200).');
        try {
          const r = await analisarFoto(ia, {
            imagens, alturaTotalCm: altura,
            ...(typeof c.observacao === 'string' && c.observacao.trim() ? { observacao: c.observacao.trim() } : {}),
          });
          return responder(res, 200, r);
        } catch (e) {
          const detalhes = (e as { errosPorTentativa?: string[][] }).errosPorTentativa?.at(-1);
          throw new ErroHTTP(502, e instanceof Error ? e.message.split('\n')[0]! : 'A análise falhou.', detalhes);
        }
      }
      if (req.method === 'POST' && url.pathname === '/api/receita') {
        const c = await lerJSON(req);
        const v = validarAnalise(c.analise);
        if (!v.ok) throw new ErroHTTP(422, 'As partes têm problemas. Corrija e tente de novo.', v.erros);
        const usarIA = c.usarIA !== false && !!ia;
        const projeto = await gerarProjeto(v.valor, { ...(usarIA && ia ? { ia } : {}), ...(c.bruta ? { bruta: c.bruta } : {}) });
        return responder(res, 200, { ...projeto, usouIA: usarIA });
      }
      if (req.method === 'POST' && url.pathname === '/api/revisar') {
        if (!ia) throw new ErroHTTP(503, 'A revisão visual precisa da IA: o provedor do .env (AMIGURUMI_PROVEDOR) não tem chave. Corrija e reinicie.');
        const c = await lerJSON(req);
        const v = validarAnalise(c.analise);
        if (!v.ok) throw new ErroHTTP(422, 'As partes têm problemas. Corrija e tente de novo.', v.erros);
        const fotos = lerImagens({ imagens: c.fotos });
        const brutas = Array.isArray(c.vistas) ? c.vistas : [];
        if (brutas.length === 0 || brutas.length > VISTAS_REVISAO.length) throw new ErroHTTP(400, 'Envie de 1 a 3 vistas da prévia 3D.');
        const vistas = brutas.map((b: unknown) => {
          const x = b as { vista?: unknown; base64?: unknown; tipo?: unknown };
          if (!VISTAS_REVISAO.includes(x.vista as VistaRevisao) || typeof x.base64 !== 'string' || !TIPOS_IMAGEM.includes(x.tipo as TipoImagem)) {
            throw new ErroHTTP(400, 'Vista da prévia inválida.');
          }
          return { vista: x.vista as VistaRevisao, imagem: { base64: x.base64, tipo: x.tipo as TipoImagem } };
        });
        try {
          return responder(res, 200, await revisarPrevia(ia, { fotos, vistas, analise: v.valor }));
        } catch (e) {
          throw new ErroHTTP(502, e instanceof Error ? `A revisão falhou: ${e.message.split('\n')[0]}` : 'A revisão falhou.');
        }
      }
      if (req.method === 'POST' && (url.pathname === '/api/semelhanca' || url.pathname === '/api/ajustar-fotos')) {
        // Piloto "medir a foto": compara o 3D com a segmentação salva do boneco (sem IA).
        const c = await lerJSON(req);
        const v = validarAnalise(c.analise);
        if (!v.ok) throw new ErroHTTP(422, 'As partes têm problemas. Corrija e tente de novo.', v.erros);
        const seg = typeof c.nome === 'string' ? await segmentacaoSalva(c.nome) : undefined;
        if (!seg) throw new ErroHTTP(404, 'Este boneco não tem fotos segmentadas (rode "npm run segmentar <boneco>").');
        try {
          return responder(res, 200, url.pathname === '/api/semelhanca' ? semelhanca(v.valor, seg) : ajustarAsFotos(v.valor, seg));
        } catch (e) {
          throw new ErroHTTP(422, e instanceof Error ? e.message.split('\n')[0]! : 'Não foi possível comparar com as fotos.');
        }
      }
      // Alternativa "do zero": fotos novas → malha 3D → receita (roda em segundo plano; a tela acompanha).
      if (req.method === 'POST' && url.pathname === '/api/malha') {
        const c = await lerJSON(req);
        // A pessoa escolhe na interface: Gemini (nuvem) ou local (Ollama). A geração inteira usa só esse.
        const provedor = c.provedor === undefined ? provedorPadrao() : c.provedor;
        if (!ehProvedor(provedor) || provedor === 'claude') throw new ErroHTTP(400, 'Provedor de IA inválido: use "gemini" ou "ollama".');
        const situacao = (await situacaoDosProvedores()).find((p) => p.id === provedor)!;
        if (!situacao.disponivel) throw new ErroHTTP(503, `${situacao.nome} indisponível: ${situacao.motivo}.`);
        const imagens = lerImagens(c);
        try {
          const t = await iniciarTarefa(String(c.nome ?? '').trim().toLowerCase(), Number(c.alturaTotalCm), imagens, provedor);
          return responder(res, 202, t);
        } catch (e) {
          if (e instanceof ErroTarefa) throw new ErroHTTP(e.status, e.message);
          throw e;
        }
      }
      const tarefa = req.method === 'GET' ? url.pathname.match(/^\/api\/malha\/([a-z0-9-]+)$/) : null;
      if (tarefa) {
        const t = tarefaDe(tarefa[1]!);
        if (!t) throw new ErroHTTP(404, `Nenhuma malha em andamento para "${tarefa[1]}".`);
        return responder(res, 200, t);
      }
      if (req.method === 'GET' && url.pathname === '/api/salvos') return responder(res, 200, listarSalvos());
      const excluir = req.method === 'DELETE' ? url.pathname.match(/^\/api\/salvos\/([a-z0-9-]+)$/) : null;
      if (excluir) {
        const boneco = bonecoDaReceita(excluir[1]!);
        if (tarefaRodando()?.nome === boneco) throw new ErroHTTP(409, `"${boneco}" ainda está sendo gerado. Espere terminar.`);
        const apagados = excluirBoneco(boneco, RAIZ);
        if (!apagados.length) throw new ErroHTTP(404, `Nada salvo com o nome "${boneco}".`);
        return responder(res, 200, { boneco, apagados: apagados.length });
      }
      const salvo = req.method === 'GET' ? url.pathname.match(/^\/api\/salvos\/([a-z0-9-]+)(\/analise)?$/) : null;
      if (salvo) {
        const [, nome, soAnalise] = salvo;
        if (!soAnalise) {
          const p = lerProjetoSalvo(nome!);
          if (!p) throw new ErroHTTP(404, `O boneco "${nome}" ainda não tem receita salva. Rode "npm run projetos".`);
          return responder(res, 200, { ...p, ...infoMalha(nome!, RAIZ) });
        }
        const a = listarAnalises().find((x) => x.nome === nome);
        if (!a) throw new ErroHTTP(404, `Não há análise salva para "${nome}".`);
        return responder(res, 200, lerAnalise(a.arquivo));
      }
      const malha = req.method === 'GET' ? url.pathname.match(/^\/malhas\/([a-z0-9-]+)\.pecas\.glb$/) : null;
      if (malha) {
        try {
          const dados = await readFile(arquivoMalha(malha[1]!, RAIZ));
          res.writeHead(200, { 'content-type': 'model/gltf-binary', 'cache-control': 'no-cache' });
          return void res.end(dados);
        } catch {
          throw new ErroHTTP(404, 'Malha não encontrada.');
        }
      }
      if (req.method === 'GET' && url.pathname.startsWith('/fotos/')) return await servirFoto(res, decodeURIComponent(url.pathname.slice('/fotos/'.length)));
      if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return await servirArquivo(res, url.pathname);
      throw new ErroHTTP(404, 'Rota não encontrada.');
    } catch (e) {
      if (e instanceof ErroHTTP) return responder(res, e.status, { erro: e.message, ...(e.detalhes ? { detalhes: e.detalhes } : {}) });
      console.error(e);
      return responder(res, 500, { erro: 'Erro interno no servidor. Veja o terminal para detalhes.' });
    }
  });
}

if (ehPrincipal(import.meta.url)) {
  const ia = await modeloDoAmbiente();
  const porta = Number(process.env.PORT ?? 3000);
  const servidor = criarServidor(ia);
  servidor.on('error', (e: NodeJS.ErrnoException) => {
    console.error(e.code === 'EADDRINUSE' ? `A porta ${porta} já está em uso. Feche o outro servidor ou use PORT=outra.` : e.message);
    process.exit(1);
  });
  servidor.listen(porta, () => {
    console.log(`Amigurumi rodando em http://localhost:${porta}`);
    console.log(ia ? `IA padrão: ${ia.nome} (a interface deixa trocar para a local).` : 'O provedor padrão do .env não tem chave; a interface ainda deixa escolher a IA local.');
  });
}
