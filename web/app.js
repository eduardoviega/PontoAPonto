// Interface: foto → tela de ajuste → receita + prévia 3D.
// Toda a lógica pesada (IA, gerador, validador) fica no backend; aqui só montamos a tela.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const FORMAS = ['esfera', 'cilindro', 'cone', 'oval', 'perfil'];
const DIMS = { esfera: ['diametro'], cilindro: ['diametro', 'altura'], cone: ['diametro', 'altura'], oval: ['comprimento', 'largura', 'altura'], perfil: ['altura', 'perfil'] };
const NOME_DIM = { diametro: 'diâmetro', altura: 'altura', comprimento: 'comprimento', largura: 'largura', perfil: 'diâmetros de baixo para cima' };
const fmtNum = (x) => String(x).replace('.', ',');
const ORIGEM = { gerador: 'cálculo', ia: 'IA', fallback: 'forma básica' };
const MATERIAIS = { 'olho-de-seguranca': 'olho de segurança', bordado: 'bordado', feltro: 'feltro', botao: 'botão' };

/** "bege 0, marrom 50" ⇄ [{cor: 'bege', de: 0}, {cor: 'marrom', de: 0.5}] */
const faixasParaTexto = (faixas) => (faixas ?? []).map((f) => `${f.cor} ${Math.round(f.de * 100)}`).join(', ');
function textoParaFaixas(t) {
  const faixas = t.split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = x.match(/^(.*?)\s+(\d{1,3})\s*%?$/);
    return m ? { cor: m[1].trim(), de: Math.min(100, Number(m[2])) / 100 } : { cor: x, de: 0 };
  }).sort((a, b) => a.de - b.de);
  return faixas.length ? faixas : undefined;
}
const pctOuVazio = (v) => (v === undefined ? '' : Math.round(v * 100));
const FORMAS_DET = { circulo: 'círculo', oval: 'oval', arco: 'arco (sorriso)', linha: 'linha / traço', v: 'V (sobrancelha zangada)' };
const DIRECOES = { superficie: 'reta da superfície', baixo: 'para baixo (pende)', cima: 'para cima', fora: 'para o lado', frente: 'para a frente', tras: 'para trás' };

/** "branco 25 -15 20; preto 40 0 0" ⇄ camadas [{cor, tamanhoRel, dx, dy}] (números em %). */
const camadasParaTexto = (cs) => (cs ?? []).map((c) => `${c.cor} ${Math.round(c.tamanhoRel * 100)} ${Math.round(c.dx * 100)} ${Math.round(c.dy * 100)}`).join('; ');
function textoParaCamadas(t) {
  const lim = (v, a, b) => Math.min(b, Math.max(a, v));
  const cs = t.split(';').map((x) => x.trim()).filter(Boolean).slice(0, 3).map((x) => {
    const m = x.match(/^(.*?)\s+(\d{1,3})(?:\s+(-?\d{1,2}))?(?:\s+(-?\d{1,2}))?$/);
    if (!m) return { cor: x, tamanhoRel: 0.3, dx: 0, dy: 0 };
    return { cor: m[1].trim(), tamanhoRel: lim(Number(m[2]), 1, 100) / 100, dx: lim(Number(m[3] ?? 0), -50, 50) / 100, dy: lim(Number(m[4] ?? 0), -50, 50) / 100 };
  });
  return cs.length ? cs : undefined;
}

const MAX_FOTOS = 5;
const LADO_MAX = 1600; // px: reduz cada foto no navegador antes de enviar (foto de celular pode ir direto)
const estado = { iaDisponivel: false, fotos: [], urlsFotos: [], analise: null, projeto: null, revisao: null, nome: null, notaAnterior: null };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function api(caminho, corpo) {
  const r = await fetch(caminho, corpo ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) } : {});
  const dados = await r.json().catch(() => ({ erro: 'Resposta inválida do servidor.' }));
  if (!r.ok) throw Object.assign(new Error(dados.erro ?? `Erro ${r.status}`), { detalhes: dados.detalhes ?? [] });
  return dados;
}

function ocupado(botao, sim) {
  botao.disabled = sim;
  botao.classList.toggle('ocupado', sim);
}

// ---------------------------------------------------------------------------
// 1. Foto
// ---------------------------------------------------------------------------

async function iniciar() {
  try {
    const s = await api('/api/status');
    estado.provedores = s.provedores ?? [];
    // Escolha da IA (Gemini na nuvem ou local pelo Ollama); começa no padrão do .env, se estiver disponível.
    const sel = $('provedor-ia');
    sel.innerHTML = estado.provedores.map((p) =>
      `<option value="${esc(p.id)}"${p.disponivel ? '' : ' disabled'}>${esc(p.nome)}${p.disponivel ? '' : ` — ${esc(p.motivo ?? 'indisponível')}`}</option>`).join('');
    const padrao = estado.provedores.find((p) => p.id === s.padrao && p.disponivel) ?? estado.provedores.find((p) => p.disponivel);
    if (padrao) sel.value = padrao.id;
    atualizarIA();
  } catch {
    $('status-ia').textContent = 'servidor fora do ar';
    $('status-ia').className = 'chip bad';
  }
  if (!estado.iaDisponivel) $('msg-foto').textContent = 'Nenhuma IA disponível: preencha GEMINI_API_KEY no .env ou abra o Ollama, e recarregue.';
}

/** IA escolhida no seletor: atualiza o chip do topo e o botão. */
function atualizarIA() {
  const p = (estado.provedores ?? []).find((x) => x.id === $('provedor-ia').value);
  estado.iaDisponivel = !!p?.disponivel;
  $('status-ia').textContent = p?.disponivel ? `IA · ${p.nome}` : 'IA indisponível';
  $('status-ia').className = 'chip ' + (p?.disponivel ? 'ok' : 'warn');
  $('dica-ia').textContent = p?.id === 'ollama'
    ? 'Roda neste computador, sem internet e sem custo. Bem mais lenta (minutos por etapa) e, com o modelo atual, a leitura das fotos costuma sair pior.'
    : 'Roda no Google. Mais rápida e mais fiel; as fotos são enviadas ao Gemini.';
  atualizarBotaoMalha();
}
$('provedor-ia').addEventListener('change', atualizarIA);

/** Reduz a foto para no máximo LADO_MAX px no lado maior e converte para JPEG. */
async function reduzir(arquivo) {
  const bitmap = await createImageBitmap(arquivo);
  const escala = Math.min(1, LADO_MAX / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * escala);
  canvas.height = Math.round(bitmap.height * escala);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL('image/jpeg', 0.85);
  return { url, base64: url.slice(url.indexOf(',') + 1), tipo: 'image/jpeg' };
}

async function adicionarArquivos(lista) {
  const imagens = [...lista].filter((a) => a.type.startsWith('image/'));
  const cabem = MAX_FOTOS - estado.fotos.length;
  $('msg-foto').className = 'msg';
  if (imagens.length > cabem) $('msg-foto').textContent = `Cabem ${MAX_FOTOS} fotos por boneco; usei as ${Math.max(cabem, 0)} primeiras.`;
  for (const arquivo of imagens.slice(0, Math.max(cabem, 0))) {
    try {
      estado.fotos.push(await reduzir(arquivo));
    } catch {
      $('msg-foto').className = 'msg erro';
      $('msg-foto').textContent = `Não consegui abrir "${arquivo.name}". Tente JPG ou PNG.`;
    }
  }
  desenharMiniaturas();
}

function desenharMiniaturas() {
  $('miniaturas').innerHTML = estado.fotos.map((f, i) =>
    `<li><img src="${f.url}" alt="Foto ${i + 1}"><span class="num">${i + 1}</span>` +
    `<button class="secundario" data-i="${i}" aria-label="Remover foto ${i + 1}">✕</button></li>`).join('');
  atualizarBotaoMalha();
}

$('miniaturas').addEventListener('click', (e) => {
  const i = e.target.dataset?.i;
  if (i === undefined) return;
  estado.fotos.splice(Number(i), 1);
  desenharMiniaturas();
});

$('arquivo').addEventListener('change', (e) => { adicionarArquivos(e.target.files); e.target.value = ''; });
const zona = $('soltar');
zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('sobre'); });
zona.addEventListener('dragleave', () => zona.classList.remove('sobre'));
zona.addEventListener('drop', (e) => { e.preventDefault(); zona.classList.remove('sobre'); adicionarArquivos(e.dataTransfer.files); });

// Alternativa "do zero": as fotos viram malha 3D no servidor e as carreiras são medidas nela.
function atualizarBotaoMalha() {
  const nome = $('nome-malha').value.trim();
  $('btn-malha').disabled = !estado.iaDisponivel || estado.fotos.length === 0 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(nome) || estado.malhaRodando;
}
$('nome-malha').addEventListener('input', atualizarBotaoMalha);

function mostrarProgressoMalha(linhas) {
  $('progresso-malha').innerHTML = linhas.map((l) => `<li>${esc(l)}</li>`).join('');
}

$('btn-malha').addEventListener('click', async () => {
  const b = $('btn-malha');
  const nome = $('nome-malha').value.trim();
  estado.malhaRodando = true;
  ocupado(b, true);
  $('msg-foto').className = 'msg';
  $('msg-foto').textContent = `Gerando "${nome}" pela malha 3D… acompanhe as etapas abaixo.`;
  mostrarProgressoMalha(['Enviando as fotos…']);
  try {
    await api('/api/malha', {
      nome, alturaTotalCm: Number($('altura').value), provedor: $('provedor-ia').value,
      imagens: estado.fotos.map(({ base64, tipo }) => ({ base64, tipo })),
    });
    let t;
    do {
      await new Promise((r) => setTimeout(r, 2000));
      t = await api(`/api/malha/${encodeURIComponent(nome)}`);
      mostrarProgressoMalha(t.linhas);
    } while (t.estado === 'rodando');
    if (t.estado === 'erro') throw new Error(t.erro || 'A geração pela malha falhou.');
    const minutos = ((t.fim - t.inicio) / 60000).toFixed(1).replace('.', ',');
    $('msg-foto').textContent = `Pronto em ${minutos} min. Abrindo a receita…`;
    await carregarSalvos();
    const s = await api(`/api/salvos/${encodeURIComponent(`${nome}-malha`)}`);
    estado.nome = `${nome}-malha`;
    estado.projeto = s.projeto;
    estado.analise = s.analise;
    estado.bruta = s.bruta;
    mostrarResultado(s.projeto, s.fotos.map((f) => `/fotos/${f.split('/').map(encodeURIComponent).join('/')}`));
  } catch (e) {
    $('msg-foto').className = 'msg erro';
    $('msg-foto').textContent = e.message;
  } finally {
    estado.malhaRodando = false;
    ocupado(b, false);
    atualizarBotaoMalha();
  }
});

// ---------------------------------------------------------------------------
// 2. Tela de ajuste
// ---------------------------------------------------------------------------

function abrirAjuste(analise) {
  estado.analise = structuredClone(analise);
  estado.bruta = undefined;
  estado.urlsFotos = [];
  $('altura-total').value = analise.alturaTotalCm;
  $('etapa-ajuste').hidden = false;
  desenharPartes();
  $('etapa-ajuste').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function formaDe(p) { return p.tipo === 'primitiva' ? p.forma : p.formaMaisProxima; }

function desenharPartes() {
  const partes = estado.analise.partes;
  $('partes').innerHTML = partes.map((p, i) => {
    const forma = formaDe(p);
    const conf = Math.round((p.confianca ?? 1) * 100);
    const duvida = (p.confianca ?? 1) < 0.6;
    const destinos = partes.filter((o) => o.id !== p.id);
    const aberto = p.aberto === undefined ? '' : String(p.aberto);
    return `
    <div class="parte${duvida ? ' duvida' : ''}" data-i="${i}">
      <div class="parte-cab">
        <input type="text" id="nome-${i}" data-campo="nome" value="${esc(p.nome)}" aria-label="Nome da parte">
        <span class="chip ${duvida ? 'baixa' : conf < 80 ? '' : 'ok'}" title="Confiança da leitura">${conf}%</span>
        <button class="secundario" data-acao="remover" aria-label="Remover ${esc(p.nome)}">✕</button>
      </div>
      <div class="grade">
        <label>Tipo<select id="tipo-${i}" data-campo="tipo">
          <option value="primitiva"${p.tipo === 'primitiva' ? ' selected' : ''}>forma básica</option>
          <option value="livre"${p.tipo === 'livre' ? ' selected' : ''}>livre (IA escreve)</option></select></label>
        <label>${p.tipo === 'livre' ? 'Forma mais próxima' : 'Forma'}<select id="forma-${i}" data-campo="forma">
          ${FORMAS.map((f) => `<option${f === forma ? ' selected' : ''}>${f}</option>`).join('')}</select></label>
        ${p.tipo === 'livre' ? `<label class="largo">Descrição do formato<input type="text" id="desc-${i}" data-campo="descricao" value="${esc(p.descricao ?? '')}"></label>` : ''}
        ${DIMS[forma].map((d) => d === 'perfil'
          ? `<label class="largo">${NOME_DIM[d]} (cm; 0 onde fecha)<input type="text" id="${d}-${i}" data-dim="${d}" value="${esc((p.dimensoesCm?.perfil ?? []).map(fmtNum).join('; '))}" placeholder="ex.: 4; 6; 6,4; 5,6; 4; 1,5; 0" title="Silhueta: diâmetro em alturas igualmente espaçadas, da base ao topo"></label>`
          : `<label>${NOME_DIM[d]} (cm)<input type="number" id="${d}-${i}" min="0.3" step="0.1" data-dim="${d}" value="${p.dimensoesCm?.[d] ?? ''}"></label>`).join('')}
        <label>Cor<input type="text" id="cor-${i}" data-campo="cor" value="${esc(p.cor)}"></label>
        <label>Quantidade<input type="number" id="qtd-${i}" min="1" max="20" step="1" data-campo="quantidade" value="${p.quantidade}"></label>
        <label>Final<select id="aberto-${i}" data-campo="aberto">
          <option value=""${aberto === '' ? ' selected' : ''}>padrão da forma</option>
          <option value="true"${aberto === 'true' ? ' selected' : ''}>aberto (costurar)</option>
          <option value="false"${aberto === 'false' ? ' selected' : ''}>fechado</option></select></label>
        <label>Presa em<select id="presa-${i}" data-campo="presaEm">
          <option value="">— peça principal —</option>
          ${destinos.map((o) => `<option value="${esc(o.id)}"${o.id === p.posicao.presaEm ? ' selected' : ''}>${esc(o.nome)}</option>`).join('')}</select></label>
        <label class="largo">Onde costurar<input type="text" id="local-${i}" data-campo="local" value="${esc(p.posicao.local)}"></label>
        ${p.posicao.presaEm ? `
        <label>Altura na peça (%)<input type="number" id="altrel-${i}" min="0" max="100" step="5" data-campo="alturaRel" value="${pctOuVazio(p.posicao.alturaRel)}" title="0 = base, 100 = topo"></label>
        <label>Ângulo (°)<input type="number" id="ang-${i}" min="0" max="359" step="5" data-campo="anguloGraus" value="${p.posicao.anguloGraus ?? ''}" title="0 = frente, 90 = à direita de quem olha, 180 = costas"></label>
        <label class="largo">Ponta solta aponta<select id="dir-${i}" data-campo="direcao">
          ${Object.entries(DIRECOES).map(([k, v]) => `<option value="${k}"${k === (p.posicao.direcao ?? 'superficie') ? ' selected' : ''}>${v}</option>`).join('')}</select></label>` : ''}
        <label class="largo">Trocas de cor, de baixo para cima (cor e %, ex.: "verde 0, rosa 30")<input type="text" id="faixas-${i}" data-campo="faixas" value="${esc(faixasParaTexto(p.faixas))}" placeholder="uma cor só"></label>
        <label class="check largo"><input type="checkbox" id="achatada-${i}" data-campo="achatada"${p.achatada ? ' checked' : ''}> achatada (sem enchimento, costurada com as duas camadas juntas)</label>
      </div>
      ${conferenciaHTML(p)}
    </div>`;
  }).join('');
  desenharDetalhes();
}

/** Segunda opinião do modelo de decisão (Gemini Decisions), quando houve. */
function conferenciaHTML(p) {
  const c = p.conferencia;
  if (!c) return '';
  const minha = p.tipo === 'livre' ? 'livre' : p.forma;
  if (c.concorda) return `<p class="conferencia ok">Modelo de decisão concorda (${Math.round(c.probForma * 100)}% ${esc(c.forma)}).</p>`;
  const forma = c.forma !== minha ? `acha que é ${esc(c.forma)} (${Math.round(c.probForma * 100)}%)` : `concorda com a forma`;
  const qtd = c.quantidade !== undefined && c.quantidade !== Math.min(5, p.quantidade)
    ? `; conta ${c.quantidade === 5 ? '5 ou mais' : c.quantidade} peça(s), não ${p.quantidade} (${Math.round((c.probQuantidade ?? 0) * 100)}%)` : '';
  return `<p class="conferencia">Modelo de decisão ${forma}${qtd}; chance de terminar aberta: ${Math.round(c.probAberta * 100)}%. Confira.</p>`;
}

function desenharDetalhes() {
  const detalhes = estado.analise.detalhes ?? [];
  const partes = estado.analise.partes;
  $('detalhes').innerHTML = detalhes.map((d, i) => `
    <div class="parte" data-d="${i}">
      <div class="parte-cab">
        <input type="text" id="dnome-${i}" data-campo="nome" value="${esc(d.nome)}" aria-label="Nome do detalhe">
        <button class="secundario" data-acao="remover-detalhe" aria-label="Remover ${esc(d.nome)}">✕</button>
      </div>
      <div class="grade">
        <label>Material<select id="dmat-${i}" data-campo="material">
          ${Object.entries(MATERIAIS).map(([k, v]) => `<option value="${k}"${k === d.material ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Formato<select id="dforma-${i}" data-campo="forma">
          ${Object.entries(FORMAS_DET).map(([k, v]) => `<option value="${k}"${k === (d.forma ?? 'circulo') ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Cor (fundo)<input type="text" id="dcor-${i}" data-campo="cor" value="${esc(d.cor)}"></label>
        <label>Rotação (°)<input type="number" id="drot-${i}" min="-180" max="180" step="5" data-campo="rotacaoGraus" value="${d.rotacaoGraus ?? 0}" title="Giro visto de frente, anti-horário"></label>
        <label>Tamanho (cm)<input type="number" id="dtam-${i}" min="0.2" step="0.1" data-campo="tamanhoCm" value="${d.tamanhoCm}" title="Diâmetro, ou comprimento de ponta a ponta"></label>
        <label>Largura (cm)<input type="number" id="dlarg-${i}" min="0.1" step="0.1" data-campo="larguraCm" value="${d.larguraCm ?? ''}" placeholder="automática" title="Largura do oval ou espessura do traço"></label>
        <label class="largo">Camadas por cima (cor, tamanho %, x %, y %; separe com ";")<input type="text" id="dcam-${i}" data-campo="camadas" value="${esc(camadasParaTexto(d.camadas))}" placeholder="ex.: branco 25 -15 20"></label>
        <label>Quantidade<input type="number" id="dqtd-${i}" min="1" max="20" step="1" data-campo="quantidade" value="${d.quantidade}"></label>
        <label>Em qual parte<select id="dpresa-${i}" data-campo="presaEm">
          ${partes.map((o) => `<option value="${esc(o.id)}"${o.id === d.posicao.presaEm ? ' selected' : ''}>${esc(o.nome)}</option>`).join('')}</select></label>
        <label>Onde<input type="text" id="dlocal-${i}" data-campo="local" value="${esc(d.posicao.local)}"></label>
        <label>Altura na peça (%)<input type="number" id="daltrel-${i}" min="0" max="100" step="5" data-campo="alturaRel" value="${pctOuVazio(d.posicao.alturaRel)}"></label>
        <label>Ângulo (°)<input type="number" id="dang-${i}" min="0" max="359" step="5" data-campo="anguloGraus" value="${d.posicao.anguloGraus ?? ''}"></label>
      </div>
    </div>`).join('') || '<p class="dica">Nenhum detalhe.</p>';
}

$('detalhes').addEventListener('change', (e) => {
  const card = e.target.closest('[data-d]');
  if (!card) return;
  const d = estado.analise.detalhes[Number(card.dataset.d)];
  const v = e.target.value;
  switch (e.target.dataset.campo) {
    case 'nome': case 'cor': case 'material': case 'forma': d[e.target.dataset.campo] = v; return;
    case 'tamanhoCm': d.tamanhoCm = Number(v) || d.tamanhoCm; return;
    case 'larguraCm': if (v === '' || !(Number(v) > 0)) delete d.larguraCm; else d.larguraCm = Number(v); return;
    case 'rotacaoGraus': { const r = Math.round(Number(v) || 0); if (r) d.rotacaoGraus = Math.max(-180, Math.min(180, r)); else delete d.rotacaoGraus; return; }
    case 'camadas': { const c = textoParaCamadas(v); if (c) d.camadas = c; else delete d.camadas; return; }
    case 'quantidade': d.quantidade = Math.max(1, Math.round(Number(v) || 1)); return;
    case 'presaEm': d.posicao.presaEm = v; return;
    case 'local': d.posicao.local = v; return;
    case 'alturaRel': if (v === '') delete d.posicao.alturaRel; else d.posicao.alturaRel = Math.min(100, Math.max(0, Number(v))) / 100; return;
    case 'anguloGraus': if (v === '') delete d.posicao.anguloGraus; else d.posicao.anguloGraus = ((Number(v) % 360) + 360) % 360; return;
  }
});

$('detalhes').addEventListener('click', (e) => {
  if (e.target.dataset.acao !== 'remover-detalhe') return;
  estado.analise.detalhes.splice(Number(e.target.closest('[data-d]').dataset.d), 1);
  desenharDetalhes();
});

$('btn-adicionar-detalhe').addEventListener('click', () => {
  const a = estado.analise;
  a.detalhes ??= [];
  const ids = new Set([...a.partes.map((p) => p.id), ...a.detalhes.map((d) => d.id)]);
  let n = 1;
  while (ids.has(`detalhe-${n}`)) n++;
  const alvo = a.partes.find((p) => /cabe/i.test(p.nome)) ?? a.partes.find((p) => p.posicao.presaEm === null) ?? a.partes[0];
  a.detalhes.push({
    id: `detalhe-${n}`, nome: 'olhos', material: 'olho-de-seguranca', cor: 'preto', quantidade: 2, tamanhoCm: 0.8,
    posicao: { presaEm: alvo.id, local: 'frente', alturaRel: 0.55, anguloGraus: 25 },
  });
  desenharDetalhes();
});

$('partes').addEventListener('change', (e) => {
  const card = e.target.closest('.parte');
  if (!card) return;
  const p = estado.analise.partes[Number(card.dataset.i)];
  const v = e.target.value;
  const campo = e.target.dataset.campo;
  if (e.target.dataset.dim === 'perfil') {
    const lista = v.split(/[;\s]+/).map((x) => x.trim().replace(',', '.')).filter(Boolean).map(Number).filter((x) => Number.isFinite(x) && x >= 0);
    p.dimensoesCm.perfil = lista.length ? lista : undefined;
    return;
  }
  if (e.target.dataset.dim) {
    p.dimensoesCm[e.target.dataset.dim] = v === '' ? undefined : Number(v);
    return;
  }
  p.confianca = 1; // o usuário conferiu
  delete p.conferencia;
  switch (campo) {
    case 'nome': case 'cor': p[campo] = v; return;
    case 'descricao': p.descricao = v; return;
    case 'quantidade': p.quantidade = Math.max(1, Math.round(Number(v) || 1)); return;
    case 'local': p.posicao.local = v; return;
    case 'alturaRel': if (v === '') delete p.posicao.alturaRel; else p.posicao.alturaRel = Math.min(100, Math.max(0, Number(v))) / 100; return;
    case 'anguloGraus': if (v === '') delete p.posicao.anguloGraus; else p.posicao.anguloGraus = ((Number(v) % 360) + 360) % 360; return;
    case 'faixas': { const f = textoParaFaixas(v); if (f) p.faixas = f; else delete p.faixas; return; }
    case 'direcao': if (v === 'superficie') delete p.posicao.direcao; else p.posicao.direcao = v; return;
    case 'achatada':
      if (e.target.checked) { p.achatada = true; p.aberto = true; } else delete p.achatada;
      break;
    case 'presaEm':
      p.posicao.presaEm = v || null;
      if (!v) { delete p.posicao.alturaRel; delete p.posicao.anguloGraus; delete p.posicao.direcao; }
      break;
    case 'aberto': if (v === '') delete p.aberto; else p.aberto = v === 'true'; return;
    case 'tipo': {
      const forma = formaDe(p);
      if (v === 'livre') { p.tipo = 'livre'; p.formaMaisProxima = forma; p.descricao = p.descricao ?? p.nome; delete p.forma; }
      else { p.tipo = 'primitiva'; p.forma = forma; delete p.formaMaisProxima; delete p.descricao; }
      break;
    }
    case 'forma': {
      if (p.tipo === 'livre') p.formaMaisProxima = v; else p.forma = v;
      // Perfil novo: começa de uma bola com as medidas que já havia, para a pessoa só ajustar a silhueta.
      const dm = p.dimensoesCm;
      if (v === 'perfil' && !dm.perfil) {
        const larg = dm.diametro ?? dm.comprimento ?? dm.largura ?? 3;
        dm.altura ??= larg;
        const r1 = (x) => Math.round(x * 10) / 10;
        dm.perfil = [0, r1(larg * 0.85), larg, r1(larg * 0.85), 0];
      }
      break;
    }
  }
  desenharPartes();
});

$('partes').addEventListener('click', (e) => {
  if (e.target.dataset.acao !== 'remover') return;
  const i = Number(e.target.closest('.parte').dataset.i);
  const [removida] = estado.analise.partes.splice(i, 1);
  for (const p of estado.analise.partes) if (p.posicao.presaEm === removida.id) p.posicao.presaEm = removida.posicao.presaEm;
  const novoDestino = removida.posicao.presaEm ?? estado.analise.partes[0]?.id;
  for (const d of estado.analise.detalhes ?? []) if (d.posicao.presaEm === removida.id) d.posicao.presaEm = novoDestino;
  if (!novoDestino) estado.analise.detalhes = [];
  desenharPartes();
});

$('btn-adicionar').addEventListener('click', () => {
  const ids = new Set(estado.analise.partes.map((p) => p.id));
  let n = 1;
  while (ids.has(`parte-${n}`)) n++;
  const principal = estado.analise.partes.find((p) => p.posicao.presaEm === null);
  estado.analise.partes.push({
    id: `parte-${n}`, nome: `parte ${n}`, tipo: 'primitiva', forma: 'esfera', cor: 'branco', quantidade: 1,
    dimensoesCm: { diametro: 2 }, posicao: { presaEm: principal?.id ?? null, local: 'frente' }, confianca: 1,
  });
  desenharPartes();
});

/** Limpa dimensões que não pertencem à forma atual (o validador recusa campos a mais). */
function analiseParaEnvio() {
  const a = structuredClone(estado.analise);
  a.alturaTotalCm = Number($('altura-total').value) || estado.analise.alturaTotalCm;
  for (const p of a.partes) {
    const dims = {};
    for (const d of DIMS[formaDe(p)]) if (p.dimensoesCm?.[d] !== undefined) dims[d] = p.dimensoesCm[d];
    p.dimensoesCm = dims;
    if (p.posicao.presaEm === null) { delete p.posicao.alturaRel; delete p.posicao.anguloGraus; delete p.posicao.direcao; }
  }
  if (a.detalhes && a.detalhes.length === 0) delete a.detalhes;
  return a;
}

$('btn-gerar').addEventListener('click', async () => {
  const b = $('btn-gerar');
  ocupado(b, true);
  $('msg-ajuste').innerHTML = $('usar-ia').checked && estado.analise.partes.some((p) => p.tipo === 'livre')
    ? '<li style="color:var(--muted)">A IA está escrevendo as partes livres e o validador está conferindo…</li>' : '';
  try {
    estado.projeto = await api('/api/receita', { analise: analiseParaEnvio(), usarIA: $('usar-ia').checked, bruta: estado.bruta });
    $('msg-ajuste').innerHTML = '';
    // Projeto salvo (sem fotos enviadas nesta sessão): mantém as fotos da pasta, para comparar e revisar de novo.
    mostrarResultado(estado.projeto, estado.fotos.length ? estado.fotos.map((f) => f.url) : estado.urlsFotos);
  } catch (e) {
    $('msg-ajuste').innerHTML = `<li>${esc(e.message)}</li>` + (e.detalhes ?? []).map((d) => `<li>${esc(d)}</li>`).join('');
  } finally {
    ocupado(b, false);
  }
});

// ---------------------------------------------------------------------------
// Semelhança com as fotos (piloto "medir a foto"): só para bonecos com fotos segmentadas.
// ---------------------------------------------------------------------------

let pedidoSemelhanca = 0;
async function atualizarSemelhanca(alvo) {
  const caixa = $(alvo);
  const bloco = alvo === 'semelhanca-resultado' ? $('bloco-semelhanca') : caixa;
  // Receita medida na malha 3D: a conferência é a da malha (receita × malha); ajustar às fotos é do fluxo antigo.
  if (!estado.nome || !estado.analise || estado.nome.endsWith('-malha')) { bloco.hidden = true; return; }
  const meu = ++pedidoSemelhanca;
  let r;
  try {
    r = await api('/api/semelhanca', { nome: estado.nome, analise: analiseParaEnvio() });
  } catch {
    if (meu === pedidoSemelhanca) bloco.hidden = true;
    return;
  }
  if (meu !== pedidoSemelhanca) return; // chegou uma resposta mais nova
  bloco.hidden = false;
  caixa.hidden = false;
  const pct = (x) => `${Math.round(x * 100)}%`;
  const delta = estado.notaAnterior === null ? '' : (() => {
    const d = Math.round((r.nota - estado.notaAnterior) * 100);
    return d ? ` <span class="delta">(${d > 0 ? '+' : ''}${d} desde a última mudança)</span>` : '';
  })();
  estado.notaAnterior = r.nota;
  const classe = (x) => (x >= 0.7 ? '' : x >= 0.45 ? 'media' : 'baixa');
  caixa.innerHTML = `<div class="geral">Semelhança com as fotos: <b>${pct(r.nota)}</b>${delta}
      <span class="delta">· silhueta ${pct(r.silhueta)}</span></div>` +
    r.porPeca.map((p) => `<div class="peca"><span>${esc(p.nome)}</span><span class="barra"><span class="${classe(p.nota)}" style="width:${Math.round(p.nota * 100)}%"></span></span><span>${pct(p.nota)}</span></div>`).join('');
}

let esperaSemelhanca;
$('etapa-ajuste').addEventListener('change', () => {
  clearTimeout(esperaSemelhanca);
  esperaSemelhanca = setTimeout(() => atualizarSemelhanca('semelhanca-ajuste'), 250);
});

$('btn-ajustar-fotos').addEventListener('click', async () => {
  const b = $('btn-ajustar-fotos');
  ocupado(b, true);
  $('msg-semelhanca').textContent = 'O código está testando variações de cada peça contra as fotos…';
  try {
    const r = await api('/api/ajustar-fotos', { nome: estado.nome, analise: analiseParaEnvio() });
    estado.analise = r.analise;
    $('lista-passos').innerHTML = r.passos.map((x) => `<li>${esc(x)}</li>`).join('') || '<li>Nada a melhorar.</li>';
    $('passos-ajuste').hidden = false;
    $('msg-semelhanca').textContent = `Ajuste: ${Math.round(r.antes * 100)}% → ${Math.round(r.depois * 100)}% (${r.passos.length} mudanças). Gerando a receita ajustada…`;
    estado.projeto = await api('/api/receita', { analise: analiseParaEnvio(), usarIA: false, bruta: estado.bruta });
    mostrarResultado(estado.projeto, estado.urlsFotos);
    $('msg-semelhanca').textContent = `Ajuste: ${Math.round(r.antes * 100)}% → ${Math.round(r.depois * 100)}% (${r.passos.length} mudanças). Receita e 3D atualizados.`;
  } catch (e) {
    $('msg-semelhanca').textContent = e.message;
  } finally {
    ocupado(b, false);
  }
});

$('btn-editar-medidas').addEventListener('click', () => {
  const nome = estado.nome, fotos = estado.urlsFotos;
  abrirAjuste(estado.analise);
  estado.nome = nome;
  estado.urlsFotos = fotos;
  atualizarSemelhanca('semelhanca-ajuste');
});

// ---------------------------------------------------------------------------
// 3. Resultado
// ---------------------------------------------------------------------------

function mostrarResultado(p, fotos = []) {
  $('etapa-resultado').hidden = false;
  atualizarSemelhanca('semelhanca-resultado');
  estado.urlsFotos = fotos;
  estado.revisao = null;
  $('lista-revisao').innerHTML = '';
  $('msg-revisao').textContent = '';
  $('btn-aplicar-revisao').hidden = true;
  $('btn-revisar').disabled = !estado.iaDisponivel || fotos.length === 0;
  if (!estado.iaDisponivel) $('msg-revisao').textContent = 'Precisa da IA configurada no servidor.';
  $('titulo-resultado').textContent = `Receita · ${p.titulo}`;
  $('fotos-resultado').innerHTML = fotos.map((u, i) =>
    `<li><a href="${esc(u)}" target="_blank" rel="noopener" title="Abrir a foto ${i + 1} em tamanho real"><img src="${esc(u)}" alt="Foto ${i + 1} do boneco"></a></li>`).join('');
  $('tabela-validacao').innerHTML = p.relatorio.map((r) => {
    const n = r.tentativas.length;
    const situacao = r.erros.length ? '<span class="chip bad">com erros</span>' : r.origem === 'fallback' && r.tipo === 'livre' ? '<span class="chip warn">aproximada</span>' : '<span class="chip ok">válida</span>';
    const hist = n ? `<details><summary>ver</summary><ol>${r.tentativas.map((t) => `<li>${t.falha ? esc(t.falha) : t.erros.length ? esc(t.erros.join(' ')) : 'passou no validador'}</li>`).join('')}</ol></details>` : '';
    const tecnicas = r.tecnicas?.length ? `<div class="tecnicas">técnicas: ${r.tecnicas.map(esc).join(', ')}</div>` : '';
    return `<tr><td>${esc(r.nome)}${tecnicas}</td><td>${ORIGEM[r.origem]}</td><td class="num">${n || '—'}${hist}</td><td>${situacao}</td></tr>`;
  }).join('');
  $('avisos-montagem').innerHTML =
    p.montagem.problemas.map((x) => `<p class="aviso problema">${esc(x)}</p>`).join('') +
    p.montagem.avisos.map((x) => `<p class="aviso">${esc(x)}</p>`).join('');
  const modelos = Object.entries(p.uso.porModelo ?? {}).map(([m, n]) => `${m} ×${n}`).join(', ');
  $('uso').textContent = p.uso.chamadas
    ? `${p.uso.chamadas} chamadas à IA${modelos ? ` (${modelos})` : ''} · ${p.uso.tokensEntrada.toLocaleString('pt-BR')} tokens de entrada · ${p.uso.tokensSaida.toLocaleString('pt-BR')} de saída`
    : 'Nenhuma chamada à IA nesta receita.';
  $('receita').innerHTML = markdownParaHTML(p.markdown);
  desenharCena(p.previa);
  desenharDiagnostico(p.diagnostico);
  $('etapa-resultado').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const NOMES_FALHA = { leitura: 'leitura', representacao: 'representação', calculo: 'cálculo', posicao: 'posição' };
const ETAPAS_DIAG = ['visao', 'conversao', 'conferencia', 'receita', 'previa'];

function desenharDiagnostico(d) {
  $('bloco-diagnostico').hidden = !d;
  if (!d) return;
  $('diag-resumo').innerHTML = Object.entries(d.alertas)
    .map(([tipo, n]) => `<span class="falha ${tipo}">${n} de ${NOMES_FALHA[tipo]}</span>`).join(' ');
  $('diag-bruta').textContent = d.brutaDisponivel ? ''
    : 'A resposta bruta da visão não foi guardada para este boneco: a coluna 1 fica vazia e as perdas da conversão não aparecem. Rode a visão de novo para ter as duas.';
  $('tabela-diagnostico').innerHTML = d.linhas.map((l) => `
    <tr data-id="${esc(l.id)}">
      <td>${esc(l.nome)}<small>${l.categoria} · ${esc(l.id)}</small></td>
      ${ETAPAS_DIAG.map((et) => `<td>${esc(l.etapas[et])}${l.achados.filter((a) => a.etapa === et)
        .map((a) => `<div class="achado ${a.tipo} ${a.gravidade}"><b>${NOMES_FALHA[a.tipo]}</b>${a.gravidade === 'info' ? ' (info)' : ''}: ${esc(a.texto)}</div>`).join('')}</td>`).join('')}
    </tr>`).join('');
}

$('tabela-diagnostico').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  const ja = tr.classList.contains('selecionada');
  for (const x of $('tabela-diagnostico').querySelectorAll('tr.selecionada')) x.classList.remove('selecionada');
  if (!ja) tr.classList.add('selecionada');
  destacar(ja ? null : tr.dataset.id);
  if (!ja) $('cena').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

$('btn-copiar').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(estado.projeto.markdown);
    $('btn-copiar').textContent = 'Copiado';
    setTimeout(() => ($('btn-copiar').textContent = 'Copiar markdown'), 1500);
  } catch { /* sem permissão de área de transferência: o botão Baixar continua disponível */ }
});

$('btn-baixar').addEventListener('click', () => {
  const blob = new Blob([estado.projeto.markdown], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'receita-amigurumi.md';
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------------------------------------------------------------------------
// PDF: página de impressão com as fotos, vistas do 3D e cada peça destacada; o navegador salva como PDF.
// ---------------------------------------------------------------------------

/** Foto da prévia 3D vista da direção `dir` (a partir do centro), com fundo branco; `id` destaca uma peça. */
function fotoDaPrevia(dir, id = null) {
  const { renderer, scene, camera, controles, grupo } = cena3d;
  destacar(id);
  const fundo = scene.background;
  scene.background = new THREE.Color(0xffffff);
  const d = new THREE.Vector3(...dir).normalize();
  // Imagem quadrada de tamanho fixo (a tela da prévia é larga e mudaria o enquadramento); depois volta ao normal.
  const tamanho = renderer.getSize(new THREE.Vector2()), aspecto = camera.aspect, razao = renderer.getPixelRatio();
  renderer.setPixelRatio(1);
  renderer.setSize(900, 900, false);
  camera.aspect = 1;
  // Enquadra o boneco inteiro: a esfera que o envolve cabe na abertura da câmera, com 6% de margem.
  const esfera = new THREE.Box3().setFromObject(grupo).getBoundingSphere(new THREE.Sphere());
  controles.target.copy(esfera.center);
  camera.position.copy(esfera.center).addScaledVector(d, (esfera.radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.06);
  camera.lookAt(esfera.center);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/jpeg', 0.9);
  scene.background = fundo;
  renderer.setPixelRatio(razao);
  renderer.setSize(tamanho.x, tamanho.y);
  camera.aspect = aspecto;
  camera.updateProjectionMatrix();
  return url;
}

/** Direção de onde a peça aparece melhor: do centro do boneco para o centro da peça (na horizontal). */
function direcaoDaPeca(id) {
  const caixa = new THREE.Box3();
  cena3d.grupo.traverse((o) => { if (o.isMesh && o.userData.id === id) caixa.expandByObject(o); });
  if (caixa.isEmpty()) return null;
  const c = caixa.getCenter(new THREE.Vector3()).sub(cena3d.centro);
  c.y = 0;
  return c.length() < 0.15 * cena3d.raio ? [0, 0.15, 1] : [c.x / c.length(), 0.25, c.z / c.length()];
}

$('btn-pdf').addEventListener('click', () => {
  const p = estado.projeto;
  if (!p || !cena3d?.centro) return;
  // A janela abre já no clique (senão o navegador bloqueia) e recebe a página pronta.
  const janela = window.open('', '_blank');
  if (!janela) {
    alert('O navegador bloqueou a janela do PDF. Permita pop-ups para este endereço e tente de novo.');
    return;
  }
  const { camera, controles } = cena3d;
  const pos = camera.position.clone(), alvo = controles.target.clone();
  const vistas = [['Frente', [0, 0.15, 1]], ['Lado', [1, 0.15, 0]], ['Costas', [0, 0.15, -1]], ['Cima', [0, 1, 0.01]]]
    .map(([nome, dir]) => ({ nome, url: fotoDaPrevia(dir) }));
  // Receita com a imagem de cada peça (destacada no 3D) logo abaixo do título dela.
  const receita = document.createElement('div');
  receita.innerHTML = markdownParaHTML(p.markdown);
  const partes = estado.analise?.partes ?? [];
  for (const h of receita.querySelectorAll('h3')) {
    // Título da peça: "Olho (faça 2)" → "olho".
    const titulo = h.textContent.replace(/\s*\(faça \d+\)\s*$/i, '').trim().toLowerCase();
    const parte = partes.find((x) => x.nome.trim().toLowerCase() === titulo);
    const dir = parte && direcaoDaPeca(parte.id);
    if (!dir) continue;
    const fig = document.createElement('figure');
    fig.className = 'peca';
    fig.innerHTML = `<img src="${fotoDaPrevia(dir, parte.id)}" alt="${esc(parte.nome)} destacada na prévia 3D">`;
    h.after(fig);
  }
  destacar(null);
  camera.position.copy(pos);
  controles.target.copy(alvo);
  const fotos = (estado.fotos.length ? estado.fotos.map((f) => f.url) : estado.urlsFotos).map((u) => new URL(u, location.href).href);
  const titulo = (p.markdown.match(/^# (.+)$/m)?.[1] ?? 'Receita de amigurumi').replace(/\s*\(medido na malha 3D\)/, '');
  const hoje = new Date().toLocaleDateString('pt-BR');
  janela.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)} · receita de amigurumi</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font-family: "Inter", "Segoe UI", Arial, sans-serif; color: #222; font-size: 10.5pt; line-height: 1.45; margin: 0; }
  header { border-bottom: 2px solid #b5487a; padding-bottom: 6px; margin-bottom: 12px; }
  header h1 { font-size: 20pt; margin: 0; color: #7a2d55; }
  header p { margin: 2px 0 0; color: #666; font-size: 9pt; }
  h2.secao { font-size: 12pt; color: #7a2d55; margin: 14px 0 6px; }
  .grade { display: grid; gap: 6px; }
  .grade.fotos { grid-template-columns: repeat(${Math.min(5, Math.max(1, fotos.length))}, 1fr); }
  .grade.vistas { grid-template-columns: repeat(4, 1fr); }
  .grade img { width: 100%; aspect-ratio: 1; object-fit: cover; border: 1px solid #ddd; border-radius: 4px; }
  .grade.vistas img { object-fit: contain; }
  figcaption { text-align: center; font-size: 8.5pt; color: #666; }
  .capa { page-break-after: always; }
  .receita h1 { display: none; }
  .receita h2 { font-size: 13pt; color: #7a2d55; border-bottom: 1px solid #e3c7d5; padding-bottom: 2px; margin: 16px 0 6px; }
  .receita h3 { font-size: 11.5pt; margin: 14px 0 4px; page-break-after: avoid; }
  .receita ul { margin: 4px 0; padding-left: 18px; }
  .receita li { margin: 1px 0; }
  .receita blockquote { margin: 6px 0; padding: 4px 10px; border-left: 3px solid #e3c7d5; color: #555; }
  figure.peca { float: right; width: 34mm; margin: 0 0 6px 10px; }
  figure.peca img { width: 100%; border: 1px solid #ddd; border-radius: 4px; }
  .receita h3 + figure.peca + * { margin-top: 0; }
  footer { margin-top: 18px; font-size: 8pt; color: #888; text-align: center; }
</style></head><body>
<section class="capa">
  <header><h1>${esc(titulo)}</h1><p>Receita de amigurumi · Ponto a Ponto · ${hoje}</p></header>
  ${fotos.length ? `<h2 class="secao">Fotos do boneco</h2><div class="grade fotos">${fotos.map((u, i) => `<figure><img src="${esc(u)}" alt="Foto ${i + 1}"></figure>`).join('')}</div>` : ''}
  <h2 class="secao">Prévia 3D calculada da receita</h2>
  <div class="grade vistas">${vistas.map((v) => `<figure><img src="${v.url}" alt="Prévia 3D: ${v.nome}"><figcaption>${v.nome}</figcaption></figure>`).join('')}</div>
</section>
<article class="receita">${receita.innerHTML}</article>
<footer>Gerado pelo Ponto a Ponto: a IA interpreta a foto, o código confere cada carreira.</footer>
<script>
  // Espera as imagens carregarem e abre a janela de impressão ("Salvar como PDF").
  Promise.all([...document.images].map((i) => i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })))
    .then(() => setTimeout(() => print(), 200));
<\/script>
</body></html>`);
  janela.document.close();
});

/** Markdown mínimo (o que a receita usa): títulos, listas, citações, negrito e itálico. */
function markdownParaHTML(md) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/_(.+?)_/g, '<em>$1</em>');
  const html = [];
  let lista = null;
  const fechar = () => { if (lista) { html.push(`</${lista}>`); lista = null; } };
  for (const linha of md.split('\n')) {
    let m;
    if ((m = linha.match(/^(#{1,3}) (.*)/))) { fechar(); html.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
    else if ((m = linha.match(/^- (.*)/))) { if (lista !== 'ul') { fechar(); html.push('<ul>'); lista = 'ul'; } html.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = linha.match(/^\d+\. (.*)/))) { if (lista !== 'ol') { fechar(); html.push('<ol>'); lista = 'ol'; } html.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = linha.match(/^> (.*)/))) { fechar(); html.push(`<blockquote>${inline(m[1])}</blockquote>`); }
    else if (linha.trim() === '') fechar();
    else { fechar(); html.push(`<p>${inline(linha)}</p>`); }
  }
  fechar();
  return html.join('\n');
}

// ---------------------------------------------------------------------------
// Prévia 3D
// ---------------------------------------------------------------------------

let cena3d = null;

/** Textura de "pontos em V" para lembrar o crochê. */
function texturaPontos() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(0,0,0,0.22)';
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(6, 8); g.lineTo(32, 56); g.lineTo(58, 8);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function desenharCena(previa) {
  const caixa = $('cena');
  if (!cena3d) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    caixa.appendChild(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 500);
    const controles = new OrbitControls(camera, renderer.domElement);
    controles.enableDamping = true;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
    const sol = new THREE.DirectionalLight(0xffffff, 1.6);
    sol.position.set(5, 10, 8);
    scene.add(sol);
    const grupo = new THREE.Group();
    scene.add(grupo);
    const redimensionar = () => {
      const w = caixa.clientWidth, h = caixa.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    new ResizeObserver(redimensionar).observe(caixa);
    redimensionar();
    renderer.setAnimationLoop(() => { controles.update(); renderer.render(scene, camera); });
    cena3d = { camera, controles, grupo, textura: texturaPontos(), renderer, scene };
  }
  const { camera, controles, grupo, textura } = cena3d;
  grupo.clear();

  const caixaLimites = new THREE.Box3();
  const cima = new THREE.Vector3(0, 1, 0);
  for (const peca of previa.pecas) {
    if (peca.perfil.length < 2) continue;
    const maxR = Math.max(...peca.perfil.map(([r]) => r));
    // Uma malha por faixa de cor (projetos antigos não têm segmentos: a peça inteira numa cor).
    const segmentos = peca.segmentos?.length ? peca.segmentos : [{ cor: peca.cor, de: 0, ate: peca.perfil.length - 1 }];
    // Peça achatada com contorno medido: placa com a forma real (uma cor só), no lugar do torneado.
    const placa = peca.recorte?.length >= 3 ? (() => {
      const forma = new THREE.Shape(peca.recorte.map(([x, y]) => new THREE.Vector2(x, y)));
      const e = peca.espessura ?? 0.3;
      const geo = new THREE.ExtrudeGeometry(forma, { depth: e, bevelEnabled: true, bevelThickness: e * 0.3, bevelSize: e * 0.3, bevelSegments: 2 });
      geo.translate(0, 0, -e / 2);
      const tex = textura.clone();
      tex.needsUpdate = true;
      tex.repeat.set(4, 4);
      return [{ geo, mat: new THREE.MeshStandardMaterial({ color: segmentos[0].cor, map: tex, roughness: 0.95, side: THREE.DoubleSide }) }];
    })() : undefined;
    const partes = placa ?? segmentos.map((sg) => {
      const pontos = peca.perfil.slice(sg.de, sg.ate + 1).map(([r, y]) => new THREE.Vector2(Math.max(r, 0.001), y));
      const tex = textura.clone();
      tex.needsUpdate = true;
      tex.repeat.set(Math.max(6, Math.round(maxR * 2 * Math.PI * 3 / 2)), pontos.length);
      return { geo: new THREE.LatheGeometry(pontos, 40), mat: new THREE.MeshStandardMaterial({ color: sg.cor, map: tex, roughness: 0.95, side: THREE.DoubleSide }) };
    });
    for (const inst of peca.instancias) {
      // Peça com espinha medida (alternativa "do zero"): anéis nos centros medidos, já no lugar; sem giro/rotação.
      if (!placa && inst.espinha?.length) {
        const giroE = ((inst.giroGraus ?? peca.giroGraus ?? 0) * Math.PI) / 180;
        for (const sg of segmentos) {
          const tex = textura.clone();
          tex.needsUpdate = true;
          tex.repeat.set(Math.max(6, Math.round(maxR * 2 * Math.PI * 3 / 2)), sg.ate - sg.de + 1);
          const geo = geometriaNaEspinha(peca.perfil, inst, peca.escalaXZ, giroE, sg.de, sg.ate, 40);
          const malha = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: sg.cor, map: tex, roughness: 0.95, side: THREE.DoubleSide }));
          malha.userData.id = peca.parteId;
          grupo.add(malha);
          malha.updateMatrixWorld();
          caixaLimites.expandByObject(malha);
        }
        continue;
      }
      for (const { geo, mat } of partes) {
        const malha = new THREE.Mesh(geo, mat);
        if (!placa) malha.scale.set(peca.escalaXZ[0], 1, peca.escalaXZ[1]);
        malha.quaternion.setFromUnitVectors(cima, new THREE.Vector3(...inst.eixo).normalize());
        const giro = inst.giroGraus ?? peca.giroGraus;
        if (giro) malha.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(cima, (giro * Math.PI) / 180));
        malha.position.set(...inst.origem);
        if (inst.relevo) {
          // Aplique: disco plano colado no corpo (a geometria vai já no lugar, com cada vértice na superfície).
          malha.updateMatrix();
          malha.geometry = geometriaColada(geo, malha.matrix, inst.relevo, 0);
          malha.position.set(0, 0, 0);
          malha.quaternion.identity();
          malha.scale.set(1, 1, 1);
        }
        malha.userData.id = peca.parteId;
        grupo.add(malha);
        malha.updateMatrixWorld();
        caixaLimites.expandByObject(malha);
      }
    }
  }
  for (const d of previa.detalhes ?? []) desenharDetalhe3D(d, grupo);
  const centro = caixaLimites.getCenter(new THREE.Vector3());
  const raio = Math.max(previa.raioCena, caixaLimites.getSize(new THREE.Vector3()).length() / 2);
  cena3d.centro = centro;
  cena3d.raio = raio;
  controles.target.copy(centro);
  camera.position.set(centro.x + raio * 1.4, centro.y + raio * 0.6, centro.z + raio * 2.6);
  camera.near = raio / 50;
  camera.far = raio * 20;
  camera.updateProjectionMatrix();
  $('btn-mostrar-tudo').hidden = true;
}

/**
 * Anéis da peça ao longo da espinha medida (igual a aneisNaEspinha em src/piloto/silhueta.ts): o anel da carreira i
 * fica no centro medido (o anel mágico na origem), perpendicular à tangente da espinha, com o raio da receita; o
 * referencial é transportado ao longo da espinha, sem torcer. Devolve só as carreiras de..ate (uma faixa de cor).
 */
function geometriaNaEspinha(perfil, inst, [sx, sz], giro, de, ate, lados) {
  const V = (a) => new THREE.Vector3(...a);
  const eixo = V(inst.eixo).normalize();
  const centros = [V(inst.origem)];
  for (let i = 1; i < perfil.length; i++) {
    if (i - 1 < inst.espinha.length) centros.push(V(inst.espinha[i - 1]));
    else {
      const ult = centros.at(-1);
      const ant = centros.length > 1 ? centros.at(-2) : ult.clone().sub(eixo);
      const dir = ult.distanceTo(ant) > 1e-6 ? ult.clone().sub(ant).normalize() : eixo.clone();
      centros.push(ult.clone().addScaledVector(dir, Math.max(0.02, perfil[i][1] - perfil[i - 1][1])));
    }
  }
  // Ruído lateral da espinha e base achatada (carreiras quase na mesma altura) deitariam os anéis: suaviza só o
  // desvio lateral e, onde as carreiras estão próximas demais para dar direção, usa o eixo (igual a silhueta.ts).
  const o = centros[0].clone();
  const alt = centros.map((c) => c.clone().sub(o).dot(eixo));
  const lat = centros.map((c, i) => c.clone().sub(o).addScaledVector(eixo, -alt[i]));
  const suaves = centros.map((_, i) => {
    const p = new THREE.Vector3();
    let w = 0;
    for (let j = Math.max(0, i - 4); j <= Math.min(centros.length - 1, i + 4); j++) {
      const k = Math.exp(-((j - i) ** 2) / (2 * 1.5 * 1.5));
      p.addScaledVector(lat[j], k);
      w += k;
    }
    return o.clone().addScaledVector(p, 1 / w).addScaledVector(eixo, alt[i]);
  });
  centros.splice(0, centros.length, ...suaves);
  // Direção pela janela do tamanho do anel: anel largo não vira mais rápido que o próprio raio (igual a silhueta.ts).
  const tang = centros.map((_, i) => {
    const k = Math.max(1, Math.ceil(perfil[i][0] / 0.35));
    const ia = Math.max(0, i - k), ib = Math.min(centros.length - 1, i + k);
    const t = centros[ib].clone().sub(centros[ia]);
    const passo = t.length();
    if (passo < 1e-6) return eixo.clone();
    const w = Math.min(1, passo / ((ib - ia) * 0.35));
    return eixo.clone().multiplyScalar(1 - w).addScaledVector(t.normalize(), w).normalize();
  });
  // Referencial inicial: o x local da peça (com o giro), levado do "cima" para o eixo, como no torneado.
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), eixo);
  let u = new THREE.Vector3(Math.cos(giro), 0, -Math.sin(giro)).applyQuaternion(q);
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < centros.length; i++) {
    const t = tang[i];
    u.addScaledVector(t, -u.dot(t));
    if (u.length() < 1e-6) u = Math.abs(t.x) < 0.9 ? new THREE.Vector3().crossVectors(t, new THREE.Vector3(1, 0, 0)) : new THREE.Vector3().crossVectors(t, new THREE.Vector3(0, 0, 1));
    u.normalize();
    if (i < de || i > ate) continue;
    const v = new THREE.Vector3().crossVectors(u, t);
    const r = Math.max(perfil[i][0], 0.001);
    for (let k = 0; k <= lados; k++) {
      const a = (2 * Math.PI * k) / lados;
      const p = centros[i].clone().addScaledVector(u, r * Math.sin(a) * sx).addScaledVector(v, r * Math.cos(a) * sz);
      pos.push(p.x, p.y, p.z);
      uv.push(k / lados, (i - de) / Math.max(1, ate - de));
    }
  }
  const n = ate - de + 1;
  for (let i = 0; i + 1 < n; i++) {
    for (let k = 0; k < lados; k++) {
      const a = i * (lados + 1) + k, b = a + 1, c = a + lados + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// --- Detalhes: formas planas no plano da superfície (x = direita de quem olha, y = cima, z = para fora) ---

/** Traço reto de p a q, com largura w e pontas arredondadas. */
function formaTraco(p, q, w) {
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const ang = Math.atan2(dy, dx);
  const s = new THREE.Shape();
  const nx = -Math.sin(ang) * w / 2, ny = Math.cos(ang) * w / 2;
  s.moveTo(p[0] - nx, p[1] - ny);
  s.lineTo(q[0] - nx, q[1] - ny);
  s.absarc(q[0], q[1], w / 2, ang - Math.PI / 2, ang + Math.PI / 2, false);
  s.lineTo(p[0] + nx, p[1] + ny);
  s.absarc(p[0], p[1], w / 2, ang + Math.PI / 2, ang + (3 * Math.PI) / 2, false);
  return s;
}

/** Contorno(s) 2D de cada formato, centrados na origem. */
function formasDoDetalhe(d) {
  const L = d.comprimento, w = Math.min(d.largura, L);
  switch (d.forma) {
    case 'oval': { const s = new THREE.Shape(); s.absellipse(0, 0, L / 2, w / 2, 0, Math.PI * 2, false, 0); return [s]; }
    case 'linha': return [formaTraco([-L / 2 + w / 2, 0], [L / 2 - w / 2, 0], w)];
    case 'v': { const h = L * 0.28; return [formaTraco([-L / 2, h / 2], [0, -h / 2], w), formaTraco([0, -h / 2], [L / 2, h / 2], w)]; }
    case 'arco': {
      // Sorriso: pontas para cima. Flecha (profundidade) de 28% do comprimento.
      const f = L * 0.28, R = (L * L / 4 + f * f) / (2 * f), c = R - f / 2;
      const a0 = Math.atan2(-(R - f), -L / 2), a1 = Math.atan2(-(R - f), L / 2);
      const s = new THREE.Shape();
      s.absarc(0, c, R + w / 2, a0, a1, false);
      s.absarc(0, c, R - w / 2, a1, a0, true);
      return [s];
    }
    default: { const s = new THREE.Shape(); s.absarc(0, 0, L / 2, 0, Math.PI * 2, false); return [s]; }
  }
}

/** Leva um ponto (mundo) da peça plana até a superfície do destino (igual a colarNoRelevo em src/previa.ts). */
function colarNoRelevo(p, r) {
  const q = p.clone().sub(new THREE.Vector3(...r.origem));
  const x = q.dot(new THREE.Vector3(...r.u)), y = q.dot(new THREE.Vector3(...r.v));
  const L = r.lados - 1;
  const fx = Math.min(L, Math.max(0, ((x + r.meio) / (2 * r.meio)) * L));
  const fy = Math.min(L, Math.max(0, ((y + r.meio) / (2 * r.meio)) * L));
  const i = Math.min(L - 1, Math.floor(fx)), j = Math.min(L - 1, Math.floor(fy));
  const a = fx - i, b = fy - j;
  const g = (ii, jj) => r.d[jj * r.lados + ii];
  const dd = (1 - a) * (1 - b) * g(i, j) + a * (1 - b) * g(i + 1, j) + (1 - a) * b * g(i, j + 1) + a * b * g(i + 1, j + 1);
  return p.addScaledVector(new THREE.Vector3(...r.n), -dd);
}

/**
 * Geometria no mundo (matriz aplicada), com cada vértice colado na superfície pelo relevo. `aresta` > 0 subdivide
 * antes os triângulos maiores que isso (forma extrudada tem poucos vértices e não curvaria).
 */
function geometriaColada(geo, matriz, relevo, aresta) {
  let g = geo.clone().applyMatrix4(matriz);
  if (aresta > 0) g = subdividir(g, aresta);
  const pos = g.getAttribute('position');
  const p = new THREE.Vector3();
  for (let k = 0; k < pos.count; k++) {
    colarNoRelevo(p.fromBufferAttribute(pos, k), relevo);
    pos.setXYZ(k, p.x, p.y, p.z);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

/** Divide em 4 os triângulos com alguma aresta maior que `aresta` (só posições), até nenhum passar. */
function subdividir(geo, aresta) {
  const fonte = (geo.index ? geo.toNonIndexed() : geo).getAttribute('position');
  const saida = [];
  const pilha = [];
  for (let k = 0; k < fonte.count; k += 3) {
    pilha.push([0, 1, 2].map((j) => new THREE.Vector3().fromBufferAttribute(fonte, k + j)));
  }
  while (pilha.length) {
    const [a, b, c] = pilha.pop();
    if (saida.length > 600000 || Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) <= aresta) {
      saida.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      continue;
    }
    const ab = a.clone().lerp(b, 0.5), bc = b.clone().lerp(c, 0.5), ca = c.clone().lerp(a, 0.5);
    pilha.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(saida, 3));
  return g;
}

function desenharDetalhe3D(d, grupo) {
  const olho = d.material === 'olho-de-seguranca' && d.forma === 'circulo';
  // Olho de segurança: meia esfera brilhante; o resto: forma plana com a espessura do material.
  const geo = olho
    ? new THREE.SphereGeometry(d.raio, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2)
    : new THREE.ExtrudeGeometry(formasDoDetalhe(d), { depth: d.espessura, bevelEnabled: false, curveSegments: 20 });
  const mat = new THREE.MeshStandardMaterial({ color: d.cor, roughness: olho ? 0.2 : 0.9, metalness: olho ? 0.1 : 0 });
  const camadas = (d.camadas ?? []).map((c) => ({
    c, geo: new THREE.CircleGeometry((c.tamanhoRel * d.comprimento) / 2, 24),
    // Camada (pupila, brilho) colada por cima do feltro: com a curvatura do relevo, os dois triângulos não ficam
    // paralelos e a 0,01 cm a pupila sumia em parte atrás do branco (riscos pretos). Fica 0,04 cm acima e ganha
    // prioridade de profundidade.
    mat: new THREE.MeshStandardMaterial({
      color: c.cor, roughness: 0.4, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }),
  }));
  for (const inst of d.instancias) {
    const n = new THREE.Vector3(...inst.eixo).normalize();
    const u0 = new THREE.Vector3(...(inst.direita ?? [1, 0, 0])).normalize();
    const giro = ((inst.rotacaoGraus ?? 0) * Math.PI) / 180;
    const u = u0.clone().multiplyScalar(Math.cos(giro)).add(n.clone().cross(u0).multiplyScalar(Math.sin(giro)));
    const v = n.clone().cross(u);
    const peca = new THREE.Group();
    peca.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n));
    peca.position.set(...inst.origem);
    const base = new THREE.Mesh(geo, mat);
    base.userData.id = d.id;
    peca.add(base);
    for (const { c, geo: g, mat: m } of camadas) {
      const malha = new THREE.Mesh(g, m);
      const x = c.dx * d.comprimento, y = c.dy * d.comprimento;
      const z = olho ? Math.sqrt(Math.max(0, d.raio * d.raio - x * x - y * y)) + 0.01 : d.espessura + 0.04;
      malha.position.set(x, y, z);
      malha.userData.id = d.id;
      peca.add(malha);
    }
    if (inst.relevo) {
      // Colado na superfície: cada malha vai para o mundo, subdividida e curvada junto com o corpo.
      peca.updateMatrixWorld(true);
      for (const filho of [...peca.children]) {
        filho.geometry = geometriaColada(filho.geometry, filho.matrixWorld, inst.relevo, 0.25);
        filho.position.set(0, 0, 0);
        filho.quaternion.identity();
        filho.scale.set(1, 1, 1);
      }
      peca.position.set(0, 0, 0);
      peca.quaternion.identity();
    }
    grupo.add(peca);
  }
}

/** Vistas fixas, para comparar com as fotos (frente = +z; lado = à direita de quem olha, +x). */
const VISTAS = { frente: [0, 0.15, 2.8], lado: [2.8, 0.15, 0], costas: [0, 0.15, -2.8], cima: [0, 2.8, 0.01] };

function mudarVista(nome) {
  if (!cena3d?.centro) return;
  const [x, y, z] = VISTAS[nome];
  const { camera, controles, centro, raio } = cena3d;
  controles.target.copy(centro);
  camera.position.set(centro.x + x * raio, centro.y + y * raio, centro.z + z * raio);
  camera.updateProjectionMatrix();
}

/** Deixa só um elemento opaco (o resto quase transparente); null mostra tudo. */
function destacar(id) {
  if (!cena3d) return;
  cena3d.grupo.traverse((o) => {
    if (!o.isMesh) return;
    const apagar = id !== null && o.userData.id !== id;
    o.material.transparent = apagar;
    o.material.opacity = apagar ? 0.12 : 1;
    o.material.depthWrite = !apagar;
    o.material.needsUpdate = true;
  });
  $('btn-mostrar-tudo').hidden = id === null;
}

document.querySelector('.vistas').addEventListener('click', (e) => {
  const v = e.target.dataset.vista;
  if (!v) return;
  if (v === 'todos') {
    destacar(null);
    for (const x of $('tabela-diagnostico').querySelectorAll('tr.selecionada')) x.classList.remove('selecionada');
  } else mudarVista(v);
});

// ---------------------------------------------------------------------------
// Revisão visual: fotos + vistas do 3D → diferenças com correções (melhoria 2 do diagnóstico)
// ---------------------------------------------------------------------------

/** Fotografa a prévia nas vistas frente, lado e costas (fundo claro, sem destaque) e volta a câmera. */
function capturarVistas() {
  const { renderer, scene, camera, controles } = cena3d;
  destacar(null);
  const pos = camera.position.clone(), alvo = controles.target.clone(), fundo = scene.background;
  scene.background = new THREE.Color(0xf3efe6);
  const vistas = ['frente', 'lado', 'costas'].map((vista) => {
    mudarVista(vista);
    camera.lookAt(controles.target);
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/jpeg', 0.85);
    return { vista, base64: url.slice(url.indexOf(',') + 1), tipo: 'image/jpeg' };
  });
  scene.background = fundo;
  camera.position.copy(pos);
  controles.target.copy(alvo);
  return vistas;
}

/** Fotos do boneco em base64: as enviadas nesta sessão ou, num projeto salvo, as da pasta fotos/. */
async function fotosParaRevisao() {
  if (estado.fotos.length) return estado.fotos.map(({ base64, tipo }) => ({ base64, tipo }));
  const fotos = [];
  for (const u of estado.urlsFotos.slice(0, MAX_FOTOS)) {
    const { base64, tipo } = await reduzir(await (await fetch(u)).blob());
    fotos.push({ base64, tipo });
  }
  return fotos;
}

function desenharRevisao(r) {
  const n = r.diferencas.reduce((s, d) => s + d.correcoes.length, 0);
  $('msg-revisao').textContent = r.diferencas.length || r.outras.length
    ? `${r.diferencas.length} diferença(s), ${n} correção(ões) possíveis.` : 'A IA não viu diferenças importantes entre as fotos e o 3D.';
  $('lista-revisao').innerHTML = r.diferencas.map((d, i) => `
    <div class="dif" data-alvo="${esc(d.alvo)}">
      <b>${esc(d.nome)}</b><span>${esc(d.problema)}</span>
      ${d.correcoes.map((c, j) => `<label><input type="checkbox" data-dif="${i}" data-cor="${j}" checked> ${esc(c.descricao)}</label>`).join('')}
      ${d.recusadas.map((x) => `<div class="recusada">sugestão recusada pelo validador: ${esc(x)}</div>`).join('')}
    </div>`).join('') +
    r.outras.map((o) => `<div class="dif"><b>Outro</b><span>${esc(o)}</span></div>`).join('');
  $('btn-aplicar-revisao').hidden = n === 0;
}

$('btn-revisar').addEventListener('click', async () => {
  const b = $('btn-revisar');
  ocupado(b, true);
  $('msg-revisao').textContent = 'Fotografando o 3D e comparando com as fotos…';
  $('lista-revisao').innerHTML = '';
  $('btn-aplicar-revisao').hidden = true;
  try {
    const fotos = await fotosParaRevisao();
    if (!fotos.length) throw new Error('Este boneco não tem fotos para comparar.');
    estado.revisao = await api('/api/revisar', { analise: analiseParaEnvio(), fotos, vistas: capturarVistas() });
    desenharRevisao(estado.revisao);
  } catch (e) {
    $('msg-revisao').textContent = e.message;
  } finally {
    ocupado(b, false);
  }
});

// Clicar numa diferença destaca o elemento no 3D.
$('lista-revisao').addEventListener('click', (e) => {
  if (e.target.matches('input')) return;
  const alvo = e.target.closest('[data-alvo]')?.dataset.alvo;
  if (alvo) destacar(alvo);
});

function escreverCaminho(obj, caminho, valor) {
  const chaves = caminho.split('.');
  let o = obj;
  for (const k of chaves.slice(0, -1)) o = o[k] ??= {};
  o[chaves.at(-1)] = valor;
}

$('btn-aplicar-revisao').addEventListener('click', () => {
  const r = estado.revisao;
  if (!r) return;
  for (const caixa of $('lista-revisao').querySelectorAll('input[type=checkbox]:checked')) {
    const d = r.diferencas[Number(caixa.dataset.dif)];
    const c = d.correcoes[Number(caixa.dataset.cor)];
    const alvo = (d.categoria === 'parte' ? estado.analise.partes : estado.analise.detalhes ?? []).find((x) => x.id === d.alvo);
    if (alvo) escreverCaminho(alvo, c.caminho, c.valor);
  }
  // Mostra as mudanças na tela de ajuste e gera a receita de novo (a resposta crua da visão continua a mesma).
  if (!$('altura-total').value) $('altura-total').value = estado.analise.alturaTotalCm;
  $('etapa-ajuste').hidden = false;
  desenharPartes();
  $('btn-gerar').click();
});

// ?demo abre direto com o urso de exemplo e a receita gerada (útil na apresentação).
// ---------------------------------------------------------------------------
// Resultados salvos
// ---------------------------------------------------------------------------

async function carregarSalvos() {
  let lista = [];
  try { lista = await api('/api/salvos'); } catch { return; }
  estado.salvos = lista;
  $('salvos').hidden = lista.length === 0;
  $('lista-salvos').innerHTML = lista.map((b) => {
    const capa = b.fotos[0] ? `<img src="${esc(b.fotos[0])}" alt="" loading="lazy">` : '<span>exemplo sem foto</span>';
    const situacao = b.temProjeto
      ? `<span class="chip ok">receita pronta</span> <p>${b.validas}/${b.partes} partes válidas · ${b.livresPelaIA}/${b.livres} livres pela IA</p>`
      : `<span class="chip warn">só análise</span> <p>receita ainda não gerada (npm run projetos)</p>`;
    return `<div class="salvo"><div class="capa">${capa}</div><div class="info">
      <h3>${esc(b.nome)}</h3><p>${String(b.alturaTotalCm).replace('.', ',')} cm · ${b.partes} partes · ${b.livres} livres · ${b.fotos.length} foto(s)</p>
      ${situacao}
      <div class="botoes">
        ${b.temProjeto ? `<button class="primario" data-ver="${esc(b.nome)}">Ver receita e 3D</button>` : ''}
        <button class="secundario" data-ajustar="${esc(b.nome)}">Ajustar partes</button>
      </div></div></div>`;
  }).join('');
}

$('lista-salvos').addEventListener('click', async (e) => {
  const ver = e.target.dataset?.ver;
  const ajustar = e.target.dataset?.ajustar;
  if (!ver && !ajustar) return;
  ocupado(e.target, true);
  try {
    estado.nome = ver || ajustar;
    estado.notaAnterior = null;
    if (ver) {
      const s = await api(`/api/salvos/${encodeURIComponent(ver)}`);
      estado.projeto = s.projeto;
      estado.analise = s.analise;
      estado.bruta = s.bruta;
      mostrarResultado(s.projeto, s.fotos.map((f) => `/fotos/${f.split('/').map(encodeURIComponent).join('/')}`));
    } else {
      abrirAjuste(await api(`/api/salvos/${encodeURIComponent(ajustar)}/analise`));
      estado.urlsFotos = estado.salvos?.find((b) => b.nome === ajustar)?.fotos ?? [];
      atualizarSemelhanca('semelhanca-ajuste');
    }
  } catch (erro) {
    alert(erro.message);
  } finally {
    ocupado(e.target, false);
  }
});

// ?ver=<nome> abre direto a receita salva de um boneco (ex.: ?ver=red-15cm).
iniciar().then(async () => {
  await carregarSalvos();
  const ver = new URLSearchParams(location.search).get('ver');
  if (ver) {
    try {
      const s = await api(`/api/salvos/${encodeURIComponent(ver)}`);
      estado.nome = ver;
      estado.projeto = s.projeto;
      estado.analise = s.analise;
      estado.bruta = s.bruta;
      mostrarResultado(s.projeto, s.fotos.map((f) => `/fotos/${f.split('/').map(encodeURIComponent).join('/')}`));
    } catch (e) {
      $('msg-foto').className = 'msg erro';
      $('msg-foto').textContent = e.message;
    }
    return;
  }
});
