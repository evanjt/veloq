---
title: Terreno 3D
description: Quando una mappa si apre in 3D, come viene scelta la camera, e cosa succede quando mancano le tessere di altezza.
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

Il terreno 3D inclina una mappa e disegna l'altezza del suolo. Si imposta in {{label navigation.settings}}, {{label settings.maps}}, come **{{label settings.terrain3D}}**: **{{label settings.terrain3DOff}}**, **{{label settings.terrain3DSmart}}** o **{{label settings.terrain3DAlways}}**. Un tipo di attività può avere la sua impostazione sotto **{{label settings.customiseByActivity}}**.

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## Smart

Smart è pensato per le salite, quindi guarda prima il percorso. Si apre in 3D solo quando il punto più alto e quello più basso del percorso distano almeno {{fact maps.smartReliefMetres}} m e quel dislivello è almeno una parte su {{fact maps.smartReliefParts}} dell'estensione del percorso. L'app lo dice accanto all'impostazione: {{label settings.terrain3DSmartHint}} Lo seguono sia le schede del feed sia le mappe delle attività.

**{{label settings.terrain3DAlways}}** salta questo controllo.

## La camera

Quando Smart apre un percorso in 3D, la camera si gira a guardare verso il terreno alto, che trova da come cambia la quota lungo il percorso, e sceglie una di tre inclinazioni in base a quanto dislivello c'è. Più dislivello c'è, meno la camera è inclinata. Una camera che hai spostato tu, o che è già stata mostrata, viene lasciata com'è.

## Il terreno vero e proprio

L'altezza arriva da tessere di elevazione. Il terreno viene disegnato con l'altezza amplificata di un fattore 1,5, così le colline si leggono come colline anche da inclinato, con un'ombreggiatura sotto le strade perché le strade restino in primo piano.

Le tessere di altezza stanno nello stesso archivio delle tessere della mappa. Dopo una sincronizzazione che memorizza dei tracciati, l'app le scarica in background per il terreno attorno ai posti dove pedali, e non usa più di due quinti dell'archivio. Quindi il terreno delle tue strade funziona offline una volta scaricato. Non scarica finché il terreno 3D è spento per ogni tipo di attività, o finché **{{label settings.tileCacheKeepAreas}}** è spento. Vedi [Mappe offline](../offline-maps/).

## Quando mancano le tessere di altezza

Una mappa che non riesce a ottenere le tessere di altezza per il posto che sta guardando sarebbe una mappa piatta sotto una vista 3D. Quindi esce dal 3D e te lo dice: "{{label maps.threeDUnavailable}}"
