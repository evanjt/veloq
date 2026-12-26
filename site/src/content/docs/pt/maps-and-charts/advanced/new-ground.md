---
title: Terreno novo
description: O que o valor de terreno novo de uma atividade conta, por que são tiles e não distância, e quando ele muda.
sidebar:
  order: 6
translatedFrom: 1c8b38f485699629da8f6ab396140be3a2113abc
claims:
  - says: An activity's ground is the set of map tiles at one fixed zoom that its track touches, including the tiles a segment crosses.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: New ground is the share of those tiles that no earlier activity touched, with activities taken in the order they started.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Covered
  - says: An activity with a stored track that cannot be read, or holds no valid point, has no fraction and adds nothing to the ground later activities are compared against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Novelty
  - says: The figures are rewritten whole, since an activity's value depends on every activity before it, and removing an activity clears and recomputes them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: The activity's stats card shows the share, the tiles touched and the tiles not touched before, with the share rounded down to a whole number.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Uma atividade pode dizer quanto do terreno dela era novo: a parte do caminho por onde você passou que nenhuma atividade anterior tinha coberto.

{{diagram new-ground-measured}}

## Tiles, não ruas

O terreno não é medido em metros de rua nova. O mapa é cortado numa grade fixa de tiles no zoom {{fact maps.newGroundZoom}}, e o terreno de uma atividade é o conjunto de tiles que o trajeto toca, incluindo os tiles que a linha só atravessa. Terreno novo é a parte desses tiles que nenhuma atividade anterior tocou.

O app diz isso ao lado do valor: "{{label activity.explanations.newGround}}"

Como a grade é fixa, o ponto onde cai a divisa de um tile decide se duas ruas próximas dividem um tile. Duas ruas paralelas podem cair no mesmo tile, e aí a segunda não conta como nova. Uma rua só pode cruzar uma divisa e tocar dois. O valor mede cobertura contra a grade, e é isso mesmo que ele diz ser.

## A ordem importa

As atividades são tomadas na ordem em que começaram. A primeira é toda nova, e cada atividade seguinte é medida contra tudo o que veio antes. Então o valor de uma atividade depende de toda a sua biblioteca anterior, não só dela, e os valores são recalculados por inteiro sempre que a biblioteca muda.

Remover uma atividade apaga os valores e recomeça, já que o terreno que só aquela atividade cobria passa a ser novo para as seguintes.

## O que o cartão mostra

As estatísticas da atividade mostram **{{label activity.stats.newGround}}** como porcentagem, arredondada para baixo, com **{{label activity.stats.newGroundTiles}}** e **{{label activity.stats.newGroundNewTiles}}** logo abaixo.

{{walk activity-new-ground}}

Uma atividade sem trajeto guardado não tem valor. Uma cujo trajeto não pode ser lido, ou não tem nenhum ponto válido, também não tem, e não acrescenta nada ao terreno contra o qual as atividades seguintes são comparadas.
