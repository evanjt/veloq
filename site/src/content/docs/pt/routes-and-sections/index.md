---
title: Rotas e seções
description: Como o Veloq encontra as estradas que você pedala sempre, e o que ele faz com elas.
sidebar:
  order: 1
translatedFrom: bd6185168579224bc0bbe2577f8edaa4b7092c10
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

Você pedala nas mesmas estradas. O Veloq percebe.

Uma **rota** é um passeio inteiro que você fez mais de uma vez, como o circuito de domingo. Uma **seção** é um trecho de estrada dentro dos seus passeios que você vive cruzando, como a subida na saída da cidade. As rotas respondem "como foi essa atividade em comparação?". As seções respondem "como eu fui nessa subida, todas as vezes?".

As duas são calculadas no seu celular, a partir de trajetos que você já tem. Nada é enviado para lugar nenhum para encontrá-las.

## Comece aqui

- [Em cinco minutos](in-five-minutes/): o que você vai ver e onde tocar.
- [Lendo uma seção](reading-a-section/): os tempos, o recorde, a tendência.
- [Corrigindo uma seção](fixing-a-section/): renomear, cortar, juntar, desativar.
- [Quando uma seção ou rota muda](when-a-section-changes/): por que uma linha se move, se divide, se junta ou vai embora, e como ler isso.
- [Seguindo uma rota](following-a-route/): pedalar uma rota salva com o celular marcando o placar.

## O detalhe

Para quando você quiser o método e os números.

- [Como as seções são encontradas](advanced/how-sections-are-found/)
- [Como as rotas são reconhecidas](advanced/how-routes-are-matched/)
- [Quando um tempo é recorde](advanced/when-a-time-is-a-record/)
- [Ajuste fino](advanced/tuning/)
- [Constantes](advanced/constants/)
