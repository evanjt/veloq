---
title: Heatmappet
description: Hvordan dine spor bliver til varme, hvad der skjuler en aktivitet fra det, og hvad det koster at beholde.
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

Heatmappet er hver aktivitet, du har gemt, lagt over ét kort, lysere, hvor du har været oftere. Det tegnes på telefonen ud fra dine egne spor og sendes ingen steder hen.

{{diagram activity-on-heatmap}}

## Hvordan varmen tegnes

En baggrundskørsel tegner heatmappet som kortfliser. Den starter af sig selv, hver gang et spor bliver gemt, ændret eller fjernet, så du aldrig behøver at bede om det. Hver linje, du har kørt, lægges ind i fliserne, og hvor linjer overlapper, lægges varmen sammen.

En pixels varme sorteres derefter i ét af fem trin, fra færrest passeringer til flest. Trinene skæres ved 0,15, 0,35, 0,6 og 0,85 af fuld varme, og en værdi, der rammer præcis på et skæringspunkt, hører til trinnet under. Hvor mange passeringer der skal til for fuld varme, afhænger af zoom: når du zoomer ind, lander færre linjer på en pixel, så den mættes hurtigere.

Fliserne tegnes én gang. Hvert basiskort får dem i sine egne farver, så heatmappet kan læses på det lyse kort, det mørke kort og over satellitbilleder, og over satellitbilleder får varmen også en glorie på én pixel. Kørslen tegner de zoomniveauer, hele biblioteket har brug for. De dybeste fliser udgør størstedelen af træet, så de tegnes, når kortet beder om én, og ikke for alt på forhånd.

## At skjule en aktivitet

En aktivitet, du ikke vil have på heatmappet, for eksempel en pendlertur fra din hoveddør, kan skjules. Aktivitetens overløbsmenu har **{{label activityDetail.hideFromHeatmap}}** og **{{label activityDetail.showOnHeatmap}}**. At skjule efterlader aktiviteten i dit feed, din statistik og dine strækninger. Kun heatmappet udelader den, og den næste kørsel tegner fliserne om uden den.

Hver skjult aktivitet står under **{{label settings.heatmapHiddenTitle}}** i kortindstillingerne med **{{label settings.heatmapHiddenShow}}** ved siden af, så et valg kan fortrydes uden at åbne aktiviteten.

## Kontakten og prisen

Rækken **{{label settings.heatmapGeneration}}** i kortindstillingerne slår heatmappet til eller fra. Mens den er slået til, siger rækken, hvor meget lager fliserne bruger. Slår du den fra, stopper al tegning, der er i gang, og fliserne slettes for at frigøre pladsen. Slår du den til, starter kørslen igen.

{{walk settings-maps}}

## At læse det på kortet

Kortets lagmenu, **{{label maps.layerHeatmap}}**, viser eller skjuler heatmappet på et kort. Et tryk på et punkt på heatmappet åbner et ark med de aktiviteter, ruter og strækninger, der går under det.
