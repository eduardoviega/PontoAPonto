---
nome: bico-pontudo
descricao: Bico, chifre, ponta de chapéu ou espinho que afina até uma ponta.
palavras: bico, chifre, chifres, ponta, pontudo, pontuda, espinho, garra, dente, cone, afina, fino
---
Quanto menos pontos você aumenta por carreira, mais fina e comprida fica a ponta:
- 2 aumentos por carreira (anel de 4): ponta fina e alongada (chifre, espinho);
- 3 aumentos por carreira (anel de 6): cone médio (bico de pássaro, chapéu de bruxa);
- 6 aumentos por carreira: cone baixo e largo (bico de pato visto de lado).
Espalhe os aumentos em posições diferentes a cada carreira para o cone não torcer. Termine aberta e encha pouco,
só para a ponta ficar firme.
```json
[{"n":1,"ops":[{"op":"anel","pontos":4}],"total":4},{"n":2,"ops":[{"op":"rep","seq":[{"op":"pb","n":1},{"op":"aum","n":1}],"vezes":2}],"total":6},{"n":3,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"aum","n":1}],"vezes":2}],"total":8},{"n":4,"ops":[{"op":"rep","seq":[{"op":"pb","n":3},{"op":"aum","n":1}],"vezes":2}],"total":10},{"n":5,"ops":[{"op":"rep","seq":[{"op":"pb","n":4},{"op":"aum","n":1}],"vezes":2}],"total":12}]
```
