# Base de técnicas de amigurumi

Cada arquivo `.md` desta pasta é uma técnica, no formato de uma *skill* (aula 7): o cabeçalho tem `nome`,
`descricao` e `palavras` (palavras-chave). Para cada parte livre, `src/tecnicas.ts` compara a descrição da parte
com as palavras-chave e manda **só as técnicas que combinam** (no máximo 2) junto com o pedido à IA (aula 6, RAG).

O exemplo de cada técnica está no formato JSON do projeto e é conferido pelo validador nos testes
(`test/tecnicas.test.ts`): uma técnica com conta errada quebra o `npm test`.

Para acrescentar uma técnica, copie um arquivo, troque o cabeçalho, o texto e o exemplo, e rode `npm test`.
