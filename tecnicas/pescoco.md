---
nome: pescoco
descricao: Cabeça e corpo numa peça só, com estreitamento no pescoço ou na cintura.
palavras: pescoco, cintura, estreitamento, estreita, gargalo, uma peca so, cabeca e corpo, boneco de neve
---
Para cabeça e corpo numa peça contínua, faça a primeira parte, diminua 6 pontos por carreira até a largura do
pescoço, faça 1 carreira reta e volte a aumentar 6 por carreira para a segunda parte. Encha a primeira parte antes
de passar do pescoço: depois a abertura fica estreita. Quanto mais carreiras retas no pescoço, mais longo ele fica.
```json
[{"n":1,"ops":[{"op":"anel","pontos":6}],"total":6},{"n":2,"ops":[{"op":"aum","n":6}],"total":12},{"n":3,"ops":[{"op":"rep","seq":[{"op":"pb","n":1},{"op":"aum","n":1}],"vezes":6}],"total":18},{"n":4,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"aum","n":1}],"vezes":6}],"total":24},{"n":5,"ops":[{"op":"pb","n":24}],"total":24},{"n":6,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"dim","n":1}],"vezes":6}],"total":18},{"n":7,"ops":[{"op":"pb","n":18}],"total":18},{"n":8,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"aum","n":1}],"vezes":6}],"total":24}]
```
