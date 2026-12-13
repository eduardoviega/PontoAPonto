# Ponto a Ponto: fotos → receita de amigurumi

Nome do projeto: **Ponto a Ponto**. Subtítulo: _a IA interpreta a foto, o código confere cada carreira._

Trabalho final da disciplina "IA no desenvolvimento profissional". **Entrega e apresentação: 16/12/2026.**
Responda e escreva comentários, mensagens de erro e textos da receita em **português**.

## Ideia
Ferramenta que recebe de 1 a 5 fotos de um boneco e gera a receita de amigurumi (crochê) carreira por carreira,
com materiais, montagem, prévia 3D e PDF. Princípio: **a IA interpreta e dá nome; o código mede, calcula e confere.**

## Arquitetura (malha 3D; a versão entregue, na `main` desde 13/12/2026)
A forma vem de uma malha 3D gerada das fotos e as carreiras são medidas sobre ela. A IA faz 3 chamadas por boneco.
1. **Visão (IA)** → partes, quantidade, cores, detalhes e altura (`src/ia/visao.ts`, `SCHEMA_ANALISE`).
2. **Recorte** do boneco em cada foto (rembg, local) e **segmentação (IA)**: contornos 0–1000 de cada peça, sem
   medidas (`src/piloto/segmentacao.ts`); o SAM recorta cada peça usando o contorno só como pista.
3. **Malha 3D** local (`malha/gerar.py`, Hunyuan3D-2mv), nas duas escolhas de lado; fica a que casa com as fotos.
4. **Peças na malha** (`src/zero/rotulos.ts` + `malha/pecas.py`) e **carreiras medidas** (`malha/carreiras.py`).
5. **Receita** (`src/zero/projeto.ts`): contagens medidas → gerador → validador; prévia 3D na posição medida.
6. **Montagem (IA)** reescreve as instruções sem mudar números (`src/montagem.ts`).
7. **Conferência receita × malha** (`malha/conferir.py`): % dos pontos da prévia a < 0,5 cm da malha.
Ponta a ponta: `npm run boneco <nome>` (`src/zero/completo.ts`) ou o botão "Gerar pela malha 3D" na interface.
A abordagem "só prompt" entra apenas como comparação na apresentação. Do fluxo antigo (Junção B: IA dá as medidas,
tela de ajuste, partes livres escritas pela IA) ficaram o gerador, o validador, a montagem e as partes livres, que a
malha ainda usa; as rotas, a revisão visual, o ajuste às fotos, o comparativo e a CLI foram removidos em 13/12/2026.
O exemplo feito à mão (`exemplos/ursinho`, o ursinho da logo sentado: corpo oval, cabeça em perfil, orelhas achatadas, olhos e bordados)
aparece na interface, calculado na hora sem IA (`GET /api/exemplos`); o urso dos testes fica em `test/dados/`.

## Decisões técnicas
- TypeScript em tudo, Node ≥ 22.6 rodando `.ts` direto (`--experimental-strip-types`). Só sintaxe apagável
  (sem `enum`, `namespace`, parameter properties). Imports relativos com extensão `.ts`.
- Testes com `node:test` + `node:assert/strict`. Rode `npm test` e `npm run typecheck` após mudanças.
- Formato da receita: JSON próprio. Carreira = `{ n, ops, total, alca?, obs?, instrucao }`; ops:
  `anel`, `correntes` (base do oval, 2n−3 bases), `pb`, `aum`, `dim`, `varios`, `rep`. `instrucao` é gerada a partir de `ops`.
- CrochetPARADE descartado como formato principal (só navegador, sem CLI, GPLv3); no máximo exportação opcional.
- Tensão padrão: 3 pontos/cm, 0,35 cm/carreira.
- Chave da API fica no backend, nunca no front. Ela vai no `.env` da raiz (lido por `src/ambiente.ts`, fora do git;
  modelo em `.env.example`), não em variável de ambiente do Windows.
- Backend: `node:http` puro (`src/servidor.ts`).
- Provedor de IA: **Google Gemini** (`@google/genai`, `gemini-4-hydrogen`, camada gratuita; escolhido por responder em ~3 s contra 60–80 s do `gemini-3.8-flash`), decidido em 08/12/2026
  porque o plano da conta é o Pro, que não inclui crédito de API do Claude. O Claude (`claude-opus-5-5`) continua
  disponível com `AMIGURUMI_PROVEDOR=claude` + `ANTHROPIC_API_KEY`. O Gemini não aceita `const` no schema
  (`schemaParaAPI` converte para `enum`).
- Toda chamada de IA passa pela interface `ModeloIA` (`src/ia/cliente.ts`); testes usam `test/ia-falsa.ts`, nunca a API.
- Sem chave, o sistema roda no modo "só primitivas" (fallback nas partes livres).
- Visão aceita 1 a 5 fotos do mesmo boneco num pedido só. A IA responde num formato só com inteiros
  (`dimensoesMm`, `confiancaPct`, as quatro medidas sempre presentes com 0 = não usa) e o código converte para cm:
  com decimais o Gemini degenerava (5.4e-100, milhares de zeros) e com campos opcionais esquecia a altura do oval.
- Melhorias de 09/12/2026 (ligadas às aulas): temperatura por etapa (`TEMPERATURA` em `src/ia/cliente.ts`; visão 0,2,
  partes livres 0,7, montagem 0,3; `GEMINI_TEMPERATURA=padrao` desliga); conferência tipada com Gemini Decisions
  (`src/ia/conferencia.ts`, `gemini-decision-1`, só responde na API `v1beta`; falha não interrompe a visão);
  posição em números (`alturaRel` 0–1, `anguloGraus` 0 = frente, 90 = direita de quem olha); `achatada` e `detalhes`
  (olho de segurança, bordado, feltro, botão); cor por carreira (`faixas` → `Carreira.cor`, metros por cor);
  base de técnicas em `tecnicas/*.md` (RAG por palavras, máx. 2 por parte livre). Análises antigas não têm esses campos.
- Diagnóstico por etapa (`src/diagnostico.ts`, 09/12/2026): classifica onde a fidelidade se perde (leitura,
  representação, cálculo, posição). Detalhes têm forma/largura/rotação/camadas e peças presas têm `direcao`
  (melhoria 1 do diagnóstico); análises antigas são completadas por dedução em `src/detalhes.ts`.
- Melhorias 2 e 3 do diagnóstico (09/12/2026): revisão visual (`src/ia/revisao.ts`: fotos + vistas do 3D → correções
  de campo validadas, aplicadas só se a pessoa marcar); o código acerta as contas das partes livres (`src/contas.ts`)
  antes de validar; a conferência pergunta a quantidade; esfera com meia carreira a menos (anel e fecho).
- Forma "perfil" (09/12/2026): silhueta medida (`dimensoesCm.perfil`, diâmetros de baixo para cima) para corpos que
  as 4 formas não descrevem (ovo, gota, pera, sino); gerador sem IA (`gerarPerfil`) que confere a própria altura.
  Peça achatada: medidas da peça achatada como na foto (oval inclusive); achatada rasa demais vira aplique aberto.
  Diagnóstico separa "limite da tensão" (diferença menor que 2 carreiras ou o anel) de erro de cálculo.
- IA local e escolha na interface (13/12/2026): a interface desta versão tem só "Gerar pela malha 3D", com um seletor
  de IA por geração: Gemini (padrão, `AMIGURUMI_PROVEDOR`) ou local pelo Ollama (`qwen2.5vl:7b`, `src/ia/ollama.ts`,
  libera a placa depois de cada pedido para o Hunyuan3D). Uma geração nunca mistura provedores. `GEMINI_PAGO=1` (chave
  com faturamento) usa só o `GEMINI_MODELO`, sem limite diário e sem cair para modelos mais fracos. No teste real o
  modelo local leu o Pou mal (corpo como esfera de 4 cm) e levou ~2 min por pedido.
- Interface (13/12/2026): só o fluxo da malha. Receita com nota receita × malha (geral e por peça), tabela de peças
  que destaca no 3D, modos Receita / Malha das fotos / Sobrepor / Lado a lado (`/malhas/<boneco>.pecas.glb`, sem
  normais no arquivo: a interface calcula), PDF por quadro invisível (`print()`), excluir boneco
  (`DELETE /api/salvos/<nome>`, `src/zero/salvos.ts`), progresso com tempo, IA usada (`resultados/malhas/<boneco>.ia.json`).
  Visual de caderno de receitas: grafite quente, lilás do ícone só em ação/seleção, Fraunces + IBM Plex; ícone em `web/img/`.
- Parte local (13/12/2026): `.venv-3d/`, `ferramentas/Hunyuan3D-2/`, `ferramentas/modelos/` (pesos), `.env`, `fotos/` e
  `resultados/` ficam fora do git. Recriar com `bash scripts/instalar-local.sh` (versões fixas: transformers 4.49.0,
  diffusers 0.32.2, huggingface-hub 0.29.3, accelerate 1.4.0; PyTorch cu124; download sem Xet). Em 13/12 a worktree
  `amigurumi-zero` foi removida pelo GitHub Desktop e levou junto tudo isso (a pasta não passou pela lixeira):
  **antes de remover uma pasta do projeto, copie `.env`, `fotos/` e `resultados/`**. Backup em
  `../amigurumi-zero-salvos-2026-12-13/` (resultados de 13/12 cedo e os do piloto em `da-silhueta/`).
- Fotos: a interface reduz no navegador; o lote reduz com `sharp` (1600 px, JPEG).
- Cota do Gemini gratuito: 20 pedidos/dia POR MODELO. Reserva automática entre 6 modelos (`MODELOS_GEMINI_RESERVA`,
  decidido em 08/12/2026), uso em `resultados/.cota-gemini.json`; o lote é retomável.
  Evite gastar cota em testes manuais: os testes automáticos usam IA falsa.

## Histórico: piloto "medir a foto" (branch `piloto-silhueta`, 10/12/2026)
Worktree separada (`../amigurumi-silhueta`), só com Pou, Red e Patrick. Fluxo novo:
1. Recorte exato do boneco em cada foto, sem IA de nuvem: `npm run recortar <bonecos>` (rembg num `.venv` local,
   modelo isnet-general-use) → `resultados/piloto/mascaras/`.
2. A IA só **contorna** partes e detalhes em cada foto (`src/piloto/segmentacao.ts`, 0–1000, sem medidas;
   `npm run segmentar <boneco>`, 1 chamada). O SAM (Segment Anything, ONNX local via rembg) recorta cada peça
   usando o contorno da IA só como pista: caixa + ponto no meio + pontos negativos (`npm run sam <bonecos>` →
   `resultados/piloto/sam/`); vale se for plausível (≥ 75% e ≤ 4× o contorno). Cada pixel do recorte vai para a
   menor máscara que o contém; o resto herda do vizinho (`src/piloto/particao.ts`). A largura do corpo inclui as peças
   por cima dele (bico, barriga), não as que ficam ao lado (braço), mesmo com o contorno do corpo desenhado por cima.
3. O código mede (`src/piloto/medir.ts`): escala pela altura; corpo pela frente + profundidade do lado (base plana,
   topo fechado); demais peças ao longo da direção em que saem do corpo, na foto de lado quando se projetam;
   inclinação contínua (`posicao.elevacaoGraus`); bola → esfera; peça achatada com contorno real (`Parte.recorte`,
   placa no 3D) e pontas (receita: pontas separadas que se juntam); detalhes medidos no contorno deles.
4. O código confere e ajusta (`src/piloto/ajuste.ts`): mapas de peças da foto e do 3D (com profundidade); nota =
   ½ silhueta + ½ média por peça; busca por coordenadas (largura por regiões suaves — base, baixo, meio, cima,
   topo —, comprimento, altura, ângulo, direção, inclinação) com penalidade de degraus; mudança que crie cintura que
   a medida não tinha é recusada (`ondulacao`). Peça plana fica de frente para a foto em que aparece maior (giro
   medido, não buscado). O 3D avaliado sai da receita.
5. Interface: bloco "Semelhança com as fotos" (nota por peça, atualiza a cada mudança na tela de ajuste) e botão
   "Ajustar às fotos" (`/api/semelhanca`, `/api/ajustar-fotos`, sem IA). `npm run piloto <bonecos>` grava
   `resultados/piloto/piloto.md` e os projetos `<boneco>-medido`.
Prévia: enchimento sobe no mínimo 15% por carreira e o fechamento fica plano (sem ponta no topo).
Reserva do Gemini: modelo com 503 passa para o próximo.

## Histórico: alternativa E "do zero", malha 3D (branch `do-zero`, 10–13/12/2026; virou a versão principal)
O piloto chegou no teto de "adivinhar o 3D pelo contorno 2D". Aqui a forma vem de uma malha 3D gerada das fotos e
as carreiras são medidas sobre ela; a IA (Gemini) só dá nomes, cores, detalhes e montagem.
1. `malha/gerar.py` (Python, `.venv-3d`, torch + CUDA): Hunyuan3D-2mv **localmente** (RTX 3060 Ti, ~6 GB) com as
   fotos recortadas (frente, costas, lados). Pesos em `ferramentas/modelos/` (fora do git; ~5 GB + VAE). Licença
   Tencent Hunyuan Community: não vale na União Europeia, Reino Unido e Coreia do Sul.
2. `malha/avaliar.py`: silhueta da malha × máscaras das fotos (mesma nota do piloto); acha o giro e qual lado é qual.
3. `src/zero/rotulos.ts` + `malha/pecas.py`: as peças marcadas nas fotos (segmentação + SAM do piloto) são projetadas
   na malha (visibilidade por raio, voto ponderado, suavização); cópias repetidas viram instâncias.
4. `malha/carreiras.py`: por peça, distância pela superfície a partir do anel mágico (método do calor, potpourri3d);
   linha a cada 0,35 cm = carreira; comprimento × 3 = pontos. Corpo: anel no centro da base, furos tampados.
   Peça presa: anel na ponta solta, aberta na borda; borda pequena = peça fechada (bola); remendo raso = aplique.
5. `src/zero/projeto.ts`: `Parte.carreirasMedidas` (contagens) e `Parte.encaixes` (origem/eixo medidos) →
   `gerarDeContagens` (gerador) e prévia na posição medida; salvo como `<boneco>-malha` (aparece na interface).
6. `malha/conferir.py`: conferência 3D × 3D (prévia da receita × malha): distância média e % de pontos a < 0,5 cm.
Tudo junto: `npm run malha <boneco>` (`src/zero/executar.ts`; gera a malha nas duas escolhas de lado e fica a melhor).
Refinos (11/12/2026): carreira = perímetro do fio esticado (contorno convexo); suavização só em malha áspera (pelo,
degraus); tampa dos furos lisa (Δ²x = 0) e a peça fecha onde a volta passa mais pela tampa que pelo tecido; corpo
medido por linhas de distância e por cortes horizontais, e fica o que casa melhor com a malha (Pou: linhas; Red e
Patrick: cortes); corpo achatado começa com corrente (oval, mudanças só nas pontas); peça chata (pena, rabo, braço
triangular) vai achatada com contorno e giro medidos; aplique medido como disco sobre o corpo; a prévia põe cada
carreira no centro medido (espinha), com o raio da receita. Conferência 3D × 3D: Pou 99%, Red 64%, Patrick 70%.
Ajustes de 11/12 (Patrick 70% → 88%, Red 64% → 75%, Pou 99%): rótulos limpos pela geometria em `malha/pecas.py`
(face grossa da peça presa encostada no corpo volta ao corpo; ilhas pequenas de corpo passam à peça em volta; abaixo
da altura em que o corte horizontal vira um pedaço só, o corpo passa às pernas); membro aberto pela projeção (tampa
> 40% da peça) é medido por fatias na malha sem suavizar e prolongado até encostar no corpo da receita; corpo por
cortes mede só o tecido (sem as tampas); espinha suavizada; a interface desenha as peças pela espinha medida.
Boneco novo de ponta a ponta: `npm run boneco <nome> [--altura 15]` (`src/zero/completo.ts`; fotos em
`fotos/<nome>-1.jpg`…): visão (IA) → recorte (rembg) → segmentação (IA) → SAM → malha e receita → montagem (IA);
3 chamadas de IA, etapas prontas são puladas. Na interface: "Gerar pela malha 3D" (`POST /api/malha`, progresso em
`GET /api/malha/<nome>`; `src/zero/tarefas.ts`, uma tarefa por vez, processo separado). Python todo na `.venv-3d`.

## Comandos
```bash
npm test
npm run typecheck
npm run servidor              # interface em http://localhost:3000
npm run boneco <nome> [--altura 15] [--ia gemini|local] [--refazer] [--sem-ia]
npm run malha <bonecos>       # malha, peças, carreiras, receita e conferência (leitura já feita)
npm run testar-ia             # confere chave e modelo
bash scripts/instalar-local.sh  # .venv-3d, Hunyuan3D-2 e pesos (fora do git)
```
