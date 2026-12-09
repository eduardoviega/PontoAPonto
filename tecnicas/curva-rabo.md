---
nome: curva-rabo
descricao: Rabo, tromba, chifre curvo ou peça que dobra para um lado.
palavras: rabo, cauda, curvo, curva, curvado, curvada, dobra, tromba, gancho, enrolado, torto
---
Para curvar um tubo sem mudar o total de pontos, aumente numa metade da carreira e diminua o mesmo tanto na
outra metade: o lado com aumentos fica mais comprido e a peça dobra para o lado das diminuições. Repita essa
carreira de curva quantas vezes precisar (cada uma curva mais) e intercale carreiras retas para uma curva suave.
Encha à medida que fecha, porque a curva estreita a abertura.
```json
[{"n":1,"ops":[{"op":"anel","pontos":6}],"total":6},{"n":2,"ops":[{"op":"aum","n":6}],"total":12},{"n":3,"ops":[{"op":"pb","n":12}],"total":12},{"n":4,"ops":[{"op":"rep","seq":[{"op":"pb","n":1},{"op":"aum","n":1}],"vezes":3},{"op":"pb","n":6}],"total":15},{"n":5,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"aum","n":1}],"vezes":2},{"op":"pb","n":3},{"op":"rep","seq":[{"op":"pb","n":1},{"op":"dim","n":1}],"vezes":2}],"total":15},{"n":6,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"aum","n":1}],"vezes":2},{"op":"pb","n":3},{"op":"rep","seq":[{"op":"pb","n":1},{"op":"dim","n":1}],"vezes":2}],"total":15},{"n":7,"ops":[{"op":"pb","n":15}],"total":15}]
```
