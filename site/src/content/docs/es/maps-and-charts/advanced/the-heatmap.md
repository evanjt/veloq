---
title: El mapa de calor
description: Cómo se convierten tus trazados en calor, qué oculta una actividad de él y qué cuesta mantenerlo.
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

El mapa de calor es cada actividad que has guardado, puesta sobre un único mapa, más brillante donde has estado más veces. Se dibuja en el teléfono a partir de tus propios trazados y no va a ninguna parte.

{{diagram activity-on-heatmap}}

## Cómo se dibuja el calor

Una pasada en segundo plano dibuja el mapa de calor como teselas de mapa. Arranca sola cada vez que se guarda, cambia o quita un trazado, así que nunca la pides. Cada línea que recorriste se coloca en las teselas, y donde las líneas se solapan el calor se suma.

El calor de un píxel se clasifica luego en uno de cinco escalones, de menos pasadas a más. Los escalones se cortan en 0,15, 0,35, 0,6 y 0,85 del calor total, y un valor que cae justo en un corte pertenece al escalón de abajo. Cuántas pasadas hacen falta para llegar al calor total depende del zoom: con más zoom caen menos líneas en un píxel, así que se satura antes.

Las teselas se dibujan una sola vez. Cada mapa base las recibe en sus propios colores, así que el mapa de calor se lee sobre el mapa claro, sobre el oscuro y sobre las imágenes de satélite, y sobre las imágenes de satélite el calor también recibe un halo de un píxel. La pasada dibuja los zooms que necesita toda la biblioteca. Las teselas más profundas son la mayor parte del árbol, así que se dibujan cuando el mapa pide una y no todas por adelantado.

## Ocultar una actividad

Una actividad que no quieres en el mapa de calor, como un trayecto desde la puerta de tu casa, se puede ocultar. El menú de más opciones de la actividad tiene **{{label activityDetail.hideFromHeatmap}}** y **{{label activityDetail.showOnHeatmap}}**. Ocultar deja la actividad en tu feed, tus estadísticas y tus secciones. Solo el mapa de calor la deja fuera, y la siguiente pasada vuelve a dibujar las teselas sin ella.

Cada actividad oculta se lista en **{{label settings.heatmapHiddenTitle}}** en los ajustes de Mapas, con **{{label settings.heatmapHiddenShow}}** al lado, para poder deshacer una elección sin abrir la actividad.

## El interruptor y su coste

La fila **{{label settings.heatmapGeneration}}** de los ajustes de Mapas activa o desactiva el mapa de calor. Mientras está activado, la fila dice cuánto almacenamiento usan las teselas. Desactivarlo detiene cualquier dibujo en curso y borra las teselas para liberar el espacio. Activarlo vuelve a iniciar la pasada.

{{walk settings-maps}}

## Leerlo en el mapa

El menú de capas del mapa, **{{label maps.layerHeatmap}}**, muestra u oculta el mapa de calor en un mapa. Tocar un punto del mapa de calor abre una hoja con las actividades, rutas y secciones que pasan por debajo.
