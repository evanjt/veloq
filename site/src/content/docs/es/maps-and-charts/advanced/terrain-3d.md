---
title: Relieve 3D
description: Cuándo se abre un mapa en 3D, cómo se elige la cámara y qué pasa cuando faltan las teselas de altura.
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

El relieve 3D inclina un mapa y dibuja la altura del terreno. Se fija en {{label navigation.settings}}, {{label settings.maps}}, como **{{label settings.terrain3D}}**: **{{label settings.terrain3DOff}}**, **{{label settings.terrain3DSmart}}** o **{{label settings.terrain3DAlways}}**, y un tipo de actividad puede tener el suyo en **{{label settings.customiseByActivity}}**.

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## Inteligente

Inteligente es para las cuestas, así que mira primero la ruta. Se abre en 3D solo cuando los puntos más alto y más bajo de la ruta distan al menos {{fact maps.smartReliefMetres}} m y esa altura es al menos una parte en {{fact maps.smartReliefParts}} de la extensión de la ruta, y la app lo dice junto al ajuste: {{label settings.terrain3DSmartHint}} Tanto las tarjetas del feed como los mapas de actividad lo siguen.

**{{label settings.terrain3DAlways}}** se salta esa prueba.

## La cámara

Cuando Inteligente abre una ruta en 3D, la cámara gira para mirar hacia el terreno alto, que encuentra a partir de cómo cambia la altura a lo largo de la ruta, y elige una de tres inclinaciones según cuánto relieve hay. Cuanto más relieve hay, menos se inclina la cámara. Una cámara que has movido tú, o una ya mostrada, se deja como está.

## El terreno en sí

La altura viene de teselas de elevación. El terreno se dibuja con la altura exagerada por un factor de 1,5, para que las cuestas se lean como cuestas en una vista inclinada, con un sombreado de relieve bajo las carreteras para que estas queden encima.

Las teselas de altura viven en el mismo almacén de teselas que las del mapa. Tras una sincronización que guarda trazados, la app las descarga en segundo plano para el terreno alrededor de por donde sales, y gasta en ello no más de dos quintos del almacén. Así que el terreno de tus propias carreteras funciona sin conexión una vez descargado. No descarga mientras el relieve 3D está desactivado para todos los tipos de actividad, ni mientras **{{label settings.tileCacheKeepAreas}}** está desactivado. Mira [Mapas sin conexión](../offline-maps/).

## Cuando faltan las teselas de altura

Un mapa que no puede conseguir teselas de altura para donde está mirando sería un mapa plano bajo una vista 3D. Así que sale del 3D y te lo dice: "{{label maps.threeDUnavailable}}"
