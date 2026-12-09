---
nome: membro-tubo
descricao: Braço, perna, pescoço comprido ou tentáculo, com mão ou pé de outra cor na ponta.
palavras: braco, bracos, perna, pernas, mao, maos, pata, patas, tentaculo, membro, manga, tubo, luva, bota
---
Comece pela ponta (mão ou pé), que é um pouco mais larga: anel de 6, aumente até a largura da mão, faça 1 ou 2
carreiras retas e diminua um pouco para o pulso. Troque de cor para a manga ou a perna na carreira em que a cor
muda (marque "cor" nessa carreira) e siga reto até o comprimento. Termine aberta. Braços costurados nas laterais
costumam ficar bons com pouco enchimento só na mão.
```json
[{"n":1,"ops":[{"op":"anel","pontos":6}],"total":6,"cor":"bege"},{"n":2,"ops":[{"op":"aum","n":6}],"total":12},{"n":3,"ops":[{"op":"pb","n":12}],"total":12},{"n":4,"ops":[{"op":"rep","seq":[{"op":"pb","n":4},{"op":"dim","n":1}],"vezes":2}],"total":10},{"n":5,"ops":[{"op":"pb","n":10}],"total":10,"cor":"azul"},{"n":6,"ops":[{"op":"pb","n":10}],"total":10},{"n":7,"ops":[{"op":"pb","n":10}],"total":10}]
```
