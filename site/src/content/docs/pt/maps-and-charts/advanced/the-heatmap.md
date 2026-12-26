---
title: O mapa de calor
description: Como os seus trajetos viram calor, o que esconde uma atividade dele e quanto custa mantê-lo.
sidebar:
  order: 1
translatedFrom: c25a1f3341f6f4b2b6bfa9adbbb54398188d0e02
claims:
  - says: The heatmap is drawn on the phone from stored GPS tracks, by a background pass that starts whenever a track is stored, changed or removed.
    proof: src/features/maps/lib/heatmapTiles.ts
  - says: A tile's heat is one of five steps, and the step edges on the normalised intensity are 0.15, 0.35, 0.6 and 0.85, with a value on an edge in the step below it.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#STEP_EDGES
  - says: Deeper zooms lay fewer passes over a pixel, so they reach full heat sooner.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#exposure_for_zoom
  - says: The tile set is drawn once and each base map gets it in its own colours, light, dark or satellite, and the satellite base also gets a one-pixel halo around heat.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#HeatmapBase
  - says: The pass draws every zoom the whole library needs up to a limit, and deeper tiles are drawn when the map asks for one.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#HeatmapConfig
  - says: A hidden activity is left out of the pass, and stays in every list, statistic and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/mod.rs#heatmap_hidden
  - says: The Settings list of hidden activities shows each one with a Show action.
    proof: src/features/settings/components/HeatmapHiddenList.tsx#HeatmapHiddenList
  - says: An activity's overflow menu hides it from the heatmap or shows it again.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: Turning the heatmap off stops the work in progress and deletes the tiles, and turning it on starts it again; the switch shows what the tiles use.
    proof: src/features/settings/components/HeatmapRow.tsx#HeatmapRow
  - says: A tap on the heatmap lists the activities, routes and sections that pass under that point.
    proof: src/features/maps/lib/underPointSheet.ts
---

O mapa de calor é toda atividade que você guardou, sobreposta num só mapa, mais brilhante onde você passou mais vezes. Ele é desenhado no celular a partir dos seus próprios trajetos e não vai a lugar nenhum.

{{diagram activity-on-heatmap}}

## Como o calor é desenhado

Uma passada em segundo plano desenha o mapa de calor como tiles de mapa. Ela começa sozinha sempre que um trajeto é guardado, alterado ou removido, então você nunca precisa pedir. Cada linha que você percorreu é colocada nos tiles, e onde as linhas se sobrepõem o calor se soma.

O calor de um pixel é então classificado em um de cinco degraus, do menor ao maior número de passagens. Os degraus são cortados em 0,15, 0,35, 0,6 e 0,85 do calor máximo, e um valor que cai exatamente num corte pertence ao degrau de baixo. Quantas passagens são necessárias para chegar ao calor máximo depende do zoom: de perto, menos linhas caem num pixel, então ele satura mais cedo.

Os tiles são desenhados uma vez. Cada mapa base recebe os tiles nas suas próprias cores, então o mapa de calor se lê no mapa claro, no escuro e sobre a imagem de satélite, e sobre o satélite o calor ganha também um halo de um pixel. A passada desenha os zooms que a biblioteca inteira precisa. Os tiles mais profundos são a maior parte da árvore, então são desenhados quando o mapa pede um, em vez de todos de antemão.

## Esconder uma atividade

Uma atividade que você não quer no mapa de calor, como o trajeto saindo da porta de casa, pode ser escondida. O menu de opções da atividade tem **{{label activityDetail.hideFromHeatmap}}** e **{{label activityDetail.showOnHeatmap}}**. Esconder deixa a atividade no seu feed, nas suas estatísticas e nas suas seções. Só o mapa de calor a deixa de fora, e a próxima passada redesenha os tiles sem ela.

Toda atividade escondida aparece em **{{label settings.heatmapHiddenTitle}}**, nas configurações de Mapas, com **{{label settings.heatmapHiddenShow}}** ao lado, então dá para desfazer uma escolha sem abrir a atividade.

## A chave e o custo

A linha **{{label settings.heatmapGeneration}}**, nas configurações de Mapas, liga ou desliga o mapa de calor. Enquanto ele está ligado, a linha diz quanto armazenamento os tiles usam. Desligar interrompe qualquer desenho em andamento e apaga os tiles para liberar o espaço. Ligar começa a passada de novo.

{{walk settings-maps}}

## Lendo no mapa

O menu de camadas do mapa, **{{label maps.layerHeatmap}}**, mostra ou esconde o mapa de calor. Tocar num ponto do mapa de calor abre uma folha com as atividades, rotas e seções que passam por ali.
