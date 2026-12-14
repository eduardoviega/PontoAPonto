// Interface: fotos → malha 3D medida no servidor → receita + prévia 3D + PDF.
// Toda a lógica pesada (IA, malha, gerador, validador) fica no backend; aqui só montamos a tela.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const $ = (id) => document.getElementById(id);
const MAX_FOTOS = 5;
const LADO_MAX = 1600; // px: reduz cada foto no navegador antes de enviar (foto de celular pode ir direto)
const estado = { iaDisponivel: false, fotos: [], urlsFotos: [], analise: null, projeto: null, nome: null, provedores: [], salvos: [] };

const pct = (x) => `${Math.round(x * 100)}%`;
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

/** Etapas já feitas, a atual com o tempo dela e o tempo total (a IA local leva minutos por etapa). */
function mostrarProgressoMalha(t) {
  const agora = Date.now();
  const tempo = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`; };
  if (!estado.etapaMalha || estado.etapaMalha.n !== t.linhas.length) estado.etapaMalha = { n: t.linhas.length, desde: agora };
  const lista = $('progresso-malha');
  // Acompanha a última etapa, a não ser que a pessoa tenha rolado para cima para ler uma anterior.
  const noFim = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 40;
  lista.innerHTML = t.linhas.map((l, i) =>
    `<li${i === t.linhas.length - 1 && t.estado === 'rodando' ? ' class="atual"' : ''}>${esc(l)}${i === t.linhas.length - 1 && t.estado === 'rodando' ? ` <span class="tempo">· ${tempo(agora - estado.etapaMalha.desde)}</span>` : ''}</li>`).join('');
  if (noFim) lista.scrollTop = lista.scrollHeight;
  $('tempo-malha').textContent = t.estado === 'rodando' ? `Tempo total: ${tempo(agora - t.inicio)}` : '';
}

/**
 * Gera (ou, com retomar, tenta de novo depois de um erro: as fotos já estão no servidor e as etapas prontas são
 * puladas) e acompanha até o fim.
 */
async function gerarPelaMalha(nome, retomar) {
  const b = $('btn-malha');
  estado.malhaRodando = true;
  ocupado(b, true);
  $('btn-retomar').hidden = true;
  $('msg-foto').className = 'msg';
  $('msg-foto').textContent = `${retomar ? 'Tentando de novo' : 'Gerando'} "${nome}" pela malha 3D… acompanhe as etapas abaixo.`;
  estado.etapaMalha = null;
  mostrarProgressoMalha({ linhas: [retomar ? 'Retomando da etapa que falhou…' : 'Enviando as fotos…'], estado: 'rodando', inicio: Date.now() });
  try {
    if (retomar) await api(`/api/malha/${encodeURIComponent(nome)}/retomar`, {});
    else {
      await api('/api/malha', {
        nome, alturaTotalCm: Number($('altura').value), provedor: $('provedor-ia').value,
        imagens: estado.fotos.map(({ base64, tipo }) => ({ base64, tipo })),
      });
    }
    let t;
    do {
      await new Promise((r) => setTimeout(r, 1000));
      t = await api(`/api/malha/${encodeURIComponent(nome)}`);
      mostrarProgressoMalha(t);
    } while (t.estado === 'rodando');
    if (t.estado === 'erro') {
      // Com as fotos já salvas, dá para tentar de novo só a partir da etapa que falhou.
      estado.nomeRetomar = nome;
      $('btn-retomar').hidden = false;
      throw new Error(`${t.erro || 'A geração pela malha falhou.'} As etapas prontas ficam salvas: "Tentar novamente" recomeça na que falhou.`);
    }
    const minutos = ((t.fim - t.inicio) / 60000).toFixed(1).replace('.', ',');
    $('msg-foto').textContent = `Pronto em ${minutos} min. Abrindo a receita…`;
    await carregarSalvos();
    await abrirSalvo(`${nome}-malha`);
  } catch (e) {
    $('msg-foto').className = 'msg erro';
    $('msg-foto').textContent = e.message;
  } finally {
    estado.malhaRodando = false;
    ocupado(b, false);
    atualizarBotaoMalha();
  }
}

$('btn-malha').addEventListener('click', () => gerarPelaMalha($('nome-malha').value.trim(), false));
$('btn-retomar').addEventListener('click', () => { if (estado.nomeRetomar) gerarPelaMalha(estado.nomeRetomar, true); });

// ---------------------------------------------------------------------------
// 3. Resultado
// ---------------------------------------------------------------------------

/** Abre uma receita salva (sem chamar a IA). */
async function abrirSalvo(nome) {
  const s = await api(`/api/salvos/${encodeURIComponent(nome)}`);
  estado.nome = nome;
  estado.projeto = s.projeto;
  estado.analise = s.analise;
  mostrarResultado(s.projeto, s.fotos.map((f) => `/fotos/${f.split('/').map(encodeURIComponent).join('/')}`), s);
}

function mostrarResultado(p, fotos = [], info = {}) {
  $('etapa-resultado').hidden = false;
  estado.urlsFotos = fotos;
  $('titulo-resultado').textContent = `Receita · ${p.titulo.replace(/\s*\(medido na malha 3D\)/, '')}`;
  $('ia-receita').textContent = info.ia ? `Gerada com ${info.ia}` : '';
  $('fotos-resultado').innerHTML = fotos.map((u, i) =>
    `<li><a href="${esc(u)}" target="_blank" rel="noopener" title="Abrir a foto ${i + 1} em tamanho real"><img src="${esc(u)}" alt="Foto ${i + 1} do boneco"></a></li>`).join('');
  // Conferência 3D × 3D: os pontos da prévia calculada das carreiras contra a malha medida.
  const conf = info.conferencia;
  $('conferencia-malha').hidden = !conf;
  if (conf) {
    const classe = (x) => (x >= 0.85 ? 'ok' : x >= 0.6 ? 'warn' : 'bad');
    $('nota-malha').className = `nota ${classe(conf.nota)}`;
    $('nota-malha').textContent = pct(conf.nota);
  }
  // Validação por peça: carreiras, maior volta, a nota da peça contra a malha e se passou no validador.
  $('tabela-validacao').innerHTML = p.relatorio.map((r) => {
    const rec = p.receitas.find((x) => x.parteId === r.parteId);
    const maior = rec ? Math.max(...rec.carreiras.map((c) => c.total)) : null;
    const notaPeca = conf?.porPeca?.[r.parteId]?.nota;
    const situacao = r.erros.length
      ? `<span class="chip bad" title="${esc(r.erros.join(' '))}">com erros</span>`
      : '<span class="chip ok">válida</span>';
    const qtd = rec?.quantidade > 1 ? ` <span class="qtd">×${rec.quantidade}</span>` : '';
    return `<tr data-peca="${esc(r.parteId)}" title="Clique para destacar no 3D"><td>${esc(r.nome)}${qtd}</td>`
      + `<td class="num">${rec ? rec.carreiras.length : '—'}</td><td class="num">${maior ?? '—'}</td>`
      + `<td class="num">${notaPeca === undefined ? '—' : pct(notaPeca)}</td><td>${situacao}</td></tr>`;
  }).join('');
  $('avisos-montagem').innerHTML =
    p.montagem.problemas.map((x) => `<p class="aviso problema">${esc(x)}</p>`).join('') +
    p.montagem.avisos.map((x) => `<p class="aviso">${esc(x)}</p>`).join('');
  const modelos = Object.entries(p.uso.porModelo ?? {}).map(([m, n]) => `${m} ×${n}`).join(', ');
  $('uso').textContent = p.uso.chamadas
    ? `Montagem escrita pela IA: ${p.uso.chamadas} chamada(s)${modelos ? ` (${modelos})` : ''}.`
    : 'Montagem montada pelo código (sem IA).';
  $('receita').innerHTML = markdownParaHTML(p.markdown);
  desenharCena(p.previa);
  carregarMalha(info.malha);
  $('etapa-resultado').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Clicar numa peça da tabela destaca ela no 3D ("Mostrar tudo" volta).
$('tabela-validacao').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-peca]');
  if (!tr) return;
  for (const x of $('tabela-validacao').querySelectorAll('tr.selecionada')) x.classList.remove('selecionada');
  tr.classList.add('selecionada');
  destacar(tr.dataset.peca);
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
  // O PDF mostra só a receita: a malha das fotos sai durante a captura e volta depois (mostrarCamada).
  if (cena3d.malha) cena3d.malha.visible = false;
  grupo.visible = true;
  grupo.position.x = 0;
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
  // A página de impressão vai num quadro invisível dentro desta página: nenhuma aba nova fica aberta depois.
  document.getElementById('quadro-pdf')?.remove();
  const quadro = document.createElement('iframe');
  quadro.id = 'quadro-pdf';
  quadro.setAttribute('aria-hidden', 'true');
  quadro.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(quadro);
  const janela = quadro.contentWindow;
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
  aplicarCamada(cena3d.camada ?? 'receita');
  camera.position.copy(pos);
  controles.target.copy(alvo);
  const fotos = (estado.fotos.length ? estado.fotos.map((f) => f.url) : estado.urlsFotos).map((u) => new URL(u, location.href).href);
  const titulo = (p.markdown.match(/^# (.+)$/m)?.[1] ?? 'Receita de amigurumi').replace(/\s*\(medido na malha 3D\)/, '');
  const hoje = new Date().toLocaleDateString('pt-BR');
  janela.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)} · receita de amigurumi</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font-family: "IBM Plex Sans", "Segoe UI", Arial, sans-serif; color: #222; font-size: 10.5pt; line-height: 1.45; margin: 0; }
  header { border-bottom: 2px dashed #c882fd; padding-bottom: 8px; margin-bottom: 12px; display: flex; align-items: center; gap: 12px; }
  header .logo { width: 15mm; height: 15mm; }
  header h1 { font-size: 20pt; margin: 0; color: #4a1080; }
  header p { margin: 2px 0 0; color: #666; font-size: 9pt; }
  h2.secao { font-size: 12pt; color: #4a1080; margin: 14px 0 6px; }
  .grade { display: grid; gap: 6px; }
  .grade.fotos { grid-template-columns: repeat(${Math.min(5, Math.max(1, fotos.length))}, 1fr); }
  .grade.vistas { grid-template-columns: repeat(4, 1fr); }
  .grade img { width: 100%; aspect-ratio: 1; object-fit: cover; border: 1px solid #ddd; border-radius: 4px; }
  .grade.vistas img { object-fit: contain; }
  figcaption { text-align: center; font-size: 8.5pt; color: #666; }
  .capa { margin-bottom: 4mm; }
  h1, h2, h3 { font-family: "Fraunces", Georgia, serif; font-weight: 600; }
  .receita ul.carreiras { list-style: none; padding-left: 0; font-family: "IBM Plex Mono", Consolas, monospace; font-size: 9pt; }
  .receita ul.carreiras li { display: grid; grid-template-columns: 22mm 1fr auto; gap: 3mm; border-bottom: 1px dotted #ddd; padding: 1px 0; }
  .receita ul.carreiras .total { color: #4a1080; }
  .receita h1 { display: none; }
  .receita h2 { font-size: 13pt; color: #4a1080; border-bottom: 1px solid #e6d2fb; padding-bottom: 2px; margin: 16px 0 6px; }
  .receita h3 { font-size: 11.5pt; margin: 14px 0 4px; page-break-after: avoid; }
  .receita ul { margin: 4px 0; padding-left: 18px; }
  .receita li { margin: 1px 0; }
  .receita blockquote { margin: 6px 0; padding: 4px 10px; border-left: 3px solid #e6d2fb; color: #555; }
  figure.peca { float: right; width: 34mm; margin: 0 0 6px 10px; }
  figure.peca img { width: 100%; border: 1px solid #ddd; border-radius: 4px; }
  .receita h3 + figure.peca + * { margin-top: 0; }
  footer { margin-top: 18px; font-size: 8pt; color: #888; text-align: center; }
</style></head><body>
<section class="capa">
  <header><img class="logo" src="${new URL('img/logo-claro.png', location.href).href}" alt=""><div><h1>${esc(titulo)}</h1><p>Receita de amigurumi · Ponto a Ponto · ${hoje}</p></div></header>
  ${fotos.length ? `<h2 class="secao">Fotos do boneco</h2><div class="grade fotos">${fotos.map((u, i) => `<figure><img src="${esc(u)}" alt="Foto ${i + 1}"></figure>`).join('')}</div>` : ''}
  <h2 class="secao">Prévia 3D calculada da receita</h2>
  <div class="grade vistas">${vistas.map((v) => `<figure><img src="${v.url}" alt="Prévia 3D: ${v.nome}"><figcaption>${v.nome}</figcaption></figure>`).join('')}</div>
</section>
<article class="receita">${receita.innerHTML}</article>
<footer>Gerado pelo Ponto a Ponto: a IA interpreta a foto, o código confere cada carreira.</footer>
</body></html>`);
  janela.document.close();
  // Espera as imagens e abre a impressão ("Salvar como PDF"). O nome do arquivo sai do título: o da página
  // também muda durante a impressão, porque alguns navegadores usam o título da página e não o do quadro.
  const tituloPagina = document.title;
  Promise.all([...janela.document.images].map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; }))))
    .then(() => new Promise((r) => setTimeout(r, 200)))
    .then(() => {
      document.title = `${titulo} · receita de amigurumi`;
      janela.focus();
      janela.print();
    })
    .finally(() => {
      document.title = tituloPagina;
      // print() espera o diálogo fechar; o quadro sai logo depois.
      setTimeout(() => quadro.remove(), 1000);
    });
});

/** Markdown mínimo (o que a receita usa): títulos, listas, citações, negrito e itálico. */
function markdownParaHTML(md) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/_(.+?)_/g, '<em>$1</em>');
  const html = [];
  let lista = null;
  const fechar = () => { if (lista) { html.push(`</${lista === 'carreiras' ? 'ul' : lista}>`); lista = null; } };
  for (const linha of md.split('\n')) {
    let m;
    if ((m = linha.match(/^(#{1,3}) (.*)/))) { fechar(); html.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
    // Carreira da receita: três colunas (carreira · pontos · total), como num caderno de padrões.
    else if ((m = linha.match(/^- \*\*(Carreira[^*]*?):?\*\* (.*?)(?: (\[\d+\]))?$/))) {
      if (lista !== 'carreiras') { fechar(); html.push('<ul class="carreiras">'); lista = 'carreiras'; }
      html.push(`<li><strong>${esc(m[1])}</strong> <span>${inline(m[2])}</span> <span class="total">${m[3] ?? ''}</span></li>`);
    }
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
  const { camera, controles, centro } = cena3d;
  const raio = cena3d.raio * (cena3d.raioExtra ?? 1);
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

// ---------------------------------------------------------------------------
// Malha 3D das fotos (Hunyuan3D, separada em peças): ao lado ou por cima da receita, no mesmo lugar e em cm.
// ---------------------------------------------------------------------------

const LEGENDAS = {
  receita: 'Prévia 3D calculada das próprias carreiras: arraste para girar, role para aproximar.',
  malha: 'Malha 3D gerada das fotos (neste computador), colorida pelas peças que o código separou. É nela que as carreiras são medidas.',
  juntas: 'Receita com a malha das fotos por cima, em linhas: onde as duas se afastam, a receita não seguiu a forma.',
  lado: 'À esquerda a malha das fotos, à direita a receita calculada dela: arraste para girar as duas juntas.',
};

async function carregarMalha(url) {
  if (cena3d.malha) {
    cena3d.scene.remove(cena3d.malha);
    cena3d.malha.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
    cena3d.malha = null;
  }
  $('camadas').hidden = !url;
  mostrarCamada('receita');
  if (!url) return;
  const pedido = (cena3d.pedidoMalha = (cena3d.pedidoMalha ?? 0) + 1);
  try {
    const gltf = await new GLTFLoader().loadAsync(url);
    if (pedido !== cena3d.pedidoMalha) return; // outra receita foi aberta enquanto carregava
    const malha = gltf.scene;
    // Duas aparências: cores das peças (sólida) e linhas cinza (para sobrepor à receita).
    malha.traverse((o) => {
      if (!o.isMesh) return;
      // O pecas.glb (trimesh) vem sem normais: sem elas a luz não age e a malha sai preta no fundo escuro.
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      // Cores das peças um pouco clareadas (15% de branco): vivas, mas sem sumir no fundo grafite.
      const cor = o.geometry.attributes.color;
      if (cor) {
        for (let i = 0; i < cor.count; i++) {
          cor.setXYZ(i, 0.15 + 0.85 * cor.getX(i), 0.15 + 0.85 * cor.getY(i), 0.15 + 0.85 * cor.getZ(i));
        }
        cor.needsUpdate = true;
      }
      o.userData.solido = new THREE.MeshStandardMaterial({ vertexColors: !!cor, color: cor ? 0xffffff : 0xe8dccb, roughness: 0.6, side: THREE.DoubleSide });
      o.userData.linhas = new THREE.MeshBasicMaterial({ color: 0xf1e8da, wireframe: true, transparent: true, opacity: 0.28, depthWrite: false });
      o.material = o.userData.solido;
    });
    malha.visible = false;
    cena3d.scene.add(malha);
    cena3d.malha = malha;
  } catch (e) {
    $('camadas').hidden = true;
    console.warn('Malha das fotos não carregou:', e);
  }
}

/** Mostra a receita, a malha das fotos ou as duas (sem mexer na câmera). */
function aplicarCamada(camada) {
  if (!cena3d) return;
  cena3d.camada = camada;
  const { grupo, malha } = cena3d;
  for (const b of $('camadas').querySelectorAll('button')) b.classList.toggle('ativo', b.dataset.camada === camada);
  $('legenda-3d').textContent = LEGENDAS[camada];
  grupo.visible = camada !== 'malha';
  grupo.position.x = 0;
  if (malha) {
    malha.visible = camada !== 'receita';
    malha.position.x = 0;
    malha.traverse((o) => { if (o.isMesh) o.material = camada === 'juntas' ? o.userData.linhas : o.userData.solido; });
    if (camada === 'lado') {
      // Afasta as duas pela largura do boneco (mais 30%), centradas no meio.
      const largura = new THREE.Box3().setFromObject(grupo).getSize(new THREE.Vector3()).x;
      malha.position.x = -largura * 0.65;
      grupo.position.x = largura * 0.65;
    }
  }
  // Lado a lado ocupa o dobro de largura: a câmera se afasta para caber.
  cena3d.raioExtra = camada === 'lado' ? 1.9 : 1;
}

function mostrarCamada(camada) {
  aplicarCamada(camada);
  mudarVista('frente');
}

$('camadas').addEventListener('click', (e) => {
  const c = e.target.dataset?.camada;
  if (c) mostrarCamada(c);
});

document.querySelector('.vistas').addEventListener('click', (e) => {
  const v = e.target.dataset.vista;
  if (!v) return;
  if (v === 'todos') {
    destacar(null);
    for (const x of $('tabela-validacao').querySelectorAll('tr.selecionada')) x.classList.remove('selecionada');
  } else mudarVista(v);
});

// ---------------------------------------------------------------------------
// Resultados salvos
// ---------------------------------------------------------------------------

async function carregarSalvos() {
  let lista = [];
  try { lista = await api('/api/salvos'); } catch { return; }
  estado.salvos = lista;
  $('salvos').hidden = lista.length === 0;
  $('lista-salvos').innerHTML = lista.map((b) => {
    const capa = b.fotos[0] ? `<img src="${esc(b.fotos[0])}" alt="" loading="lazy">` : '<span>sem foto</span>';
    const boneco = b.nome.replace(/-malha$/, '');
    const nota = b.nota === undefined ? '' : `<span class="chip ${b.nota >= 0.85 ? 'ok' : b.nota >= 0.6 ? 'warn' : 'bad'}" title="Pontos da receita a menos de 0,5 cm da malha 3D">receita × malha ${pct(b.nota)}</span>`;
    const situacao = b.temProjeto ? `${nota} <span class="chip ${b.validas === b.partes ? 'ok' : 'bad'}">${b.validas}/${b.partes} peças válidas</span>` : '<span class="chip warn">sem receita</span>';
    const quando = b.geradoEm ? new Date(b.geradoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
    return `<div class="salvo"><div class="capa">${capa}</div><div class="info">
      <h3>${esc(boneco)}</h3><p>${String(b.alturaTotalCm).replace('.', ',')} cm · ${b.partes} peça(s) · ${b.fotos.length} foto(s)${quando ? ` · ${esc(quando)}` : ''}</p>
      <p class="ia">${b.ia ? `IA: ${esc(b.ia)}` : ''}</p>
      <p>${situacao}</p>
      <div class="botoes">
        ${b.temProjeto ? `<button class="primario" data-ver="${esc(b.nome)}">Ver receita e 3D</button>` : ''}
        <button class="secundario perigo" data-excluir="${esc(b.nome)}">Excluir</button>
      </div></div></div>`;
  }).join('');
}

async function carregarExemplos() {
  let lista = [];
  try { lista = await api('/api/exemplos'); } catch { return; }
  $('exemplos').hidden = lista.length === 0;
  $('lista-exemplos').innerHTML = lista.map((x) => `<div class="salvo exemplo"><div class="info">
      <h3>${esc(x.nome)}</h3>
      <p>${String(x.alturaTotalCm).replace('.', ',')} cm · ${x.partes} peça(s) · ${x.detalhes} detalhe(s)</p>
      <p class="pecas">${x.nomesDasPartes.map(esc).join(', ')}</p>
      <div class="botoes"><button class="primario" data-exemplo="${esc(x.nome)}">Ver receita e 3D</button></div>
    </div></div>`).join('');
}

$('lista-exemplos').addEventListener('click', async (e) => {
  const nome = e.target.dataset?.exemplo;
  if (!nome) return;
  ocupado(e.target, true);
  try {
    const s = await api(`/api/exemplos/${encodeURIComponent(nome)}`);
    estado.nome = `exemplo-${nome}`;
    estado.projeto = s.projeto;
    estado.analise = s.analise;
    mostrarResultado(s.projeto, [], {});
  } catch (erro) {
    alert(erro.message);
  } finally {
    ocupado(e.target, false);
  }
});

$('lista-salvos').addEventListener('click', async (e) => {
  const { ver, excluir } = e.target.dataset ?? {};
  if (!ver && !excluir) return;
  if (excluir) {
    const boneco = excluir.replace(/-malha$/, '');
    if (!confirm(`Excluir "${boneco}"? Apaga as fotos, a malha 3D e a receita deste boneco. Não dá para desfazer.`)) return;
  }
  ocupado(e.target, true);
  try {
    if (ver) await abrirSalvo(ver);
    else {
      const r = await fetch(`/api/salvos/${encodeURIComponent(excluir)}`, { method: 'DELETE' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.erro || `Erro ${r.status}`);
      if (estado.nome === excluir) $('etapa-resultado').hidden = true;
      await carregarSalvos();
    }
  } catch (erro) {
    alert(erro.message);
  } finally {
    ocupado(e.target, false);
  }
});

// ?ver=<nome> abre direto a receita salva de um boneco (ex.: ?ver=red-15cm).
iniciar().then(async () => {
  await Promise.all([carregarSalvos(), carregarExemplos()]);
  const ver = new URLSearchParams(location.search).get('ver');
  if (ver) {
    try {
      await abrirSalvo(ver);
    } catch (e) {
      $('msg-foto').className = 'msg erro';
      $('msg-foto').textContent = e.message;
    }
    return;
  }
});
