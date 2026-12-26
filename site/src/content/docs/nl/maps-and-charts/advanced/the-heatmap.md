---
title: De heatmap
description: "Hoe je tracks heat worden, wat een activiteit eruit houdt en wat het kost om te bewaren."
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

De heatmap is elke activiteit die je hebt bewaard, over één kaart gelegd, helderder waar je vaker bent geweest. Hij wordt op de telefoon getekend uit je eigen tracks en gaat nergens heen.

{{diagram activity-on-heatmap}}

## Hoe de heat wordt getekend

Een achtergrondtaak tekent de heatmap als kaarttegels. Hij start vanzelf zodra een track wordt opgeslagen, gewijzigd of verwijderd, dus je vraagt er nooit om. Elke lijn die je reed wordt in de tegels gelegd, en waar lijnen overlappen, telt de heat op.

De heat van een pixel wordt daarna in een van vijf stappen gesorteerd, van de minste passages tot de meeste. De stappen liggen op 0,15, 0,35, 0,6 en 0,85 van volle heat, en een waarde die precies op een grens valt hoort bij de stap eronder. Hoeveel passages nodig zijn voor volle heat hangt af van het zoomniveau: hoe verder je inzoomt, hoe minder lijnen op een pixel vallen, dus hij verzadigt eerder.

De tegels worden één keer getekend. Elke basiskaart krijgt ze in zijn eigen kleuren, zodat de heatmap leest op de lichte kaart, de donkere kaart en over satellietbeelden. Over satellietbeelden krijgt de heat ook een halo van één pixel. De taak tekent de zoomniveaus die de hele bibliotheek nodig heeft. De diepste tegels vormen het grootste deel van de boom, dus die worden getekend als de kaart er om vraagt en niet vooraf voor alles.

## Een activiteit verbergen

Een activiteit die je niet op de heatmap wilt, zoals een woon-werkrit vanaf je voordeur, kun je verbergen. Het overloopmenu van de activiteit heeft **{{label activityDetail.hideFromHeatmap}}** en **{{label activityDetail.showOnHeatmap}}**. Verbergen laat de activiteit in je feed, je statistieken en je secties staan. Alleen de heatmap laat haar weg, en de volgende ronde tekent de tegels opnieuw zonder haar.

Elke verborgen activiteit staat onder **{{label settings.heatmapHiddenTitle}}** in de kaartinstellingen, met **{{label settings.heatmapHiddenShow}}** ernaast, zodat je een keuze kunt terugdraaien zonder de activiteit te openen.

## De schakelaar en wat hij kost

De rij **{{label settings.heatmapGeneration}}** in de kaartinstellingen zet de heatmap aan of uit. Zolang hij aan staat, zegt de rij hoeveel opslag de tegels gebruiken. Uitzetten stopt al het tekenwerk dat bezig is en verwijdert de tegels om ruimte vrij te maken. Aanzetten start de taak opnieuw.

{{walk settings-maps}}

## Op de kaart lezen

Het lagenmenu van de kaart, **{{label maps.layerHeatmap}}**, toont of verbergt de heatmap op een kaart. Tik op een punt op de heatmap en er opent een blad met de activiteiten, routes en secties die daaronder langskomen.
