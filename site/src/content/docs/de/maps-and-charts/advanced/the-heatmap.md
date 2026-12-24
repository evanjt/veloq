---
title: Die Heatmap
description: Wie aus deinen Spuren Hitze wird, was eine Aktivität davon ausnimmt und was sie im Speicher kostet.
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

Die Heatmap ist jede Aktivität, die du gespeichert hast, auf einer Karte übereinandergelegt, heller dort, wo du öfter warst. Sie wird auf dem Telefon aus deinen eigenen Spuren gezeichnet und geht nirgendwohin.

{{diagram activity-on-heatmap}}

## Wie die Hitze gezeichnet wird

Ein Hintergrundlauf zeichnet die Heatmap als Kartenkacheln. Er startet von selbst, sobald eine Spur gespeichert, geändert oder entfernt wird, du musst ihn also nie anstoßen. Jede Linie, die du gefahren bist, wird in die Kacheln gelegt, und wo sich Linien überlappen, addiert sich die Hitze.

Die Hitze eines Pixels wird dann in eine von fünf Stufen sortiert, von den wenigsten Durchfahrten bis zu den meisten. Die Stufen sind bei 0,15, 0,35, 0,6 und 0,85 der vollen Hitze geschnitten, und ein Wert, der genau auf einer Grenze landet, gehört zur Stufe darunter. Wie viele Durchfahrten es bis zur vollen Hitze braucht, hängt vom Zoom ab: Näher herangezoomt landen weniger Linien auf einem Pixel, also ist es früher gesättigt.

Die Kacheln werden einmal gezeichnet. Jede Basiskarte bekommt sie in ihren eigenen Farben, die Heatmap ist also auf der hellen Karte, auf der dunklen Karte und über Luftbildern lesbar, und über Luftbildern bekommt die Hitze zusätzlich einen Lichthof von einem Pixel. Der Lauf zeichnet die Zoomstufen, die die ganze Bibliothek braucht. Die tiefsten Kacheln machen den Großteil des Baums aus, deshalb werden sie gezeichnet, wenn die Karte eine anfragt, und nicht im Voraus für alles.

## Eine Aktivität ausblenden

Eine Aktivität, die du nicht auf der Heatmap haben willst, etwa der Arbeitsweg von deiner Haustür, kann ausgeblendet werden. Das Überlaufmenü der Aktivität hat **{{label activityDetail.hideFromHeatmap}}** und **{{label activityDetail.showOnHeatmap}}**. Ausblenden lässt die Aktivität in deinem Feed, deiner Statistik und deinen Abschnitten. Nur die Heatmap lässt sie aus, und der nächste Lauf zeichnet die Kacheln ohne sie neu.

Jede ausgeblendete Aktivität steht unter **{{label settings.heatmapHiddenTitle}}** in den Karteneinstellungen, mit **{{label settings.heatmapHiddenShow}}** daneben, sodass du eine Entscheidung rückgängig machen kannst, ohne die Aktivität zu öffnen.

## Der Schalter und sein Preis

Die Zeile **{{label settings.heatmapGeneration}}** in den Karteneinstellungen schaltet die Heatmap an oder aus. Solange sie an ist, sagt die Zeile, wie viel Speicher die Kacheln belegen. Schaltest du sie aus, wird jedes laufende Zeichnen gestoppt und die Kacheln werden gelöscht, um den Platz freizugeben. Schaltest du sie an, startet der Lauf neu.

{{walk settings-maps}}

## Auf der Karte lesen

Das Ebenenmenü der Karte, **{{label maps.layerHeatmap}}**, blendet die Heatmap auf einer Karte ein oder aus. Tippst du auf einen Punkt der Heatmap, öffnet sich ein Blatt mit den Aktivitäten, Routen und Abschnitten, die darunter verlaufen.
