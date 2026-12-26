---
title: Terreno 3D
description: Quando um mapa abre em 3D, como a câmera é escolhida e o que acontece quando faltam os tiles de altura.
sidebar:
  order: 3
translatedFrom: 75a98b27064140d53b29cae42f3ec843311f0692
claims:
  - says: The 3D terrain setting is Off, Smart or Always, and an activity type can override it.
    proof: src/features/settings/components/MapsSection.tsx#TERRAIN_MODES
  - says: Smart opens a route in 3D only when its highest and lowest points are at least the minimum relief apart and that height is at least the stated proportion of the route's extent.
    proof: src/features/maps/lib/cameraAngle.ts#SMART_3D_RELIEF_PARTS
  - says: The camera turns to face the high ground, found from how height changes across the route.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The tilt has three values chosen by the route's relief, and the more relief, the less the camera is tilted.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: Terrain is drawn from height tiles with 1.5 times vertical exaggeration, under a hillshade placed beneath the roads.
    proof: src/features/maps/components/mapStyles.ts#TERRAIN_3D_CONFIG
  - says: Height tiles are kept in the same tile store as the map, and are fetched in the background around the ground your activities cover.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#seed_terrain_background
  - says: Background height fetching spends at most two fifths of the tile store.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#seed_terrain_background
  - says: A page that drew without height tiles leaves 3D and shows a notice.
    proof: src/features/maps/hooks/useTerrainFallback.tsx#useTerrainFallback
---

O terreno 3D inclina o mapa e desenha a altura do chão. Ele fica em {{label navigation.settings}}, {{label settings.maps}}, como **{{label settings.terrain3D}}**: **{{label settings.terrain3DOff}}**, **{{label settings.terrain3DSmart}}** ou **{{label settings.terrain3DAlways}}**, e um tipo de atividade pode ter o seu em **{{label settings.customiseByActivity}}**.

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## Smart

O Smart é para morro, então olha o trajeto primeiro. Ele só abre em 3D quando os pontos mais alto e mais baixo do trajeto estão a pelo menos {{fact maps.smartReliefMetres}} m um do outro e essa diferença de altura é pelo menos uma parte em {{fact maps.smartReliefParts}} da extensão do trajeto, e o app diz isso ao lado do ajuste: {{label settings.terrain3DSmartHint}} Os cartões do feed e os mapas das atividades seguem essa regra.

**{{label settings.terrain3DAlways}}** pula esse teste.

## A câmera

Quando o Smart abre um trajeto em 3D, a câmera gira para olhar na direção do terreno alto, que ela acha pela forma como a altura muda ao longo do trajeto, e escolhe uma de três inclinações conforme o relevo. Quanto maior o relevo, menos a câmera é inclinada. Uma câmera que você mesmo mexeu, ou que já foi mostrada, fica como está.

## O terreno em si

A altura vem de tiles de elevação. O terreno é desenhado com a altura esticada por um fator de 1,5, para os morros parecerem morros na inclinação, com um sombreado de relevo por baixo das ruas para elas continuarem por cima.

Os tiles de altura ficam no mesmo armazém dos tiles de mapa. Depois de uma sincronização que guarda trajetos, o app os busca em segundo plano para o terreno ao redor de onde você pedala, e gasta no máximo dois quintos do armazém com isso. Assim, o terreno das suas próprias ruas funciona offline depois de buscado. Ele não busca enquanto o terreno 3D está desligado para todos os tipos de atividade, nem enquanto **{{label settings.tileCacheKeepAreas}}** está desligado. Veja [Mapas offline](../offline-maps/).

## Quando faltam tiles de altura

Um mapa que não consegue tiles de altura para onde está olhando seria um mapa plano debaixo de uma vista 3D. Então ele sai do 3D e avisa: "{{label maps.threeDUnavailable}}"
