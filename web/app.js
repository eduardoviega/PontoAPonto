// Interface: foto → tela de ajuste → receita + prévia 3D.
// Toda a lógica pesada (IA, gerador, validador) fica no backend; aqui só montamos a tela.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const FORMAS = ['esfera', 'cilindro', 'cone', 'oval'];
const DIMS = { esfera: ['diametro'], cilindro: ['diametro', 'altura'], cone: ['diametro', 'altura'], oval: ['comprimento', 'largura', 'altura'] };
const NOME_DIM = { diametro: 'diâmetro', altura: 'altura', comprimento: 'comprimento', largura: 'largura' };
const ORIGEM = { gerador: 'cálculo', ia: 'IA', fallback: 'forma básica' };

const MAX_FOTOS = 5;
const LADO_MAX = 1600; // px: reduz cada foto no navegador antes de enviar (foto de celular pode ir direto)
const estado = { iaDisponivel: false, fotos: [], analise: null, projeto: null };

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
    estado.iaDisponivel = s.iaDisponivel;
    $('status-ia').textContent = s.iaDisponivel ? `IA ligada · ${s.modelo}` : 'IA desligada (sem chave)';
    $('status-ia').className = 'chip ' + (s.iaDisponivel ? 'ok' : 'warn');
  } catch {
    $('status-ia').textContent = 'servidor fora do ar';
    $('status-ia').className = 'chip bad';
  }
  if (!estado.iaDisponivel) {
    $('usar-ia').checked = false;
    $('usar-ia').disabled = true;
    $('msg-foto').textContent = 'Sem chave da API no servidor: a análise de foto fica desligada. Use o exemplo ou adicione as partes à mão.';
  }
}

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
  $('btn-analisar').disabled = !estado.iaDisponivel || estado.fotos.length === 0;
  $('btn-analisar').textContent = estado.fotos.length > 1 ? `Analisar ${estado.fotos.length} fotos` : 'Analisar foto';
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

$('btn-analisar').addEventListener('click', async () => {
  const b = $('btn-analisar');
  ocupado(b, true);
  $('msg-foto').className = 'msg';
  $('msg-foto').textContent = estado.fotos.length > 1 ? `Analisando ${estado.fotos.length} fotos… isso leva alguns segundos.` : 'Analisando a foto… isso leva alguns segundos.';
  try {
    const r = await api('/api/analisar', {
      imagens: estado.fotos.map(({ base64, tipo }) => ({ base64, tipo })),
      alturaTotalCm: Number($('altura').value), observacao: $('observacao').value,
    });
    $('msg-foto').textContent = `Encontrei ${r.analise.partes.length} partes` + (r.tentativas > 1 ? ` (precisei de ${r.tentativas} tentativas).` : '.');
    abrirAjuste(r.analise);
  } catch (e) {
    $('msg-foto').className = 'msg erro';
    $('msg-foto').textContent = e.message;
  } finally {
    ocupado(b, false);
  }
});

$('btn-exemplo').addEventListener('click', async () => {
  try {
    abrirAjuste(await api('/api/exemplo'));
  } catch (e) {
    $('msg-foto').className = 'msg erro';
    $('msg-foto').textContent = e.message;
  }
});

// ---------------------------------------------------------------------------
// 2. Tela de ajuste
// ---------------------------------------------------------------------------

function abrirAjuste(analise) {
  estado.analise = structuredClone(analise);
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
        ${DIMS[forma].map((d) => `<label>${NOME_DIM[d]} (cm)<input type="number" id="${d}-${i}" min="0.3" step="0.1" data-dim="${d}" value="${p.dimensoesCm?.[d] ?? ''}"></label>`).join('')}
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
      </div>
    </div>`;
  }).join('');
}

$('partes').addEventListener('change', (e) => {
  const card = e.target.closest('.parte');
  if (!card) return;
  const p = estado.analise.partes[Number(card.dataset.i)];
  const v = e.target.value;
  const campo = e.target.dataset.campo;
  if (e.target.dataset.dim) {
    p.dimensoesCm[e.target.dataset.dim] = v === '' ? undefined : Number(v);
    return;
  }
  p.confianca = 1; // o usuário conferiu
  switch (campo) {
    case 'nome': case 'cor': p[campo] = v; return;
    case 'descricao': p.descricao = v; return;
    case 'quantidade': p.quantidade = Math.max(1, Math.round(Number(v) || 1)); return;
    case 'local': p.posicao.local = v; return;
    case 'presaEm': p.posicao.presaEm = v || null; return;
    case 'aberto': if (v === '') delete p.aberto; else p.aberto = v === 'true'; return;
    case 'tipo': {
      const forma = formaDe(p);
      if (v === 'livre') { p.tipo = 'livre'; p.formaMaisProxima = forma; p.descricao = p.descricao ?? p.nome; delete p.forma; }
      else { p.tipo = 'primitiva'; p.forma = forma; delete p.formaMaisProxima; delete p.descricao; }
      break;
    }
    case 'forma':
      if (p.tipo === 'livre') p.formaMaisProxima = v; else p.forma = v;
      break;
  }
  desenharPartes();
});

$('partes').addEventListener('click', (e) => {
  if (e.target.dataset.acao !== 'remover') return;
  const i = Number(e.target.closest('.parte').dataset.i);
  const [removida] = estado.analise.partes.splice(i, 1);
  for (const p of estado.analise.partes) if (p.posicao.presaEm === removida.id) p.posicao.presaEm = removida.posicao.presaEm;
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
  a.alturaTotalCm = Number($('altura-total').value);
  for (const p of a.partes) {
    const dims = {};
    for (const d of DIMS[formaDe(p)]) if (p.dimensoesCm?.[d] !== undefined) dims[d] = p.dimensoesCm[d];
    p.dimensoesCm = dims;
  }
  return a;
}

$('btn-gerar').addEventListener('click', async () => {
  const b = $('btn-gerar');
  ocupado(b, true);
  $('msg-ajuste').innerHTML = $('usar-ia').checked && estado.analise.partes.some((p) => p.tipo === 'livre')
    ? '<li style="color:var(--muted)">A IA está escrevendo as partes livres e o validador está conferindo…</li>' : '';
  try {
    estado.projeto = await api('/api/receita', { analise: analiseParaEnvio(), usarIA: $('usar-ia').checked });
    $('msg-ajuste').innerHTML = '';
    mostrarResultado(estado.projeto, estado.fotos.map((f) => f.url));
  } catch (e) {
    $('msg-ajuste').innerHTML = `<li>${esc(e.message)}</li>` + (e.detalhes ?? []).map((d) => `<li>${esc(d)}</li>`).join('');
  } finally {
    ocupado(b, false);
  }
});

// ---------------------------------------------------------------------------
// 3. Resultado
// ---------------------------------------------------------------------------

function mostrarResultado(p, fotos = []) {
  $('etapa-resultado').hidden = false;
  $('titulo-resultado').textContent = `Receita · ${p.titulo}`;
  $('fotos-resultado').innerHTML = fotos.map((u, i) =>
    `<li><a href="${esc(u)}" target="_blank" rel="noopener" title="Abrir a foto ${i + 1} em tamanho real"><img src="${esc(u)}" alt="Foto ${i + 1} do boneco"></a></li>`).join('');
  $('tabela-validacao').innerHTML = p.relatorio.map((r) => {
    const n = r.tentativas.length;
    const situacao = r.erros.length ? '<span class="chip bad">com erros</span>' : r.origem === 'fallback' && r.tipo === 'livre' ? '<span class="chip warn">aproximada</span>' : '<span class="chip ok">válida</span>';
    const hist = n ? `<details><summary>ver</summary><ol>${r.tentativas.map((t) => `<li>${t.falha ? esc(t.falha) : t.erros.length ? esc(t.erros.join(' ')) : 'passou no validador'}</li>`).join('')}</ol></details>` : '';
    return `<tr><td>${esc(r.nome)}</td><td>${ORIGEM[r.origem]}</td><td class="num">${n || '—'}${hist}</td><td>${situacao}</td></tr>`;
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
  $('etapa-resultado').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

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
    cena3d = { camera, controles, grupo, textura: texturaPontos() };
  }
  const { camera, controles, grupo, textura } = cena3d;
  grupo.clear();

  const caixaLimites = new THREE.Box3();
  const cima = new THREE.Vector3(0, 1, 0);
  for (const peca of previa.pecas) {
    if (peca.perfil.length < 2) continue;
    const pontos = peca.perfil.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.001), y));
    const geo = new THREE.LatheGeometry(pontos, 40);
    const tex = textura.clone();
    tex.needsUpdate = true;
    const maxR = Math.max(...peca.perfil.map(([r]) => r));
    tex.repeat.set(Math.max(6, Math.round(maxR * 2 * Math.PI * 3 / 2)), peca.perfil.length);
    const mat = new THREE.MeshStandardMaterial({ color: peca.cor, map: tex, roughness: 0.95, side: THREE.DoubleSide });
    for (const inst of peca.instancias) {
      const malha = new THREE.Mesh(geo, mat);
      malha.scale.set(peca.escalaXZ[0], 1, peca.escalaXZ[1]);
      malha.quaternion.setFromUnitVectors(cima, new THREE.Vector3(...inst.eixo).normalize());
      malha.position.set(...inst.origem);
      grupo.add(malha);
      malha.updateMatrixWorld();
      caixaLimites.expandByObject(malha);
    }
  }
  const centro = caixaLimites.getCenter(new THREE.Vector3());
  const raio = Math.max(previa.raioCena, caixaLimites.getSize(new THREE.Vector3()).length() / 2);
  controles.target.copy(centro);
  camera.position.set(centro.x + raio * 1.4, centro.y + raio * 0.6, centro.z + raio * 2.6);
  camera.near = raio / 50;
  camera.far = raio * 20;
  camera.updateProjectionMatrix();
}

// ?demo abre direto com o urso de exemplo e a receita gerada (útil na apresentação).
// ---------------------------------------------------------------------------
// Resultados salvos
// ---------------------------------------------------------------------------

async function carregarSalvos() {
  let lista = [];
  try { lista = await api('/api/salvos'); } catch { return; }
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
    if (ver) {
      const s = await api(`/api/salvos/${encodeURIComponent(ver)}`);
      estado.projeto = s.projeto;
      estado.analise = s.analise;
      mostrarResultado(s.projeto, s.fotos.map((f) => `/fotos/${f.split('/').map(encodeURIComponent).join('/')}`));
    } else {
      abrirAjuste(await api(`/api/salvos/${encodeURIComponent(ajustar)}/analise`));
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
      estado.projeto = s.projeto;
      estado.analise = s.analise;
      mostrarResultado(s.projeto, s.fotos.map((f) => `/fotos/${f.split('/').map(encodeURIComponent).join('/')}`));
    } catch (e) {
      $('msg-foto').className = 'msg erro';
      $('msg-foto').textContent = e.message;
    }
    return;
  }
  if (!new URLSearchParams(location.search).has('demo')) return;
  abrirAjuste(await api('/api/exemplo'));
  $('btn-gerar').click();
});
