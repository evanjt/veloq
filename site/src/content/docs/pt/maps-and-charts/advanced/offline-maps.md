---
title: Mapas offline
description: O que o celular guarda para o mapa continuar desenhando sem conexão, quanto ele pode guardar e o que faz quando falta um tile.
sidebar:
  order: 4
translatedFrom: a75667e8a9a4b91f948628acf2616242d38b4538
claims:
  - says: Every map tile goes through one tile store on the phone, which can size it, evict from it and pre-seed it.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/mod.rs
  - says: The store holds ordinary tiles as they are browsed and a pinned base fetched around where your activities are, and a full store drops the least recently read ordinary tiles first.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/store.rs#put_inner
  - says: The pinned base is the low zooms around the bounds of your own activities, fetched after a sync stores a track, and costs at most the ground budget.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#GROUND_BUDGET_BYTES
  - says: The switch that keeps the base is on until turned off, and with it off, or with 3D terrain off for every activity type, a sync fetches no ground or height tiles.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#allowed_passes
  - says: The two lowest zooms of the world are carried inside the app, outside the store, its limit and its eviction.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/bundled.rs
  - says: The tile limit has a short list of choices and an installed value off the list is moved to the nearest choice at or below it.
    proof: src/features/maps/lib/tileCacheBudget.ts#clampTileCacheBudgetMb
  - says: A tile host that answered 404 for a tile is not asked again for that tile or any under it, and a timeout or a server error is asked again.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/notfound.rs
  - says: Satellite imagery and the 3D height tiles are not kept in caches of their own; offline the map falls back to the vector basemap.
    proof: src/features/maps/lib/tileCacheBudget.ts#LEGACY_SATELLITE_CACHE
  - says: Heatmap tiles are drawn from your tracks and kept apart from the map tile store.
    proof: src/features/maps/lib/heatmapTiles.ts
---

O Veloq desenha seus mapas a partir de tiles. Um tile é um quadradinho de mapa, buscado num servidor de tiles. Esta página diz quais tiles o celular guarda e o que ele faz sem conexão.

## O que fica guardado

Todos os tiles de mapa passam por um único armazém no celular, de dois tipos.

- **Tiles que você já viu.** Arraste o mapa por algum lugar e os tiles de lá ficam guardados para a próxima vez.
- **Uma base ao redor das suas atividades.** Depois que uma sincronização guarda um trajeto, o app busca os zooms baixos ao redor de onde suas atividades passaram e os fixa. Um tile fixado é o último a sair. Assim, um celular que sincroniza e depois perde a conexão ainda tem o mapa do terreno que você pedalou, e uma arrastada solta por outro lugar é descartada muito antes.

A base tem um teto de {{fact maps.groundSeedMb}} MB. Os dois zooms mais baixos do mundo nem estão no armazém: vêm dentro do app, então o mundo ainda desenha as costas no zoom mais aberto. Eles não contam para o limite e nunca são removidos.

{{diagram map-tile-answered}}

## O limite

**{{label settings.tileCacheLimit}}** é o máximo que o armazém pode guardar. As opções são {{fact maps.tileBudgetChoicesMb}} MB, e o padrão é {{fact maps.tileBudgetDefaultMb}} MB. Quando o armazém enche, saem primeiro os tiles lidos há mais tempo, e a base fixada sai por último. Um celular com um valor que a lista não oferece mais passa para a maior opção igual ou abaixo dele, e um com um valor que nunca foi um limite fica com o padrão. A linha mostra quanto do limite está em uso.

**{{label settings.tileCacheKeepAreas}}**, logo abaixo do limite, decide se uma sincronização busca a base. Vem ligado por padrão. Desligar impede novas buscas de tiles de terreno e de altura. Os tiles já guardados ficam até o limite removê-los. Os tiles de altura também esperam enquanto o terreno 3D está desligado para todos os tipos de atividade.

## O que não fica guardado

A imagem de satélite não fica guardada, então não está disponível offline, e nem ela nem os tiles de altura do 3D têm um cache próprio. Offline, um mapa em Satélite desenha o mapa vetorial, que o armazém guarda. Veja [Estilos de mapa e cobertura de satélite](../map-styles-and-satellite/). Os tiles de altura do 3D são buscados em segundo plano ao redor das suas próprias ruas, para o mesmo armazém. Veja [Terreno 3D](../terrain-3d/).

O mapa de calor é à parte. Ele é desenhado no celular a partir dos seus trajetos, não precisa de conexão e tem armazenamento e chave próprios. Veja [O mapa de calor](../the-heatmap/).

## Quando um tile não existe

Um servidor de tiles tem imagem de um país, e um país não é um retângulo, então um mapa perto de uma fronteira pode pedir terreno que o servidor não tem. O servidor responde que não tem aquele tile. O Veloq lembra dessa resposta para aquele tile e para todos os que ficam sob ele, então voltar a arrastar pelo mesmo terreno não pergunta de novo. Só essa resposta é lembrada: um tempo esgotado ou um erro do servidor é o servidor num mau momento, e o tile é pedido outra vez.
