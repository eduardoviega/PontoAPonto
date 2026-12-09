---
nome: troca-de-cor
descricao: Peça com duas ou mais cores em faixas (rosto e cabelo, barriga clara, listras).
palavras: cor, cores, duas cores, listra, listras, listrado, faixa, metade, parte inferior, parte superior, mancha
---
Na carreira em que a cor muda, marque "cor" com a cor nova; ela vale até a próxima troca. Para a troca não
deixar degrau, puxe a cor nova na última laçada do último ponto da carreira anterior e, se quiser, faça a primeira
carreira da cor nova em pbx no primeiro ponto. Prefira trocar em carreiras retas: num aumento ou diminuição a
linha da troca fica torta. Corte o fio antigo deixando 10 cm e amarre por dentro.
```json
[{"n":1,"ops":[{"op":"anel","pontos":6}],"total":6},{"n":2,"ops":[{"op":"aum","n":6}],"total":12},{"n":3,"ops":[{"op":"rep","seq":[{"op":"pb","n":1},{"op":"aum","n":1}],"vezes":6}],"total":18},{"n":4,"ops":[{"op":"pb","n":18}],"total":18},{"n":5,"ops":[{"op":"pb","n":18}],"total":18,"cor":"marrom"},{"n":6,"ops":[{"op":"pb","n":18}],"total":18}]
```
