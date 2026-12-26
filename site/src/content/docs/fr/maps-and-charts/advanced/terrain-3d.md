---
title: Terrain 3D
description: Quand une carte s'ouvre en 3D, comment la caméra est choisie, et ce qui se passe quand les tuiles de relief manquent.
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

Le terrain 3D incline une carte et dessine la hauteur du sol. Il se règle sous {{label navigation.settings}}, {{label settings.maps}}, avec **{{label settings.terrain3D}}** : **{{label settings.terrain3DOff}}**, **{{label settings.terrain3DSmart}}** ou **{{label settings.terrain3DAlways}}**, et un type d'activité peut avoir le sien sous **{{label settings.customiseByActivity}}**.

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## Smart

Smart est fait pour les collines, donc il regarde d'abord l'itinéraire. Il ne s'ouvre en 3D que si les points le plus haut et le plus bas de l'itinéraire sont distants d'au moins {{fact maps.smartReliefMetres}} m et que cette hauteur représente au moins une part sur {{fact maps.smartReliefParts}} de l'étendue de l'itinéraire, et l'appli le dit à côté du réglage : {{label settings.terrain3DSmartHint}} Les cartes du fil et les cartes d'activité le suivent toutes les deux.

**{{label settings.terrain3DAlways}}** saute ce test.

## La caméra

Quand Smart ouvre un itinéraire en 3D, la caméra se tourne pour regarder vers le terrain élevé, qu'elle trouve d'après la façon dont la hauteur change le long de l'itinéraire, et choisit l'une de trois inclinaisons selon le dénivelé. Plus il y a de dénivelé, moins la caméra est inclinée. Une caméra que tu as déplacée toi-même, ou déjà affichée, n'est pas touchée.

## Le terrain lui-même

La hauteur vient de tuiles d'altitude. Le terrain est dessiné avec la hauteur étirée d'un facteur 1,5, pour que les collines se lisent comme des collines en perspective, avec un ombrage du relief sous les routes pour que les routes restent au-dessus.

Les tuiles de relief vivent dans le même magasin que les tuiles de carte. Après une synchronisation qui enregistre des traces, l'appli les récupère en arrière-plan pour le terrain autour de là où tu roules, et n'y consacre pas plus de deux cinquièmes du magasin. Le terrain de tes propres routes fonctionne donc hors ligne une fois récupéré. Elle ne récupère rien tant que le terrain 3D est désactivé pour tous les types d'activité, ni tant que **{{label settings.tileCacheKeepAreas}}** est désactivé : voir [Cartes hors ligne](../offline-maps/).

## Quand les tuiles de relief manquent

Une carte qui ne peut pas obtenir les tuiles de relief de l'endroit qu'elle regarde serait une carte plate sous une vue 3D. Elle quitte donc la 3D et te le dit : « {{label maps.threeDUnavailable}} »
