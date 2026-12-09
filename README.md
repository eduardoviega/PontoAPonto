# Ponto a Ponto: foto → receita de amigurumi (Junção B)

_A IA interpreta a foto, o código confere cada carreira._

Recebe a foto de um boneco e gera a receita de amigurumi carreira por carreira, com montagem e prévia 3D.
Princípio: **a IA interpreta e cria; o código calcula e confere.**

```
foto ──IA (visão)──▶ partes (JSON) ──tela de ajuste──▶ partes conferidas
   primitivas ──gerador (cálculo)──────────────────────────┐
   livres ─────IA escreve ─▶ validador ─┬─ ok ─────────────┼─▶ montagem ─▶ receita + prévia 3D
                    ▲   erros (até 3x) ─┘                   │
                    └──────────────── senão: fallback ──────┘
```

## Rodar

Requer Node ≥ 22.6 (roda TypeScript direto, sem build).

```bash
npm install
npm run servidor     # interface em http://localhost:3000  (http://localhost:3000/?demo abre com o urso pronto)
npm test             # 73 testes (node:test), a IA é simulada
npm run typecheck
npm run exemplo      # receita do urso em markdown pela linha de comando
npm run comparativo  # só prompt × só primitivas × Junção B nos 3 exemplos → resultados/comparativo.md
npm run visao        # visão em lote nas fotos de fotos/ → resultados/visao/ (até 5 fotos por boneco)
npm run schema       # JSON Schema da análise de partes
```

### Chave da API (Google Gemini, camada gratuita)

A IA só roda no backend. O provedor padrão é o **Google Gemini** (`@google/genai`, modelo `gemini-4-hydrogen`),
porque tem camada gratuita; a API do Claude é cobrada à parte do plano Pro. Crie a chave em aistudio.google.com,
copie `.env.example` para `.env` e preencha `GEMINI_API_KEY`. O `.env` fica fora do git; variáveis definidas no
terminal têm prioridade sobre ele.

```powershell
Copy-Item .env.example .env   # depois abra o .env e cole a chave em GEMINI_API_KEY=
npm run testar-ia             # uma chamada minúscula para conferir chave, modelo, imagem e JSON
npm run servidor
```

Na camada gratuita o Google pode usar o conteúdo enviado para melhorar os produtos (não envie fotos pessoais).
O limite é de **20 pedidos por dia por modelo**, então o cliente usa uma **reserva automática**: quando a cota de um
modelo acaba, segue com o próximo da fila (6 modelos ≈ 120 pedidos por dia). O uso do dia fica em
`resultados/.cota-gemini.json`, os relatórios dizem qual modelo respondeu cada pedido, e no comparativo cada boneco
usa um modelo só nas três abordagens. Limite por minuto: espera e tenta de novo; limite diário: troca de modelo na hora.

| Variável (no `.env`) | Para quê |
|---|---|
| `GEMINI_API_KEY` | Chave do Gemini (provedor padrão) |
| `GEMINI_MODELO` | Modelo preferido, vai para o começo da fila (padrão `gemini-4-hydrogen`) |
| `GEMINI_MODELOS` | Fila inteira da reserva, separada por vírgulas |
| `GEMINI_MODELO_DECISAO` | Modelo da conferência tipada (Gemini Decisions; padrão `gemini-decision-1`, chamado na API `v1beta`) |
| `GEMINI_TEMPERATURA=padrao` | Desliga a temperatura por etapa (o Google avisa que temperatura baixa pode causar repetição nos modelos 3.x) |
| `ANTHROPIC_API_KEY` + `AMIGURUMI_PROVEDOR=claude` | Usa o Claude (Opus 5.5) em vez do Gemini; a API é paga |
| `PORT` | Porta do servidor (padrão 3000) |

Sem chave, tudo continua funcionando no modo **só primitivas**: a análise de foto fica desligada (use o exemplo
ou monte as partes à mão na tela de ajuste) e as partes livres usam a forma básica mais próxima.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `src/tipos.ts` | Tipos: `Parte` (primitiva/livre), `Op`, `Carreira`, `Receita`, tensão padrão |
| `src/schema-partes.ts` | JSON Schema da saída da visão + `validarAnalise` (ids, `presaEm`, ciclos, oval C ≥ L) |
| `src/ia/cliente.ts` | Interface `ModeloIA`, escolha do provedor e implementação com o Claude |
| `src/ia/gemini.ts` | Implementação com o Gemini (JSON Schema na resposta, novas tentativas em 429) e a reserva automática entre modelos |
| `src/ia/cota.ts` | Uso diário de cada modelo (zera no dia do Pacífico, como a cota do Google) |
| `src/testar-ia.ts` | `npm run testar-ia`: confere chave, modelo, imagem e JSON numa chamada minúscula |
| `src/ia/visao.ts` | **Etapa 1** – 1 a 5 fotos do mesmo boneco → partes e detalhes, com até 3 tentativas devolvendo os erros do validador. A IA responde só com inteiros (mm, %, graus), porque decimais degeneravam no Gemini. Temperatura 0,2 |
| `src/ia/conferencia.ts` | Segunda opinião tipada (Gemini Decisions): forma (escolha) e final aberto (sim/não) de cada parte, com probabilidade calibrada; marca discordâncias sem trocar nada |
| `src/tecnicas.ts`, `tecnicas/` | Base de técnicas (fichas com cabeçalho, como skills): as 2 mais parecidas com a parte livre vão no pedido à IA, com exemplo conferido |
| `src/cores.ts` | Faixas de cor → cor por carreira; metros de fio por cor |
| `src/gerador.ts`, `src/distribuir.ts` | **Etapa 3** – esfera, cilindro, cone, oval; `gerarFallback` |
| `src/ia/partes-livres.ts` | **Etapas 4–5** – IA escreve a parte livre (ops + total) + loop de correção + fallback |
| `src/consistencia.ts` | Validador de consistência (aritmética de cada carreira) |
| `src/tamanho.ts`, `src/medidas.ts` | Validador de forma/tamanho (circunferência, nº de carreiras, fechamento) |
| `src/validador.ts` | `validarReceita`: consistência e, se a conta fechar, tamanho |
| `src/montagem.ts` | **Etapa 6** – ordem de costura, abertura × destino, passos (IA só reescreve se mantiver os números) |
| `src/previa.ts` | **Etapa 7** – perfil 3D de cada peça calculado das carreiras, faixas de cor, detalhes; posição por altura % + ângulo (ou pelo texto do local) |
| `src/pipeline.ts` | Orquestra tudo a partir da análise ajustada |
| `src/texto.ts` | Receita → markdown em português |
| `src/servidor.ts` | Backend (`node:http`): `/api/status`, `/api/exemplo`, `/api/analisar`, `/api/receita` + arquivos de `web/` |
| `web/` | Interface: envio da foto, tela de ajuste, receita, validação e prévia 3D (three.js) |
| `src/comparativo.ts` | **Etapa 8** – comparativo das três abordagens |
| `src/lote-visao.ts` | Visão em lote: `nome-1.jpg … nome-5.jpg` (ou uma subpasta) = um boneco; reduz as fotos para 1600 px com `sharp` |
| `src/cli.ts` | Pipeline pela linha de comando |

## Formato da receita (JSON próprio)

Cada carreira guarda **operações estruturadas** e o texto é gerado a partir delas:

```json
{ "n": 3, "ops": [{ "op": "rep", "seq": [{ "op": "pb", "n": 1 }, { "op": "aum", "n": 1 }], "vezes": 6 }],
  "total": 18, "instrucao": "(1 pb, 1 aum) x6" }
```

Operações: `anel`, `correntes` (base do oval, 2n−3 bases), `pb`, `aum`, `dim`, `varios` (n pb no mesmo ponto), `rep`.
A IA escreve as partes livres **nesse mesmo formato** (sem `instrucao`, que o código gera), então o validador
confere a conta sem interpretar texto livre. Nas respostas da IA, `rep` não pode conter outro `rep`
(as saídas estruturadas não aceitam schema recursivo).

## Regras do gerador

- Tensão padrão: 3 pontos/cm, 0,35 cm/carreira.
- **Esfera:** M = π·D·3 arredondado para múltiplo de 6; +6/carreira até M; retas; −6/carreira até 6.
  D = 3,8 cm reproduz a bolinha clássica de 36 pontos (17 carreiras).
- **Cilindro:** fundo plano até M, 1ª parede pela alça de trás, round(altura / 0,35) paredes. Aberto por padrão.
- **Cone:** da ponta até round(π·D·3), crescimento linear ao longo da geratriz, no máx. +6/carreira.
- **Oval:** N = s + 3 correntes (s = (C − L)·3); pontas crescem como meias esferas; fechado diminui espelhado.

## Validador

1. **Consistência:** cada carreira consome exatamente o total da anterior; total declarado = o que as ops produzem;
   numeração; anel/correntes só no início.
2. **Tamanho** (só roda se a conta fechar): circunferência máxima e nº de carreiras dentro de 20% do pedido
   (35% para partes livres, comparadas com a forma mais próxima), com folga mínima de 6 pontos / 2 carreiras;
   peça fechada termina com ≤ 12 pontos. As mensagens dizem a faixa aceitável, porque voltam para a IA.
3. Toda receita do gerador passa no validador (teste de varredura com ~530 partes).

## Prévia 3D

O perfil de cada peça sai da própria receita: raio = pontos ÷ 3 ÷ 2π e cada carreira anda 0,35 cm pela superfície.
Nas peças fechadas o perfil é suavizado para imitar o enchimento. A posição de cada peça vem do texto de
`posicao.alturaRel` (0 = base, 1 = topo da peça de destino) e `posicao.anguloGraus` (0 = frente, 90 = à direita de
quem olha, 180 = costas); em par, a segunda peça é espelhada. Sem esses números, usa o texto de `posicao.local`
("topo", "laterais", "frente"…). Cada carreira pode ter `cor` (trocas de fio viram faixas na 3D) e os detalhes
(olho de segurança, bordado, feltro, botão) aparecem como meia esfera ou disco na superfície. Peças `achatada`
(orelha, asa) ficam finas. Continua sendo uma aproximação para conferir a receita, não um modelo fiel do boneco.

## Peças achatadas e detalhes

- `achatada: true`: a peça é crochetada como tubo, termina aberta, não leva enchimento e é costurada com as duas
  camadas juntas. O diâmetro informado é a largura achatada; o cálculo usa a circunferência 2·largura (d = 2L/π)
  e a costura pega metade dos pontos da borda.
- `detalhes`: o que não tem receita (olhos de segurança, bordado, feltro, botão). Entram nos materiais e na montagem
  (olhos de segurança antes de encher; o resto no fim). Cada detalhe tem `forma` (círculo, oval, arco, linha, V),
  `tamanhoCm` (medida maior), `larguraCm` (largura ou espessura do traço), `rotacaoGraus` (o par espelha) e até 3
  `camadas` por cima (brilho, pupila pintada). Análises antigas sem esses campos são completadas em `src/detalhes.ts`
  (formato pelo nome, "preto e branco" → fundo + camada), e o diagnóstico marca isso como dedução.
- `posicao.direcao`: para onde a ponta solta aponta (`baixo`, `cima`, `fora`, `frente`, `tras`); sem ela a peça sai
  perpendicular à superfície.

## Diagnóstico por etapa

`src/diagnostico.ts` segue cada parte e detalhe por visão (resposta bruta, `resultados/visao/<boneco>.bruta.json`) →
conversão → conferência → receita → 3D e classifica os alertas em **leitura** (a IA viu errado), **representação**
(o formato não tem como dizer), **cálculo** (a receita não bate com a medida) e **posição** (suposição do encaixe).
Na interface fica abaixo da prévia: clicar numa linha destaca o elemento no 3D; há vistas de frente, lado, costas e cima.

## Revisão visual e acerto de contas

- **Revisão visual** (`src/ia/revisao.ts`, `POST /api/revisar`): a interface fotografa o 3D de frente, de lado e de costas
  e manda junto com as fotos do boneco. A IA aponta as diferenças por elemento, cada uma com correções de campo
  (quantidade, forma, medidas, posição, direção; formato, cor e giro dos detalhes). O código converte, testa cada
  correção sozinha com o validador e só oferece as válidas; a pessoa marca o que aplicar. 1 chamada por revisão.
- **Acerto de contas** (`src/contas.ts`): antes de validar a receita de uma parte livre, o código refaz os totais a partir
  das instruções e acerta diferenças pequenas (até 20% da carreira) com pb soltos. Só erro de desenho volta para a IA.
- **Conferência da quantidade:** o modelo de decisão também responde quantas peças iguais existem.

## Forma "perfil"

Corpos que não são bola, tubo, cone ou oval (ovo em pé, gota, pera, sino) são lidos como **silhueta**: a altura e
de 5 a 8 diâmetros medidos de baixo para cima (`dimensoesCm.perfil`, 0 na ponta onde fecha). O gerador suaviza a
silhueta, percorre-a pela superfície e dá a cada carreira os pontos da volta naquele ponto; depois empilha as
carreiras e tira algumas se a peça passar da altura pedida. Na tela de ajuste a silhueta é um campo de texto
("4; 6; 6,4; 5,6; 4; 1,5; 0").

## Por que não CrochetPARADE

Avaliado em 03/12/2026: é uma aplicação **só de navegador** (JS + WebAssembly + Pyodide), sem CLI nem pacote npm,
licença **GPLv3**. Integrar custaria dias e amarraria a licença; o ganho (validação) já é coberto pelo validador próprio.
Fica como possível **exportação** opcional.
