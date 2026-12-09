---
nome: base-plana
descricao: Corpo ou peça que precisa ficar em pé, com fundo plano e quina marcada.
palavras: base, fundo, plano, plana, em pe, sentado, apoiar, corpo, cilindro, pote, chapeu
---
Faça um disco (anel de 6 e +6 por carreira) até o diâmetro do fundo. Na carreira seguinte, trabalhe só na alça de
trás ("alca": "tras") sem aumentar: a alça da frente que sobra vira uma quina, e a peça sobe reta a partir dali.
Encha bem a parte de baixo antes de fechar e, se quiser mais firmeza, coloque um disco de papelão ou plástico no
fundo antes do enchimento.
```json
[{"n":1,"ops":[{"op":"anel","pontos":6}],"total":6},{"n":2,"ops":[{"op":"aum","n":6}],"total":12},{"n":3,"ops":[{"op":"rep","seq":[{"op":"pb","n":1},{"op":"aum","n":1}],"vezes":6}],"total":18},{"n":4,"ops":[{"op":"rep","seq":[{"op":"pb","n":2},{"op":"aum","n":1}],"vezes":6}],"total":24},{"n":5,"ops":[{"op":"pb","n":24}],"total":24,"alca":"tras"},{"n":6,"ops":[{"op":"pb","n":24}],"total":24}]
```
