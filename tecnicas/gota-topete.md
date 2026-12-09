---
nome: gota-topete
descricao: Peça em forma de gota, cabeça que afina num topete ou ponta arredondada no alto.
palavras: gota, topete, topo pontudo, afunila, afunilada, estreita, estreitando, cabeça pontuda, crista, lagrima, pera invertida
---
Comece pela PONTA: anel mágico de 6 e aumente devagar (3 por carreira, com carreiras retas entre os aumentos)
para formar a parte fina. Quando a peça chegar a uns 2/3 da largura, passe a aumentar 6 por carreira até a
largura máxima, faça as carreiras retas da parte mais larga e feche diminuindo 6 por carreira, o que deixa a
base arredondada. Encha bem a ponta primeiro, com pedaços pequenos de fibra.
Se a receita começar pela base, a lógica é a mesma ao contrário: diminua devagar no fim.
```json
[{"n":1,"ops":[{"op":"anel","pontos":6}],"total":6},{"n":2,"ops":[{"op":"rep","seq":[{"op":"pb","n":1},{"op":"aum","n":1}],"vezes":3}],"total":9},{"n":3,"ops":[{"op":"pb","n":9}],"total":9},{"n":4,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"aum","n":1}],"vezes":3}],"total":12},{"n":5,"ops":[{"op":"pb","n":12}],"total":12},{"n":6,"ops":[{"op":"rep","seq":[{"op":"pb","n":1},{"op":"aum","n":1}],"vezes":6}],"total":18},{"n":7,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"aum","n":1}],"vezes":6}],"total":24},{"n":8,"ops":[{"op":"pb","n":24}],"total":24},{"n":9,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"dim","n":1}],"vezes":6}],"total":18},{"n":10,"ops":[{"op":"rep","seq":[{"op":"pb","n":1},{"op":"dim","n":1}],"vezes":6}],"total":12},{"n":11,"ops":[{"op":"dim","n":6}],"total":6}]
```
