# Ponto a Ponto: fotos → receita de amigurumi

_A IA interpreta a foto, o código confere cada carreira._

Recebe de 1 a 5 fotos de um boneco e gera a receita de amigurumi (crochê) carreira por carreira, com materiais,
montagem, prévia 3D e PDF. Princípio: **a IA interpreta e dá nome; o código mede, calcula e confere.**

```
fotos ─▶ recorte (rembg) ─▶ malha 3D (Hunyuan3D-2mv, nesta máquina)
  │                              │
  ├─IA: nomes, cores, detalhes   ├─▶ peças na malha ◀── IA marca as peças em cada foto (+ SAM recorta)
  │                              │
  │                              └─▶ carreiras medidas na superfície (código) ─▶ gerador + validador
  │                                                                                   │
  └─IA: montagem (só reescreve, sem mudar números) ◀──────────────────────────────────┤
                                                                                      ▼
                              receita + prévia 3D calculada das carreiras ─▶ conferência receita × malha (código)
```

A forma do boneco não vem de um palpite da IA: ela vem de uma **malha 3D gerada das fotos**, e as carreiras são
medidas sobre ela. A IA entra só onde precisa interpretar (o que é cada peça, cores, olhos e bordados, texto da
montagem). No fim, o código confere a própria receita contra a malha: a **nota receita × malha** é a fração dos
pontos da prévia calculada que ficam a menos de 0,5 cm da malha.

## Exemplo: o Pou

![Geração completa do Pou no Ponto a Ponto, das fotos à receita com nota 100%](docs/pou-geracao.gif)

Geração completa do Pou ([vídeo em MP4, 1 min 46 s](docs/pou-geracao.mp4)): 5 fotos e 8 cm de altura viram uma receita com
nota receita × malha de 100% em cerca de 7 minutos (a espera aparece acelerada 16×). O vídeo mostra o progresso de
cada etapa, a receita, as vistas Malha das fotos, Sobrepor e Lado a lado, e o PDF.

## Usar

```bash
npm run servidor     # interface em http://localhost:3000
npm test             # testes (node:test); a IA é sempre simulada
npm run typecheck
```

Na interface:
1. Envie de 1 a 5 fotos do mesmo boneco (frente, costas e os dois lados), a altura do amigurumi pronto e um nome.
2. Escolha a IA desta geração: **Gemini** (padrão, na nuvem) ou **local** (Ollama, nada sai do computador).
   Uma geração nunca mistura as duas.
3. "Gerar pela malha 3D" mostra o progresso de cada etapa, com o tempo. Leva alguns minutos (a malha usa a GPU).
4. A receita abre com a nota receita × malha, a tabela de peças (clicar destaca no 3D), as fotos e a prévia 3D.
   Os botões **Receita / Malha das fotos / Sobrepor / Lado a lado** mostram a malha medida junto da receita.
5. **Baixar PDF** abre a impressão (escolha "Salvar como PDF"): fotos, quatro vistas do 3D, cada peça destacada
   ao lado da sua receita e a montagem. Também há "Copiar markdown" e "Baixar .md".

A seção **Exemplos** mostra o ursinho da logo, descrito à mão (`exemplos/ursinho.partes.json`, sem fotos nem malha):
a receita é calculada na hora, só pelo gerador e pelo validador, sem IA e sem cota.

Os resultados ficam salvos e abrem sem chamar a IA. **Excluir** apaga tudo de um boneco (fotos, leitura, malha e
receita), para gerar de novo com o mesmo nome.

Pela linha de comando: `npm run boneco <nome> [--altura 15] [--ia gemini|local] [--refazer] [--sem-ia]`
(fotos em `fotos/<nome>-1.jpg` … `-5.jpg`; etapas prontas são puladas).

## IA: onde entra e qual

| Etapa | Quem faz |
|---|---|
| Ler as fotos: peças, quantas, cores, detalhes (olhos, bordados), altura | IA (visão) |
| Marcar onde está cada peça em cada foto (contornos 0–1000, sem medidas) | IA; o SAM recorta a peça usando o contorno só como pista |
| Recorte do boneco, malha 3D, peças na malha, carreiras, receita, validação, prévia, conferência | código (local) |
| Texto da montagem | IA reescreve; o código recusa se mudar algum número |

São 3 chamadas de IA por boneco. Toda chamada passa pela interface `ModeloIA` (`src/ia/cliente.ts`).

A chave fica só no backend, no `.env` da raiz (fora do git; modelo em `.env.example`):

| Variável | Para quê |
|---|---|
| `GEMINI_API_KEY` | Chave do Gemini (provedor padrão) |
| `AMIGURUMI_PROVEDOR` | `gemini` (padrão), `ollama` (local) ou `claude` |
| `GEMINI_MODELO` | Modelo preferido (padrão `gemini-4-hydrogen`) |
| `GEMINI_PAGO=1` | Chave com faturamento: usa só o `GEMINI_MODELO`, sem limite diário nem troca de modelo |
| `OLLAMA_URL`, `OLLAMA_MODELO` | Servidor e modelo local (padrão `http://127.0.0.1:11434`, `qwen2.5vl:7b`) |
| `ANTHROPIC_API_KEY` | Para `AMIGURUMI_PROVEDOR=claude` (Claude Opus 5.5; API paga) |
| `PORT` | Porta do servidor (padrão 3000) |

Na camada gratuita do Gemini o limite é de 20 pedidos por dia por modelo; o cliente troca sozinho para o próximo
modelo da fila quando a cota acaba (uso em `resultados/.cota-gemini.json`). Na camada gratuita o Google pode usar o
conteúdo enviado; não envie fotos pessoais. O modelo local libera a placa de vídeo depois de cada pedido, para a
malha 3D poder usá-la.

## O que roda neste computador

Só a leitura das fotos e o texto da montagem podem sair do computador (e só com o Gemini). Todo o resto roda
localmente:

| Parte | Onde roda | Ferramenta |
|---|---|---|
| Malha 3D das fotos | placa de vídeo (CUDA, ~6 GB; testado numa RTX 3060 Ti de 8 GB), alguns minutos por boneco | Hunyuan3D-2mv turbo |
| Recorte do boneco e das peças | processador | rembg (isnet-general-use) e SAM (vit_b, ONNX) |
| Peças na malha, carreiras, conferência | processador | trimesh, potpourri3d (distância pela superfície), numpy |
| Gerador, validador, receita, prévia, servidor | processador | Node (TypeScript) |
| IA, se escolhida a local | placa de vídeo, ~2 min por pedido | Ollama com `qwen2.5vl:7b` (libera a placa depois de cada pedido) |

### Instalar a parte local

O que fica **fora do git** e precisa existir na pasta do projeto:

| Caminho | O que é | Como recriar |
|---|---|---|
| `.venv-3d/` | Python 3.11 com PyTorch (CUDA 12.4) e as bibliotecas da malha | `bash scripts/instalar-local.sh` |
| `ferramentas/Hunyuan3D-2/` | código do Hunyuan3D-2 | o mesmo script (git clone) |
| `ferramentas/modelos/` | pesos do Hunyuan3D-2mv turbo e do VAE (~5 GB) | o mesmo script (Hugging Face) |
| `.env` | chave do Gemini e escolhas de provedor | copiar `.env.example` e preencher |
| `fotos/`, `resultados/` | fotos enviadas, malhas, leituras e receitas salvas | gerados pelo uso; faça cópia se forem importantes |

```bash
npm install
python -m pip install --user uv        # se ainda não tiver o uv
bash scripts/instalar-local.sh         # ~8 GB de download; pode rodar de novo, reaproveita o que já existe
```

Os modelos do recorte e do SAM o rembg baixa sozinho no primeiro uso (em `~/.u2net`).

**IA local (opcional):** instale o Ollama (`winget install Ollama.Ollama`), baixe o modelo de visão
(`ollama pull qwen2.5vl:7b`, ~6 GB) e escolha "Local" na interface (ou `AMIGURUMI_PROVEDOR=ollama` no `.env`).
Nada sai do computador, sem chave e sem cota; em troca, cada pedido leva ~2 minutos e a leitura é menos precisa
que a do Gemini (no teste, o corpo de um boneco em forma de gota foi lido como esfera).

## Como as carreiras são medidas

1. **Malha** (`malha/gerar.py`): Hunyuan3D-2mv a partir das fotos recortadas, gerada nas duas escolhas de qual
   lado é qual; fica a que casa melhor com as fotos (`malha/avaliar.py`, silhueta × recorte).
2. **Peças** (`src/zero/rotulos.ts`, `malha/pecas.py`): as peças marcadas nas fotos são projetadas na malha (voto por
   visibilidade, suavização, limpeza pela geometria); peças repetidas viram cópias.
3. **Carreiras** (`malha/carreiras.py`): por peça, linhas de mesma distância pela superfície a partir do anel mágico,
   uma a cada 0,35 cm; o comprimento de cada linha × 3 = pontos. O corpo também é medido por cortes horizontais,
   e fica o método que casa melhor com a malha. Peças chatas vão com contorno medido; apliques, como disco.
4. **Receita** (`src/zero/projeto.ts`): as contagens medidas passam pelo gerador, que distribui aumentos e
   diminuições, e pelo validador. A prévia 3D sai da própria receita, na posição medida de cada peça.
5. **Conferência** (`malha/conferir.py`): prévia da receita × malha, em cm, nos dois sentidos e por peça.

## Formato da receita (JSON próprio)

Cada carreira guarda **operações estruturadas**; o texto é gerado a partir delas:

```json
{ "n": 3, "ops": [{ "op": "rep", "seq": [{ "op": "pb", "n": 1 }, { "op": "aum", "n": 1 }], "vezes": 6 }],
  "total": 18, "instrucao": "(1 pb, 1 aum) x6" }
```

Operações: `anel`, `correntes` (base do oval), `pb`, `aum`, `dim`, `varios` (n pb no mesmo ponto), `rep`.
Tensão padrão: 3 pontos/cm, 0,35 cm por carreira.

## Validador

1. **Consistência:** cada carreira consome exatamente o total da anterior; o total declarado é o que as ops
   produzem; numeração; anel e correntes só no início.
2. **Tamanho:** circunferência máxima e número de carreiras dentro da tolerância do pedido; peça fechada termina
   com no máximo 12 pontos.
3. Toda receita do gerador passa no validador (teste de varredura).

## Estrutura

| Onde | O que faz |
|---|---|
| `src/zero/completo.ts` | Um boneco de ponta a ponta: visão → recorte → segmentação → SAM → malha e receita → montagem |
| `src/zero/executar.ts` | Malha, peças, carreiras, receita e conferência para bonecos que já têm a leitura |
| `src/zero/projeto.ts` | Monta o projeto (receitas, montagem, prévia) a partir das carreiras medidas |
| `src/zero/colar.ts` | Encosta na superfície o que é plano (apliques, olhos) e as peças presas |
| `src/zero/tarefas.ts` | Geração disparada pela interface, num processo separado, uma por vez |
| `src/zero/salvos.ts` | Nota receita × malha, IA usada e exclusão de um boneco |
| `malha/*.py` | Malha 3D, avaliação, peças, carreiras e conferência (Python, `.venv-3d`) |
| `src/piloto/*.ts` | Segmentação pela IA, recortes e medidas nas fotos (usados para marcar as peças) |
| `src/ia/` | Provedores (`cliente.ts`, `gemini.ts`, `ollama.ts`), cota, visão e segmentação |
| `src/gerador.ts`, `src/distribuir.ts` | Gerador de carreiras (contagens → aumentos e diminuições distribuídos) |
| `src/consistencia.ts`, `src/tamanho.ts`, `src/validador.ts` | Validador |
| `src/montagem.ts`, `src/texto.ts` | Montagem e receita em markdown |
| `src/previa.ts` | Prévia 3D calculada das carreiras |
| `src/servidor.ts` | Backend (`node:http`): status, geração, progresso, salvos, exclusão, exemplos, malha, fotos |
| `exemplos/` | O ursinho da logo descrito à mão (sem fotos), mostrado na interface |
| `test/dados/` | Urso usado só nos testes |
| `web/` | Interface (three.js): fotos, progresso, receita, prévia 3D com a malha, PDF |

## Licenças e limites

- A malha usa o Hunyuan3D-2mv (licença Tencent Hunyuan Community), que não vale na União Europeia, no Reino Unido
  e na Coreia do Sul. Pesos e ferramentas ficam fora do git (`ferramentas/`).
- A prévia 3D é uma conferência da receita, não um modelo fiel do boneco: ela mostra o que as carreiras produzem.
- CrochetPARADE foi avaliado e descartado como formato (só navegador, sem CLI, GPLv3).
