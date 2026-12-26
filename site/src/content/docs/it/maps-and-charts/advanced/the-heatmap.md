---
title: La heatmap
description: Come i tuoi tracciati diventano calore, cosa nasconde un'attività dalla heatmap, e quanto costa tenerla.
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

La heatmap è ogni attività che hai memorizzato, sovrapposta su un'unica mappa, più luminosa dove sei stato più spesso. Viene disegnata sul telefono dai tuoi tracciati e non va da nessuna parte.

{{diagram activity-on-heatmap}}

## Come viene disegnato il calore

Un passaggio in background disegna la heatmap come tessere di mappa. Parte da solo ogni volta che un tracciato viene memorizzato, modificato o rimosso, quindi non devi chiederlo tu. Ogni linea che hai percorso viene posata nelle tessere, e dove le linee si sovrappongono il calore si somma.

Il calore di un pixel viene poi sistemato in uno di cinque gradini, dal minor numero di passaggi al maggiore. I gradini sono tagliati a 0,15, 0,35, 0,6 e 0,85 del calore pieno, e un valore che cade esattamente su un taglio appartiene al gradino sotto. Quanti passaggi servono per arrivare al calore pieno dipende dallo zoom: più ti avvicini, meno linee cadono su un pixel, e quindi satura prima.

Le tessere vengono disegnate una volta sola. A ogni mappa di base vengono date nei suoi colori, così la heatmap si legge sulla mappa chiara, sulla mappa scura e sopra le immagini satellitari, e sopra le immagini satellitari il calore ha anche un alone di un pixel. Il passaggio disegna gli zoom di cui serve tutta la libreria. Le tessere più profonde sono la maggior parte dell'albero, quindi vengono disegnate quando la mappa ne chiede una e non tutte in anticipo.

## Nascondere un'attività

Un'attività che non vuoi sulla heatmap, come il tragitto che parte dalla porta di casa, si può nascondere. Il menu dell'attività ha **{{label activityDetail.hideFromHeatmap}}** e **{{label activityDetail.showOnHeatmap}}**. Nascondere lascia l'attività nel tuo feed, nelle statistiche e nelle sezioni. Solo la heatmap la esclude, e il passaggio successivo ridisegna le tessere senza di lei.

Ogni attività nascosta è elencata sotto **{{label settings.heatmapHiddenTitle}}** nelle impostazioni delle mappe, con **{{label settings.heatmapHiddenShow}}** accanto, così puoi annullare una scelta senza aprire l'attività.

## L'interruttore e il suo costo

La riga **{{label settings.heatmapGeneration}}** nelle impostazioni delle mappe accende o spegne la heatmap. Finché è accesa, la riga dice quanto spazio usano le tessere. Spegnerla ferma qualsiasi disegno in corso ed elimina le tessere per liberare spazio. Riaccenderla fa ripartire il passaggio.

{{walk settings-maps}}

## Leggerla sulla mappa

Il menu dei livelli della mappa, **{{label maps.layerHeatmap}}**, mostra o nasconde la heatmap su una mappa. Toccando un punto della heatmap si apre un foglio con le attività, i percorsi e le sezioni che passano lì sotto.
